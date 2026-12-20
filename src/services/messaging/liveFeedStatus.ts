/**
 * Whether the score-relay feed (`/live`) is keeping today's live scores current.
 *
 * A drop or a failed connect starts a grace period; only a feed still down when it ends counts as lost, so a
 * blip, a server restart or a deploy passes unannounced. A reconnect clears it, and the relay replays current
 * scores on `subscribe:tournament`, so nothing is missed once it is back. A deliberate close (leaving the
 * tournament, the back-forward cache) is not a loss: `liveFeedReset` forgets it without telling anyone.
 *
 * The rule for stale data: a failed refresh keeps the last data on screen with a notice that it may be out of date,
 * when it was last updated, and a Retry. The schedule grid renders that notice from this state.
 */

/** How long the feed may be down before the page says so: long enough that a restart or a deploy passes quietly. */
export const LIVE_FEED_GRACE_MS = 30_000;

let lostAt: number | undefined;
let down = false;
let graceTimer: ReturnType<typeof setTimeout> | undefined;
const listeners = new Set<() => void>();

const notify = () => {
  for (const listener of listeners) listener();
};

/** The feed dropped or could not connect. Repeated calls during one outage keep the first time. */
export function liveFeedLost(now: number = Date.now()): void {
  if (down || graceTimer) return;
  lostAt = now;
  graceTimer = setTimeout(() => {
    graceTimer = undefined;
    down = true;
    notify();
  }, LIVE_FEED_GRACE_MS);
}

/** The feed is connected again. */
export function liveFeedRestored(): void {
  const wasDown = down;
  liveFeedReset();
  if (wasDown) notify();
}

/** A deliberate close: forget any outage without announcing anything. */
export function liveFeedReset(): void {
  if (graceTimer) clearTimeout(graceTimer);
  graceTimer = undefined;
  lostAt = undefined;
  down = false;
}

/** True once the feed has been down for the whole grace period. */
export function isLiveFeedDown(): boolean {
  return down;
}

/** When the feed was last live (the moment it dropped), while it is down. */
export function liveFeedLostAt(): number | undefined {
  return down ? lostAt : undefined;
}

/** Called whenever the feed crosses into or out of "down". Returns the unsubscribe. */
export function onLiveFeedChange(listener: () => void): () => void {
  listeners.add(listener);
  return () => listeners.delete(listener);
}
