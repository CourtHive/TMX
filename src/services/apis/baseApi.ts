import { createServerApi, isNetworkIsolationError } from 'services/network/serverNetwork';
import { getJwtTokenStorageKey, getRefreshTokenStorageKey } from 'config/localStorage';
import { checkFactoryVersion } from 'services/version/checkFactoryVersion';
import { tmxToast } from 'services/notifications/tmxToast';
import { platform } from 'platform';
import { t } from 'i18n';

const JWT_TOKEN_STORAGE_NAME = getJwtTokenStorageKey();
const REFRESH_TOKEN_STORAGE_NAME = getRefreshTokenStorageKey();

// In a packaged desktop app `location.origin` is not a network host: it was
// `"file://"` (REST resolved to `file:///auth/...` and failed with
// ERR_FILE_NOT_FOUND) and is now `app://tmx`, which fails the same way. Desktop therefore
// resolves its API host from the persisted preference — the same value
// Socket.IO already uses via `serverConfig.socketPath`, which is why the socket
// connected while REST silently did not.
//
// The desktop branch is guarded by `isDesktop()` rather than calling
// `getDefaultServerUrl()` unconditionally: the WEB adapter's implementation
// touches `window.location`, which is undefined under vitest's default `node`
// environment. On web the fallback below is byte-identical to what the web
// adapter would have returned anyway.
const baseURL =
  process.env.SERVER ||
  (platform.isDesktop() ? platform.getDefaultServerUrl() : '') ||
  globalThis.location?.origin ||
  '';
console.log('[baseApi] server URL:', baseURL);
const axiosInstance = createServerApi({ baseURL });

/**
 * The identity provider (courthive-hiveid) URL for an `/auth/*` or `/account/*` path.
 *
 * Login, sessions, password and magic-link flows, user admin and contact-email verification belong
 * to the IdP, not CFS. In production nginx routes those prefixes same-origin to hiveid, so the empty
 * default returns the path unchanged. In development hiveid is its own port (:3140), so
 * `AUTH_SERVER` must be set — the same shape as `QUERY_SERVER` in `servicesApi.ts`.
 *
 * NOT for `/auth/sso/*` or the tracker / scorer / provider-scoring token routes: those read tournament
 * data and stay on CFS (nginx carves them out of the IdP prefix).
 *
 * An absolute URL bypasses axios's `baseURL` but keeps the interceptors, so these calls still carry
 * the Authorization header, the single-flight 401 refresh and the error toast.
 */
export function authUrl(path: string): string {
  const configured = process.env.AUTH_SERVER;
  return configured ? `${configured}${path}` : path;
}

axiosInstance.interceptors.request.use(
  (config) => {
    const token = localStorage.getItem(JWT_TOKEN_STORAGE_NAME);
    if (token) config.headers.Authorization = `Bearer ${token}`;

    return config;
  },
  (error) => {
    return Promise.reject(error);
  },
);

// Endpoints that mint or revoke tokens must never trigger a refresh-on-401:
// the refresh would recurse, and a wrong-password login legitimately 401s.
const AUTH_ENDPOINTS = [
  '/auth/refresh',
  '/auth/login',
  '/auth/logout',
  '/auth/complete-first-login',
  '/auth/sso/login-with-token',
  '/auth/magic/',
  '/auth/select-provider',
];
const isAuthEndpoint = (url?: string): boolean => !!url && AUTH_ENDPOINTS.some((p) => url.includes(p));

// Single-flight: concurrent 401s share one in-flight refresh so the refresh
// token is rotated exactly once. Two racing refreshes would present the same
// token twice, and the server's reuse-detection would burn the whole family.
let refreshPromise: Promise<string | null> | null = null;

async function performRefresh(): Promise<string | null> {
  const refreshToken = localStorage.getItem(REFRESH_TOKEN_STORAGE_NAME);
  if (!refreshToken) {
    // Diagnostic: surface the "no RT stored" path so we can tell a true
    // refresh-rejection from a client that never persisted one in the
    // first place. Plain console.warn — the next thing that happens is
    // logOut(), so a toast would just race the redirect.
    console.warn('[baseApi] performRefresh: no refresh token in localStorage — will log out');
    return null;
  }
  try {
    // Resolve on every status: the response interceptor turns a refused request into `undefined`, which this
    // destructured, so a rejected refresh logged "Right side of assignment cannot be destructured" in place of its 401.
    const response: any = await axiosInstance.post(authUrl('/auth/refresh'), { refreshToken }, {
      silenceErrors: true,
      validateStatus: () => true,
    } as any);
    const status = response?.status;
    const data = response?.data;
    if (!response || status >= 400) {
      const message = data?.message || data?.error || (response ? 'unknown' : 'no response');
      console.warn(`[baseApi] performRefresh: server rejected refresh status=${status} message=${message}`);
      return null;
    }
    if (data?.token) {
      localStorage.setItem(JWT_TOKEN_STORAGE_NAME, data.token);
      // Rotation: the server returns a fresh refresh token on every refresh.
      if (data.refreshToken) localStorage.setItem(REFRESH_TOKEN_STORAGE_NAME, data.refreshToken);
      addAuthorization();
      return data.token;
    }
    console.warn('[baseApi] performRefresh: server returned no token (data shape):', Object.keys(data ?? {}));
  } catch (err: any) {
    if (isNetworkIsolationError(err)) throw err;
    const status = err?.response?.status;
    const message = err?.response?.data?.message || err?.message || 'unknown';
    console.warn(`[baseApi] performRefresh: server rejected refresh status=${status} message=${message}`);
  }
  return null;
}

