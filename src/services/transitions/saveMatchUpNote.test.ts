import { matchUpNoteMethod, readMatchUpNote, saveMatchUpNote } from './saveMatchUpNote';
import { TEMPLATE_SCORING_USTA, resolveTieFormat } from '@courthive/competition-catalogue';
import { mocksEngine, tournamentEngine } from 'competition-factory';
import { mutationRequest } from 'services/mutation/mutationRequest';
import { beforeEach, describe, expect, it, vi } from 'vitest';

// The real engine: every answer below is the factory's, through the same module TMX calls.
vi.mock('services/factory/engine', async () => ({
  tournamentEngine: (await import('competition-factory')).tournamentEngine,
}));
vi.mock('services/mutation/mutationRequest', () => ({ mutationRequest: vi.fn() }));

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

const isBye = (matchUp: any) => matchUp.matchUpStatus === 'BYE';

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
  { label: 'double walkover', drawProfile: SE, outcome: { matchUpStatus: 'DOUBLE_WALKOVER' } },
  { label: 'double default', drawProfile: SE, outcome: { matchUpStatus: 'DOUBLE_DEFAULT' } },
  { label: 'BYE', drawProfile: { drawSize: 8, participantsCount: 6 }, pick: (matchUps) => matchUps.find(isBye) },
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
  ).sort((a: any, b: any) => Number(isBye(a)) - Number(isBye(b))); // BYEs last: `pick` defaults to the first
  const { matchUpId } = pick(firstRound);
  if (outcome) {
    const result: any = tournamentEngine.setMatchUpStatus({ drawId, matchUpId, outcome });
    expect(result.success).toEqual(true);
  }
  return { drawId, matchUpId };
}

/** Write a note exactly as TMX sends it: the one method `matchUpNoteMethod` builds, run by the engine. */
function writeNote({ drawId, matchUpId, notes }: { drawId: string; matchUpId: string; notes: string }) {
  const { method, params } = matchUpNoteMethod({ drawId, matchUpId, notes });
  return (tournamentEngine as any)[method](params);
}

beforeEach(() => vi.mocked(mutationRequest).mockClear());

describe('a note changes nothing in the record but the note', () => {
  it.each(CASES)('$label', (testCase) => {
    const { drawId, matchUpId } = setup(testCase);
    const before = recordNow();

    const result = writeNote({ drawId, matchUpId, notes: 'Result cleared at the referee’s request' });

    expect(result.success).toEqual(true);
    const changed = differences(before, recordNow());
    expect(changed).toHaveLength(1);
    expect(changed[0]).toMatch(/\.notes$/);
    expect(readMatchUpNote({ drawId, matchUpId })).toEqual('Result cleared at the referee’s request');
  });

  it('replaces an earlier note, still changing nothing else', () => {
    const { drawId, matchUpId } = setup({ label: 'completed', drawProfile: SE, outcome: generated(twoSets) });
    writeNote({ drawId, matchUpId, notes: 'First' });
    const before = recordNow();

    writeNote({ drawId, matchUpId, notes: 'Second' });

    expect(differences(before, recordNow())).toEqual([expect.stringMatching(/\.notes$/)]);
    expect(readMatchUpNote({ drawId, matchUpId })).toEqual('Second');
  });

  it('removes a note on empty text, and on text that is only blanks', () => {
    const { drawId, matchUpId } = setup({ label: 'completed', drawProfile: SE, outcome: generated(twoSets) });
    const before = recordNow();
    writeNote({ drawId, matchUpId, notes: 'Kept for now' });

    const result = writeNote({ drawId, matchUpId, notes: '   ' });

    expect(result.success).toEqual(true);
    expect(readMatchUpNote({ drawId, matchUpId })).toEqual('');
    expect(differences(before, recordNow())).toEqual([]);
  });
});

describe('saveMatchUpNote', () => {
  it('sends one setMatchUpNotes through mutationRequest, with the text trimmed and nothing else', () => {
    const callback = vi.fn();

    saveMatchUpNote({ drawId: 'd', matchUpId: 'm', notes: '  Trimmed  ', callback });

    expect(mutationRequest).toHaveBeenCalledWith({
      methods: [{ method: 'setMatchUpNotes', params: { drawId: 'd', matchUpId: 'm', notes: 'Trimmed' } }],
      callback,
    });
  });
});
