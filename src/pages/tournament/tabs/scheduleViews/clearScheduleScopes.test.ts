import { CLEAR_SCOPE, clearScopeBuckets, isOnGrid, narrowToListed } from './clearScheduleScopes';
import { describe, expect, it } from 'vitest';

/**
 * The end-of-day scopes (CA 2026-12-20): "unplaced" is the Scheduled tab's list, "unplayed" adds the matchUps on a
 * court; both leave a match under way or completed alone. The three original scopes are pinned so the new ones did
 * not move them.
 */

const DAY = '2026-12-20';
const OTHER_DAY = '2026-12-21';

const UNPLACED_TIME = 'unplaced-time';
const UNPLACED_DATE = 'unplaced-date';
const COURT_NO_ORDER = 'court-no-order';
const UNPLACED_SUSPENDED = 'unplaced-suspended';
const UNPLACED_COMPLETED = 'unplaced-completed';
const UNPLACED_LOCKED = 'unplaced-locked';
const COURT_WAITING = 'court-waiting';
const COURT_IN_PROGRESS = 'court-in-progress';
const COURT_COMPLETED = 'court-completed';
const HIDDEN_COURT_WAITING = 'hidden-court-waiting';
const OTHER_DAY_UNPLACED = 'other-day-unplaced';
const NEVER_SCHEDULED = 'never-scheduled';

const matchUp = (matchUpId: string, schedule: any, extra: any = {}) => ({
  matchUpId,
  matchUpStatus: 'TO_BE_PLAYED',
  schedule,
  ...extra,
});

const onCourt = (courtId: string, courtOrder = 1) => ({ scheduledDate: DAY, courtId, courtOrder });

const MATCHUPS = [
  matchUp(UNPLACED_TIME, { scheduledDate: DAY, scheduledTime: '10:00' }),
  matchUp(UNPLACED_DATE, { scheduledDate: DAY }),
  // A court but no order: on no grid cell, so the Scheduled tab lists it.
  matchUp(COURT_NO_ORDER, { scheduledDate: DAY, courtId: 'C2' }),
  matchUp(UNPLACED_SUSPENDED, { scheduledDate: DAY }, { matchUpStatus: 'SUSPENDED' }),
  matchUp(UNPLACED_COMPLETED, { scheduledDate: DAY }, { matchUpStatus: 'COMPLETED', winningSide: 1 }),
  matchUp(UNPLACED_LOCKED, { scheduledDate: DAY, lock: true }),
  matchUp(COURT_WAITING, onCourt('C1', 1)),
  matchUp(COURT_IN_PROGRESS, onCourt('C1', 2), { matchUpStatus: 'IN_PROGRESS' }),
  matchUp(COURT_COMPLETED, onCourt('C1', 3), { matchUpStatus: 'COMPLETED', winningSide: 2 }),
  matchUp(HIDDEN_COURT_WAITING, onCourt('HIDDEN', 1)),
  matchUp(OTHER_DAY_UNPLACED, { scheduledDate: OTHER_DAY }),
  matchUp(NEVER_SCHEDULED, {}),
];

const buckets = (matchUps = MATCHUPS) =>
  clearScopeBuckets({
    matchUps,
    scheduledDate: DAY,
    isHiddenCourt: (courtId) => courtId === 'HIDDEN',
    isLocked: (m) => !!m.schedule?.lock,
    isCompleted: (status) => status === 'COMPLETED',
  });

const ids = (list: any[]) => list.map((m) => m.matchUpId).sort();

