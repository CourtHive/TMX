/**
 * Tournament chat service.
 *
 * Messages are persisted server-side (see Mentat/planning/TMX_PERSISTED_CHAT.md):
 *  - On join/reconnect the server emits `chatHistory` (last 24h) which we merge.
 *  - Each message carries a server-authoritative `seq` (global bigserial) used
 *    for ordering and de-duplication. Per-tournament seqs are NOT contiguous
 *    (other tournaments interleave), so gap detection happens on rejoin — if
 *    the backfill window starts after our last-seen seq we request `chatSince`.
 *  - Our own sent messages are optimistic (deliveryState 'sending') and carry a
 *    `clientMsgId`; the server's `chatAccepted` ack upgrades them in place with
 *    the real seq, which also de-dupes them against history/gap fetches.
 *
 * `lastReadAt` (unread badge) and `lastSeenSeq` (delivery/gap) are distinct
 * signals, both persisted per tournament in localStorage.
 *
 * Read receipts and deletion (Mentat/planning/CHAT_READ_RECEIPTS_AND_DELETION.md, CA 2026-12-13): every reader's
 * position (the highest seq they have had on screen) arrives with history and live as `chatRead`; an own message
 * shows how many others have read it. This tab reports its own position while the panel is open and the tab visible
 * (the panel always shows its newest message), unless the user turned receipts off. A deleted message keeps its place
 * and loses its text.
 */
import { getLoginState } from 'services/authentication/loginState';
import { tournamentEngine } from 'services/factory/engine';
import { SUPER_ADMIN } from 'constants/tmxConstants';
import { tools } from 'competition-factory';

export interface ChatMessage {
  userName: string;
  message: string;
  timestamp: number;
  isOwn?: boolean;
  isAdmin?: boolean;
  /** Server-authoritative ordering key. Absent only on an unacked own message. */
  seq?: number;
  /** Reconciliation key for our own optimistic messages. */
  clientMsgId?: string;
  deliveryState?: 'sending' | 'accepted' | 'failed';
  /** Why a `failed` own message was not delivered: the server's refusal, or the transport's (e.g. `HTTP 405`). */
  deliveryError?: string;
  /** Deleted by its sender or a super-admin: its text is gone, and it shows as "Message deleted". */
  deleted?: boolean;
}

interface IncomingMessage {
  userName: string;
  /** Absent on a deleted message. */
  message?: string;
  timestamp: number;
  seq?: number;
  clientMsgId?: string;
  isAdmin?: boolean;
  deleted?: boolean;
}

/** A reader's position in this tournament's chat: they have had every message up to `seq` on screen. */
export interface ReadPosition {
  readerId: string;
  name: string;
  seq: number;
}

/** How long a report of this tab's position waits for more, so scrolling through a burst sends one. */
export const READ_REPORT_DELAY_MS = 2_000;

type ChatListener = () => void;

const LAST_READ_STORAGE_KEY = 'tmx_chat_lastReadAt';
const LAST_SEEN_SEQ_KEY = 'tmx_chat_lastSeenSeq';

// ── State ──

let messages: ChatMessage[] = [];
let unreadCount = 0;
let modalOpen = false;
let onlineCount = 0;
/** Every reader's position in the active tournament's chat, by readerId (the AMS userId). */
let readers = new Map<string, { name: string; seq: number }>();
/** Whether this user sends read receipts (AMS `chat_preferences`); on until AMS says otherwise. */
let readReceipts = true;
let lastReportedSeq = 0;
let reportTimer: ReturnType<typeof setTimeout> | undefined;

const listeners = new Set<ChatListener>();

// ── Socket fns (injected by socketIo.ts to avoid circular deps) ──

let sendFn: ((data: any) => void) | undefined;
let gapFn: ((data: { tournamentId: string; afterSeq: number }) => void) | undefined;
let readFn: ((data: { tournamentId: string; seq: number }) => void) | undefined;
let deleteFn: ((data: { tournamentId: string; seq: number }) => Promise<boolean>) | undefined;

export function setChatSendFn(fn: (data: any) => void): void {
  sendFn = fn;
}

export function setChatGapFn(fn: (data: { tournamentId: string; afterSeq: number }) => void): void {
  gapFn = fn;
}

