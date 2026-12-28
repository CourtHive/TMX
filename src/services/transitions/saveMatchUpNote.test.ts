import {
  matchUpNoteMethod,
  notesMethodAvailable,
  noteRefusal,
  readMatchUpNote,
  saveMatchUpNote,
  storedOutcome,
} from './saveMatchUpNote';
import { TEMPLATE_SCORING_USTA, resolveTieFormat } from '@courthive/competition-catalogue';
import { mocksEngine, tournamentEngine } from 'competition-factory';
import { mutationRequest } from 'services/mutation/mutationRequest';
import { beforeEach, describe, expect, it, vi } from 'vitest';

// The real engine: every answer below is the factory's, through the same module TMX calls.
vi.mock('services/factory/engine', async () => ({
  tournamentEngine: (await import('competition-factory')).tournamentEngine,
}));
vi.mock('services/mutation/mutationRequest', () => ({ mutationRequest: vi.fn() }));
// The server's reported factory version: none by default, as before the version check has answered.
const server = vi.hoisted(() => ({ version: undefined as string | undefined }));
vi.mock('services/version/versionStatus', async (original) => ({
  ...(await original<any>()),
  getServerFactoryVersion: () => server.version,
}));

/** A scoring policy with a reason vocabulary, so a result can carry a reason as a director's would. */
const POLICY: any = { scoring: (TEMPLATE_SCORING_USTA as any).scoring };
const reason = (matchUpStatus: string): string => POLICY.scoring.matchUpStatusCodes[matchUpStatus][0].matchUpStatusCode;

/** Keys a note write may change besides the note: the engine's time stamps and its version stamp on the draw. */
const STAMPS = new Set(['updatedAt', 'factory']);

/** Every path at which two records differ, ignoring the stamps; `notes` is reported like any other field. */
function differences(before: any, after: any, path = '', out: string[] = []): string[] {
  if (before === after) return out;
  if (typeof before !== 'object' || typeof after !== 'object' || before === null || after === null) {
    out.push(path);
    return out;
  }
  for (const key of new Set([...Object.keys(before), ...Object.keys(after)])) {
    if (STAMPS.has(key)) continue;
    differences(before[key], after[key], `${path}.${key}`, out);
  }
  return out;
}

const recordNow = () => structuredClone(tournamentEngine.getTournament().tournamentRecord);

const twoSets = { scoreString: '6-3 6-2', winningSide: 1, matchUpStatus: 'COMPLETED' };
const generated = (args: any) => (mocksEngine as any).generateOutcomeFromScoreString(args).outcome;
const RETIRED_6_3_2_1 = {
  matchUpStatus: 'RETIRED',
  winningSide: 1,
  score: {
    sets: [
      { setNumber: 1, side1Score: 6, side2Score: 3, winningSide: 1 },
      { setNumber: 2, side1Score: 2, side2Score: 1 },
    ],
  },
};

type Case = {
  label: string;
  drawProfile: Record<string, any>;
  outcome?: Record<string, any>;
  extra?: Record<string, any>;
  pick?: (matchUps: any[]) => any;
};

const SE = { drawSize: 8 };
const FMLC = { drawSize: 8, drawType: 'FIRST_MATCH_LOSER_CONSOLATION' };
const TEAM = { drawSize: 4, eventType: 'TEAM', tieFormat: resolveTieFormat('DOMINANT_DUO') };
const dual = (matchUps: any[]) => matchUps.find((matchUp) => matchUp.matchUpType === 'TEAM');
const line = (matchUps: any[]) => dual(matchUps).tieMatchUps[0];
const playedOut = { completeAllMatchUps: true };

