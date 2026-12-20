import { test, expect, type Page } from '@playwright/test';
import { initDevBridge, resetState, waitForAppReady } from '../helpers/dev-bridge';
import { todayLocal } from '../helpers/dates';
import { TournamentPage } from '../pages/TournamentPage';

/**
 * Journey 240 — the schedule grid's "Add venue" column is a header, not a court.
 *
 *  1. The placeholder columns hold no court, so nothing is drawn under their header: the grid's ground (the fixed
 *     layouts' gutters, classic's ruled lines) ends at the last court, in every layout.
 *     The now strip above the grid is tinted the same way: under its spacer and the courts only.
 *  2. A swipe that reaches the grid's edge stops there: the grid's scroll containers contain overscroll on both
 *     axes, so a wheel past the edge moves no outer scroller.
 */

const DATE = todayLocal();
const GRID = '[data-cell-layout]';
const GROUND = `${GRID} > .schedule-grid-ground`;
const SHOTS = process.env.JOURNEY_240_SHOTS;

async function seed(page: Page, courtsCount: number): Promise<string> {
  return page.evaluate(
    async ({ date, courtsCount }) => {
      await dev.tmx2db.initDB();
      const { tournamentRecord } = dev.factory.mocksEngine.generateTournamentRecord({
        nonRandom: 1,
        setState: true,
        tournamentName: 'E2E Add Venue Column',
        tournamentAttributes: { tournamentId: `e2e-add-venue-${courtsCount}`, startDate: date, endDate: date },
        drawProfiles: [{ drawSize: 16 }],
        venueProfiles: [{ courtsCount, venueName: 'Column Venue' }],
      });
      await dev.tmx2db.addTournament(tournamentRecord);
      return tournamentRecord.tournamentId as string;
    },
    { date: DATE, courtsCount },
  );
}

async function openGrid(page: Page, courtsCount: number, layout: string): Promise<void> {
  await page.evaluate((choice) => localStorage.setItem('schedule2:cell-layout', choice), layout);
  const tournamentId = await seed(page, courtsCount);
  const tournament = new TournamentPage(page);
  await tournament.goto(tournamentId);
  await tournament.navigateToScheduling();
  await expect(page.locator(GRID)).toHaveAttribute('data-cell-layout', layout);
}

/** The ground's box, the add-venue header's box, and whether the grid paints a background of its own. */
function measure(page: Page) {
  return page.evaluate(
    ({ grid, ground }) => {
      const gridEl = document.querySelector(grid) as HTMLElement;
      const groundEl = document.querySelector(ground) as HTMLElement;
      const addVenue = gridEl.querySelector('[data-add-venue]') as HTMLElement;
      const g = groundEl.getBoundingClientRect();
      const a = addVenue.getBoundingClientRect();
      const r = gridEl.getBoundingClientRect();
      return {
        gridBackground: getComputedStyle(gridEl).backgroundColor,
        groundBackground: getComputedStyle(groundEl).backgroundColor,
        groundRight: g.right,
        groundHeight: g.height,
        gridHeight: r.height,
        addVenueLeft: a.left,
      };
    },
    { grid: GRID, ground: GROUND },
  );
}

