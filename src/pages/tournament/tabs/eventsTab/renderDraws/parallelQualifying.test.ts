import { emptyPositions, qualifyingSiblings, shareSelection } from './parallelQualifying';
import { drawDefinitionConstants, mocksEngine, tournamentEngine } from 'competition-factory';
import { defined } from 'functions/testing/defined';
import { describe, expect, it } from 'vitest';

const { MAIN, QUALIFYING, QUALIFYING_GROUP_OPERATOR } = drawDefinitionConstants;

/** A draw with a 32 MAIN, 16 qualifying entries and qualifying structures as profiled, generated with nobody positioned in them. */
function operatorDraw(qualifyingProfiles: any[]) {
  const {
    eventIds: [eventId],
  } = mocksEngine.generateTournamentRecord({
    eventProfiles: [{ eventName: 'E', participantsProfile: { participantsCount: 40 } }],
    setState: true,
  });
  const entries = defined(tournamentEngine.getEvent({ eventId }).event).entries ?? [];
  const qualifyingIds = entries.slice(24).map(({ participantId }) => participantId);
  tournamentEngine.modifyEntriesStatus({
    entryStatus: 'DIRECT_ACCEPTANCE',
    participantIds: qualifyingIds,
    entryStage: QUALIFYING,
    eventId,
  });
  const result: any = tournamentEngine.generateDrawDefinition({
    qualifyingGroupMethod: QUALIFYING_GROUP_OPERATOR,
    ignoreStageSpace: true,
    qualifyingProfiles,
    drawSize: 32,
    eventId,
  });
  expect(result.error).toBeUndefined();
  tournamentEngine.addDrawDefinition({ eventId, drawDefinition: result.drawDefinition });
  const drawId: string = result.drawDefinition.drawId;
  const drawDefinition = () => defined(tournamentEngine.getEvent({ drawId }).drawDefinition) as any;
  const qualifying = () => drawDefinition().structures.filter(({ stage }: any) => stage === QUALIFYING);
  return { drawId, drawDefinition, qualifying, qualifyingIds };
}

const profile = (drawSize = 8) => ({ roundTarget: 1, structureProfiles: [{ drawSize, qualifyingPositions: 4 }] });

describe('qualifyingSiblings', () => {
  it('two qualifying structures into one MAIN round are each other\u2019s sibling; MAIN has none', () => {
    const { drawDefinition, qualifying } = operatorDraw([profile(), profile()]);
    const [first, second] = qualifying();
    expect(qualifyingSiblings(drawDefinition(), first.structureId).map((s) => s.structureId)).toEqual([
      second.structureId,
    ]);
    expect(qualifyingSiblings(drawDefinition(), second.structureId).map((s) => s.structureId)).toEqual([
      first.structureId,
    ]);
    const main = drawDefinition().structures.find(({ stage }: any) => stage === MAIN);
    expect(qualifyingSiblings(drawDefinition(), main.structureId)).toEqual([]);
    expect(qualifyingSiblings(undefined, first.structureId)).toEqual([]);
  });

  it('one qualifying structure has no sibling', () => {
    const { drawDefinition, qualifying } = operatorDraw([profile(16)]);
    expect(qualifyingSiblings(drawDefinition(), qualifying()[0].structureId)).toEqual([]);
  });

  it('reads the round from the structure or its extension, and tells stage sequences apart', () => {
    const structure = (structureId: string, extra: object = {}) => ({ structureId, stage: QUALIFYING, ...extra });
    const structures = [
      structure('a'),
      structure('b', { roundTarget: 1 }),
      structure('c', { extensions: [{ name: 'roundTarget', value: 2 }] }),
      structure('d', { roundTarget: 2 }),
      structure('e', { roundTarget: 2, stageSequence: 2 }),
    ];
    const siblings = (structureId: string) =>
      qualifyingSiblings({ structures }, structureId).map((sibling) => sibling.structureId);
    expect(siblings('a')).toEqual(['b']);
    expect(siblings('c')).toEqual(['d']);
    expect(siblings('e')).toEqual([]);
  });
});

describe('positioning a parallel structure with the director\u2019s share of the pool', () => {
  it('without a choice the pool does not fit and the factory says so; with one, exactly those are positioned', () => {
    const { drawId, drawDefinition, qualifying, qualifyingIds } = operatorDraw([profile(), profile()]);
    const [first, second] = qualifying();
    expect(emptyPositions(first)).toHaveLength(8);

    const refused: any = tournamentEngine.automatedPositioning({
      structureId: first.structureId,
      applyPositioning: false,
      drawId,
    });
    expect(refused.error?.code).toBe('ERR_INSUFFICIENT_DRAW_POSITIONS');

    const share = qualifyingIds.slice(0, 8);
    const positioned: any = tournamentEngine.automatedPositioning({
      structureId: first.structureId,
      applyPositioning: false,
      participantIds: share,
      drawId,
    });
    expect(positioned.success).toBe(true);
    const set: any = tournamentEngine.setPositionAssignments({
      structurePositionAssignments: [
        {
          positionAssignments: positioned.positionAssignments,
          seedAssignments: positioned.seedAssignments,
          structureId: first.structureId,
        },
      ],
      structureId: first.structureId,
      drawId,
    });
    expect(set.success).toBe(true);
    const placed = (structureId: string) =>
      drawDefinition()
        .structures.find((structure: any) => structure.structureId === structureId)
        .positionAssignments.map(({ participantId }: any) => participantId)
        .filter(Boolean);
    expect(placed(first.structureId).toSorted()).toEqual(share.toSorted());
    expect(emptyPositions(qualifying()[0])).toEqual([]);

    // a participant of the first structure is refused in its sibling, with the factory\u2019s reason
    const elsewhere: any = tournamentEngine.automatedPositioning({
      participantIds: share.slice(0, 2),
      structureId: second.structureId,
      applyPositioning: false,
      drawId,
    });
    expect(elsewhere.error?.code).toBe('ERR_PARTICIPANT_IN_OTHER_QUALIFYING_STRUCTURE');
  });
});

describe('shareSelection', () => {
  it('a pool larger than the structure: up to its positions, nobody chosen to begin with', () => {
    expect(shareSelection(['a', 'b', 'c'], 2)).toEqual({ limit: 2, preselected: [] });
  });

  it('a pool that fits: everyone chosen to begin with, and the director may leave some for a sibling', () => {
    expect(shareSelection(['a', 'b'], 4)).toEqual({ limit: 2, preselected: ['a', 'b'] });
    expect(shareSelection([], 4)).toEqual({ limit: 0, preselected: [] });
  });
});
