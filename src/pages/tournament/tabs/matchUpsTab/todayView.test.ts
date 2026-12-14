import { TODAY_BUCKETS } from 'components/tables/common/filters/matchUpStatusPredicates';
import { countMatchUpStatuses, getStatusSegments } from './todayView';
import { describe, expect, it } from 'vitest';

const DAY = '2026-08-16';
const OTHER_DAY = '2026-08-17';

// A call stamped at 14:00 LOCAL on the given day, expressed as the ISO instant
// the factory stores — keeps the expectations timezone-independent.
const calledAtOn = (isoDate: string) => new Date(`${isoDate}T14:00:00`).toISOString();

const row = (over: any = {}) => ({
  matchUpStatus: 'TO_BE_PLAYED',
  scheduledDate: DAY,
  readyToScore: false,
  complete: false,
  ...over,
});

describe('getStatusSegments', () => {
  // Guard: buildSegmentedBar renders and totals only the keys it is handed, so a
  // bucket added to the partition without a matching segment would vanish from
  // the bar and be dropped from its total with no other symptom.
  it('renders exactly one segment per Today bucket, in partition order', () => {
    expect(getStatusSegments().map((s) => s.key)).toEqual([...TODAY_BUCKETS]);
  });

  it('labels every segment and gives each a distinct colour', () => {
    const segments = getStatusSegments();
    expect(segments.every((s) => !!s.label && !s.label.includes('pages.matchUps'))).toBe(true);
    expect(new Set(segments.map((s) => s.color)).size).toBe(segments.length);
  });
});

describe('countMatchUpStatuses', () => {
  it('splits ready matchUps into called and readyToScore', () => {
    const items = [
      row({ readyToScore: true, calledAt: calledAtOn(DAY) }),
      row({ readyToScore: true, calledAt: calledAtOn(DAY) }),
      row({ readyToScore: true }),
      row({ matchUpStatus: 'COMPLETED', winningSide: 'side1', complete: true }),
      row({ matchUpStatus: 'IN_PROGRESS' }),
      row({ matchUpStatus: 'INCOMPLETE', score: '2-4 1-3' }),
      row(),
    ];
    expect(countMatchUpStatuses(items)).toEqual({
      complete: 1,
      live: 1,
      suspended: 0,
      incomplete: 1,
      called: 2,
      readyToScore: 1,
      notReady: 1,
    });
  });

  it('counts rows from any selected date, including unscheduled matches', () => {
    const items = [
      row({ readyToScore: true, calledAt: calledAtOn(DAY) }),
      row({ scheduledDate: OTHER_DAY, readyToScore: true, calledAt: calledAtOn(OTHER_DAY) }),
      row({ scheduledDate: undefined, readyToScore: true }),
    ];
    const counts = countMatchUpStatuses(items);
    expect(counts.called).toBe(2);
    expect(counts.readyToScore).toBe(1);
  });

  it('returns zeroed counts for no matches', () => {
    expect(countMatchUpStatuses([])).toEqual({
      complete: 0,
      live: 0,
      suspended: 0,
      incomplete: 0,
      called: 0,
      readyToScore: 0,
      notReady: 0,
    });
  });
});
