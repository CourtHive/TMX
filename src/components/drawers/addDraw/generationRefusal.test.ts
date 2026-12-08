import { generationRefusalMessage } from './generationRefusal';
import { drawDefinitionConstants } from 'competition-factory';
import { describe, expect, it } from 'vitest';

const { QUALIFYING_GROUP_SEEDED } = drawDefinitionConstants;

describe('generationRefusalMessage — the factory’s reason reaches the director', () => {
  it('a seeded split of a shared qualifying pool without a scale: the message carries the reason', async () => {
    const { mocksEngine, tournamentEngine } = await import('competition-factory');
    const {
      eventIds: [eventId],
    } = mocksEngine.generateTournamentRecord({
      eventProfiles: [{ eventName: 'E', participantsProfile: { participantsCount: 32 } }],
      setState: true,
    });
    const profile = { structureProfiles: [{ drawSize: 16, qualifyingPositions: 4 }] };
    const result: any = tournamentEngine.generateDrawDefinition({
      qualifyingGroupMethod: QUALIFYING_GROUP_SEEDED,
      qualifyingProfiles: [profile, profile],
      drawSize: 32,
      eventId,
    });
    expect(result.error).toBeDefined();
    expect(generationRefusalMessage(result)).toContain('SEEDED requires scaleAttributes');
  });

  it('an error without a reason reads as the error', () => {
    expect(generationRefusalMessage({ error: { message: 'Invalid values' } })).toBe('Invalid values');
    expect(generationRefusalMessage({ error: {} })).toBe('Error');
  });
});
