import { beforeEach, describe, expect, it, vi } from 'vitest';
import {
  __resetCrowdActivityIndex,
  PROVIDER_QUIET_MS,
  getActiveSessionCount,
  getAllMatchUpsWithActivity,
  getTrustedCrowdScore,
  hasTrustedSessions,
  hasActiveCrowdActivity,
  setActiveCountsFromSnapshot,
  subscribeCrowdActivity,
  updateTrustedCrowdScore,
} from './crowdActivityIndex';

describe('crowdActivityIndex', () => {
  beforeEach(() => {
    __resetCrowdActivityIndex();
  });

  it('returns 0 for unknown matchUps', () => {
    expect(getActiveSessionCount('mu-unknown')).toBe(0);
    expect(hasActiveCrowdActivity('mu-unknown')).toBe(false);
  });

  it('counts sessions per matchUp from a snapshot', () => {
    setActiveCountsFromSnapshot([{ matchUpId: 'mu-A' }, { matchUpId: 'mu-A' }, { matchUpId: 'mu-B' }]);
    expect(getActiveSessionCount('mu-A')).toBe(2);
    expect(getActiveSessionCount('mu-B')).toBe(1);
    expect(getAllMatchUpsWithActivity().sort()).toEqual(['mu-A', 'mu-B']);
  });

  it('drops matchUps that disappear from the next snapshot', () => {
    setActiveCountsFromSnapshot([{ matchUpId: 'mu-A' }, { matchUpId: 'mu-B' }]);
    setActiveCountsFromSnapshot([{ matchUpId: 'mu-A' }]);
    expect(getActiveSessionCount('mu-B')).toBe(0);
    expect(hasActiveCrowdActivity('mu-B')).toBe(false);
    expect(getAllMatchUpsWithActivity()).toEqual(['mu-A']);
  });

  it('only notifies listeners when a matchUp count actually changes', () => {
    const listener = vi.fn();
    subscribeCrowdActivity(listener);

    setActiveCountsFromSnapshot([{ matchUpId: 'mu-A' }, { matchUpId: 'mu-A' }]);
    expect(listener).toHaveBeenCalledExactlyOnceWith('mu-A', 2);

    listener.mockClear();
    setActiveCountsFromSnapshot([{ matchUpId: 'mu-A' }, { matchUpId: 'mu-A' }]);
    expect(listener).not.toHaveBeenCalled(); // no delta → no emit

    listener.mockClear();
    setActiveCountsFromSnapshot([{ matchUpId: 'mu-A' }]);
    expect(listener).toHaveBeenCalledExactlyOnceWith('mu-A', 1);

    listener.mockClear();
    setActiveCountsFromSnapshot([]);
    expect(listener).toHaveBeenCalledExactlyOnceWith('mu-A', 0);
  });

  it('isolates listeners that throw — others still receive the event', () => {
    const failing = vi.fn(() => {
      throw new Error('listener boom');
    });
    const healthy = vi.fn();
    subscribeCrowdActivity(failing);
    subscribeCrowdActivity(healthy);
    const warnSpy = vi.spyOn(console, 'warn').mockImplementation(() => {});

    setActiveCountsFromSnapshot([{ matchUpId: 'mu-A' }]);

    expect(failing).toHaveBeenCalled();
    expect(healthy).toHaveBeenCalledWith('mu-A', 1);
    warnSpy.mockRestore();
  });

  it('subscribe returns an unsubscribe disposer', () => {
    const listener = vi.fn();
    const unsubscribe = subscribeCrowdActivity(listener);
    setActiveCountsFromSnapshot([{ matchUpId: 'mu-A' }]);
    expect(listener).toHaveBeenCalledTimes(1);
    unsubscribe();
    listener.mockClear();
    setActiveCountsFromSnapshot([{ matchUpId: 'mu-B' }]);
    expect(listener).not.toHaveBeenCalled();
  });
});

