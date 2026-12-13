import type { Page } from '@playwright/test';

/**
 * Draw the schedule grid with the classic cell, whatever the court count.
 *
 * With nothing chosen the grid follows the court count, and the small tournaments these journeys seed
 * open in Tiles (journey 229 covers the fixed layouts). A journey that asserts the classic cell's own
 * markup (`.spl-grid-cell__score`, `.spl-grid-cell__time`) says so by calling this, after any
 * `localStorage.clear()` and before it opens the schedule.
 */
export async function useClassicGridCells(page: Page): Promise<void> {
  await page.evaluate(() => localStorage.setItem('schedule2:cell-layout', 'classic'));
}
