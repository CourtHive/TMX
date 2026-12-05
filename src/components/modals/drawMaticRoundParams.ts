/**
 * The drawMatic parameters for an automated ad-hoc round.
 * With dynamic ratings on, each round recomputes the ratings from every completed matchUp in the draw
 * (refreshDynamic) instead of carrying the stored dynamic values forward, so a corrected score in an
 * earlier round reaches the ratings that pair the next one.
 */
type DrawMaticRoundOptions = {
  participantIds: string[];
  useDynamicRatings: boolean;
  teamAvoidance: boolean;
  scaleAccessor?: string;
  structureId?: string;
  roundsCount: number;
  scaleName?: string;
  drawId?: string;
};

export function drawMaticRoundParams({
  useDynamicRatings,
  participantIds,
  teamAvoidance,
  scaleAccessor,
  structureId,
  roundsCount,
  scaleName,
  drawId,
}: DrawMaticRoundOptions) {
  return {
    dynamicRatings: useDynamicRatings,
    convertToELO: useDynamicRatings,
    refreshDynamic: useDynamicRatings,
    participantIds,
    scaleAccessor,
    roundsCount,
    scaleName,
    structureId,
    drawId,
    ...(teamAvoidance === false && { sameTeamValue: 0 }),
  };
}
