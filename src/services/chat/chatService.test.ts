import { afterEach, beforeEach, describe, expect, it, vi } from 'vitest';

let uuidCounter = 0;
vi.mock('competition-factory', () => ({
  tools: { UUID: () => `cid-${++uuidCounter}` },
}));

const tournamentRecord: any = {
  tournamentId: 't1',
  tournamentName: 'Open',
  parentOrganisation: { organisationId: 'prov-1', organisationAbbreviation: 'ACME' },
};
vi.mock('services/factory/engine', () => ({
  tournamentEngine: { getTournament: () => ({ tournamentRecord }) },
}));

// tmxConstants reaches into the factory, which this file mocks down to tools.UUID
vi.mock('constants/tmxConstants', () => ({ SUPER_ADMIN: 'superadmin' }));

const ME = 'me@test.com';
const login: any = { email: ME, userId: 'me-id', roles: [] };
vi.mock('services/authentication/loginState', () => ({
  getLoginState: () => login,
}));

// Vitest runs in Node — provide an in-memory localStorage.
const memStore: Record<string, string> = {};
vi.stubGlobal('localStorage', {
  getItem: (k: string) => memStore[k] ?? null,
  setItem: (k: string, v: string) => {
    memStore[k] = v;
  },
  removeItem: (k: string) => {
    delete memStore[k];
  },
  clear: () => {
    for (const k of Object.keys(memStore)) delete memStore[k];
  },
});

import {
  getMessages,
  receiveMessage,
  receiveHistory,
  receiveAccepted,
  receiveRejected,
  retryMessage,
  sendMessage,
  setChatSendFn,
  setChatGapFn,
  clearChat,
  canDelete,
  deleteMessage,
  readersOf,
  receiveDeleted,
  receiveRead,
  READ_REPORT_DELAY_MS,
  setChatDeleteFn,
  setChatModalOpen,
  setChatReadFn,
  setReadReceipts,
} from './chatService';

