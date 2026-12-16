import { notifyMutationApplied } from 'services/mutation/mutationObservers';
import { mocksEngine, tournamentEngine } from 'competition-factory';
import { competitionEngine } from 'services/factory/engine';
import { afterEach, beforeEach, describe, expect, it, vi } from 'vitest';
import { isDeepStrictEqual } from 'node:util';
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

/** The entries where the patched cache and a fresh full read disagree, by matchUp and field: empty when they agree. */
function cacheDrift(label: string): string[] {
  const cached = new Map<string, any>((getCachedAllMatchUps().matchUps ?? []).map((m: any) => [m.matchUpId, m]));
  const full: any[] = fullRead() ?? [];
  const drift = full
    .filter((m) => !isDeepStrictEqual(m, cached.get(m.matchUpId)))
    .map((m) => {
      const fields = Object.keys(m).filter((key) => !isDeepStrictEqual(m[key], cached.get(m.matchUpId)?.[key]));
      return `${label}: ${m.matchUpId} (${m.drawId}) ${fields.join(',')}`;
    });
  if (cached.size !== full.length) drift.push(`${label}: ${cached.size} cached, ${full.length} read`);
  // the order too: consumers sort stably, so a tie keeps the order the cache holds
  const cachedOrder = (getCachedAllMatchUps().matchUps ?? []).map((m: any) => m.matchUpId).join();
  if (!drift.length && cachedOrder !== full.map((m) => m.matchUpId).join()) drift.push(`${label}: order differs`);
  return drift;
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

  it('a result re-reads its draw, in place and in the order a full read gives', () => {
    getCachedAllMatchUps();
    const target = pick((m) => m.roundNumber === 1 && !m.collectionId && m.sides?.every((s: any) => s.participantId));
    const spy = vi.spyOn(competitionEngine, 'allTournamentMatchUps');
    const { outcome } = mocksEngine.generateOutcomeFromScoreString({ scoreString: '6-1 6-1', winningSide: 1 });
    apply([{ method: 'setMatchUpStatus', params: { matchUpId: target.matchUpId, drawId: target.drawId, outcome } }]);
    getCachedAllMatchUps();
    expect(spy.mock.calls.map(([params]: any) => params.matchUpFilters)).toEqual([{ drawIds: [target.drawId] }]);
    spy.mockRestore();
    expect(getCachedAllMatchUps().matchUps).toEqual(fullRead());
  });

  it('a named matchUp the cache does not hold falls back to a full read', () => {
    getCachedAllMatchUps();
    const spy = vi.spyOn(competitionEngine, 'allTournamentMatchUps');
    notifyMutationApplied({ methods: [{ method: 'setMatchUpCalledAt', params: { matchUpId: 'not-a-matchUp' } }] });
    const cached = getCachedAllMatchUps().matchUps;
    expect(spy.mock.calls.map(([params]: any) => params.matchUpFilters)).toEqual([
      { matchUpIds: ['not-a-matchUp'] },
      undefined,
    ]);
    expect(cached).toEqual(fullRead());
  });
});

