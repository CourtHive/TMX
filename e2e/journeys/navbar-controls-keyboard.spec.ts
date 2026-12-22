import { test, expect, type Page } from '@playwright/test';
import { initDevBridge, resetState, waitForAppReady } from '../helpers/dev-bridge';
import { seedTournament, PROFILE_DRAW_GENERATED } from '../helpers/seed';

/**
 * The navbar's controls are buttons with names (Mentat design standards, section 8).
 *
 * They were `<i>` elements with click handlers: the keyboard could not reach them, and their only label was a tooltip
 * shown on hover, and only while the sidebar was collapsed. The tab icons, the home icons, chat, the refresh icon, the
 * theme toggle, stop-impersonating and the account icon are now `<button type="button">`, each with an aria-label.
 */
async function expectNamedButtons(page: Page, container: string): Promise<number> {
  const controls = page.locator(`${container} button:visible`);
  const count = await controls.count();
  for (let i = 0; i < count; i++) {
    const control = controls.nth(i);
    const id = await control.getAttribute('id');
    await expect(control, `${container} button #${id} has no accessible name`).toHaveAccessibleName(/\S/);
  }
  return count;
}

test.describe('navbar controls', () => {
  test.beforeEach(async ({ page }) => {
    await page.goto('/');
    await waitForAppReady(page);
    await initDevBridge(page);
    await resetState(page);
  });

  test('no navbar control is an icon element with an id', async ({ page }) => {
    // every control used to be `<i id=...>`; decorative icons inside buttons carry no id
    await expect(page.locator('#dnav i[id]')).toHaveCount(0);
  });

  test('the home navbar controls are named buttons', async ({ page }) => {
    await page.locator('#homenav').waitFor({ state: 'visible', timeout: 10_000 });
    expect(await expectNamedButtons(page, '#homenav')).toBeGreaterThan(2);
    await expect(page.locator('#themeToggle')).toHaveAccessibleName(/\S/);
    await expect(page.locator('#login')).toHaveAccessibleName(/\S/);
  });

  test('the tournament navbar is named and works from the keyboard', async ({ page }) => {
    const tournamentId = await seedTournament(page, PROFILE_DRAW_GENERATED);
    await page.goto(`/#/tournament/${tournamentId}`);
    await page.locator('#trnynav').waitFor({ state: 'visible', timeout: 10_000 });

    expect(await expectNamedButtons(page, '#trnynav')).toBeGreaterThan(4);
    await expect(page.locator('#p-route')).toHaveAccessibleName('Participants');

    // reached and operated without a pointer: focus, then Enter
    await page.locator('#p-route').focus();
    await expect(page.locator('#p-route')).toBeFocused();
    await page.keyboard.press('Enter');
    await expect(page).toHaveURL(/\/participants/);

    // Tab moves on to the next navbar control rather than skipping the bar
    await page.locator('#o-route').focus();
    await page.keyboard.press('Tab');
    const next = await page.evaluate(() => document.activeElement?.closest('#trnynav') !== null);
    expect(next).toBe(true);
  });
});