test.describe('Journey 240 — the add-venue column has no cells', () => {
  test.beforeEach(async ({ page }) => {
    await page.goto('/');
    await waitForAppReady(page);
    await initDevBridge(page);
    await resetState(page);
    await page.evaluate(() => localStorage.clear());
  });

  for (const layout of ['cards', 'classic']) {
    for (const courtsCount of [12, 4]) {
      test(`${layout}, ${courtsCount} courts: the ground ends at the last court`, async ({ page }) => {
        await openGrid(page, courtsCount, layout);
        await expect(page.locator(GROUND)).toHaveCount(1);
        const m = await measure(page);
        expect(m.gridBackground).toBe('rgba(0, 0, 0, 0)');
        expect(m.groundBackground).not.toBe('rgba(0, 0, 0, 0)');
        // The ground runs the grid's full height, and stops before the add-venue column (within one gutter).
        expect(Math.abs(m.groundHeight - m.gridHeight)).toBeLessThan(1);
        expect(m.groundRight).toBeLessThanOrEqual(m.addVenueLeft + 0.5);
        expect(m.addVenueLeft - m.groundRight).toBeLessThan(10);
      });
    }
  }

  test('the now strip is tinted under the spacer and the courts only', async ({ page }) => {
    await openGrid(page, 12, 'cards');
    const m = await page.evaluate((grid) => {
      const strip = document.querySelector('.spl-active-strip') as HTMLElement;
      const ground = strip.querySelector(':scope > .spl-active-strip-ground') as HTMLElement;
      const addVenue = document.querySelector(`${grid} [data-add-venue]`) as HTMLElement;
      return {
        stripBackground: getComputedStyle(strip).backgroundColor,
        groundRight: ground.getBoundingClientRect().right,
        addVenueLeft: addVenue.getBoundingClientRect().left,
      };
    }, GRID);
    expect(m.stripBackground).toBe('rgba(0, 0, 0, 0)');
    expect(m.groundRight).toBeLessThanOrEqual(m.addVenueLeft + 0.5);
  });

  test('a wheel past the grid edge moves no outer scroller', async ({ page }) => {
    await page.setViewportSize({ width: 900, height: 700 });
    await openGrid(page, 12, 'cards');
    const scrollers = await page.evaluate((grid) => {
      const out: { overscrollX: string; overscrollY: string }[] = [];
      let el = (document.querySelector(grid) as HTMLElement).parentElement;
      for (let i = 0; el && i < 2; el = el.parentElement, i++) {
        const style = getComputedStyle(el);
        out.push({ overscrollX: style.overscrollBehaviorX, overscrollY: style.overscrollBehaviorY });
      }
      return out;
    }, GRID);
    expect(scrollers).toEqual([
      { overscrollX: 'contain', overscrollY: 'contain' },
      { overscrollX: 'contain', overscrollY: 'contain' },
    ]);

    // Scroll the grid to its right and bottom edges, then keep going: nothing outside it may move.
    const grid = page.locator(GRID);
    const box = (await grid.boundingBox())!;
    await page.mouse.move(box.x + 200, box.y + 200);
    const outer = () =>
      page.evaluate((selector) => {
        const positions: number[] = [window.scrollX, window.scrollY];
        let el = (document.querySelector(selector) as HTMLElement).parentElement?.parentElement?.parentElement;
        for (; el; el = el.parentElement) positions.push(el.scrollLeft, el.scrollTop);
        return positions;
      }, GRID);
    const before = await outer();
    for (let i = 0; i < 12; i++) await page.mouse.wheel(600, 600);
    await page.waitForTimeout(300);
    expect(await outer()).toEqual(before);
  });

  // Not an assertion: screenshots of the column in every palette, for a look, when JOURNEY_240_SHOTS names a folder.
  // Each look is stored as Settings stores it and loaded fresh, so nothing painted at load keeps an earlier theme.
  test('screenshots in every palette', async ({ page }) => {
    test.skip(!SHOTS, 'set JOURNEY_240_SHOTS to a folder to take them');
    await page.setViewportSize({ width: 1400, height: 900 });
    const looks = [
      ['light', 'courtside'],
      ['light', 'linen'],
      ['light', 'slate'],
      ['dark', 'midnight'],
      ['dark', 'graphite'],
    ];
    for (const layout of ['cards', 'classic']) {
      for (const [theme, palette] of looks) {
        await page.evaluate(
          ([layout, theme, palette]) => {
            localStorage.setItem('schedule2:cell-layout', layout);
            localStorage.setItem('tmx_theme', theme);
            const settings = JSON.parse(localStorage.getItem('tmx_settings') ?? '{}');
            localStorage.setItem('tmx_settings', JSON.stringify({ ...settings, theme }));
            localStorage.setItem(`tmx_palette_${theme}`, palette);
          },
          [layout, theme, palette],
        );
        await page.goto('/');
        await waitForAppReady(page);
        await initDevBridge(page);
        const tournamentId = await seed(page, 12);
        const tournament = new TournamentPage(page);
        await tournament.goto(tournamentId);
        await tournament.navigateToScheduling();
        await expect(page.locator(GRID)).toHaveAttribute('data-cell-layout', layout);
        // Every container that scrolls, to its right edge, so the add-venue column is in view.
        await page.locator(GRID).evaluate((el) => {
          for (let node = el.parentElement; node; node = node.parentElement) node.scrollLeft = node.scrollWidth;
        });
        await page.waitForTimeout(200);
        await page.screenshot({ path: `${SHOTS}/${layout}-${theme}-${palette}.png` });
      }
    }
  });
});
