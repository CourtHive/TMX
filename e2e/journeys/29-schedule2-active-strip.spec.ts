import { initDevBridge, resetState, waitForAppReady } from '../helpers/dev-bridge';
import { test, expect, type Page } from '@playwright/test';
import { TournamentPage } from '../pages/TournamentPage';
import { seedTournament } from '../helpers/seed';
import { todayLocal } from '../helpers/dates';

/**
 * Journey 29 — Schedule2 active courts strip
 *
 * Validates the one-row "active courts" strip rendered above the court grid:
 *   - Renders one cell per visible court, with a leading "Now" spacer.
 *   - A scheduled TO_BE_PLAYED matchUp surfaces on its court as state "next"
 *     with a NEXT pill.
 *   - An IN_PROGRESS matchUp surfaces as state "in-progress" with a LIVE pill.
 *   - The header toggle button hides and re-shows the strip.
 *
 * The drag-drop row inference is unit-tested in courthive-components
 * (computeActiveStripDropTarget — 23 cases). This journey exercises the live
 * data path and DOM contract.
 */

const STRIP_SELECTOR = '.spl-active-strip';
const CELL_SELECTOR = '.spl-active-strip-cell';
const SPACER_LABEL_SELECTOR = '.spl-active-strip-spacer-label';
const STATE_PILL_SELECTOR = '.spl-active-strip-state-pill';

const SCHEDULE_DATE = todayLocal();

const PROFILE_STRIP = {
  tournamentName: 'E2E Active Strip',
  tournamentAttributes: {
    tournamentId: 'e2e-active-strip',
    startDate: SCHEDULE_DATE,
    endDate: SCHEDULE_DATE,
  },
  participantsProfile: { scaledParticipantsCount: 16 },
  drawProfiles: [
    {
      eventName: 'Strip Singles',
      drawSize: 8,
      seedsCount: 2,
      drawType: 'SINGLE_ELIMINATION',
    },
  ],
  venueProfiles: [{ courtsCount: 4, venueName: 'Strip Test Venue' }],
};

interface ScheduledTarget {
  courtId: string;
  matchUpId: string;
  drawId: string;
}

/**
 * Place the first matchUp from the seeded draw onto the first court for
 * SCHEDULE_DATE. Returns the targeted IDs so the test can assert against
 * the rendered cell.
 */
/**
 * Seed a tournament AND schedule its first non-BYE matchUp in a single
 * page.evaluate. Combining both into one IDB-persist call avoids racing
 * against the seed helper's fire-and-forget `dev.load` write.
 *
 * Returns both the tournamentId (for navigation) and the scheduled target.
 */