describe('chatService persistence', () => {
  beforeEach(() => {
    uuidCounter = 0;
    localStorage.clear();
    clearChat();
    setChatSendFn(() => {});
    setChatGapFn(() => {});
  });

  afterEach(() => {
    setChatSendFn(() => {});
    setChatGapFn(() => {});
  });

  it('orders received messages by seq and dedupes', () => {
    receiveMessage({ userName: 'a', message: 'second', timestamp: 2, seq: 5 });
    receiveMessage({ userName: 'b', message: 'first', timestamp: 1, seq: 3 });
    receiveMessage({ userName: 'a', message: 'dupe', timestamp: 2, seq: 5 }); // ignored

    const msgs = getMessages();
    expect(msgs.map((m) => m.seq)).toEqual([3, 5]);
    expect(msgs.map((m) => m.message)).toEqual(['first', 'second']);
  });

  it('reconciles an optimistic own message via chatAccepted (no duplicate)', () => {
    let sent: any;
    setChatSendFn((d) => (sent = d));
    sendMessage('hello');

    let mine = getMessages();
    expect(mine).toHaveLength(1);
    expect(mine[0].deliveryState).toBe('sending');
    expect(mine[0].seq).toBeUndefined();
    expect(sent.clientMsgId).toBe('cid-1');
    // provider/tournament metadata rides along for the admin monitor.
    expect(sent).toMatchObject({ tournamentId: 't1', providerAbbr: 'ACME', tournamentName: 'Open' });

    receiveAccepted({ clientMsgId: 'cid-1', seq: 9, timestamp: 100 });
    mine = getMessages();
    expect(mine).toHaveLength(1); // upgraded in place, not duplicated
    expect(mine[0].seq).toBe(9);
    expect(mine[0].deliveryState).toBe('accepted');
  });

  it('keeps the reason a message was refused', () => {
    sendMessage('hello');
    receiveRejected({ clientMsgId: 'cid-1', error: 'HTTP 405' });

    const [mine] = getMessages();
    expect(mine.deliveryState).toBe('failed');
    expect(mine.deliveryError).toBe('HTTP 405');
  });

  it('retries a failed message under its original clientMsgId, and the accept reconciles one bubble', () => {
    const sent: any[] = [];
    setChatSendFn((d) => sent.push(d));
    sendMessage('hello');
    receiveRejected({ clientMsgId: 'cid-1', error: 'HTTP 405' });

    expect(retryMessage('cid-1')).toBe(true);
    let mine = getMessages();
    expect(mine[0].deliveryState).toBe('sending');
    expect(mine[0].deliveryError).toBeUndefined();
    expect(sent).toHaveLength(2);
    expect(sent[1]).toMatchObject({ clientMsgId: 'cid-1', message: 'hello', tournamentId: 't1' });

    receiveAccepted({ clientMsgId: 'cid-1', seq: 11, timestamp: 200 });
    mine = getMessages();
    expect(mine).toHaveLength(1);
    expect(mine[0]).toMatchObject({ seq: 11, deliveryState: 'accepted' });
  });

  it('keeps a message delivered when its answer is lost after the relay echoed it', () => {
    sendMessage('hello');
    // The relay emits the stored message to the whole room, the sender included, and it reconciles the own bubble.
    receiveMessage({ userName: 'me', message: 'hello', timestamp: 100, seq: 9, clientMsgId: 'cid-1' });
    // Then the transport reports the lost answer for the same send.
    receiveRejected({ clientMsgId: 'cid-1', error: 'network' });

    const [mine] = getMessages();
    expect(mine).toMatchObject({ seq: 9, deliveryState: 'accepted' });
    expect(mine.deliveryError).toBeUndefined();
    expect(retryMessage('cid-1')).toBe(false);
  });

  it('settles a failed message as delivered when the relay echo arrives after the lost answer', () => {
    sendMessage('hello');
    receiveRejected({ clientMsgId: 'cid-1', error: 'network' });
    receiveMessage({ userName: 'me', message: 'hello', timestamp: 100, seq: 9, clientMsgId: 'cid-1' });

    expect(getMessages()).toHaveLength(1);
    expect(getMessages()[0]).toMatchObject({ seq: 9, deliveryState: 'accepted' });
  });

  it('retries only a failed own message', () => {
    const sent: any[] = [];
    setChatSendFn((d) => sent.push(d));
    sendMessage('hello');

    expect(retryMessage('cid-1')).toBe(false); // still sending
    receiveAccepted({ clientMsgId: 'cid-1', seq: 9, timestamp: 100 });
    expect(retryMessage('cid-1')).toBe(false); // delivered
    expect(retryMessage('nope')).toBe(false);
    expect(sent).toHaveLength(1);
  });

  it('merges history and dedupes our own acked message by clientMsgId', () => {
    setChatSendFn(() => {});
    sendMessage('mine'); // cid-1, optimistic
    receiveAccepted({ clientMsgId: 'cid-1', seq: 4, timestamp: 50 });

    // History echoes our message (seq 4) plus another — must not duplicate ours.
    receiveHistory({
      tournamentId: 't1',
      messages: [
        { userName: ME, message: 'mine', timestamp: 50, seq: 4, clientMsgId: 'cid-1' },
        { userName: 'x', message: 'theirs', timestamp: 60, seq: 6 },
      ],
    });

    const msgs = getMessages();
    expect(msgs.map((m) => m.seq)).toEqual([4, 6]);
    expect(msgs.filter((m) => m.clientMsgId === 'cid-1')).toHaveLength(1);
  });

  it('requests a gap fill when the backfill window starts after the last-seen seq', () => {
    const gap = vi.fn();
    setChatGapFn(gap);
    // Pretend we previously saw up to seq 2 in this tournament.
    localStorage.setItem('tmx_chat_lastSeenSeq', JSON.stringify({ t1: 2 }));

    // Backfill only carries seq >= 10 — there's a hole between 2 and 10.
    receiveHistory({ tournamentId: 't1', messages: [{ userName: 'x', message: 'recent', timestamp: 1, seq: 10 }] });

    expect(gap).toHaveBeenCalledWith({ tournamentId: 't1', afterSeq: 2 });
  });

  it('does not gap-fill a contiguous backfill', () => {
    const gap = vi.fn();
    setChatGapFn(gap);
    localStorage.setItem('tmx_chat_lastSeenSeq', JSON.stringify({ t1: 9 }));
    receiveHistory({ tournamentId: 't1', messages: [{ userName: 'x', message: 'r', timestamp: 1, seq: 10 }] });
    expect(gap).not.toHaveBeenCalled();
  });
});

