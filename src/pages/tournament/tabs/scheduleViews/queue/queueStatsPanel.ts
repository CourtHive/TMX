/**
 * The Schedule Queue's right panel: the day's stats (`queueStats`), as a definition list.
 */
import { queueStats } from './queueStats';
import { t } from 'i18n';

// constants and types
import type { QueueBoard } from 'courthive-components';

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

export function buildQueueStatsPanel(): { element: HTMLElement; update: (board: QueueBoard) => void } {
  const element = document.createElement('section');
  element.className = 'tmx-queue-stats';
  const title = document.createElement('h3');
  title.textContent = t('queue.stats.title');
  const list = document.createElement('dl');
  element.append(title, list);

  const update = (board: QueueBoard) => {
    const stats = queueStats(board);
    list.replaceChildren();
    row(list, t('queue.stats.completed'), String(stats.completed), 'completed');
    row(list, t('queue.stats.remaining'), String(stats.remaining), 'remaining');
    row(list, t('queue.stats.onCourt'), String(stats.onCourt), 'onCourt');
    row(
      list,
      t('queue.stats.liveScores'),
      t('queue.stats.ofLive', { covered: stats.liveCovered, live: stats.live }),
      'live',
    );
    const average =
      stats.averageMinutes === undefined ? '—' : t('queue.stats.minutes', { minutes: stats.averageMinutes });
    row(list, t('queue.stats.averageMatch'), average, 'average');
    for (const [band, count] of stats.bands) {
      row(list, BAND_KEYS[band] ? t(BAND_KEYS[band]) : band, String(count), `band-${band}`);
    }
  };
  return { element, update };
}