export function setChatReadFn(fn: ((data: { tournamentId: string; seq: number }) => void) | undefined): void {
  readFn = fn;
}

export function setChatDeleteFn(
  fn: ((data: { tournamentId: string; seq: number }) => Promise<boolean>) | undefined,
): void {
  deleteFn = fn;
}

// ── Public API ──

export function getMessages(): readonly ChatMessage[] {
  return messages;
}

export function getUnreadCount(): number {
  return unreadCount;
}

export function getOnlineCount(): number {
  return onlineCount;
}

export function onChatUpdate(fn: ChatListener): () => void {
  listeners.add(fn);
  return () => listeners.delete(fn);
}

export function setChatModalOpen(open: boolean): void {
  modalOpen = open;
  if (open) {
    const tournamentId = getActiveTournamentId();
    if (tournamentId) writeLastReadAt(tournamentId, Date.now());
    unreadCount = 0;
    notify();
    scheduleReadReport();
  }
}

/** The names of the others who have read an own message (count = length). Empty for anything else. */
export function readersOf(msg: ChatMessage): string[] {
  if (!msg.isOwn || msg.seq === undefined || msg.deleted) return [];
  const self = selfId();
  const names: string[] = [];
  for (const [readerId, { name, seq }] of readers) {
    if (readerId !== self && seq >= msg.seq) names.push(name);
  }
  return names.sort((a, b) => a.localeCompare(b));
}

export function getReadReceipts(): boolean {
  return readReceipts;
}

/** What AMS says this user chose (on loading a tournament's chat, and after changing it). */
export function setReadReceipts(on: boolean): void {
  if (readReceipts === on) return;
  readReceipts = on;
  // Off: AMS has withdrawn this user's positions, and its chatRead with seq null removes them; nothing more to report.
  if (on) {
    lastReportedSeq = 0;
    scheduleReadReport();
  }
  notify();
}

/** Delete a message (one's own; a super-admin, any). Resolves with whether AMS deleted it. */
export async function deleteMessage(seq: number): Promise<boolean> {
  const tournamentId = getActiveTournamentId();
  if (!tournamentId || !deleteFn) return false;
  const ok = await deleteFn({ tournamentId, seq });
  if (ok) receiveDeleted({ tournamentId, seq });
  return ok;
}

/** May the signed-in user delete this message: their own, or any as a super-admin. */
export function canDelete(msg: ChatMessage): boolean {
  if (msg.seq === undefined || msg.deleted) return false;
  if (msg.isOwn) return msg.deliveryState !== 'sending' && msg.deliveryState !== 'failed';
  return !!getLoginState()?.roles?.includes(SUPER_ADMIN);
}

/** Called on a `chatRead` from the relay: a reader's new position, or their withdrawal (seq null). */
export function receiveRead(data: { tournamentId: string; readerId: string; name: string; seq: number | null }): void {
  if (data.tournamentId !== getActiveTournamentId() || !data.readerId) return;
  if (data.seq === null) {
    if (readers.delete(data.readerId)) notify();
    return;
  }
  const known = readers.get(data.readerId);
  if (known && known.seq >= data.seq && known.name === data.name) return;
  readers.set(data.readerId, { name: data.name, seq: Math.max(known?.seq ?? 0, data.seq) });
  notify();
}

/** Called on a `chatDeleted` from the relay, or after this tab's own delete: the message keeps its place, not its text. */
export function receiveDeleted(data: { tournamentId: string; seq: number }): void {
  if (data.tournamentId !== getActiveTournamentId()) return;
  if (markDeleted(data.seq)) notify();
}

export function sendMessage(text: string): void {
  const trimmed = text.trim();
  if (!trimmed || !sendFn) return;

  const state = getLoginState();
  const userName = state?.email || 'Anonymous';
  const tournamentId = getActiveTournamentId();
  if (!tournamentId) return;

  const clientMsgId = tools.UUID();
  const msg: ChatMessage = {
    userName,
    message: trimmed,
    timestamp: Date.now(),
    isOwn: true,
    clientMsgId,
    deliveryState: 'sending',
  };

  messages = [...messages, msg];
  // Sending counts as reading — your own message clears the unread badge.
  writeLastReadAt(tournamentId, msg.timestamp);
  unreadCount = 0;
  notify();

  dispatch(msg, tournamentId);
}