describe('schedule2DataCache: results and position changes patch what the engine noticed', () => {
  const DATE_R = '2026-12-15';
  beforeEach(() => {
    invalidateAllScheduleCaches();
    mocksEngine.generateTournamentRecord({
      drawProfiles: [
        { drawSize: 16 },
        { drawSize: 16, drawType: 'FEED_IN_CHAMPIONSHIP' },
        { drawSize: 8, drawType: 'ROUND_ROBIN' },
        { drawSize: 8, drawType: 'CURTIS_CONSOLATION' },
        { drawSize: 4, eventType: 'TEAM' },
        { drawSize: 16, participantsCount: 13 },
      ],
      startDate: DATE_R,
      setState: true,
    });
  });
  afterEach(() => {
    vi.restoreAllMocks();
    invalidateAllScheduleCaches();
  });

  const all = (): any[] => competitionEngine.allTournamentMatchUps({ inContext: true }).matchUps ?? [];
  const drawIds = () => [...new Set(all().map((m) => m.drawId))];
  const readyIn = (drawId: string): any =>
    all().find(
      (m) =>
        m.drawId === drawId &&
        m.matchUpStatus === 'TO_BE_PLAYED' &&
        (m.sides ?? []).length === 2 &&
        m.sides.every((side: any) => side.participantId),
    );
  const outcome = (scoreString: string, winningSide: number, matchUpStatus?: string) =>
    mocksEngine.generateOutcomeFromScoreString({ scoreString, winningSide, matchUpStatus: matchUpStatus as any })
      .outcome;
  const setStatus = (m: any, value: any) => ({
    method: 'setMatchUpStatus',
    params: { matchUpId: m.matchUpId, drawId: m.drawId, outcome: value },
  });

  it('a result, its removal, a retirement and a double walkover in every draw type: cache equals a full read', () => {
    getCachedAllMatchUps();
    for (const drawId of drawIds()) {
      let target = readyIn(drawId);
      if (!target) continue;
      apply([setStatus(target, outcome('6-2 6-3', 1))]);
      expect(cacheDrift('step 1')).toEqual([]);
      apply([setStatus(target, { matchUpStatus: 'TO_BE_PLAYED', score: undefined, winningSide: undefined })]);
      expect(cacheDrift('step 2')).toEqual([]);
      target = readyIn(drawId);
      if (target) apply([setStatus(target, outcome('6-2 2-1', 1, 'RETIRED'))]);
      expect(cacheDrift('step 3')).toEqual([]);
      target = readyIn(drawId);
      if (target) apply([setStatus(target, { matchUpStatus: 'DOUBLE_WALKOVER' })]);
      expect(cacheDrift('step 4')).toEqual([]);
    }
  });

  it('a feed-in result re-reads its draw, consolation included (MODIFY_POSITION_ASSIGNMENTS names it)', () => {
    getCachedAllMatchUps();
    const feedIn = drawIds()[1];
    const target = readyIn(feedIn);
    const spy = vi.spyOn(competitionEngine, 'allTournamentMatchUps');
    apply([setStatus(target, outcome('6-1 6-1', 2))]);
    getCachedAllMatchUps();
    expect(spy.mock.calls.length).toBeGreaterThan(0);
    expect(spy.mock.calls.every(([params]: any) => !!params?.matchUpFilters)).toBe(true);
    spy.mockRestore();
    expect(cacheDrift('feed-in result')).toEqual([]);
  });

  it('a draw position swap and a BYE removal re-read their draw', () => {
    getCachedAllMatchUps();
    const [elimination, , , , , byes] = drawIds();
    const structureOf = (drawId: string) => (tournamentEngine.getEvent({ drawId }) as any).drawDefinition.structures[0];
    apply([
      {
        method: 'swapDrawPositionAssignments',
        params: { drawId: elimination, structureId: structureOf(elimination).structureId, drawPositions: [3, 4] },
      },
    ]);
    expect(cacheDrift('step 5')).toEqual([]);
    const structure = structureOf(byes);
    const byePosition = structure.positionAssignments.find((assignment: any) => assignment.bye)?.drawPosition;
    expect(byePosition).toBeDefined();
    apply([
      {
        method: 'removeDrawPositionAssignment',
        params: { drawId: byes, structureId: structure.structureId, drawPosition: byePosition },
      },
    ]);
    expect(cacheDrift('step 6')).toEqual([]);
  });

  it('a result with no notice (notifications disabled) re-reads everything', () => {
    getCachedAllMatchUps();
    const target = readyIn(drawIds()[0]);
    const result: any = competitionEngine.executionQueue([setStatus(target, outcome('6-0 6-0', 1))], true);
    expect(result.error).toBeUndefined();
    // the notices of that call go uncollected, as if they had never been raised
    invalidateAllScheduleCaches();
    getCachedAllMatchUps();
    const spy = vi.spyOn(competitionEngine, 'allTournamentMatchUps');
    notifyMutationApplied({ methods: [setStatus(target, outcome('6-0 6-0', 1))] });
    getCachedAllMatchUps();
    expect(spy.mock.calls.map(([params]: any) => params.matchUpFilters)).toEqual([undefined]);
  });
});

