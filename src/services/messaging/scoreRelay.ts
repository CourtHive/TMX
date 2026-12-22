import { networkIsIsolated } from 'services/network/networkPolicy';
/**
 * Score relay client — connects to the score-relay /live namespace
 * to receive live score updates from epixodic trackers.
 *
 * Relay URL is derived from the factory server URL:
 * - Production: same host, /relay path (nginx proxy)
 * - Local dev: same host, port 8384
 */
import { configuredRelayURL, isCrowdScoringEnabled, isScoreRelayConfigured } from 'services/apis/scoreRelayApi';
import { liveFeedLost, liveFeedReset, liveFeedRestored } from 'services/messaging/liveFeedStatus';
import { resyncTournamentCrowdActivity } from 'services/crowd/tournamentCrowdPoller';
import { serverConfig } from 'config/serverConfig';
import { debugConfig } from 'config/debugConfig';
import type { Socket } from 'socket.io-client';
import { createServerSocket } from 'services/network/serverNetwork';

const slog = (...args: any[]) => debugConfig.get().socketLog && console.log(...args);

let relaySocket: Socket | undefined;
let currentTournamentId: string | undefined;
let tournamentScoreHandler: ((data: any) => void) | null = null;
const matchUpCallbacks = new Map<string, (data: any) => void>();

function getRelayConfig(): { origin: string; path: string } {
  // An explicitly configured relay wins, exactly as it does for the REST client: the socket and the crowd REST
  // calls must reach the same relay. A URL with a path (`https://host/relay`) is a proxied relay, so the transport
  // path carries that prefix; a bare origin serves the default path.
  const configured = configuredRelayURL();
  if (configured) {
    const url = new URL(configured);
    const prefix = url.pathname.replace(/\/+$/, '');
    return { origin: url.origin, path: `${prefix}/socket.io/` };
  }

  const serverUrl = serverConfig.get().socketPath || window.location.origin;

  try {
    const url = new URL(serverUrl);
    if (url.hostname === 'localhost' || url.hostname === '127.0.0.1') {
      // Local dev: relay server runs standalone on port 8384 at the default
      // Socket.IO path.
      url.port = '8384';
      return { origin: url.origin, path: '/socket.io/' };
    }
  } catch {
    // Not a valid URL — fall through to the nginx-proxied prod config
  }

  // Production: nginx exposes the relay ONLY under /relay/ — the Socket.IO
  // transport path must carry that prefix (the namespace stays /live). There
  // is no /socket.io/ nginx block, so a default-path handshake lands on CFS
  // instead and fails with "Invalid namespace". Mirrors epixodic's producer.
  return { origin: serverUrl, path: '/relay/socket.io/' };
}

/**
 * Where a socket to score-relay connects, for a namespace other than `/live` (tournament chat's `/chat`). Undefined
 * when this deployment has no relay (the disabled sentinel): such a client opens no relay socket at all.
 */
export function relaySocketTarget(): { origin: string; path: string } | undefined {
  return !networkIsIsolated() && isScoreRelayConfigured() ? getRelayConfig() : undefined;
}

export function connectRelay(tournamentId: string): void {
  // Fail closed. No relay base resolves (a deployment that set the disabled
  // sentinel, or has no server URL at all), or the provider turned crowd
  // scoring off -> open no socket, and tear down one already open rather than
  // leaving it reconnecting against a host that is not there.
  if (networkIsIsolated() || !isCrowdScoringEnabled()) {
    disconnectRelay();
    slog('[relay] disabled — connection skipped');
    return;
  }
  if (relaySocket?.connected && currentTournamentId === tournamentId) return;

  disconnectRelay();
  currentTournamentId = tournamentId;

  const { origin, path } = getRelayConfig();
  const url = `${origin}/live`;
  slog('[relay] connecting to', url, 'path', path);

  relaySocket = createServerSocket(url, {
    path,
    transports: ['websocket'],
    forceNew: true,
  });

  const socket = relaySocket;
  let subscribed = false;
  socket.on('connect', () => {
    if (socket !== relaySocket) return;
    slog('[relay] connected — subscribing to tournament:', tournamentId);
    liveFeedRestored();
    socket.emit('subscribe:tournament', tournamentId);
    // Opening the tournament already reads its active sessions. Repeat after any gap.
    if (subscribed) resyncTournamentCrowdActivity(tournamentId);
    subscribed = true;

    // Re-subscribe to any active matchUp-level subscriptions
    for (const matchUpId of matchUpCallbacks.keys()) {
      socket.emit('subscribe', matchUpId);
    }
  });

  relaySocket.on('score', (data: any) => {
    slog('[relay] score received:', data.matchUpId, data.score);

    // Per-matchUp callback (scoring dialog)
    const matchUpCb = matchUpCallbacks.get(data.matchUpId);
    if (matchUpCb) matchUpCb(data);

    // Tournament-wide handler (table refresh + pulse)
    if (tournamentScoreHandler) tournamentScoreHandler(data);
  });

  relaySocket.on('disconnect', (reason: string) => {
    slog('[relay] disconnected:', reason);
    // Our own close (leaving, the back-forward cache) is not an outage; anything else is, once it outlasts the grace.
    if (reason !== 'io client disconnect') liveFeedLost();
  });

  relaySocket.on('connect_error', (err: Error) => {
    slog('[relay] connection error:', err.message);
    liveFeedLost();
  });
}

