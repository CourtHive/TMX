/**
 * The Schedule Queue view: the venue's today in three columns (Waiting, On court, Completed), drawn by the components
 * Queue board from the components Queue model. TMX supplies the day's data, writes what the operator does, and fills
 * the right panel with the day's stats.
 *
 * - **Refresh:** on every applied mutation (local or remote), batched to one rebuild per task, as the check-in desk
 *   does. The board keeps scroll and focus across a rebuild.
 * - **Sorts:** the Waiting grouping is the scheduled catalog's own (shared with the Grid); the On court and Completed
 *   sorts are the Queue's.
 * - **Venue midnight:** checked every half minute. The Queue leaves for Grid once its date is no longer today, and not
 *   while a score entry is open (`queueBoundary`).
 */
import { readScheduledGroupBy, writeScheduledGroupBy } from '../gridViewStorage';
import { isScoringActive } from 'services/transitions/activeScoringGuard';
import { onMutationApplied } from 'services/mutation/mutationObservers';
import { buildQueueModel, createQueueBoard } from 'courthive-components';
import { venueTimeZone, venueToday } from 'functions/venueTimeFrame';
import { queueInputs, readQueueDay, type QueueDay } from './queueData';
import { queueCall, queueMove, queueScore } from './queueActions';
import { buildQueueStatsPanel } from './queueStatsPanel';
import { queueBoundary } from './queueAvailability';
import { getQueueLabels } from './queueLabels';

// constants and types
import type { CompletedSort, QueueBoard, QueueSorts, FinishingOrderMemory, OnCourtSort } from 'courthive-components';

import './queueView.css';

const SORTS_KEY = 'schedule:queue:sorts';
const COLUMN_KEY = 'schedule:queue:column';
const MIDNIGHT_CHECK_MS = 30_000;

function readSorts(): QueueSorts {
  let stored: any;
  try {
    stored = JSON.parse(localStorage.getItem(SORTS_KEY) ?? '{}') ?? {};
  } catch {
    stored = {};
  }
  const onCourt: OnCourtSort = stored.onCourt === 'finishingNext' ? 'finishingNext' : 'court';
  const completed: CompletedSort = ['finish', 'competitiveness', 'court'].includes(stored.completed)
    ? stored.completed
    : 'finish';
  return { waiting: readScheduledGroupBy(), onCourt, completed, completedReversed: !!stored.completedReversed };
}

function writeSorts(sorts: QueueSorts): void {
  writeScheduledGroupBy(sorts.waiting);
  try {
    const { onCourt, completed, completedReversed } = sorts;
    localStorage.setItem(SORTS_KEY, JSON.stringify({ onCourt, completed, completedReversed }));
  } catch {
    // storage unavailable: the sorts last for the session
  }
}

export interface QueueView {
  refresh: () => void;
  /** A score entry is open: an install of the server's record waits for it. */
  isBusy: () => boolean;
  destroy: () => void;
}

export function renderQueueView(container: HTMLElement, date: string, onLeave: () => void): QueueView {
  const stats = buildQueueStatsPanel();
  let sorts = readSorts();
  let finishingOrder: FinishingOrderMemory | undefined;
  let board: QueueBoard | undefined;
  let day: QueueDay | undefined;
  let disposed = false;
  let scheduled = false;

  const refresh = () => {
    if (disposed) return;
    day = readQueueDay(date);
    const result = buildQueueModel(queueInputs({ date, day, sorts, venueTimeZone: venueTimeZone(), finishingOrder }));
    finishingOrder = result.finishingOrder;
    board = result;
    queue.update(result);
    stats.update(result);
  };

  const record = (matchUpId: string) => day?.originals.get(matchUpId);

  const queue = createQueueBoard({
    labels: getQueueLabels(),
    storageKey: COLUMN_KEY,
    panels: { right: stats.element },
    onSortChange: (column, sort) => {
      if (column === 'waiting') sorts = { ...sorts, waiting: sort as QueueSorts['waiting'] };
      else if (column === 'onCourt') sorts = { ...sorts, onCourt: sort as OnCourtSort };
      else sorts = { ...sorts, completed: sort as CompletedSort };
      writeSorts(sorts);
      refresh();
    },
    onAction: (action, card) => {
      const matchUp = record(card.matchUpId);
      if (!matchUp || !board) return;
      if (action.kind === 'score') queueScore(matchUp, refresh);
      else if (action.kind === 'call') queueCall(matchUp, date, refresh);
      else {
        const queueIds = new Set(board.columns[0].groups.flatMap((group) => group.cards.map((c) => c.matchUpId)));
        const queueMatchUps = [...(day?.originals.values() ?? [])].filter((m) => queueIds.has(m.matchUpId));
        const direction = action.kind === 'moveUp' ? 'up' : 'down';
        queueMove({ board, queueMatchUps, matchUpId: card.matchUpId, direction, onDone: refresh });
      }
    },
  });
  queue.element.classList.add('tmx-queue');
  container.appendChild(queue.element);

  const unsubscribe = onMutationApplied(() => {
    if (scheduled || disposed) return;
    scheduled = true;
    queueMicrotask(() => {
      scheduled = false;
      refresh();
    });
  });

  const midnight = setInterval(() => {
    if (disposed) return;
    const boundary = queueBoundary({ queueDate: date, venueToday: venueToday(), scoringActive: isScoringActive() });
    if (boundary === 'leave') onLeave();
  }, MIDNIGHT_CHECK_MS);

  refresh();

  return {
    refresh,
    isBusy: () => !disposed && isScoringActive(),
    destroy: () => {
      disposed = true;
      clearInterval(midnight);
      unsubscribe();
      queue.destroy();
    },
  };
}
