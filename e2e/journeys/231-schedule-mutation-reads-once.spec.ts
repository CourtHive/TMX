import { test, expect, type Page } from '@playwright/test';
import { initDevBridge, resetState, waitForAppReady } from '../helpers/dev-bridge';
import { todayLocal } from '../helpers/dates';
import { TournamentPage } from '../pages/TournamentPage';

/**
 * Journey 231 — a schedule mutation re-reads only the matchUps it changed.
 *
 * Profiled on a Battle of Boca-sized tournament (2026-12-13): every Call to court, drop or time change hydrated
 * every matchUp in the tournament twice. The mutation's own notification drops the schedule's matchUp cache and the
 * date selector refills it at once; `executeMethods`' callback then dropped that fresh cache again, so the refresh
 * hydrated everything a second time and re-ran the event-date check keyed to it. That was cut to once (#2224), and
 * then to none: a schedule-only mutation re-reads just the matchUps it names and keeps the rest of the cache
 * (schedule2DataCache `patchScheduledMatchUps`; the full hydration was 33 ms per Call to court on the Boca shape).
 *
 * Counted through the factory's dev log, as journey 150 counts its grading calls.
 */

const PINNED_TIME = '12:00:00';
const GRID_CELL = ':not(.spl-active-strip-cell) > .spl-grid-cell';
const HYDRATION = 'fullHydration';
const NARROW_READ = 'narrowHydration';
const EVENT_DATE_CHECK = 'getEventDateIssues';

/** One venue, four courts, the first round of a 16 draw placed today; local only (no provider). */
async function seedPlacedToday(page: Page, date: string): Promise<{ tournamentId: string; matchUpId: string }> {
  return page.evaluate(
    async ({ date }) => {
      await dev.tmx2db.initDB();
      const { tournamentRecord } = dev.factory.mocksEngine.generateTournamentRecord({
        nonRandom: 1,
        setState: true,
        tournamentName: 'E2E Reads Once',
        tournamentAttributes: { tournamentId: 'e2e-reads-once', startDate: date, endDate: date },
        drawProfiles: [{ drawSize: 16 }],
        venueProfiles: [{ courtsCount: 4, venueName: 'Reads Once Venue' }],
      });
      const courts = dev.factory.tournamentEngine.getVenuesAndCourts().venues[0].courts;
      const round1 = dev.factory.competitionEngine
        .allTournamentMatchUps({})
        .matchUps.filter((m: any) => m.roundNumber === 1 && m.matchUpStatus !== 'BYE');
      round1.forEach((m: any, i: number) =>
        dev.factory.tournamentEngine.addMatchUpScheduleItems({
          matchUpId: m.matchUpId,
          drawId: m.drawId,
          schedule: {
            scheduledDate: date,
            venueId: courts[i % courts.length].venueId,
            courtId: courts[i % courts.length].courtId,
            courtOrder: Math.floor(i / courts.length) + 1,
          },
        }),
      );
      await dev.tmx2db.addTournament(dev.factory.tournamentEngine.getTournament().tournamentRecord);
      return { tournamentId: tournamentRecord.tournamentId as string, matchUpId: round1[0].matchUpId as string };
    },
    { date },
  );
}

async function startCounting(page: Page): Promise<void> {
  await page.evaluate(() => {
    const g = globalThis as any;
    g.__engineCalls = {};
    dev.factory.globalState.setGlobalLog(({ log }: any) => {
      if (!log?.method) return;
      // A full hydration is an unfiltered read in context: a pass over every matchUp in the tournament. A read in
      // context narrowed to some matchUps is the cache's patch; a read without context (this test's poll) is neither.
      const params = log.params ?? {};
      const hydrated = log.method === 'allTournamentMatchUps' && params.inContext;
      const narrowed = hydrated && !!params.matchUpFilters;
      let key = log.method;
      if (log.method === 'allTournamentMatchUps')
        key = hydrated ? (narrowed ? 'narrowHydration' : 'fullHydration') : 'otherReads';
      g.__engineCalls[key] = (g.__engineCalls[key] ?? 0) + 1;
    });
    dev.factory.globalState.setDevContext({ perf: 0, params: ['allTournamentMatchUps'] });
  });
}

const readCounts = (page: Page): Promise<Record<string, number>> =>
  page.evaluate(() => ({ ...(globalThis as any).__engineCalls }));

test.describe('Journey 231 — one schedule mutation reads the tournament once', () => {
  let date: string;

  test.beforeEach(async ({ page }) => {
    date = todayLocal();
    await page.clock.setFixedTime(new Date(`${date}T${PINNED_TIME}`));
    await page.goto('/');
    await waitForAppReady(page);
    await initDevBridge(page);
    await resetState(page);
    await page.evaluate(() => localStorage.clear());
  });

  test.afterEach(async ({ page }) => {
    await page.evaluate(() => {
      dev.factory.globalState.setDevContext(false);
      dev.factory.globalState.setGlobalLog();
    });
  });

  test('a Call to court re-reads only the called matchUp, and checks event dates once', async ({ page }) => {
    const seed = await seedPlacedToday(page, date);
    const tournament = new TournamentPage(page);
    await tournament.goto(seed.tournamentId);
    await tournament.navigateToScheduling();
    const cell = page.locator(`${GRID_CELL}[data-matchup-id="${seed.matchUpId}"]`);
    await expect(cell).toBeVisible({ timeout: 15_000 });
    // let the mount settle before counting
    await page.waitForTimeout(1_000);

    await startCounting(page);
    await cell.click();
    await page.locator('.tippy-box').getByText('Call to court', { exact: true }).click();
    await expect
      .poll(() =>
        page.evaluate(
          (id) =>
            !!dev.factory.tournamentEngine.allTournamentMatchUps({ matchUpFilters: { matchUpIds: [id] } }).matchUps[0]
              ?.schedule?.calledAt,
          seed.matchUpId,
        ),
      )
      .toBe(true);
    await page.waitForTimeout(1_000);

    const counts = await readCounts(page);
    expect(counts[HYDRATION]).toBeUndefined();
    expect(counts[NARROW_READ]).toBeGreaterThanOrEqual(1);
    expect(counts[EVENT_DATE_CHECK]).toBe(1);
  });
});
