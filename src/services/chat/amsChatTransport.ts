import { networkIsIsolated } from 'services/network/networkPolicy';
import { serverFetch } from 'services/network/serverNetwork';
/**
 * Tournament chat on courthive-ams and score-relay (Mentat/planning/CHAT_TO_AMS.md, phase 3).
 *
 * AMS stores every message and decides who may chat; the relay delivers. CFS is not in the path:
 *
 *  - send       `POST {AMS}/chat/messages` → `{ accepted }` | `{ rejected }`, mapped exactly as CFS's answer was
 *               (`toChatOutcome`), so chatService takes the same `chatAccepted` / `chatRejected` it always has.
 *  - history    `GET {AMS}/chat/tournaments/:id/messages`, on entering a tournament and after every (re)join of
 *               the relay room, so whatever was missed while the room was not joined is filled from storage. A
 *               longer absence is filled by `?since=` (chatService's gap detection calls `gapFill`).
 *  - live       the relay's `/chat`, joined with a room token minted from AMS on every connect. A relay restart or a
 *               dropped link reconnects, re-mints, rejoins and reloads history: nothing sent meanwhile is lost.
 *  - presence   the relay's `chatPresence` for the joined room.
 *  - reads      `POST {AMS}/chat/tournaments/:id/read { seq }`, and every reader's position with history and live as the
 *               relay's `chatRead`; the user's choice at `GET`/`PUT {AMS}/chat/preferences`.
 *  - delete     `DELETE {AMS}/chat/tournaments/:id/messages/:seq`, live as the relay's `chatDeleted` (room and monitor).
 *               Both: Mentat/planning/CHAT_READ_RECEIPTS_AND_DELETION.md.
 *  - monitor    the super-admin view: `GET {AMS}/chat/monitor`, and the relay's admin feed on a monitor token.
 *
 * A caller AMS refuses (not a member of the tournament's provider, chat off) gets no token, so no live room; a send
 * still goes, and comes back rejected with the reason, which the panel shows on "⚠ Retry".
 */
import { toChatOutcome } from 'services/messaging/transport/httpCommands';
import { authHeaders, getAmsBaseUrl } from 'services/apis/facilitiesApi';
import { relaySocketTarget } from 'services/messaging/scoreRelay';
import { debugConfig } from 'config/debugConfig';
import type { Socket } from 'socket.io-client';
import { createServerSocket } from 'services/network/serverNetwork';
import { tools } from 'competition-factory';
import {
  receiveAdminChatDeleted,
  receiveAdminChatFeed,
  receiveAdminChatHistory,
  setAdminMonitorFns,
} from 'services/chat/adminChatService';
import {
  receiveAccepted,
  receiveDeleted,
  receiveHistory,
  receiveMessage,
  receiveRead,
  receiveRejected,
  setChatDeleteFn,
  setChatGapFn,
  setChatReadFn,
  setChatSendFn,
  setOnlineCount,
  setReadReceipts,
} from 'services/chat/chatService';

const slog = (...args: any[]) => debugConfig.get().socketLog && console.log(...args);
const NO_RESPONSE = 'no response';

type AmsAnswer = { status: number; data: any } | undefined;

async function amsRequest(method: 'GET' | 'POST' | 'PUT' | 'DELETE', path: string, body?: unknown): Promise<AmsAnswer> {
  try {
    const response = await serverFetch(`${getAmsBaseUrl()}${path}`, {
      method,
      headers: authHeaders(),
      ...(body === undefined ? {} : { body: JSON.stringify(body) }),
    });
    return { status: response.status, data: await response.json().catch(() => undefined) };
  } catch {
    // No answer at all: the caller treats it as one (a send becomes "⚠ Retry: no response").
    return undefined;
  }
}

const tournamentPath = (tournamentId: string) => `/chat/tournaments/${encodeURIComponent(tournamentId)}`;

function historyPath(tournamentId: string, since?: number): string {
  const path = `${tournamentPath(tournamentId)}/messages`;
  return since === undefined ? path : `${path}?since=${since}`;
}

// ── reads, deletion, preferences ──

