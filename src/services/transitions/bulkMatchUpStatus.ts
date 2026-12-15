/**
 * Bulk status: one status, set on many selected matchUps at once (a weather day).
 *
 * Only the statuses that need no score are offered: ABANDONED, CANCELLED and DOUBLE_WALKOVER. The batch is sent as a
 * single `bulkMatchUpStatusUpdate({ outcomes })`.
 *
 * ## Refused before the first write, never rolled back
 *
 * `bulkMatchUpStatusUpdate` decides each outcome through `setMatchUpStatus`, one at a time, and a refused outcome does
 * not stop the call: it writes nothing for that matchUp and the outcomes before and after it are still applied. The
 * call then returns its first refusal as `error`, with `committed: true` when anything was saved and one `results`
 * entry per outcome, and it announces only the outcomes it saved. TMX sends the batch with `rollbackOnError: true`,
 * so a refusal at that point would undo the whole batch and announce nothing. The standing rule is to refuse before
 * the first write rather than lean on that rollback, so this pre-check asks the factory about every row first, and
 * the batch is sent only when no row would be refused.
 *
 * ## A decided matchUp is never written
 *
 * A row whose matchUp already has a winner is refused, whatever the status (CA 2026-12-14: "We don't want to lose
 * score data at all in bulk mode"). The factory would accept ABANDONED or CANCELLED over a 6-1 6-3 and the result
 * would be gone; with the header checkbox able to select a whole table, that is one click from every result in the
 * tournament. A result is changed one matchUp at a time, through score entry. The winner is read from the engine at
 * the time of asking, not from the table row, which can be older.
 *
 * A partial score is data too. ABANDONED keeps it (a match stopped at 6-4 3-2 stays 6-4 3-2), but CANCELLED and
 * DOUBLE_WALKOVER clear it, so those two refuse a matchUp that has any score and point to Abandoned instead.
 *
 * Two questions, both answered by the factory and neither re-derived here:
 *
 *   1. `matchUpActions` per row. A DOUBLE_WALKOVER needs both sides present, so the matchUp must offer SCORE (the
 *      same permission TMX asks before it opens score entry on a single row, `scoreActionPermitted`). ABANDONED and
 *      CANCELLED do not: a matchUp still waiting for its participants can be called off (CA 2026-12-14, a weather
 *      day's later rounds), and the factory accepts it. Where SCORE is offered, the status must not be among its
 *      `disabledMatchUpStatuses` (the scope registry the mutation itself consults). A BYE is never a match to call
 *      off; the factory refuses it, and it is named here as a bye rather than as an invalid status.
 *   2. `dryRun` of the outcomes in the order they will be sent, each as its own directive so a refusal names its row.
 *      This is the mutation's own validation, against the record as the earlier outcomes in the batch leave it: a
 *      DOUBLE_WALKOVER ahead of a row changes what that row may become. A refused row is set aside and the rest are
 *      asked again, so the director hears about every refused row at once, not the first one only.
 */
import { BULK_MATCHUP_STATUS_UPDATE } from 'constants/mutationConstants';
import { matchUpStatusConstants, scoreGovernor } from 'competition-factory';
import { tournamentEngine } from 'services/factory/engine';

const { ABANDONED, BYE, CANCELLED, DOUBLE_WALKOVER } = matchUpStatusConstants;

/** The statuses a bulk update may set: each one needs no score. */
export const BULK_MATCHUP_STATUSES: readonly string[] = [ABANDONED, CANCELLED, DOUBLE_WALKOVER];
const BULK_STATUS_SET = new Set(BULK_MATCHUP_STATUSES);
/** The statuses that call a matchUp off: they need no participants, so a matchUp still waiting for them takes one. */
/** The statuses that clear a matchUp's score; ABANDONED keeps it. */
const CLEARS_SCORE: ReadonlySet<string> = new Set([CANCELLED, DOUBLE_WALKOVER]);
const CALLED_OFF: ReadonlySet<string> = new Set([ABANDONED, CANCELLED]);

/** The fields of a matchUps-table row this flow reads. */
export type BulkStatusRow = {
  matchUpId: string;
  drawId: string;
  eventId: string;
  eventName?: string;
  roundName?: string;
  side1?: { participant?: { participantName?: string } };
  side2?: { participant?: { participantName?: string } };
  matchUp?: { tournamentId?: string; matchUpStatus?: string };
};

export type BulkOutcome = {
  tournamentId: string;
  matchUpStatus: string;
  matchUpId: string;
  eventId: string;
  drawId: string;
};

/**
 * Why a row would be refused.
 *  - `bye`: the row is a BYE; there is no match to call off.
 *  - `hasResult`: the matchUp already has a winner; a bulk status would overwrite its result.
 *  - `hasScore`: CANCELLED or DOUBLE_WALKOVER on a matchUp with a partial score, which they would clear.
 *  - `notScorable`: a DOUBLE_WALKOVER on a matchUp the factory offers no SCORE action on (one still waiting for a
 *    participant, a carried exit).
 *  - `statusDisabled`: SCORE is offered but this status is out of scope for the matchUp.
 *  - `refused`: the mutation itself refuses it; `message` is the factory's.
 */
export type BulkRefusal = {
  reason: 'bye' | 'hasResult' | 'hasScore' | 'notScorable' | 'statusDisabled' | 'refused';
  row: BulkStatusRow;
  message?: string;
};

export type BulkPrecheck = {
  /** The batch to send; present only when no row is refused, since one refused row refuses the whole batch. */
  methods?: ReturnType<typeof bulkMatchUpStatusMethods>;
  outcomes: BulkOutcome[];
  refusals: BulkRefusal[];
};

