import { test, expect, type Page } from '@playwright/test';
import { initDevBridge, resetState, waitForAppReady } from '../helpers/dev-bridge';
import { createMutationCollector } from '../helpers/mutation-collector';
import { daysFromTodayLocal, todayLocal } from '../helpers/dates';
import { TournamentPage } from '../pages/TournamentPage';

/**
 * Journey 242 — clearing the day's unplaced matchUps (CA, 2026-12-20).
 *
 * At the end of a day, matchUps still dated today but never placed on a court sit on the Scheduled tab. The Clear
 * menu offers "Clear this day's unplaced" (exactly those) and "Clear this day's unplayed" (those and the ones waiting
 * on a court); the Scheduled tab's own eraser clears the cards it lists, after its search and filters. None of them
 * touches a match under way.
 *
 * Seed, all dated today: PLACED on a court, TIMED and DATED with no court (one with a time, one without), and
 * UNDER_WAY with no court.
 */

const DATE = todayLocal();
const YESTERDAY = daysFromTodayLocal(-1);
const TOMORROW = daysFromTodayLocal(1);
const GRID = '[data-cell-layout]';
const MENU_BTN = 'button[data-clear-schedule="menu"]';
const TAB_BTN = '[data-sidebar-panel="scheduled"] button[data-scheduled-clear]';
const MODAL = '.chc-modal-dialog';

interface Seed {
  tournamentId: string;
  placed: string;
  timed: string;
  dated: string;
  underWay: string;
  timedName: string;
}

async function seed(page: Page, date = DATE, start = date, end = date): Promise<Seed> {
  return page.evaluate(
    async ([date, start, end]) => {
      await dev.tmx2db.initDB();
      const engine = dev.factory.tournamentEngine;
      const { tournamentRecord } = dev.factory.mocksEngine.generateTournamentRecord({
        nonRandom: 1,
        setState: true,
        tournamentName: 'E2E Clear Unplaced',
        tournamentAttributes: { tournamentId: 'e2e-clear-unplaced', startDate: start, endDate: end },
        drawProfiles: [{ drawSize: 8 }],
        venueProfiles: [{ courtsCount: 3, venueName: 'Unplaced Venue' }],
      });
      const twoSides = (m: any) => (m.sides || []).filter((s: any) => s.participantId).length === 2;
      const [placed, timed, dated, underWay] = (dev.factory.competitionEngine.allTournamentMatchUps({}).matchUps || [])
        .filter((m: any) => m.roundNumber === 1 && m.matchUpStatus !== 'BYE' && twoSides(m))
        .slice(0, 4);
      const venue = engine.getVenuesAndCourts().venues[0];
      const court = venue.courts[0];

      const schedule = (m: any, items: any) => {
        const result = engine.addMatchUpScheduleItems({ matchUpId: m.matchUpId, drawId: m.drawId, schedule: items });
        if (result.error) throw new Error(`schedule ${m.matchUpId}: ${JSON.stringify(result.error)}`);
      };
      schedule(placed, { scheduledDate: date, venueId: venue.venueId, courtId: court.courtId, courtOrder: 1 });
      schedule(timed, { scheduledDate: date, scheduledTime: '10:00' });
      schedule(dated, { scheduledDate: date });
      schedule(underWay, { scheduledDate: date, scheduledTime: '09:00' });
      const started = engine.setMatchUpStatus({
        matchUpId: underWay.matchUpId,
        drawId: underWay.drawId,
        outcome: { matchUpStatus: 'IN_PROGRESS' },
      });
      if (started.error) throw new Error(`in progress: ${JSON.stringify(started.error)}`);
      const status = engine.findMatchUp({ matchUpId: underWay.matchUpId }).matchUp?.matchUpStatus;
      if (status !== 'IN_PROGRESS') throw new Error(`under-way seed is ${status}`);

      await dev.tmx2db.addTournament(engine.getTournament().tournamentRecord);
      return {
        tournamentId: tournamentRecord.tournamentId as string,
        placed: placed.matchUpId as string,
        timed: timed.matchUpId as string,
        dated: dated.matchUpId as string,
        underWay: underWay.matchUpId as string,
        timedName: timed.sides[0].participant.participantName as string,
      };
    },
    [date, start, end] as const,
  );
}

async function openGrid(page: Page, s?: Seed): Promise<Seed> {
  s ??= await seed(page);
  const tournament = new TournamentPage(page);
  await tournament.goto(s.tournamentId);
  await tournament.navigateToScheduling();
  await expect(page.locator(GRID)).toBeVisible();
  return s;
}

