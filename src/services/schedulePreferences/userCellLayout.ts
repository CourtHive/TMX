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

/** The fixed layouts need this much court width; below it names are mostly ellipsis. */
export const LAYOUT_MIN_COURT_WIDTH = 200;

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
export function layoutMinCourtWidth(layout: ScheduleCellLayout, userMinimum: number): number {
  return layout === 'classic' ? userMinimum : Math.max(userMinimum, LAYOUT_MIN_COURT_WIDTH);
}
