import { notifyMutationApplied } from 'services/mutation/mutationObservers';
import { mocksEngine, tournamentEngine } from 'competition-factory';
import { competitionEngine } from 'services/factory/engine';
import { afterEach, beforeEach, describe, expect, it, vi } from 'vitest';
import {
  getCachedAllMatchUps,
  getCachedMatchUpById,
  invalidateAllScheduleCaches,
  scheduleOnlyMatchUpIds,
} from './schedule2DataCache';

/**
 * A schedule-only mutation re-reads only the matchUps it names (`patchScheduledMatchUps`). These run the real factory:
 * after each mutation the patched cache must equal a full read taken fresh, and the patch must be a narrow read. If a
 * factory release ever makes one of these methods write to a matchUp it does not name, the equality fails here.
 */

const DATE = '2026-12-15';

function seed() {
  const { tournamentRecord } = mocksEngine.generateTournamentRecord({
    drawProfiles: [
      { drawSize: 32 },
      { drawSize: 16, drawType: 'FEED_IN_CHAMPIONSHIP' },
      { drawSize: 8, drawType: 'ROUND_ROBIN' },
      { drawSize: 4, eventType: 'TEAM' },
    ],
    venueProfiles: [{ courtsCount: 6 }],
    startDate: DATE,
    completeAllMatchUps: false,
  });
  tournamentEngine.setState(tournamentRecord);
  const { venues, courts }: any = tournamentEngine.getVenuesAndCourts();
  const matchUps: any[] = tournamentEngine.allTournamentMatchUps({ inContext: true }).matchUps ?? [];
  return { matchUps, venueId: venues[0].venueId as string, courts: courts as any[] };
}

/** Run the methods as TMX does (one queue), then notify as mutationRequest does after it applied them. */
function apply(methods: { method: string; params: Record<string, any> }[]) {
  const result: any = competitionEngine.executionQueue(methods);
  expect(result.error).toBeUndefined();
  notifyMutationApplied({ methods });
}

function fullRead() {
  return competitionEngine.allTournamentMatchUps({ inContext: true }).matchUps;
}

