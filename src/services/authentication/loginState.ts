import { supportReportingAvailable } from 'services/support/reportAvailability';
import { exitTimeWarp } from 'services/timeWarp/timeWarp';
import { exportDemoWalkthrough, getWalkthroughStatus } from 'services/clock/demoWalkthrough';
import { getWarpSession, isWarpEntryLocation } from 'services/timeWarp/warpState';
import { renderSettingsTab } from 'pages/tournament/tabs/settingsTab/renderSettingsTab';
import { clearDemoOverlay, isDemoEligible } from 'services/demoMode/demoEligibility';
import { renderOverview } from 'pages/tournament/tabs/overviewTab/renderOverview';
import { initProviderSwitcher } from 'services/provider/initProviderSwitcher';
import { notifySessionRecovered } from 'services/session/sessionGuard';
import { resetActivityTimer } from 'services/staleness/stalenessGuard';
import { clearUserContext, fetchUserContext } from './getUserContext';
import { clearActiveProvider } from 'services/provider/providerState';
import { validateToken } from 'services/authentication/validateToken';
import { clearDemoWalkthrough } from 'services/clock/demoWalkthrough';
import { resetLocalCalendar } from 'services/storage/localCalendar';
import { contentEquals } from 'services/transitions/screenSlaver';
import { disconnectSocket } from 'services/messaging/socketIo';
import { refreshAccessToken } from 'services/apis/baseApi';
import { tournamentEngine } from 'services/factory/engine';
import { tmxToast } from 'services/notifications/tmxToast';
import { isActiveProviderAdmin } from './isProviderAdmin';
import { loginModal } from 'components/modals/loginModal';
import { ensurePdfFontReady } from 'services/pdf/pdfFont';
import { stopDemoClock } from 'services/clock/demoClock';
import { getLoginColor } from 'functions/getLoginColor';
import { providerConfig } from 'config/providerConfig';
import { tipster } from 'components/popovers/tipster';
import { supportText } from 'services/support/text';
import { tmx2db } from 'services/storage/tmx2db';
import { setupChatIndicator } from 'navigation';
import { revokeRefreshToken } from './authApi';
import { isFunction } from 'functions/typeOf';
import { context } from 'services/context';
import { t } from 'i18n';
import {
  getToken,
  removeToken,
  setToken,
  getRefreshToken,
  setRefreshToken,
  removeRefreshToken,
} from './tokenManagement';
import {
  isProviderSelectionResponse,
  promptProviderSelection,
  pickerProviders,
  type ProviderSelectionResponse,
} from './providerSelection';

// types
import type { LoginState } from 'types/tmx';

// constants
import { SUPER_ADMIN, TMX_TOURNAMENTS, NONE } from 'constants/tmxConstants';

export function styleLogin(valid: LoginState | undefined | false): void {
  const el = document.getElementById('login');
  if (!el) return;
  el.style.color = getLoginColor({
    valid: !!valid,
    impersonating: !!context?.provider,
    isSuperAdmin: !!(valid && valid.roles?.includes(SUPER_ADMIN)),
  });
}

/**
 * Apply the JWT-baked effective provider config, UNLESS the session is
 * actively impersonating a *different* provider. Super-admin impersonation
 * (setActiveProvider → GET /provider/:id/effective-config) applies the
 * impersonated provider's effective config out-of-band. Because getLoginState()
 * runs on many code paths (styleLogin, the provider switcher, isProviderAdmin,
 * route renders), re-applying the token's home-provider config every time would
 * clobber the impersonated branding/permissions and snap the navbar back to the
 * JWT provider — the "reverts to INTENNSE" bug. Skip the apply while an
 * out-of-band impersonation is in effect; clearActiveProvider() drops the
 * override and re-applies this on the next call.
 */
function applyJwtProviderConfig(valid: LoginState): void {
  const activeId = context.provider?.organisationId;
  const impersonatingDifferent = !!activeId && activeId !== valid.providerId;
  if (valid.activeProviderConfig && !impersonatingDifferent) {
    providerConfig.set(valid.activeProviderConfig);
  }
}

