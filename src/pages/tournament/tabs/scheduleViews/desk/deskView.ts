/**
 * The Schedule Desk view: the venue's today in three columns (Queue, On court, Completed), drawn by the components
 * Desk board from the components Desk model. TMX supplies the day's data, writes what the operator does, and fills
 * the right panel with the day's stats.
 *
 * - **Refresh:** on every applied mutation (local or remote), batched to one rebuild per task, as the check-in desk
 *   does. The board keeps scroll and focus across a rebuild.
 * - **Sorts:** the Queue grouping is the scheduled catalog's own (shared with the Grid); the On court and Completed
 *   sorts are the Desk's.
 * - **Venue midnight:** checked every half minute. The Desk leaves for Grid once its date is no longer today, and not
 *   while a score entry is open (`deskBoundary`).
 */
import { readScheduledGroupBy, writeScheduledGroupBy } from '../gridViewStorage';
import { isScoringActive } from 'services/transitions/activeScoringGuard';
import { onMutationApplied } from 'services/mutation/mutationObservers';
import { buildDeskModel, createDeskBoard } from 'courthive-components';
import { venueTimeZone, venueToday } from 'functions/venueTimeFrame';
import { deskInputs, readDeskDay, type DeskDay } from './deskData';
import { deskCall, deskMove, deskScore } from './deskActions';
import { buildDeskStatsPanel } from './deskStatsPanel';
import { deskBoundary } from './deskAvailability';
import { getDeskLabels } from './deskLabels';

// constants and types
import type { CompletedSort, DeskBoard, DeskSorts, FinishingOrderMemory, OnCourtSort } from 'courthive-components';

import './deskView.css';

const SORTS_KEY = 'schedule:desk:sorts';
const COLUMN_KEY = 'schedule:desk:column';
const MIDNIGHT_CHECK_MS = 30_000;

function readSorts(): DeskSorts {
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
  return { queue: readScheduledGroupBy(), onCourt, completed, completedReversed: !!stored.completedReversed };
}

function writeSorts(sorts: DeskSorts): void {
  writeScheduledGroupBy(sorts.queue);
  try {
    const { onCourt, completed, completedReversed } = sorts;
    localStorage.setItem(SORTS_KEY, JSON.stringify({ onCourt, completed, completedReversed }));
  } catch {
    // storage unavailable: the sorts last for the session
  }
}

export interface DeskView {
  refresh: () => void;
  /** A score entry is open: an install of the server's record waits for it. */
  isBusy: () => boolean;
  destroy: () => void;
}

export function renderDeskView(container: HTMLElement, date: string, onLeave: () => void): DeskView {
  const stats = buildDeskStatsPanel();
  let sorts = readSorts();
  let finishingOrder: FinishingOrderMemory | undefined;
  let board: DeskBoard | undefined;
  let day: DeskDay | undefined;
  let disposed = false;
  let scheduled = false;

  const refresh = () => {
    if (disposed) return;
    day = readDeskDay(date);
    const result = buildDeskModel(deskInputs({ date, day, sorts, venueTimeZone: venueTimeZone(), finishingOrder }));
    finishingOrder = result.finishingOrder;
    board = result;
    desk.update(result);
    stats.update(result);
  };

  const record = (matchUpId: string) => day?.originals.get(matchUpId);

  const desk = createDeskBoard({
    labels: getDeskLabels(),
    storageKey: COLUMN_KEY,
    panels: { right: stats.element },
    onSortChange: (column, sort) => {
      if (column === 'queue') sorts = { ...sorts, queue: sort as DeskSorts['queue'] };
      else if (column === 'onCourt') sorts = { ...sorts, onCourt: sort as OnCourtSort };
      else sorts = { ...sorts, completed: sort as CompletedSort };
      writeSorts(sorts);
      refresh();
    },
    onAction: (action, card) => {
      const matchUp = record(card.matchUpId);
      if (!matchUp || !board) return;
      if (action.kind === 'score') deskScore(matchUp, refresh);
      else if (action.kind === 'call') deskCall(matchUp, date, refresh);
      else {
        const queueIds = new Set(board.columns[0].groups.flatMap((group) => group.cards.map((c) => c.matchUpId)));
        const queueMatchUps = [...(day?.originals.values() ?? [])].filter((m) => queueIds.has(m.matchUpId));
        const direction = action.kind === 'moveUp' ? 'up' : 'down';
        deskMove({ board, queueMatchUps, matchUpId: card.matchUpId, direction, onDone: refresh });
      }
    },
  });
  desk.element.classList.add('tmx-desk');
  container.appendChild(desk.element);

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
    const boundary = deskBoundary({ deskDate: date, venueToday: venueToday(), scoringActive: isScoringActive() });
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
      desk.destroy();
    },
  };
}
