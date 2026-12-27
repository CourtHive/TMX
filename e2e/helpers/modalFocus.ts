import { expect, type Page } from '@playwright/test';

const MODAL = '.chc-modal-dialog';
const OPEN_CALENDAR = '.datepicker-dropdown.active';

/**
 * The open modal holds no focused control, and no picker has opened from a focus.
 *
 * Absence has to outlast every way focus arrives: cModal's first-control focus runs a frame after opening, and a
 * form that names its own field (renderForm `focus: true`) moves focus 200ms later. Asserting at once would pass
 * before either had a chance to run, so the check waits past both first.
 */
export async function expectModalOpensUnfocused(page: Page): Promise<void> {
  await expect(page.locator(MODAL)).toBeVisible({ timeout: 10_000 });
  await page.waitForTimeout(600);
  const focused = await page.evaluate((selector) => {
    const dialog = document.querySelector(selector);
    const active = document.activeElement;
    if (!dialog || !active || active === dialog || !dialog.contains(active)) return null;
    return `${active.tagName.toLowerCase()}${active.className ? '.' + String(active.className).split(' ').join('.') : ''}`;
  }, MODAL);
  expect(focused).toBeNull();
  await expect(page.locator(OPEN_CALENDAR)).toHaveCount(0);
}
