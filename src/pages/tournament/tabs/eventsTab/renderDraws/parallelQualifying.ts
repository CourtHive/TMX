/**
 * Parallel qualifying structures: the QUALIFYING structures of a draw with the same stage sequence feeding the same
 * MAIN round. They share one pool of entries, and a structure's share is who is positioned in it, so positioning one
 * of them means choosing which of the pool's unplaced participants it takes. Pure: reads the draw it is given.
 */
import { drawDefinitionConstants } from 'competition-factory';

const { QUALIFYING } = drawDefinitionConstants;
const ROUND_TARGET = 'roundTarget';

type StructureLike = {
  positionAssignments?: { participantId?: string; bye?: boolean; qualifier?: boolean }[];
  extensions?: { name: string; value?: any }[];
  structures?: StructureLike[];
  stageSequence?: number;
  roundTarget?: number;
  structureId: string;
  stage?: string;
};

/** The MAIN round a qualifying structure feeds: an absent `roundTarget` is round 1. */
function roundTargetOf(structure: StructureLike): number {
  return structure.roundTarget ?? structure.extensions?.find(({ name }) => name === ROUND_TARGET)?.value ?? 1;
}

/** The other qualifying structures that share this structure's pool; none for a structure that is not QUALIFYING. */
export function qualifyingSiblings(
  drawDefinition: { structures?: StructureLike[] } | undefined,
  structureId: string,
): StructureLike[] {
  const structures = drawDefinition?.structures ?? [];
  const structure = structures.find((candidate) => candidate.structureId === structureId);
  if (structure?.stage !== QUALIFYING) return [];
  return structures.filter(
    (sibling) =>
      sibling.structureId !== structureId &&
      sibling.stage === QUALIFYING &&
      (sibling.stageSequence ?? 1) === (structure.stageSequence ?? 1) &&
      roundTargetOf(sibling) === roundTargetOf(structure),
  );
}

/** The structure's positions holding nothing (no participant, BYE or qualifier), round robin groups included. */
export function emptyPositions(structure: StructureLike | undefined): number[] {
  if (!structure) return [];
  return [structure, ...(structure.structures ?? [])]
    .flatMap((member) => member.positionAssignments ?? [])
    .filter(({ participantId, bye, qualifier }) => !participantId && !bye && !qualifier)
    .map((assignment: any) => assignment.drawPosition);
}

/**
 * What the director is asked when a parallel structure is positioned: the candidates to choose from, how many the
 * structure takes, and those chosen to begin with: everyone when the unplaced pool fits (the choice is then only
 * whether to leave some for a sibling), nobody when it does not.
 */
export function shareSelection(candidateIds: string[], openPositionsCount: number) {
  const limit = Math.min(candidateIds.length, openPositionsCount);
  return { limit, preselected: candidateIds.length <= openPositionsCount ? candidateIds : [] };
}
