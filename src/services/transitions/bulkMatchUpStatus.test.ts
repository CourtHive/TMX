import { describeBulkRow, precheckBulkMatchUpStatus, type BulkStatusRow } from './bulkMatchUpStatus';
import { mocksEngine, tournamentEngine } from 'competition-factory';
import { describe, expect, it, vi } from 'vitest';

/** The outcome the engine's setMatchUpStatus accepts. */
type MatchUpOutcome = NonNullable<Parameters<typeof tournamentEngine.setMatchUpStatus>[0]>['outcome'];

// The real engine: every answer below is the factory's, through the same module TMX calls.
vi.mock('services/factory/engine', async () => ({
  tournamentEngine: (await import('competition-factory')).tournamentEngine,
}));

const completed = (winningSide: number): NonNullable<MatchUpOutcome> => ({
  matchUpStatus: 'COMPLETED',
  winningSide,
  score: {
    sets: [1, 2].map((setNumber) => ({
      setNumber,
      side1Score: winningSide === 1 ? 6 : 1,
      side2Score: winningSide === 2 ? 6 : 1,
      winningSide,
    })),
  },
});

function setup(drawProfile: Record<string, unknown> = { drawSize: 8 }) {
  const {
    drawIds: [drawId],
    eventIds: [eventId],
  } = mocksEngine.generateTournamentRecord({ drawProfiles: [drawProfile], setState: true, nonRandom: 1 } as any);
  const round = (roundNumber: number): any[] =>
    tournamentEngine.allDrawMatchUps({ drawId, inContext: true, matchUpFilters: { roundNumbers: [roundNumber] } })
      .matchUps ?? [];
  const row = (matchUp: any): BulkStatusRow => ({ matchUpId: matchUp.matchUpId, drawId, eventId, matchUp });
  const score = (matchUpId: string, winningSide: number) => {
    const result: any = tournamentEngine.setMatchUpStatus({ drawId, matchUpId, outcome: completed(winningSide) });
    expect(result.success).toEqual(true);
  };
  const find = (matchUpId: string) => tournamentEngine.findMatchUp({ drawId, matchUpId, inContext: true }).matchUp;
  return { drawId, eventId, round, row, score, find };
}

const recordNow = () => structuredClone(tournamentEngine.getTournament().tournamentRecord);

