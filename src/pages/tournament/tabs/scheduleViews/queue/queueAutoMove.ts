/**
 * The Schedule Queue's automatic move: when a court is free, the next waiting match for it goes on by itself, its row
 * and its call in one request (CA, 27 December 2026). The Queue runs this in place of the Grid's auto-call, which does
 * not run while the Queue is open; a match the Grid gave a row is a waiting match for its court like any other.
 *
 * Gated as the Grid's auto-call is: today only, and only on a running desk (a viewer never stamps a call). A call held
 * back for its time is stamped at that time when it goes on (`autoCallStamp`), and a call in flight is not sent again
 * (`createAutoCallGuard`).
 */
import { venueClock, venueToday, venueWallClockToMs } from 'functions/venueTimeFrame';
import { isRunningDesk } from 'services/authentication/isRunningDesk';
import { readQueueCourts, queueRowFor } from './queueCourtData';
import { goOnCourtMethods, holdsRowOn } from './queueActions';
import { competitionNow } from 'services/clock/competitionClock';
import { getLoginState } from 'services/authentication/loginState';
import { planQueueMoves, type MoveCandidate } from './queueCourts';
import { readTournamentRecord } from 'services/factory/passReads';
import { isDemoClockEligible } from 'services/clock/demoClock';
import { createAutoCallGuard } from '../autoCallInFlight';
import { autoCallStamp } from '../autoCallDueMatches';
import { isScheduleLocked } from '../scheduleLocks';

// constants and types
import type { QueueBoard, QueueCardState } from 'courthive-components';
import type { QueueDay } from './queueData';

export interface QueueAutoMove {
  run: (day: QueueDay, board: QueueBoard) => void;
}

/** The waiting matches that may go on by themselves, in the Waiting list's order. */
export function moveCandidates(
  day: QueueDay,
  board: QueueBoard,
  stateOf: (matchUp: any) => QueueCardState,
): MoveCandidate[] {
  const waiting = board.columns[0]?.groups.flatMap((group) => group.cards.map((card) => card.matchUpId)) ?? [];
  const candidates: MoveCandidate[] = [];
  waiting.forEach((matchUpId, waitingIndex) => {
    const matchUp = day.originals.get(matchUpId);
    const courtId = matchUp?.schedule?.courtId;
    if (!courtId || !matchUp.drawId || stateOf(matchUp) !== 'readyToScore') return;
    const hasRow = holdsRowOn(matchUp, courtId);
    // Giving a locked match a row is a schedule change: that takes the operator, not the clock.
    if (!hasRow && isScheduleLocked(matchUp)) return;
    candidates.push({
      matchUpId,
      drawId: matchUp.drawId,
      courtId,
      courtOrder: hasRow ? Number(matchUp.schedule.courtOrder) : undefined,
      scheduledTime: matchUp.schedule?.scheduledTime || undefined,
      waitingIndex,
    });
  });
  return candidates;
}

export function createQueueAutoMove(params: {
  date: string;
  stateOf: (matchUp: any) => QueueCardState;
  execute: (methods: any[], onDone: () => void) => void;
  onDone: () => void;
}): QueueAutoMove {
  const { date, stateOf, execute, onDone } = params;
  const guard = createAutoCallGuard();
  let awaiting = new Set<string>();

  const run = (day: QueueDay, board: QueueBoard) => {
    if (date !== venueToday()) return;
    const demoTournament = isDemoClockEligible();
    if (!isRunningDesk({ loginState: getLoginState(), tournamentRecord: readTournamentRecord(), demoTournament }))
      return;
    const now = competitionNow();
    const courts = readQueueCourts(date, day, stateOf);
    const freeCourtIds = new Set(courts.filter((court) => court.free).map((court) => court.courtId));
    const plan = planQueueMoves({
      freeCourtIds,
      candidates: moveCandidates(day, board, stateOf),
      nowHHMM: venueClock(now),
    });
    const awaitedBefore = awaiting;
    awaiting = new Set(plan.awaiting);
    const moves = guard.admit(plan.moves, Date.now());
    if (!moves.length) return;

    const nowMs = now.getTime();
    const methods: any[] = [];
    const sent: string[] = [];
    for (const move of moves) {
      const matchUp = day.originals.get(move.matchUpId);
      const court = courts.find((c) => c.courtId === move.courtId);
      if (!matchUp || !court) continue;
      const row = move.courtOrder === undefined ? queueRowFor(date, court) : undefined;
      if (move.courtOrder === undefined && row === undefined) continue;
      const scheduledMs = move.scheduledTime ? venueWallClockToMs(date, move.scheduledTime) : undefined;
      const stampMs = autoCallStamp({ nowMs, scheduledMs, awaited: awaitedBefore.has(move.matchUpId) });
      methods.push(...goOnCourtMethods({ matchUp, date, court, row, calledAt: new Date(stampMs).toISOString() }));
      sent.push(move.matchUpId);
    }
    if (!sent.length) return;
    guard.begin(sent, Date.now());
    execute(methods, () => {
      guard.settle(sent, Date.now());
      onDone();
    });
  };

  return { run };
}