/** Move the grid to `date` with the date selector in the page header. */
async function showDay(page: Page, date: string): Promise<void> {
  const [y, m, d] = date.split('-').map(Number);
  const label = new Date(y, m - 1, d)
    .toLocaleDateString('en-US', { weekday: 'short', month: 'short', day: 'numeric' })
    .replace(',', '');
  const selector = page.locator('.sch2-header button').nth(1);
  await selector.click();
  await page.getByText(label).last().click();
  await expect(selector).toContainText(label);
}

const scheduledDateOf = (page: Page, matchUpId: string) =>
  page.evaluate(
    (id) => dev.factory.tournamentEngine.findMatchUp({ matchUpId: id }).matchUp?.schedule?.scheduledDate || undefined,
    matchUpId,
  );

async function clearedIds(page: Page, confirm: () => Promise<void>): Promise<string[]> {
  const collector = createMutationCollector(page);
  await confirm();
  const entry = await collector.waitForMethod('bulkScheduleMatchUps', 10_000);
  collector.detach();
  return [...((entry.methods[0].params as any).matchUpIds ?? [])].sort();
}

test.describe("Journey 242 — clear the day's unplaced matchUps", () => {
  test.beforeEach(async ({ page }) => {
    await page.goto('/');
    await waitForAppReady(page);
    await initDevBridge(page);
    await resetState(page);
    await page.evaluate(() => localStorage.clear());
  });

  test('the menu counts unplaced and unplayed apart, and "unplaced" clears only the cards with no court', async ({
    page,
  }) => {
    const s = await openGrid(page);
    await page.locator(MENU_BTN).click();
    await expect(page.getByText("Clear this day's unplaced — 2")).toBeVisible();
    await expect(page.getByText("Clear this day's unplayed — 3")).toBeVisible();

    const ids = await clearedIds(page, async () => {
      await page.getByText("Clear this day's unplaced — 2").click();
      await page.locator(MODAL).getByRole('button', { name: 'Ok' }).click();
    });
    expect(ids).toEqual([s.timed, s.dated].sort());

    await expect.poll(() => scheduledDateOf(page, s.timed), { timeout: 8_000 }).toBeUndefined();
    expect(await scheduledDateOf(page, s.dated)).toBeUndefined();
    expect(await scheduledDateOf(page, s.placed)).toBe(DATE);
    expect(await scheduledDateOf(page, s.underWay)).toBe(DATE);
  });

  test("the Scheduled tab's eraser clears its listed cards and keeps the one under way", async ({ page }) => {
    const s = await openGrid(page);
    await page.locator('[data-sidebar-tab="scheduled"]').click();
    await page.locator(TAB_BTN).click();
    await expect(page.locator(MODAL)).toContainText('1 listed matchUp is under way or completed');

    const ids = await clearedIds(page, () => page.locator(MODAL).getByRole('button', { name: 'Ok' }).click());
    expect(ids).toEqual([s.timed, s.dated].sort());

    // The match under way is still listed, and still dated today.
    const cards = page.locator('[data-sidebar-panel="scheduled"] [data-match-up-id]');
    await expect(cards).toHaveCount(1);
    await expect(cards.first()).toHaveAttribute('data-match-up-id', s.underWay);
    expect(await scheduledDateOf(page, s.placed)).toBe(DATE);
  });

  test("the Scheduled tab's eraser clears only what its search lists", async ({ page }) => {
    const s = await openGrid(page);
    await page.locator('[data-sidebar-tab="scheduled"]').click();
    await page.locator('[data-sidebar-panel="scheduled"] input.sp-input').fill(s.timedName);
    await expect(page.locator('[data-sidebar-panel="scheduled"] [data-match-up-id]')).toHaveCount(1);

    await page.locator(TAB_BTN).click();
    const ids = await clearedIds(page, () => page.locator(MODAL).getByRole('button', { name: 'Ok' }).click());
    expect(ids).toEqual([s.timed]);
    expect(await scheduledDateOf(page, s.dated)).toBe(DATE);
  });

  test("on a past day the Scheduled tab's eraser is offered, and clears that day's cards (CA 2026-12-21)", async ({
    page,
  }) => {
    // Seeded yesterday, in a tournament still running: the grid opens on today, and yesterday is reached by its date.
    const s = await openGrid(page, await seed(page, YESTERDAY, YESTERDAY, TOMORROW));
    await page.locator('[data-sidebar-tab="scheduled"]').click();
    await showDay(page, YESTERDAY);
    await expect(page.locator('[data-sidebar-panel="scheduled"] [data-match-up-id]')).toHaveCount(3);

    await page.locator(TAB_BTN).click();
    const ids = await clearedIds(page, () => page.locator(MODAL).getByRole('button', { name: 'Ok' }).click());
    expect(ids).toEqual([s.timed, s.dated].sort());
    expect(await scheduledDateOf(page, s.underWay)).toBe(YESTERDAY);
  });
});
