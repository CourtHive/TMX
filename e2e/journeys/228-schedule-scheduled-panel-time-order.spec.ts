import { test, expect } from '@playwright/test';
import { initDevBridge, resetState, waitForAppReady } from '../helpers/dev-bridge';
import { TournamentPage } from '../pages/TournamentPage';
import { todayLocal } from '../helpers/dates';

/**
 * Journey 228 — reorder a time block from the Scheduled panel.
 *
 * Grouped by time, the Scheduled panel lets the operator reorder the matchUps that share a
 * `scheduledTime` (drag, or Alt+ArrowUp/Down on a card). The panel never reorders its own cards: each
 * move writes `schedule.timeOrder` through `addMatchUpScheduleItems` and the panel is rebuilt from the
 * record, which sorts each time group by `timeOrder`.
 *
 * The block is renumbered from the date's FULL catalog: a matchUp already placed on a court at the same
 * time is not listed in the panel but still holds a place in its time block, so it is numbered too.
 */

const SCHEDULE_DATE = todayLocal();
const TIME = '10:00';

const SCHEDULED_PANEL = '[data-sidebar-panel="scheduled"]';
const SCHEDULED_TAB = 'button[data-sidebar-tab="scheduled"]';
const CARD_SELECTOR = `${SCHEDULED_PANEL} .spl-matchup-card`;
const GROUP_SELECT_SELECTOR = `${SCHEDULED_PANEL} .sp-select`;

interface Seed {
  tournamentId: string;
  /** Scheduled at TIME, not on a court: listed in the panel. */
  listed: string[];
  /** Scheduled at TIME and placed on a court: not listed, still in the block. */
  onCourt: string;
}

async function seedTimeBlock(page: import('@playwright/test').Page): Promise<Seed> {
  return page.evaluate(
    async ({ date, time }) => {
      await dev.tmx2db.initDB();
      const { tournamentRecord } = dev.factory.mocksEngine.generateTournamentRecord({
        nonRandom: 1,
        setState: true,
        tournamentName: 'E2E Scheduled Panel Time Order',
        tournamentAttributes: { tournamentId: 'e2e-scheduled-time-order', startDate: date, endDate: date },
        participantsProfile: { scaledParticipantsCount: 16 },
        drawProfiles: [{ eventName: 'Singles', drawSize: 16, drawType: 'SINGLE_ELIMINATION' }],
        venueProfiles: [{ courtsCount: 2, venueName: 'Time Order Venue' }],
      });
      const engine = dev.factory.tournamentEngine;
      const matchUps = (dev.factory.competitionEngine.allTournamentMatchUps({}).matchUps || []).filter(
        (m: any) => m.matchUpStatus !== 'BYE' && m.roundNumber === 1,
      );
      const { courts } = engine.getVenuesAndCourts();
      const ids: string[] = [];
      for (const m of matchUps.slice(0, 4)) {
        const result = engine.addMatchUpScheduleItems({
          matchUpId: m.matchUpId,
          drawId: m.drawId,
          schedule: { scheduledDate: date, scheduledTime: time },
        });
        if (result.error) throw new Error(result.error.message);
        ids.push(m.matchUpId);
      }
      const onCourt = ids[3];
      const placed = engine.addMatchUpScheduleItems({
        matchUpId: onCourt,
        drawId: matchUps[3].drawId,
        schedule: { scheduledDate: date, courtId: courts[0].courtId, courtOrder: 1 },
      });
      if (placed.error) throw new Error(placed.error.message);
      // The court is only assigned with a date in the same call; fail the seed rather than the journey.
      if (!engine.findMatchUp({ matchUpId: onCourt }).matchUp?.schedule?.courtId) throw new Error('court not placed');
      await dev.tmx2db.addTournament(engine.getTournament().tournamentRecord);
      return { tournamentId: tournamentRecord.tournamentId as string, listed: ids.slice(0, 3), onCourt };
    },
    { date: SCHEDULE_DATE, time: TIME },
  );
}

async function openTimeGroupedPanel(page: import('@playwright/test').Page, tournamentId: string): Promise<void> {
  const tournament = new TournamentPage(page);
  await tournament.goto(tournamentId);
  await tournament.navigateToScheduling();
  await page.locator(SCHEDULED_TAB).click();
  await page.locator(SCHEDULED_PANEL).waitFor({ state: 'visible', timeout: 10_000 });
  await page.locator(GROUP_SELECT_SELECTOR).selectOption('time');
}

