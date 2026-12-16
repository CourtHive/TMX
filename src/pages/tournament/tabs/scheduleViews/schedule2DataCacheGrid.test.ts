import { notifyMutationApplied } from 'services/mutation/mutationObservers';
import { mocksEngine, tournamentEngine } from 'competition-factory';
import { competitionEngine } from 'services/factory/engine';
import { afterEach, beforeEach, describe, expect, it } from 'vitest';
import { getCachedAllMatchUps, getCachedScheduleMatchUps, invalidateAllScheduleCaches } from './schedule2DataCache';

/**
 * The court grid is laid out from the cached matchUps (`matchUps` on `competitionScheduleMatchUps`). These run the
 * real factory: the grid read through the cache must equal a grid the factory hydrates itself, and its matchUps must
 * be the cached objects (the factory took the cached list rather than falling back), before and after each kind of
 * patch the cache applies (a schedule change, a result, a position swap, a BYE removal).
 */

const DATE = '2026-12-15';
const MIN_ROWS = 10;

const GRID_PARAMS = {
  matchUpFilters: { scheduledDate: DATE },
  courtCompletedMatchUps: true,
  courtByeMatchUps: true,
  withCourtGridRows: true,
  minCourtGridRows: MIN_ROWS,
};

function all(): any[] {
  return competitionEngine.allTournamentMatchUps({ inContext: true }).matchUps ?? [];
}

function apply(methods: { method: string; params: Record<string, any> }[]) {
  const result: any = competitionEngine.executionQueue(methods);
  expect(result.error).toBeUndefined();
  notifyMutationApplied({ methods });
}

/** Elimination, feed-in, round robin, Curtis, a draw with BYEs and a team draw; rounds 1 and 2 placed on courts. */
function seed() {
  const {
    tournamentRecord,
    venueIds: [venueId],
  } = mocksEngine.generateTournamentRecord({
    drawProfiles: [
      { drawSize: 16 },
      { drawSize: 16, drawType: 'FEED_IN_CHAMPIONSHIP' },
      { drawSize: 8, drawType: 'ROUND_ROBIN' },
      { drawSize: 8, drawType: 'CURTIS_CONSOLATION' },
      { drawSize: 16, participantsCount: 13 },
      { drawSize: 4, eventType: 'TEAM' },
    ],
    venueProfiles: [{ courtsCount: 8 }],
    startDate: DATE,
  });
  tournamentEngine.setState(tournamentRecord);
  const { courts }: any = tournamentEngine.getVenuesAndCourts();
  const placed = all()
    .filter((m) => (m.roundNumber ?? 0) <= 2)
    .sort((a, b) => a.roundNumber - b.roundNumber);
  const matchUpDetails = placed.map((m, index) => ({
    matchUpId: m.matchUpId,
    schedule: {
      scheduledDate: DATE,
      courtId: courts[index % courts.length].courtId,
      venueId,
      courtOrder: Math.floor(index / courts.length) + 1,
    },
  }));
  const result: any = competitionEngine.executionQueue([
    { method: 'bulkScheduleMatchUps', params: { matchUpDetails } },
  ]);
  expect(result.error).toBeUndefined();
  return { placed };
}

/**
 * The grid through the cache equals a hydrated grid, and holds the cached matchUps themselves. A grid laid out from
 * held matchUps has no `mappedParticipants` or `groupInfo` (they come from hydrating participants, which is what the
 * held list saves); nothing in TMX reads either from this result.
 */
function expectGridFromCache(label: string) {
  const viaCache = getCachedScheduleMatchUps(DATE, { minCourtGridRows: MIN_ROWS });
  const { mappedParticipants, groupInfo, ...hydrated }: any =
    competitionEngine.competitionScheduleMatchUps(GRID_PARAMS);
  expect(viaCache.error, label).toBeUndefined();
  expect(viaCache.dateMatchUps?.length, label).toBeGreaterThan(0);
  expect(mappedParticipants && groupInfo, label).toBeDefined();
  expect([viaCache.mappedParticipants, viaCache.groupInfo], label).toEqual([undefined, undefined]);
  expect(viaCache, label).toEqual(hydrated);
  const held = new Set(getCachedAllMatchUps().matchUps);
  const gridMatchUps = [...(viaCache.dateMatchUps ?? []), ...(viaCache.completedMatchUps ?? [])];
  expect(
    gridMatchUps.filter((m: any) => !held.has(m)).map((m: any) => m.matchUpId),
    label,
  ).toEqual([]);
}

describe('schedule2DataCache: the court grid is laid out from the cached matchUps', () => {
  let world: ReturnType<typeof seed>;

  beforeEach(() => {
    invalidateAllScheduleCaches();
    world = seed();
  });

  afterEach(() => {
    invalidateAllScheduleCaches();
  });

  const drawIds = () => [...new Set(world.placed.map((m) => m.drawId))];
  const readyIn = (drawId: string): any =>
    all().find(
      (m) =>
        m.drawId === drawId &&
        m.schedule?.courtId &&
        m.matchUpStatus === 'TO_BE_PLAYED' &&
        (m.sides ?? []).length === 2 &&
        m.sides.every((side: any) => side.participantId),
    );

  it('equals a hydrated grid on a fresh read', () => {
    expectGridFromCache('fresh');
  });

  it('equals a hydrated grid after a schedule change patches the cache', () => {
    getCachedScheduleMatchUps(DATE, { minCourtGridRows: MIN_ROWS });
    const target = world.placed[0];
    apply([
      {
        method: 'addMatchUpScheduleItems',
        params: { matchUpId: target.matchUpId, drawId: target.drawId, schedule: { courtOrder: 9 } },
      },
    ]);
    expectGridFromCache('schedule change');
  });

  it('equals a hydrated grid after a result in every draw re-reads that draw', () => {
    getCachedScheduleMatchUps(DATE, { minCourtGridRows: MIN_ROWS });
    let results = 0;
    for (const drawId of drawIds()) {
      const target = readyIn(drawId);
      if (!target) continue;
      results += 1;
      const { outcome } = mocksEngine.generateOutcomeFromScoreString({ scoreString: '6-2 6-3', winningSide: 1 });
      apply([{ method: 'setMatchUpStatus', params: { matchUpId: target.matchUpId, drawId, outcome } }]);
      expectGridFromCache(`result in ${drawId}`);
    }
    expect(results).toBe(drawIds().length);
  });

  it('equals a hydrated grid after a position swap and a BYE removal', () => {
    getCachedScheduleMatchUps(DATE, { minCourtGridRows: MIN_ROWS });
    const [elimination, , , , byes] = drawIds();
    const structureOf = (drawId: string) => (tournamentEngine.getEvent({ drawId }) as any).drawDefinition.structures[0];
    apply([
      {
        method: 'swapDrawPositionAssignments',
        params: { drawId: elimination, structureId: structureOf(elimination).structureId, drawPositions: [3, 4] },
      },
    ]);
    expectGridFromCache('swap');
    const structure = structureOf(byes);
    const byePosition = structure.positionAssignments.find((assignment: any) => assignment.bye)?.drawPosition;
    expect(byePosition).toBeDefined();
    apply([
      {
        method: 'removeDrawPositionAssignment',
        params: { drawId: byes, structureId: structure.structureId, drawPosition: byePosition },
      },
    ]);
    expectGridFromCache('BYE removal');
  });
});