describe('precheckBulkMatchUpStatus', () => {
  it('refuses the whole batch when one row would be refused, names that row, and writes nothing', () => {
    const { round, row, score } = setup();
    const [first, , third] = round(1);
    // `first` is decided: a bulk status never overwrites a result (CA 2026-12-14), though the factory would accept it
    score(first.matchUpId, 1);
    const before = recordNow();

    const precheck = precheckBulkMatchUpStatus({ matchUpStatus: 'ABANDONED', rows: [row(third), row(first)] });

    expect(precheck.methods).toBeUndefined();
    expect(precheck.refusals).toHaveLength(1);
    expect(precheck.refusals[0].row.matchUpId).toEqual(first.matchUpId);
    expect(precheck.refusals[0].reason).toEqual('hasResult');
    expect(recordNow()).toEqual(before);
    expect(tournamentEngine.findMatchUp({ matchUpId: third.matchUpId }).matchUp?.matchUpStatus).toEqual('TO_BE_PLAYED');
  });

  it('reports every refused row, including a DOUBLE_WALKOVER on one matchUpActions does not offer scoring on', () => {
    const { round, row, score } = setup();
    const [first, second, third] = round(1);
    score(first.matchUpId, 1);
    score(second.matchUpId, 1);
    score(round(2)[0].matchUpId, 1);
    const waiting = round(2)[1]; // no participants yet: no SCORE action, and a double walkover needs both sides

    const precheck = precheckBulkMatchUpStatus({
      matchUpStatus: 'DOUBLE_WALKOVER',
      rows: [row(first), row(third), row(waiting)],
    });

    expect(precheck.methods).toBeUndefined();
    const byId = Object.fromEntries(precheck.refusals.map((refusal) => [refusal.row.matchUpId, refusal.reason]));
    expect(byId).toEqual({ [first.matchUpId]: 'hasResult', [waiting.matchUpId]: 'notScorable' });
  });

  it.each(['ABANDONED', 'CANCELLED', 'DOUBLE_WALKOVER'])('%s never writes to a matchUp that has a winner', (status) => {
    const { round, row, score, find } = setup();
    const [first] = round(1);
    const stale = row(first); // the table row was built before the result: it carries no winner
    score(first.matchUpId, 2);

    const precheck = precheckBulkMatchUpStatus({ matchUpStatus: status, rows: [stale] });
    expect(precheck.methods).toBeUndefined();
    expect(precheck.refusals.map(({ reason }) => reason)).toEqual(['hasResult']);
    expect(find(first.matchUpId)?.winningSide).toEqual(2);
  });

  it('a partial score: CANCELLED and DOUBLE_WALKOVER would clear it and are refused; ABANDONED keeps it', () => {
    const { drawId, round, row, find } = setup();
    const [first] = round(1);
    const partial: any = tournamentEngine.setMatchUpStatus({
      drawId,
      matchUpId: first.matchUpId,
      outcome: {
        matchUpStatus: 'INCOMPLETE',
        score: {
          sets: [
            { setNumber: 1, side1Score: 6, side2Score: 4, winningSide: 1 },
            { setNumber: 2, side1Score: 3, side2Score: 2 },
          ],
        },
      } as any,
    });
    expect(partial.success).toEqual(true);

    for (const status of ['CANCELLED', 'DOUBLE_WALKOVER']) {
      const refused = precheckBulkMatchUpStatus({ matchUpStatus: status, rows: [row(first)] });
      expect(refused.refusals.map(({ reason }) => reason)).toEqual(['hasScore']);
    }

    const abandon = precheckBulkMatchUpStatus({ matchUpStatus: 'ABANDONED', rows: [row(first)] });
    expect(abandon.refusals).toEqual([]);
    expect((tournamentEngine.executionQueue(abandon.methods as any) as any).success).toEqual(true);
    expect(find(first.matchUpId)?.matchUpStatus).toEqual('ABANDONED');
    expect(find(first.matchUpId)?.score?.scoreStringSide1).toEqual('6-4 3-2');
  });

  it('a row the dry run refuses is set aside and the rest asked again, so every refusal is reported', () => {
    const { round, row } = setup();
    const [first, second, third] = round(1);
    // No undecided matchUp in a plain draw is refused by the mutation once the checks above have passed, so the
    // factory's refusal of the first directive is substituted here; what is tested is this module's handling of it.
    const dryRun = vi
      .spyOn(tournamentEngine, 'dryRun')
      .mockImplementationOnce(
        () => ({ wouldSucceed: false, results: [{ error: { message: 'refused by the factory' } }] }) as any,
      );

    const precheck = precheckBulkMatchUpStatus({ matchUpStatus: 'ABANDONED', rows: [first, second, third].map(row) });
    dryRun.mockRestore();

    expect(precheck.methods).toBeUndefined();
    expect(precheck.refusals).toEqual([
      expect.objectContaining({ reason: 'refused', message: 'refused by the factory', row: row(first) }),
    ]);
    // asked again without the refused row: the other two would go
    expect(precheck.outcomes.map(({ matchUpId }) => matchUpId)).toEqual([second.matchUpId, third.matchUpId]);
  });

  it.each(['ABANDONED', 'CANCELLED'])(
    '%s calls off the rounds still waiting for their participants, quarterfinals to final',
    (matchUpStatus) => {
      const { round, row, find } = setup();
      // round 1 unplayed: no later matchUp has a participant, and none is offered SCORE
      const waiting = [...round(2), ...round(3)];
      const rows = [...round(1), ...waiting].map(row);

      const precheck = precheckBulkMatchUpStatus({ matchUpStatus, rows });
      expect(precheck.refusals).toEqual([]);
      expect((tournamentEngine.executionQueue(precheck.methods as any) as any).success).toEqual(true);
      expect(new Set(rows.map(({ matchUpId }) => find(matchUpId)?.matchUpStatus))).toEqual(new Set([matchUpStatus]));
    },
  );

  it('names a BYE as a bye, and sends nothing', () => {
    const { round, row } = setup({ drawSize: 8, participantsCount: 6 });
    const bye = round(1).find((matchUp) => matchUp.matchUpStatus === 'BYE');
    expect(bye).toBeDefined();

    const precheck = precheckBulkMatchUpStatus({ matchUpStatus: 'CANCELLED', rows: [row(bye)] });
    expect(precheck.methods).toBeUndefined();
    expect(precheck.refusals.map(({ reason }) => reason)).toEqual(['bye']);
  });

  it('a valid batch is sent as one bulkMatchUpStatusUpdate and applied through executionQueue', () => {
    const { round, row, find } = setup();
    const rows = round(1).slice(0, 3).map(row);

    const precheck = precheckBulkMatchUpStatus({ matchUpStatus: 'ABANDONED', rows });
    expect(precheck.refusals).toEqual([]);
    expect(precheck.methods).toHaveLength(1);
    expect(precheck.methods?.[0].method).toEqual('bulkMatchUpStatusUpdate');
    expect(precheck.methods?.[0].params.outcomes.map((outcome) => outcome.matchUpId)).toEqual(
      rows.map(({ matchUpId }) => matchUpId),
    );

    const result: any = tournamentEngine.executionQueue(precheck.methods as any);
    expect(result.success).toEqual(true);
    expect(rows.map(({ matchUpId }) => find(matchUpId)?.matchUpStatus)).toEqual([
      'ABANDONED',
      'ABANDONED',
      'ABANDONED',
    ]);
    expect(find(round(1)[3].matchUpId)?.matchUpStatus).toEqual('TO_BE_PLAYED');
  });

  it('DOUBLE_WALKOVER propagates exactly as the same outcome entered singly does', () => {
    const { drawId, round, row, score, find } = setup();
    const [, , third, fourth] = round(1);
    score(fourth.matchUpId, 2);
    const snapshot = recordNow();
    const target = round(2)[1]; // fed by `third` and `fourth`

    const precheck = precheckBulkMatchUpStatus({ matchUpStatus: 'DOUBLE_WALKOVER', rows: [row(third)] });
    expect(precheck.refusals).toEqual([]);
    const bulk: any = tournamentEngine.executionQueue(precheck.methods as any);
    expect(bulk.success).toEqual(true);
    const shape = (matchUp: any) => ({
      matchUpStatus: matchUp?.matchUpStatus,
      winningSide: matchUp?.winningSide,
      participantIds: matchUp?.sides?.map((side: any) => side.participantId ?? null),
    });
    const afterBulk = { source: shape(find(third.matchUpId)), target: shape(find(target.matchUpId)) };

    tournamentEngine.setState(snapshot);
    const single: any = tournamentEngine.setMatchUpStatus({
      drawId,
      matchUpId: third.matchUpId,
      outcome: { matchUpStatus: 'DOUBLE_WALKOVER' },
    });
    expect(single.success).toEqual(true);
    const afterSingle = { source: shape(find(third.matchUpId)), target: shape(find(target.matchUpId)) };

    expect(afterBulk).toEqual(afterSingle);
    expect(afterBulk.source.matchUpStatus).toEqual('DOUBLE_WALKOVER');
    // the factory's decision, observed: the opponent from `fourth` takes round 2 by walkover
    expect(afterBulk.target.matchUpStatus).toEqual('WALKOVER');
    expect(afterBulk.target.participantIds).toContain(find(fourth.matchUpId)?.sides?.[1]?.participantId);
  });

  it('two DOUBLE_WALKOVERs feeding one matchUp are asked in batch order and land as entered one after the other', () => {
    const { drawId, round, row, find } = setup();
    const [, , third, fourth] = round(1);
    const target = round(2)[1];
    const snapshot = recordNow();

    // `fourth`'s DOUBLE_WALKOVER is asked against the record the one for `third` ahead of it leaves
    const precheck = precheckBulkMatchUpStatus({ matchUpStatus: 'DOUBLE_WALKOVER', rows: [row(third), row(fourth)] });
    expect(recordNow()).toEqual(snapshot);
    expect(precheck.refusals).toEqual([]);
    expect((tournamentEngine.executionQueue(precheck.methods as any) as any).success).toEqual(true);
    const afterBulk = find(target.matchUpId);

    tournamentEngine.setState(snapshot);
    for (const matchUpId of [third.matchUpId, fourth.matchUpId]) {
      const single: any = tournamentEngine.setMatchUpStatus({
        drawId,
        matchUpId,
        outcome: { matchUpStatus: 'DOUBLE_WALKOVER' },
      });
      expect(single.success).toEqual(true);
    }
    const afterSingle = find(target.matchUpId);
    expect(afterBulk?.matchUpStatus).toEqual(afterSingle?.matchUpStatus);
    expect(afterBulk?.winningSide).toEqual(afterSingle?.winningSide);
    // the factory's decision, observed: with neither side able to arrive, round 2 is a double walkover too
    expect(afterBulk?.matchUpStatus).toEqual('DOUBLE_WALKOVER');
  });

  it('refuses a status that is not a bulk status', () => {
    const { round, row } = setup();
    const precheck = precheckBulkMatchUpStatus({ matchUpStatus: 'COMPLETED', rows: [row(round(1)[0])] });
    expect(precheck.methods).toBeUndefined();
    expect(precheck.refusals.map(({ reason }) => reason)).toEqual(['statusDisabled']);
  });
});

describe('describeBulkRow', () => {
  it('names the event, round and both sides', () => {
    const row = {
      matchUpId: 'm',
      drawId: 'd',
      eventId: 'e',
      eventName: 'Boys 16',
      roundName: 'R16',
      side1: { participant: { participantName: 'Ann' } },
      side2: { participant: { participantName: 'Bea' } },
    };
    expect(describeBulkRow(row)).toEqual('Boys 16 R16: Ann / Bea');
    expect(describeBulkRow({ ...row, side2: undefined })).toEqual('Boys 16 R16: Ann');
  });
});
