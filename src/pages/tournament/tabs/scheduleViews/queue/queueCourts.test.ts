import { nextOpenRow, occupiesCourt, planQueueMoves, type MoveCandidate } from './queueCourts';
import { describe, expect, it } from 'vitest';

const candidate = (matchUpId: string, extra: Partial<MoveCandidate> = {}): MoveCandidate => ({
  matchUpId,
  drawId: 'd1',
  courtId: 'c1',
  waitingIndex: 0,
  ...extra,
});

describe('occupiesCourt', () => {
  it('counts called, live, suspended and incomplete as on court', () => {
    expect(['called', 'live', 'suspended', 'incomplete'].every((s) => occupiesCourt(s as any))).toBe(true);
    expect(['notReady', 'readyToScore', 'complete'].some((s) => occupiesCourt(s as any))).toBe(false);
  });
});

describe('nextOpenRow', () => {
  it('takes row 1 on an empty court', () => {
    expect(nextOpenRow([])).toBe(1);
  });

  it('goes past the rows played, live or called, not into a hole above them', () => {
    const entries = [
      { courtOrder: 1, state: 'complete' as const },
      { courtOrder: 3, state: 'live' as const },
    ];
    expect(nextOpenRow(entries)).toBe(4);
  });

  it('skips rows other waiting matches hold and rows a booking blocks', () => {
    const entries = [
      { courtOrder: 1, state: 'called' as const },
      { courtOrder: 2, state: 'readyToScore' as const },
    ];
    expect(nextOpenRow(entries, new Set([3]))).toBe(4);
  });

  it('reads a numeric string and ignores an empty row', () => {
    const entries = [
      { courtOrder: '2', state: 'complete' as const },
      { courtOrder: '', state: 'readyToScore' as const },
    ];
    expect(nextOpenRow(entries)).toBe(3);
  });
});

describe('planQueueMoves', () => {
  const freeCourtIds = new Set(['c1']);

  it('moves nothing without a venue clock', () => {
    expect(planQueueMoves({ freeCourtIds, candidates: [candidate('a')], nowHHMM: '' }).moves).toEqual([]);
  });

  it('moves nothing onto a court that is not free', () => {
    const plan = planQueueMoves({ freeCourtIds: new Set(), candidates: [candidate('a')], nowHHMM: '10:00' });
    expect(plan.moves).toEqual([]);
  });

  it('takes the earliest scheduled time first, then the Waiting order (CA, 27 December 2026)', () => {
    const candidates = [
      candidate('untimed', { waitingIndex: 0 }),
      candidate('late', { scheduledTime: '09:30', waitingIndex: 1 }),
      candidate('early', { scheduledTime: '09:00', waitingIndex: 2 }),
    ];
    expect(planQueueMoves({ freeCourtIds, candidates, nowHHMM: '10:00' }).moves.map((m) => m.matchUpId)).toEqual([
      'early',
    ]);
  });

  it('orders untimed matches by the Waiting list', () => {
    const candidates = [candidate('second', { waitingIndex: 5 }), candidate('first', { waitingIndex: 2 })];
    expect(planQueueMoves({ freeCourtIds, candidates, nowHHMM: '10:00' }).moves[0].matchUpId).toBe('first');
  });

  it('does not let a match whose time has not come hold back one that is due', () => {
    const candidates = [candidate('later', { scheduledTime: '11:00' }), candidate('untimed', { waitingIndex: 1 })];
    expect(planQueueMoves({ freeCourtIds, candidates, nowHHMM: '10:00' }).moves[0].matchUpId).toBe('untimed');
  });

  it('holds a court for a match whose time has not come, and says it is waiting for it', () => {
    const candidates = [candidate('later', { scheduledTime: '11:00' })];
    expect(planQueueMoves({ freeCourtIds, candidates, nowHHMM: '10:00' })).toEqual({
      moves: [],
      awaiting: ['later'],
    });
  });

  it('plans each free court once', () => {
    const candidates = [
      candidate('a', { courtId: 'c1' }),
      candidate('b', { courtId: 'c1', waitingIndex: 1 }),
      candidate('c', { courtId: 'c2' }),
    ];
    const plan = planQueueMoves({ freeCourtIds: new Set(['c1', 'c2']), candidates, nowHHMM: '10:00' });
    expect(plan.moves.map((m) => m.matchUpId)).toEqual(['a', 'c']);
  });
});
