import { SYNC_INDICATOR, SYNC_STALE_LABEL } from 'constants/tmxConstants';
import { serverSyncAt } from 'services/staleness/serverSync';
import { t } from 'i18n';

/**
 * The words beside the sync indicator while the local copy is known to be behind the server ("Out of date · updated
 * 14:32"). The icon alone said this only in a hover title, which a touch screen never shows, and the navbar hides
 * its icons below 768px, so on a phone nothing said it at all. The label is a button: activating it does what the
 * icon does (pull the record, unless a draft or a command in flight would be lost).
 *
 * The time is the server write this copy is current as of (`serverSyncAt`), not when it was loaded.
 */

function labelText(tournamentId: string): string {
  const at = serverSyncAt(tournamentId);
  if (at === undefined) return t('remoteMutations.outOfDate');
  const time = new Date(at).toLocaleTimeString(undefined, { hour: 'numeric', minute: '2-digit' });
  return t('remoteMutations.outOfDateSince', { time });
}

export function showStaleLabel(tournamentId: string): void {
  const el = document.getElementById(SYNC_STALE_LABEL);
  if (!el) return;
  el.textContent = labelText(tournamentId);
  el.title = t('remoteMutations.outOfDateAction');
  el.hidden = false;
  if (!el.dataset.bound) {
    el.dataset.bound = '1';
    el.addEventListener('click', () => document.getElementById(SYNC_INDICATOR)?.click());
  }
}

export function hideStaleLabel(): void {
  const el = document.getElementById(SYNC_STALE_LABEL);
  if (el) el.hidden = true;
}
