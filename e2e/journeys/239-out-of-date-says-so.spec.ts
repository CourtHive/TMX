/**
 * Journey 239 — out of date, and saying so
 *
 * The rule for stale data: data that may be out of date stays on screen, with a notice that says so, when it was last
 * updated, and a way to retry.
 *
 * 1. The record. When the local copy is behind the server, the sync icon was the only sign: a hover title a touch
 *    screen never shows, on a navbar that hides its icons below 768px. A label beside it now says "Out of date",
 *    with the time of the server write the copy is current as of, and activating it refreshes as the icon does.
 * 2. The live feed. Today's schedule grid takes live scores from the score relay. A relay down for 30 seconds
 *    keeps the scores on screen and puts a notice with Retry above the grid; a reconnect clears it. The page clock
 *    is driven by the test, so the 30 seconds are checked at their edge, not waited out. Only while live scores are
 *    expected: a promoted session sending a score. With none, a relay outage changes nothing on screen and says
 *    nothing (CA, 27 December 2026: "we can't have this message appearing on all tournaments").
 */
import { installFakeScoreRelay, pointScoreRelayAtApp, type FakeScoreRelay } from '../helpers/fakeScoreRelay';
import { initDevBridge, loginAsSuperAdmin, resetState, waitForAppReady } from '../helpers/dev-bridge';
import { seedScheduledMatchUp } from '../helpers/seedScheduledMatchUp';
import { PROFILE_DRAW_GENERATED, seedTournament } from '../helpers/seed';
import { daysFromTodayLocal, todayLocal } from '../helpers/dates';
import { useClassicGridCells } from '../helpers/gridCells';
import { TournamentPage } from '../pages/TournamentPage';
import { test, expect, type Page } from '@playwright/test';
import { S } from '../helpers/selectors';

const LABEL = '#syncStaleLabel';

/** A scoring session the TD has promoted, sending a score: what makes live scores expected on the grid. */
function promotedSession(matchUpId: string, tournamentId: string) {
  const now = new Date().toISOString();
  return {
    sessionId: 'promoted-session',
    matchUpId,
    tournamentId,
    currentScore: { sets: [{ setNumber: 1, side1Score: 3, side2Score: 2 }], matchUpStatus: 'IN_PROGRESS' },
    pointHistory: [],
    trusted: true,
    status: 'active',
    version: 1,
    createdAt: now,
    updatedAt: now,
    crowdScoredBy: { personId: 'scorer-1', displayName: 'Court scorer', audience: 'official', verified: true },
  };
}

/** The crowd poll runs every 45 seconds: step to the next one, with the relay still up. */
const CROWD_POLL_MS = 45_000;
const LIVE_FEED_NOTICE = '#liveFeedNotice';
const SYNCED_AT = '2026-12-19T14:32:00.000Z';

async function serveFreshRecord(page: Page, tournamentId: string): Promise<() => number> {
  let fetches = 0;
  await page.route('**/factory/fetch', async (route) => {
    fetches += 1;
    const record = await page.evaluate(() => dev.getTournament());
    await route.fulfill({
      status: 200,
      contentType: 'application/json',
      body: JSON.stringify({ tournamentRecords: { [tournamentId]: record } }),
    });
  });
  return () => fetches;
}

test.describe('Journey 239 — the record: the label beside the sync icon', () => {
  test.beforeEach(async ({ page }) => {
    await page.goto('/');
    await waitForAppReady(page);
    await initDevBridge(page);
    await resetState(page);
  });

  test('says out of date and since when; activating it loads the latest', async ({ page }) => {
    const tournamentId = await seedTournament(page, PROFILE_DRAW_GENERATED);
    const fetches = await serveFreshRecord(page, tournamentId);
    const label = page.locator(LABEL);
    await expect(label).toBeHidden();

    await page.evaluate((syncedAt) => dev.forceStaleness({ syncedAt }), SYNCED_AT);
    const time = await page.evaluate(
      (iso) => new Date(iso).toLocaleTimeString(navigator.language, { hour: 'numeric', minute: '2-digit' }),
      SYNCED_AT,
    );
    await expect(label).toBeVisible();
    await expect(label).toHaveText(`Out of date · updated ${time}`);
    await expect(label).toHaveRole('button');
    expect(fetches()).toBe(0);

    await label.click();
    await expect.poll(fetches).toBe(1);
    await expect(label).toBeHidden();
    await expect(page.locator(S.SYNC_INDICATOR)).toBeHidden();
    expect(await page.evaluate(() => dev.isStale())).toBe(false);
  });

  test('without a known server write it still says out of date', async ({ page }) => {
    await seedTournament(page, PROFILE_DRAW_GENERATED);
    await page.evaluate(() => dev.forceStaleness());
    await expect(page.locator(LABEL)).toHaveText('Out of date');
  });

  test('on a phone, where the navbar icons are hidden, the label is still there', async ({ page }) => {
    await page.setViewportSize({ width: 390, height: 800 });
    const tournamentId = await seedTournament(page, PROFILE_DRAW_GENERATED);
    const fetches = await serveFreshRecord(page, tournamentId);

    await page.evaluate(() => dev.forceStaleness());
    await expect(page.locator(S.SYNC_INDICATOR)).toBeHidden();
    const label = page.locator(LABEL);
    await expect(label).toBeVisible();

    await label.tap().catch(() => label.click());
    await expect.poll(fetches).toBe(1);
    await expect(label).toBeHidden();
  });
});