export function getLoginState(): LoginState | undefined {
  // Retain the entry identity/permissions while the tab is isolated; normal validation resumes on exit.
  if (getWarpSession()) return getWarpSession()!.loginState;
  const token = getToken();
  const valid = validateToken(token);
  if (valid) {
    styleLogin(valid);
    // Apply effective provider config from the JWT on each load. Boot path
    // (existing valid token + page reload) reaches here without hitting
    // logIn(), so the apply must live here too. Default-permissive when
    // the field is absent (older token / no provider). Yields to an active
    // impersonation override — see applyJwtProviderConfig.
    applyJwtProviderConfig(valid);
  }
  return valid;
}

export function logOut(): void {
  exitTimeWarp({ navigate: false, resume: false });
  // A demo posture and competition clock must never outlive an identity change.
  stopDemoClock();
  clearDemoWalkthrough();
  clearDemoOverlay();
  // Best-effort server-side revocation of the refresh token so a leaked copy
  // can't be replayed after logout. Fire-and-forget; never blocks local logout.
  const refreshToken = getRefreshToken();
  if (refreshToken) revokeRefreshToken(refreshToken).catch(() => undefined);
  removeToken();
  removeRefreshToken();
  clearUserContext();
  disconnectSocket();
  tournamentEngine.reset();
  clearActiveProvider();
  providerConfig.reset();
  // Wipe provider-bound tournaments from IndexedDB so user A's cached
  // records can't surface to user B on a shared browser via the local-DB
  // fallback in createTournamentsTable. Demo/scratchpad tournaments (no
  // parentOrganisation) are preserved — per the explicit requirement in
  // Mentat/planning/USER_TOURNAMENT_ACCESS_MODEL.md PR 11.
  void tmx2db
    .deleteProviderBoundTournaments()
    .then(() => resetLocalCalendar())
    .catch((err) => {
      console.error('[auth] failed to clear provider-bound tournaments on logout', err);
    })
    .finally(redrawTournamentsListAfterWipe);
  // Stop the staleness timer so a leftover scheduled check can't fire after
  // logout and toast a "Missing tournamentRecord" error for a local-only
  // tournament that was never on the server.
  resetActivityTimer();
  context.matchUpFilters = {};
  context.router?.navigate(`/${TMX_TOURNAMENTS}/logout`);
  styleLogin(false);
}

/**
 * Re-read the tournaments list once the logout IDB wipe has landed.
 *
 * `logOut` navigates synchronously, and with the identity gone the list falls
 * back to reading local IndexedDB (`createTournamentsTable` → `fromLocalDb`).
 * That render happens while `deleteProviderBoundTournaments` +
 * `resetLocalCalendar` are still in flight, so the departing user's cached
 * provider-bound tournaments — including any picked up while impersonating —
 * paint for whoever is at the browser next. The wipe does complete; nothing
 * re-reads it, which is why the stale rows persist until a manual reload.
 *
 * Runs on `finally`: a failed wipe still needs the list re-read, because the
 * synchronous identity clears above already changed what the list may show.
 *
 * Dynamically imported — `createTournamentsTable` imports `getLoginState` from
 * this module, so a static import would close a cycle.
 */
function redrawTournamentsListAfterWipe(): void {
  if (!contentEquals(TMX_TOURNAMENTS)) return;
  void import('components/tables/tournamentsTable/createTournamentsTable')
    .then((m) => m.createTournamentsTable())
    .catch(() => {
      /* non-fatal — the next navigation re-reads the list anyway */
    });
}

