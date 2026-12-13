import { describe, expect, it } from 'vitest';

import { AUTO_CALL_HOLD_MS, AUTO_CALL_PENDING_MAX_MS, createAutoCallGuard } from './autoCallInFlight';

const calls = (...ids: string[]) => ids.map((matchUpId) => ({ matchUpId, drawId: 'd1' }));
const ids = (list: { matchUpId: string }[]) => list.map((call) => call.matchUpId);

describe('auto-call in-flight guard', () => {
  it('admits every call when nothing has been sent', () => {
    const guard = createAutoCallGuard();
    expect(ids(guard.admit(calls('a', 'b'), 0))).toEqual(['a', 'b']);
  });

  it('withholds a call while it waits for the server, so a refresh in that window cannot send it again', () => {
    const guard = createAutoCallGuard();
    guard.begin(['a'], 1_000);
    // a broadcast or the ticker refreshes the strip 300ms later: the engine still shows the court free
    expect(ids(guard.admit(calls('a', 'b'), 1_300))).toEqual(['b']);
  });

  it('withholds an answered call for the hold, then admits it again', () => {
    const guard = createAutoCallGuard();
    guard.begin(['a'], 0);
    guard.settle(['a'], 2_000);
    // the failed call's own refresh runs at once: no immediate resend
    expect(ids(guard.admit(calls('a'), 2_000))).toEqual([]);
    expect(ids(guard.admit(calls('a'), 2_000 + AUTO_CALL_HOLD_MS - 1))).toEqual([]);
    expect(ids(guard.admit(calls('a'), 2_000 + AUTO_CALL_HOLD_MS))).toEqual(['a']);
  });

  it('stops withholding a call that was never answered', () => {
    const guard = createAutoCallGuard();
    guard.begin(['a'], 0);
    expect(ids(guard.admit(calls('a'), AUTO_CALL_PENDING_MAX_MS - 1))).toEqual([]);
    expect(ids(guard.admit(calls('a'), AUTO_CALL_PENDING_MAX_MS))).toEqual(['a']);
  });

  it('keeps calls independent: settling one leaves another in flight', () => {
    const guard = createAutoCallGuard({ holdMs: 10 });
    guard.begin(['a', 'b'], 0);
    guard.settle(['a'], 5);
    expect(ids(guard.admit(calls('a', 'b', 'c'), 20))).toEqual(['a', 'c']);
  });
});