export function isBulkMatchUpStatus(matchUpStatus: string): boolean {
  return BULK_STATUS_SET.has(matchUpStatus);
}

/** The outcome bulkMatchUpStatusUpdate takes for a row: ids only, never the hydrated matchUp. */
export function bulkOutcome(row: BulkStatusRow, matchUpStatus: string, tournamentId: string): BulkOutcome {
  return {
    tournamentId: row.matchUp?.tournamentId ?? tournamentId,
    matchUpId: row.matchUpId,
    eventId: row.eventId,
    drawId: row.drawId,
    matchUpStatus,
  };
}

export function bulkMatchUpStatusMethods(outcomes: BulkOutcome[]) {
  return [{ method: BULK_MATCHUP_STATUS_UPDATE, params: { outcomes } }];
}

/** The line a confirmation or refusal shows for a row: event, round and the two sides. */
export function describeBulkRow(row: BulkStatusRow): string {
  const sides = [row.side1, row.side2].map((side) => side?.participant?.participantName).filter(Boolean);
  const where = [row.eventName, row.roundName].filter(Boolean).join(' ');
  return [where, sides.join(' / ')].filter(Boolean).join(': ');
}

function errorMessage(result: any): string | undefined {
  const error = result?.error;
  const message = error?.message ?? (typeof error === 'string' ? error : undefined);
  const info = typeof result?.info === 'string' ? result.info : undefined;
  return [message, info].filter(Boolean).join(' — ') || undefined;
}

/** Question 1: what `matchUpActions` says about this status on this row; undefined when it is offered. */
function actionRefusal(row: BulkStatusRow, matchUpStatus: string): BulkRefusal | undefined {
  if (row.matchUp?.matchUpStatus === BYE) return { reason: 'bye', row };
  const current: any = tournamentEngine.findMatchUp({ drawId: row.drawId, matchUpId: row.matchUpId })?.matchUp;
  if (current?.winningSide) return { reason: 'hasResult', row };
  if (CLEARS_SCORE.has(matchUpStatus) && current && scoreGovernor.checkScoreHasValue(current)) {
    return { reason: 'hasScore', row };
  }
  const result: any = tournamentEngine.matchUpActions({ drawId: row.drawId, matchUpId: row.matchUpId });
  if (result?.error) return { reason: 'refused', row, message: errorMessage(result) };
  const score = result?.validActions?.find(({ type }: any) => type === 'SCORE');
  if (!score) return CALLED_OFF.has(matchUpStatus) ? undefined : { reason: 'notScorable', row };
  if (score.disabledMatchUpStatuses?.includes(matchUpStatus)) return { reason: 'statusDisabled', row };
  return undefined;
}

/** Question 2: the mutation's own answer, in batch order; every refused row is reported, not only the first. */
function dryRunRefusals(rows: BulkStatusRow[], outcomes: BulkOutcome[]): Omit<BulkPrecheck, 'methods'> {
  const refusals: BulkRefusal[] = [];
  const pending = rows.map((row, index) => ({ row, outcome: outcomes[index] }));

  while (pending.length) {
    const directives = pending.map(({ outcome }) => bulkMatchUpStatusMethods([outcome])[0]);
    // the factory writes into a directive's params as it runs; the batch that is sent must stay as built
    const preview: any = tournamentEngine.dryRun(structuredClone(directives));
    if (preview?.wouldSucceed) break;

    const results: any[] = preview?.results ?? [];
    const failed = results.length ? results.length - 1 : -1;
    if (failed < 0) {
      // refused before any directive ran: nothing in the batch can be sent
      const message = errorMessage(preview) ?? preview?.error?.message;
      refusals.push(...pending.map(({ row }) => ({ reason: 'refused' as const, row, message })));
      pending.length = 0;
      break;
    }
    refusals.push({ reason: 'refused', row: pending[failed].row, message: errorMessage(results[failed]) });
    pending.splice(failed, 1);
  }

  return { outcomes: pending.map(({ outcome }) => outcome), refusals };
}

/**
 * Ask the factory about every selected row before anything is sent.
 *
 * `methods` is the batch to send, and is present only when `refusals` is empty: one refused row refuses the whole
 * batch, since the outcomes that would be accepted were only accepted on the condition that the refused ones are left
 * out, and the director chose them together.
 */
export function precheckBulkMatchUpStatus({
  matchUpStatus,
  rows,
}: {
  matchUpStatus: string;
  rows: BulkStatusRow[];
}): BulkPrecheck {
  if (!isBulkMatchUpStatus(matchUpStatus)) {
    return { outcomes: [], refusals: rows.map((row) => ({ reason: 'statusDisabled', row })) };
  }
  const tournamentId = tournamentEngine.getTournament()?.tournamentRecord?.tournamentId;

  const refusals: BulkRefusal[] = [];
  const offered: BulkStatusRow[] = [];
  for (const row of rows) {
    const refusal = actionRefusal(row, matchUpStatus);
    if (refusal) refusals.push(refusal);
    else offered.push(row);
  }

  const outcomes = offered.map((row) => bulkOutcome(row, matchUpStatus, tournamentId!));
  const mutation = offered.length ? dryRunRefusals(offered, outcomes) : { outcomes: [], refusals: [] };

  const allRefusals = [...refusals, ...mutation.refusals];
  const sendable = !allRefusals.length && mutation.outcomes.length > 0;
  return {
    outcomes: mutation.outcomes,
    refusals: allRefusals,
    ...(sendable ? { methods: bulkMatchUpStatusMethods(mutation.outcomes) } : {}),
  };
}
