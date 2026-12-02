import { PROFILE_EMPTY_TOURNAMENT, seedTournament } from '../helpers/seed';
import { version as factoryVersion } from 'tods-competition-factory';
import { initDevBridge } from '../helpers/dev-bridge';
import { expect, test } from '@playwright/test';

test('version notices coexist, explain the mismatch and reload only on Update', async ({ page }) => {
  const [major, minor, patch] = factoryVersion().split('.').map(Number);
  let server = `${major}.${minor}.${patch + 1}`;
  let deployed = '999.0.0';
  await page.route('**/factory/version', (route) => route.fulfill({ json: { version: server } }));
  await page.route('**/version.json?*', (route) => route.fulfill({ json: { version: deployed } }));
  await page.goto('/#/tournaments');
  const update = page.getByRole('button', { name: 'Update', exact: true });
  const version = page.getByRole('button', { name: 'Version', exact: true });
  await expect(update).toBeVisible();
  await expect(version).toHaveAttribute('data-level', 'patch');
  await expect(page.locator('button + button + #themeToggle')).toHaveCount(1);
  await expect(page.getByRole('tooltip')).toHaveCount(0);
  await update.hover();
  await expect(page.getByRole('tooltip').filter({ hasText: deployed })).toBeVisible();
  await version.hover();
  await expect(page.getByText(/Factory patch mismatch/)).toBeVisible();

  for (const [level, next] of [
    ['minor', `${major}.${minor + 1}.0`],
    ['major', `${major + 1}.0.0`],
  ]) {
    server = next;
    await page.evaluate(() => document.dispatchEvent(new Event('visibilitychange')));
    await expect(version).toHaveAttribute('data-level', level);
    await version.click();
    await expect(page.getByRole('tooltip').filter({ hasText: next })).toContainText(
      `Factory ${level} version mismatch`,
    );
  }
  await expect(page.getByRole('tooltip').filter({ hasText: 'Tournament changes are blocked' })).toBeVisible();
  await version.press('Escape');
  await expect(page.getByText(/Factory major version mismatch/)).toBeHidden();

  server = factoryVersion();
  deployed = '0.0.1';
  await Promise.all([page.waitForEvent('domcontentloaded'), update.click()]);
  await initDevBridge(page);
  await expect(update).toHaveCount(0);
  await expect(version).toHaveCount(0);
});

test('Account offers Tournaments from an open tournament', async ({ page }) => {
  await page.goto('/#/tournaments');
  await initDevBridge(page);
  await seedTournament(page, PROFILE_EMPTY_TOURNAMENT);
  await page.locator('#login').click();
  const menu = page.getByRole('tooltip').filter({ hasText: 'Account' });
  await menu.getByText('Tournaments', { exact: true }).click();
  await expect(page).toHaveURL(/#\/tournaments$/);
  await page.locator('#login').click();
  await expect(menu).toBeVisible();
  await expect(menu.getByText('Tournaments', { exact: true })).toHaveCount(0);
  await page.emulateMedia({ reducedMotion: 'reduce' });
  await expect(page.locator('#provider')).toHaveCSS('animation-name', 'none');
});
