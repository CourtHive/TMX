import { seedFeatureFlagInitScript, initDevBridge, resetState, waitForAppReady } from '../helpers/dev-bridge';
import { daysFromTodayLocal, todayLocal } from '../helpers/dates';
import { test, expect, type Page } from '@playwright/test';
import { TournamentPage } from '../pages/TournamentPage';

/**
 * Journey 243 — the Schedule Queue (CA, 2026-12-26), a beta behind the `scheduleQueue` flag (CA, 2026-12-27).
 *
 * The venue's today in three columns, beside Grid. One draw, its first round on today's schedule at 09:00, a court
 * each: one decided, one called, two waiting, so every column holds something and no two hold the same count.
 *
 * - The Queue opens from the Schedule header and counts Waiting 2 · On court 1 · Completed 1, the Today bar's buckets.
 * - Move down writes the catalog's reorder: `timeOrder` changes and the Waiting's order follows.
 * - Score opens the score dialog.
 * - Off today the Queue segment is disabled and says why, and a Queue route opens Grid.
 * - Narrowed to a phone, one column at a time, opening on On court.
 * - With the flag off there is no Queue segment, and a Queue route opens Grid.
 */

const QUEUE = '.chc-queue';
const column = (key: string) => `${QUEUE} .chc-queue__column[data-column="${key}"]`;
const cards = (key: string) => `${column(key)} .chc-queue-card`;
const QUEUE_SEGMENT = '.sch2-header button[data-mode="queue"]';
const SCORE_DIALOG = '.chc-sec';

interface Seed {
  tournamentId: string;
  today: string;
}

async function seed(page: Page, tournamentId: string): Promise<Seed> {
  const today = todayLocal();
  await page.evaluate(
    async ({ date, tournamentId }) => {
      await dev.tmx2db.initDB();
      const te = dev.factory.tournamentEngine;
      dev.factory.mocksEngine.generateTournamentRecord({
        setState: true,
        nonRandom: 1,
        tournamentName: 'E2E Schedule Queue',
        tournamentAttributes: { tournamentId, startDate: date, endDate: date },
        drawProfiles: [
          {
            eventName: 'Queue Singles',
            drawSize: 8,
            drawType: 'SINGLE_ELIMINATION',
            drawId: 'e2eQueueDraw',
            outcomes: [{ roundNumber: 1, roundPosition: 1, scoreString: '6-1 6-2', winningSide: 1 }],
          },
        ],
        venueProfiles: [{ courtsCount: 4, venueName: 'Queue Venue' }],
      });
      const courts = te.getVenuesAndCourts().venues[0].courts;
      const roundOne = (te.allTournamentMatchUps({}).matchUps || [])
        .filter((m: any) => m.roundNumber === 1)
        .sort((a: any, b: any) => a.roundPosition - b.roundPosition);
      roundOne.forEach((m: any, i: number) => {
        const court = courts[i];
        const result = te.addMatchUpScheduleItems({
          matchUpId: m.matchUpId,
          drawId: m.drawId,
          removePriorValues: true,
          schedule: {
            scheduledDate: date,
            scheduledTime: '09:00',
            timeOrder: i + 1,
            courtId: court.courtId,
            venueId: court.venueId,
            courtOrder: 1,
          },
        });
        if (result.error) throw new Error(JSON.stringify(result.error));
      });
      // Exactly one called match, stamped today.
      const called = roundOne[1];
      te.setMatchUpCalledAt({ matchUpId: called.matchUpId, drawId: called.drawId, calledAt: new Date().toISOString() });
      await dev.tmx2db.addTournament(te.getTournament().tournamentRecord);
    },
    { date: today, tournamentId },
  );
  return { tournamentId, today };
}

/** The Waiting's matchUp ids in board order. */
const queueOrder = (page: Page) =>
  page.locator(cards('waiting')).evaluateAll((nodes) => nodes.map((n) => (n as HTMLElement).dataset.matchUpId));

const timeOrderOf = (page: Page, matchUpId: string) =>
  page.evaluate(
    (id) =>
      (dev.factory.competitionEngine.allTournamentMatchUps({}).matchUps || []).find((m: any) => m.matchUpId === id)
        ?.schedule?.timeOrder,
    matchUpId,
  );

async function openQueue(page: Page, tournamentId: string): Promise<void> {
  const tournament = new TournamentPage(page);
  await tournament.goto(tournamentId);
  await tournament.navigateToScheduling();
  await page.locator(QUEUE_SEGMENT).click();
  await expect(page.locator(QUEUE)).toBeVisible();
}

