/**
 * The Schedule Queue's courts: which are free, which row a match takes when it goes on, and which waiting match goes
 * on next by itself (CA, 27 December 2026). Pure: the view supplies the day.
 *
 * - **No rows in the Queue.** A waiting match is given a court only (a target court). It takes a row when it goes on:
 *   the first open row after the rows already played, live or called on that court today.
 * - **Free court.** Nothing live, suspended, incomplete or called on it, and not out of use. A manual Call is refused
 *   only while a match is live there (the board withholds it); the automatic move waits for a court that is free.
 * - **Order.** The waiting matches for one court go on in the order of their scheduled time, and those with no time in
 *   the order of the Waiting list. A match whose time has not come does not go on, and does not hold back one that
 *   is due behind it.
 */

// constants and types
import type { QueueCardState } from 'courthive-components';

/** A match on a court today, as the row rule needs it. */
export interface CourtRowEntry {
  courtOrder?: number | string;
  state: QueueCardState;
}

/** States that put a match on court: its row is spent, and the court is not free. */
const ON_COURT_STATES = new Set<QueueCardState>(['called', 'live', 'suspended', 'incomplete']);

export function occupiesCourt(state: QueueCardState): boolean {
  return ON_COURT_STATES.has(state);
}

function rowNumber(courtOrder: number | string | undefined): number | undefined {
  const row = Number(courtOrder);
  return courtOrder !== '' && courtOrder != null && Number.isInteger(row) && row > 0 ? row : undefined;
}

/**
 * The row (1-based `courtOrder`) a match takes when it goes on this court: past every row played, live or called,
 * and not a row another match holds or a booking blocks.
 */
export function nextOpenRow(entries: CourtRowEntry[], blockedRows: Set<number> = new Set()): number {
  const taken = new Set<number>();
  let floor = 0;
  for (const entry of entries) {
    const row = rowNumber(entry.courtOrder);
    if (row === undefined) continue;
    taken.add(row);
    if (entry.state === 'complete' || occupiesCourt(entry.state)) floor = Math.max(floor, row);
  }
  let row = floor + 1;
  while (taken.has(row) || blockedRows.has(row)) row++;
  return row;
}

/** A waiting match that may go on a court by itself. */
export interface MoveCandidate {
  matchUpId: string;
  drawId: string;
  courtId: string;
  /** Its row, when the Grid gave it one; a target court has none. */
  courtOrder?: number;
  /** `HH:MM`, venue wall clock. */
  scheduledTime?: string;
  /** Its place in the Waiting list as shown. */
  waitingIndex: number;
}

export interface QueueMovePlan {
  moves: MoveCandidate[];
  /** Candidates held back only for their time: when one goes on later, it goes on at its time. */
  awaiting: string[];
}

function byQueueOrder(a: MoveCandidate, b: MoveCandidate): number {
  if (a.scheduledTime && b.scheduledTime && a.scheduledTime !== b.scheduledTime)
    return a.scheduledTime < b.scheduledTime ? -1 : 1;
  if (!!a.scheduledTime !== !!b.scheduledTime) return a.scheduledTime ? -1 : 1;
  return a.waitingIndex - b.waitingIndex;
}

/** For each free court, the first of its waiting matches that is due. `nowHHMM` is the venue's wall clock. */
export function planQueueMoves(params: {
  freeCourtIds: Set<string>;
  candidates: MoveCandidate[];
  nowHHMM: string;
}): QueueMovePlan {
  const { freeCourtIds, candidates, nowHHMM } = params;
  // No venue clock means no move: an untimed match would otherwise go on at any hour.
  if (!nowHHMM) return { moves: [], awaiting: [] };
  const byCourt = new Map<string, MoveCandidate[]>();
  for (const candidate of candidates) {
    if (!freeCourtIds.has(candidate.courtId)) continue;
    byCourt.set(candidate.courtId, [...(byCourt.get(candidate.courtId) ?? []), candidate]);
  }
  const moves: MoveCandidate[] = [];
  const awaiting: string[] = [];
  for (const list of byCourt.values()) {
    const ordered = [...list].sort(byQueueOrder);
    const due = ordered.find((candidate) => !candidate.scheduledTime || candidate.scheduledTime <= nowHHMM);
    if (due) moves.push(due);
    else awaiting.push(ordered[0].matchUpId);
  }
  return { moves, awaiting };
}
