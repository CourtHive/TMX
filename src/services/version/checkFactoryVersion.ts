import { getFactoryMismatch, releaseParts, setFactoryMismatch, setServerFactoryVersion } from './versionStatus';
import { version as factoryVersion } from 'competition-factory';
import { serverFetch } from 'services/network/serverNetwork';
import { serverConfig } from 'config/serverConfig';
import { debugConfig } from 'config/debugConfig';
import { t } from 'i18n/i18n';

const slog = (...args: any[]) => debugConfig.get().socketLog && console.log(...args);
let checkedBase: string | undefined;
let pending: Promise<void> | undefined;

export const pendingFactoryCheck = () => pending;

export function factoryWriteError() {
  if (getFactoryMismatch()?.level === 'major') {
    return { code: 'FACTORY_MAJOR_MISMATCH', message: t('versionNotice.blocked') };
  }
  return undefined;
}

export async function fetchServerFactoryVersion(base: string): Promise<string | undefined> {
  const url = `${base}/factory/version`;
  try {
    const res = await serverFetch(url, { cache: 'no-store', signal: AbortSignal.timeout(5000) });
    if (!res.ok) {
      slog('[version] /factory/version returned', res.status);
      return undefined;
    }
    const body = await res.json();
    return body?.version;
  } catch (err) {
    slog('[version] /factory/version fetch failed:', err);
    return undefined;
  }
}

export function checkFactoryVersion(base = serverConfig.get().socketPath || globalThis.location.origin): Promise<void> {
  if (base !== checkedBase) {
    checkedBase = base;
    setFactoryMismatch();
    setServerFactoryVersion();
  } else if (pending) return pending;
  const check: Promise<void> = fetchServerFactoryVersion(base).then(async (server) => {
    if (pending !== check) {
      await pending; // A server switch superseded this answer.
      return;
    }
    pending = undefined;
    if (server) setServerFactoryVersion(server);
    const client = factoryVersion();
    const clientParts = releaseParts(client);
    const serverParts = releaseParts(server);
    if (!clientParts || !serverParts || !server) return; // An unavailable check cannot clear a known mismatch.
    const level = clientParts[0] !== serverParts[0] ? 'major' : clientParts[1] !== serverParts[1] ? 'minor' : 'patch';
    setFactoryMismatch(client === server ? undefined : { level, client, server });
  });
  pending = check;
  return check;
}
