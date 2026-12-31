/**
 * Journey 180 — a crowd session is visible without opening a menu, and promoting it shows its score live
 *
 * A provider's own scoring app (IONSport) mints a provider-scoring token for a scorer it vouches for
 * and streams points to the relay's `/crowd` namespace. That is a crowd session: unofficial, and
 * invisible to the TD until surfaced. Promoting it makes it the feed the TD follows.
 *
 * Two gaps this closes: a crowd session had no indicator outside the matchUps-table ⋮ (nothing on the
 * bracket or the schedule), and Promote changed nothing anyone could see — it set `trusted` on the
 * relay and no client read it.
 *
 * The relay's REST API is faked (`installFakeScoreRelay`), with one provider-attested, verified
 * session on a matchUp that is on a court today. Verifies:
 *   - bracket: a 👥 1 badge, and the unpromoted crowd score is NOT shown as live,
 *   - clicking the badge opens the trackers dialog; Promote is offered for the verified scorer,
 *   - after Promote: the badge turns trusted (✓), and the session's score shows LIVE in the bracket,
 *   - the next poll carries the session's newer score into the bracket,
 *   - schedule: the grid cell carries the trusted badge, LIVE and the score; the Now strip reads LIVE.
 */
import { installFakeScoreRelay, pointScoreRelayAtApp, type FakeScoreRelay } from '../helpers/fakeScoreRelay';
import { initDevBridge, loginAsSuperAdmin, resetState, waitForAppReady } from '../helpers/dev-bridge';
import { seedScheduledMatchUp } from '../helpers/seedScheduledMatchUp';
import { daysFromTodayLocal, todayLocal } from '../helpers/dates';
import { useClassicGridCells } from '../helpers/gridCells';
import { TournamentPage } from '../pages/TournamentPage';
import { test, expect } from '@playwright/test';

const TOURNAMENT_ID = 'e2e-crowd-session-promote';
const DATE = todayLocal();
const NEXT_DATE = daysFromTodayLocal(1);
const SESSION_ID = 'ionsport-session-1';

function ionSportSession(matchUpId: string) {
  return {
    sessionId: SESSION_ID,
    matchUpId,
    tournamentId: TOURNAMENT_ID,
    userId: 'provider-ionsport',
    clientId: 'ionsport-app',
    currentScore: { sets: [{ setNumber: 1, side1Score: 3, side2Score: 2 }], matchUpStatus: 'IN_PROGRESS' },
    pointHistory: [],
    trusted: false,
    status: 'active',
    version: 25,
    createdAt: '2026-10-24T14:00:00.000Z',
    updatedAt: '2026-10-24T14:10:00.000Z',
    // A provider-scoring token: IONSport attests the scorer and that they are verified.
    crowdScoredBy: { personId: 'ionsport-scorer-1', displayName: 'IONSport', audience: 'provider', verified: true },
  };
}