export function logIn({
  data,
  callback,
}: {
  data: { token: string; refreshToken?: string } | ProviderSelectionResponse;
  callback?: () => void;
}): void {
  // An account with several providers is never placed in one automatically (CA, 2026-10-06): the login
  // answers with the providers and a selection token, and the session comes from the one the user chooses.
  if (isProviderSelectionResponse(data)) {
    promptProviderSelection({
      lastSelectedProviderId: data.lastSelectedProviderId,
      onSession: (session) => logIn({ data: session, callback }),
      providers: data.providers,
      bearer: data.selectionToken,
      onSignOut: logOut,
    });
    return;
  }
  exitTimeWarp({ navigate: false, resume: false });
  // A session that has not chosen yet (e.g. issued by HiveID account verification) is exchanged the same way.
  const unchosen = validateToken(data.token);
  if (unchosen?.providerSelectionRequired) {
    promptProviderSelection({
      lastSelectedProviderId: unchosen.lastSelectedProviderId,
      onSession: (session) => logIn({ data: session, callback }),
      providers: pickerProviders(unchosen),
      bearer: data.token,
      onSignOut: logOut,
    });
    return;
  }

  // A demo posture and competition clock must never outlive an identity change.
  stopDemoClock();
  clearDemoWalkthrough();
  clearDemoOverlay();
  const valid = validateToken(data.token);
  const tournamentInState = tournamentEngine.q.tournament()?.tournamentId;
  if (valid) {
    setToken(data.token);
    if (data.refreshToken) setRefreshToken(data.refreshToken);
    clearUserContext();
    // Wipe any prior session's impersonated-provider context so the new
    // user doesn't inherit it. Without this, a super-admin's impersonation
    // pick (e.g. rooby@courthive.com viewing TYPTI Global) survives in
    // localStorage and resolveInitialProvider() honors it as Step 1 for the
    // *next* user to log in on the same browser — they'd then see the
    // impersonated provider's calendar instead of their own. logOut()
    // already clears this; logIn must too because users often arrive
    // here from a tab close / browser reopen without an intervening
    // explicit logout. (2026-06-02: charles@intennse.com saw a TYPTI
    // tournament because of this.) The provider switcher below repopulates
    // from the new user's associations.
    clearActiveProvider();
    // Same selective IDB clear as logOut(): users often arrive here from a
    // tab close / browser reopen without an intervening explicit logout, so
    // a previous user's provider-bound tournaments may still be in IDB.
    // Demo/scratchpad tournaments are preserved.
    void tmx2db
      .deleteProviderBoundTournaments()
      .then(() => resetLocalCalendar())
      .catch((err) => {
        console.error('[auth] failed to clear provider-bound tournaments on login', err);
      });
    // Fire-and-forget: fetch the multi-provider user context from the server.
    // No interaction-time guarantee: consumers requiring this context must await
    // ensureUserContext rather than assuming this request has completed.
    fetchUserContext();
    if (valid.activeProviderConfig) providerConfig.set(valid.activeProviderConfig);
    // Re-resolve the PDF font now that the provider's defaultPdfFont is known.
    void ensurePdfFontReady();
    tmxToast({ intent: 'is-success', message: t('toasts.loggedIn') });
    disconnectSocket();
    if (!tournamentInState) tournamentEngine.reset();
    styleLogin(valid);
    initProviderSwitcher();
    // Reveal the chat indicator now that a server session exists (the nav may
    // have first rendered logged-out / with an expired token).
    setupChatIndicator();
    // Clear any session-expiry banner and replay edits that were preserved
    // while the session was lost. No-op on a first/fresh login (nothing
    // pending, no banner) — the guard's own silent-refresh path covers the
    // automatic case.
    notifySessionRecovered();
    if (isFunction(callback)) {
      callback();
    } else if (!tournamentInState) {
      context.router?.navigate(`/${TMX_TOURNAMENTS}/${valid.provider?.organisationAbbreviation ?? Date.now()}`);
    }

    if (tournamentInState) {
      reRenderActiveTab();
    }
  }
}

// Coalesce concurrent boot-time refresh attempts (getLoginState can be called
// many times during routing) so the refresh token rotates only once.
let silentRefreshInFlight: Promise<boolean> | null = null;

/**
 * Exchange the stored refresh token for a fresh access token and re-apply the
 * session WITHOUT navigating or tearing down the socket. Used on boot (and any
 * point a still-valid refresh token outlives an expired access token) so a
 * returning user stays logged in instead of being bounced to a login screen.
 * On failure, logs out cleanly.
 */
export function attemptSilentRefresh(): Promise<boolean> {
  if (getWarpSession()) return Promise.resolve(true);
  if (!silentRefreshInFlight) {
    silentRefreshInFlight = doSilentRefresh().finally(() => {
      silentRefreshInFlight = null;
    });
  }
  return silentRefreshInFlight;
}

async function doSilentRefresh(): Promise<boolean> {
  const newToken = await refreshAccessToken();
  if (getWarpSession()) return true;
  if (!newToken) {
    logOut();
    return false;
  }
  const valid = validateToken(newToken);
  if (!valid) {
    logOut();
    return false;
  }
  clearUserContext();
  fetchUserContext();
  // Yields to an active impersonation override — see applyJwtProviderConfig.
  applyJwtProviderConfig(valid);
  styleLogin(valid);
  initProviderSwitcher();
  // Boot-time nav render ran while the access token was still expired (getLoginState
  // returned undefined), so the chat indicator was hidden. Re-evaluate now that the
  // refreshed token makes the session valid.
  setupChatIndicator();
  return true;
}

