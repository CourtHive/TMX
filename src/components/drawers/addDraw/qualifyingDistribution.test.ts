import { drawDefinitionConstants, mocksEngine, tournamentEngine } from 'competition-factory';
import { qualifyingScaleAttributes } from './qualifyingScale';
import { preferencesConfig } from 'config/preferencesConfig';
import { afterEach, describe, expect, it } from 'vitest';
import { topologyToDrawOptions } from 'courthive-components';
import { defined } from 'functions/testing/defined';
import {
  defaultQualifyingGroupMethod,
  hasParallelQualifying,
  parallelQualifyingRounds,
  qualifyingDistribution,
  qualifyingGroupMethodItem,
} from './qualifyingDistribution';

// constants
import { QUALIFYING_GROUP_METHOD } from 'constants/tmxConstants';

const {
  MAIN,
  QUALIFYING,
  QUALIFYING_GROUP_OPERATOR,
  QUALIFYING_GROUP_RANDOM,
  QUALIFYING_GROUP_SEEDED,
  SINGLE_ELIMINATION,
  WINNER,
} = drawDefinitionConstants;

const t = (key: string, values: Record<string, unknown> = {}) =>
  `${key.split('.').pop()}:${Object.entries(values)
    .map(([k, v]) => `${k}=${v}`)
    .join(',')}`;

const node = (id: string, stage: string, drawSize: number, qualifyingPositions?: number) => ({
  structureType: SINGLE_ELIMINATION,
  position: { x: 0, y: 0 },
  structureName: id,
  qualifyingPositions,
  drawSize,
  stage,
  id,
});
const topology = (qualifying: [string, number, number][]) => ({
  nodes: [node('main', MAIN, 32), ...qualifying.map(([id, size, positions]) => node(id, QUALIFYING, size, positions))],
  edges: qualifying.map(([id, , positions]) => ({
    qualifyingPositions: positions,
    targetRoundNumber: 1,
    targetNodeId: 'main',
    id: `${id}-main`,
    linkType: WINNER,
    sourceNodeId: id,
  })),
  drawName: 'Template',
  selectedNodeId: null,
  selectedEdgeId: null,
});
const scale = { scaleType: 'RATING', scaleName: 'WTN', accessor: 'wtnRating', eventType: 'SINGLES' };

describe('parallel qualifying in a draw\u2019s options', () => {
  it('profiles sharing a round are parallel; an absent roundTarget is round 1', () => {
    expect(parallelQualifyingRounds({ qualifyingProfiles: [{}, { roundTarget: 1 }, { roundTarget: 2 }] })).toEqual([1]);
    expect(parallelQualifyingRounds({ qualifyingProfiles: [{ roundTarget: 2 }, { roundTarget: 2 }, {}] })).toEqual([2]);
    expect(hasParallelQualifying({ qualifyingProfiles: [{ roundTarget: 1 }, { roundTarget: 2 }] })).toBe(false);
    expect(hasParallelQualifying({})).toBe(false);
    expect(hasParallelQualifying(undefined)).toBe(false);
  });

  it('a topology with two qualifying structures into MAIN round 1 is parallel; one structure is not', () => {
    const parallel = topologyToDrawOptions(
      topology([
        ['Q North', 8, 4],
        ['Q South', 8, 4],
      ]) as any,
    );
    expect(hasParallelQualifying(parallel.drawOptions)).toBe(true);
    expect(hasParallelQualifying(topologyToDrawOptions(topology([['Q', 16, 8]]) as any).drawOptions)).toBe(false);
  });
});

describe('the method the director chooses', () => {
  it('defaults to Seeded with a scale, Random without, where Seeded is disabled and the help says why', () => {
    expect(defaultQualifyingGroupMethod(scale)).toBe(QUALIFYING_GROUP_SEEDED);
    expect(defaultQualifyingGroupMethod(undefined)).toBe(QUALIFYING_GROUP_RANDOM);

    const withScale = qualifyingGroupMethodItem({ scaleAttributes: scale, translate: t });
    expect(withScale.field).toBe(QUALIFYING_GROUP_METHOD);
    expect(withScale.value).toBe(QUALIFYING_GROUP_SEEDED);
    expect(withScale.options.map(({ value, selected, disabled }) => [value, selected, disabled])).toEqual([
      [QUALIFYING_GROUP_SEEDED, true, false],
      [QUALIFYING_GROUP_RANDOM, false, false],
      [QUALIFYING_GROUP_OPERATOR, false, false],
    ]);
    expect(withScale.help.text).toBe('qualifyingGroupHelp:scaleName=WTN');

    const without = qualifyingGroupMethodItem({ translate: t });
    expect(without.value).toBe(QUALIFYING_GROUP_RANDOM);
    expect(without.options.map(({ value, selected, disabled }) => [value, selected, disabled])).toEqual([
      [QUALIFYING_GROUP_SEEDED, false, true],
      [QUALIFYING_GROUP_RANDOM, true, false],
      [QUALIFYING_GROUP_OPERATOR, false, false],
    ]);
    expect(without.help.text).toBe('qualifyingGroupNoScale:');
  });

  it('gives the factory the method, and the scale where it is read', () => {
    expect(qualifyingDistribution({ method: QUALIFYING_GROUP_SEEDED, scaleAttributes: scale })).toEqual({
      qualifyingGroupMethod: QUALIFYING_GROUP_SEEDED,
      scaleAttributes: scale,
    });
    expect(qualifyingDistribution({ method: QUALIFYING_GROUP_RANDOM, scaleAttributes: scale })).toEqual({
      qualifyingGroupMethod: QUALIFYING_GROUP_RANDOM,
      scaleAttributes: scale,
    });
    expect(qualifyingDistribution({ method: QUALIFYING_GROUP_OPERATOR, scaleAttributes: scale })).toEqual({
      qualifyingGroupMethod: QUALIFYING_GROUP_OPERATOR,
    });
    // Seeded cannot be asked for without a scale: the factory refuses it
    expect(qualifyingDistribution({ method: QUALIFYING_GROUP_SEEDED })).toEqual({
      qualifyingGroupMethod: QUALIFYING_GROUP_RANDOM,
    });
    // nothing chosen: the default
    expect(qualifyingDistribution({ scaleAttributes: scale }).qualifyingGroupMethod).toBe(QUALIFYING_GROUP_SEEDED);
    expect(qualifyingDistribution({}).qualifyingGroupMethod).toBe(QUALIFYING_GROUP_RANDOM);
  });

  it('the choice reaches the draw options through the topology conversion', () => {
    const state = topology([
      ['Q North', 8, 4],
      ['Q South', 8, 4],
    ]) as any;
    const distribution = qualifyingDistribution({ method: QUALIFYING_GROUP_OPERATOR });
    expect(topologyToDrawOptions(state, distribution).drawOptions.qualifyingGroupMethod).toBe(
      QUALIFYING_GROUP_OPERATOR,
    );
    expect(topologyToDrawOptions(state).drawOptions.qualifyingGroupMethod).toBeUndefined();
  });
});