describe('crowdActivityIndex — promoted sessions', () => {
  const score = (games: number) => ({ sets: [{ setNumber: 1, side1Score: games, side2Score: 0 }] });

  beforeEach(() => {
    __resetCrowdActivityIndex();
  });

  it('keeps the score of a promoted session and ignores unpromoted ones', () => {
    setActiveCountsFromSnapshot([
      { matchUpId: 'm1', sessionId: 's1', trusted: false, currentScore: score(1) },
      { matchUpId: 'm2', sessionId: 's2', trusted: true, currentScore: score(2), updatedAt: '2026-10-24T10:00:00Z' },
    ]);
    expect(getTrustedCrowdScore('m1')).toBeUndefined();
    expect(getTrustedCrowdScore('m2')?.currentScore).toEqual(score(2));
    expect(hasTrustedSessions()).toBe(true);
  });

  it('picks the most recently updated of two promoted sessions', () => {
    setActiveCountsFromSnapshot([
      { matchUpId: 'm1', sessionId: 'old', trusted: true, currentScore: score(1), updatedAt: '2026-10-24T10:00:00Z' },
      { matchUpId: 'm1', sessionId: 'new', trusted: true, currentScore: score(3), updatedAt: '2026-10-24T10:05:00Z' },
    ]);
    expect(getTrustedCrowdScore('m1')?.sessionId).toBe('new');
  });

  it('notifies when a promotion happens or its score moves, though the session count did not change', () => {
    const listener = vi.fn();
    setActiveCountsFromSnapshot([{ matchUpId: 'm1', sessionId: 's1', currentScore: score(1) }]);
    subscribeCrowdActivity(listener);

    setActiveCountsFromSnapshot([{ matchUpId: 'm1', sessionId: 's1', trusted: true, currentScore: score(1) }]);
    expect(listener).toHaveBeenCalledTimes(1);

    setActiveCountsFromSnapshot([{ matchUpId: 'm1', sessionId: 's1', trusted: true, currentScore: score(2) }]);
    expect(listener).toHaveBeenCalledTimes(2);

    setActiveCountsFromSnapshot([{ matchUpId: 'm1', sessionId: 's1', trusted: true, currentScore: score(2) }]);
    expect(listener).toHaveBeenCalledTimes(2);
  });

  it('dates a promoted provider score by receipt through promotion, replay and REST races', () => {
    const old = new Date(Date.now() - PROVIDER_QUIET_MS).toISOString();
    const recent = new Date().toISOString();
    const row = {
      matchUpId: 'm1',
      sessionId: 's1',
      trusted: true,
      currentScore: score(3),
      crowdScoredBy: { audience: 'provider-feed' },
      scoreReceivedAt: old,
      updatedAt: recent,
      version: 1,
    };
    setActiveCountsFromSnapshot([row]);
    const held = () => getTrustedCrowdScore('m1');
    expect(held()?.lastReportedAt).toBe(old);
    const listener = vi.fn();
    subscribeCrowdActivity(listener);
    updateTrustedCrowdScore('m1', 's1', 1, score(3), recent);
    expect(held()?.lastReportedAt).toBe(old);
    expect(listener).not.toHaveBeenCalled();
    updateTrustedCrowdScore('m1', 's1', 2, score(3), recent);
    setActiveCountsFromSnapshot([row]);
    expect(held()?.lastReportedAt).toBeUndefined();
    expect(held()?.scoreReceivedAt).toBe(recent);
    expect(held()?.changedAt).toBeUndefined();
    expect(listener).toHaveBeenCalledTimes(1);
    updateTrustedCrowdScore('m1', 's1', 3, score(4), old);
    expect(held()?.lastReportedAt).toBe(old);
    expect(held()?.changedAt).toBeUndefined();
    setActiveCountsFromSnapshot([{ ...row, version: 4, currentScore: score(4), scoreReceivedAt: recent }]);
    expect(held()?.lastReportedAt).toBeUndefined();
    expect(listener).toHaveBeenCalledTimes(3);
  });

  it('does not infer age from trust metadata, malformed times or personal scorers', () => {
    const old = new Date(Date.now() - PROVIDER_QUIET_MS).toISOString();
    const row = { trusted: true, currentScore: score(2), updatedAt: old, crowdScoredBy: { audience: 'provider-feed' } };
    setActiveCountsFromSnapshot([
      { ...row, matchUpId: 'legacy' },
      { ...row, matchUpId: 'bad', scoreReceivedAt: 'unknown' },
      { ...row, matchUpId: 'person', scoreReceivedAt: old, crowdScoredBy: { audience: 'provider' } },
    ]);
    for (const id of ['legacy', 'bad', 'person']) expect(getTrustedCrowdScore(id)?.lastReportedAt).toBeUndefined();
  });

  it('orders pushed scores against polls and lets only a poll select or drop a feed', () => {
    const row = { matchUpId: 'm1', sessionId: 's1', trusted: true, currentScore: score(2), version: 3 };
    updateTrustedCrowdScore('m1', 's1', 4, score(3));
    expect(hasTrustedSessions()).toBe(false);
    setActiveCountsFromSnapshot([row]);
    const listener = vi.fn();
    subscribeCrowdActivity(listener);
    updateTrustedCrowdScore('m1', 'wrong', 5, score(5));
    updateTrustedCrowdScore('m1', 's1', 2, score(1));
    updateTrustedCrowdScore('m1', 's1', Number.NaN, score(2));
    expect(listener).not.toHaveBeenCalled();
    updateTrustedCrowdScore('m1', 's1', 4, score(3));
    expect(listener).toHaveBeenCalledWith('m1', 1);
    setActiveCountsFromSnapshot([row]);
    expect(getTrustedCrowdScore('m1')?.currentScore).toEqual(score(3));
    expect(listener).toHaveBeenCalledTimes(1);
    setActiveCountsFromSnapshot([{ ...row, trusted: false }]);
    updateTrustedCrowdScore('m1', 's1', 5, score(4));
    expect(hasTrustedSessions()).toBe(false);
    expect(listener).toHaveBeenCalledTimes(2);
  });

  it('cues changed games and points once across REST and socket delivery, never hydration or a switch', () => {
    const row = { matchUpId: 'm1', sessionId: 's1', trusted: true, currentScore: score(1), version: 1 };
    const when = () => getTrustedCrowdScore('m1')?.changedAt;
    const clock = vi.spyOn(Date, 'now').mockReturnValue(100);
    try {
      setActiveCountsFromSnapshot([row]);
      expect(when()).toBeUndefined();
      updateTrustedCrowdScore('m1', 's1', 2, score(2));
      expect(when()).toBe(100);
      clock.mockReturnValue(200);
      setActiveCountsFromSnapshot([{ ...row, currentScore: score(2), version: 2 }]);
      updateTrustedCrowdScore('m1', 's1', 3, score(2));
      expect(when()).toBe(100);
      const points = { sets: [{ ...score(2).sets[0], side1PointScore: '15', side2PointScore: '0' }] };
      setActiveCountsFromSnapshot([{ ...row, currentScore: points, version: 4 }]);
      expect(when()).toBe(200);
      setActiveCountsFromSnapshot([{ ...row, sessionId: 's2' }]);
      expect(when()).toBeUndefined();
    } finally {
      clock.mockRestore();
    }
  });

  it('drops the promoted score when the session is demoted or ends', () => {
    setActiveCountsFromSnapshot([{ matchUpId: 'm1', sessionId: 's1', trusted: true, currentScore: score(1) }]);
    setActiveCountsFromSnapshot([]);
    expect(getTrustedCrowdScore('m1')).toBeUndefined();
    expect(hasTrustedSessions()).toBe(false);
  });
});
