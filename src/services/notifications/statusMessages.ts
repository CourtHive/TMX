import { markUpdateCached } from 'services/version/versionStatus';
import { tmxToast } from './tmxToast';
import { t } from 'i18n';

export function updateReady(): void {
  markUpdateCached();
}

export function popupsBlocked(): void {
  const message = `${t('phrases.blocked')}. ${t('phrases.enablepopups')}`;
  tmxToast({ intent: 'is-danger', message });
}