function reRenderActiveTab(): void {
  const overviewTab = document.getElementById('o-tab');
  const settingsTab = document.getElementById('c-tab');

  if (overviewTab && overviewTab.style.display !== NONE) {
    renderOverview();
  } else if (settingsTab && settingsTab.style.display !== NONE) {
    renderSettingsTab();
  }
}

export function cancelImpersonation(): void {
  clearActiveProvider();
  // Re-apply the JWT user's home effective config when stopping impersonation.
  // For full correctness on impersonation switch (not stop) the provider
  // switcher fetches GET /provider/:id/effective-config — see
  // initProviderSwitcher.ts.
  const valid = getLoginState();
  if (valid?.activeProviderConfig) providerConfig.set(valid.activeProviderConfig);
  else providerConfig.reset();
  // The home provider's canUseChat may differ from the impersonated one — re-evaluate.
  setupChatIndicator();
  context.router?.navigate(`/${TMX_TOURNAMENTS}/superadmin`);
}

export function initLoginToggle(id: string): void {
  const el = document.getElementById(id);

  if (el) {
    // The account icon is the only route to Help and reporting, so it must work from the keyboard too.
    el.setAttribute('tabindex', '0');
    el.setAttribute('role', 'button');
    el.setAttribute('aria-label', t('loginMenu.accountMenu'));
    el.addEventListener('keydown', (event) => {
      if (event.key === 'Enter' || event.key === ' ') {
        event.preventDefault();
        el.click();
      }
    });
    el.addEventListener('click', () => {
      const loggedIn = getLoginState();
      const superAdmin = loggedIn?.roles?.includes(SUPER_ADMIN);
      const impersonating = context?.provider;

      // Account first; Time Warp and Help each under their own heading (CA, 2026-11-22). Help moved here from the
      // header, where it was spelled out beside the user icon.
      const timeWarp = [
        {
          text: t('timeWarp.enter'),
          hide: !isWarpEntryLocation(tournamentEngine.getTournamentId()),
          onClick: () => void import('components/timeWarp/warpStartPrompt').then((m) => m.enterTimeWarpAtChosenTime()),
        },
        {
          text: t('timeWarp.exit'),
          hide: !getWarpSession(),
          onClick: () => exitTimeWarp(),
        },
        {
          text: t('demoClock.exportCapture'),
          hide: !getWalkthroughStatus().available,
          onClick: () => void exportDemoWalkthrough(),
        },
        {
          text: t('demoMode.menuItem'),
          hide: !isDemoEligible(),
          onClick: () => void import('components/drawers/demoModeDrawer').then((m) => m.demoModeDrawer()),
        },
      ];
      const help = [
        {
          // "Feedback" opens one form with a choice of problem report or suggestion (CA, 2026-11-22). Anyone signed in
          // can send it: the form asks CFS where it goes. Time Warp isolation hides it as before.
          text: supportText('feedback'),
          hide: !loggedIn || !supportReportingAvailable(),
          onClick: () => {
            // The dialog returns focus to whatever had it when it opened: the account icon, not the vanished menu item.
            el.focus();
            void import('components/support/reportProblem').then((m) => m.openProblemReport());
          },
        },
      ];

      const items = [
        {
          text: t('tnz'),
          hide: !globalThis.location.hash.startsWith('#/tournament/'),
          onClick: () => context.router?.navigate(`/${TMX_TOURNAMENTS}`),
        },
        {
          onClick: () => tmxToast({ message: 'TBD: Registration Modal' }),
          text: t('loginMenu.register'),
          hide: !!loggedIn,
        },
        {
          onClick: () => loginModal(),
          hide: !!loggedIn,
          text: t('loginMenu.logIn'),
        },
        {
          style: 'text-decoration: line-through;',
          hide: !superAdmin || !impersonating,
          onClick: cancelImpersonation,
          text: t('loginMenu.impersonate'),
        },
        {
          text: t('loginMenu.admin'),
          hide: !isActiveProviderAdmin(),
          onClick: () => context.router?.navigate('/admin'),
        },
        {
          text: t('loginMenu.logOut'),
          hide: !loggedIn,
          onClick: logOut,
        },
      ];

      tipster({
        target: el,
        title: t('loginMenu.account'),
        items,
        sections: [
          { text: t('loginMenu.timeWarpSection'), items: timeWarp },
          { text: t('loginMenu.help'), items: help },
        ],
      });
    });
  }
}