function dispatch(msg: ChatMessage, tournamentId: string): void {
  const meta = getProviderTournamentMeta();
  sendFn?.({ tournamentId, userName: msg.userName, message: msg.message, clientMsgId: msg.clientMsgId, ...meta });
}

/**
 * Send a failed own message again. It keeps its `clientMsgId`, so whichever attempt the server accepts
 * reconciles this one bubble rather than adding a second. Returns false when there is nothing to retry.
 */
export function retryMessage(clientMsgId: string): boolean {
  const msg = messages.find((m) => m.isOwn && m.clientMsgId === clientMsgId && m.deliveryState === 'failed');
  const tournamentId = getActiveTournamentId();
  if (!msg || !tournamentId || !sendFn) return false;
  msg.deliveryState = 'sending';
  msg.deliveryError = undefined;
  notify();
  dispatch(msg, tournamentId);
  return true;
}

/** Called by socketIo on a `chatMessage` event relayed from the server. */
export function receiveMessage(data: IncomingMessage): void {
  // A relay of our own message (shouldn't normally happen — sender is excluded
  // — but admin replies / races can) reconciles instead of duplicating.
  if (data.clientMsgId && reconcileOwn(data.clientMsgId, data.seq, data.timestamp)) {
    advanceLastSeenSeq(data.seq);
    notify();
    return;
  }
  if (data.seq !== undefined && messages.some((m) => m.seq === data.seq)) return; // dedupe

  insertMessage({
    userName: data.userName,
    message: data.message ?? '',
    timestamp: data.timestamp,
    seq: data.seq,
    isAdmin: data.isAdmin,
    isOwn: false,
    ...(data.deleted && { deleted: true }),
  });
  if (!modalOpen) unreadCount++;
  advanceLastSeenSeq(data.seq);
  notify();
  scheduleReadReport();
}

/** Called by socketIo on a `chatAccepted` ack for one of our sent messages. */
export function receiveAccepted(data: { clientMsgId: string; seq: number; timestamp: number }): void {
  if (reconcileOwn(data.clientMsgId, data.seq, data.timestamp, 'accepted')) {
    advanceLastSeenSeq(data.seq);
    notify();
  }
}

/**
 * Called by socketIo on a `chatRejected` event for one of our sent messages.
 *
 * A message already `accepted` stays delivered. Its store was confirmed, by the answer or by the relay's echo of the
 * stored message (the relay emits to the whole room, sender included), so a failure that arrives later is a lost
 * answer for a message that is stored. Marking it failed would invite a retry of a delivered message.
 */
export function receiveRejected(data: { clientMsgId: string; error?: string }): void {
  const msg = messages.find((m) => m.clientMsgId === data.clientMsgId);
  if (msg && msg.deliveryState !== 'accepted') {
    msg.deliveryState = 'failed';
    msg.deliveryError = data.error;
    notify();
  }
}

/**
 * Called by socketIo on a `chatHistory` event (join backfill or gap fill).
 * Merges by seq, advances lastSeenSeq, recomputes unread, and — when the
 * backfill window starts after our prior last-seen seq — requests a gap fill.
 */