test.describe('Journey 243 — Schedule Queue', () => {
  test.beforeEach(async ({ page }) => {
    // Read once at boot, so the flag holds for the test even though the line below clears storage.
    await seedFeatureFlagInitScript(page, 'scheduleQueue');
    await page.goto('/');
    await waitForAppReady(page);
    await initDevBridge(page);
    await resetState(page);
    await page.evaluate(() => localStorage.clear());
  });

  test('three columns that count the day, a move that writes timeOrder, and score entry', async ({ page }) => {
    const s = await seed(page, 'e2e-schedule-queue');
    await openQueue(page, s.tournamentId);
    await expect(page).toHaveURL(new RegExp(`/scheduling/${s.today}/queue$`));

    await expect(page.locator(cards('waiting'))).toHaveCount(2);
    await expect(page.locator(cards('onCourt'))).toHaveCount(1);
    await expect(page.locator(cards('completed'))).toHaveCount(1);
    await expect(page.locator(`${column('onCourt')} .chc-queue-card`)).toHaveAttribute('data-state', 'called');

    // Moves live in the time grouping (the catalog's reorder), which is not the default: group the Waiting by time.
    await page.locator(`${column('waiting')} select`).selectOption('time');
    await expect(page.locator(`${column('waiting')} .chc-queue__group`)).toHaveText(['09:00']);

    // Move the first waiting match down: the write is timeOrder, and the Waiting follows it.
    const [first, second] = await queueOrder(page);
    const before = await timeOrderOf(page, first as string);
    const firstCard = page.locator(`${cards('waiting')}[data-match-up-id="${first}"]`);
    await expect(firstCard.getByRole('button', { name: 'Move up' })).toBeDisabled();
    await firstCard.getByRole('button', { name: 'Move down' }).click();
    await expect.poll(() => queueOrder(page)).toEqual([second, first]);
    expect(await timeOrderOf(page, first as string)).not.toBe(before);

    // Score opens the score dialog for the card.
    await page
      .locator(`${cards('waiting')}[data-match-up-id="${second}"]`)
      .getByRole('button', { name: 'Score' })
      .click();
    await expect(page.locator(SCORE_DIALOG)).toBeVisible();
  });

  test('off today the Queue is disabled and says why, and a Queue route opens Grid', async ({ page }) => {
    const s = await seed(page, 'e2e-schedule-queue-off-today');
    const tournament = new TournamentPage(page);
    await tournament.goto(s.tournamentId);
    const yesterday = daysFromTodayLocal(-1);
    await page.goto(`/#/tournament/${s.tournamentId}/scheduling/${yesterday}/queue`);

    const segment = page.locator(QUEUE_SEGMENT);
    await expect(segment).toHaveAttribute('aria-disabled', 'true');
    await expect(segment).toHaveAttribute('title', 'The Queue shows today only');
    await expect(page.locator(QUEUE)).toHaveCount(0);
    // A click on it does nothing (`force`: it is aria-disabled, which Playwright otherwise waits out).
    await segment.click({ force: true });
    await expect(page.locator(QUEUE)).toHaveCount(0);
  });

  test('on a phone, one column at a time, opening on On court', async ({ page }) => {
    const s = await seed(page, 'e2e-schedule-queue-phone');
    await openQueue(page, s.tournamentId);
    // The board's own width decides: narrowing the window turns three columns into one.
    await page.setViewportSize({ width: 390, height: 800 });

    await expect(page.locator(column('onCourt'))).toBeVisible();
    await expect(page.locator(column('waiting'))).toBeHidden();
    await page.getByRole('tab', { name: 'Waiting: 2' }).click();
    await expect(page.locator(column('waiting'))).toBeVisible();
    await expect(page.locator(column('onCourt'))).toBeHidden();
  });
});

test.describe('Journey 243 — Schedule Queue, flag off', () => {
  test.beforeEach(async ({ page }) => {
    await page.goto('/');
    await waitForAppReady(page);
    await initDevBridge(page);
    await resetState(page);
    await page.evaluate(() => localStorage.clear());
  });

  test('no Queue segment, and a Queue route on today opens Grid', async ({ page }) => {
    const s = await seed(page, 'e2e-schedule-queue-flag-off');
    const tournament = new TournamentPage(page);
    await tournament.goto(s.tournamentId);
    await page.goto(`/#/tournament/${s.tournamentId}/scheduling/${s.today}/queue`);

    await expect(page.locator('.sch2-header button[data-mode="grid"]')).toHaveAttribute('aria-pressed', 'true');
    await expect(page.locator(QUEUE_SEGMENT)).toHaveCount(0);
    await expect(page.locator(QUEUE)).toHaveCount(0);
  });
});
