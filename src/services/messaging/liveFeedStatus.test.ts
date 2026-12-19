import {
  LIVE_FEED_GRACE_MS,
  isLiveFeedDown,
  liveFeedLost,
  liveFeedLostAt,
  liveFeedReset,
  liveFeedRestored,
  onLiveFeedChange,
} from './liveFeedStatus';
import { afterEach, beforeEach, describe, expect, it, vi } from 'vitest';

describe('liveFeedStatus', () => {
  let changes: number;
  let unsubscribe: () => void;

  beforeEach(() => {
    vi.useFakeTimers();
    liveFeedReset();
    changes = 0;
    unsubscribe = onLiveFeedChange(() => (changes += 1));
  });

  afterEach(() => {
    unsubscribe();
    liveFeedReset();
    vi.useRealTimers();
  });

  it('is not down until the whole grace period has passed', () => {
    liveFeedLost(1_000);
    vi.advanceTimersByTime(LIVE_FEED_GRACE_MS - 1);
    expect(isLiveFeedDown()).toBe(false);
    expect(liveFeedLostAt()).toBeUndefined();
    expect(changes).toBe(0);

    vi.advanceTimersByTime(1);
    expect(isLiveFeedDown()).toBe(true);
    expect(liveFeedLostAt()).toBe(1_000);
    expect(changes).toBe(1);
  });

  it('a reconnect inside the grace period announces nothing', () => {
    liveFeedLost();
    vi.advanceTimersByTime(LIVE_FEED_GRACE_MS - 1);
    liveFeedRestored();
    vi.advanceTimersByTime(LIVE_FEED_GRACE_MS);
    expect(isLiveFeedDown()).toBe(false);
    expect(changes).toBe(0);
  });

  it('repeated failures during one outage keep the first time and one timer', () => {
    liveFeedLost(1_000);
    vi.advanceTimersByTime(10_000);
    liveFeedLost(11_000);
    vi.advanceTimersByTime(LIVE_FEED_GRACE_MS - 10_000);
    expect(isLiveFeedDown()).toBe(true);
    expect(liveFeedLostAt()).toBe(1_000);
    liveFeedLost(50_000);
    expect(liveFeedLostAt()).toBe(1_000);
    expect(changes).toBe(1);
  });

  it('a reconnect after the grace period announces the recovery', () => {
    liveFeedLost();
    vi.advanceTimersByTime(LIVE_FEED_GRACE_MS);
    liveFeedRestored();
    expect(isLiveFeedDown()).toBe(false);
    expect(liveFeedLostAt()).toBeUndefined();
    expect(changes).toBe(2);
  });

  it('a deliberate close forgets the outage without announcing', () => {
    liveFeedLost();
    vi.advanceTimersByTime(LIVE_FEED_GRACE_MS);
    liveFeedReset();
    expect(isLiveFeedDown()).toBe(false);
    expect(changes).toBe(1);

    liveFeedLost();
    liveFeedReset();
    vi.advanceTimersByTime(LIVE_FEED_GRACE_MS);
    expect(isLiveFeedDown()).toBe(false);
    expect(changes).toBe(1);
  });
});