export function receiveHistory(data: {
  tournamentId: string;
  messages: IncomingMessage[];
  gap?: boolean;
  /** Every reader's position: a full load replaces what this tab knew, a gap fill adds to it. */
  reads?: ReadPosition[];
}): void {
  const tournamentId = getActiveTournamentId();
  if (!tournamentId || data.tournamentId !== tournamentId) return;

  const priorLastSeen = readLastSeenSeq(tournamentId);
  const incoming = data.messages ?? [];

  for (const m of incoming) {
    // A message this tab already holds may have been deleted since it arrived: history says so.
    const deletedSince = () => m.deleted && m.seq !== undefined && markDeleted(m.seq);
    if (m.clientMsgId && reconcileOwn(m.clientMsgId, m.seq, m.timestamp, 'accepted')) {
      deletedSince();
      continue;
    }
    if (m.seq !== undefined && messages.some((x) => x.seq === m.seq)) {
      deletedSince();
      continue;
    }
    const isOwn = isOwnUser(m.userName);
    insertMessage({
      userName: m.userName,
      message: m.message ?? '',
      timestamp: m.timestamp,
      seq: m.seq,
      isAdmin: m.isAdmin,
      isOwn,
      // in history, so stored: an own message from another tab, or before a reload, shows ✓ Sent like one sent here
      ...(isOwn && { deliveryState: 'accepted' as const }),
      ...(m.deleted && { deleted: true }),
    });
  }

  if (data.reads) {
    if (!data.gap) readers = new Map();
    for (const { readerId, name, seq } of data.reads) {
      const known = readers.get(readerId);
      readers.set(readerId, { name, seq: Math.max(known?.seq ?? 0, seq) });
    }
  }

  for (const m of incoming) advanceLastSeenSeq(m.seq);

  // Long-absence gap fill: if this was the initial join backfill (not itself a
  // gap response) and every message it carried is newer than what we last saw,
  // there may be a hole between priorLastSeen and the backfill window — fetch
  // it. Dedup makes an overlapping response harmless.
  if (!data.gap && priorLastSeen > 0 && incoming.length && gapFn) {
    const minSeq = Math.min(...incoming.map((m) => m.seq ?? Number.POSITIVE_INFINITY));
    if (Number.isFinite(minSeq) && minSeq > priorLastSeen + 1) {
      gapFn({ tournamentId, afterSeq: priorLastSeen });
    }
  }

  recomputeUnread(tournamentId);
  notify();
  scheduleReadReport();
}

/** Called by socketIo when the server emits roomPresence for the active room. */
export function setOnlineCount(data: { tournamentId: string; count: number }): void {
  const active = getActiveTournamentId();
  if (!active || data.tournamentId !== active) return;
  if (onlineCount === data.count) return;
  onlineCount = data.count;
  notify();
}

/** Clear messages when switching tournaments. */
export function clearChat(): void {
  messages = [];
  onlineCount = 0;
  readers = new Map();
  lastReportedSeq = 0;
  if (reportTimer) clearTimeout(reportTimer);
  reportTimer = undefined;
  const tournamentId = getActiveTournamentId();
  unreadCount = tournamentId ? Math.max(0, computeUnreadFromMessages(tournamentId)) : 0;
  notify();
}

// ── Internal ──

function notify(): void {
  for (const fn of listeners) fn();
}

/** The AMS userId of the signed-in user, as the readers' positions name them (AMS reads `userId`, else `sub`). */
function selfId(): string | undefined {
  const state: any = getLoginState();
  return state?.userId ?? state?.sub;
}

function markDeleted(seq: number): boolean {
  const msg = messages.find((m) => m.seq === seq);
  if (!msg || msg.deleted) return false;
  msg.deleted = true;
  msg.message = '';
  return true;
}

const tabVisible = () => globalThis.document?.visibilityState !== 'hidden';

/**
 * Report this tab's position once it has settled: the newest message, while the panel is open (it always shows its
 * newest message) and the tab visible, and only when it moved past what was last reported. Off with receipts off.
 */
function scheduleReadReport(): void {
  if (!modalOpen || !readReceipts || !readFn || !tabVisible()) return;
  if (reportTimer) clearTimeout(reportTimer);
  reportTimer = setTimeout(() => {
    reportTimer = undefined;
    const tournamentId = getActiveTournamentId();
    if (!tournamentId || !modalOpen || !readReceipts || !tabVisible()) return;
    const newest = messages.reduce((top, m) => (m.seq !== undefined && m.seq > top ? m.seq : top), 0);
    if (newest <= lastReportedSeq) return;
    lastReportedSeq = newest;
    readFn?.({ tournamentId, seq: newest });
  }, READ_REPORT_DELAY_MS);
}

// A tab coming back into view with the panel open has now seen what arrived while it was hidden.
globalThis.document?.addEventListener?.('visibilitychange', () => {
  if (tabVisible()) scheduleReadReport();
});

/** Insert keeping ascending order — by seq when present, else appended (an
 *  unacked own message sorts after everything until its seq arrives). */
