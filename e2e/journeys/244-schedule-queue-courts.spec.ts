import {
  seedFeatureFlagInitScript,
  initDevBridge,
  loginAsProviderMember,
  resetState,
  waitForAppReady,
} from '../helpers/dev-bridge';
import { test, expect, type Page } from '@playwright/test';
import { TournamentPage } from '../pages/TournamentPage';
import { todayLocal } from '../helpers/dates';

/**
 * Journey 244 — the Schedule Queue's courts (CA, 27 December 2026).
 *
 * There are no rows in the Queue. A waiting match is given a court (a target court) and takes a row only when it goes
 * on: the first open row after the rows played, live or called on that court today.
 *
 * - **Court** gives a waiting match a target court: the court is written, the row is not, and the card says
 *   "For <court>".
 * - **Call** with no court asks which, and puts the match on with its row and its call in one request.
 * - **Uncall** sends a called match with no score back to Waiting.
 * - **Automatic move**, on a running desk: a free court takes the waiting match for it with the earliest scheduled
 *   time that has come; one whose time has not come stays waiting.
 */

const QUEUE = '.chc-queue';
const PROVIDER_ID = 'e2e-provider-queue';
/** Local noon: the cases' times sit before or after it. */
const PINNED_TIME = '12:00:00';
const column = (key: string) => `${QUEUE} .chc-queue__column[data-column="${key}"]`;
const card = (key: string, matchUpId: string) => `${column(key)} .chc-queue-card[data-match-up-id="${matchUpId}"]`;
const MENU = '.tippy-box';

interface Seeded {
  tournamentId: string;
  ids: string[];
  courts: { courtId: string; courtName: string }[];
}

/**
 * One draw's first round on today: [0] decided on court 1 row 1, [1] called on court 2 row 1, [2] and [3] waiting with
 * no court. `waiting` gives the waiting two a target court (by index) and a time; `provider` scopes the record to a
 * provider so a member of it runs the desk.
 */
async function seed(
  page: Page,
  params: {
    tournamentId: string;
    date: string;
    waiting?: { court?: number; scheduledTime?: string }[];
    provider?: boolean;
  },
): Promise<Seeded> {
  return page.evaluate(
    async ({ tournamentId, date, waiting, providerId }) => {
      await dev.tmx2db.initDB();
      const te = dev.factory.tournamentEngine;
      dev.factory.mocksEngine.generateTournamentRecord({
        setState: true,
        nonRandom: 1,
        tournamentName: 'E2E Queue Courts',
        tournamentAttributes: { tournamentId, startDate: date, endDate: date },
        drawProfiles: [
          {
            eventName: 'Queue Singles',
            drawSize: 8,
            drawType: 'SINGLE_ELIMINATION',
            drawId: 'e2eQueueCourtsDraw',
            outcomes: [{ roundNumber: 1, roundPosition: 1, scoreString: '6-1 6-2', winningSide: 1 }],
          },
        ],
        venueProfiles: [{ courtsCount: 4, venueName: 'Queue Venue' }],
      });
      const courts = te.getVenuesAndCourts().venues[0].courts;
      const roundOne = (te.allTournamentMatchUps({}).matchUps || [])
        .filter((m: any) => m.roundNumber === 1)
        .sort((a: any, b: any) => a.roundPosition - b.roundPosition);
      const place = (index: number, extra: any) => {
        const m = roundOne[index];
        const result = te.addMatchUpScheduleItems({
          matchUpId: m.matchUpId,
          drawId: m.drawId,
          schedule: { scheduledDate: date, ...extra },
        });
        if (result.error) throw new Error(JSON.stringify(result.error));
      };
      const onCourt = (i: number) => ({ courtId: courts[i].courtId, venueId: courts[i].venueId, courtOrder: 1 });
      place(0, onCourt(0));
      place(1, onCourt(1));
      // A target court: the court, no row.
      const targeted = (spec: any = {}) => ({
        ...(spec.scheduledTime && { scheduledTime: spec.scheduledTime }),
        ...(spec.court !== undefined && { courtId: courts[spec.court].courtId, venueId: courts[spec.court].venueId }),
      });
      place(2, targeted(waiting?.[0]));
      place(3, targeted(waiting?.[1]));
      const called = roundOne[1];
      te.setMatchUpCalledAt({ matchUpId: called.matchUpId, drawId: called.drawId, calledAt: new Date().toISOString() });

      const record = te.getTournament().tournamentRecord;
      if (providerId) {
        record.parentOrganisation = { organisationId: providerId, organisationName: 'E2E Provider' };
        te.setState(record);
      }
      await dev.tmx2db.addTournament(record);
      return {
        tournamentId,
        ids: roundOne.map((m: any) => m.matchUpId),
        courts: courts.map((c: any) => ({ courtId: c.courtId, courtName: c.courtName })),
      };
    },
    {
      tournamentId: params.tournamentId,
      date: params.date,
      waiting: params.waiting,
      providerId: params.provider ? PROVIDER_ID : undefined,
    },
  );
}

const scheduleOf = (page: Page, matchUpId: string) =>
  page.evaluate(
    (id) =>
      (dev.factory.competitionEngine.allTournamentMatchUps({}).matchUps || []).find((m: any) => m.matchUpId === id)
        ?.schedule ?? {},
    matchUpId,
  );

async function openQueue(page: Page, tournamentId: string): Promise<void> {
  const tournament = new TournamentPage(page);
  await tournament.goto(tournamentId);
  await tournament.navigateToScheduling();
  await page.locator('.sch2-header button[data-mode="queue"]').click();
  await expect(page.locator(QUEUE)).toBeVisible();
}