const exits = (draw: Record<string, any>, carried: string): Case[] => [
  { label: `retired${carried}`, drawProfile: draw, outcome: RETIRED_6_3_2_1 },
  {
    label: `retired with a reason${carried}`,
    drawProfile: draw,
    outcome: { ...RETIRED_6_3_2_1, sideStatusCodes: { 2: reason('RETIRED') } },
  },
  { label: `walkover${carried}`, drawProfile: draw, outcome: { matchUpStatus: 'WALKOVER', winningSide: 1 } },
  {
    label: `walkover with a reason${carried}`,
    drawProfile: draw,
    outcome: { matchUpStatus: 'WALKOVER', winningSide: 1, sideStatusCodes: { 2: reason('WALKOVER') } },
  },
  { label: `default${carried}`, drawProfile: draw, outcome: { matchUpStatus: 'DEFAULTED', winningSide: 2 } },
  {
    label: `default with a reason${carried}`,
    drawProfile: draw,
    outcome: { matchUpStatus: 'DEFAULTED', winningSide: 2, sideStatusCodes: { 1: reason('DEFAULTED') } },
  },
];

const CASES: Case[] = [
  { label: 'unplayed', drawProfile: SE },
  {
    label: 'in progress',
    drawProfile: SE,
    outcome: { ...RETIRED_6_3_2_1, matchUpStatus: 'IN_PROGRESS', winningSide: undefined },
  },
  { label: 'completed', drawProfile: SE, outcome: generated(twoSets) },
  ...exits(SE, ''),
  ...exits(FMLC, ', carried into the consolation'),
  { label: 'team dual, unplayed', drawProfile: TEAM, pick: dual },
  { label: 'team line, unplayed', drawProfile: TEAM, pick: line },
  { label: 'team dual, decided', drawProfile: TEAM, pick: dual, extra: playedOut },
  { label: 'team line, completed', drawProfile: TEAM, pick: line, extra: playedOut },
];

function setup({ drawProfile, outcome, extra = {}, pick = (matchUps) => matchUps[0] }: Case) {
  const {
    drawIds: [drawId],
  } = mocksEngine.generateTournamentRecord({
    drawProfiles: [drawProfile],
    policyDefinitions: POLICY,
    setState: true,
    nonRandom: 1,
    ...extra,
  } as any);
  const firstRound = (
    tournamentEngine.allDrawMatchUps({ drawId, matchUpFilters: { roundNumbers: [1] } }).matchUps ?? []
  ).filter((matchUp: any) => matchUp.matchUpStatus !== 'BYE');
  const { matchUpId } = pick(firstRound);
  if (outcome) {
    const result: any = tournamentEngine.setMatchUpStatus({ drawId, matchUpId, outcome });
    expect(result.success).toEqual(true);
  }
  return { drawId, matchUpId };
}

/** Write a note exactly as TMX sends it: the one method `matchUpNoteMethod` builds, run by the engine. */
function writeNote({ drawId, matchUpId, notes }: { drawId: string; matchUpId: string; notes: string }) {
  const { method, refusal } = matchUpNoteMethod({ drawId, matchUpId, notes });
  expect(refusal).toBeUndefined();
  return (tournamentEngine as any)[method!.method](method!.params);
}

beforeEach(() => {
  vi.mocked(mutationRequest).mockClear();
  server.version = undefined;
  delete (tournamentEngine as any).setMatchUpNotes;
});

describe('a note changes nothing in the record but the note', () => {
  it.each(CASES)('$label', (testCase) => {
    const { drawId, matchUpId } = setup(testCase);
    const stored = tournamentEngine.findMatchUp({ drawId, matchUpId }).matchUp as any;
    const before = recordNow();

    const result = writeNote({ drawId, matchUpId, notes: 'Result cleared at the referee’s request' });

    expect(result.success).toEqual(true);
    const changed = differences(before, recordNow());
    expect(changed).toHaveLength(1);
    expect(changed[0]).toMatch(/\.notes$/);
    expect(readMatchUpNote({ drawId, matchUpId })).toEqual('Result cleared at the referee’s request');
    // the result the note travelled with is the one that was stored
    const after = tournamentEngine.findMatchUp({ drawId, matchUpId }).matchUp as any;
    expect(after.matchUpStatus).toEqual(stored.matchUpStatus);
    expect(after.winningSide).toEqual(stored.winningSide);
    expect(after.score).toEqual(stored.score);
    expect(after.sideStatusCodes).toEqual(stored.sideStatusCodes);
  });

  it('replaces an earlier note, still changing nothing else', () => {
    const { drawId, matchUpId } = setup({ label: 'completed', drawProfile: SE, outcome: generated(twoSets) });
    writeNote({ drawId, matchUpId, notes: 'First' });
    const before = recordNow();

    writeNote({ drawId, matchUpId, notes: 'Second' });

    expect(differences(before, recordNow())).toEqual([expect.stringMatching(/\.notes$/)]);
    expect(readMatchUpNote({ drawId, matchUpId })).toEqual('Second');
  });
});