describe('chatService read receipts and deletion', () => {
  const own = (seq: number) => ({ userName: ME, message: `mine ${seq}`, timestamp: seq, seq });
  const theirs = (seq: number) => ({ userName: 'b@test.com', message: `theirs ${seq}`, timestamp: seq, seq });
  const reads = (...positions: [string, string, number][]) =>
    positions.map(([readerId, name, seq]) => ({ readerId, name, seq }));
  const bySeq = (seq: number) => getMessages().find((m) => m.seq === seq)!;

  beforeEach(() => {
    localStorage.clear();
    login.roles = [];
    setChatModalOpen(false);
    setReadReceipts(true);
    clearChat();
    setChatReadFn(undefined);
    setChatDeleteFn(undefined);
  });

  afterEach(() => {
    vi.useRealTimers();
    setChatModalOpen(false);
  });

  it('counts the others who have read an own message, by name, never its sender', () => {
    receiveHistory({
      tournamentId: 't1',
      messages: [own(10), theirs(11), own(12)],
      reads: reads(['b', 'Bea', 12], ['c', 'clubx', 10], ['me-id', 'Me', 12]),
    });
    expect(readersOf(bySeq(10))).toEqual(['Bea', 'clubx']);
    expect(readersOf(bySeq(12))).toEqual(['Bea']);
    expect(readersOf(bySeq(11)), 'not an own message').toEqual([]);
  });

  it('an own message from history is stored, so it shows as sent', () => {
    receiveHistory({ tournamentId: 't1', messages: [own(10), theirs(11)] });
    expect(bySeq(10).deliveryState).toBe('accepted');
    expect(bySeq(11).deliveryState).toBeUndefined();
  });

  it('a live read only raises a position, takes a new name, and a withdrawal removes the reader', () => {
    receiveHistory({ tournamentId: 't1', messages: [own(10), own(12)], reads: reads(['b', 'Bea', 12]) });
    receiveRead({ tournamentId: 't1', readerId: 'b', name: 'Bea B', seq: 10 });
    expect(readersOf(bySeq(12))).toEqual(['Bea B']);
    receiveRead({ tournamentId: 'other', readerId: 'c', name: 'Cy', seq: 12 });
    expect(readersOf(bySeq(12)), 'another tournament').toEqual(['Bea B']);
    receiveRead({ tournamentId: 't1', readerId: 'b', name: 'Bea B', seq: null });
    expect(readersOf(bySeq(10))).toEqual([]);
  });

  it('a full history replaces the readers this tab knew; a gap fill adds to them', () => {
    receiveHistory({ tournamentId: 't1', messages: [own(10)], reads: reads(['b', 'Bea', 10]) });
    receiveHistory({ tournamentId: 't1', messages: [], reads: reads(['c', 'Cy', 10]), gap: true });
    expect(readersOf(bySeq(10))).toEqual(['Bea', 'Cy']);
    receiveHistory({ tournamentId: 't1', messages: [], reads: reads(['c', 'Cy', 10]) });
    expect(readersOf(bySeq(10))).toEqual(['Cy']);
  });

  it('a deleted message keeps its place and loses its text, live, from history, and when already held', () => {
    receiveHistory({ tournamentId: 't1', messages: [theirs(10), theirs(11)] });
    receiveDeleted({ tournamentId: 't1', seq: 10 });
    expect(bySeq(10)).toMatchObject({ deleted: true, message: '' });
    receiveHistory({ tournamentId: 't1', messages: [{ ...theirs(11), message: undefined, deleted: true }] });
    expect(bySeq(11)).toMatchObject({ deleted: true, message: '' });
    receiveHistory({ tournamentId: 't1', messages: [{ ...theirs(12), message: undefined, deleted: true }] });
    expect(bySeq(12)).toMatchObject({ deleted: true, message: '' });
    expect(getMessages().map((m) => m.seq)).toEqual([10, 11, 12]);
    expect(readersOf(bySeq(10)), 'a deleted message has no receipts').toEqual([]);
  });

  it('one may delete one’s own stored message; a super-admin, any', () => {
    receiveHistory({ tournamentId: 't1', messages: [own(10), theirs(11)] });
    expect(canDelete(bySeq(10))).toBe(true);
    expect(canDelete(bySeq(11))).toBe(false);
    login.roles = ['superadmin'];
    expect(canDelete(bySeq(11))).toBe(true);
    receiveDeleted({ tournamentId: 't1', seq: 11 });
    expect(canDelete(bySeq(11)), 'already deleted').toBe(false);
  });

  it('deleting marks the message only when AMS deleted it', async () => {
    receiveHistory({ tournamentId: 't1', messages: [own(10), own(11)] });
    const asked: any[] = [];
    setChatDeleteFn(async (data) => {
      asked.push(data);
      return data.seq === 10;
    });
    expect(await deleteMessage(10)).toBe(true);
    expect(await deleteMessage(11)).toBe(false);
    expect(asked).toEqual([
      { tournamentId: 't1', seq: 10 },
      { tournamentId: 't1', seq: 11 },
    ]);
    expect(bySeq(10).deleted).toBe(true);
    expect(bySeq(11).deleted).toBeUndefined();
  });

  it('reports the newest seq once settled, only while the panel is open, and only when it grew', () => {
    vi.useFakeTimers();
    const reported: any[] = [];
    setChatReadFn((data) => reported.push(data));
    receiveHistory({ tournamentId: 't1', messages: [theirs(10), theirs(11)] });
    vi.advanceTimersByTime(READ_REPORT_DELAY_MS);
    expect(reported, 'panel closed').toEqual([]);

    setChatModalOpen(true);
    vi.advanceTimersByTime(READ_REPORT_DELAY_MS - 1);
    expect(reported, 'still settling').toEqual([]);
    vi.advanceTimersByTime(1);
    expect(reported).toEqual([{ tournamentId: 't1', seq: 11 }]);

    setChatModalOpen(true);
    vi.advanceTimersByTime(READ_REPORT_DELAY_MS);
    expect(reported, 'nothing new').toHaveLength(1);

    receiveMessage(theirs(12));
    receiveMessage(theirs(13));
    vi.advanceTimersByTime(READ_REPORT_DELAY_MS);
    expect(reported, 'a burst sends one report').toEqual([
      { tournamentId: 't1', seq: 11 },
      { tournamentId: 't1', seq: 13 },
    ]);
  });

  it('reports nothing with receipts off, and reports again when they are turned back on', () => {
    vi.useFakeTimers();
    const reported: any[] = [];
    setChatReadFn((data) => reported.push(data));
    setReadReceipts(false);
    receiveHistory({ tournamentId: 't1', messages: [theirs(10)] });
    setChatModalOpen(true);
    vi.advanceTimersByTime(READ_REPORT_DELAY_MS);
    expect(reported).toEqual([]);
    setReadReceipts(true);
    vi.advanceTimersByTime(READ_REPORT_DELAY_MS);
    expect(reported).toEqual([{ tournamentId: 't1', seq: 10 }]);
  });
});
