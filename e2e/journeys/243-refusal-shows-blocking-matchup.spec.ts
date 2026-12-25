import { initDevBridge, resetState, waitForAppReady } from '../helpers/dev-bridge';
import { test, expect, type Page } from '@playwright/test';
import { enterScore } from '../helpers/enterScore';
import { S } from '../helpers/selectors';

/**
 * Journey 243 — a refusal that names the result in its way offers to show it, in its own structure.
 *
 * Since factory 8.7.0 a clear or correction refused because of a later entered result names that result in
 * `context.blockingMatchUpId`, and the release notes ask clients to show it. TMX names the match in the toast and
 * offers Show, which goes to the structure holding it and highlights it, through the same pending focus the
 * schedule's "View draw" uses (journey 56). Mentat `planning/TMX_BLOCKING_MATCHUP_NAVIGATION.md`.
 *
 * The case: a first-match-loser consolation draw, exits propagated. Main 1/1 is played, so its loser plays
 * Consolation 1/1, and that result is entered. Correcting Main 1/1 to a walkover is then refused
 * (`ERR_UNCHANGED_CANNOT_CHANGE_OUTCOME`): the consolation result fixes it as a played result. The blocker is in the
 * OTHER structure, so Show has to switch structures, not only scroll.
 *
 * The correction goes through `dev.mutationRequest` without a callback, which reaches `mutationRequest`'s own toast,
 * one of the refusal paths wired to the helper. TMX e2e does not drive the score modal (see helpers/enterScore).
 */

const TOAST = '.notification';
const NAMED = "This result can't be changed:";
const SHOW = 'Show match';

type Seeded = {
  tournamentId: string;
  eventId: string;
  drawId: string;
  mainStructureId: string;
  consolationStructureId: string;
  ids: Record<string, string>;
};

/** `ids` keys are `<structureName>|<round>|<position>`. */
async function seed(page: Page, tournamentId: string): Promise<Seeded> {
  return page.evaluate(async (tournamentId) => {
    await dev.tmx2db.initDB();
    const { tournamentRecord } = dev.factory.mocksEngine.generateTournamentRecord({
      drawProfiles: [{ eventName: 'Singles', drawSize: 8, drawType: 'FIRST_MATCH_LOSER_CONSOLATION' }],
      tournamentAttributes: { tournamentId },
      tournamentName: 'E2E Blocking MatchUp',
      setState: true,
      nonRandom: 1,
    });
    await dev.load({ tournamentRecord });
    const matchUps: any[] = dev.factory.competitionEngine.allTournamentMatchUps({}).matchUps || [];
    const ids: Record<string, string> = {};
    const structureIds: Record<string, string> = {};
    for (const m of matchUps) {
      ids[`${m.structureName}|${m.roundNumber}|${m.roundPosition}`] = m.matchUpId;
      structureIds[m.structureName] = m.structureId;
    }
    return {
      tournamentId,
      eventId: matchUps[0].eventId,
      drawId: matchUps[0].drawId,
      mainStructureId: structureIds.Main,
      consolationStructureId: structureIds.Consolation,
      ids,
    };
  }, tournamentId);
}

/** Send a correction the way any caller without its own callback does: mutationRequest shows the refusal. */
const correctToWalkover = (page: Page, { drawId, matchUpId }: { drawId: string; matchUpId: string }) =>
  page.evaluate(
    (p) =>
      dev.mutationRequest({
        methods: [
          {
            method: 'setMatchUpStatus',
            params: {
              allowChangePropagation: true,
              propagateExitStatus: true,
              outcome: { matchUpStatus: 'WALKOVER', winningSide: 1 },
              matchUpId: p.matchUpId,
              drawId: p.drawId,
            },
          },
        ],
      }),
    { drawId, matchUpId },
  );

const matchUpStatus = (page: Page, matchUpId: string): Promise<string | undefined> =>
  page.evaluate(
    (id) =>
      (dev.factory.competitionEngine.allTournamentMatchUps({}).matchUps || []).find((m: any) => m.matchUpId === id)
        ?.matchUpStatus,
    matchUpId,
  );

test.describe('journey 243 — a refusal shows the result in its way', () => {
  test.beforeEach(async ({ page }) => {
    await page.goto('/');
    await waitForAppReady(page);
    await initDevBridge(page);
    await resetState(page);
  });

  test('a refused correction names the consolation result and Show highlights it there', async ({ page }) => {
    const seeded = await seed(page, 'e2e-blocking-matchup');
    const { drawId, ids } = seeded;
    const score = (key: string) =>
      enterScore(page, { drawId, matchUpId: ids[key], scoreString: '6-1 6-1', winningSide: 1 });
    await score('Main|1|1');
    await score('Main|1|2');
    // the two main-draw losers meet in the consolation, and that result is entered
    await score('Consolation|1|1');
    await expect.poll(() => matchUpStatus(page, ids['Consolation|1|1']), { timeout: 10_000 }).toBe('COMPLETED');

    // the director is on the main draw
    const { tournamentId, eventId, mainStructureId, consolationStructureId } = seeded;
    await page.goto(`/#/tournament/${tournamentId}/event/${eventId}/draw/${drawId}/structure/${mainStructureId}`);
    await expect(page.locator(S.DRAWS_VIEW)).toBeVisible({ timeout: 10_000 });

    await correctToWalkover(page, { drawId, matchUpId: ids['Main|1|1'] });

    // the refusal names the match in the way, and the correction was not applied
    const toast = page.locator(TOAST).filter({ hasText: NAMED });
    await expect(toast).toBeVisible({ timeout: 10_000 });
    await expect(toast).toContainText('depends on it');
    expect(await matchUpStatus(page, ids['Main|1|1'])).toBe('COMPLETED');

    // Show goes to the consolation structure and highlights the blocking matchUp there
    await toast.getByRole('button', { name: SHOW }).click();
    await expect(page).toHaveURL(new RegExp(`/structure/${consolationStructureId}`), { timeout: 10_000 });
    const target = page.locator(`${S.DRAWS_VIEW} [id="${ids['Consolation|1|1']}"]`).first();
    await expect(target).toHaveClass(/matchup-highlight/, { timeout: 5_000 });
  });

  test('a refusal that names no blocker keeps its old message, with no Show', async ({ page }) => {
    const { drawId } = await seed(page, 'e2e-blocking-none');
    // a refusal for a reason that is not a later result: the matchUp does not exist
    await page.evaluate(
      (p) =>
        dev.mutationRequest({
          methods: [
            { method: 'setMatchUpStatus', params: { drawId: p.drawId, matchUpId: 'no-such-matchUp', outcome: {} } },
          ],
        }),
      { drawId },
    );
    const toast = page.locator(TOAST).last();
    await expect(toast).toBeVisible({ timeout: 10_000 });
    await expect(toast.getByRole('button', { name: SHOW })).toHaveCount(0);
  });
});
