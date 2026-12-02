import { releaseParts, setUpdateVersion } from './versionStatus';
import { fetchDeployedManifest } from './deployedManifest';
import { version as bundledVersion } from 'config/version';
import { checkFactoryVersion } from './checkFactoryVersion';

const POLL_INTERVAL_MS = 15 * 60 * 1000;

let pollTimer: ReturnType<typeof setInterval> | undefined;
let initialized = false;

async function check(): Promise<void> {
  void checkFactoryVersion();
  const { version: deployed } = await fetchDeployedManifest();
  const current = releaseParts(bundledVersion);
  const latest = releaseParts(deployed);
  if (!latest || !current) return;
  const difference = latest.findIndex((part, index) => part !== current[index]);
  setUpdateVersion(difference >= 0 && latest[difference] > current[difference] ? deployed : undefined);
}

function startPolling(): void {
  if (pollTimer) return;
  pollTimer = setInterval(check, POLL_INTERVAL_MS);
}

function stopPolling(): void {
  if (pollTimer) {
    clearInterval(pollTimer);
    pollTimer = undefined;
  }
}

function onVisibilityChange(): void {
  if (document.visibilityState === 'visible') {
    void check();
    startPolling();
  } else {
    stopPolling();
  }
}

export function initTmxVersionCheck(): void {
  if (initialized) return;
  initialized = true;
  document.addEventListener('visibilitychange', onVisibilityChange);
  onVisibilityChange();
}

export function destroyTmxVersionCheck(): void {
  document.removeEventListener('visibilitychange', onVisibilityChange);
  stopPolling();
  initialized = false;
}
