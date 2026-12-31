/**
 * The Schedule Queue's actions: what a card's buttons do, each through the path the rest of TMX already uses.
 *
 * - **Score:** the MatchUps table's branches. A team match opens its scorecard; a match with one side not yet
 *   arrived records an exit before arrival; otherwise the score dialog opens. A refused score says why.
 * - **Call:** the cell menu's "Call to court", confirmed for check-in first, stamped on the competition clock. A match
 *   with no row takes one as it goes on (`queueRowFor`), in the same request as the call.
 * - **Court:** a target court, with no row: `courtOrder` is cleared and the time and date are kept.
 * - **Uncall:** the call cleared (`calledAt: null`). The board offers it only while there is no score.
 * - **Move up / move down:** the catalog's time-block reorder, written as `timeOrder` only.
 */
import { exitBeforeArrivalAction, recordExitBeforeArrival } from 'services/transitions/recordExitBeforeArrival';
import { scheduleErrorMessage } from 'components/tables/matchUpsTable/setMatchUpSchedule';
import { scheduledMatchUpToCatalogItem, writeCatalogReorder } from '../scheduledCatalog';
import { refuseScoreClick } from 'components/tables/matchUpsTable/refuseScoreClick';
import { playedOrderRefusalMessage } from 'services/scheduling/playedOrderRefusal';
import { scoreActionPermitted } from 'services/transitions/scoreActionPermitted';
import { confirmCheckInCall } from 'components/checkIn/confirmCheckInCall';
import { confirmModal } from 'components/modals/baseModal/baseModal';
import { openScorecard } from 'components/overlays/scorecard/scorecard';
import { enterMatchUpScore } from 'services/transitions/scoreMatchUp';
import { mutationRequest } from 'services/mutation/mutationRequest';
import { competitionNowMs } from 'services/clock/competitionClock';
import { tmxToast } from 'services/notifications/tmxToast';
import { participantConstants } from 'competition-factory';
import { queueRowFor, type QueueCourt } from './queueCourtData';
import { queueMoveChange } from 'courthive-components';
import { isScheduleLocked } from '../scheduleLocks';
import { escapeHtml } from 'utilities/escapeHtml';
import { scheduleToast } from '../scheduleToast';
import { t } from 'i18n';

// constants and types
import type { QueueBoard, QueueMoveDirection } from 'courthive-components';
import { ADD_MATCHUP_SCHEDULE_ITEMS, SET_MATCHUP_CALLED_AT } from 'constants/mutationConstants';
import { COMPETITION_ENGINE } from 'constants/tmxConstants';

const { TEAM } = participantConstants;
const WARNING = 'is-warning';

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

/** Said when a court already holds a match: a court takes one call at a time (CA, 27 December 2026). */
function courtTaken(court: QueueCourt | undefined): void {
  scheduleToast({ message: t('queue.courtTaken', { court: court?.label ?? '' }), intent: WARNING });
}

/**
 * Call a matchUp to the court it has a row on: the check-in confirmation first, then the call stamped on the
 * competition clock. The court is read again on confirming and the call refused if it now holds another match.
 */
