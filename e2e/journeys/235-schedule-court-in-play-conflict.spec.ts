import { initDevBridge, resetState, waitForAppReady } from '../helpers/dev-bridge';
import { test, expect, type Page } from '@playwright/test';
import { TournamentPage } from '../pages/TournamentPage';
import { todayLocal } from '../helpers/dates';

/**
 * Journey 235 — two matchUps live on one court are a conflict, and the issues say so.
 *
 * A court plays one matchUp at a time. competition-factory's `proConflicts` reports two or more live matchUps on one
 * court and date (IN_PROGRESS, or scored with no winner) as `courtInPlayConflict`, whatever their rows: here court 1,
 * rows 1 and 2. Each cell takes the conflict ring, live or not, and the Issues popover words the issue instead of
 * printing its type. A third live matchUp alone on another court is the control: it carries nothing.
 */

const DATE = todayLocal();
const ISSUES_BUTTON = 'button:has(i.fa-triangle-exclamation)';
const ISSUE_ROW = '[data-issue-match-up-id]';

/** Cells ON THE COURT GRID (the `[data-court-order]` wrapper only the grid draws; the Now strip has its own copy). */
const gridCell = (matchUpId: string) => `[data-court-order][data-matchup-id="${matchUpId}"] .spl-grid-cell`;

interface Seed {
  tournamentId: string;
  liveMatchUpIds: string[];
  controlMatchUpId: string;
  issueTypes: string[];
}

async function seedTwoLiveOnOneCourt(page: Page, tournamentId: string): Promise<Seed> {
  return page.evaluate(
    async ({ date, tournamentId }) => {
      await dev.tmx2db.initDB();
      const te = dev.factory.tournamentEngine;
      const ce = dev.factory.competitionEngine;
      dev.factory.mocksEngine.generateTournamentRecord({
        setState: true,
        nonRandom: 1,
        tournamentName: 'E2E Court In Play',
        tournamentAttributes: { tournamentId, startDate: date, endDate: date },
        drawProfiles: [{ eventName: 'CIP Singles', drawSize: 8, drawType: 'SINGLE_ELIMINATION' }],
        venueProfiles: [{ courtsCount: 3, venueName: 'CIP Venue' }],
      });
      const courts = te.getVenuesAndCourts().venues[0].courts;
      const firstRound = (ce.allTournamentMatchUps({}).matchUps || []).filter(
        (m: any) => m.roundNumber === 1 && (m.sides || []).filter((s: any) => s.participantId).length === 2,
      );
      if (firstRound.length < 3) throw new Error('seed produced fewer than three playable first-round matchUps');
      const [a, b, control] = firstRound;
      const place = (m: any, court: any, courtOrder: number, scheduledTime: string) => {
        const result = te.addMatchUpScheduleItems({
          matchUpId: m.matchUpId,
          drawId: m.drawId,
          schedule: { scheduledDate: date, courtId: court.courtId, venueId: court.venueId, courtOrder, scheduledTime },
        });
        if (result.error) throw new Error(`placing ${m.matchUpId}: ${JSON.stringify(result.error)}`);
      };
      place(a, courts[0], 1, '09:00');
      place(b, courts[0], 2, '11:00');
      place(control, courts[1], 1, '09:00');
      for (const m of [a, b, control]) {
        const result = te.setMatchUpStatus({
          matchUpId: m.matchUpId,
          drawId: m.drawId,
          outcome: { matchUpStatus: 'IN_PROGRESS' },
        });
        if (result.error) throw new Error(`starting ${m.matchUpId}: ${JSON.stringify(result.error)}`);
      }

      const rec = te.getTournament().tournamentRecord;
      await dev.tmx2db.addTournament(rec);

      // The premise: the factory reports the court in play twice, or the assertions below are vacuous.
      const { matchUps } = ce.allCompetitionMatchUps({
        matchUpFilters: { scheduledDate: date },
        nextMatchUps: true,
        inContext: true,
      });
      const result = ce.proConflicts({ matchUps });
      const issues = [
        ...(Object.values(result?.rowIssues ?? {}) as any[]).flat(),
        ...(Object.values(result?.courtIssues ?? {}) as any[]).flat(),
      ].filter(Boolean);
      return {
        tournamentId: rec.tournamentId as string,
        liveMatchUpIds: [a.matchUpId, b.matchUpId] as string[],
        controlMatchUpId: control.matchUpId as string,
        issueTypes: [...new Set(issues.map((issue: any) => issue.issueType))] as string[],
      };
    },
    { date: DATE, tournamentId },
  );
}

test.describe('Journey 235 — two matchUps live on one court', () => {
  test.beforeEach(async ({ page }) => {
    await page.goto('/');
    await waitForAppReady(page);
    await initDevBridge(page);
    await resetState(page);
    await page.evaluate(() => localStorage.clear());
  });

  test('both cells carry the conflict, the issue is worded, and a lone live matchUp carries nothing', async ({
    page,
  }) => {
    const seed = await seedTwoLiveOnOneCourt(page, 'e2e-court-in-play');
    expect(seed.issueTypes, 'the seed must produce a court in play twice').toEqual(['courtInPlayConflict']);

    const tournament = new TournamentPage(page);
    await tournament.goto(seed.tournamentId);
    await tournament.navigateToScheduling();

    for (const matchUpId of seed.liveMatchUpIds) {
      const cell = page.locator(gridCell(matchUpId));
      await expect(cell).toHaveCount(1);
      await expect(cell).toHaveClass(/spl-cell--conflict/);
    }
    const control = page.locator(gridCell(seed.controlMatchUpId));
    await expect(control).toHaveCount(1);
    await expect(control).not.toHaveClass(/spl-cell--(conflict|error|warning|issue|double-booking)/);

    const issues = page.locator(ISSUES_BUTTON);
    await expect(issues).toBeVisible({ timeout: 8_000 });
    await issues.click();
    const rows = page.locator(ISSUE_ROW);
    await expect(rows.first()).toBeVisible({ timeout: 5_000 });
    await expect(rows.filter({ hasText: 'Live on one court at the same time' }).first()).toBeVisible();
    await expect(rows.filter({ hasText: 'courtInPlayConflict' })).toHaveCount(0);
  });
});
