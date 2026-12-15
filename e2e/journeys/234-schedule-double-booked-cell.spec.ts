import { initDevBridge, resetState, waitForAppReady } from '../helpers/dev-bridge';
import { test, expect, type Page } from '@playwright/test';
import { TournamentPage } from '../pages/TournamentPage';
import { todayLocal } from '../helpers/dates';

/**
 * Journey 234 — a double-booked slot's cell says so.
 *
 * The grid draws one matchUp per slot (court × courtOrder). Its cells were annotated by a `proConflicts` run over
 * the cells alone, which never saw the second matchUp in a double-booked slot: the slot's cell carried no
 * double-booking (or, with a shared player, a participant conflict) while the court header, fed by the date's run
 * over every placed matchUp, reported the double-booking. The cells now take their annotation from that same run.
 * (Mentat planning/TMX_SCHEDULE_GRID_INCREMENTAL_RENDER.md, Phase 0.2.)
 *
 * Four different players, so nothing but the court can conflict: before the change the cell had no decoration at
 * all, and this journey fails. A third matchUp on another court is the control: it must stay undecorated.
 */

const DATE = todayLocal();

/** Cells ON THE COURT GRID (the `[data-court-order]` wrapper only the grid draws; the Now strip has its own copy). */
const gridCell = (matchUpId: string) => `[data-court-order][data-matchup-id="${matchUpId}"] .spl-grid-cell`;
const slotCell = (courtId: string, courtOrder: number) =>
  `[data-court-id="${courtId}"][data-court-order="${courtOrder}"] .spl-grid-cell`;

interface Seed {
  tournamentId: string;
  doubleBookedCourtId: string;
  controlMatchUpId: string;
  issueTypes: string[];
}

async function seedDoubleBooking(page: Page, tournamentId: string): Promise<Seed> {
  return page.evaluate(
    async ({ date, tournamentId }) => {
      await dev.tmx2db.initDB();
      const te = dev.factory.tournamentEngine;
      const ce = dev.factory.competitionEngine;
      dev.factory.mocksEngine.generateTournamentRecord({
        setState: true,
        nonRandom: 1,
        tournamentName: 'E2E Double Booking',
        tournamentAttributes: { tournamentId, startDate: date, endDate: date },
        drawProfiles: [{ eventName: 'DB Singles', drawSize: 8, drawType: 'SINGLE_ELIMINATION' }],
        venueProfiles: [{ courtsCount: 3, venueName: 'DB Venue' }],
      });
      const courts = te.getVenuesAndCourts().venues[0].courts;
      const firstRound = (ce.allTournamentMatchUps({}).matchUps || []).filter(
        (m: any) => m.roundNumber === 1 && (m.sides || []).filter((s: any) => s.participantId).length === 2,
      );
      if (firstRound.length < 3) throw new Error('seed produced fewer than three playable first-round matchUps');
      const [a, b, control] = firstRound;
      const place = (m: any, court: any, courtOrder: number) => {
        const result = te.addMatchUpScheduleItems({
          matchUpId: m.matchUpId,
          drawId: m.drawId,
          schedule: {
            scheduledDate: date,
            courtId: court.courtId,
            venueId: court.venueId,
            courtOrder,
            scheduledTime: '09:00',
          },
        });
        if (result.error) throw new Error(`placing ${m.matchUpId}: ${JSON.stringify(result.error)}`);
      };
      place(a, courts[0], 1);
      place(b, courts[0], 1);
      place(control, courts[1], 1);

      const rec = te.getTournament().tournamentRecord;
      await dev.tmx2db.addTournament(rec);

      // The premise: the factory reports this as a court double-booking, or the assertions below are vacuous.
      const { matchUps } = ce.allCompetitionMatchUps({ matchUpFilters: { scheduledDate: date }, inContext: true });
      const result = ce.proConflicts({ matchUps });
      const issues = [
        ...(Object.values(result?.rowIssues ?? {}) as any[]).flat(),
        ...(Object.values(result?.courtIssues ?? {}) as any[]).flat(),
      ].filter(Boolean);
      return {
        tournamentId: rec.tournamentId as string,
        doubleBookedCourtId: courts[0].courtId as string,
        controlMatchUpId: control.matchUpId as string,
        issueTypes: [...new Set(issues.map((issue: any) => issue.issueType))] as string[],
      };
    },
    { date: DATE, tournamentId },
  );
}

test.describe('Journey 234 — a double-booked slot is decorated as a double-booking', () => {
  test.beforeEach(async ({ page }) => {
    await page.goto('/');
    await waitForAppReady(page);
    await initDevBridge(page);
    await resetState(page);
    await page.evaluate(() => localStorage.clear());
  });

  test('the slot holding two matchUps carries the court double-booking; a clean slot carries nothing', async ({
    page,
  }) => {
    const seed = await seedDoubleBooking(page, 'e2e-double-booking');
    expect(seed.issueTypes, 'the seed must produce a court double-booking').toContain('courtDoubleBooking');

    const tournament = new TournamentPage(page);
    await tournament.goto(seed.tournamentId);
    await tournament.navigateToScheduling();

    const slot = page.locator(slotCell(seed.doubleBookedCourtId, 1));
    await expect(slot).toHaveCount(1);
    await expect(slot).toHaveClass(/spl-cell--double-booking/);

    const control = page.locator(gridCell(seed.controlMatchUpId));
    await expect(control).toHaveCount(1);
    await expect(control).not.toHaveClass(/spl-cell--(conflict|error|warning|issue|double-booking)/);
  });
});
