import { initDevBridge, resetState, waitForAppReady } from '../helpers/dev-bridge';
import { test, expect, type Page } from '@playwright/test';
import { TournamentPage } from '../pages/TournamentPage';
import { todayLocal } from '../helpers/dates';

/**
 * Journey 229 — the schedule grid's cell layouts.
 *
 * The grid draws a matchUp in one of four layouts (courthive-components `ScheduleCellConfig.layout`):
 * the classic cell, built for twenty or more courts, and Tiles, Cards and Draw, which spend the room a
 * small grid has. With nothing chosen the layout follows the court count, so this two-court tournament
 * opens in Tiles. The choice is the user's, kept in localStorage like the minimum court width.
 *
 * The clock is pinned at 10:00 and four matchUps are placed on court: one called, one scheduled for
 * 09:00 and never called (an hour past its time), one not before 11:00, and one already finished.
 */

const DATE = todayLocal();
const GRID = '[data-cell-layout]';
const SELECT = '[data-grid-cell-layout-control] select';
const STORAGE_KEY = 'schedule2:cell-layout';
const SEARCH = 'input[data-grid-search]';

type Seed = { tournamentId: string; called: string; late: string; upcoming: string; finished: string };

async function seed(page: Page): Promise<Seed> {
  return page.evaluate(async (date) => {
    await dev.tmx2db.initDB();
    const { tournamentRecord } = dev.factory.mocksEngine.generateTournamentRecord({
      nonRandom: 1,
      setState: true,
      tournamentName: 'E2E Grid Cell Layouts',
      tournamentAttributes: { tournamentId: 'e2e-grid-cell-layouts', startDate: date, endDate: date },
      participantsProfile: { scaledParticipantsCount: 16 },
      drawProfiles: [{ eventName: 'Singles', drawSize: 8, seedsCount: 2, drawType: 'SINGLE_ELIMINATION' }],
      venueProfiles: [{ courtsCount: 2, venueName: 'Layout Venue' }],
    });
    const engine = dev.factory.tournamentEngine;
    const courts = engine.getVenuesAndCourts().courts;
    const matchUps = (dev.factory.competitionEngine.allTournamentMatchUps({}).matchUps || []).filter(
      (m: any) => m.matchUpStatus !== 'BYE' && m.roundNumber === 1,
    );
    const place = (matchUp: any, court: any, courtOrder: number, scheduledTime: string, timeModifiers?: string[]) => {
      const result = engine.addMatchUpScheduleItems({
        matchUpId: matchUp.matchUpId,
        drawId: matchUp.drawId,
        schedule: {
          scheduledDate: date,
          scheduledTime,
          timeModifiers,
          courtId: court.courtId,
          courtOrder,
          venueId: court.venueId,
        },
      });
      if (result.error) throw new Error(result.error.message);
      return matchUp.matchUpId as string;
    };
    const called = place(matchUps[0], courts[0], 1, '09:30');
    const late = place(matchUps[1], courts[1], 1, '09:00');
    const upcoming = place(matchUps[2], courts[0], 2, '11:00', ['NOT_BEFORE']);
    const finished = place(matchUps[3], courts[1], 2, '08:00');
    const { outcome } = dev.factory.mocksEngine.generateOutcomeFromScoreString({
      scoreString: '7-6(4) 6-3',
      winningSide: 1,
    });
    const scored = engine.setMatchUpStatus({ matchUpId: finished, drawId: matchUps[3].drawId, outcome });
    if (scored.error) throw new Error(scored.error.message);
    engine.setMatchUpCalledAt({ matchUpId: called, drawId: matchUps[0].drawId, calledAt: new Date().toISOString() });
    await dev.tmx2db.addTournament(engine.getTournament().tournamentRecord);
    return { tournamentId: tournamentRecord.tournamentId as string, called, late, upcoming, finished };
  }, DATE);
}