describe('qualifyingScaleAttributes: the scale a shared pool can be ordered by', () => {
  const original = preferencesConfig.get().activeScale;
  afterEach(() => preferencesConfig.set({ activeScale: original }));

  /** An event whose last 16 entries are QUALIFYING, its participants rated on WTN or not at all. */
  function eventWithQualifying(rated: boolean) {
    const {
      eventIds: [eventId],
    } = mocksEngine.generateTournamentRecord({
      eventProfiles: [
        {
          participantsProfile: { participantsCount: 32, scaleAllParticipants: true },
          ...(rated && { category: { ratingType: 'WTN' } }),
          eventName: 'E',
        },
      ],
      setState: true,
    });
    const entries = defined(tournamentEngine.getEvent({ eventId }).event).entries ?? [];
    tournamentEngine.modifyEntriesStatus({
      participantIds: entries.slice(16).map(({ participantId }) => participantId),
      entryStatus: 'DIRECT_ACCEPTANCE',
      entryStage: QUALIFYING,
      eventId,
    });
    return defined(tournamentEngine.getEvent({ eventId }).event);
  }

  it('the active scale, for the event\u2019s type, when a qualifying entry holds a value for it', () => {
    preferencesConfig.set({ activeScale: 'wtn' });
    const scaleAttributes = qualifyingScaleAttributes(eventWithQualifying(true));
    expect(scaleAttributes).toEqual({
      eventType: 'SINGLES',
      accessor: 'wtnRating',
      scaleType: 'RATING',
      scaleName: 'WTN',
    });
    // the factory seeds a shared pool with them
    expect(qualifyingDistribution({ scaleAttributes }).qualifyingGroupMethod).toBe(QUALIFYING_GROUP_SEEDED);
  });

  it.each([
    [QUALIFYING_GROUP_SEEDED, [8, 8]],
    [QUALIFYING_GROUP_RANDOM, [8, 8]],
    [QUALIFYING_GROUP_OPERATOR, [0, 0]],
  ])('a topology generated %s: each structure holds its own share of the pool', (method, placedCounts) => {
    preferencesConfig.set({ activeScale: 'wtn' });
    const event = eventWithQualifying(true);
    const state = topology([
      ['Q North', 8, 4],
      ['Q South', 8, 4],
    ]) as any;
    const distribution = qualifyingDistribution({ method, scaleAttributes: qualifyingScaleAttributes(event) });
    const { drawOptions } = topologyToDrawOptions(state, distribution);
    const result: any = tournamentEngine.generateDrawDefinition({
      ...drawOptions,
      drawEntries: event.entries,
      ignoreStageSpace: true,
      eventId: event.eventId,
    });
    expect(result.error).toBeUndefined();
    const placed = result.drawDefinition.structures
      .filter(({ stage }: any) => stage === QUALIFYING)
      .map(({ positionAssignments }: any) =>
        positionAssignments.map(({ participantId }: any) => participantId).filter(Boolean),
      );
    expect(placed.map((ids: string[]) => ids.length)).toEqual(placedCounts);
    // nobody plays in both
    expect(new Set(placed.flat()).size).toBe(placed.flat().length);
  });

  it('nothing when nobody in the pool holds the scale, or no scale is active', () => {
    preferencesConfig.set({ activeScale: 'wtn' });
    expect(qualifyingScaleAttributes(eventWithQualifying(false))).toBeUndefined();
    const event = eventWithQualifying(true);
    // rated participants, none of them a QUALIFYING entry
    const mainOnly = (event.entries ?? []).filter(({ entryStage }) => entryStage !== QUALIFYING);
    expect(qualifyingScaleAttributes({ ...event, entries: mainOnly })).toBeUndefined();
    preferencesConfig.set({ activeScale: 'not-a-scale' });
    expect(qualifyingScaleAttributes(event)).toBeUndefined();
    expect(qualifyingScaleAttributes(undefined)).toBeUndefined();
  });
});