/**
 * Silently exchange the stored refresh token for a fresh access token. Returns
 * the new access token or null. Coalesces concurrent callers into one request.
 */
export function refreshAccessToken(): Promise<string | null> {
  if (!refreshPromise) {
    refreshPromise = performRefresh().finally(() => {
      refreshPromise = null;
    });
  }
  return refreshPromise;
}

axiosInstance.interceptors.response.use(
  (response): any => {
    if (response.data?.error && !(response.config as any)?.silenceErrors) {
      const { error } = response.data;
      tmxToast({ message: typeof error === 'string' ? error : error?.message, intent: 'is-danger' });
    }
    return response;
  },
  async (error) => {
    if (isNetworkIsolationError(error) || error?.code === 'ERR_CANCELED') throw error;
    const original = error.config;
    // `rejectErrors`: the caller shows the refusal itself (the support report dialog), so no global toast, and the
    // error is rethrown with its response instead of resolving to undefined. The 401 refresh below still runs first.
    const rejectErrors = (original as any)?.rejectErrors;
    const silenceErrors = (original as any)?.silenceErrors || rejectErrors;

    // Access token expired (or otherwise rejected): attempt one silent refresh
    // and replay the original request before surfacing any error to the user.
    if (error.response?.status === 401 && original && !(original as any)._retried && !isAuthEndpoint(original.url)) {
      (original as any)._retried = true;
      const newToken = await refreshAccessToken();
      if (newToken) {
        original.headers = original.headers ?? {};
        original.headers.Authorization = `Bearer ${newToken}`;
        return axiosInstance(original);
      }
      // No refresh token, or it was expired / rotated away → full logout.
      // Lazy import avoids a static cycle (loginState → authApi → baseApi).
      removeAuthorization();
      const { logOut } = await import('services/authentication/loginState');
      logOut();
      return;
    }

    if (error.message === 'Network Error' && !silenceErrors) {
      tmxToast({ message: error.message, intent: 'is-danger' });
    }
    if (error.response) {
      if (error.response?.status === 401) removeAuthorization();
      if (!silenceErrors) reportErrorResponse(error.response.data);
    }
    if (rejectErrors) throw error;
    // Preserve the pre-existing contract: rejected requests resolve to
    // `undefined` (errors are surfaced via toasts), not a rejected promise.
    return undefined;
  },
);

/** Toast a refused request's body, its validation errors one click away. Also for callers that
 * silence baseApi's reporting to handle some answers themselves (durable saves). */
export function reportErrorResponse(responseData: any): void {
  const data = responseData ?? {};
  const message = data.message || data.error || data;
  const validationErrors: string[] | undefined = Array.isArray(data.validationErrors)
    ? data.validationErrors
    : undefined;
  if (validationErrors?.length) {
    tmxToast({
      message,
      intent: 'is-danger',
      duration: 6000,
      action: { text: t('common.details'), onClick: () => showValidationDetailsModal(validationErrors) },
    });
  } else {
    tmxToast({ message, intent: 'is-danger' });
  }
}

// Dynamic import: baseModal pulls in `courthive-components` which touches
// the DOM at module load time; a static import would break vitest's
// non-jsdom default. The Vite "INEFFECTIVE_DYNAMIC_IMPORT" warning here is
// expected — chunk-splitting isn't the goal, test-environment isolation is.
async function showValidationDetailsModal(errors: string[]): Promise<void> {
  const { informModal } = await import('components/modals/baseModal/baseModal');
  const list = document.createElement('ul');
  list.style.margin = '0';
  list.style.paddingLeft = '1.25rem';
  for (const e of errors) {
    const li = document.createElement('li');
    li.textContent = e;
    list.appendChild(li);
  }
  informModal({ title: t('common.validationDetails'), message: list, okAction: () => undefined });
}

const addAuthorization = () => {
  const token = localStorage.getItem(JWT_TOKEN_STORAGE_NAME);
  axiosInstance.defaults.headers.common.Authorization = `Bearer ${token}`;
};

const removeAuthorization = () => {
  axiosInstance.defaults.headers.common.Authorization = undefined;
};

export function setBaseURL(url: string): void {
  axiosInstance.defaults.baseURL = url;
  void checkFactoryVersion(url);
  console.log(`[baseApi] server URL changed to: ${url}`);
}

export function getBaseURL(): string {
  return axiosInstance.defaults.baseURL ?? '';
}

export const baseApi: any = {
  ...axiosInstance,
  addAuthorization,
  removeAuthorization,
  refreshAccessToken,
};
