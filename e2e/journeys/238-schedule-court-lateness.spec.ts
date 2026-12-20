import { initDevBridge, resetState, waitForAppReady } from '../helpers/dev-bridge';
import { test, expect, type Page } from '@playwright/test';
import { TournamentPage } from '../pages/TournamentPage';
import { toLocalCalendarDay } from '../helpers/dates';

/**
 * Journey 238 — court timing: how far ahead or behind each court ran (CA, 2026-12-19).
 *
 * A past day, so nothing is waiting and no live clock is involved. Court 1 is called late through the day, Court 2
 * early, and Court 3 plays in FOLLOWED_BY order with no planned times, so it has nothing to compare against.
 *
 * The action bar's Court timing button opens the overview (one row per court); a court opens its line, with a
 * summary and a table of the same figures; each court header's menu opens that court's line directly.
 */

const DATE = toLocalCalendarDay(new Date(Date.now() - 24 * 3_600_000));

interface Seed {
  tournamentId: string;
  courtNames: string[];
}

async function seed(page: Page, tournamentId: string): Promise<Seed> {
  return page.evaluate(
    async ({ date, tournamentId }) => {
      await dev.tmx2db.initDB();
      const te = dev.factory.tournamentEngine;
      dev.factory.mocksEngine.generateTournamentRecord({
        setState: true,
        nonRandom: 1,
        tournamentName: 'E2E Court Timing',
        tournamentAttributes: { tournamentId, startDate: date, endDate: date },
        drawProfiles: [{ eventName: 'CT Singles', drawSize: 16, drawType: 'SINGLE_ELIMINATION' }],
        venueProfiles: [{ courtsCount: 3, venueName: 'CT Venue' }],
      });
      const courts = te.getVenuesAndCourts().venues[0].courts;
      const firstRound = (te.allTournamentMatchUps({}).matchUps || []).filter((m: any) => m.roundNumber === 1);
      // Local wall clock -> ISO instant: the venue has no zone, so TMX reads times on the device clock.
      const calledAt = (clock: string) => new Date(`${date}T${clock}:00`).toISOString();
      const plan: [number, string | undefined, string, string[]?][] = [
        [0, '09:00', '09:12'],
        [0, '10:30', '10:58'],
        [0, '12:00', '12:41'],
        [1, '09:00', '08:50'],
        [1, '10:30', '10:21'],
        [2, undefined, '09:05', ['FOLLOWED_BY']],
        [2, undefined, '10:40', ['FOLLOWED_BY']],
      ];
      plan.forEach(([courtIndex, scheduledTime, called, timeModifiers], i) => {
        const m = firstRound[i];
        const court = courts[courtIndex];
        const result = te.addMatchUpScheduleItems({
          matchUpId: m.matchUpId,
          drawId: m.drawId,
          schedule: {
            scheduledDate: date,
            courtId: court.courtId,
            venueId: court.venueId,
            courtOrder: i + 1,
            ...(scheduledTime ? { scheduledTime } : {}),
            ...(timeModifiers ? { timeModifiers } : {}),
            calledAt: calledAt(called),
          },
        });
        if (result.error) throw new Error(JSON.stringify(result.error));
      });
      // The premise: the calls were recorded, or the assertions below are vacuous.
      const recorded = (te.allTournamentMatchUps({}).matchUps || []).filter((m: any) => m.schedule?.calledAt);
      if (recorded.length !== plan.length) throw new Error(`expected ${plan.length} calls, found ${recorded.length}`);
      await dev.tmx2db.addTournament(te.getTournament().tournamentRecord);
      return { tournamentId, courtNames: courts.map((c: any) => c.courtName as string) };
    },
    { date: DATE, tournamentId },
  );
}

const overlay = (page: Page) => page.locator('[data-court-lateness]');

test.describe('Journey 238 — court timing overlay', () => {
  test.beforeEach(async ({ page }) => {
    await page.goto('/');
    await waitForAppReady(page);
    await initDevBridge(page);
    await resetState(page);
    await page.evaluate(() => localStorage.clear());
  });

  test('the overview has a row per court; a court opens its line; a header opens its line directly', async ({
    page,
  }) => {
    const s = await seed(page, 'e2e-court-timing');
    const tournament = new TournamentPage(page);
    await tournament.goto(s.tournamentId);
    await tournament.navigateToScheduling();

    await page.locator('[data-court-timing-button]').click();
    await expect(overlay(page).locator('[data-lateness-court]')).toHaveCount(3);
    // Court 1: three calls, 12, 28 and 41 minutes late; Court 3 has no planned times.
    await expect(overlay(page).locator('[data-lateness-court] rect')).toHaveCount(5);
    await expect(overlay(page).getByText('No planned times to compare against')).toHaveCount(1);

    await overlay(page).getByRole('button', { name: s.courtNames[0] }).click();
    await expect(overlay(page).locator('[data-lateness-summary]')).toHaveText(
      'running 41 min behind · worst +41 · 3 called',
    );
    await expect(overlay(page).locator('tbody tr')).toHaveCount(3);
    await expect(overlay(page).locator('tbody td', { hasText: 'called 28 min late' })).toHaveCount(1);

    await overlay(page)
      .getByRole('button', { name: /All courts/ })
      .click();
    await overlay(page).getByRole('button', { name: s.courtNames[1] }).click();
    await expect(overlay(page).locator('[data-lateness-summary]')).toHaveText(
      'running 9 min ahead · worst −9 · 2 called',
    );
    await page.getByRole('button', { name: 'Close' }).click();

    await page.locator(`[title="${s.courtNames[0]}"]`).first().click();
    await page.getByText('Court timing', { exact: true }).click();
    await expect(overlay(page).locator('[data-lateness-summary]')).toHaveText(
      'running 41 min behind · worst +41 · 3 called',
    );
  });
});
