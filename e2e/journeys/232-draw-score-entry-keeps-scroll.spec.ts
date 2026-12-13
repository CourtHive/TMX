import { initDevBridge, resetState, waitForAppReady } from '../helpers/dev-bridge';
import { test, expect, type Page } from '@playwright/test';

/**
 * Journey 232 — entering a score on a structure keeps the draw where the operator left it.
 *
 * Reported by IONSport (2026-12): score entry on a structure on the draws page scrolled back to the top, so on a
 * 128 draw every result sent the operator hunting for the next match.
 */

const DIALOG = '.chc-sec';
const DIALOG_SUBMIT = '.chc-sec-btn-primary';
const DIALOG_INPUT = (set: number, side: number) => `input.chc-sec-set-input[data-set="${set}"][data-side="${side}"]`;
const INLINE = (matchUpId: string) => `.chc-inline-scoring-wrapper[data-matchup-id="${matchUpId}"]`;

type Seeded = { tournamentId: string; eventId: string; drawId: string; matchUpId: string };

/** A 128 draw, optionally shown in a named composition, and a round-1 match far down it. */
async function seedLargeDraw(page: Page, compositionName?: string): Promise<Seeded> {
  return page.evaluate(async (compositionName) => {
    await dev.tmx2db.initDB();
    const { tournamentRecord } = dev.factory.mocksEngine.generateTournamentRecord({
      drawProfiles: [{ eventName: 'Singles', drawSize: 128, drawType: 'SINGLE_ELIMINATION' }],
      tournamentAttributes: { tournamentId: 'e2e-draw-score-scroll' },
      tournamentName: 'E2E Draw Score Scroll',
      setState: true,
      nonRandom: 1,
    });
    const drawId = tournamentRecord.events[0].drawDefinitions[0].drawId;
    if (compositionName) {
      const added = dev.factory.tournamentEngine.addDrawDefinitionExtension({
        drawId,
        extension: { name: dev.factory.factoryConstants.extensionConstants.DISPLAY, value: { compositionName } },
      });
      if (added.error) throw new Error(JSON.stringify(added.error));
    }
    await dev.load({ tournamentRecord: dev.factory.tournamentEngine.getTournament().tournamentRecord });
    const round1 = (dev.factory.competitionEngine.allTournamentMatchUps({}).matchUps || [])
      .filter((m: any) => m.matchUpStatus !== 'BYE' && m.roundNumber === 1)
      .sort((a: any, b: any) => a.roundPosition - b.roundPosition);
    return {
      tournamentId: tournamentRecord.tournamentId,
      eventId: tournamentRecord.events[0].eventId,
      drawId,
      matchUpId: round1[round1.length - 4].matchUpId,
    };
  }, compositionName);
}

/** Every scrolled element from the matchUp up, and the window. */
async function scrollState(page: Page, matchUpId: string) {
  return page.evaluate((id) => {
    const out: Record<string, number> = { window: Math.round(window.scrollY) };
    let el: HTMLElement | null = document.getElementById(id);
    while (el) {
      if (el.scrollHeight > el.clientHeight + 1 && getComputedStyle(el).overflowY !== 'visible')
        out[`${el.tagName}.${String(el.className).split(' ')[0]}`] = Math.round(el.scrollTop);
      el = el.parentElement;
    }
    return out;
  }, matchUpId);
}

const winningSideOf = (page: Page, matchUpId: string) =>
  page.evaluate(
    (id) =>
      dev.factory.tournamentEngine.allTournamentMatchUps({ matchUpFilters: { matchUpIds: [id] } }).matchUps[0]
        ?.winningSide,
    matchUpId,
  );

/** Open the draw and bring the seeded match into view; returns where everything is scrolled. */
async function openAtMatch(page: Page, seed: Seeded) {
  await page.goto(`/#/tournament/${seed.tournamentId}/event/${seed.eventId}/draw/${seed.drawId}`);
  const matchUp = page.locator(`[id="${seed.matchUpId}"]`).first();
  await expect(matchUp).toBeAttached({ timeout: 15_000 });
  await matchUp.scrollIntoViewIfNeeded();
  await page.waitForTimeout(500);
  const before = await scrollState(page, seed.matchUpId);
  // CONTROL: the match is far enough down that "back to the top" is a different state
  expect(Math.max(...Object.values(before))).toBeGreaterThan(200);
  return { matchUp, before };
}

test.describe('Journey 232 — score entry keeps the draw scroll position', () => {
  test.beforeEach(async ({ page }) => {
    await page.goto('/');
    await waitForAppReady(page);
    await initDevBridge(page);
    await resetState(page);
  });

  for (const composition of [undefined, 'Scoreboard', 'Australian']) {
    test(`the score entry dialog (${composition ?? 'default'}): a result far down a 128 draw leaves the view where it was`, async ({
      page,
    }) => {
      const seed = await seedLargeDraw(page, composition);
      const { matchUp, before } = await openAtMatch(page, seed);

      // an unscored side's score area reads "[Score]"; a click on the name opens the participant menu instead
      await matchUp.getByText('[Score]').first().click();
      const dialog = page.locator(DIALOG);
      await expect(dialog).toBeVisible({ timeout: 10_000 });
      await page.locator(DIALOG_INPUT(1, 1)).fill('6');
      await page.locator(DIALOG_INPUT(1, 2)).fill('3');
      await page.locator(DIALOG_INPUT(2, 1)).waitFor({ state: 'visible' });
      await page.locator(DIALOG_INPUT(2, 1)).fill('6');
      await page.locator(DIALOG_INPUT(2, 2)).fill('4');
      await dialog.locator(DIALOG_SUBMIT).click();
      await expect(dialog).toHaveCount(0);
      await expect.poll(() => winningSideOf(page, seed.matchUpId)).toBe(1);
      await page.waitForTimeout(500);

      expect(await scrollState(page, seed.matchUpId)).toEqual(before);
    });
  }

  test('inline scoring: finishing a match on the structure leaves the view where it was', async ({ page }) => {
    const seed = await seedLargeDraw(page, 'InlineScoring');
    const { before } = await openAtMatch(page, seed);

    // games mode: each click on side 1's game score adds a game; 6-0 6-0 completes the match, Submit records it
    const wrapper = page.locator(INLINE(seed.matchUpId));
    for (let game = 0; game < 12; game++) {
      await wrapper.locator('.chc-score-wrapper--side1 .chc-inline-scoring-clickable').first().click();
    }
    await wrapper.locator('.chc-is-submit').click();
    await expect.poll(() => winningSideOf(page, seed.matchUpId)).toBe(1);
    await page.waitForTimeout(500);

    expect(await scrollState(page, seed.matchUpId)).toEqual(before);
  });
});