describe('why the stored result always travels with the note', () => {
  it('a note sent without the result takes the winner away and still reports success', () => {
    const { drawId, matchUpId } = setup({ label: 'completed', drawProfile: SE, outcome: generated(twoSets) });

    const result: any = tournamentEngine.setMatchUpStatus({ drawId, matchUpId, outcome: {}, notes: 'x' } as any);

    // If this ever fails, the engine has stopped doing this, and the guard can be reconsidered with it.
    expect(result.success).toEqual(true);
    const after = tournamentEngine.findMatchUp({ drawId, matchUpId }).matchUp as any;
    expect(after.winningSide).toBeUndefined();
  });

  it('the outcome sent is the stored status, winner and sets, and no reason', () => {
    const { drawId, matchUpId } = setup({
      label: 'retired with a reason',
      drawProfile: SE,
      outcome: { ...RETIRED_6_3_2_1, sideStatusCodes: { 2: reason('RETIRED') } },
    });
    const stored = tournamentEngine.findMatchUp({ drawId, matchUpId }).matchUp as any;

    expect(storedOutcome(stored)).toEqual({
      matchUpStatus: 'RETIRED',
      winningSide: 1,
      score: { sets: stored.score.sets },
    });
  });
});

describe('where a note is not offered', () => {
  it('a BYE: the engine reports success and stores nothing', () => {
    const {
      drawIds: [drawId],
    } = mocksEngine.generateTournamentRecord({ drawProfiles: [{ drawSize: 8, participantsCount: 6 }], setState: true });
    const bye: any = (tournamentEngine.allDrawMatchUps({ drawId }).matchUps ?? []).find(
      (matchUp: any) => matchUp.matchUpStatus === 'BYE',
    );
    expect(bye).toBeDefined();
    const before = recordNow();
    const unguarded: any = tournamentEngine.setMatchUpStatus({
      drawId,
      matchUpId: bye.matchUpId,
      outcome: storedOutcome(bye),
      notes: 'x',
    });
    expect(unguarded.success).toEqual(true);
    expect(differences(before, recordNow())).toEqual([]);

    expect(noteRefusal(bye)).toEqual('bye');
    expect(matchUpNoteMethod({ drawId, matchUpId: bye.matchUpId, notes: 'x' })).toEqual({ refusal: 'bye' });
  });

  it('a double walkover: the engine reports success and stores nothing', () => {
    const { drawId, matchUpId } = setup({
      label: 'double walkover',
      drawProfile: SE,
      outcome: { matchUpStatus: 'DOUBLE_WALKOVER' },
    });
    const stored = tournamentEngine.findMatchUp({ drawId, matchUpId }).matchUp as any;
    const before = recordNow();
    const unguarded: any = tournamentEngine.setMatchUpStatus({
      drawId,
      matchUpId,
      outcome: storedOutcome(stored),
      notes: 'x',
    });
    expect(unguarded.success).toEqual(true);
    expect(differences(before, recordNow())).toEqual([]);

    expect(matchUpNoteMethod({ drawId, matchUpId, notes: 'x' })).toEqual({ refusal: 'doubleExit' });
  });

  it('empty text is never sent: the engine cannot remove a note and would keep the old one', () => {
    const { drawId, matchUpId } = setup({ label: 'completed', drawProfile: SE, outcome: generated(twoSets) });
    writeNote({ drawId, matchUpId, notes: 'Kept' });
    const unguarded: any = tournamentEngine.setMatchUpStatus({
      drawId,
      matchUpId,
      outcome: storedOutcome(tournamentEngine.findMatchUp({ drawId, matchUpId }).matchUp),
      notes: '',
    });
    expect(unguarded.success).toEqual(true);
    expect(readMatchUpNote({ drawId, matchUpId })).toEqual('Kept');

    expect(saveMatchUpNote({ drawId, matchUpId, notes: '   ' })).toEqual({ refusal: 'empty' });
    expect(mutationRequest).not.toHaveBeenCalled();
  });

  it('sends one method through mutationRequest, with the text trimmed', () => {
    const { drawId, matchUpId } = setup({ label: 'completed', drawProfile: SE, outcome: generated(twoSets) });

    expect(saveMatchUpNote({ drawId, matchUpId, notes: '  Trimmed  ' })).toEqual({});

    const [[{ methods }]] = vi.mocked(mutationRequest).mock.calls as any;
    expect(methods).toHaveLength(1);
    expect(methods[0].method).toEqual('setMatchUpStatus');
    expect(methods[0].params.notes).toEqual('Trimmed');
    expect(methods[0].params).not.toHaveProperty('allowChangePropagation');
  });
});