describe('schedule2DataCache: schedule-only mutations patch the matchUps they name', () => {
  let world: ReturnType<typeof seed>;

  beforeEach(() => {
    invalidateAllScheduleCaches();
    world = seed();
  });

  afterEach(() => {
    vi.restoreAllMocks();
    invalidateAllScheduleCaches();
  });

  const placeOn = (courtIndex: number, courtOrder: number, scheduledTime = '10:00') => ({
    scheduledDate: DATE,
    scheduledTime,
    courtId: world.courts[courtIndex].courtId,
    venueId: world.venueId,
    courtOrder,
  });
  const pick = (predicate: (m: any) => boolean): any => {
    const found = world.matchUps.find(predicate);
    expect(found).toBeDefined();
    return found;
  };

  it('scheduling a second-round matchUp, whose feeders point at it, leaves a cache equal to a full read', () => {
    getCachedAllMatchUps();
    const target = pick((m) => m.roundNumber === 2 && m.drawType !== 'ROUND_ROBIN' && !m.collectionId);
    apply([
      {
        method: 'addMatchUpScheduleItems',
        params: { matchUpId: target.matchUpId, drawId: target.drawId, schedule: placeOn(0, 1) },
      },
    ]);
    expect(getCachedAllMatchUps().matchUps).toEqual(fullRead());
  });

  it('calling, locking and moving matchUps in elimination, feed-in, round robin and team draws', () => {
    getCachedAllMatchUps();
    const byDraw = [...new Set(world.matchUps.map((m: any) => m.drawId))];
    for (const [index, drawId] of byDraw.entries()) {
      const target = pick((m) => m.drawId === drawId && m.matchUpStatus !== 'BYE');
      apply([
        {
          method: 'addMatchUpScheduleItems',
          params: { matchUpId: target.matchUpId, drawId, schedule: placeOn(index, 2, '11:00') },
        },
      ]);
      apply([
        {
          method: 'setMatchUpCalledAt',
          params: { matchUpId: target.matchUpId, drawId, calledAt: `${DATE}T11:01:00Z` },
        },
      ]);
      apply([{ method: 'setMatchUpScheduleLock', params: { matchUpId: target.matchUpId, drawId, lock: {} } }]);
      expect(getCachedAllMatchUps().matchUps).toEqual(fullRead());
    }
  });

  it('a team draw: scheduling a tie matchUp (a line within the dual)', () => {
    getCachedAllMatchUps();
    const line = pick((m) => !!m.collectionId);
    apply([
      {
        method: 'addMatchUpScheduleItems',
        params: { matchUpId: line.matchUpId, drawId: line.drawId, schedule: placeOn(3, 3, '12:00') },
      },
    ]);
    expect(getCachedAllMatchUps().matchUps).toEqual(fullRead());
  });

  it('bulk scheduling by matchUpIds and by matchUpDetails, then moving one to another day', () => {
    getCachedAllMatchUps();
    const firstRound = world.matchUps.filter((m: any) => m.roundNumber === 1 && !m.collectionId).slice(0, 4);
    apply([
      {
        method: 'bulkScheduleMatchUps',
        params: { matchUpIds: firstRound.slice(0, 2).map((m: any) => m.matchUpId), schedule: { scheduledDate: DATE } },
      },
    ]);
    expect(getCachedAllMatchUps().matchUps).toEqual(fullRead());
    apply([
      {
        method: 'bulkScheduleMatchUps',
        params: {
          matchUpDetails: firstRound.slice(2).map((m: any, i: number) => ({
            matchUpId: m.matchUpId,
            schedule: placeOn(4, i + 1, '09:00'),
          })),
        },
      },
    ]);
    expect(getCachedAllMatchUps().matchUps).toEqual(fullRead());
    apply([
      {
        method: 'addMatchUpScheduleItems',
        params: {
          matchUpId: firstRound[0].matchUpId,
          drawId: firstRound[0].drawId,
          schedule: { scheduledDate: '2026-12-16' },
        },
      },
    ]);
    expect(getCachedAllMatchUps().matchUps).toEqual(fullRead());
  });

  it('re-reads only the named matchUps, and the by-id map follows the patch', () => {
    getCachedAllMatchUps();
    const target = pick((m) => m.roundNumber === 1 && !m.collectionId);
    const spy = vi.spyOn(competitionEngine, 'allTournamentMatchUps');
    apply([
      {
        method: 'setMatchUpCalledAt',
        params: { matchUpId: target.matchUpId, drawId: target.drawId, calledAt: `${DATE}T09:30:00Z` },
      },
    ]);
    const patched = getCachedMatchUpById().get(target.matchUpId);
    expect(patched.schedule.calledAt).toBe(`${DATE}T09:30:00Z`);
    expect(spy).toHaveBeenCalledTimes(1);
    expect(spy.mock.calls[0][0]).toMatchObject({ matchUpFilters: { matchUpIds: [target.matchUpId] } });
  });

  it('a result is not schedule-only: the cache is read whole again', () => {
    getCachedAllMatchUps();
    const target = pick((m) => m.roundNumber === 1 && !m.collectionId && m.sides?.every((s: any) => s.participantId));
    const spy = vi.spyOn(competitionEngine, 'allTournamentMatchUps');
    const { outcome } = mocksEngine.generateOutcomeFromScoreString({ scoreString: '6-1 6-1', winningSide: 1 });
    apply([{ method: 'setMatchUpStatus', params: { matchUpId: target.matchUpId, drawId: target.drawId, outcome } }]);
    expect(getCachedAllMatchUps().matchUps).toEqual(fullRead());
    expect(spy.mock.calls[0][0]).not.toHaveProperty('matchUpFilters');
  });

  it('a named matchUp the cache does not hold falls back to a full read', () => {
    getCachedAllMatchUps();
    const spy = vi.spyOn(competitionEngine, 'allTournamentMatchUps');
    notifyMutationApplied({ methods: [{ method: 'setMatchUpCalledAt', params: { matchUpId: 'not-a-matchUp' } }] });
    const cached = getCachedAllMatchUps().matchUps;
    expect(spy.mock.calls.map(([params]) => params)).toEqual([
      { inContext: true, matchUpFilters: { matchUpIds: ['not-a-matchUp'] } },
      { inContext: true },
    ]);
    expect(cached).toEqual(fullRead());
  });
});

describe('scheduleOnlyMatchUpIds', () => {
  it('names the matchUps of a batch of schedule-only methods', () => {
    expect(
      scheduleOnlyMatchUpIds([
        { method: 'setMatchUpCalledAt', params: { matchUpId: 'a' } },
        { method: 'bulkScheduleMatchUps', params: { matchUpIds: ['b'], matchUpDetails: [{ matchUpId: 'c' }] } },
        { method: 'bulkScheduleMatchUps', params: { matchUpContextIds: [{ matchUpId: 'd', drawId: 'x' }] } },
      ]),
    ).toEqual(['a', 'b', 'c', 'd']);
  });

  it('is undefined for any other method, a method naming no matchUp, or no methods', () => {
    expect(scheduleOnlyMatchUpIds([{ method: 'setMatchUpStatus', params: { matchUpId: 'a' } }])).toBeUndefined();
    expect(scheduleOnlyMatchUpIds([{ method: 'proColumnResolve', params: { scheduledDate: DATE } }])).toBeUndefined();
    expect(scheduleOnlyMatchUpIds([{ method: 'setMatchUpCalledAt', params: {} }])).toBeUndefined();
    expect(scheduleOnlyMatchUpIds([])).toBeUndefined();
    expect(scheduleOnlyMatchUpIds(undefined)).toBeUndefined();
  });
});
