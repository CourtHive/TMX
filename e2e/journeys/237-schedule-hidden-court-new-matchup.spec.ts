import { initDevBridge, resetState, waitForAppReady } from '../helpers/dev-bridge';
import { test, expect, type Page } from '@playwright/test';
import { TournamentPage } from '../pages/TournamentPage';
import { todayLocal } from '../helpers/dates';

/**
 * Journey 237 — a matchUp added to a hidden court is flagged (CA 2026-12-19).
 *
 * A court hidden from the grid (here by "Hide empty") can be given a matchUp out of sight: by another desk, another
 * tab, or a court that was empty when it was hidden. The eye-icon corner then turns its badge to a caution count of
 * the added matchUps, the court list marks the court "+1 new" and offers to show it, and opening the list clears the
 * flag. With "Show a hidden court when a match is added to it" ticked, the court is shown instead.
 */

const DATE = todayLocal();

interface Seed {
  tournamentId: string;
  courtNames: string[];
  spare: { matchUpId: string; drawId: string; courtId: string; venueId: string };
}

async function seed(page: Page, tournamentId: string): Promise<Seed> {
  return page.evaluate(
    async ({ date, tournamentId }) => {
      await dev.tmx2db.initDB();
      const te = dev.factory.tournamentEngine;
      dev.factory.mocksEngine.generateTournamentRecord({
        setState: true,
        nonRandom: 1,
        tournamentName: 'E2E Hidden Court',
        tournamentAttributes: { tournamentId, startDate: date, endDate: date },
        drawProfiles: [{ eventName: 'HC Singles', drawSize: 8, drawType: 'SINGLE_ELIMINATION' }],
        venueProfiles: [{ courtsCount: 3, venueName: 'HC Venue' }],
      });
      const courts = te.getVenuesAndCourts().venues[0].courts;
      const firstRound = (te.allTournamentMatchUps({}).matchUps || []).filter((m: any) => m.roundNumber === 1);
      const [placed, spare] = firstRound;
      const result = te.addMatchUpScheduleItems({
        matchUpId: placed.matchUpId,
        drawId: placed.drawId,
        schedule: {
          scheduledDate: date,
          courtId: courts[0].courtId,
          venueId: courts[0].venueId,
          courtOrder: 1,
          scheduledTime: '09:00',
        },
      });
      if (result.error) throw new Error(JSON.stringify(result.error));
      await dev.tmx2db.addTournament(te.getTournament().tournamentRecord);
      return {
        tournamentId,
        courtNames: courts.map((c: any) => c.courtName as string),
        spare: {
          matchUpId: spare.matchUpId,
          drawId: spare.drawId,
          courtId: courts[2].courtId,
          venueId: courts[2].venueId,
        },
      };
    },
    { date: DATE, tournamentId },
  );
}

/** Schedule the spare matchUp on the third court through mutationRequest, then redraw as the app does. */
async function addToThirdCourt(page: Page, spare: Seed['spare']): Promise<void> {
  await page.evaluate(
    async ({ spare, date }) => {
      await new Promise<void>((resolve) => {
        dev.mutationRequest({
          methods: [
            {
              method: 'addMatchUpScheduleItems',
              params: {
                matchUpId: spare.matchUpId,
                drawId: spare.drawId,
                schedule: {
                  scheduledDate: date,
                  courtId: spare.courtId,
                  venueId: spare.venueId,
                  courtOrder: 1,
                  scheduledTime: '09:00',
                },
              },
            },
          ],
          callback: () => {
            dev.tournamentContext.refreshActiveTable?.();
            resolve();
          },
        });
      });
    },
    { spare, date: DATE },
  );
}

const corner = (page: Page) => page.locator('[data-court-visibility]');
const courtHeader = (page: Page, name: string) => page.locator(`[title="${name}"]`);

async function openGridAndHideEmpty(page: Page, s: Seed): Promise<void> {
  const tournament = new TournamentPage(page);
  await tournament.goto(s.tournamentId);
  await tournament.navigateToScheduling();
  await expect(courtHeader(page, s.courtNames[2])).toHaveCount(1);
  await corner(page).click();
  await page.getByRole('button', { name: 'Hide empty' }).click();
  await expect(courtHeader(page, s.courtNames[2])).toHaveCount(0);
  await expect(corner(page)).toHaveText('2');
  // A change keeps the list open for the next one (#2313); close it so each test starts with it closed.
  const list = page.locator('[data-court-visibility-list]');
  await expect(list).toBeVisible();
  await list.locator('[data-court-visibility-close]').click();
  await expect(list).toHaveCount(0);
}

test.describe('Journey 237 — a matchUp added to a hidden court is flagged', () => {
  test.beforeEach(async ({ page }) => {
    await page.goto('/');
    await waitForAppReady(page);
    await initDevBridge(page);
    await resetState(page);
    await page.evaluate(() => localStorage.clear());
  });

  test('the corner flags it, the list names the court, and opening the list clears the flag', async ({ page }) => {
    const s = await seed(page, 'e2e-hidden-court-flag');
    await openGridAndHideEmpty(page, s);

    await addToThirdCourt(page, s.spare);
    await expect(courtHeader(page, s.courtNames[2])).toHaveCount(0);
    await expect(corner(page)).toHaveText('1');
    await expect(corner(page)).toHaveAttribute('title', '1 match added on a hidden court');

    await corner(page).click();
    await expect(page.getByText('+1 new')).toHaveCount(1);
    const showNew = page.getByRole('button', { name: 'Show the court with a new match' });
    await expect(showNew).toBeVisible();
    // Opening the list is seeing it: the corner counts hidden courts again.
    await expect(corner(page)).toHaveText('2');

    await showNew.click();
    await expect(courtHeader(page, s.courtNames[2])).toHaveCount(1);
    await expect(corner(page)).toHaveText('1');
  });

  test('with the option ticked, the court is shown instead', async ({ page }) => {
    const s = await seed(page, 'e2e-hidden-court-reveal');
    await openGridAndHideEmpty(page, s);

    await corner(page).click();
    await page.getByText('Show a hidden court when a match is added to it').click();
    await page.keyboard.press('Escape');

    await addToThirdCourt(page, s.spare);
    await expect(courtHeader(page, s.courtNames[2])).toHaveCount(1);
    await expect(corner(page)).toHaveText('1');
  });
});
