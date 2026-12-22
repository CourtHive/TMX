import { test, expect, type Locator, type Page } from '@playwright/test';
import { initDevBridge, resetState, waitForAppReady } from '../helpers/dev-bridge';
import { todayLocal } from '../helpers/dates';
import { TournamentPage } from '../pages/TournamentPage';

/**
 * Journey 241 — on the schedule page, a second click on whatever opened a popover closes it (CA, 2026-12-20).
 *
 * Every popover the grid opens from a click: a match cell, the match's cell on the NOW strip, a court header, the
 * court visibility corner, and the Scheduled panel's filter. Each opens on a click, closes on the next click on
 * the same element, and opens again on the third. The header, the corner and the filter used to reopen.
 *
 * The court list is the exception to closing on use: showing or hiding a court redraws the grid and keeps the list
 * open for the next change, and its × closes it.
 *
 * And an outside click does not cost the next click: after one, a click on the match opens its menu. The cell's
 * old toggle compared anchors, and an outside click leaves the hidden popover attached, so that click closed it.
 */

const DATE = todayLocal();
const GRID = '[data-cell-layout]';
const OPEN = '[data-tippy-root] .tippy-box[data-state="visible"]';

async function seed(page: Page): Promise<{ tournamentId: string; courtId: string }> {
  return page.evaluate(async (date) => {
    await dev.tmx2db.initDB();
    const engine = dev.factory.tournamentEngine;
    const { tournamentRecord } = dev.factory.mocksEngine.generateTournamentRecord({
      nonRandom: 1,
      setState: true,
      tournamentName: 'E2E Popover Reclick',
      tournamentAttributes: { tournamentId: 'e2e-popover-reclick', startDate: date, endDate: date },
      drawProfiles: [{ drawSize: 8 }],
      venueProfiles: [{ courtsCount: 3, venueName: 'Reclick Venue' }],
    });
    const [matchUp, orphan] = (dev.factory.competitionEngine.allTournamentMatchUps({}).matchUps || []).filter(
      (m: any) => m.roundNumber === 1 && m.matchUpStatus !== 'BYE',
    );
    const venue = engine.getVenuesAndCourts().venues[0];
    const courtId = venue.courts[0].courtId;
    const { matchUpId, drawId } = matchUp;
    const scheduled = engine.addMatchUpScheduleItems({
      matchUpId,
      drawId,
      schedule: { scheduledDate: date, scheduledTime: '10:00', venueId: venue.venueId, courtId, courtOrder: 1 },
    });
    if (scheduled.error) throw new Error(`schedule: ${JSON.stringify(scheduled.error)}`);
    // Scheduled for the day but on no court: the Scheduled panel lists it, and shows its filter only then.
    const dated = engine.addMatchUpScheduleItems({
      matchUpId: orphan.matchUpId,
      drawId: orphan.drawId,
      schedule: { scheduledDate: date, scheduledTime: '11:00' },
    });
    if (dated.error) throw new Error(`schedule orphan: ${JSON.stringify(dated.error)}`);
    // Called, so the NOW strip shows it.
    const called = engine.setMatchUpCalledAt({ matchUpId, drawId, calledAt: new Date().toISOString() });
    if (called.error) throw new Error(`calledAt: ${JSON.stringify(called.error)}`);
    await dev.tmx2db.addTournament(engine.getTournament().tournamentRecord);
    return { tournamentId: tournamentRecord.tournamentId as string, courtId };
  }, DATE);
}

async function openGrid(page: Page): Promise<string> {
  const { tournamentId, courtId } = await seed(page);
  const tournament = new TournamentPage(page);
  await tournament.goto(tournamentId);
  await tournament.navigateToScheduling();
  await expect(page.locator(GRID)).toBeVisible();
  return courtId;
}

