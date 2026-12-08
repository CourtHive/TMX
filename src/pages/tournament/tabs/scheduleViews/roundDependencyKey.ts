/**
 * Schedule 2 — the round key a matchUp's scheduling dependencies are filed under.
 *
 * The Profile view's round catalog (`getRounds`) names a round robin round by its container structure, so a
 * dependency key must too: a round robin matchUp (a group's matchUp, a TEAM dual or one of its tie lines) is
 * hydrated with its group's `structureId` and the round robin's `containerStructureId`. Any other matchUp has no
 * container and is keyed by its own structure. The key has the shape of courthive-components' `roundKeyString`.
 *
 * Pure.
 */

/** The fields the key reads off a hydrated matchUp. */
export interface RoundDependencyMatchUp {
  tournamentId?: string;
  eventId?: string;
  drawId?: string;
  structureId?: string;
  containerStructureId?: string;
  roundNumber?: number;
}

export function roundDependencyKey(matchUp: RoundDependencyMatchUp, fallbackTournamentId: string): string {
  const { tournamentId, eventId, drawId, structureId, containerStructureId, roundNumber } = matchUp;
  return [tournamentId || fallbackTournamentId, eventId, drawId, containerStructureId ?? structureId, roundNumber].join(
    '|',
  );
}
