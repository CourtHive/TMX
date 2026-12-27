import { courtLateness, latenessBand } from './courtLateness';
import { describe, expect, it } from 'vitest';

const DATE = '2026-12-19';
const TZ = 'UTC';
const at = (clock: string) => `${DATE}T${clock}:00.000Z`;
const courts = [
  { courtId: 'c1', courtName: 'Court 1' },
  { courtId: 'c2', courtName: 'Court 2' },
];

const matchUp = (
  matchUpId: string,
  courtId: string,
  schedule: Record<string, any>,
  matchUpStatus = 'TO_BE_PLAYED',
) => ({
  matchUpId,
  matchUpStatus,
  sides: [{ participant: { participantName: 'A' } }, { participant: { participantName: 'B' } }],
  schedule: { scheduledDate: DATE, courtId, ...schedule },
});

const run = (matchUps: any[], now = at('14:00')) =>
  courtLateness({ matchUps, courts, scheduledDate: DATE, now: new Date(now), timeZone: TZ });

describe('courtLateness', () => {
  it('lateness is the call time minus the planned time, in planned order', () => {
    const [c1] = run([
      matchUp('m2', 'c1', { scheduledTime: '11:00', calledAt: at('11:25') }, 'COMPLETED'),
      matchUp('m1', 'c1', { scheduledTime: '09:00', calledAt: at('08:52') }, 'COMPLETED'),
    ]);
    expect(c1.points.map((p) => [p.matchUpId, p.lateMinutes, p.waiting])).toEqual([
      ['m1', -8, false],
      ['m2', 25, false],
    ]);
    expect(c1.current).toBe(25);
    expect(c1.worst).toBe(25);
    expect(c1.calledCount).toBe(2);
  });

  it('a matchUp past its planned time and not called is waiting, for as long as it has waited', () => {
    const [c1] = run([
      matchUp('m1', 'c1', { scheduledTime: '12:00', calledAt: at('12:05') }, 'COMPLETED'),
      matchUp('m2', 'c1', { scheduledTime: '13:00' }),
    ]);
    const waiting = c1.points.find((p) => p.matchUpId === 'm2');
    expect(waiting).toMatchObject({ waiting: true, lateMinutes: 60 });
    expect(c1.current).toBe(60);
    expect(c1.waitingCount).toBe(1);
  });

  it('a matchUp not yet due, or inside the grace period, has no point yet', () => {
    const [c1] = run([
      matchUp('m1', 'c1', { scheduledTime: '13:55' }),
      matchUp('m2', 'c1', { scheduledTime: '15:00' }),
    ]);
    expect(c1.points).toEqual([]);
    expect(c1.planned).toBe(true);
  });

  it('a court with no planned times has nothing to compare against, and no plan is estimated', () => {
    const [, c2] = run([
      matchUp('m1', 'c2', { calledAt: at('10:00') }, 'COMPLETED'),
      matchUp('m2', 'c2', { scheduledTime: '11:00', timeModifiers: ['FOLLOWED_BY'], calledAt: at('11:30') }),
    ]);
    expect(c2.planned).toBe(false);
    expect(c2.points).toEqual([]);
  });

  it('only the viewed date and the given courts count', () => {
    const other = matchUp('m9', 'c1', { scheduledTime: '09:00', calledAt: at('09:30') });
    other.schedule.scheduledDate = '2026-12-18';
    const result = run([other, matchUp('m3', 'c3', { scheduledTime: '09:00', calledAt: at('09:30') })]);
    expect(result.map((c) => c.points.length)).toEqual([0, 0]);
  });

  it('on a past day nothing is waiting', () => {
    const [c1] = run([matchUp('m1', 'c1', { scheduledTime: '09:00' })], '2026-12-20T10:00:00.000Z');
    expect(c1.points).toEqual([]);
  });

  // A day run through a dispatch board that never writes `calledAt` (CA, 2026-12-26).
  it('a matchUp played with no call time has no point, and is counted', () => {
    const [c1, c2] = run([
      matchUp('m1', 'c1', { scheduledTime: '09:00', scoredTime: at('10:20') }, 'COMPLETED'),
      matchUp('m2', 'c1', { scheduledTime: '11:00' }, 'IN_PROGRESS'),
      matchUp('m3', 'c1', { scheduledTime: '12:00' }, 'WALKOVER'),
      matchUp('m4', 'c2', { scheduledTime: '09:00', calledAt: at('09:10') }, 'COMPLETED'),
    ]);
    expect(c1.points).toEqual([]);
    expect(c1.planned).toBe(true);
    expect(c1.uncalledCount).toBe(3);
    expect(c2.uncalledCount).toBe(0);
  });

  it('the count ignores a BYE, a matchUp still to play, an unplanned one and a called one', () => {
    const bye = matchUp('m1', 'c1', { scheduledTime: '09:00' }, 'BYE');
    const [c1] = run([
      bye,
      matchUp('m2', 'c1', { scheduledTime: '15:00' }),
      matchUp('m3', 'c1', { timeModifiers: ['FOLLOWED_BY'] }, 'COMPLETED'),
      matchUp('m4', 'c1', { scheduledTime: '10:00', calledAt: at('10:05') }, 'COMPLETED'),
    ]);
    expect(c1.uncalledCount).toBe(0);
    expect(c1.calledCount).toBe(1);
  });

  it('at the end of a past day, played matchUps with no call time are still counted', () => {
    const [c1] = run([matchUp('m1', 'c1', { scheduledTime: '09:00' }, 'COMPLETED')], '2026-12-20T02:00:00.000Z');
    expect(c1.points).toEqual([]);
    expect(c1.uncalledCount).toBe(1);
  });
});

describe('latenessBand', () => {
  it('four bands: early, on time, late, very late', () => {
    expect([-12, -5, -4, 0, 4, 5, 14, 15, 90].map(latenessBand)).toEqual([
      'early',
      'early',
      'onTime',
      'onTime',
      'onTime',
      'late',
      'late',
      'veryLate',
      'veryLate',
    ]);
  });
});
