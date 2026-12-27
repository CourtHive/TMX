import { invalidateAllScheduleCaches } from '../schedule2DataCache';
import { mocksEngine, tournamentEngine } from 'competition-factory';
import { queueInputs, queueStateOf, readQueueDay } from './queueData';
import { afterEach, describe, expect, it, vi } from 'vitest';
import { buildQueueModel } from 'courthive-components';
import { queueStats } from './queueStats';

// No live trackers or crowd sessions in a node test (their modules reach for the browser's location at load).
vi.mock('services/messaging/liveTrackedScores', () => ({ getLiveTrackedScore: () => undefined }));
vi.mock('services/crowd/crowdActivityIndex', () => ({ getTrustedCrowdScore: () => undefined }));
// Every matchUp here has both sides, so the exit-before-arrival branch is never asked (its module loads the relay).
vi.mock('services/transitions/recordExitBeforeArrival', () => ({ exitBeforeArrivalAction: () => undefined }));

const DATE = '2026-12-26';
const SORTS = { waiting: 'time', onCourt: 'court', completed: 'finish' } as const;

/**
 * A 16 draw on four courts, its first round scheduled today at 10:00 and 11:00, four to a court: one decided, one
 * called, one under way, the rest waiting.
 */
function seedDay() {
  mocksEngine.generateTournamentRecord({
    setState: true,
    startDate: DATE,
    endDate: DATE,
    drawProfiles: [{ drawSize: 16, drawId: 'queue-draw', eventName: 'Queue Singles' }],
    venueProfiles: [{ courtsCount: 4, venueName: 'Queue Venue' }],
  });
  const courts: any[] = tournamentEngine.getVenuesAndCourts().courts ?? [];
  const firstRound: any[] = (tournamentEngine.allTournamentMatchUps({ inContext: true }).matchUps ?? []).filter(
    (m: any) => m.roundNumber === 1,
  );
  firstRound.forEach((matchUp, index) => {
    const court = courts[index % courts.length];
    const result = tournamentEngine.addMatchUpScheduleItems({
      matchUpId: matchUp.matchUpId,
      drawId: matchUp.drawId,
      schedule: {
        scheduledDate: DATE,
        scheduledTime: index < 4 ? '10:00' : '11:00',
        courtId: court.courtId,
        venueId: court.venueId,
        courtOrder: Math.floor(index / courts.length) + 1,
      },
    });
    if (result.error) throw new Error(JSON.stringify(result.error));
  });
  const [decided, called, underWay] = firstRound;
  const outcome = mocksEngine.generateOutcomeFromScoreString({ scoreString: '6-1 6-2', winningSide: 1 }).outcome;
  tournamentEngine.setMatchUpStatus({ matchUpId: decided.matchUpId, drawId: decided.drawId, outcome });
  tournamentEngine.setMatchUpCalledAt({
    matchUpId: called.matchUpId,
    drawId: called.drawId,
    calledAt: `${DATE}T14:00:00Z`,
  });
  tournamentEngine.setMatchUpStatus({
    matchUpId: underWay.matchUpId,
    drawId: underWay.drawId,
    outcome: { matchUpStatus: 'IN_PROGRESS' },
  });
  invalidateAllScheduleCaches();
  return { firstRound, decided, called, underWay, courts };
}

afterEach(() => invalidateAllScheduleCaches());

describe('the Queue over a generated day', () => {
  it('puts each of the day’s matchUps in one column, by the Today classifier', () => {
    const { firstRound, decided, called, underWay } = seedDay();
    const day = readQueueDay(DATE);
    const board = buildQueueModel(queueInputs({ date: DATE, day, sorts: SORTS }));
    const ids = (index: 0 | 1 | 2) => board.columns[index].groups.flatMap((g) => g.cards.map((c) => c.matchUpId));

    expect(board.columns.map((column) => column.count)).toEqual([firstRound.length - 3, 2, 1]);
    expect(ids(2)).toEqual([decided.matchUpId]);
    expect(new Set(ids(1))).toEqual(new Set([called.matchUpId, underWay.matchUpId]));
    // Courts in the grid's order, and each card on its court.
    expect(board.columns[1].groups.map((group) => group.key)).toEqual(
      day.courtIds.filter((courtId) => board.columns[1].groups.some((group) => group.key === courtId)),
    );
  });

  it('groups the Waiting by time and offers moves only inside a block', () => {
    seedDay();
    const board = buildQueueModel(queueInputs({ date: DATE, day: readQueueDay(DATE), sorts: SORTS }));
    const groups = board.columns[0].groups;
    expect(groups.map((group) => group.key)).toEqual(['10:00', '11:00']);
    const moves = (card: any) => card.actions.filter((a: any) => a.kind.startsWith('move'));
    // Three of the four 10:00 matchUps left the Waiting: a block of one has nowhere to move.
    expect(groups[0].cards).toHaveLength(1);
    expect(moves(groups[0].cards[0])).toEqual([]);
    // The 11:00 block: the first cannot move up, the last cannot move down.
    const block = groups[1].cards;
    expect(block.length).toBeGreaterThan(1);
    expect(moves(block[0]).find((a: any) => a.kind === 'moveUp')?.disabled).toBe(true);
    expect(moves(block.at(-1)).find((a: any) => a.kind === 'moveDown')?.disabled).toBe(true);
    expect(moves(block[1]).every((a: any) => !a.disabled)).toBe(block.length > 2);
  });

  it('gives a decided match its competitive band, and the stats count it', () => {
    const { decided } = seedDay();
    const board = buildQueueModel(queueInputs({ date: DATE, day: readQueueDay(DATE), sorts: SORTS }));
    const card = board.columns[2].groups[0].cards[0];
    expect(card.matchUpId).toBe(decided.matchUpId);
    const profile = tournamentEngine.getMatchUpCompetitiveProfile({
      matchUp: readQueueDay(DATE).originals.get(card.matchUpId),
    });
    expect(profile.competitiveness).toBeTruthy();
    expect(card.competitiveness).toEqual({ band: profile.competitiveness, pctSpread: profile.pctSpread });
    const stats = queueStats(board);
    expect([stats.completed, stats.onCourt, stats.live, stats.liveCovered]).toEqual([1, 2, 1, 0]);
    expect(stats.bands).toEqual([[profile.competitiveness, 1]]);
  });

  it('offers score entry on cards with participants', () => {
    seedDay();
    const board = buildQueueModel(queueInputs({ date: DATE, day: readQueueDay(DATE), sorts: SORTS }));
    const cards = board.columns.flatMap((column) => column.groups.flatMap((group) => group.cards));
    expect(cards.every((card) => card.actions.some((action) => action.kind === 'score'))).toBe(true);
  });
});

describe('queueStateOf', () => {
  it('reads a call on the venue’s clock', () => {
    // 02:00 UTC on the 27th is still the 26th in New York.
    const matchUp = { readyToScore: true, schedule: { scheduledDate: DATE, calledAt: '2026-12-27T02:00:00Z' } };
    expect(queueStateOf('UTC')(matchUp)).toBe('readyToScore');
    expect(queueStateOf('America/New_York')(matchUp)).toBe('called');
  });
});
