import { deskAvailable, deskBoundary } from './deskAvailability';
import { describe, expect, it } from 'vitest';

const TODAY = '2026-12-26';
const YESTERDAY = '2026-12-25';
const TOMORROW = '2026-12-27';

describe('deskAvailable', () => {
  it('offers the Desk only on the venue’s today', () => {
    expect(deskAvailable(TODAY, TODAY)).toBe(true);
    expect(deskAvailable(YESTERDAY, TODAY)).toBe(false);
    expect(deskAvailable(TOMORROW, TODAY)).toBe(false);
  });

  it('offers nothing when either date is unresolved', () => {
    expect(deskAvailable(undefined, TODAY)).toBe(false);
    expect(deskAvailable(TODAY, undefined)).toBe(false);
    expect(deskAvailable('', '')).toBe(false);
  });
});

describe('deskBoundary', () => {
  it('stays while the Desk’s date is still today', () => {
    expect(deskBoundary({ deskDate: TODAY, venueToday: TODAY, scoringActive: true })).toBe('stay');
  });

  it('leaves at the venue’s midnight when no score entry is open', () => {
    expect(deskBoundary({ deskDate: TODAY, venueToday: TOMORROW, scoringActive: false })).toBe('leave');
  });

  it('waits at midnight while a score entry is open, then leaves once it closes', () => {
    expect(deskBoundary({ deskDate: TODAY, venueToday: TOMORROW, scoringActive: true })).toBe('wait');
    expect(deskBoundary({ deskDate: TODAY, venueToday: TOMORROW, scoringActive: false })).toBe('leave');
  });

  it('leaves when the venue’s day cannot be resolved', () => {
    expect(deskBoundary({ deskDate: TODAY, venueToday: undefined, scoringActive: false })).toBe('leave');
  });
});
