/**
 * Positions a structure that was generated before its entries (a shell): the entries present now, the
 * qualifier positions and the BYEs, with seeds chosen now from the event's seeding within the seeding policy.
 *
 * The positioning is random, so it runs once, here, and the mutation carries its result (positions and seeds)
 * for the server and this client to replay alike.
 *
 * A parallel qualifying structure shares its pool of entries with the other qualifying structures into the same MAIN
 * round, so the director first chooses which of the pool's unplaced participants this structure takes; exactly those
 * are positioned (`participantIds`). A refusal is shown with the factory's reason.
 */
import { emptyPositions, qualifyingSiblings, shareSelection } from './parallelQualifying';
import { generationRefusalMessage } from 'components/drawers/addDraw/generationRefusal';
import { drawDefinitionConstants, positionActionConstants } from 'competition-factory';
import { selectParticipant } from 'components/modals/selectParticipant';
import { acceptedEntryStatuses } from 'constants/acceptedEntryStatuses';
import { mutationRequest } from 'services/mutation/mutationRequest';
import { tmxToast } from 'services/notifications/tmxToast';
import { tournamentEngine } from 'services/factory/engine';
import { t } from 'i18n';

// constants
import { SET_POSITION_ASSIGNMENTS } from 'constants/mutationConstants';

const { MAIN } = drawDefinitionConstants;
const { ASSIGN_PARTICIPANT } = positionActionConstants;
const IS_WARNING = 'is-warning';

type PositionStructureParams = {
  onPositioned: () => void;
  structureId: string;
  eventId: string;
  drawId: string;
  stage?: string;
};

export function positionStructure(params: PositionStructureParams) {
  const { structureId, drawId } = params;
  const drawDefinition = tournamentEngine.q.drawDefinition({ drawId });
  if (!qualifyingSiblings(drawDefinition, structureId).length) return positionParticipants(params);

  // a parallel qualifying structure: the director chooses its share of the pool
  const structure = drawDefinition?.structures?.find((candidate: any) => candidate.structureId === structureId);
  const openPositions = emptyPositions(structure);
  const candidates = unplacedCandidates({ drawId, structureId, drawPosition: openPositions[0] });
  if (!candidates.length) {
    tmxToast({ message: t('pages.events.actionOptions.noUnplacedParticipants'), intent: IS_WARNING });
    return;
  }
  const { limit, preselected } = shareSelection(
    candidates.map(({ participantId }) => participantId),
    openPositions.length,
  );
  selectParticipant({
    title: t('pages.events.actionOptions.selectForStructure', {
      structureName: structure?.structureName ?? '',
      count: limit,
    }),
    action: { type: ASSIGN_PARTICIPANT, participantsAvailable: candidates },
    selectedParticipantIds: preselected,
    confirmSelection: true,
    selectionLimit: limit,
    onSelection: ({ selected }: { selected?: { participantId: string }[] }) => {
      const participantIds = (selected ?? []).map(({ participantId }) => participantId);
      if (participantIds.length) positionParticipants({ ...params, participantIds });
    },
  });
}

/** The pool's participants this structure may still take: the factory's own answer for one of its open positions. */
function unplacedCandidates({
  drawPosition,
  structureId,
  drawId,
}: {
  drawPosition?: number;
  structureId: string;
  drawId: string;
}): any[] {
  if (!drawPosition) return [];
  const { validActions = [] } = tournamentEngine.positionActions({ drawId, structureId, drawPosition }) ?? {};
  const assign: any = validActions.find(({ type }: any) => type === ASSIGN_PARTICIPANT);
  return assign?.participantsAvailable ?? [];
}

function positionParticipants({
  stage = MAIN,
  participantIds,
  structureId,
  eventId,
  drawId,
  onPositioned,
}: PositionStructureParams & { participantIds?: string[] }) {
  const drawDefinition = tournamentEngine.q.drawDefinition({ drawId });
  const accepted = acceptedEntryStatuses(stage);
  const participantsCount =
    participantIds?.length ??
    (drawDefinition?.entries ?? []).filter(({ entryStage = MAIN, entryStatus }: any) =>
      accepted.includes(`${entryStage}.${entryStatus}`),
    ).length;
  const drawSize = tournamentEngine.getPositionAssignments({ structureId, drawId }).positionAssignments?.length ?? 0;
  const seedsCount = tournamentEngine.getSeedsCount({ participantsCount, drawSize, drawId })?.seedsCount ?? 0;

  const result = tournamentEngine.automatedPositioning({
    ...(participantIds && { participantIds }),
    seedingScaleName: eventId,
    applyPositioning: false,
    structureId,
    seedsCount,
    drawId,
  });

  if (!result.success || !result.positionAssignments?.length) {
    // the factory's reason, as it gives it: more entries than positions, a participant placed in a sibling structure
    tmxToast({
      message: result.error ? generationRefusalMessage(result) : t('pages.events.actionOptions.noPositionAssignments'),
      intent: IS_WARNING,
      pauseOnHover: true,
    });
    return;
  }
  const { positionAssignments, seedAssignments } = result;
  const methods = [
    {
      method: SET_POSITION_ASSIGNMENTS,
      params: {
        structurePositionAssignments: [{ structureId, positionAssignments, seedAssignments }],
        structureId,
        drawId,
      },
    },
  ];

  const postMutation = (mutationResult: any) => {
    if (mutationResult.success) {
      onPositioned();
    } else {
      tmxToast({
        message: mutationResult.error ? generationRefusalMessage(mutationResult) : t('common.error'),
        intent: 'is-danger',
      });
    }
  };

  mutationRequest({ methods, callback: postMutation });
}
