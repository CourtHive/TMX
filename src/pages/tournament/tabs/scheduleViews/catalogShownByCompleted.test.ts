import { shownByCompletedToggle } from './catalogShownByCompleted';
import { describe, expect, it } from 'vitest';

const COMPLETED = new Set(['COMPLETED', 'WALKOVER', 'RETIRED', 'ABANDONED']);
const isCompleted = (status?: string) => COMPLETED.has(status ?? '');

// 113 unscheduled matchUps, 85 completed, none ever scheduled: the catalog's groups total 28
const items = [
  ...Array.from({ length: 85 }, () => ({ matchUpStatus: 'COMPLETED' })),
  ...Array.from({ length: 28 }, () => ({ matchUpStatus: 'TO_BE_PLAYED' })),
];

describe('the Show completed toggle, for the counts beside the grid', () => {
  it('off (the default): completed matchUps are not counted, so the badge reads what the groups hold', () => {
    expect(shownByCompletedToggle(items, false, isCompleted)).toHaveLength(28);
  });

  it('on: every matchUp is counted', () => {
    expect(shownByCompletedToggle(items, true, isCompleted)).toHaveLength(113);
  });
});