test.describe('Journey 180 — crowd session: visible, then promoted to the live score', () => {
  let relay: FakeScoreRelay;

  test.beforeEach(async ({ page }) => {
    relay = await installFakeScoreRelay(page); // before goto — see the helper
    await page.goto('/');
    await waitForAppReady(page);
    await initDevBridge(page);
    await resetState(page);
    await useClassicGridCells(page);
    await pointScoreRelayAtApp(page);
    // The crowd-sessions poll asks the relay only while a token is stored (#2026: a signed-out TMX has nothing to ask
    // for), so the director is signed in, as a director following crowd scores is
    await loginAsSuperAdmin(page);
  });

  test('auto-promotes the tournament provider and highlights only a changed score in the table and draw', async ({
    page,
  }) => {
    const providerId = 'test-venue';
    let enabled = false;
    let failNext = false;
    const seed = await seedScheduledMatchUp(page, {
      tournamentId: TOURNAMENT_ID,
      date: DATE,
      nextDate: NEXT_DATE,
      providerId,
    });
    await expect.poll(() => relay.subscribedTo()).toBe(TOURNAMENT_ID);
    const settings = '/#/tournament/' + TOURNAMENT_ID + '/settings';
    await page.route('**/api/crowd-sessions/provider-policy?**', async (route) => {
      const request = route.request();
      const params = new URL(request.url()).searchParams;
      expect(params.get('tournamentId')).toBe(TOURNAMENT_ID);
      expect(params.get('providerId')).toBe(providerId);
      if (failNext) {
        failNext = false;
        return route.fulfill({ status: 503, json: {} });
      }
      if (request.method() === 'POST') {
        enabled = params.get('enabled') === 'true';
        for (const row of relay.sessions) row.trusted = enabled;
      }
      await route.fulfill({ json: { enabled } });
    });
    await page.goto(settings);
    const toggle = page.getByRole('checkbox', { name: 'Auto-promote provider feeds' });
    const toggleLabel = page.locator('label[for="autoPromoteProviderFeeds"]');
    await expect(toggle).toBeEnabled();
    await expect(toggle).not.toBeChecked();
    // Drawn as every form checkbox is: the input is hidden visually and its label draws the box, so the label is what
    // a person clicks. The role lookup above still pins that it is a named checkbox.
    await toggleLabel.click();
    await expect(toggle).toBeChecked();
    await expect(toggle).toBeEnabled();
    await expect.poll(() => enabled).toBe(true);
    const tournamentPage = new TournamentPage(page);
    await tournamentPage.navigateToMatchUps();
    const score = (n: number) => ({
      sets: [
        { setNumber: 1, side1Score: 7, side2Score: 6, side2TiebreakScore: 4 },
        { setNumber: 2, side1Score: 3, side2Score: 6 },
        { setNumber: 3, side1Score: n, side2Score: 2 },
      ],
    });
    const session = {
      ...ionSportSession(seed.matchUpId),
      sessionId: 'auto-venue',
      crowdScoredBy: { personId: null, displayName: 'Test Venue', audience: 'provider-feed', verified: false },
      currentScore: score(1),
      trusted: enabled,
      version: 1,
    };
    const push = (n: number, version: number) => {
      session.currentScore = score(n);
      session.version = version;
      relay.sendScore({
        matchUpId: seed.matchUpId,
        tournamentId: TOURNAMENT_ID,
        source: 'crowd',
        sessionId: session.sessionId,
        crowdVersion: version,
        score: session.currentScore,
      });
    };
    relay.sessions.push(session);
    push(1, 1);
    const line = page.locator('.tabulator-row .tmx-live-score:visible');
    const cue = () =>
      page.evaluate(() =>
        document
          .getAnimations()
          .filter((a) => a.id.startsWith('tmx-score-change-'))
          .map((a) => a.id),
      );
    await expect(line).toHaveText('7-6(4) 3-6 1-2');
    await expect(line.locator('..').locator('.tmx-crowd-badge--trusted')).toBeVisible();
    expect(await cue()).toEqual([]);
    expect(
      await line.evaluate((el) => {
        const cell = el.closest('.tabulator-cell')!;
        return cell.scrollWidth <= cell.clientWidth + 1 && cell.scrollHeight <= cell.clientHeight + 1;
      }),
    ).toBe(true);
    push(2, 2);
    await expect(line).toHaveText('7-6(4) 3-6 2-2');
    await expect.poll(cue).toHaveLength(1);
    await expect.poll(cue).toHaveLength(0);
    push(2, 3);
    await expect.poll(cue).toEqual([]);
    await page.locator('#hotkeyScoringToggle').click();
    await expect(page.locator('.hotkeyScoreField .tmx-live-score')).toHaveText('7-6(4) 3-6 2-2');
    const keypad = page.locator('.hotkeyScoreField[data-match-up-id="' + seed.matchUpId + '"]');
    await keypad.focus();
    await page.keyboard.press('3');
    await expect(keypad).toHaveText('6-3');
    push(4, 4);
    // A server frame on another match is a processing barrier for the queued update.
    relay.sendScore({ matchUpId: seed.nextDayMatchUpId, tournamentId: TOURNAMENT_ID, score: score(5) });
    await expect
      .poll(() =>
        page.evaluate(
          ({ id, mid }) =>
            JSON.parse(localStorage.getItem('liveTrackedScores:' + id) || '{}')[mid]?.score?.sets?.[2]?.side1Score,
          { id: TOURNAMENT_ID, mid: seed.nextDayMatchUpId },
        ),
      )
      .toBe(5);
    await expect(keypad).toBeFocused();
    await expect(keypad).toHaveText('6-3');
    await page.keyboard.press('Tab');
    await expect(page.locator('.hotkeyScoreField .tmx-live-score', { hasText: '7-6(4) 3-6 4-2' })).toBeVisible();
    await page.locator('#hotkeyScoringToggle').click();
    await page.emulateMedia({ reducedMotion: 'reduce' });
    await page.goto('/#/tournament/' + TOURNAMENT_ID + '/event/' + seed.eventId + '/draw/' + seed.drawId);
    const cell = page.locator('.tmx-m[id="' + seed.matchUpId + '"]');
    await expect(cell.locator('.tmx-crowd-badge--trusted')).toBeVisible();
    push(3, 5);
    await expect.poll(cue).toHaveLength(2);
    const frames = await cell
      .locator('.tmx-scr')
      .first()
      .evaluate((el) => (el.getAnimations()[0]?.effect as KeyframeEffect)?.getKeyframes().map((f) => f.boxShadow));
    expect(frames?.length).toBe(2);
    expect(frames[0]).toBe(frames[1]);
    await page.goto(settings);
    await expect(toggle).toBeChecked();
    failNext = true;
    await toggleLabel.click();
    await expect(toggle).toBeDisabled();
    await page.getByRole('button', { name: 'Reload setting' }).click();
    await expect(toggle).toBeChecked();
    await toggleLabel.click();
    await expect(toggle).not.toBeChecked();
    await expect.poll(() => enabled).toBe(false);
    await tournamentPage.navigateToMatchUps();
    await expect(page.locator('.tabulator-row .tmx-crowd-badge:visible')).toHaveCount(1);
    await expect(
      page.locator('.tabulator-row', { has: page.locator('.tmx-crowd-badge') }).locator('.tmx-live-score'),
    ).toHaveCount(0);
  });

  test('a quiet feed is recovered from the relay and a reconnect reconciles it without a new point', async ({
    page,
  }) => {
    const seed = await seedScheduledMatchUp(page, { tournamentId: TOURNAMENT_ID, date: DATE, nextDate: NEXT_DATE });
    await expect.poll(() => relay.subscribedTo()).toBe(TOURNAMENT_ID);
    const session = {
      ...ionSportSession(seed.matchUpId),
      sessionId: 'late-join',
      crowdScoredBy: { personId: null, displayName: 'Test Venue', audience: 'provider-feed', verified: false },
      trusted: true,
      updatedAt: new Date().toISOString(),
      scoreReceivedAt: new Date(Date.now() - 16 * 60_000).toISOString(),
    };
    relay.sessions.push(session);
    const tournamentPage = new TournamentPage(page);
    await tournamentPage.navigateToMatchUps();
    const row = page.locator('.tabulator-row', { has: page.locator('.tmx-crowd-badge--trusted') });
    await expect(row.locator('.tmx-live-tag')).toHaveText('Last reported');
    await expect(row.locator('.tmx-live-score')).toHaveText('3-2');

    await page.goto(`/#/tournament/${TOURNAMENT_ID}/event/${seed.eventId}/draw/${seed.drawId}`);
    const cell = page.locator(`.tmx-m[id="${seed.matchUpId}"]`);
    await expect(cell.getByText('Earlier', { exact: true })).toHaveCount(2);
    await expect(cell.getByText('LIVE', { exact: true })).toHaveCount(0);

    const before = relay.connections();
    relay.drop();
    session.currentScore.sets[0].side1Score = 4;
    session.version++;
    session.scoreReceivedAt = new Date().toISOString();
    await expect.poll(() => relay.connections()).toBeGreaterThan(before);
    await expect(cell.getByText('LIVE', { exact: true })).toHaveCount(2, { timeout: 4000 });
    await expect(cell.locator('.tmx-scr').first()).toContainText('4');
    relay.drop();
    session.status = 'cancelled-by-td-finalize';
    await expect(cell.locator('.tmx-crowd-badge')).toHaveCount(0, { timeout: 5000 });
    await expect(cell.getByText('LIVE', { exact: true })).toHaveCount(0);
  });

  test('the scheduled clock and lateness disappear while a provider score is live and return on demotion', async ({
    page,
  }) => {
    await page.clock.setFixedTime(new Date(DATE + 'T10:00:00'));
    await page.evaluate(() => localStorage.setItem('schedule2:cell-layout', 'cards'));
    const seed = await seedScheduledMatchUp(page, { tournamentId: TOURNAMENT_ID, date: DATE, nextDate: NEXT_DATE });
    const session = {
      ...ionSportSession(seed.matchUpId),
      sessionId: 'schedule-feed',
      scoreReceivedAt: new Date(new Date(DATE + 'T10:00:00').getTime() - 16 * 60_000).toISOString(),
      crowdScoredBy: { personId: null, displayName: 'Test Venue', audience: 'provider-feed', verified: false },
    };
    relay.sessions.push(session);
    await expect.poll(() => relay.subscribedTo()).toBe(TOURNAMENT_ID);
    await new TournamentPage(page).navigateToScheduling();
    const card = page.locator('[data-court-order] .spl-grid-cell[data-matchup-id="' + seed.matchUpId + '"]');
    await expect(card.locator('.spl-gc-time')).toContainText('07:45');
    await expect(card.locator('.spl-gc-late')).toBeVisible();
    async function toggleTrust(name: string) {
      await card.locator('.tmx-crowd-badge').click();
      await page.getByRole('button', { name, exact: true }).click();
      await page.getByRole('button', { name: 'Close', exact: true }).last().click();
    }
    await toggleTrust('Promote');
    await expect(card).toHaveAttribute('data-state', 'live');
    await expect(card.locator('.spl-gc-time, .spl-gc-late, [data-late]')).toHaveCount(0);
    await expect(card.locator('.spl-gc-status')).toHaveText('Earlier');
    const strip = page.locator('.spl-active-strip-cell', {
      has: page.locator(`.spl-grid-cell[data-matchup-id="${seed.matchUpId}"]`),
    });
    await expect(strip.locator('.spl-active-strip-state-pill')).toHaveText('Earlier');
    session.version++;
    session.scoreReceivedAt = new Date(DATE + 'T10:00:00').toISOString();
    relay.sendScore({
      matchUpId: seed.matchUpId,
      tournamentId: TOURNAMENT_ID,
      source: 'crowd',
      sessionId: session.sessionId,
      crowdVersion: session.version,
      score: session.currentScore,
      scoreReceivedAt: session.scoreReceivedAt,
    });
    await expect(card.locator('.spl-gc-status')).toHaveText('Live');
    await expect(strip.locator('.spl-active-strip-state-pill')).toHaveText('LIVE');
    await toggleTrust('Demote');
    await expect(card.locator('.spl-gc-time')).toContainText('07:45');
    await expect(card.locator('.spl-gc-late')).toBeVisible();
  });

  test('the open dialog follows an organization feed without promoting it', async ({ page }) => {
    const seed = await seedScheduledMatchUp(page, { tournamentId: TOURNAMENT_ID, date: DATE, nextDate: NEXT_DATE });
    const session = {
      ...ionSportSession(seed.matchUpId),
      sessionId: 'provider-feed-1',
      crowdScoredBy: { personId: null, displayName: 'Venue', audience: 'provider-feed', verified: false },
      currentScore: { sets: [{ setNumber: 1, side1Score: 3, side2Score: 2 }], pointDisplay: ['15', '15'] },
    };
    relay.sessions.push(session);
    await expect.poll(() => relay.subscribedTo(), { timeout: 10_000 }).toBe(TOURNAMENT_ID);
    await page.goto(`/#/tournament/${TOURNAMENT_ID}/event/${seed.eventId}/draw/${seed.drawId}`);
    const cell = page.locator(`.tmx-m[id="${seed.matchUpId}"]`);
    const badge = cell.locator('.tmx-crowd-badge');
    await badge.click();
    const row = page.locator('[data-testid="crowd-trackers-list"] [data-session-id="provider-feed-1"]');
    await expect(row).toContainText('PROVIDER FEED');
    await expect(row).toContainText('3–2 · 15–15');
    await expect(row.getByRole('button', { name: 'Accept' })).toHaveCount(0);
    const promote = row.getByRole('button', { name: 'Promote' });
    await promote.focus();
    session.currentScore.pointDisplay = ['30', '15'];
    session.version++;
    await expect(row).toContainText('3–2 · 30–15', { timeout: 12_000 });
    await expect(promote).toBeFocused();
    expect(session.trusted).toBe(false);
    await expect(badge).not.toHaveClass(/tmx-crowd-badge--trusted/);
    await expect(cell.getByText('LIVE', { exact: true })).toHaveCount(0);
    session.status = 'cancelled-by-inactivity';
    await expect(row).toHaveCount(0, { timeout: 12_000 });
    await page.getByRole('button', { name: 'Close' }).click();
  });

  test('the TD sees the session, promotes it, and follows its score', async ({ page }) => {
    const seed = await seedScheduledMatchUp(page, { tournamentId: TOURNAMENT_ID, date: DATE, nextDate: NEXT_DATE });
    const session = ionSportSession(seed.matchUpId);
    relay.sessions.push(session);
    // Opening the tournament ends with the /live subscription; navigate only after it (see journey 181).
    await expect.poll(() => relay.subscribedTo(), { timeout: 10_000 }).toBe(TOURNAMENT_ID);
    const drawRoute = `/#/tournament/${TOURNAMENT_ID}/event/${seed.eventId}/draw/${seed.drawId}`;
    await page.goto(drawRoute);

    // ── Bracket: the session is visible; its score is not yet trusted ──
    const cell = page.locator(`.tmx-m[id="${seed.matchUpId}"]`);
    const badge = cell.locator('.tmx-crowd-badge');
    const livePill = cell.getByText('LIVE', { exact: true });
    await expect(badge).toHaveText('1', { timeout: 10_000 });
    await expect(badge).not.toHaveClass(/tmx-crowd-badge--trusted/);
    await expect(livePill).toHaveCount(0);

    // ── The badge opens the dialog; Promote the verified provider-attested scorer ──
    await badge.click();
    const row = page.locator(`[data-testid="crowd-trackers-list"] [data-session-id="${SESSION_ID}"]`);
    await expect(row).toBeVisible();
    await expect(row).toContainText('VERIFIED');
    const promote = row.locator('button', { hasText: 'Promote' });
    await expect(promote).toBeEnabled();
    await promote.click();
    await expect(row.locator('button', { hasText: 'Demote' })).toBeVisible();
    await page.getByRole('button', { name: 'Close' }).click();

    // ── Promoted: trusted badge, and the session's score is the live score ──
    const side1 = cell.locator('.tmx-sd[sideNumber="1"] .tmx-scr');
    const side2 = cell.locator('.tmx-sd[sideNumber="2"] .tmx-scr');
    await expect(badge).toHaveClass(/tmx-crowd-badge--trusted/);
    await expect(badge).toContainText('✓');
    await expect(livePill).toHaveCount(2);
    await expect(side1).toContainText('3');
    await expect(side2).toContainText('2');

    // ── The scorer plays on; the promoted feed is polled fast enough to follow ──
    session.currentScore = { sets: [{ setNumber: 1, side1Score: 4, side2Score: 2 }], matchUpStatus: 'IN_PROGRESS' };
    session.updatedAt = '2026-10-24T14:12:00.000Z';
    await expect(side1).toContainText('4', { timeout: 15_000 });

    // ── Schedule: grid cell + Now strip ──
    const tournamentPage = new TournamentPage(page);
    await tournamentPage.navigateToScheduling();
    const gridCell = page.locator(`[data-court-order] .spl-grid-cell[data-matchup-id="${seed.matchUpId}"]`);
    await expect(gridCell).toBeVisible({ timeout: 10_000 });
    await expect(gridCell.locator('.spl-grid-cell__score .tmx-crowd-badge--trusted')).toBeVisible();
    await expect(gridCell.locator('.spl-grid-cell__score .tmx-live-tag')).toHaveText('LIVE');
    await expect(gridCell).toContainText('4-2');
    const stripCell = page.locator('.spl-active-strip-cell', {
      has: page.locator(`.spl-grid-cell[data-matchup-id="${seed.matchUpId}"]`),
    });
    await expect(stripCell.locator('.spl-active-strip-state-pill')).toHaveText('LIVE');
    await expect(stripCell.locator('.tmx-crowd-badge--trusted')).toBeVisible();
  });
});
