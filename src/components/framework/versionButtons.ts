import { getFactoryMismatch, getUpdateVersion, hasUpdate, onVersionChange } from 'services/version/versionStatus';
import { reloadForUpdate } from 'services/version/reloadForUpdate';
import { i18next, t } from 'i18n';
import tippy from 'tippy.js';

export function mountVersionButtons(anchor: HTMLElement): void {
  const update = document.createElement('button');
  const version = document.createElement('button');
  for (const button of [update, version]) {
    button.type = 'button';
    button.className = 'navbar-version';
    anchor.before(button);
  }
  update.dataset.level = 'update';
  update.addEventListener('click', () => void reloadForUpdate());
  const updateTip = tippy(update, { placement: 'bottom', allowHTML: false });
  const versionTip = tippy(version, { placement: 'bottom', allowHTML: false });
  version.addEventListener('click', () => versionTip.show());
  for (const [button, tip] of [
    [update, updateTip],
    [version, versionTip],
  ] as const) {
    button.addEventListener('keydown', (event) => {
      if (event.key === 'Escape') tip.hide();
    });
  }

  function render(): void {
    update.textContent = t('versionNotice.update');
    version.textContent = t('version');
    const deployed = getUpdateVersion();
    update.hidden = !hasUpdate();
    updateTip.setContent(deployed ? t('versionNotice.available', { deployed }) : t('versionNotice.cached'));
    if (update.hidden) updateTip.hide();

    const mismatch = getFactoryMismatch();
    version.hidden = !mismatch;
    if (!mismatch) {
      versionTip.hide();
      return;
    }
    version.dataset.level = mismatch.level;
    const detail = t(`versionNotice.${mismatch.level}`, { client: mismatch.client, server: mismatch.server });
    versionTip.setContent(mismatch.level === 'major' ? detail + ' ' + t('versionNotice.blocked') : detail);
  }
  onVersionChange(render);
  i18next.on('languageChanged', render);
  render();
}