export function disconnectRelay(): void {
  if (relaySocket) {
    slog('[relay] disconnecting');
    relaySocket.disconnect();
    relaySocket = undefined;
  }
  liveFeedReset();
  currentTournamentId = undefined;
  matchUpCallbacks.clear();
  tournamentScoreHandler = null;
}

/**
 * Close the relay socket for the back-forward cache but keep the socket, the tournament and every matchUp
 * subscription (connectionLifecycle's `pagehide`). Unlike `disconnectRelay()`, nothing is forgotten:
 * `ensureRelayConnected()` re-opens it and the `connect` handler re-issues the subscriptions.
 */
export function suspendRelay(): void {
  if (relaySocket?.connected) relaySocket.disconnect();
}

/**
 * Retry from the live-feed notice: connect now, not at the next backoff step. While the manager is backing off,
 * socket.io's `connect()` is a no-op (it skips `open()` when reconnecting), so the pending attempt is cancelled
 * with a close first. A failed attempt resumes the backoff as before; the subscriptions are re-issued on connect.
 */
export function retryRelayNow(): void {
  if (networkIsIsolated() || !currentTournamentId || !relaySocket || relaySocket.connected) return;
  slog('[relay] retry — reconnecting now');
  relaySocket.disconnect();
  relaySocket.connect();
}

/** Set the handler for tournament-level score updates (table refresh + pulse). */
export function onTournamentScore(handler: ((data: any) => void) | null): void {
  tournamentScoreHandler = handler;
}

/** Subscribe to a specific matchUp (e.g., when scoring dialog opens). */
export function subscribeToMatchUp(matchUpId: string, callback: (data: any) => void): void {
  matchUpCallbacks.set(matchUpId, callback);
  if (relaySocket?.connected) {
    relaySocket.emit('subscribe', matchUpId);
  }
}

/** Unsubscribe from a specific matchUp (e.g., when scoring dialog closes). */
export function unsubscribeFromMatchUp(matchUpId: string): void {
  matchUpCallbacks.delete(matchUpId);
  if (relaySocket?.connected) {
    relaySocket.emit('unsubscribe', matchUpId);
  }
}

/** Check whether the relay is connected. */
export function relayConnected(): boolean {
  return !!relaySocket?.connected;
}

/**
 * Reconnect the relay if a tournament subscription is active but the connection
 * is down. Returns true if a reconnect was initiated.
 *
 * Mirrors `ensureConnected()` for the `/tmx` socket, and exists for the same
 * reason: after a back-forward-cache restore the transport is dead, and nothing
 * in the app was asking the relay to come back. `connect()` re-arms the existing
 * manager, and the `connect` handler re-issues the tournament subscription plus
 * every active matchUp subscription.
 *
 * ⚠️ Deliberately does NOT fall back to `connectRelay()` when the socket is
 * missing. `connectRelay` begins with `disconnectRelay()`, which clears
 * `matchUpCallbacks` — so rebuilding that way would silently drop the scoring
 * dialog's per-matchUp subscription. That state is also unreachable in practice:
 * `relaySocket` and `currentTournamentId` are set together in `connectRelay` and
 * cleared together in `disconnectRelay`, so no socket means no active
 * subscription and the guard above has already returned.
 */
export function ensureRelayConnected(): boolean {
  if (networkIsIsolated()) return false;
  if (!currentTournamentId) return false;
  if (!relaySocket) {
    slog('[relay] ensureRelayConnected — tournamentId set with no socket (unexpected); leaving alone');
    return false;
  }
  if (relaySocket.connected) return false;

  slog('[relay] ensureRelayConnected — re-opening existing socket');
  relaySocket.connect();
  return true;
}