function insertMessage(msg: ChatMessage): void {
  if (msg.seq === undefined) {
    messages = [...messages, msg];
    return;
  }
  const next = messages.filter((m) => m.seq !== msg.seq);
  let i = next.length;
  while (i > 0 && next[i - 1].seq !== undefined && (next[i - 1].seq as number) > (msg.seq as number)) i--;
  next.splice(i, 0, msg);
  messages = next;
}

/** Upgrade an optimistic own message to its persisted identity. */
function reconcileOwn(
  clientMsgId: string,
  seq?: number,
  timestamp?: number,
  deliveryState: ChatMessage['deliveryState'] = 'accepted',
): boolean {
  const msg = messages.find((m) => m.clientMsgId === clientMsgId);
  if (!msg) return false;
  if (seq !== undefined) msg.seq = seq;
  if (timestamp !== undefined) msg.timestamp = timestamp;
  msg.deliveryState = deliveryState;
  if (deliveryState === 'accepted') msg.deliveryError = undefined;
  // Re-sort now that it has a seq.
  if (seq !== undefined) {
    messages = [...messages].sort(bySeq);
  }
  return true;
}

function bySeq(a: ChatMessage, b: ChatMessage): number {
  const as = a.seq ?? Number.POSITIVE_INFINITY;
  const bs = b.seq ?? Number.POSITIVE_INFINITY;
  if (as !== bs) return as - bs;
  return a.timestamp - b.timestamp;
}

function isOwnUser(userName: string): boolean {
  const state = getLoginState();
  return !!state?.email && state.email === userName;
}

function getActiveTournamentId(): string | undefined {
  const { tournamentRecord } = tournamentEngine.getTournament();
  return tournamentRecord?.tournamentId;
}

/** Provider + tournament identity attached to outgoing messages so the
 *  super-admin monitor can render its grouping pills. */
function getProviderTournamentMeta(): { providerId?: string; providerAbbr?: string; tournamentName?: string } {
  const { tournamentRecord } = tournamentEngine.getTournament();
  const org = tournamentRecord?.parentOrganisation;
  return {
    providerId: org?.organisationId,
    providerAbbr: org?.organisationAbbreviation || org?.organisationName,
    tournamentName: tournamentRecord?.tournamentName,
  };
}

function recomputeUnread(tournamentId: string): void {
  unreadCount = modalOpen ? 0 : Math.max(0, computeUnreadFromMessages(tournamentId));
}

function computeUnreadFromMessages(tournamentId: string): number {
  const lastReadAt = readLastReadAt(tournamentId);
  let count = 0;
  for (const m of messages) {
    if (!m.isOwn && m.timestamp > lastReadAt) count++;
  }
  return count;
}

// ── localStorage: lastReadAt (unread) ──

function readLastReadMap(): Record<string, number> {
  return readNumberMap(LAST_READ_STORAGE_KEY);
}

function readLastReadAt(tournamentId: string): number {
  return readLastReadMap()[tournamentId] ?? 0;
}

function writeLastReadAt(tournamentId: string, timestamp: number): void {
  writeNumberMapEntry(LAST_READ_STORAGE_KEY, tournamentId, timestamp);
}

// ── localStorage: lastSeenSeq (delivery / gap) ──

function readLastSeenSeq(tournamentId: string): number {
  return readNumberMap(LAST_SEEN_SEQ_KEY)[tournamentId] ?? 0;
}

function advanceLastSeenSeq(seq?: number): void {
  if (seq === undefined) return;
  const tournamentId = getActiveTournamentId();
  if (!tournamentId) return;
  if (seq > readLastSeenSeq(tournamentId)) writeNumberMapEntry(LAST_SEEN_SEQ_KEY, tournamentId, seq);
}

// ── localStorage helpers ──

function readNumberMap(key: string): Record<string, number> {
  try {
    const raw = globalThis.localStorage?.getItem(key);
    if (!raw) return {};
    const parsed = JSON.parse(raw);
    return typeof parsed === 'object' && parsed ? parsed : {};
  } catch {
    return {};
  }
}

function writeNumberMapEntry(key: string, id: string, value: number): void {
  try {
    const map = readNumberMap(key);
    map[id] = value;
    globalThis.localStorage?.setItem(key, JSON.stringify(map));
  } catch {
    // ignore — quota errors or disabled storage shouldn't break chat
  }
}
