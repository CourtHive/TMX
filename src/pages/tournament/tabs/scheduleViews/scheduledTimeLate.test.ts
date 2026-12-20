import { LATE_GRACE_MINUTES, minutesLate, scheduledTimeLate } from './scheduledTimeLate';
import { describe, expect, it } from 'vitest';

// constants and types
import type { LateSource } from './scheduledTimeLate';

const ZONE = 'America/New_York';
const DAY = '2026-12-12';
/** A venue wall clock on DAY as an instant: December is UTC-5 in New York. */
const at = (clock: string) => new Date(`${DAY}T${clock}:00-05:00`);

const waiting = (schedule: LateSource['schedule'] = {}, matchUpStatus = 'TO_BE_PLAYED'): LateSource => ({
  matchUpStatus,
  schedule: { scheduledDate: DAY, scheduledTime: '16:00', ...schedule },
});

describe('minutesLate — a scheduled time that has passed with the matchUp still waiting', () => {
  it('is not late before the time, at the time, or inside the grace period', () => {
    expect(minutesLate(waiting(), at('15:59'), ZONE)).toBeUndefined();
    expect(minutesLate(waiting(), at('16:00'), ZONE)).toBeUndefined();
    expect(minutesLate(waiting(), at('16:09'), ZONE)).toBeUndefined();
  });

  it('counts from the scheduled time once the grace period is over', () => {
    expect(LATE_GRACE_MINUTES).toBe(10);
    expect(minutesLate(waiting(), at('16:10'), ZONE)).toBe(10);
    expect(minutesLate(waiting(), at('16:25'), ZONE)).toBe(25);
    expect(minutesLate(waiting(), at('17:05'), ZONE)).toBe(65);
  });

  it('reads the clock in the venue zone, not in UTC or the operator zone', () => {
    // 21:25Z is 16:25 in New York and 13:25 in Los Angeles.
    const instant = new Date(`${DAY}T21:25:00Z`);
    expect(minutesLate(waiting(), instant, ZONE)).toBe(25);
    expect(minutesLate(waiting(), instant, 'America/Los_Angeles')).toBeUndefined();
  });

  it('counts a NOT_BEFORE time: the participants were told that time', () => {
    expect(minutesLate(waiting({ timeModifiers: ['NOT_BEFORE'] }), at('16:25'), ZONE)).toBe(25);
  });

  it('does not count FOLLOWED_BY, which names an order rather than a clock time', () => {
    expect(minutesLate(waiting({ timeModifiers: ['FOLLOWED_BY'] }), at('16:25'), ZONE)).toBeUndefined();
  });

  it('is only ever late on the venue today', () => {
    const yesterday = waiting({ scheduledDate: '2026-12-11' });
    const tomorrow = waiting({ scheduledDate: '2026-12-13' });
    expect(minutesLate(yesterday, at('16:25'), ZONE)).toBeUndefined();
    expect(minutesLate(tomorrow, at('16:25'), ZONE)).toBeUndefined();
    // 23:30 in New York is already the 13th in UTC; the 12th is still the venue's today.
    expect(minutesLate(waiting(), at('23:30'), ZONE)).toBe(450);
  });

  it('is not late once called, in progress or completed', () => {
    expect(minutesLate(waiting({ calledAt: `${DAY}T21:05:00Z` }), at('16:25'), ZONE)).toBeUndefined();
    expect(minutesLate(waiting({}, 'IN_PROGRESS'), at('16:25'), ZONE)).toBeUndefined();
    expect(minutesLate(waiting({}, 'COMPLETED'), at('16:25'), ZONE)).toBeUndefined();
    expect(minutesLate(waiting({}, 'WALKOVER'), at('16:25'), ZONE)).toBeUndefined();
  });

  it('answers nothing rather than guessing when it cannot place the time', () => {
    expect(minutesLate(undefined, at('16:25'), ZONE)).toBeUndefined();
    expect(minutesLate(waiting({ scheduledTime: undefined }), at('16:25'), ZONE)).toBeUndefined();
    expect(minutesLate(waiting({ scheduledTime: 'soon' }), at('16:25'), ZONE)).toBeUndefined();
    expect(minutesLate(waiting(), new Date(Number.NaN), ZONE)).toBeUndefined();
    expect(minutesLate(waiting(), at('16:25'), 'Not/AZone')).toBeUndefined();
  });
});

describe('scheduledTimeLate — what the card draws', () => {
  it('is undefined when the matchUp is not late', () => {
    expect(scheduledTimeLate(waiting(), at('16:05'), ZONE)).toBeUndefined();
  });

  it('never times a BYE, even when the court slot keeps its original time', () => {
    const scheduled = waiting({ scheduledTime: '08:30' });
    const now = at('09:54');
    expect(scheduledTimeLate(scheduled, now, ZONE)?.label).toBe('+1h 24m');
    expect(scheduledTimeLate({ ...scheduled, matchUpStatus: 'BYE' }, now, ZONE)).toBeUndefined();
    expect(scheduledTimeLate({ ...scheduled, sides: [{}, { bye: true }] }, now, ZONE)).toBeUndefined();
  });

  it('labels the elapsed time and says it in words', () => {
    expect(scheduledTimeLate(waiting(), at('16:25'), ZONE)).toEqual({
      label: '+25m',
      title: 'Scheduled 16:00, 25m ago.',
    });
    expect(scheduledTimeLate(waiting(), at('17:05'), ZONE)?.label).toBe('+1h 5m');
  });
});