test.describe('Journey 239 — the live feed: a notice above today’s grid', () => {
  const TOURNAMENT_ID = 'e2e-live-feed-out-of-date';
  let relay: FakeScoreRelay;

  test.beforeEach(async ({ page }) => {
    await page.clock.install();
    relay = await installFakeScoreRelay(page); // before goto — see the helper
    await page.goto('/');
    await waitForAppReady(page);
    await initDevBridge(page);
    await resetState(page);
    await useClassicGridCells(page);
    await pointScoreRelayAtApp(page);
    await loginAsSuperAdmin(page);
  });

  test('a relay down for 30 seconds says so, keeps the grid, and clears on reconnect', async ({ page }) => {
    const seed = await seedScheduledMatchUp(page, {
      tournamentId: TOURNAMENT_ID,
      date: todayLocal(),
      nextDate: daysFromTodayLocal(1),
    });
    await expect.poll(() => relay.subscribedTo(), { timeout: 10_000 }).toBe(TOURNAMENT_ID);
    relay.sessions.push(promotedSession(seed.matchUpId, TOURNAMENT_ID));
    await page.clock.runFor(CROWD_POLL_MS);
    await new TournamentPage(page).navigateToScheduling();
    const gridCell = page.locator(`[data-court-order] .spl-grid-cell[data-matchup-id="${seed.matchUpId}"]`);
    await expect(gridCell).toBeVisible({ timeout: 10_000 });
    const notice = page.locator(LIVE_FEED_NOTICE);
    await expect(notice).toHaveCount(0);

    // The relay goes down and stays down: every reconnect attempt is refused.
    relay.refuse = true;
    const before = relay.connections();
    relay.drop();

    await page.clock.runFor(29_000);
    await expect(notice).toHaveCount(0);
    expect(relay.connections()).toBeGreaterThan(before); // TMX kept trying throughout

    await page.clock.runFor(2_000);
    await expect(notice).toBeVisible();
    await expect(notice).toHaveAttribute('role', 'status');
    await expect(notice).toContainText('Live scores may be out of date.');
    await expect(notice).toContainText('Last updated');
    await expect(gridCell).toBeVisible(); // the scores on screen stay

    // Back up: the next attempt connects, re-subscribes, and the notice goes.
    // Each refused attempt closes on real time, so the clock is stepped rather than jumped: a jump past a backoff
    // timer that has not been scheduled yet would skip it.
    relay.refuse = false;
    await expect
      .poll(
        async () => {
          await page.clock.runFor(1_000);
          return notice.count();
        },
        { timeout: 20_000 },
      )
      .toBe(0);
    await expect(gridCell).toBeVisible();
  });

  test('with no promoted session, a relay outage says nothing', async ({ page }) => {
    const seed = await seedScheduledMatchUp(page, {
      tournamentId: TOURNAMENT_ID,
      date: todayLocal(),
      nextDate: daysFromTodayLocal(1),
    });
    await expect.poll(() => relay.subscribedTo(), { timeout: 10_000 }).toBe(TOURNAMENT_ID);
    await new TournamentPage(page).navigateToScheduling();
    const gridCell = page.locator(`[data-court-order] .spl-grid-cell[data-matchup-id="${seed.matchUpId}"]`);
    await expect(gridCell).toBeVisible({ timeout: 10_000 });

    relay.refuse = true;
    relay.drop();
    await page.clock.runFor(31_000);
    await expect(page.locator(LIVE_FEED_NOTICE)).toHaveCount(0);

    // A session promoted during the outage cannot be learnt while the relay is down, so nothing is said until then.
    await page.clock.runFor(CROWD_POLL_MS);
    await expect(page.locator(LIVE_FEED_NOTICE)).toHaveCount(0);
  });

  test('Retry reconnects at once instead of waiting for the next attempt', async ({ page }) => {
    const seed = await seedScheduledMatchUp(page, {
      tournamentId: TOURNAMENT_ID,
      date: todayLocal(),
      nextDate: daysFromTodayLocal(1),
    });
    await expect.poll(() => relay.subscribedTo(), { timeout: 10_000 }).toBe(TOURNAMENT_ID);
    relay.sessions.push(promotedSession(seed.matchUpId, TOURNAMENT_ID));
    await page.clock.runFor(CROWD_POLL_MS);
    await new TournamentPage(page).navigateToScheduling();
    const notice = page.locator(LIVE_FEED_NOTICE);

    relay.refuse = true;
    relay.drop();
    await page.clock.runFor(31_000);
    await expect(notice).toBeVisible();

    relay.refuse = false;
    const before = relay.connections();
    await notice.getByRole('button', { name: 'Retry' }).click();
    await expect.poll(() => relay.connections()).toBeGreaterThan(before);
    await expect(notice).toHaveCount(0);
  });
});
