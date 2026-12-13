import { test, expect, type Page } from '@playwright/test';
import { initDevBridge, loginAsProviderMember, resetState, waitForAppReady } from '../helpers/dev-bridge';
import { createMutationCollector } from '../helpers/mutation-collector';
import { todayLocal } from '../helpers/dates';
import { TournamentPage } from '../pages/TournamentPage';

/**
 * Journey 230 — a refused auto-call is not sent again on every refresh.
 *
 * Reported from production on Battle of Boca (2026-12-12/13): 31 matchUps were called twice under a second apart.
 * The auto-call pass runs on every Now-strip refresh and plans from the local engine. The refresh a call's own
 * answer runs saw the court still free whenever that answer was not a success, and sent the call again, and again
 * on every refresh after: against a refusing server, a loop at network pace; against a refusing local engine, a
 * loop with nothing between its turns. `autoCallInFlight.ts` withholds a call while it is in flight and for a
 * minute after it is answered.
 *
 * The in-flight half (a refresh BEFORE the server answers) is pinned by `autoCallInFlight.test.ts`, not here: a
 * server-first command waits for a socket connection, and these journeys run without CFS (journeys 71, 127, 129
 * and 145 say the same of serverFirst). This journey keeps execution local and makes the engine refuse the call
 * with a dev parameter override, so the refusal half runs end to end through the real strip, pass and dispatch.
 */

const PINNED_TIME = '12:00:00';
const STRIP = '.spl-active-strip';
const PROVIDER_ID = 'e2e-provider-1';
const CALLED_AT = 'setMatchUpCalledAt';

/** One court, one pending R1 matchUp placed on it today with no time: due now. */
async function seedOneDue(page: Page, date: string): Promise<{ tournamentId: string; matchUpId: string }> {
  return page.evaluate(
    async ({ date, providerId }) => {
      await dev.tmx2db.initDB();
      const { tournamentRecord } = dev.factory.mocksEngine.generateTournamentRecord({
        nonRandom: 1,
        setState: true,
        tournamentName: 'E2E Auto Call Once',
        tournamentAttributes: { tournamentId: 'e2e-auto-call-once', startDate: date, endDate: date },
        participantsProfile: { scaledParticipantsCount: 16 },
        drawProfiles: [{ eventName: 'Singles', drawSize: 8, drawType: 'SINGLE_ELIMINATION' }],
        venueProfiles: [{ courtsCount: 1, venueName: 'Once Venue' }],
      });
      const court = dev.factory.tournamentEngine.getVenuesAndCourts().venues[0].courts[0];
      const match = (dev.factory.competitionEngine.allTournamentMatchUps({}).matchUps || []).find(
        (m: any) =>
          m.matchUpStatus !== 'BYE' &&
          (m.sides || []).filter((s: any) => s.participantId || s.participant?.participantId).length === 2,
      );
      dev.factory.tournamentEngine.addMatchUpScheduleItems({
        matchUpId: match.matchUpId,
        drawId: match.drawId,
        schedule: { scheduledDate: date, venueId: court.venueId, courtId: court.courtId, courtOrder: 1 },
      });
      const rec = dev.factory.tournamentEngine.getTournament().tournamentRecord;
      // provider-scoped, so this desk auto-calls (isRunningDesk); see journey 61
      rec.parentOrganisation = {
        organisationId: providerId,
        organisationName: 'E2E Provider',
        organisationAbbreviation: 'E2EP',
      };
      dev.factory.tournamentEngine.setState(rec);
      await dev.tmx2db.addTournament(rec);
      return { tournamentId: tournamentRecord.tournamentId as string, matchUpId: match.matchUpId as string };
    },
    { date, providerId: PROVIDER_ID },
  );
}

test.describe('Journey 230 — a refused auto-call is not resent on every refresh', () => {
  let date: string;

  test.beforeEach(async ({ page }) => {
    date = todayLocal();
    await page.clock.setFixedTime(new Date(`${date}T${PINNED_TIME}`));
    await page.goto('/');
    await waitForAppReady(page);
    await initDevBridge(page);
    await resetState(page);
    await page.evaluate(() => localStorage.clear());
  });

  test.afterEach(async ({ page }) => {
    await page.evaluate(() => {
      (dev as any).params = undefined;
      dev.setCompetitionClock();
    });
  });

  test('the engine refuses the call: it is tried once, through further refreshes', async ({ page }) => {
    const seed = await seedOneDue(page, date);
    const collector = createMutationCollector(page);
    const tournament = new TournamentPage(page);
    await tournament.goto(seed.tournamentId);
    await loginAsProviderMember(page, PROVIDER_ID);
    await page.evaluate(() => {
      dev.env.serverFirst = false;
      // every setMatchUpCalledAt names a draw that does not exist: the local engine refuses it
      (dev as any).params = { setMatchUpCalledAt: { drawId: 'e2e-no-such-draw' } };
    });

    await tournament.navigateToScheduling();
    await page.waitForSelector(STRIP, { timeout: 10_000 });
    await collector.waitForMethod(CALLED_AT, 10_000);

    // the refusal's own refresh, then more: each moves the competition clock, which refreshes the strip at once
    const base = new Date(`${date}T${PINNED_TIME}`).getTime();
    for (let i = 1; i <= 5; i++) {
      await page.evaluate((ms) => dev.setCompetitionClock({ nowMs: () => ms }), base + i * 1_000);
      await page.waitForTimeout(200);
    }
    await page.waitForTimeout(1_000);

    const attempts = collector
      .getMutations()
      .filter((entry) => entry.methods.some((method) => method.method === CALLED_AT));
    expect(attempts).toHaveLength(1);
    // and the engine was left as it was: the court's match is still not called
    const calledAt = await page.evaluate(
      (id) =>
        dev.factory.tournamentEngine.allTournamentMatchUps({ matchUpFilters: { matchUpIds: [id] } }).matchUps[0]
          ?.schedule?.calledAt,
      seed.matchUpId,
    );
    expect(calledAt).toBeUndefined();
    collector.detach();
  });
});