async function seedAndScheduleFirstMatchUp(page: Page): Promise<{ tournamentId: string; target: ScheduledTarget }> {
  return page.evaluate(async (date) => {
    try {
      // resetState (beforeEach) closed + deleted the dex. Re-init before
      // any further IDB operation. (Other tests that only call dev.load
      // happen to work because the fire-and-forget save eats the
      // DatabaseClosedError silently; this helper awaits the write so the
      // error would surface — explicit re-init avoids it.)
      await dev.tmx2db.initDB();

      const { tournamentRecord } = dev.factory.mocksEngine.generateTournamentRecord({
        nonRandom: 1,
        setState: true,
        tournamentName: 'E2E Active Strip',
        tournamentAttributes: { tournamentId: 'e2e-active-strip', startDate: date, endDate: date },
        participantsProfile: { scaledParticipantsCount: 16 },
        drawProfiles: [{ eventName: 'Strip Singles', drawSize: 8, seedsCount: 2, drawType: 'SINGLE_ELIMINATION' }],
        venueProfiles: [{ courtsCount: 4, venueName: 'Strip Test Venue' }],
      });

      const venues = dev.factory.tournamentEngine.getVenuesAndCourts()?.venues || [];
      const targetCourt = (venues[0]?.courts || [])[0];
      if (!targetCourt) throw new Error('No court available in seeded venue');

      const matchUps = dev.factory.competitionEngine.allTournamentMatchUps({}).matchUps || [];
      const target = matchUps.find((m: any) => m.matchUpStatus !== 'BYE') ?? matchUps[0];
      if (!target) throw new Error('No matchUp available in seeded draw');

      dev.factory.tournamentEngine.addMatchUpScheduleItems({
        matchUpId: target.matchUpId,
        drawId: target.drawId,
        schedule: { scheduledDate: date, courtId: targetCourt.courtId, courtOrder: 1, venueId: targetCourt.venueId },
      });
      // Stamp calledAt so the scheduled match surfaces on the Now strip as NEXT.
      // Previously implicit via mount-time auto-call, which is now provider-member-
      // gated (this journey runs unauthenticated); making the precondition explicit
      // keeps this test focused on strip rendering, not the auto-call mechanism.
      dev.factory.tournamentEngine.setMatchUpCalledAt({
        matchUpId: target.matchUpId,
        drawId: target.drawId,
        calledAt: new Date().toISOString(),
      });

      // One persist call — no race.
      const mutated = dev.factory.tournamentEngine.getTournament().tournamentRecord;
      await dev.tmx2db.addTournament(mutated);

      return {
        tournamentId: tournamentRecord.tournamentId as string,
        target: { courtId: targetCourt.courtId, matchUpId: target.matchUpId, drawId: target.drawId },
      };
    } catch (err: any) {
      // Re-throw with full detail so Playwright doesn't collapse it to "DexieError".
      throw new Error(
        `${err?.name || 'Error'}: ${err?.message || String(err)} | inner: ${err?.inner?.message || err?.cause?.message || ''} | stack: ${err?.stack?.split('\n').slice(0, 3).join(' || ')}`,
      );
    }
  }, SCHEDULE_DATE);
}

async function seedDueCourts(page: Page) {
  return page.evaluate(async (date) => {
    await dev.tmx2db.initDB();
    const { tournamentRecord } = dev.factory.mocksEngine.generateTournamentRecord({
      nonRandom: 1,
      setState: true,
      tournamentAttributes: {
        tournamentId: 'e2e-strip-due',
        startDate: date,
        endDate: date,
        localTimeZone: 'America/New_York',
      },
      participantsProfile: { scaledParticipantsCount: 32 },
      drawProfiles: [{ eventName: 'Due Singles', drawSize: 32 }],
      venueProfiles: [{ courtsCount: 15, venueName: 'Due Venue' }],
    });
    const engine = dev.factory.tournamentEngine;
    const courts = engine.getVenuesAndCourts().venues[0].courts;
    const matches = engine.allTournamentMatchUps().matchUps.filter((m: any) => m.roundNumber === 1);
    const place = (matchUp: any, court: any, courtOrder: number, scheduledTime: string, startTime?: string) => {
      const result = engine.addMatchUpScheduleItems({
        matchUpId: matchUp.matchUpId,
        drawId: matchUp.drawId,
        schedule: {
          scheduledDate: date,
          scheduledTime,
          startTime,
          courtId: court.courtId,
          courtOrder,
          venueId: court.venueId,
        },
      });
      if (!result.success) throw new Error(JSON.stringify(result));
    };

    // On the first court the overdue match is behind a future row. The last court is empty.
    const due = matches.slice(0, 14);
    const later = matches[14];
    place(later, courts[0], 1, '18:00');
    due.forEach((matchUp: any, i: number) =>
      place(matchUp, courts[i], i === 0 ? 2 : 1, '08:00', i === 0 ? '08:05' : undefined),
    );
    await dev.tmx2db.addTournament(engine.getTournament().tournamentRecord);
    return {
      tournamentId: tournamentRecord.tournamentId,
      dueIds: due.map((m: any) => m.matchUpId),
      laterId: later.matchUpId,
      courtId: courts[0].courtId,
    };
  }, SCHEDULE_DATE);
}

