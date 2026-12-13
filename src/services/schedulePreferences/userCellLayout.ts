/**
 * Per-user preference for how the schedule grid draws its cells.
 *
 * Local-only (localStorage), as the minimum court width is: two directors on the same tournament can
 * prefer different densities, so this is not a tournament extension.
 *
 * `auto` is the absence of a choice. It follows the court count (courthive-components
 * `defaultScheduleCellLayout`): Tiles on a grid of few courts, where there is room for larger type,
 * and the classic cell above that. A stored choice always wins (CA, 2026-12-12).
 */
import { defaultScheduleCellLayout } from 'courthive-components';

// constants and types
import type { ScheduleCellLayout } from 'courthive-components';

export type CellLayoutChoice = 'auto' | ScheduleCellLayout;

export const CELL_LAYOUT_CHOICES: CellLayoutChoice[] = ['auto', 'tiles', 'cards', 'draw', 'classic'];

/**
 * The fixed layouts need this much court width; below it names are mostly ellipsis. In rem, because
 * the layouts are: the user's font size setting scales the cells, and the floor has to follow.
 */
export const LAYOUT_MIN_COURT_WIDTH_REM = 12.5;
const WIDTH_STEP = 10;

/**
 * The root font size in px: what the font size setting changes. 16 where there is no document.
 *
 * Read from the `--tmx-font-size` the theme service sets on `<html>` (theme.css: `html { font-size:
 * var(--tmx-font-size, 16px) }`), not from `getComputedStyle`: the strip calls this on every refresh, right after
 * the DOM changed, and a computed-style read there forced a style and layout pass of the whole schedule grid.
 */
export function rootFontPx(
  root: { style: { getPropertyValue(name: string): string } } | undefined = globalThis.document?.documentElement,
): number {
  if (!root) return 16;
  return Number.parseFloat(root.style.getPropertyValue('--tmx-font-size')) || 16;
}

const STORAGE_KEY = 'schedule2:cell-layout';

export function readUserCellLayout(): CellLayoutChoice {
  let raw: string | null;
  try {
    raw = localStorage.getItem(STORAGE_KEY);
  } catch {
    return 'auto';
  }
  return CELL_LAYOUT_CHOICES.includes(raw as CellLayoutChoice) ? (raw as CellLayoutChoice) : 'auto';
}

export function writeUserCellLayout(choice: CellLayoutChoice): void {
  try {
    if (choice === 'auto') localStorage.removeItem(STORAGE_KEY);
    else localStorage.setItem(STORAGE_KEY, choice);
  } catch {
    // storage unavailable — preference is ephemeral for this session
  }
}

/** The layout a grid of `courtCount` visible courts is drawn in. */
export function resolveCellLayout(
  courtCount: number,
  choice: CellLayoutChoice = readUserCellLayout(),
): ScheduleCellLayout {
  return choice === 'auto' ? defaultScheduleCellLayout(courtCount) : choice;
}

/** The court column floor for a layout: the user's own minimum, raised to what a fixed layout needs. */
export function layoutMinCourtWidth(layout: ScheduleCellLayout, userMinimum: number, fontPx = rootFontPx()): number {
  if (layout === 'classic') return userMinimum;
  // Rounded up to the stepper's step, so the floor is a value the stepper can show.
  const floor = Math.ceil((LAYOUT_MIN_COURT_WIDTH_REM * fontPx) / WIDTH_STEP) * WIDTH_STEP;
  return Math.max(userMinimum, floor);
}
