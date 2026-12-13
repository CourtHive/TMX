import { describe, expect, it, vi } from 'vitest';

vi.mock('i18n', () => ({ t: (key: string) => key }));
// `courthive-components` touches `document` at import time and the unit suite runs in node.
vi.mock('courthive-components', () => ({ courthiveComponentsVersion: () => '8.3.0' }));
vi.mock('services/notifications/tmxToast', () => ({ tmxToast: vi.fn() }));

import { collectClientVersions, formatVersionReport, serverFactoryEntry } from './versionFooter';
import bundledLibraryVersions from 'virtual:bundled-library-versions';
import { version as factoryVersion } from 'competition-factory';
import { version as tmxVersion } from 'config/version';

describe('version footer', () => {
  it('lists TMX, the running factory and components first, then the bundled libraries', () => {
    const entries = collectClientVersions({ 'pdf-factory': '2.0.0' });
    expect(entries).toEqual([
      { label: 'TMX', version: tmxVersion },
      { label: 'competition-factory', version: factoryVersion() },
      { label: 'courthive-components', version: '8.3.0' },
      { label: 'pdf-factory', version: '2.0.0' },
    ]);
  });

  it('flags a server factory that differs from the client, and only then', () => {
    expect(serverFactoryEntry('8.1.1', '8.1.1').mismatch).toBe(false);
    expect(serverFactoryEntry('7.51.0', '8.1.1')).toMatchObject({ version: '7.51.0', mismatch: true });
  });

  it('says the server version is unavailable rather than inventing one', () => {
    const entry = serverFactoryEntry(undefined, '8.1.1');
    expect(entry.version).toBe('settings.versions.unavailable');
    expect(entry.mismatch).toBeUndefined();
  });

  it('copies one line per version, then the browser', () => {
    const report = formatVersionReport(
      [
        { label: 'TMX', version: '9.2.2' },
        { label: 'competition-factory', version: '8.1.1' },
      ],
      'Mozilla/5.0 Test',
    );
    expect(report).toBe('TMX: 9.2.2\ncompetition-factory: 8.1.1\nsettings.versions.browser: Mozilla/5.0 Test');
  });

  it('reads each bundled library version from the installed package', () => {
    // pdf-factory is a hard dependency, so a build that cannot read it has lost the plugin, not the library
    expect(bundledLibraryVersions['pdf-factory']).toMatch(/^\d+\.\d+\.\d+/);
    for (const version of Object.values(bundledLibraryVersions)) expect(version).toMatch(/^\d+\.\d+\.\d+/);
  });
});