const panelOrder = (page: import('@playwright/test').Page): Promise<string[]> =>
  page
    .locator(CARD_SELECTOR)
    .evaluateAll((cards) => cards.map((card) => (card as HTMLElement).dataset.matchupId ?? ''));

const timeOrders = (page: import('@playwright/test').Page, ids: string[]) =>
  page.evaluate(
    (mids) =>
      mids.map((mid) => dev.factory.tournamentEngine.findMatchUp({ matchUpId: mid }).matchUp?.schedule?.timeOrder),
    ids,
  );

/**
 * Drag one card onto the top edge of another, as the journeys that drag catalog cards do: synthetic drag
 * events sharing one DataTransfer (Playwright's native drag does not reliably reach a drop handler), with
 * the pointer in the target's leading half so the card lands before it.
 */
async function dropBefore(page: import('@playwright/test').Page, sourceId: string, targetId: string): Promise<void> {
  await page.evaluate(
    ({ selector, sourceId, targetId }) => {
      const source = document.querySelector(`${selector}[data-matchup-id="${sourceId}"]`);
      const target = document.querySelector(`${selector}[data-matchup-id="${targetId}"]`);
      if (!source || !target) throw new Error('drag cards not found');
      const { left, top } = target.getBoundingClientRect();
      const dataTransfer = new DataTransfer();
      const fire = (el: Element, type: string) =>
        el.dispatchEvent(
          new DragEvent(type, { bubbles: true, cancelable: true, dataTransfer, clientX: left + 4, clientY: top + 4 }),
        );
      fire(source, 'dragstart');
      fire(target, 'dragenter');
      fire(target, 'dragover');
      fire(target, 'drop');
      fire(source, 'dragend');
    },
    { selector: CARD_SELECTOR, sourceId, targetId },
  );
}

test.describe('Journey 228 — Scheduled panel time-block reorder', () => {
  test.beforeEach(async ({ page }) => {
    await page.goto('/');
    await waitForAppReady(page);
    await initDevBridge(page);
    await resetState(page);
    await page.evaluate(() => localStorage.clear());
  });

  test('Alt+ArrowDown moves a card one place and numbers the whole block', async ({ page }) => {
    const { tournamentId, onCourt } = await seedTimeBlock(page);
    await openTimeGroupedPanel(page, tournamentId);
    await expect(page.locator(CARD_SELECTOR)).toHaveCount(3);

    const [first, second, third] = await panelOrder(page);
    await page.locator(`${CARD_SELECTOR}[data-matchup-id="${first}"] .spl-matchup-card__activate`).focus();
    await page.keyboard.press('Alt+ArrowDown');

    await expect.poll(() => panelOrder(page)).toEqual([second, first, third]);

    // Every matchUp in the block is numbered, the court-placed one included, with distinct integers.
    const orders = await timeOrders(page, [second, first, third, onCourt]);
    for (const value of orders) expect(Number.isInteger(value)).toBe(true);
    expect(new Set(orders).size).toBe(4);
    expect(orders[0]).toBeLessThan(orders[1]);
    expect(orders[1]).toBeLessThan(orders[2]);

    // Focus follows the moved card across the rebuild, so a second press keeps moving it.
    await page.keyboard.press('Alt+ArrowDown');
    await expect.poll(() => panelOrder(page)).toEqual([second, third, first]);
  });

  test('dragging a card above another reorders the block', async ({ page }) => {
    const { tournamentId } = await seedTimeBlock(page);
    await openTimeGroupedPanel(page, tournamentId);
    await expect(page.locator(CARD_SELECTOR)).toHaveCount(3);

    const [first, second, third] = await panelOrder(page);
    await dropBefore(page, third, first);

    await expect.poll(() => panelOrder(page)).toEqual([third, first, second]);
  });

  test('cards are not reorderable when the panel is not grouped by time', async ({ page }) => {
    const { tournamentId, listed } = await seedTimeBlock(page);
    await openTimeGroupedPanel(page, tournamentId);
    await page.locator(GROUP_SELECT_SELECTOR).selectOption('event');
    await expect(page.locator(CARD_SELECTOR)).toHaveCount(3);

    const [first] = await panelOrder(page);
    await page.locator(`${CARD_SELECTOR}[data-matchup-id="${first}"] .spl-matchup-card__activate`).focus();
    await page.keyboard.press('Alt+ArrowDown');

    // Nothing is written: no matchUp gains a timeOrder.
    await page.waitForTimeout(300);
    expect(await timeOrders(page, listed)).toEqual([undefined, undefined, undefined]);
  });
});
