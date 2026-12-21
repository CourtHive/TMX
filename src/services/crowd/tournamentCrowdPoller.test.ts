import { afterEach, beforeEach, describe, expect, it, vi } from 'vitest';

const startCrowdPoller = vi.fn();
vi.mock('./crowdPoller', () => ({ startCrowdPoller: (opts: any) => startCrowdPoller(opts) }));

import {
  TRUSTED_INTERVAL_MS,
  discoverPromotedSession,
  refreshTournamentCrowdActivity,
  resyncTournamentCrowdActivity,
  startTournamentCrowdPoller,
  stopTournamentCrowdPoller,
} from './tournamentCrowdPoller';
import {
  __resetCrowdActivityIndex,
  getActiveSessionCount,
  getTrustedCrowdScore,
  setActiveCountsFromSnapshot,
  PROVIDER_QUIET_MS,
} from './crowdActivityIndex';

const stop = vi.fn();
const runOnce = vi.fn(async () => 2);

beforeEach(() => {
  __resetCrowdActivityIndex();
  startCrowdPoller.mockReturnValue({ stop, runOnce });
});

afterEach(() => {
  stopTournamentCrowdPoller();
  vi.clearAllMocks();
});

describe('tournamentCrowdPoller', () => {
  it('starts one poll per tournament and ignores a repeat start for the same one', () => {
    startTournamentCrowdPoller('t1');
    startTournamentCrowdPoller('t1');
    expect(startCrowdPoller).toHaveBeenCalledTimes(1);
    expect(startCrowdPoller).toHaveBeenCalledWith({ tournamentId: 't1' });
  });

  it('stops the previous poll when the tournament changes', () => {
    startTournamentCrowdPoller('t1');
    startTournamentCrowdPoller('t2');
    expect(stop).toHaveBeenCalledTimes(1);
    expect(startCrowdPoller).toHaveBeenLastCalledWith({ tournamentId: 't2' });
  });

  it('calls onChange once per tick however many matchUps moved', async () => {
    const onChange = vi.fn();
    startTournamentCrowdPoller('t1', onChange);
    setActiveCountsFromSnapshot([{ matchUpId: 'a' }, { matchUpId: 'b' }, { matchUpId: 'b' }]);
    await Promise.resolve();
    expect(onChange).toHaveBeenCalledTimes(1);

    setActiveCountsFromSnapshot([{ matchUpId: 'a' }, { matchUpId: 'b' }, { matchUpId: 'b' }]);
    await Promise.resolve();
    expect(onChange).toHaveBeenCalledTimes(1);
  });

  it('empties the index on stop so the next tournament shows no stale badges', () => {
    startTournamentCrowdPoller('t1');
    setActiveCountsFromSnapshot([{ matchUpId: 'a' }]);
    expect(getActiveSessionCount('a')).toBe(1);
    stopTournamentCrowdPoller();
    expect(getActiveSessionCount('a')).toBe(0);
  });

  it('refresh runs one poll now, and is a no-op with no tournament open', async () => {
    expect(await refreshTournamentCrowdActivity()).toBe(0);
    startTournamentCrowdPoller('t1');
    expect(await refreshTournamentCrowdActivity()).toBe(2);
    expect(runOnce).toHaveBeenCalledTimes(1);
  });

  it('rechecks known feeds on reconnect and shares the request with a new court', async () => {
    vi.useFakeTimers();
    try {
      startTournamentCrowdPoller('t1');
      resyncTournamentCrowdActivity('other');
      await vi.advanceTimersByTimeAsync(501);
      expect(runOnce).not.toHaveBeenCalled();
      resyncTournamentCrowdActivity('t1');
      resyncTournamentCrowdActivity('t1');
      discoverPromotedSession('t1', 'm1', 's1');
      await vi.advanceTimersByTimeAsync(501);
      expect(runOnce).toHaveBeenCalledExactlyOnceWith({ automatic: true });
      resyncTournamentCrowdActivity('t1');
      await vi.advanceTimersByTimeAsync(501);
      expect(runOnce).toHaveBeenCalledTimes(2);
    } finally {
      stopTournamentCrowdPoller();
      vi.useRealTimers();
    }
  });

  it('ages a quiet provider score even when no more snapshots arrive', async () => {
    vi.useFakeTimers();
    try {
      const onChange = vi.fn();
      startTournamentCrowdPoller('t1', onChange);
      const scoreReceivedAt = new Date(Date.now() - PROVIDER_QUIET_MS + TRUSTED_INTERVAL_MS).toISOString();
      setActiveCountsFromSnapshot([
        {
          matchUpId: 'a',
          trusted: true,
          currentScore: { sets: [] },
          crowdScoredBy: { audience: 'provider-feed' },
          scoreReceivedAt,
        },
      ]);
      await vi.advanceTimersByTimeAsync(TRUSTED_INTERVAL_MS - 1);
      expect(getTrustedCrowdScore('a')?.lastReportedAt).toBeUndefined();
      await vi.advanceTimersByTimeAsync(TRUSTED_INTERVAL_MS * 2);
      expect(getTrustedCrowdScore('a')?.lastReportedAt).toBe(scoreReceivedAt);
      expect(onChange).toHaveBeenCalledTimes(2);
    } finally {
      stopTournamentCrowdPoller();
      vi.useRealTimers();
    }
  });

  it('coalesces new provider notifications and ignores known sessions and other tournaments', async () => {
    vi.useFakeTimers();
    try {
      startTournamentCrowdPoller('t1');
      discoverPromotedSession('t1', 'm1', 's1');
      discoverPromotedSession('t1', 'm2', 's2');
      await vi.advanceTimersByTimeAsync(501);
      expect(runOnce).toHaveBeenCalledTimes(1);
      setActiveCountsFromSnapshot([{ matchUpId: 'm1', sessionId: 's1', trusted: true, currentScore: {} }]);
      discoverPromotedSession('t1', 'm1', 's1');
      discoverPromotedSession('other', 'm3', 's3');
      await vi.advanceTimersByTimeAsync(501);
      expect(runOnce).toHaveBeenCalledTimes(1);
      discoverPromotedSession('t1', 'm3', 's3');
      startTournamentCrowdPoller('t2');
      await vi.advanceTimersByTimeAsync(501);
      expect(runOnce).toHaveBeenCalledTimes(1);
    } finally {
      stopTournamentCrowdPoller();
      vi.useRealTimers();
    }
  });

  it('polls every TRUSTED_INTERVAL_MS while a session is promoted, and stops when none is', async () => {
    vi.useFakeTimers();
    try {
      startTournamentCrowdPoller('t1');
      setActiveCountsFromSnapshot([{ matchUpId: 'a', sessionId: 's', trusted: true, currentScore: { sets: [] } }]);
      await Promise.resolve();
      vi.advanceTimersByTime(TRUSTED_INTERVAL_MS * 2);
      expect(runOnce).toHaveBeenCalledTimes(2);

      setActiveCountsFromSnapshot([{ matchUpId: 'a', sessionId: 's' }]);
      await Promise.resolve();
      vi.advanceTimersByTime(TRUSTED_INTERVAL_MS * 3);
      expect(runOnce).toHaveBeenCalledTimes(2);
    } finally {
      vi.useRealTimers();
    }
  });
});