describe('clearScopeBuckets', () => {
  it('unplaced: the day’s matchUps on no grid cell that have not started', () => {
    const bucket = buckets()[CLEAR_SCOPE.DAY_UNPLACED];
    expect(ids(bucket.visible)).toEqual([COURT_NO_ORDER, UNPLACED_DATE, UNPLACED_TIME]);
    expect(ids(bucket.locked)).toEqual([UNPLACED_LOCKED]);
    expect(bucket.hidden).toEqual([]);
  });

  it('unplaced: a court with no order on a hidden column is still cleared, since it is on no cell', () => {
    const bucket = buckets([matchUp('hidden-no-order', { scheduledDate: DAY, courtId: 'HIDDEN' })])[
      CLEAR_SCOPE.DAY_UNPLACED
    ];
    expect(ids(bucket.visible)).toEqual(['hidden-no-order']);
    expect(bucket.hidden).toEqual([]);
  });

  it('unplayed: unplaced and on-court matchUps that have not started; a hidden cell is held back', () => {
    const bucket = buckets()[CLEAR_SCOPE.DAY_UNPLAYED];
    expect(ids(bucket.visible)).toEqual([COURT_NO_ORDER, COURT_WAITING, UNPLACED_DATE, UNPLACED_TIME]);
    expect(ids(bucket.locked)).toEqual([UNPLACED_LOCKED]);
    expect(ids(bucket.hidden)).toEqual([HIDDEN_COURT_WAITING]);
  });

  it('neither end-of-day scope touches a match under way, completed, a BYE or another day', () => {
    const withBye = [...MATCHUPS, matchUp('bye', { scheduledDate: DAY }, { matchUpStatus: 'BYE' })];
    const all = buckets(withBye);
    for (const scope of [CLEAR_SCOPE.DAY_UNPLACED, CLEAR_SCOPE.DAY_UNPLAYED]) {
      const touched = ids([...all[scope].visible, ...all[scope].locked, ...all[scope].hidden]);
      for (const id of [UNPLACED_SUSPENDED, COURT_IN_PROGRESS, UNPLACED_COMPLETED, COURT_COMPLETED, 'bye'])
        expect(touched).not.toContain(id);
      expect(touched).not.toContain(OTHER_DAY_UNPLACED);
    }
  });

  it('keeps the original scopes as they were', () => {
    const all = buckets();
    // Keep completed: an under-way match is still cleared, and anything with a hidden court is held back.
    expect(ids(all[CLEAR_SCOPE.DAY_PENDING].visible)).toEqual([
      COURT_IN_PROGRESS,
      COURT_NO_ORDER,
      COURT_WAITING,
      UNPLACED_DATE,
      UNPLACED_SUSPENDED,
      UNPLACED_TIME,
    ]);
    expect(ids(all[CLEAR_SCOPE.DAY_PENDING].hidden)).toEqual([HIDDEN_COURT_WAITING]);
    expect(ids(all[CLEAR_SCOPE.DAY_ALL].visible)).toContain(COURT_COMPLETED);
    expect(ids(all[CLEAR_SCOPE.ALL].visible)).toContain(OTHER_DAY_UNPLACED);
    expect(ids(all[CLEAR_SCOPE.ALL].visible)).not.toContain(NEVER_SCHEDULED);
  });
});

describe('narrowToListed', () => {
  it('keeps only the listed cards, locks included, and holds nothing back for hidden courts', () => {
    const unplaced = buckets()[CLEAR_SCOPE.DAY_UNPLACED];
    const listed = new Set([UNPLACED_TIME, UNPLACED_LOCKED, UNPLACED_COMPLETED]);
    const narrowed = narrowToListed(unplaced, listed);
    expect(ids(narrowed.visible)).toEqual([UNPLACED_TIME]);
    expect(ids(narrowed.locked)).toEqual([UNPLACED_LOCKED]);
    expect(narrowed.hidden).toEqual([]);
  });
});

describe('isOnGrid', () => {
  it('needs a court and an order', () => {
    expect(isOnGrid({ courtId: 'C1', courtOrder: 1 })).toBe(true);
    expect(isOnGrid({ courtId: 'C1' })).toBe(false);
    expect(isOnGrid({ courtOrder: 1 })).toBe(false);
    expect(isOnGrid(undefined)).toBe(false);
  });
});
