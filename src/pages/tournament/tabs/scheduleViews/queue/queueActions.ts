/**
 * The Schedule Queue's actions: what a card's buttons do, each through the path the rest of TMX already uses.
 *
 * - **Score:** the MatchUps table's branches. A team match opens its scorecard; a match with one side not yet
 *   arrived records an exit before arrival; otherwise the score dialog opens. A refused score says why.
 * - **Call:** the cell menu's "Call to court", confirmed for check-in first, stamped on the competition clock.
 * - **Move up / move down:** the catalog's time-block reorder, written as `timeOrder` only.
 */
import { exitBeforeArrivalAction, recordExitBeforeArrival } from 'services/transitions/recordExitBeforeArrival';
import { scheduleErrorMessage } from 'components/tables/matchUpsTable/setMatchUpSchedule';
import { scheduledMatchUpToCatalogItem, writeCatalogReorder } from '../scheduledCatalog';
import { refuseScoreClick } from 'components/tables/matchUpsTable/refuseScoreClick';
import { playedOrderRefusalMessage } from 'services/scheduling/playedOrderRefusal';
import { scoreActionPermitted } from 'services/transitions/scoreActionPermitted';
import { confirmCheckInCall } from 'components/checkIn/confirmCheckInCall';
import { openScorecard } from 'components/overlays/scorecard/scorecard';
import { enterMatchUpScore } from 'services/transitions/scoreMatchUp';
import { mutationRequest } from 'services/mutation/mutationRequest';
import { competitionNowMs } from 'services/clock/competitionClock';
import { tmxToast } from 'services/notifications/tmxToast';
import { participantConstants } from 'competition-factory';
import { queueMoveChange } from 'courthive-components';
import { escapeHtml } from 'utilities/escapeHtml';
import { scheduleToast } from '../scheduleToast';
import { t } from 'i18n';

// constants and types
import type { QueueBoard, QueueMoveDirection } from 'courthive-components';
import { SET_MATCHUP_CALLED_AT } from 'constants/mutationConstants';
import { COMPETITION_ENGINE } from 'constants/tmxConstants';

const { TEAM } = participantConstants;

/** Runs schedule methods straight away (the Queue is today's: no plan, no bulk draft) and then refreshes. */
export function executeQueueMethods(methods: any[], onRefresh: () => void): void {
  mutationRequest({
    methods,
    engine: COMPETITION_ENGINE,
    callback: (result: any) => {
      if (!result?.success && !result?.notified) {
        scheduleToast({
          message: playedOrderRefusalMessage(result) ?? scheduleErrorMessage(result?.error),
          intent: 'is-danger',
        });
      }
      onRefresh();
    },
  });
}

/** Score entry for a card's matchUp (the record's, never a display copy). */
export function queueScore(matchUp: any, onDone: () => void): void {
  const { matchUpId, readyToScore, matchUpType, drawId, eventName } = matchUp;
  const exitAction = matchUpType !== TEAM && !readyToScore ? exitBeforeArrivalAction({ matchUpId, drawId }) : undefined;
  if (matchUpType === TEAM) {
    openScorecard({ title: escapeHtml(eventName), matchUpId, drawId, onClose: onDone });
  } else if (exitAction) {
    recordExitBeforeArrival({ action: exitAction, matchUp, callback: onDone });
  } else if (scoreActionPermitted(matchUp)) {
    enterMatchUpScore({ matchUp, matchUpId, callback: onDone });
  } else {
    refuseScoreClick({ score: matchUp.score?.scoreStringSide1, matchUp });
  }
}

/** Call a matchUp to its court: the check-in confirmation first, then the call stamped on the competition clock. */
export function queueCall(matchUp: any, scheduledDate: string, onDone: () => void): void {
  const { matchUpId, drawId } = matchUp;
  if (!drawId) return;
  confirmCheckInCall({
    matchUpId,
    drawId,
    scheduledDate,
    onConfirmed: () => {
      const calledAtMs = competitionNowMs();
      if (calledAtMs === undefined) {
        tmxToast({ message: t('schedule.clockUnavailable'), intent: 'is-danger' });
        return;
      }
      const calledAt = new Date(calledAtMs).toISOString();
      executeQueueMethods([{ method: SET_MATCHUP_CALLED_AT, params: { matchUpId, drawId, calledAt } }], onDone);
    },
  });
}

/**
 * Move a Waiting card one place within its time block, as the board shows the block. The block is resolved from the
 * whole Waiting, so the move writes the same `timeOrder` the catalog's own reorder would.
 */
export function queueMove(params: {
  board: QueueBoard;
  queueMatchUps: any[];
  matchUpId: string;
  direction: QueueMoveDirection;
  onDone: () => void;
}): void {
  const { board, queueMatchUps, matchUpId, direction, onDone } = params;
  const shown = board.columns[0].groups.flatMap((group) => group.cards.map((card) => card.matchUpId));
  const waiting = queueMatchUps.map(scheduledMatchUpToCatalogItem);
  const change = queueMoveChange({ waiting, matchUpId, direction, shown });
  if (change) writeCatalogReorder(change, executeQueueMethods, onDone);
}
