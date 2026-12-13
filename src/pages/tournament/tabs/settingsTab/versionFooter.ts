/**
 * The Settings page's version bar: every version a support conversation needs, readable and copyable by a director
 * who has never opened the browser console. Shown on the global Settings page and on the tournament Settings tab.
 */
import { fetchServerFactoryVersion } from 'services/version/checkFactoryVersion';
import bundledLibraryVersions from 'virtual:bundled-library-versions';
import { courthiveComponentsVersion } from 'courthive-components';
import { tmxToast } from 'services/notifications/tmxToast';
import { version as factoryVersion } from 'competition-factory';
import { serverConfig } from 'config/serverConfig';
import { version as tmxVersion } from 'config/version';
import { t } from 'i18n';

export const VERSION_FOOTER_CLASS = 'settings-version-footer';

const SERVER_FACTORY_LABEL = 'settings.versions.serverFactory';

export type VersionEntry = { label: string; version: string; mismatch?: boolean };

/** The versions this tab is running, in the order a reader looks for them. Pure apart from the version reads. */
export function collectClientVersions(libraries: Record<string, string> = bundledLibraryVersions): VersionEntry[] {
  return [
    { label: 'TMX', version: tmxVersion },
    { label: 'competition-factory', version: factoryVersion() },
    { label: 'courthive-components', version: courthiveComponentsVersion() },
    ...Object.entries(libraries).map(([label, version]) => ({ label, version })),
  ];
}

/** The server's factory beside the client's: a mismatch is the first thing support asks about. */
export function serverFactoryEntry(server: string | undefined, client = factoryVersion()): VersionEntry {
  if (!server) return { label: t(SERVER_FACTORY_LABEL), version: t('settings.versions.unavailable') };
  return { label: t(SERVER_FACTORY_LABEL), version: server, mismatch: server !== client };
}

/** Plain text for the clipboard: one `label: version` line each, then the browser, which support also needs. */
export function formatVersionReport(entries: VersionEntry[], userAgent = globalThis.navigator?.userAgent): string {
  const lines = entries.map(({ label, version }) => `${label}: ${version}`);
  if (userAgent) lines.push(`${t('settings.versions.browser')}: ${userAgent}`);
  return lines.join('\n');
}

function renderEntry({ label, version, mismatch }: VersionEntry): HTMLElement {
  const item = document.createElement('span');
  item.className = 'settings-version-item';
  if (mismatch) {
    item.classList.add('settings-version-item--mismatch');
    item.title = t('settings.versions.mismatch');
  }
  const name = document.createElement('span');
  name.className = 'settings-version-label';
  name.textContent = label;
  const value = document.createElement('span');
  value.className = 'settings-version-value';
  value.textContent = version;
  item.append(name, value);
  return item;
}

/** Build the bar. The server's version arrives later; everything else is known at once. */
export function buildVersionFooter({
  fetchServer = () => fetchServerFactoryVersion(serverConfig.get().socketPath || globalThis.location.origin),
}: { fetchServer?: () => Promise<string | undefined> } = {}): HTMLElement {
  const footer = document.createElement('footer');
  footer.className = VERSION_FOOTER_CLASS;
  footer.setAttribute('aria-label', t('settings.versions.label'));

  const list = document.createElement('div');
  list.className = 'settings-version-list';
  const entries = collectClientVersions();
  let server: VersionEntry = { label: t(SERVER_FACTORY_LABEL), version: '…' };
  const paint = () => list.replaceChildren(...[...entries, server].map(renderEntry));
  paint();

  const copy = document.createElement('button');
  copy.type = 'button';
  copy.className = 'settings-version-copy';
  copy.innerHTML = `<i class="fa-solid fa-copy"></i> ${t('settings.versions.copy')}`;
  copy.addEventListener('click', () => {
    // `clipboard` is absent over plain HTTP; the failure is reported rather than silent.
    const written = navigator.clipboard?.writeText(formatVersionReport([...entries, server]));
    if (!written) return tmxToast({ message: t('settings.versions.copyFailed'), intent: 'is-danger' });
    written
      .then(() => tmxToast({ message: t('settings.versions.copied'), intent: 'is-success' }))
      .catch(() => tmxToast({ message: t('settings.versions.copyFailed'), intent: 'is-danger' }));
  });

  footer.append(list, copy);

  void fetchServer()
    .catch(() => undefined)
    .then((version) => {
      server = serverFactoryEntry(version);
      paint();
    });

  return footer;
}
