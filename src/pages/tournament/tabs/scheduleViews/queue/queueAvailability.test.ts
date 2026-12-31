import { queueAvailable, queueBoundary } from './queueAvailability';
import { describe, expect, it } from 'vitest';

const TODAY = '2026-12-26';
const YESTERDAY = '2026-12-25';
const TOMORROW = '2026-12-27';

describe('queueAvailable', () => {
  it('offers the Queue only on the venue’s today', () => {
    expect(queueAvailable(TODAY, TODAY)).toBe(true);
    expect(queueAvailable(YESTERDAY, TODAY)).toBe(false);
    expect(queueAvailable(TOMORROW, TODAY)).toBe(false);
  });

  it('offers nothing when either date is unresolved', () => {
    expect(queueAvailable(undefined, TODAY)).toBe(false);
    expect(queueAvailable(TODAY, undefined)).toBe(false);
    expect(queueAvailable('', '')).toBe(false);
  });
});

describe('queueBoundary', () => {
  it('stays while the Queue’s date is still today', () => {
    expect(queueBoundary({ queueDate: TODAY, venueToday: TODAY, scoringActive: true })).toBe('stay');
  });

  it('leaves at the venue’s midnight when no score entry is open', () => {
    expect(queueBoundary({ queueDate: TODAY, venueToday: TOMORROW, scoringActive: false })).toBe('leave');
  });

  it('waits at midnight while a score entry is open, then leaves once it closes', () => {
    expect(queueBoundary({ queueDate: TODAY, venueToday: TOMORROW, scoringActive: true })).toBe('wait');
    expect(queueBoundary({ queueDate: TODAY, venueToday: TOMORROW, scoringActive: false })).toBe('leave');
  });

  it('leaves when the venue’s day cannot be resolved', () => {
    expect(queueBoundary({ queueDate: TODAY, venueToday: undefined, scoringActive: false })).toBe('leave');
  });
});
