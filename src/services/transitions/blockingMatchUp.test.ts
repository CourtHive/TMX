import { beforeEach, describe, expect, it, vi } from 'vitest';

const { toasts, navigations } = vi.hoisted(() => ({ toasts: [] as any[], navigations: [] as any[] }));

vi.mock('i18n', () => ({
  t: (key: string, options?: Record<string, any>) => (options ? `${key}:${JSON.stringify(options)}` : key),
}));
vi.mock('services/notifications/tmxToast', () => ({ tmxToast: (params: any) => toasts.push(params) }));
vi.mock('components/tables/common/navigateToEvent', () => ({
  navigateToEvent: (params: any) => navigations.push(params),
}));
vi.mock('services/factory/engine', () => ({ tournamentEngine: { allTournamentMatchUps: () => ({ matchUps: [] }) } }));

import { blockingMatchUpIdOf, resolveBlockingMatchUp, showRefusal } from './blockingMatchUp';

// Factory 8.7.0 names the entered result that stands in the way of a refused clear or correction
// (`context.blockingMatchUpId`). TMX says which match it is and offers Show, which goes to its structure and
// highlights it (Mentat planning/TMX_BLOCKING_MATCHUP_NAVIGATION.md).

const refusal = (code: string, blockingMatchUpId?: string) => ({
  error: { code, message: 'A result has been entered downstream' },
  ...(blockingMatchUpId ? { context: { blockingMatchUpId } } : {}),
});

const matchUps: Record<string, any> = {
  sf1: {
    matchUpId: 'sf1',
    eventId: 'e1',
    drawId: 'd1',
    roundName: 'SF',
    sides: [{ participant: { participantName: 'Alice' } }, { participant: { participantName: 'Bob' } }],
  },
  // a TEAM line: it shows inside its dual, so the dual is what gets highlighted
  line1: { matchUpId: 'line1', matchUpTieId: 'dual1', eventId: 'e2', drawId: 'd2', roundName: 'R1', sides: [] },
};
const find = (matchUpId: string) => matchUps[matchUpId];

beforeEach(() => {
  toasts.length = 0;
  navigations.length = 0;
});

describe('blockingMatchUpIdOf', () => {
  it('reads the named result, and nothing else', () => {
    expect(blockingMatchUpIdOf(refusal('ERR_RESULTS_DOWNSTREAM', 'sf1'))).toBe('sf1');
    expect(blockingMatchUpIdOf(refusal('ERR_RESULTS_DOWNSTREAM'))).toBeUndefined();
    expect(blockingMatchUpIdOf({ error: {}, context: { blockingMatchUpId: '' } })).toBeUndefined();
    expect(blockingMatchUpIdOf(undefined)).toBeUndefined();
  });
});

describe('resolveBlockingMatchUp', () => {
  it('finds the match in its own event and draw, with a label', () => {
    expect(resolveBlockingMatchUp('sf1', find)).toEqual({
      matchUpId: 'sf1',
      focusMatchUpId: 'sf1',
      eventId: 'e1',
      drawId: 'd1',
      label: 'SF: Alice vs Bob',
    });
  });

  it('a TEAM line is shown by its dual', () => {
    expect(resolveBlockingMatchUp('line1', find)?.focusMatchUpId).toBe('dual1');
  });

  it('a match missing from the local record resolves to nothing', () => {
    expect(resolveBlockingMatchUp('elsewhere', find)).toBeUndefined();
  });
});

describe('showRefusal', () => {
  it('a refused clear names the match in the way and Show goes to it', () => {
    const beforeShow = vi.fn();
    const named = showRefusal(refusal('ERR_RESULTS_DOWNSTREAM', 'sf1'), { fallback: 'fallback', beforeShow, find });

    expect(named).toBe(true);
    expect(toasts).toHaveLength(1);
    const [toast] = toasts;
    expect(toast.message).toBe('toasts.blocking.clear:{"matchUp":"SF: Alice vs Bob"}');
    expect(toast.intent).toBe('is-warning');
    expect(toast.action.text).toBe('toasts.blocking.show');

    toast.action.onClick();
    expect(beforeShow).toHaveBeenCalledTimes(1);
    expect(navigations).toEqual([{ eventId: 'e1', drawId: 'd1', matchUpId: 'sf1', renderDraw: true }]);
  });

  it('each code that can name a blocker has its own wording', () => {
    showRefusal(refusal('ERR_UNCHANGED_CANNOT_CHANGE_OUTCOME', 'sf1'), { find });
    showRefusal(refusal('ERR_CANNOT_CHANGE_FEED_ELIGIBILITY', 'sf1'), { find });
    showRefusal(refusal('ERR_SOMETHING_NEW', 'sf1'), { find });
    expect(toasts.map((toast) => toast.message.split(':')[0])).toEqual([
      'toasts.blocking.correction',
      'toasts.blocking.feedEligibility',
      'toasts.blocking.other',
    ]);
  });

  it('a TEAM line blocker navigates to its dual', () => {
    showRefusal(refusal('ERR_RESULTS_DOWNSTREAM', 'line1'), { find });
    toasts[0].action.onClick();
    expect(navigations).toEqual([{ eventId: 'e2', drawId: 'd2', matchUpId: 'dual1', renderDraw: true }]);
  });

  it('a blocker not in the local record is still mentioned, with nothing to show', () => {
    showRefusal(refusal('ERR_RESULTS_DOWNSTREAM', 'elsewhere'), { find });
    expect(toasts[0].message).toBe('toasts.blocking.clear:{"matchUp":"toasts.blocking.laterMatch"}');
    expect(toasts[0].action).toBeUndefined();
  });

  it('a refusal that names no blocker shows the caller\u2019s own message, as before', () => {
    const named = showRefusal(refusal('ERR_INVALID_SCORE'), { fallback: 'Set 1: invalid', find });
    expect(named).toBe(false);
    expect(toasts).toEqual([{ message: 'Set 1: invalid', intent: 'is-danger' }]);
  });

  it('without a fallback, the error message is shown', () => {
    showRefusal(refusal('ERR_INVALID_SCORE'), { find });
    expect(toasts[0].message).toBe('A result has been entered downstream');
  });
});
