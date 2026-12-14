/**
 * Shared matchUp status predicates.
 *
 * Single source of truth for status classification used by both the popover
 * status filter and the matchUps-page "Today view" bar. Keeping the bucketing
 * here guarantees the count a segment shows equals the rows you get when you
 * click it to filter.
 *
 * Two vocabularies live here:
 *   - `classifyTodayBucket` — a mutually-exclusive partition into the five
 *     day-of-play buckets the Today bar renders.
 *   - `popoverStatusPredicate` — the human-friendly popover options (which are
 *     intentionally NOT a partition: "To be played" folds in SUSPENDED, etc.).
 */
import { venueCalendarDate } from 'functions/venueTimeFrame';

const WALKOVER_STATUSES = new Set(['WALKOVER', 'DOUBLE_WALKOVER', 'DEFAULTED', 'DOUBLE_DEFAULT']);
const COMPLETE_STATUSES = new Set(['DOUBLE_WALKOVER', 'DOUBLE_DEFAULT', 'CANCELLED', 'ABANDONED']);

// Today-view partition buckets (order defines the segment layout).
export const TODAY_BUCKETS = [
  'complete',
  'live',
  'suspended',
  'incomplete',
  'called',
  'readyToScore',
  'notReady',
] as const;
export type TodayBucket = (typeof TODAY_BUCKETS)[number];

/** Prefix distinguishing bar-driven status tokens from popover tokens. */
export const TODAY_STATUS_PREFIX = 'today:';

function statusOf(rowData: any): string | undefined {
  return rowData?.scoreDetail?.matchUpStatus ?? rowData?.matchUpStatus;
}

function isComplete(rowData: any): boolean {
  const status = statusOf(rowData);
  return !!(rowData.winningSide || rowData.complete || (status && COMPLETE_STATUSES.has(status)));
}

/**
 * True when the row carries a `calledAt` stamp belonging to the day it is
 * scheduled on. `calledAt` is a full ISO instant and survives a reschedule as
 * historical record (only an explicit unschedule clears it), so a stamp from an
 * earlier day must not make a match look called for today. Resolved in the
 * VENUE's zone — `scheduledDate` is a venue calendar day, so the day `calledAt`
 * falls on has to be read on the same clock, which is also what the calledAt
 * column and the Call Timing Variance report now do.
 */
function isCalledForScheduledDay(rowData: any): boolean {
  const calledAt = rowData?.calledAt;
  if (!calledAt) return false;
  const calledDay = venueCalendarDate(calledAt, rowData.venueTimeZone);
  if (!calledDay) return false;
  if (!rowData.scheduledDate) return true;
  return calledDay === rowData.scheduledDate;
}

/**
 * Mutually-exclusive classification of a matchUp into a Today-view bucket.
 * Precedence: complete → incomplete → suspended → live → called → readyToScore → notReady.
 *
 * `incomplete` (CA 2026-12-14, Battle of Boca): a match stopped part-way that has to be resumed — rain, light. It
 * carries a partial score and no winner, so without its own bucket it fell through to `live`, and the director could
 * not find the matches to put back on court the next morning.
 *
 * `called` splits the ready-to-score population: matches already sent on court
 * (a `calledAt` stamp for their scheduled day) versus those still waiting to be
 * called, which is the distinction a director scans the bar for.
 */
export function classifyTodayBucket(rowData: any): TodayBucket {
  const status = statusOf(rowData);
  if (isComplete(rowData)) return 'complete';
  if (status === 'INCOMPLETE') return 'incomplete';
  if (status === 'SUSPENDED') return 'suspended';
  if (status === 'IN_PROGRESS' || (rowData.score && !rowData.winningSide)) return 'live';
  if (rowData.readyToScore) return isCalledForScheduledDay(rowData) ? 'called' : 'readyToScore';
  return 'notReady';
}

/**
 * The status chips (CA 2026-11-08): buckets every matchUp falls in exactly one of, so chips combine without counting a
 * match twice. The Today partition, with called, ready to score and not ready folded into "to be played".
 */
export const STATUS_BUCKETS = ['toBePlayed', 'live', 'suspended', 'incomplete', 'complete'] as const;
export type StatusBucket = (typeof STATUS_BUCKETS)[number];

export function statusBucketOf(rowData: any): StatusBucket {
  const bucket = classifyTodayBucket(rowData);
  if (bucket === 'complete' || bucket === 'live' || bucket === 'suspended' || bucket === 'incomplete') return bucket;
  return 'toBePlayed';
}

/** Predicate for the popover status options (not a partition). */
export function popoverStatusPredicate(rowData: any, filterValue: string): boolean {
  const status = statusOf(rowData);
  // Not a status at all — a director's schedule pin. It shares the popover
  // because that is the one filter surface the matchUps table has, and
  // `scheduleLocked` is already decided by the factory predicate at map time.
  if (filterValue === 'scheduleLocked') return !!rowData.scheduleLocked;
  if (filterValue === 'toBePlayed') return status === 'TO_BE_PLAYED' || status === 'SUSPENDED';
  if (filterValue === 'suspended') return status === 'SUSPENDED';
  if (filterValue === 'incomplete') return status === 'INCOMPLETE';
  if (filterValue === 'readyToScore') {
    return rowData.readyToScore && !rowData.score && !rowData.winningSide && !COMPLETE_STATUSES.has(status ?? '');
  }
  if (filterValue === 'complete') return isComplete(rowData);
  if (filterValue === 'retired') return status === 'RETIRED';
  if (filterValue === 'irregularEnding') return status === 'DEFAULTED' || status === 'WALKOVER';
  // ABANDONED / CANCELLED are non-directing (voided, no winner) — a distinct
  // category from irregular endings, which produce a winner.
  if (filterValue === 'abandoned') return status === 'ABANDONED';
  if (filterValue === 'cancelled') return status === 'CANCELLED';
  return true;
}

/** Predicate for a WALKOVER/defaulted competitiveness profile bucket. */
export function isWalkoverProfile(rowData: any): boolean {
  const status = statusOf(rowData);
  return !!status && WALKOVER_STATUSES.has(status);
}