test.describe('Journey 244 — Schedule Queue courts', () => {
  let date: string;

  test.beforeEach(async ({ page }) => {
    date = todayLocal();
    await seedFeatureFlagInitScript(page, 'scheduleQueue');
    await page.goto('/');
    await waitForAppReady(page);
    await initDevBridge(page);
    await resetState(page);
    await page.evaluate(() => localStorage.clear());
  });

  test('Court gives a target court with no row; Call with no court asks which and takes a row', async ({ page }) => {
    const s = await seed(page, { tournamentId: 'e2e-queue-courts', date });
    await openQueue(page, s.tournamentId);
    const [, , targeted, unplaced] = s.ids;

    // Court: the menu offers the courts; the court is written and the row is not.
    await page.locator(card('waiting', targeted)).getByRole('button', { name: 'Court' }).click();
    await page.locator(MENU).getByText(s.courts[3].courtName, { exact: true }).click();
    await expect(page.locator(card('waiting', targeted))).toContainText(`For ${s.courts[3].courtName}`);
    const target = await scheduleOf(page, targeted);
    expect(target.courtId).toBe(s.courts[3].courtId);
    expect(target.courtOrder ?? '').toBe('');

    // Call with no court: onto court 1, whose row 1 is played, so the match takes row 2 and is called.
    await page.locator(card('waiting', unplaced)).getByRole('button', { name: 'Call' }).click();
    await page.locator(MENU).getByText(s.courts[0].courtName, { exact: true }).click();
    await expect(page.locator(card('onCourt', unplaced))).toHaveAttribute('data-state', 'called');
    const called = await scheduleOf(page, unplaced);
    expect(called.courtId).toBe(s.courts[0].courtId);
    expect(Number(called.courtOrder)).toBe(2);
    expect(called.calledAt).toBeTruthy();
  });

  test('a court with a match called to it takes no second call (CA, 27 December 2026)', async ({ page }) => {
    // Court 2 holds the called match [1]; [2] waits for court 2, [3] has no court.
    const s = await seed(page, { tournamentId: 'e2e-queue-one-call', date, waiting: [{ court: 1 }, {}] });
    await openQueue(page, s.tournamentId);
    const [, , forBusyCourt, unplaced] = s.ids;

    // No Call on a match whose court already holds one, though it can still be given another court.
    const busyCard = page.locator(card('waiting', forBusyCourt));
    await expect(busyCard.getByRole('button', { name: 'Court' })).toBeVisible();
    await expect(busyCard.getByRole('button', { name: 'Call' })).toHaveCount(0);

    // Call with no court offers only courts holding no match: not court 2.
    await page.locator(card('waiting', unplaced)).getByRole('button', { name: 'Call' }).click();
    const menu = page.locator(MENU);
    await expect(menu.getByText(s.courts[2].courtName, { exact: true })).toBeVisible();
    await expect(menu.getByText(s.courts[1].courtName, { exact: true })).toHaveCount(0);
  });

  test('Uncall sends a called match with no score back to Waiting', async ({ page }) => {
    const s = await seed(page, { tournamentId: 'e2e-queue-uncall', date });
    await openQueue(page, s.tournamentId);
    const calledId = s.ids[1];

    await page.locator(card('onCourt', calledId)).getByRole('button', { name: 'Uncall' }).click();
    await expect(page.locator(card('waiting', calledId))).toBeVisible();
    expect((await scheduleOf(page, calledId)).calledAt ?? null).toBeNull();
    // Its court and row stay: it goes back on there.
    expect(Number((await scheduleOf(page, calledId)).courtOrder)).toBe(1);
  });
});

test.describe('Journey 244 — Schedule Queue automatic move', () => {
  let date: string;

  test.beforeEach(async ({ page }) => {
    date = todayLocal();
    await seedFeatureFlagInitScript(page, 'scheduleQueue');
    // The device clock at local noon, so "due" and "not yet" are facts of the fixture.
    await page.clock.setFixedTime(new Date(`${date}T${PINNED_TIME}`));
    await page.goto('/');
    await waitForAppReady(page);
    await initDevBridge(page);
    await resetState(page);
    await page.evaluate(() => localStorage.clear());
  });

  test('a free court takes its waiting match whose time has come, with a row and a call', async ({ page }) => {
    // Seeded before logging in: the record carries the provider the member belongs to.
    // Both waiting matches are for court 3, free: 11:00 has come at noon, 13:00 has not.
    const s = await seed(page, {
      tournamentId: 'e2e-queue-auto-move',
      date,
      waiting: [
        { court: 2, scheduledTime: '13:00' },
        { court: 2, scheduledTime: '11:00' },
      ],
      provider: true,
    });
    const court = s.courts[2];
    const [, , notYet, due] = s.ids;
    await loginAsProviderMember(page, PROVIDER_ID);
    // Client-only run: no server to answer a server-first call.
    await page.evaluate(() => {
      dev.env.serverFirst = false;
    });
    await openQueue(page, s.tournamentId);

    await expect(page.locator(card('onCourt', due))).toHaveAttribute('data-state', 'called');
    const moved = await scheduleOf(page, due);
    expect(moved.courtId).toBe(court.courtId);
    expect(Number(moved.courtOrder)).toBe(1);
    expect(moved.calledAt).toBeTruthy();
    // 13:00 has not come: it stays waiting, and nothing else went on the court.
    await expect(page.locator(card('waiting', notYet))).toBeVisible();
    expect((await scheduleOf(page, notYet)).calledAt ?? null).toBeNull();
  });
});
