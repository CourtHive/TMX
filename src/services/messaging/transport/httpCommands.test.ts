import { afterEach, beforeEach, describe, expect, it, vi } from 'vitest';

const post = vi.hoisted(() => vi.fn());
vi.mock('services/apis/baseApi', () => ({ baseApi: { post } }));

describe('commands over HTTP', () => {
  let http: typeof import('./httpCommands');
  let warn: ReturnType<typeof vi.spyOn>;

  beforeEach(async () => {
    post.mockReset();
    vi.resetModules();
    http = await import('./httpCommands');
    warn = vi.spyOn(console, 'warn').mockImplementation(() => undefined);
  });

  afterEach(() => warn.mockRestore());

  const command = (ackId: string) => ({ type: 'executionQueue', payload: { ackId, methods: [{ method: 'm' }] } });
  const ack = (payload: any) => ({ deliver: { event: 'ack', payload } });
  const NO_RESPONSE = 'no response';
  const CHAT_REJECTED = 'chatRejected';

  describe('toCommandOutcome', () => {
    it('acks a success', () => {
      expect(http.toCommandOutcome('a1', { status: 200, data: { success: true, publicNotices: [] } })).toEqual(
        ack({ ackId: 'a1', success: true }),
      );
    });

    // P49: the write times ride the ack, as on the socket.
    it('carries the write times on a success', () => {
      const serverUpdatedAt = { t1: '2026-10-08T19:30:00.000Z' };
      const previousServerUpdatedAt = { t1: '2026-10-08T19:29:00.000Z' };
      expect(
        http.toCommandOutcome('a1', { status: 200, data: { success: true, serverUpdatedAt, previousServerUpdatedAt } }),
      ).toEqual(ack({ ackId: 'a1', success: true, serverUpdatedAt, previousServerUpdatedAt }));
    });

    // checkEngineError: InternalServerErrorException({ message, code, context, info }).
    it("carries the engine's refusal as the socket ack does, code and all", () => {
      const data = { statusCode: 500, message: 'addEvent: missing', code: 'ERR_MISSING_TOURNAMENT', context: { c: 1 } };
      expect(http.toCommandOutcome('a1', { status: 500, data })).toEqual(
        ack({
          ackId: 'a1',
          error: { message: 'addEvent: missing', code: 'ERR_MISSING_TOURNAMENT' },
          context: { c: 1 },
        }),
      );
    });

    it('keeps durable 500 responses uncertain and preserves receipt metadata on success', () => {
      expect(http.toCommandOutcome('a', { status: 500 }, 'command-1')).toEqual({ unreachable: 'server 500' });
      expect(
        http.toCommandOutcome(
          'a',
          { status: 200, data: { success: true, commandId: 'command-1', durableReceipt: true, deduplicated: true } },
          'command-1',
        ),
      ).toEqual(ack({ ackId: 'a', success: true, commandId: 'command-1', durableReceipt: true, deduplicated: true }));
    });

    it("carries the mutation gate's 403 as a refusal", () => {
      const data = { statusCode: 403, message: 'Not permitted: addEvent', error: 'Forbidden' };
      expect(http.toCommandOutcome('a1', { status: 403, data })).toEqual(
        ack({ ackId: 'a1', error: { message: 'Not permitted: addEvent' } }),
      );
    });

    it('reads an error the body itself carries', () => {
      const data = { error: { message: 'nope', code: 'ERR_X' } };
      expect(http.toCommandOutcome('a1', { status: 200, data })).toEqual(
        ack({ ackId: 'a1', error: { message: 'nope', code: 'ERR_X' } }),
      );
    });

    // No answer is not a refusal: these must reach the same paths as a socket ack that never came.
    it('treats no response, a gateway error and a 401 as unreachable, and delivers no ack', () => {
      expect(http.toCommandOutcome('a1', undefined)).toEqual({ unreachable: NO_RESPONSE });
      expect(http.toCommandOutcome('a1', { status: 504, data: '<html>' })).toEqual({ unreachable: 'gateway 504' });
      expect(http.toCommandOutcome('a1', { status: 502 })).toEqual({ unreachable: 'gateway 502' });
      expect(http.toCommandOutcome('a1', { status: 401, data: {} })).toEqual({ unreachable: 'not authenticated' });
    });
  });

  describe('toChatOutcome', () => {
    it('turns the answer into the chatAccepted / chatRejected the socket would emit', () => {
      const accepted = { clientMsgId: 'c1', seq: 4, timestamp: 9 };
      expect(http.toChatOutcome('c1', { status: 200, data: { accepted } })).toEqual({
        deliver: { event: 'chatAccepted', payload: accepted },
      });
      const rejected = { clientMsgId: 'c1', error: 'Not authorized to view this tournament' };
      expect(http.toChatOutcome('c1', { status: 200, data: { rejected } })).toEqual({
        deliver: { event: CHAT_REJECTED, payload: rejected },
      });
    });

    it('fails an unanswered message rather than leaving it at "sending"', () => {
      expect(http.toChatOutcome('c1', undefined)).toEqual({
        unreachable: NO_RESPONSE,
        deliver: { event: CHAT_REJECTED, payload: { clientMsgId: 'c1', error: NO_RESPONSE } },
      });
    });

    it('fails any answer that is neither', () => {
      expect(http.toChatOutcome('c1', { status: 500, data: { message: 'x' } })).toEqual({
        deliver: { event: CHAT_REJECTED, payload: { clientMsgId: 'c1', error: 'HTTP 500' } },
      });
      expect(http.toChatOutcome('c1', { status: 200, data: { ignored: true } })).toEqual({
        deliver: { event: CHAT_REJECTED, payload: { clientMsgId: 'c1', error: 'ignored' } },
      });
    });
  });

  it('posts a mutation to /factory without letting baseApi toast a refusal', async () => {
    post.mockResolvedValue({ status: 200, data: { success: true } });
    await http.postCommand('executionQueue', command('a1'));

    const [url, body, config] = post.mock.calls[0];
    expect(url).toBe('/factory');
    expect(body).toEqual(command('a1').payload);
    expect(config.silenceErrors).toBe(true);
    expect(config.timeout).toBe(20_000);
    expect(config.validateStatus(500)).toBe(true);
    expect(config.validateStatus(401)).toBe(false); // left to baseApi's refresh-and-retry
  });

  it('names the command’s tournament in X-Tournament-Id, so a routing proxy need not read the body', async () => {
    post.mockResolvedValue({ status: 200, data: { success: true } });
    const withTournaments = { ...command('a1'), payload: { ...command('a1').payload, tournamentIds: ['t-1', 't-2'] } };
    await http.postCommand('executionQueue', withTournaments);
    expect(post.mock.calls[0][2].headers).toEqual({ 'X-Tournament-Id': 't-1' });

    // A command without a tournament sends no header at all, rather than an empty one.
    await http.postCommand('executionQueue', command('a2'));
    expect(post.mock.calls[1][2].headers).toBeUndefined();
  });

  it('reads the tournament from tournamentIds, then tournamentId, and ignores anything else', () => {
    expect(http.tournamentIdOf({ tournamentIds: ['a', 'b'] })).toBe('a');
    expect(http.tournamentIdOf({ tournamentId: 'c' })).toBe('c');
    expect(http.tournamentIdOf({ tournamentIds: [] })).toBeUndefined();
    expect(http.tournamentIdOf({ tournamentIds: [42] })).toBeUndefined();
    expect(http.tournamentIdOf({ tournamentId: '' })).toBeUndefined();
    expect(http.tournamentIdOf(undefined)).toBeUndefined();
  });

  it('has no chat command: chat goes to courthive-ams, not CFS', () => {
    expect([...http.HTTP_COMMANDS]).toEqual(['executionQueue']);
  });

  it('sends one command at a time, in order', async () => {
    let releaseFirst: ((value: any) => void) | undefined;
    post.mockImplementationOnce(() => new Promise((resolve) => (releaseFirst = resolve)));
    post.mockResolvedValueOnce({ status: 200, data: { success: true } });

    const first = http.postCommand('executionQueue', command('a1'));
    const second = http.postCommand('executionQueue', command('a2'));
    await new Promise((resolve) => setTimeout(resolve, 0));
    expect(post).toHaveBeenCalledTimes(1);

    releaseFirst?.({ status: 200, data: { success: true } });
    await Promise.all([first, second]);
    expect(post.mock.calls.map((call) => call[1].ackId)).toEqual(['a1', 'a2']);
  });

  it('holds the commands behind one that got no answer until the connection is back', async () => {
    post.mockResolvedValueOnce(undefined);
    post.mockResolvedValue({ status: 200, data: { success: true } });

    expect(await http.postCommand('executionQueue', command('a1'))).toHaveProperty('unreachable');
    expect(await http.postCommand('executionQueue', command('a2'))).toHaveProperty('unreachable');
    expect(post).toHaveBeenCalledTimes(1);

    http.resumeCommands();
    expect(await http.postCommand('executionQueue', command('a3'))).toEqual(ack({ ackId: 'a3', success: true }));
  });
  it('treats a thrown network error as uncertain and holds later commands', async () => {
    post.mockRejectedValueOnce(new Error('network reset'));
    expect(await http.postCommand('executionQueue', command('a1'))).toHaveProperty('unreachable');
    expect(await http.postCommand('executionQueue', command('a2'))).toHaveProperty('unreachable');
    expect(post).toHaveBeenCalledTimes(1);
  });
  it('checks compatibility at dispatch, holds a queued write and accepts its retry after alignment', async () => {
    const { setFactoryMismatch } = await import('services/version/versionStatus');
    const queued = http.postCommand('executionQueue', command('a1'));
    setFactoryMismatch({ client: '7.10.0', server: '8.0.0', level: 'major' });
    expect(await queued).toMatchObject({
      unreachable: 'FACTORY_MAJOR_MISMATCH',
      deliver: { payload: { ackId: 'a1', error: { code: 'FACTORY_MAJOR_MISMATCH' } } },
    });
    expect(post).not.toHaveBeenCalled();
    setFactoryMismatch();
    post.mockResolvedValue({ status: 200, data: { success: true } });
    expect(await http.postCommand('executionQueue', command('a1'))).toEqual(ack({ ackId: 'a1', success: true }));
  });

  it('does not post a command when its queued owner has changed', async () => {
    expect(await http.postCommand('executionQueue', command('a1'), () => false)).toHaveProperty('unreachable');
    expect(post).not.toHaveBeenCalled();
  });
});