export function queueCall(
  matchUp: any,
  scheduledDate: string,
  onDone: () => void,
  readCourt?: () => QueueCourt | undefined,
): void {
  const { matchUpId, drawId } = matchUp;
  if (!drawId) return;
  confirmCheckInCall({
    matchUpId,
    drawId,
    scheduledDate,
    onConfirmed: () => {
      const court = readCourt?.();
      if (readCourt && !court?.free) {
        courtTaken(court);
        return onDone();
      }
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

/** A schedule write: the Grid's own (held to the played order, the lock overridden only once confirmed). */
function scheduleMethod(matchUp: any, schedule: any, overrideScheduleLock: boolean) {
  const { matchUpId, drawId } = matchUp;
  const params = {
    matchUpId,
    drawId,
    schedule,
    plannedOrder: false,
    ...(overrideScheduleLock && { overrideScheduleLock }),
  };
  return { method: ADD_MATCHUP_SCHEDULE_ITEMS, params };
}

/** Run `write` once, asking first when the match's schedule is locked. */
function unlessLocked(matchUp: any, write: (overrideScheduleLock: boolean) => void): void {
  if (!isScheduleLocked(matchUp)) return write(false);
  confirmModal({
    title: t('schedule.lockedMoveTitle'),
    query: t('schedule.lockedMoveConfirm'),
    okIntent: WARNING,
    okAction: () => write(true),
  });
}

/** Give a waiting match a target court: the court only, no row; its date and time stay. */
export function queueTargetCourt(matchUp: any, date: string, court: QueueCourt, onDone: () => void): void {
  if (!matchUp.drawId) return;
  unlessLocked(matchUp, (override) =>
    executeQueueMethods(
      [
        scheduleMethod(
          matchUp,
          { scheduledDate: date, courtId: court.courtId, venueId: court.venueId, courtOrder: '' },
          override,
        ),
      ],
      onDone,
    ),
  );
}

/** The methods that put a match on a court now: its row, when it has none there, and the call. */
export function goOnCourtMethods(params: {
  matchUp: any;
  date: string;
  court: QueueCourt;
  row?: number;
  calledAt: string;
  overrideScheduleLock?: boolean;
}): any[] {
  const { matchUp, date, court, row, calledAt, overrideScheduleLock = false } = params;
  const { matchUpId, drawId } = matchUp;
  const place =
    row === undefined
      ? []
      : [
          scheduleMethod(
            matchUp,
            { scheduledDate: date, courtId: court.courtId, venueId: court.venueId, courtOrder: row },
            overrideScheduleLock,
          ),
        ];
  return [...place, { method: SET_MATCHUP_CALLED_AT, params: { matchUpId, drawId, calledAt } }];
}

/** Whether a match already holds a row on this court, so it goes on without a new one. */
export function holdsRowOn(matchUp: any, courtId: string): boolean {
  const { courtId: own, courtOrder } = matchUp?.schedule ?? {};
  return own === courtId && courtOrder !== undefined && courtOrder !== null && courtOrder !== '';
}

/**
 * Call a match onto a court it has no row on: the check-in confirmation, then the court read again (another desk may
 * have put a match on it), a row, and the call, in one request. Refused while the court holds another match.
 */
export function queueCallOnto(params: {
  matchUp: any;
  date: string;
  courtId: string;
  readCourt: (courtId: string) => QueueCourt | undefined;
  onDone: () => void;
}): void {
  const { matchUp, date, courtId, readCourt, onDone } = params;
  const { matchUpId, drawId } = matchUp;
  if (!drawId) return;
  confirmCheckInCall({
    matchUpId,
    drawId,
    scheduledDate: date,
    onConfirmed: () =>
      unlessLocked(matchUp, (overrideScheduleLock) => {
        const court = readCourt(courtId);
        // One call at a time: another desk may have called a match here while the dialog was open.
        if (court && !court.free) {
          courtTaken(court);
          return onDone();
        }
        const row = court ? queueRowFor(date, court) : undefined;
        if (!court || row === undefined) {
          scheduleToast({ message: t('schedule.sendUnavailable'), intent: WARNING });
          return onDone();
        }
        const calledAtMs = competitionNowMs();
        if (calledAtMs === undefined) {
          tmxToast({ message: t('schedule.clockUnavailable'), intent: 'is-danger' });
          return;
        }
        const calledAt = new Date(calledAtMs).toISOString();
        executeQueueMethods(goOnCourtMethods({ matchUp, date, court, row, calledAt, overrideScheduleLock }), onDone);
      }),
  });
}

/** Send a called match back to Waiting. The board offers it only while there is no score. */
export function queueUncall(matchUp: any, onDone: () => void): void {
  const { matchUpId, drawId } = matchUp;
  if (!drawId) return;
  executeQueueMethods([{ method: SET_MATCHUP_CALLED_AT, params: { matchUpId, drawId, calledAt: null } }], onDone);
}
