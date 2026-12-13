/**
 * Which auto-calls the Now strip may send now.
 *
 * The auto-call pass runs on every strip refresh: after each mutation, on every broadcast another desk's change
 * causes, and on the 30s ticker. It decides from the local engine, and a server-first call does not reach the
 * engine until the server answers. A refresh inside that window saw the same court free and sent the same call
 * again: the Battle of Boca audit trail (2026-12-12/13) holds 31 matchUps called twice under a second apart. A
 * call that failed was worse: the refresh its own failure ran sent it again, on every refresh, for as long as the
 * server kept refusing it.
 *
 * So a call is withheld while it is in flight, and for a while after it is answered. After a success the engine
 * holds `calledAt` and the pass no longer picks the match anyway; the hold covers a copy whose local apply lagged
 * the server's answer. After a failure the hold is the retry interval. Wall-clock time, not the competition
 * clock: this is about network round trips, and a demo clock may jump.
 */

/** How long an answered call is withheld from the next pass. */
export const AUTO_CALL_HOLD_MS = 60_000;
/** A call never answered stops being withheld after this long. `mutationRequest` always answers (its own timeout
 * is 10s), so this only bounds a path that does not. */
export const AUTO_CALL_PENDING_MAX_MS = 60_000;

export interface AutoCallGuard {
  /** The calls not in flight and not held back. */
  admit<T extends { matchUpId: string }>(calls: T[], nowMs: number): T[];
  /** The calls just sent. */
  begin(matchUpIds: string[], nowMs: number): void;
  /** The calls just answered, whatever the answer. */
  settle(matchUpIds: string[], nowMs: number): void;
}

export function createAutoCallGuard({
  holdMs = AUTO_CALL_HOLD_MS,
  pendingMaxMs = AUTO_CALL_PENDING_MAX_MS,
}: { holdMs?: number; pendingMaxMs?: number } = {}): AutoCallGuard {
  const sentAt = new Map<string, number>();
  const heldUntil = new Map<string, number>();

  const withheld = (matchUpId: string, nowMs: number): boolean => {
    const sent = sentAt.get(matchUpId);
    if (sent !== undefined) {
      if (nowMs - sent < pendingMaxMs) return true;
      sentAt.delete(matchUpId);
    }
    const until = heldUntil.get(matchUpId);
    if (until !== undefined) {
      if (nowMs < until) return true;
      heldUntil.delete(matchUpId);
    }
    return false;
  };

  return {
    admit: (calls, nowMs) => calls.filter((call) => !withheld(call.matchUpId, nowMs)),
    begin: (matchUpIds, nowMs) => {
      for (const matchUpId of matchUpIds) sentAt.set(matchUpId, nowMs);
    },
    settle: (matchUpIds, nowMs) => {
      for (const matchUpId of matchUpIds) {
        sentAt.delete(matchUpId);
        heldUntil.set(matchUpId, nowMs + holdMs);
      }
    },
  };
}