/** This tab's position; fire and forget (a lost report is made good by the next one, or the next history load). */
function reportRead({ tournamentId, seq }: { tournamentId: string; seq: number }): void {
  void amsRequest('POST', `${tournamentPath(tournamentId)}/read`, { seq });
}

/** Delete a message (its sender; a super-admin, any, which the monitor offers). Resolves with whether AMS did. */
export async function deleteChatMessage({
  tournamentId,
  seq,
}: {
  tournamentId: string;
  seq: number;
}): Promise<boolean> {
  const answer = await amsRequest('DELETE', `${tournamentPath(tournamentId)}/messages/${seq}`);
  if (answer?.status !== 200) slog('[chat] delete %s/%s: %s', tournamentId, seq, answer?.status ?? NO_RESPONSE);
  return answer?.status === 200;
}

async function loadReadReceipts(): Promise<void> {
  const answer = await amsRequest('GET', '/chat/preferences');
  if (answer?.status === 200 && typeof answer.data?.readReceipts === 'boolean')
    setReadReceipts(answer.data.readReceipts);
}

/** The user turns their read receipts on or off. Resolves with whether AMS stored it. */
export async function saveReadReceipts(on: boolean): Promise<boolean> {
  const answer = await amsRequest('PUT', '/chat/preferences', { readReceipts: on });
  const stored = answer?.status === 200 && answer.data?.readReceipts === on;
  if (stored) setReadReceipts(on);
  return stored;
}

// ── send ──

/** One at a time, so AMS assigns seqs in the order this tab sent the messages. */
let chain: Promise<unknown> = Promise.resolve();

function send(data: { tournamentId: string; message: string; clientMsgId?: string }): void {
  const run = chain.then(async () => {
    const answer = await amsRequest('POST', '/chat/messages', {
      tournamentId: data.tournamentId,
      message: data.message,
      clientMsgId: data.clientMsgId,
    });
    const { deliver } = toChatOutcome(data.clientMsgId, answer);
    if (deliver?.event === 'chatAccepted') receiveAccepted(deliver.payload);
    else if (deliver) receiveRejected(deliver.payload);
  });
  chain = run.catch(() => undefined);
}

// ── the tournament room ──

let roomSocket: Socket | undefined;
let roomTournamentId: string | undefined;

async function loadHistory(tournamentId: string, since?: number): Promise<void> {
  const answer = await amsRequest('GET', historyPath(tournamentId, since));
  if (roomTournamentId !== tournamentId) return;
  if (answer?.status !== 200) {
    slog('[chat] history for %s: %s', tournamentId, answer?.status ?? NO_RESPONSE);
    return;
  }
  receiveHistory({
    tournamentId,
    messages: answer.data?.messages ?? [],
    ...(Array.isArray(answer.data?.reads) && { reads: answer.data.reads }),
    ...(since === undefined ? {} : { gap: true }),
  });
}

function gapFill({ tournamentId, afterSeq }: { tournamentId: string; afterSeq: number }): void {
  void loadHistory(tournamentId, afterSeq);
}

async function joinRoom(socket: Socket, tournamentId: string): Promise<void> {
  const answer = await amsRequest('POST', '/chat/room-token', { tournamentId });
  if (socket !== roomSocket) return;
  const token = answer?.status === 200 ? answer.data?.token : undefined;
  if (!token) {
    slog('[chat] no room token for %s (%s): no live room', tournamentId, answer?.status ?? NO_RESPONSE);
    return;
  }
  socket.emit('joinChat', { token }, (reply: { ok: boolean; error?: string }) => {
    if (socket !== roomSocket) return;
    if (!reply?.ok) {
      slog('[chat] relay refused the room token for %s: %s', tournamentId, reply?.error);
      return;
    }
    // Whatever arrived while the room was not joined (first join, relay restart, dropped link) comes from storage.
    void loadHistory(tournamentId);
  });
}