/** Open, close, open: the popover follows each click on the same element. */
async function expectReclickToggles(page: Page, target: Locator): Promise<void> {
  await target.click();
  await expect(page.locator(OPEN)).toHaveCount(1);
  await target.click();
  await expect(page.locator(OPEN)).toHaveCount(0);
  await target.click();
  await expect(page.locator(OPEN)).toHaveCount(1);
}

test.describe('Journey 241 — a second click closes a schedule popover', () => {
  test.beforeEach(async ({ page }) => {
    await page.goto('/');
    await waitForAppReady(page);
    await initDevBridge(page);
    await resetState(page);
    await page.evaluate(() => localStorage.clear());
  });

  test('a match cell', async ({ page }) => {
    await openGrid(page);
    await expectReclickToggles(page, page.locator(`${GRID} .spl-grid-cell[data-matchup-id]`).first());
  });

  test('the match on the NOW strip', async ({ page }) => {
    await openGrid(page);
    await expectReclickToggles(page, page.locator('.spl-active-strip-cell.state-next').first());
  });

  test('a court header', async ({ page }) => {
    const courtId = await openGrid(page);
    await expectReclickToggles(page, page.locator(`${GRID} [data-court-header="${courtId}"]`));
  });

  test('the court visibility corner', async ({ page }) => {
    await openGrid(page);
    await expectReclickToggles(page, page.locator(`${GRID} [data-court-visibility]`));
  });

  test("the Scheduled panel's filter", async ({ page }) => {
    await openGrid(page);
    await page.locator('[data-sidebar-tab="scheduled"]').click();
    await expectReclickToggles(page, page.locator('[data-sidebar-panel="scheduled"] .spl-catalog-filter-btn'));
  });

  test('the court list stays open while courts are shown and hidden, and closes on its ×', async ({ page }) => {
    await openGrid(page);
    const corner = page.locator(`${GRID} [data-court-visibility]`);
    const list = page.locator('[data-court-visibility-list]');
    const headers = page.locator(`${GRID} [data-court-header]`);
    await expect(headers).toHaveCount(3);

    await corner.click();
    const boxes = list.locator('input[data-visibility-court]');
    await expect(boxes).toHaveCount(3);

    // Two changes in one visit: each redraws the grid, and the list is still there for the next.
    await boxes.nth(1).uncheck();
    await expect(headers).toHaveCount(2);
    await expect(list).toBeVisible();
    // Focus follows the court the operator was on into the reopened list.
    await expect(boxes.nth(1)).toBeFocused();
    await boxes.nth(2).uncheck();
    await expect(headers).toHaveCount(1);
    await expect(list).toBeVisible();
    await expect(boxes.nth(1)).not.toBeChecked();

    await list.locator('[data-court-visibility-close]').click();
    await expect(list).toHaveCount(0);
  });

  test('Show all and Hide empty act on the whole list, and close it (CA 2026-12-21)', async ({ page }) => {
    await openGrid(page);
    const corner = page.locator(`${GRID} [data-court-visibility]`);
    const list = page.locator('[data-court-visibility-list]');
    const headers = page.locator(`${GRID} [data-court-header]`);
    await expect(headers).toHaveCount(3);

    await corner.click();
    await list.locator('input[data-visibility-court]').nth(1).uncheck();
    await expect(headers).toHaveCount(2);
    await list.getByRole('button', { name: 'Show all' }).click();
    await expect(headers).toHaveCount(3);
    await expect(list).toHaveCount(0);

    await corner.click();
    await list.getByRole('button', { name: 'Hide empty' }).click();
    await expect(list).toHaveCount(0);
  });

  test('after an outside click, one click on the match opens its menu', async ({ page }) => {
    await openGrid(page);
    const cell = page.locator(`${GRID} .spl-grid-cell[data-matchup-id]`).first();
    await cell.click();
    await expect(page.locator(OPEN)).toHaveCount(1);
    await page.locator('.sp-panel-title:visible').first().click();
    await expect(page.locator(OPEN)).toHaveCount(0);
    await cell.click();
    await expect(page.locator(OPEN)).toHaveCount(1);
  });
});
