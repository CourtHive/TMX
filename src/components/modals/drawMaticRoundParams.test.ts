/**
 * An automated ad-hoc round with dynamic ratings must pair on ratings recomputed from every completed matchUp
 * in the draw. When an earlier round's score is corrected after its ratings were stored, the next round's
 * ratings take the corrected result instead of building on the stored values.
 */
import { drawDefinitionConstants, mocksEngine, tournamentEngine } from 'competition-factory';
import { drawMaticRoundParams } from './drawMaticRoundParams';
import { scalesMap } from 'config/scalesConfig';
import { describe, expect, it } from 'vitest';

import { ADD_ADHOC_MATCHUPS, ADD_DYNAMIC_RATINGS } from 'constants/mutationConstants';

const { AD_HOC } = drawDefinitionConstants;

const drawId = 'adHocDraw';
const { accessor: scaleAccessor, scaleName } = scalesMap.wtn;

function roundParams(participantIds: string[], structureId: string) {
  return drawMaticRoundParams({
    useDynamicRatings: true,
    teamAvoidance: true,
    participantIds,
    scaleAccessor,
    roundsCount: 1,
    structureId,
    scaleName,
    drawId,
  });
}

// what addAdHocRound sends: the round's matchUps, then each round's rating changes replacing the stored ones
function addRound(result: any, structureId: string) {
  const methods: any[] = [{ method: ADD_ADHOC_MATCHUPS, params: { structureId, matchUps: result.matchUps, drawId } }];
  for (const { ratingChanges } of result.roundResults ?? []) {
    if (ratingChanges && Object.keys(ratingChanges).length)
      methods.push({
        method: ADD_DYNAMIC_RATINGS,
        params: { modifiedScaleValues: ratingChanges, removePriorValues: true },
      });
  }
  expect(tournamentEngine.executionQueue(methods).success).toBe(true);
}

function roundMatchUps(roundNumber: number): any[] {
  const { matchUps } = tournamentEngine.allDrawMatchUps({ drawId, inContext: true });
  return (matchUps ?? []).filter((matchUp) => matchUp.roundNumber === roundNumber);
}

function complete(matchUp: any, winningSide: 1 | 2) {
  const { outcome } = mocksEngine.generateOutcomeFromScoreString({ scoreString: '6-1 6-1', winningSide });
  const result = tournamentEngine.setMatchUpStatus({ matchUpId: matchUp.matchUpId, outcome, drawId });
  expect(result.success).toBe(true);
}

// the dynamic ratings drawMatic would store for the next round; generating a round does not change the record
function nextRoundRatings(params: any): any {
  const result: any = tournamentEngine.drawMatic(params);
  expect(result.success).toBe(true);
  return result.roundResults[0].ratingChanges;
}

const ratingOf = (ratings: any, participantId: string): number => ratings[participantId]?.scaleValue;

describe('drawMaticRoundParams', () => {
  it('asks drawMatic to recompute dynamic ratings only when dynamic ratings are on', () => {
    const base = { participantIds: [], teamAvoidance: true, roundsCount: 1 };
    expect(drawMaticRoundParams({ ...base, useDynamicRatings: true }).refreshDynamic).toBe(true);
    expect(drawMaticRoundParams({ ...base, useDynamicRatings: false }).refreshDynamic).toBe(false);
    expect(drawMaticRoundParams({ ...base, useDynamicRatings: false })).not.toHaveProperty('refreshRatings');
  });

  it('refreshes dynamic ratings from a corrected earlier round', () => {
    mocksEngine.generateTournamentRecord({
      participantsProfile: { idPrefix: 'P', scaleAllParticipants: true },
      drawProfiles: [
        {
          category: { ratingType: scaleName },
          automated: true,
          drawType: AD_HOC,
          roundsCount: 1,
          drawSize: 8,
          scaleName,
          drawId,
        },
      ],
      completeAllMatchUps: true,
      setState: true,
    });

    const event: any = tournamentEngine.getEvent({ drawId });
    const structureId: string = event.drawDefinition.structures[0].structureId;
    const participantIds: string[] = event.drawDefinition.entries.map(({ participantId }: any) => participantId);
    expect(roundMatchUps(1).every(({ winningSide }) => winningSide)).toBe(true);

    // round 2 pairs on round 1's ratings, which are stored
    addRound(tournamentEngine.drawMatic(roundParams(participantIds, structureId)), structureId);
    for (const matchUp of roundMatchUps(2)) complete(matchUp, 1);

    // before any correction, recomputing and carrying the stored values forward agree
    const params = roundParams(participantIds, structureId);
    const refreshed = nextRoundRatings(params);
    const carried = nextRoundRatings({ ...params, refreshDynamic: false });
    for (const participantId of participantIds) {
      expect(ratingOf(refreshed, participantId)).toBeCloseTo(ratingOf(carried, participantId), 6);
    }

    // round 1's first result is reversed after round 2's ratings were stored
    const corrected = roundMatchUps(1)[0];
    const sideOf = (won: boolean) =>
      corrected.sides.find(({ sideNumber }: any) => (sideNumber === corrected.winningSide) === won).participantId;
    const priorWinner: string = sideOf(true);
    const priorLoser: string = sideOf(false);
    complete(corrected, corrected.winningSide === 1 ? 2 : 1);

    const refreshedAfter = nextRoundRatings(params);
    const carriedAfter = nextRoundRatings({ ...params, refreshDynamic: false });

    // carrying the stored values forward still rates the reversed result as it was
    expect(ratingOf(carriedAfter, priorLoser)).toBeCloseTo(ratingOf(carried, priorLoser), 6);
    // the refreshed ratings take the correction: the new winner rises and the former winner falls
    expect(ratingOf(refreshedAfter, priorLoser)).toBeGreaterThan(ratingOf(refreshed, priorLoser));
    expect(ratingOf(refreshedAfter, priorWinner)).toBeLessThan(ratingOf(refreshed, priorWinner));
  });
});