describe('schedule2DataCache: the participants a read hydrated are handed to the next', () => {
  let world: ReturnType<typeof seed>;

  beforeEach(() => {
    invalidateAllScheduleCaches();
    world = seed();
  });

  afterEach(() => {
    vi.restoreAllMocks();
    invalidateAllScheduleCaches();
  });

  const player = () => world.matchUps.find((m: any) => m.sides?.[0]?.participantId).sides[0].participantId as string;
  const rename = (participantId: string) => ({
    method: 'modifyParticipantName',
    params: { participantId, participantName: 'Renamed Player' },
  });

  it('re-reads after a call and after a result are handed the participants the first read returned', () => {
    const spy = vi.spyOn(competitionEngine, 'allTournamentMatchUps');
    getCachedAllMatchUps();
    const returned = (spy.mock.results[0].value as any).participants;
    expect(returned?.length).toBeGreaterThan(0);
    expect(getCachedAllMatchUps().participants).toBeUndefined();

    const target = world.matchUps.find((m: any) => m.roundNumber === 1 && !m.collectionId);
    apply([
      {
        method: 'setMatchUpCalledAt',
        params: { matchUpId: target.matchUpId, drawId: target.drawId, calledAt: `${DATE}T09:30:00Z` },
      },
    ]);
    getCachedAllMatchUps();
    const ready = world.matchUps.find(
      (m: any) =>
        m.matchUpStatus === 'TO_BE_PLAYED' && m.sides?.length === 2 && m.sides.every((x: any) => x.participantId),
    );
    const { outcome } = mocksEngine.generateOutcomeFromScoreString({ scoreString: '6-1 6-1', winningSide: 1 });
    apply([{ method: 'setMatchUpStatus', params: { matchUpId: ready.matchUpId, drawId: ready.drawId, outcome } }]);
    getCachedAllMatchUps();

    const reReads = spy.mock.calls.slice(1).map(([params]: any) => params);
    expect(reReads.map((params: any) => params.matchUpFilters)).toEqual([
      { matchUpIds: [target.matchUpId] },
      { drawIds: [ready.drawId] },
    ]);
    expect(reReads.every((params: any) => params.participants === returned)).toBe(true);
    spy.mockRestore();
    expect(cacheDrift('held participants')).toEqual([]);
  });

  it('a rename drops them: the next read hydrates its own, and the cache shows the new name', () => {
    getCachedAllMatchUps();
    apply([rename(player())]);
    const spy = vi.spyOn(competitionEngine, 'allTournamentMatchUps');
    getCachedAllMatchUps();
    expect(spy.mock.calls.map(([params]: any) => params.participants)).toEqual([undefined]);
    spy.mockRestore();
    expect(cacheDrift('after a rename')).toEqual([]);
  });

  it('a participant notice drops the matchUps whole, even beside a method that changes matchUps alone', () => {
    getCachedAllMatchUps();
    const participantId = player();
    const target = world.matchUps.find((m: any) => m.roundNumber === 1 && !m.collectionId);
    // the rename runs, and the notification names only a call: the participant notice is what tells the cache
    const result: any = competitionEngine.executionQueue([rename(participantId)]);
    expect(result.error).toBeUndefined();
    notifyMutationApplied({
      methods: [{ method: 'setMatchUpCalledAt', params: { matchUpId: target.matchUpId, drawId: target.drawId } }],
    });
    const spy = vi.spyOn(competitionEngine, 'allTournamentMatchUps');
    getCachedAllMatchUps();
    expect(spy.mock.calls.map(([params]: any) => [params.matchUpFilters, params.participants])).toEqual([
      [undefined, undefined],
    ]);
    spy.mockRestore();
    expect(cacheDrift('participant notice')).toEqual([]);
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
