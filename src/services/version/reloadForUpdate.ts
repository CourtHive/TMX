// Workbox's prompt-mode worker accepts SKIP_WAITING. Reload once the selected update can serve the new shell.
export async function reloadForUpdate(): Promise<void> {
  const serviceWorker = navigator.serviceWorker;
  if (serviceWorker?.controller) {
    const registration = await serviceWorker.getRegistration().catch(() => undefined);
    if (registration && !registration.waiting) await registration.update().catch(() => undefined);
    const worker = registration?.waiting ?? registration?.installing;
    if (worker) {
      const activate = () => {
        if (worker.state === 'installed') worker.postMessage({ type: 'SKIP_WAITING' });
        if (worker.state === 'activated' || worker.state === 'redundant') {
          worker.removeEventListener('statechange', activate);
          globalThis.location.reload();
        }
      };
      worker.addEventListener('statechange', activate);
      activate();
      return;
    }
  }
  globalThis.location.reload();
}
