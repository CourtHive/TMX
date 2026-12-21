/**
 * What each Clear Schedule option clears. Pure: the caller hands in the matchUps and the predicates that need the
 * engine or the page (hidden courts, locks, completion), so every scope can be tested in node.
 *
 *   day-unplaced  — dated this day, not on the grid: the Scheduled tab's list (CA 2026-12-20)
 *   day-unplayed  — dated this day, not started: unplaced or on a court (CA 2026-12-20)
 *   day-pending   — dated this day, not completed (an under-way match included)
 *   day-all       — dated this day, completed included
 *   all           — every date, completed included
 *
 * The two end-of-day scopes leave a match that is under way alone (`UNDER_WAY_STATUSES`, as carryover does): a
 * suspended or part-played match keeps its court and time, to be resumed.
 */
import { UNDER_WAY_STATUSES } from './carryoverAnalysis';

export const CLEAR_SCOPE = {
  DAY_UNPLACED: 'day-unplaced',
  DAY_UNPLAYED: 'day-unplayed',
  DAY_PENDING: 'day-pending',
  DAY_ALL: 'day-all',
  ALL: 'all',
} as const;
export type ClearScope = (typeof CLEAR_SCOPE)[keyof typeof CLEAR_SCOPE];

export type ClearBucket = {
  /** cleared */
  visible: any[];
  /** in scope but placed on a hidden court: left alone, and the confirmation offers to show the courts */
  hidden: any[];
  /** in scope and visible, but pinned: the engine skips these */
  locked: any[];
};

/**
 * On a grid cell: the grid places a matchUp by court AND order (the factory's `courtGridRows`). A matchUp with a
 * court but no order is on no cell; the Scheduled tab lists it, to be placed again.
 */
export function isOnGrid(schedule: any): boolean {
  return !!(schedule?.courtId && schedule?.courtOrder);
}

export function hasScheduleData(schedule: any): boolean {
  return !!(schedule?.scheduledDate || schedule?.scheduledTime || schedule?.courtId || schedule?.courtOrder);
}

type ClearScopeParams = {
  matchUps: any[];
  scheduledDate: string;
  isHiddenCourt: (courtId: string) => boolean;
  isLocked: (matchUp: any) => boolean;
  isCompleted: (matchUpStatus?: string) => boolean;
};

export function clearScopeBuckets({
  matchUps,
  scheduledDate,
  isHiddenCourt,
  isLocked,
  isCompleted,
}: ClearScopeParams): Record<ClearScope, ClearBucket> {
  const scheduled = matchUps.filter((m) => hasScheduleData(m.schedule));

  const onHiddenCourt = (m: any) => !!m.schedule?.courtId && isHiddenCourt(m.schedule.courtId);
  const isOnDate = (m: any) => m.schedule?.scheduledDate === scheduledDate;
  const isPending = (m: any) => !isCompleted(m.matchUpStatus) && !m.winningSide;
  const notStarted = (m: any) => isPending(m) && !UNDER_WAY_STATUSES.has(m.matchUpStatus) && m.matchUpStatus !== 'BYE';
  const isUnplaced = (m: any) => !isOnGrid(m.schedule);

  // An unplaced matchUp sits on no cell, so whether its court's column is shown does not matter to it. The three
  // original scopes keep their rule: any matchUp with a court on a hidden column is left alone.
  const onHiddenCell = (m: any) => isOnGrid(m.schedule) && onHiddenCourt(m);

  const split = (filter: (m: any) => boolean, isHidden: (m: any) => boolean): ClearBucket => {
    const inScope = scheduled.filter(filter);
    const shown = inScope.filter((m) => !isHidden(m));
    // Locked matchUps are left out of `visible` because the engine skips them: counting them would promise
    // "will clear 12" and then clear 9.
    return {
      visible: shown.filter((m) => !isLocked(m)),
      locked: shown.filter(isLocked),
      hidden: inScope.filter(isHidden),
    };
  };

  return {
    [CLEAR_SCOPE.DAY_UNPLACED]: split(
      (m) => isOnDate(m) && isUnplaced(m) && notStarted(m),
      () => false,
    ),
    [CLEAR_SCOPE.DAY_UNPLAYED]: split((m) => isOnDate(m) && notStarted(m), onHiddenCell),
    [CLEAR_SCOPE.DAY_PENDING]: split((m) => isOnDate(m) && isPending(m), onHiddenCourt),
    [CLEAR_SCOPE.DAY_ALL]: split(isOnDate, onHiddenCourt),
    [CLEAR_SCOPE.ALL]: split(() => true, onHiddenCourt),
  };
}

/** The unplaced scope narrowed to the cards a list shows (the Scheduled tab after its search and filters). */
export function narrowToListed(bucket: ClearBucket, listedIds: Set<string>): ClearBucket {
  const listed = (m: any) => listedIds.has(m.matchUpId);
  return { visible: bucket.visible.filter(listed), locked: bucket.locked.filter(listed), hidden: [] };
}
