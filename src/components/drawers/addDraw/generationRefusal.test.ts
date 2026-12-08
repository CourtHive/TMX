import { generationRefusalMessage, parallelQualifyingRefusal } from './generationRefusal';
import { drawDefinitionConstants } from 'competition-factory';
import { describe, expect, it } from 'vitest';

const { SINGLE_ELIMINATION, MAIN, QUALIFYING, WINNER } = drawDefinitionConstants;

const node = (id: string, stage: string, drawSize: number, qualifyingPositions?: number) => ({
  structureName: id,
  structureType: SINGLE_ELIMINATION,
  position: { x: 0, y: 0 },
  qualifyingPositions,
  drawSize,
  stage,
  id,
});
const winnerEdge = (sourceNodeId: string, qualifyingPositions: number) => ({
  id: `${sourceNodeId}-main`,
  targetNodeId: 'main',
  targetRoundNumber: 1,
  qualifyingPositions,
  linkType: WINNER,
  sourceNodeId,
});
const topology = (qualifying: [string, number, number][]) => ({
  drawName: 'Template',
  nodes: [node('main', MAIN, 32), ...qualifying.map(([id, size, positions]) => node(id, QUALIFYING, size, positions))],
  edges: qualifying.map(([id, , positions]) => winnerEdge(id, positions)),
  selectedNodeId: null,
  selectedEdgeId: null,
});

describe('parallelQualifyingRefusal — a template the factory would refuse', () => {
  it('two qualifying chains into main round 1: refused, in the builder’s words', () => {
    const refusal = parallelQualifyingRefusal(
      topology([
        ['Q1', 16, 4],
        ['Q2', 16, 4],
      ]),
    );
    expect(refusal?.message).toContain('Use one structure with more qualifiers');
  });

  it('one qualifying chain: nothing to refuse', () => {
    expect(parallelQualifyingRefusal(topology([['Q', 32, 8]]))).toBeUndefined();
  });
});

describe('generationRefusalMessage — the factory’s reason reaches the director', () => {
  it('two qualifying profiles into one round: the message carries the reason', async () => {
    const { mocksEngine, tournamentEngine } = await import('competition-factory');
    const {
      eventIds: [eventId],
    } = mocksEngine.generateTournamentRecord({
      eventProfiles: [{ eventName: 'E', participantsProfile: { participantsCount: 32 } }],
      setState: true,
    });
    const profile = { structureProfiles: [{ drawSize: 16, qualifyingPositions: 4 }] };
    const result: any = tournamentEngine.generateDrawDefinition({
      qualifyingProfiles: [profile, profile],
      drawSize: 32,
      eventId,
    });
    expect(result.error).toBeDefined();
    expect(generationRefusalMessage(result)).toContain('distinct roundTarget');
  });

  it('an error without a reason reads as the error', () => {
    expect(generationRefusalMessage({ error: { message: 'Invalid values' } })).toBe('Invalid values');
    expect(generationRefusalMessage({ error: {} })).toBe('Error');
  });
});
