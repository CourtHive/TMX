import { test, expect, type Page } from '@playwright/test';
import { initDevBridge, resetState, waitForAppReady } from '../helpers/dev-bridge';
import { TournamentPage } from '../pages/TournamentPage';
import { todayLocal } from '../helpers/dates';

/**
 * Journey 236 — a schedule change replaces only the grid cells it changed.
 *
 * Every refresh rebuilt the whole court grid: about 19 × 30 cells on a busy day, each with its listeners. The grid now
 * keys every cell and compares what it is drawn from with the last render (`gridReconcile.ts`), so a Call to court
 * replaces one cell and leaves every other node in place. Anything that changes the grid's shape (here, the cell
 * layout) still rebuilds it. A grid search used to vanish on every refresh; it now survives the redraw, on kept cells
 * and on the replaced one.
 */

const PINNED_TIME = '12:00:00';
const GRID_CELLS = '[data-cell-layout] > [data-court-id]';
const LAYOUT_SELECT = '[data-grid-cell-layout-control] select';
const SEARCH = 'input[data-grid-search]';
const HIGHLIGHT = /sch2-search-highlight/;

interface Seeded {
  tournamentId: string;
  called: string;
  calledName: string;
}

/** One venue, four courts, the first round of a 16 draw placed today; local only (no provider). */
async function seedPlacedToday(page: Page, date: string): Promise<Seeded> {
  return page.evaluate(
    async ({ date }) => {
      await dev.tmx2db.initDB();
      const { tournamentRecord } = dev.factory.mocksEngine.generateTournamentRecord({
        nonRandom: 1,
        setState: true,
        tournamentName: 'E2E Grid Reconcile',
        tournamentAttributes: { tournamentId: 'e2e-grid-reconcile', startDate: date, endDate: date },
        drawProfiles: [{ drawSize: 16 }],
        venueProfiles: [{ courtsCount: 4, venueName: 'Reconcile Venue' }],
      });
      const courts = dev.factory.tournamentEngine.getVenuesAndCourts().venues[0].courts;
      const round1 = dev.factory.competitionEngine
        .allTournamentMatchUps({ inContext: true })
        .matchUps.filter((m: any) => m.roundNumber === 1 && m.matchUpStatus !== 'BYE');
      round1.forEach((m: any, i: number) =>
        dev.factory.tournamentEngine.addMatchUpScheduleItems({
          matchUpId: m.matchUpId,
          drawId: m.drawId,
          schedule: {
            scheduledDate: date,
            venueId: courts[i % courts.length].venueId,
            courtId: courts[i % courts.length].courtId,
            courtOrder: Math.floor(i / courts.length) + 1,
          },
        }),
      );
      await dev.tmx2db.addTournament(dev.factory.tournamentEngine.getTournament().tournamentRecord);
      return {
        tournamentId: tournamentRecord.tournamentId as string,
        called: round1[0].matchUpId as string,
        calledName: round1[0].sides[0].participant.participantName as string,
      };
    },
    { date },
  );
}

/** Remember every grid cell node, with the matchUp it holds; returns how many there are. */
const tagCells = (page: Page): Promise<number> =>
  page.evaluate((selector) => {
    const nodes = Array.from(document.querySelectorAll<HTMLElement>(selector));
    (globalThis as any).__tagged = nodes.map((node) => ({ node, matchUpId: node.dataset.matchupId ?? null }));
    return nodes.length;
  }, GRID_CELLS);

/** The tagged cells no longer in the grid (by the matchUp they held), and the grid's cell count now. */
const replacedCells = (page: Page): Promise<{ replaced: (string | null)[]; count: number }> =>
  page.evaluate((selector) => {
    const now = new Set(document.querySelectorAll(selector));
    const tagged: { node: Element; matchUpId: string | null }[] = (globalThis as any).__tagged;
    return { replaced: tagged.filter((t) => !now.has(t.node)).map((t) => t.matchUpId), count: now.size };
  }, GRID_CELLS);

const taggedNodeGone = (page: Page, matchUpId: string): Promise<boolean> =>
  page.evaluate((id) => !(globalThis as any).__tagged.find((t: any) => t.matchUpId === id).node.isConnected, matchUpId);

async function callToCourt(page: Page, matchUpId: string): Promise<void> {
  await page.locator(`${GRID_CELLS}[data-matchup-id="${matchUpId}"]`).click();
  await page.locator('.tippy-box').getByText('Call to court', { exact: true }).click();
}

