/**
 * The Schedule Desk's right panel: the day's stats (`deskStats`), as a definition list.
 */
import { deskStats } from './deskStats';
import { t } from 'i18n';

// constants and types
import type { DeskBoard } from 'courthive-components';

const BAND_KEYS: Record<string, string> = {
  COMPETITIVE: 'pages.matchUps.competitive',
  ROUTINE: 'pages.matchUps.routine',
  DECISIVE: 'pages.matchUps.decisive',
  WALKOVER: 'pages.matchUps.walkover',
};

function row(list: HTMLElement, term: string, value: string, key: string): void {
  const dt = document.createElement('dt');
  dt.textContent = term;
  const dd = document.createElement('dd');
  dd.textContent = value;
  dd.dataset.stat = key;
  list.append(dt, dd);
}

export function buildDeskStatsPanel(): { element: HTMLElement; update: (board: DeskBoard) => void } {
  const element = document.createElement('section');
  element.className = 'tmx-desk-stats';
  const title = document.createElement('h3');
  title.textContent = t('desk.stats.title');
  const list = document.createElement('dl');
  element.append(title, list);

  const update = (board: DeskBoard) => {
    const stats = deskStats(board);
    list.replaceChildren();
    row(list, t('desk.stats.completed'), String(stats.completed), 'completed');
    row(list, t('desk.stats.remaining'), String(stats.remaining), 'remaining');
    row(list, t('desk.stats.onCourt'), String(stats.onCourt), 'onCourt');
    row(
      list,
      t('desk.stats.liveScores'),
      t('desk.stats.ofLive', { covered: stats.liveCovered, live: stats.live }),
      'live',
    );
    const average =
      stats.averageMinutes === undefined ? '—' : t('desk.stats.minutes', { minutes: stats.averageMinutes });
    row(list, t('desk.stats.averageMatch'), average, 'average');
    for (const [band, count] of stats.bands) {
      row(list, BAND_KEYS[band] ? t(BAND_KEYS[band]) : band, String(count), `band-${band}`);
    }
  };
  return { element, update };
}