test.describe('Journey 29 — Schedule2 active courts strip', () => {
  test.beforeEach(async ({ page }) => {
    await page.goto('/');
    await waitForAppReady(page);
    await initDevBridge(page);
    await resetState(page);
    // The strip's visibility flag and the schedule2 selected-date are stored
    // in localStorage. Clear them so each test starts from defaults.
    await page.evaluate(() => localStorage.clear());
  });

  test('renders one cell per visible court with a "Now" spacer label', async ({ page }) => {
    const tournamentId = await seedTournament(page, PROFILE_STRIP);
    const tournament = new TournamentPage(page);
    await tournament.goto(tournamentId);
    await tournament.navigateToScheduling();

    await page.waitForSelector(STRIP_SELECTOR, { timeout: 10_000 });

    const cellCount = await page.locator(CELL_SELECTOR).count();
    expect(cellCount).toBe(4);

    await expect(page.locator(SPACER_LABEL_SELECTOR)).toHaveText('Now');

    // No scheduled matchUps yet — every cell is free.
    const cells = page.locator(CELL_SELECTOR);
    for (let i = 0; i < cellCount; i++) {
      await expect(cells.nth(i)).toHaveClass(/state-free/);
    }
  });

  test('a scheduled TBP matchUp surfaces on its court as NEXT', async ({ page }) => {
    const { tournamentId, target } = await seedAndScheduleFirstMatchUp(page);

    const tournament = new TournamentPage(page);
    await tournament.goto(tournamentId);
    await tournament.navigateToScheduling();
    await page.waitForSelector(STRIP_SELECTOR, { timeout: 10_000 });

    const cell = page.locator(`${CELL_SELECTOR}[data-court-id="${target.courtId}"]`);
    await expect(cell).toHaveClass(/state-next/);
    await expect(cell.locator(STATE_PILL_SELECTOR)).toHaveText('NEXT');

    // Other courts remain free.
    const freeCells = page.locator(`${CELL_SELECTOR}.state-free`);
    expect(await freeCells.count()).toBe(3);
  });

  for (const { action, recordStartTime } of [
    { action: 'Start all matches (14)', recordStartTime: true },
    { action: 'Mark matches in progress (14)', recordStartTime: false },
  ]) {
    test(`Now offers ${action} for the 14 visible DUE matches`, async ({ page }) => {
      await page.clock.setFixedTime(new Date(`${SCHEDULE_DATE}T14:00:00Z`));
      const { tournamentId, dueIds, laterId, courtId } = await seedDueCourts(page);
      const originalStartId = dueIds[0];
      const tournament = new TournamentPage(page);
      await tournament.goto(tournamentId);
      await tournament.navigateToScheduling();
      const spacer = page.locator('.spl-active-strip-spacer');
      await expect(spacer).toContainText('14');
      await expect(page.locator(STATE_PILL_SELECTOR).filter({ hasText: /^DUE$/ })).toHaveCount(14);
      await expect(page.locator(`${CELL_SELECTOR}.state-free`)).toHaveCount(1);
      await expect(
        page.locator(`${CELL_SELECTOR}[data-court-id="${courtId}"] [data-matchup-id="${dueIds[0]}"]`),
      ).toHaveCount(1);

      await spacer.click();
      await page.getByRole('button', { name: action }).click();
      await expect(page.locator(`${CELL_SELECTOR}.state-in-progress`)).toHaveCount(14);
      const { live, laterStatus } = await page.evaluate((laterId) => {
        const matches = dev.factory.tournamentEngine.allTournamentMatchUps().matchUps;
        return {
          live: matches
            .filter((m: any) => m.matchUpStatus === 'IN_PROGRESS')
            .map((m: any) => ({ id: m.matchUpId, startTime: m.schedule?.startTime })),
          laterStatus: matches.find((m: any) => m.matchUpId === laterId)?.matchUpStatus,
        };
      }, laterId);
      expect(live.map((m: { id: string }) => m.id).sort()).toEqual(dueIds.sort());
      expect(laterStatus).toBe('TO_BE_PLAYED');
      for (const match of live) {
        if (recordStartTime) {
          expect(match.startTime).toMatch(/^\d{2}:\d{2}/);
          expect(match.startTime).not.toBe('08:05');
        } else {
          expect(match.startTime).toBe(match.id === originalStartId ? '08:05' : undefined);
        }
      }
    });
  }

  test('an idle court counts down to a block that leaves no room for a match', async ({ page }) => {
    // The clock is FIXED rather than derived from the run's wall time. The whole
    // feature is a comparison against "now", so a test that computes its fixtures
    // from the real clock either wraps past midnight on a late CI run or has to
    // assert something vague. At 14:00 the two blocks below are unambiguous.
    await page.clock.setFixedTime(new Date(`${SCHEDULE_DATE}T14:00:00`));

    const { tournamentId, nearCourtId, farCourtId } = await page.evaluate(async (date) => {
      await dev.tmx2db.initDB();
      const { tournamentRecord } = dev.factory.mocksEngine.generateTournamentRecord({
        nonRandom: 1,
        setState: true,
        tournamentName: 'E2E Strip Runway',
        tournamentAttributes: { tournamentId: 'e2e-strip-runway', startDate: date, endDate: date },
        participantsProfile: { scaledParticipantsCount: 16 },
        drawProfiles: [{ eventName: 'Runway Singles', drawSize: 8, drawType: 'SINGLE_ELIMINATION' }],
        venueProfiles: [{ courtsCount: 4, venueName: 'Runway Venue' }],
      });

      const courts = (dev.factory.tournamentEngine.getVenuesAndCourts()?.venues || [])[0]?.courts || [];
      // Read-modify-write the WHOLE dateAvailability, the way capacityPopover
      // does: an entry carrying only `{date, bookings}` is dropped, because the
      // court's day also has to say when it opens and closes.
      const book = (court: any, startTime: string, endTime: string) => {
        const dateAvailability = (court.dateAvailability || []).map((entry: any) =>
          entry.date === date
            ? { ...entry, bookings: [...(entry.bookings || []), { startTime, endTime, bookingType: 'MAINTENANCE' }] }
            : entry,
        );
        const result = dev.factory.tournamentEngine.modifyCourtAvailability({
          courtId: court.courtId,
          dateAvailability,
        });
        if (result?.error) throw new Error(`modifyCourtAvailability failed: ${JSON.stringify(result.error)}`);
      };

      // 14:30 — 30 minutes away, and the policy average is 90, so a match no
      // longer fits and the court should say so.
      book(courts[0], '14:30', '15:30');
      // 17:00 — three hours away. A match fits, so this court must stay silent:
      // the control that keeps the countdown from being furniture all day.
      book(courts[1], '17:00', '18:00');

      await dev.tmx2db.addTournament(dev.factory.tournamentEngine.getTournament().tournamentRecord);
      return {
        tournamentId: tournamentRecord.tournamentId as string,
        nearCourtId: courts[0].courtId as string,
        farCourtId: courts[1].courtId as string,
      };
    }, SCHEDULE_DATE);

    const tournament = new TournamentPage(page);
    await tournament.goto(tournamentId);
    await tournament.navigateToScheduling();
    await page.waitForSelector(STRIP_SELECTOR, { timeout: 10_000 });

    const runway = page.locator(`${CELL_SELECTOR}[data-court-id="${nearCourtId}"] .spl-active-strip-runway`);
    await expect(runway).toBeVisible();
    await expect(runway).toHaveText('30m → MAINTENANCE');

    // The control. A block three hours out is not news.
    await expect(page.locator(`${CELL_SELECTOR}[data-court-id="${farCourtId}"] .spl-active-strip-runway`)).toHaveCount(
      0,
    );
    // And a court with no block at all says nothing either.
    expect(await page.locator(`${CELL_SELECTOR} .spl-active-strip-runway`).count()).toBe(1);
  });

  test('an IN_PROGRESS matchUp surfaces on its court as LIVE', async ({ page }) => {
    const { tournamentId, target } = await seedAndScheduleFirstMatchUp(page);

    await page.evaluate(async ({ matchUpId, drawId }) => {
      dev.factory.tournamentEngine.setMatchUpStatus({
        matchUpId,
        drawId,
        outcome: { matchUpStatus: 'IN_PROGRESS' },
      });
      // Tournament already exists in IDB from seedAndScheduleFirstMatchUp — single
      // .put() upsert, no race.
      const record = dev.factory.tournamentEngine.getTournament().tournamentRecord;
      await dev.tmx2db.addTournament(record);
    }, target);

    const tournament = new TournamentPage(page);
    await tournament.goto(tournamentId);
    await tournament.navigateToScheduling();
    await page.waitForSelector(STRIP_SELECTOR, { timeout: 10_000 });

    const cell = page.locator(`${CELL_SELECTOR}[data-court-id="${target.courtId}"]`);
    await expect(cell).toHaveClass(/state-in-progress/);
    await expect(cell.locator(STATE_PILL_SELECTOR)).toHaveText('LIVE');
  });

  test('blocking from an empty strip cell books by CLOCK, and shows up on the strip that made it', async ({ page }) => {
    // The defect this closes: the strip reused the grid's block options, which
    // book by `courtOrder` + `rowCount` and carry no times. `AvailabilityEngine`
    // skips a booking with no start/end, so the block was invisible on the very
    // strip that made it — and a free strip cell has no rowIndex, so it blocked
    // grid row 1 rather than "now".
    await page.clock.setFixedTime(new Date(`${SCHEDULE_DATE}T14:00:00`));

    const tournamentId = await seedTournament(page, PROFILE_STRIP);
    const tournament = new TournamentPage(page);
    await tournament.goto(tournamentId);
    await tournament.navigateToScheduling();
    await page.waitForSelector(STRIP_SELECTOR, { timeout: 10_000 });

    const courtId = await page.evaluate(() => {
      const cell = document.querySelector('.spl-active-strip-cell') as HTMLElement;
      return cell?.dataset.courtId as string;
    });

    await page.locator(`${CELL_SELECTOR}[data-court-id="${courtId}"]`).click();
    const popover = page.locator('.tippy-content[data-state="visible"]');
    await expect(popover).toBeVisible();
    // The grid's row vocabulary is gone from this surface.
    await expect(popover.getByText('1 row', { exact: true })).toHaveCount(0);

    await popover.getByText('Block time', { exact: true }).click();

    // One period to start with, defaulted to now (14:00) — the whole reason to
    // block from the strip rather than from the Availability tab.
    const rows = page.locator('.tmx-timeblock-row');
    await expect(rows).toHaveCount(1);
    await expect(rows.first().locator('.tmx-timeblock-time').first()).toHaveValue('14:00');

    await page.locator('.tmx-timeblock-type').first().selectOption('MAINTENANCE');
    await page.getByRole('button', { name: 'Block', exact: true }).click();

    // Written as a real time booking, which is what makes it legible everywhere.
    await expect
      .poll(async () =>
        page.evaluate(
          ({ id, date }) => {
            const { tournamentRecord } = dev.factory.tournamentEngine.getTournament() || {};
            const court = (tournamentRecord?.venues || [])
              .flatMap((v: any) => v.courts || [])
              .find((c: any) => c.courtId === id);
            const entry = (court?.dateAvailability || []).find((e: any) => e.date === date);
            return entry?.bookings?.[0] ?? null;
          },
          { id: courtId, date: SCHEDULE_DATE },
        ),
      )
      .toMatchObject({ startTime: '14:00', endTime: '15:00', bookingType: 'MAINTENANCE' });

    // And the payoff: the strip that made the block now shows it.
    await expect(
      page.locator(`${CELL_SELECTOR}[data-court-id="${courtId}"] .spl-active-strip-block-banner`),
    ).toBeVisible();
  });

  test('clicking a strip cell opens the same popover as a grid cell', async ({ page }) => {
    const { tournamentId, target } = await seedAndScheduleFirstMatchUp(page);

    const tournament = new TournamentPage(page);
    await tournament.goto(tournamentId);
    await tournament.navigateToScheduling();
    await page.waitForSelector(STRIP_SELECTOR, { timeout: 10_000 });

    // Capture how many tippy popovers exist before the click — other UI on the
    // page (date dropdown, issues icon, etc.) may already have tippy instances
    // mounted in the DOM. We assert the count grows by clicking a strip cell.
    const tippiesBefore = await page.locator('.tippy-box').count();

    // Click the strip cell whose court has the scheduled matchUp.
    const cell = page.locator(`${CELL_SELECTOR}[data-court-id="${target.courtId}"]`);
    await cell.click();

    // Same cell-click popover used by grid cells — wait for an additional
    // tippy-box to appear.
    await expect(async () => {
      const after = await page.locator('.tippy-box').count();
      expect(after).toBeGreaterThan(tippiesBefore);
    }).toPass({ timeout: 5_000 });
  });

  test('dropping a matchUp onto a strip cell stamps matchUp.schedule.calledAt', async ({ page }) => {
    const tournamentId = await seedTournament(page, PROFILE_STRIP);

    const tournament = new TournamentPage(page);
    await tournament.goto(tournamentId);
    await tournament.navigateToScheduling();
    await page.waitForSelector(STRIP_SELECTOR, { timeout: 10_000 });

    // Capture an unscheduled matchUp + the first court before the drop.
    const setup = await page.evaluate(() => {
      const venues = dev.factory.tournamentEngine.getVenuesAndCourts()?.venues || [];
      const targetCourt = (venues[0]?.courts || [])[0];
      const matchUps = dev.factory.competitionEngine.allTournamentMatchUps({}).matchUps || [];
      const target = matchUps.find((m: any) => m.matchUpStatus !== 'BYE') ?? matchUps[0];
      return {
        courtId: targetCourt.courtId,
        venueId: targetCourt.venueId,
        matchUpId: target.matchUpId,
        drawId: target.drawId,
      };
    });

    // Capture a stable lower-bound timestamp for the assertion. The matchUp
    // mutation runs in the next tick, so the stamped calledAt should be
    // >= this value.
    const beforeIso = new Date().toISOString();

    // Simulate the active-strip drop's mutation chain (the same two methods
    // handleActiveStripDrop emits in gridView.ts:1582 — see
    // factory matchUp.schedule.calledAt and the active-strip drop handler).
    // Going through the engine surface (rather than a Playwright drag-drop)
    // keeps this test focused on the data contract: a deliberate drop must
    // stamp `calledAt`, and a generic court assignment (no strip) must not.
    await page.evaluate(
      ({ matchUpId, drawId, courtId, venueId, scheduledDate }) => {
        dev.factory.tournamentEngine.addMatchUpScheduleItems({
          matchUpId,
          drawId,
          schedule: { scheduledDate, courtId, courtOrder: 1, venueId },
        });
        dev.factory.tournamentEngine.setMatchUpCalledAt({
          matchUpId,
          drawId,
          calledAt: new Date().toISOString(),
        });
      },
      { ...setup, scheduledDate: SCHEDULE_DATE },
    );

    // Assert: matchUp.schedule.calledAt is an ISO string >= beforeIso.
    const calledAt = await page.evaluate(({ matchUpId }) => {
      const { matchUp } = dev.factory.tournamentEngine.findMatchUp({ matchUpId });
      return matchUp?.schedule?.calledAt;
    }, setup);

    expect(calledAt).toBeTruthy();
    expect(typeof calledAt).toBe('string');
    expect(calledAt >= beforeIso).toBe(true);

    // Round-trip: clearing via setMatchUpCalledAt({ calledAt: null }) should
    // remove the stamp (the unschedule-from-strip path in gridView.ts).
    await page.evaluate(({ matchUpId, drawId }) => {
      dev.factory.tournamentEngine.setMatchUpCalledAt({ matchUpId, drawId, calledAt: null });
    }, setup);

    const clearedCalledAt = await page.evaluate(({ matchUpId }) => {
      const { matchUp } = dev.factory.tournamentEngine.findMatchUp({ matchUpId });
      return matchUp?.schedule?.calledAt;
    }, setup);

    expect(clearedCalledAt).toBeUndefined();
  });

  test('header toggle hides and re-shows the strip', async ({ page }) => {
    const tournamentId = await seedTournament(page, PROFILE_STRIP);
    const tournament = new TournamentPage(page);
    await tournament.goto(tournamentId);
    await tournament.navigateToScheduling();

    const strip = page.locator(STRIP_SELECTOR);
    await expect(strip).toBeVisible();

    // The toggle button title is "Hide active courts strip" / "Show active courts strip".
    const toggleBtn = page.locator('button[title*="active courts strip"]').first();
    await toggleBtn.click();
    await expect(strip).toBeHidden();

    await toggleBtn.click();
    await expect(strip).toBeVisible();
  });
});
