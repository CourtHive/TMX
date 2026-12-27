import { initDevBridge, resetState, waitForAppReady } from '../helpers/dev-bridge';
import { test, expect, type Page } from '@playwright/test';
import { TournamentPage } from '../pages/TournamentPage';
import { todayLocal } from '../helpers/dates';

/**
 * Journey 245 — the Grid's "Call to court" while the court's Now slot is held (CA, 27 December 2026).
 *
 * "In the grid multiple can be placed on court on different grid lines, but we should not allow another 'calledAt' to
 * be added while there is still a matchUp in the NOW strip."
 *
 * One court, three matches in rows 1 to 3, today. With row 1 called, row 2's Call to court is shown but disabled and
 * says why, and nothing is written. With row 1 finished instead, row 2 can be called.
 */

const MATCHUP_PANEL = '[data-cell-panel="matchUp"]';
const gridCell = (matchUpId: string) => `[data-court-order][data-matchup-id="${matchUpId}"] .spl-grid-cell`;

async function seed(page: Page, rowOne: 'called' | 'finished'): Promise<{ tournamentId: string; ids: string[] }> {
  return page.evaluate(
    async ({ date, rowOne }) => {
      await dev.tmx2db.initDB();
      const engine = dev.factory.tournamentEngine;
      const tournamentId = `e2e-grid-call-${rowOne}`;
      dev.factory.mocksEngine.generateTournamentRecord({
        nonRandom: 1,
        setState: true,
        tournamentName: 'E2E Grid Call',
        tournamentAttributes: { tournamentId, startDate: date, endDate: date },
        drawProfiles: [{ eventName: 'Singles', drawSize: 8, drawType: 'SINGLE_ELIMINATION' }],
        venueProfiles: [{ courtsCount: 1, venueName: 'Call Venue' }],
      });
      const round1 = (dev.factory.competitionEngine.allTournamentMatchUps({}).matchUps || [])
        .filter((m: any) => m.roundNumber === 1 && m.matchUpStatus !== 'BYE')
        .slice(0, 3);
      const court = engine.getVenuesAndCourts().venues[0].courts[0];
      round1.forEach((m: any, index: number) => {
        const result = engine.addMatchUpScheduleItems({
          matchUpId: m.matchUpId,
          drawId: m.drawId,
          schedule: { scheduledDate: date, venueId: court.venueId, courtId: court.courtId, courtOrder: index + 1 },
        });
        if (result.error) throw new Error(JSON.stringify(result.error));
      });
      const [first] = round1;
      if (rowOne === 'called') {
        engine.setMatchUpCalledAt({
          matchUpId: first.matchUpId,
          drawId: first.drawId,
          calledAt: new Date().toISOString(),
        });
      } else {
        const sets = engine.parseScoreString({ scoreString: '6-1 6-1' });
        const result = engine.setMatchUpStatus({
          matchUpId: first.matchUpId,
          drawId: first.drawId,
          outcome: { matchUpStatus: 'COMPLETED', winningSide: 1, score: { sets } },
        });
        if (result.error) throw new Error(JSON.stringify(result.error));
      }
      await dev.tmx2db.addTournament(engine.getTournament().tournamentRecord);
      return { tournamentId, ids: round1.map((m: any) => m.matchUpId) };
    },
    { date: todayLocal(), rowOne },
  );
}

const calledAtOf = (page: Page, matchUpId: string) =>
  page.evaluate(
    (id) =>
      (dev.factory.competitionEngine.allTournamentMatchUps({}).matchUps || []).find((m: any) => m.matchUpId === id)
        ?.schedule?.calledAt ?? null,
    matchUpId,
  );

async function openGrid(page: Page, tournamentId: string, firstCell: string): Promise<void> {
  const tournament = new TournamentPage(page);
  await tournament.goto(tournamentId);
  await tournament.navigateToScheduling();
  await page.locator(gridCell(firstCell)).waitFor({ state: 'visible', timeout: 15_000 });
}

test.describe('Journey 245 — Grid Call to court and the Now slot', () => {
  test.beforeEach(async ({ page }) => {
    await page.goto('/');
    await waitForAppReady(page);
    await initDevBridge(page);
    await resetState(page);
  });

  test('a court with a called match in its Now slot takes no second call', async ({ page }) => {
    const s = await seed(page, 'called');
    await openGrid(page, s.tournamentId, s.ids[1]);

    await page.locator(gridCell(s.ids[1])).click();
    const call = page.locator(MATCHUP_PANEL).getByRole('button', { name: /Call to court/ });
    await expect(call).toBeVisible();
    await expect(call).toBeDisabled();
    await expect(call).toHaveAttribute('title', /has a match in its Now slot/);
    // Placing several matches on the court is fine; only the call is held back.
    expect(await calledAtOf(page, s.ids[1])).toBeNull();
  });

  test('once the Now slot is clear, the next row can be called', async ({ page }) => {
    const s = await seed(page, 'finished');
    await openGrid(page, s.tournamentId, s.ids[1]);

    await page.locator(gridCell(s.ids[1])).click();
    const call = page.locator(MATCHUP_PANEL).getByRole('button', { name: 'Call to court' });
    await expect(call).toBeEnabled();
    await call.click();
    await expect.poll(() => calledAtOf(page, s.ids[1])).not.toBeNull();
  });
});