test.describe('Journey 229 — schedule grid cell layouts', () => {
  let seeded: Seed;

  test.beforeEach(async ({ page }) => {
    await page.clock.setFixedTime(new Date(`${DATE}T10:00:00`));
    await page.goto('/');
    await waitForAppReady(page);
    await initDevBridge(page);
    await resetState(page);
    await page.evaluate(() => localStorage.clear());
    seeded = await seed(page);
    const tournament = new TournamentPage(page);
    await tournament.goto(seeded.tournamentId);
    await tournament.navigateToScheduling();
    await expect(page.locator(GRID)).toBeVisible();
  });

  const cell = (page: Page, matchUpId: string) =>
    page.locator(`${GRID} .spl-grid-cell[data-matchup-id="${matchUpId}"]`);

  test('a two-court grid opens in Tiles, with each state drawn', async ({ page }) => {
    await expect(page.locator(GRID)).toHaveAttribute('data-cell-layout', 'tiles');
    await expect(page.locator(SELECT)).toHaveValue('auto');
    await expect(page.locator(`${GRID} .spl-grid-cell--tiles[data-state]`)).toHaveCount(4);

    await expect(cell(page, seeded.called)).toHaveAttribute('data-state', 'called');
    await expect(cell(page, seeded.called).locator('.spl-gc-status')).toHaveText('Called');
    await expect(cell(page, seeded.upcoming)).toHaveAttribute('data-state', 'scheduled');
    await expect(cell(page, seeded.upcoming).locator('.spl-gc-time')).toHaveText('11:00');
    await expect(cell(page, seeded.upcoming).locator('.spl-gc-name')).toHaveCount(2);

    // "Not before" is a qualifier beside the status, with its full words on hover.
    await expect(cell(page, seeded.upcoming).locator('.spl-gc-mod')).toHaveText('NB');
    await expect(cell(page, seeded.upcoming).locator('.spl-gc-mod')).toHaveAttribute('title', /Not before/i);

    // A result is printed per side, set by set; the tiebreak loser carries its points.
    const finished = cell(page, seeded.finished);
    await expect(finished).toHaveAttribute('data-state', 'done');
    await expect(finished.locator('.spl-gc-status')).toHaveText('Final');
    await expect(finished.locator('.spl-gc-side[data-side="1"] .spl-gc-set')).toHaveText(['7', '6']);
    await expect(finished.locator('.spl-gc-side[data-side="2"] .spl-gc-set')).toHaveText(['64', '3']);
    await expect(finished.locator('.spl-gc-side[data-winner="true"]')).toHaveAttribute('data-side', '1');
    // A finished matchUp is never late, however long ago its time was.
    await expect(finished.locator('.spl-gc-time')).not.toHaveAttribute('data-late', 'true');

    // An hour past its time and never called: the clock is boxed and the wait is printed.
    const late = cell(page, seeded.late);
    await expect(late).toHaveAttribute('data-state', 'waiting');
    await expect(late.locator('.spl-gc-time')).toHaveAttribute('data-late', 'true');
    await expect(late.locator('.spl-gc-foot')).toContainText('Waiting');
    await expect(late.locator('.spl-gc-late')).toHaveText('+1h 0m');

    // No ruled lines: the cells are separated by a real gap.
    const gap = await page.locator(GRID).evaluate((grid) => getComputedStyle(grid).columnGap);
    expect(Number.parseFloat(gap)).toBeGreaterThanOrEqual(8);
  });

  test('the choice redraws the grid and survives a reload', async ({ page }) => {
    await page.locator(SELECT).selectOption('draw');
    await expect(page.locator(GRID)).toHaveAttribute('data-cell-layout', 'draw');
    await expect(page.locator(`${GRID} .spl-grid-cell--draw[data-state]`)).toHaveCount(4);
    await expect(cell(page, seeded.late).locator('.spl-gc-panel .spl-gc-late')).toHaveText('+1h 0m');
    expect(await page.evaluate((key) => localStorage.getItem(key), STORAGE_KEY)).toBe('draw');

    await page.locator(SELECT).selectOption('classic');
    await expect(page.locator(GRID)).toHaveAttribute('data-cell-layout', 'classic');
    await expect(page.locator(`${GRID} .spl-grid-cell--layout`)).toHaveCount(0);
    await expect(cell(page, seeded.upcoming).locator('.spl-grid-cell__time')).toContainText('11:00');
    const gap = await page.locator(GRID).evaluate((grid) => getComputedStyle(grid).columnGap);
    expect(Number.parseFloat(gap)).toBe(1);

    await page.reload();
    await waitForAppReady(page);
    await expect(page.locator(GRID)).toHaveAttribute('data-cell-layout', 'classic');
    await expect(page.locator(SELECT)).toHaveValue('classic');

    // Back to Auto forgets the choice, and two courts are Tiles again.
    await page.locator(SELECT).selectOption('auto');
    await expect(page.locator(GRID)).toHaveAttribute('data-cell-layout', 'tiles');
    expect(await page.evaluate((key) => localStorage.getItem(key), STORAGE_KEY)).toBeNull();
  });

  test('search highlights a matched cell readably, in a fixed layout and in the classic one', async ({ page }) => {
    const search = page.locator(SEARCH);
    const called = cell(page, seeded.called);
    const name = (await called.locator('.spl-gc-name').first().textContent()) ?? '';
    expect(name.length).toBeGreaterThan(2);

    await search.fill(name);
    await expect(called).toHaveClass(/spl-cell--search-match/);
    await expect(cell(page, seeded.upcoming)).not.toHaveClass(/spl-cell--search-match/);
    // The component's highlight fill, not this cell's own state fill; and its text in the ordinary colour.
    const paint = await called.evaluate((el) => {
      const probe = document.createElement('span');
      probe.style.backgroundColor = 'var(--chc-bg-highlight)';
      probe.style.color = 'var(--sp-text)';
      el.appendChild(probe);
      const expected = { background: getComputedStyle(probe).backgroundColor, color: getComputedStyle(probe).color };
      probe.remove();
      const actual = { background: getComputedStyle(el).backgroundColor, color: getComputedStyle(el).color };
      return { expected, actual, outline: getComputedStyle(el).outlineStyle };
    });
    expect(paint.actual).toEqual(paint.expected);
    expect(paint.outline).toBe('solid');

    await search.fill('');
    await expect(called).not.toHaveClass(/spl-cell--search-match/);

    // The classic cell keeps its own highlight and takes neither the class nor the fill.
    await page.locator(SELECT).selectOption('classic');
    await page.locator(SEARCH).fill(name);
    await expect(cell(page, seeded.called)).toHaveClass(/sch2-search-highlight/);
    await expect(cell(page, seeded.called)).not.toHaveClass(/spl-cell--search-match/);
  });

  test('the Now strip, the column headers and Min Width follow the layout', async ({ page }) => {
    const stripCell = page.locator(`.spl-active-strip .spl-grid-cell[data-matchup-id="${seeded.called}"]`);
    await expect(stripCell).toHaveClass(/spl-grid-cell--tiles/);
    await expect(stripCell).toHaveClass(/spl-grid-cell--compact/);
    await expect(stripCell.locator('.spl-gc-foot')).toHaveCount(0);
    await expect(stripCell.locator('.spl-gc-name')).toHaveCount(2);

    // The strip cell sits over the court its matchUp is on in the grid below.
    const left = async (selector: string) => (await page.locator(selector).first().boundingBox())?.x ?? Number.NaN;
    const stripLeft = await left(`.spl-active-strip-cell:has([data-matchup-id="${seeded.called}"])`);
    const gridLeft = await left(`[data-cell-layout] .spl-grid-cell[data-matchup-id="${seeded.called}"]`);
    expect(Math.abs(stripLeft - gridLeft)).toBeLessThanOrEqual(1);

    // The sticky column headers sit below the strip, whatever height its cells came to.
    const measured = () =>
      page.evaluate(() => {
        const strip = document.querySelector<HTMLElement>('.spl-active-strip')!;
        const wrapper = strip.parentElement!;
        return {
          strip: strip.offsetHeight,
          offset: getComputedStyle(wrapper).getPropertyValue('--strip-offset').trim(),
        };
      });
    // Both sides from one read: `.toBe(<await …>)` would fix the expected height before polling, and the strip may
    // still be growing then.
    const offsetMatchesStrip = async () => {
      const { offset, strip } = await measured();
      return offset === `${strip}px` ? 'aligned' : `--strip-offset ${offset} vs strip ${strip}px`;
    };
    await expect.poll(offsetMatchesStrip).toBe('aligned');
    expect((await measured()).strip).toBeGreaterThan(60);

    // Min Width starts at the layout's floor, so no step is a no-op; the classic cell keeps its own.
    const width = page.locator('[data-grid-width-control]');
    await expect(width).toContainText('200px');
    await page.locator(SELECT).selectOption('classic');
    await expect(page.locator('[data-grid-width-control]')).toContainText('110px');
    await expect(page.locator(`.spl-active-strip .spl-grid-cell[data-matchup-id="${seeded.called}"]`)).not.toHaveClass(
      /spl-grid-cell--layout/,
    );
    await expect.poll(offsetMatchesStrip).toBe('aligned');
  });

  // CA, 27 December 2026: "on the furthest right column, there is no padding between the right edge of the matchUp
  // cards and the column". Measured on the tracks themselves, so it holds at any viewport width or court count.
  test('the last court stands off the right edge as the courts stand off each other, under the strip too', async ({
    page,
  }) => {
    const geometry = () =>
      page.evaluate(() => {
        const cell = document.querySelector<HTMLElement>('[data-cell-layout] .spl-grid-cell[data-matchup-id]')!;
        const grid = cell.parentElement!.parentElement!;
        const strip = document.querySelector<HTMLElement>('.spl-active-strip--grid')!;
        const tracks = (el: HTMLElement) => {
          const style = getComputedStyle(el);
          const gap = Number.parseFloat(style.columnGap) || 0;
          let x = el.getBoundingClientRect().left + Number.parseFloat(style.paddingLeft);
          return style.gridTemplateColumns.split(' ').map((width) => {
            const track = [Math.round(x), Math.round(x + Number.parseFloat(width))];
            x += Number.parseFloat(width) + gap;
            return track;
          });
        };
        const gridTracks = tracks(grid);
        return {
          gap: Number.parseFloat(getComputedStyle(grid).columnGap),
          room: Math.round(grid.getBoundingClientRect().right) - gridTracks.at(-1)![1],
          spill: grid.scrollWidth - grid.clientWidth,
          stripMatches: JSON.stringify(tracks(strip)) === JSON.stringify(gridTracks),
        };
      });

    const tiles = await geometry();
    expect(tiles.gap).toBe(8);
    expect(tiles.room).toBe(tiles.gap);
    expect(tiles.spill).toBeLessThanOrEqual(0);
    expect(tiles.stripMatches).toBe(true);

    // The classic grid is ruled edge to edge: no room after the last court, and still no spill.
    await page.locator(SELECT).selectOption('classic');
    await expect.poll(async () => (await geometry()).room).toBe(0);
    const classic = await geometry();
    expect(classic.spill).toBeLessThanOrEqual(0);
    expect(classic.stripMatches).toBe(true);
  });
});