describe('setMatchUpNotes, once both engines have it (factory 8.9.0)', () => {
  const withNotesMethod = () => {
    (tournamentEngine as any).setMatchUpNotes = vi.fn();
  };

  it.each([
    ['no method here, server 8.9.0', false, '8.9.0', false],
    ['method here, server unknown', true, undefined, false],
    ['method here, server 8.8.0', true, '8.8.0', false],
    ['method here, server 8.9.0', true, '8.9.0', true],
    ['method here, server 9.0.0', true, '9.0.0', true],
  ])('%s', (_, hasMethod, serverVersion, expected) => {
    const engine = hasMethod ? { setMatchUpNotes: () => undefined } : {};
    expect(notesMethodAvailable({ engine, serverVersion })).toEqual(expected);
  });

  it('sends the note alone, with no outcome', () => {
    const { drawId, matchUpId } = setup({ label: 'completed', drawProfile: SE, outcome: generated(twoSets) });
    withNotesMethod();
    server.version = '8.9.0';

    expect(matchUpNoteMethod({ drawId, matchUpId, notes: 'x' })).toEqual({
      method: { method: 'setMatchUpNotes', params: { drawId, matchUpId, notes: 'x' } },
    });
  });

  it('stays on setMatchUpStatus while the server is older, whatever this engine has', () => {
    const { drawId, matchUpId } = setup({ label: 'completed', drawProfile: SE, outcome: generated(twoSets) });
    withNotesMethod();
    server.version = '8.8.0';

    expect(matchUpNoteMethod({ drawId, matchUpId, notes: 'x' }).method?.method).toEqual('setMatchUpStatus');
  });

  it('offers BYEs and double exits, and removes a note on empty text', () => {
    const { drawId, matchUpId } = setup({
      label: 'double walkover',
      drawProfile: SE,
      outcome: { matchUpStatus: 'DOUBLE_WALKOVER' },
    });
    withNotesMethod();
    server.version = '8.9.0';
    const stored = tournamentEngine.findMatchUp({ drawId, matchUpId }).matchUp;

    expect(noteRefusal({ matchUpStatus: 'BYE' })).toBeUndefined();
    expect(noteRefusal(stored)).toBeUndefined();
    expect(saveMatchUpNote({ drawId, matchUpId, notes: '  ' })).toEqual({});
    const [[{ methods }]] = vi.mocked(mutationRequest).mock.calls as any;
    expect(methods).toEqual([{ method: 'setMatchUpNotes', params: { drawId, matchUpId, notes: '' } }]);
  });
});