/** Enter a tournament's chat: its history, and its live room when the relay is there and AMS issues a token. */
export function enterChat(tournamentId: string): void {
  if (networkIsIsolated()) return;
  // Already in its room: a reload of the same tournament clears the panel (clearChat), so history comes again.
  if (roomTournamentId === tournamentId && roomSocket) {
    void loadHistory(tournamentId);
    return;
  }
  leaveChat();
  roomTournamentId = tournamentId;
  void loadHistory(tournamentId);
  void loadReadReceipts();

  const target = relaySocketTarget();
  if (!target) return;
  const socket = createServerSocket(`${target.origin}/chat`, {
    path: target.path,
    transports: ['websocket'],
    forceNew: true,
  });
  roomSocket = socket;
  socket.on('connect', () => void joinRoom(socket, tournamentId));
  socket.on('chatMessage', (message: any) => {
    if (message?.tournamentId === roomTournamentId) receiveMessage(message);
  });
  socket.on('chatPresence', (presence: any) => setOnlineCount(presence));
  socket.on('chatRead', (read: any) => {
    if (read?.tournamentId === roomTournamentId) receiveRead(read);
  });
  socket.on('chatDeleted', (deleted: any) => {
    if (deleted?.tournamentId === roomTournamentId) receiveDeleted(deleted);
  });
}

export function leaveChat(): void {
  roomTournamentId = undefined;
  if (!roomSocket) return;
  if (!networkIsIsolated()) roomSocket.emit('leaveChat');
  roomSocket.disconnect();
  roomSocket = undefined;
}

// ── the super-admin monitor ──

let monitorSocket: Socket | undefined;

async function joinMonitorFeed(socket: Socket): Promise<void> {
  const answer = await amsRequest('POST', '/chat/monitor/token');
  const token = answer?.status === 200 ? answer.data?.token : undefined;
  if (socket !== monitorSocket || !token) return;
  socket.emit('joinChat', { token }, (reply: { ok: boolean; error?: string }) => {
    if (!reply?.ok) slog('[chat] relay refused the monitor token: %s', reply?.error);
  });
}

async function startMonitor(): Promise<void> {
  const answer = await amsRequest('GET', '/chat/monitor');
  if (answer?.status === 200) receiveAdminChatHistory({ messages: answer.data?.messages ?? [] });

  const target = relaySocketTarget();
  if (!target || monitorSocket) return;
  const socket = createServerSocket(`${target.origin}/chat`, {
    path: target.path,
    transports: ['websocket'],
    forceNew: true,
  });
  monitorSocket = socket;
  socket.on('connect', () => void joinMonitorFeed(socket));
  socket.on('adminChatFeed', receiveAdminChatFeed);
  socket.on('chatDeleted', receiveAdminChatDeleted);
}

function stopMonitor(): void {
  monitorSocket?.disconnect();
  monitorSocket = undefined;
}

function monitorReply(data: { tournamentId: string; message: string }): void {
  // The reply reaches the monitor through the admin feed, like every other message.
  void amsRequest('POST', '/chat/monitor/reply', {
    tournamentId: data.tournamentId,
    message: data.message,
    clientMsgId: tools.UUID(),
  });
}

/** Point chatService and the monitor at AMS and the relay. */
export function installAmsChat(): void {
  setChatSendFn(send);
  setChatGapFn(gapFill);
  setChatReadFn(reportRead);
  setChatDeleteFn(deleteChatMessage);
  setAdminMonitorFns({ join: () => void startMonitor(), leave: stopMonitor, reply: monitorReply });
}

/**
 * Close the chat sockets for the back-forward cache WITHOUT forgetting them (connectionLifecycle's `pagehide`). A page
 * frozen with open sockets has them killed by the browser — "WebSocket … failed: Page entered Back-Forward Cache" —
 * and is less likely to be cached at all. Room and subscriptions are kept; `resumeAmsChat` reconnects, and each
 * socket's `connect` handler re-joins with a fresh token.
 */
export function suspendAmsChat(): void {
  roomSocket?.disconnect();
  monitorSocket?.disconnect();
}

/** Reopen what `suspendAmsChat` closed. True when a reconnect was started. */
export function resumeAmsChat(): boolean {
  if (networkIsIsolated()) return false;
  let resumed = false;
  for (const socket of [roomSocket, monitorSocket]) {
    if (socket && !socket.connected) {
      socket.connect();
      resumed = true;
    }
  }
  return resumed;
}

/** Everything off: a logout, or the transport torn down. */
export function closeAmsChat(): void {
  leaveChat();
  stopMonitor();
}