test.describe('Journey 236 — the court grid replaces only the cells a change touched', () => {
  let date: string;
  let seeded: Seeded;

  test.beforeEach(async ({ page }) => {
    date = todayLocal();
    await page.clock.setFixedTime(new Date(`${date}T${PINNED_TIME}`));
    await page.goto('/');
    await waitForAppReady(page);
    await initDevBridge(page);
    await resetState(page);
    await page.evaluate(() => localStorage.clear());
    seeded = await seedPlacedToday(page, date);
    const tournament = new TournamentPage(page);
    await tournament.goto(seeded.tournamentId);
    await tournament.navigateToScheduling();
    await expect(page.locator(`${GRID_CELLS}[data-matchup-id="${seeded.called}"]`)).toBeVisible({ timeout: 15_000 });
    // let the mount settle (the strip's first pass refreshes once) before tagging
    await page.waitForTimeout(1_000);
  });

  test('a Call to court replaces the called cell and keeps every other node', async ({ page }) => {
    const before = await tagCells(page);
    expect(before).toBeGreaterThan(20);

    await callToCourt(page, seeded.called);
    await expect.poll(() => taggedNodeGone(page, seeded.called), { timeout: 10_000 }).toBe(true);

    const { replaced, count } = await replacedCells(page);
    expect(count).toBe(before);
    expect(replaced).toEqual([seeded.called]);
    // the replacement shows the call
    await expect(
      page.locator(`${GRID_CELLS}[data-matchup-id="${seeded.called}"]`).locator('[data-matchup-id]').first(),
    ).toBeVisible();
    const calledAt = await page.evaluate(
      (id) =>
        dev.factory.competitionEngine.allTournamentMatchUps({ matchUpFilters: { matchUpIds: [id] } }).matchUps[0]
          ?.schedule?.calledAt,
      seeded.called,
    );
    expect(calledAt).toBeTruthy();
  });

  test('a grid search survives the redraw, on the replaced cell too', async ({ page }) => {
    await page.locator(SEARCH).fill(seeded.calledName);
    const called = page.locator(`${GRID_CELLS}[data-matchup-id="${seeded.called}"]`);
    await expect(called).toHaveClass(HIGHLIGHT);

    await tagCells(page);
    await callToCourt(page, seeded.called);
    await expect.poll(() => taggedNodeGone(page, seeded.called), { timeout: 10_000 }).toBe(true);

    await expect(called).toHaveClass(HIGHLIGHT);
    await expect(page.locator(SEARCH)).toHaveValue(seeded.calledName);
  });

  test('a conflict hover left on a kept cell is cleared by the redraw, as the rebuild cleared it', async ({ page }) => {
    // A hover paints the cells a conflict names and clears them on mouseleave, which a replaced cell never fires.
    const kept = await page.evaluate(
      ({ selector, called }) => {
        const node = Array.from(document.querySelectorAll<HTMLElement>(selector)).find(
          (cell) => cell.dataset.matchupId && cell.dataset.matchupId !== called,
        )!;
        node.classList.add('spl-cell--conflict-highlight');
        return node.dataset.matchupId!;
      },
      { selector: GRID_CELLS, called: seeded.called },
    );
    await tagCells(page);
    await callToCourt(page, seeded.called);
    await expect.poll(() => taggedNodeGone(page, seeded.called), { timeout: 10_000 }).toBe(true);

    const keptCell = page.locator(`${GRID_CELLS}[data-matchup-id="${kept}"]`);
    expect((await replacedCells(page)).replaced).not.toContain(kept);
    await expect(keptCell).not.toHaveClass(/spl-cell--conflict-highlight/);
  });

  test('a layout change still rebuilds every cell', async ({ page }) => {
    const before = await tagCells(page);
    const current = await page.locator('[data-cell-layout]').getAttribute('data-cell-layout');
    const other = await page
      .locator(`${LAYOUT_SELECT} option`)
      .evaluateAll(
        (options, current) =>
          (options as HTMLOptionElement[]).map((o) => o.value).find((v) => v && v !== 'auto' && v !== current),
        current,
      );
    expect(other).toBeTruthy();

    await page.locator(LAYOUT_SELECT).selectOption(other!);
    await expect(page.locator('[data-cell-layout]')).toHaveAttribute('data-cell-layout', other!);
    const { replaced, count } = await replacedCells(page);
    expect(count).toBe(before);
    expect(replaced).toHaveLength(before);
  });
});
