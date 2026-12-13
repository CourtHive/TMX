/**
 * Where the operator was in a draw, carried across a full re-render of the draw view.
 *
 * Most updates patch the draw in place (morphdom), and the scrolled elements survive them. A full re-render
 * (a finished inline-scored match, a participant filter) empties the view and builds it again, so the structure's
 * scroll container (`.chc-container`, a fixed-height box from courthive-components) is a new element at the top,
 * and the window, briefly holding a shorter page, is clamped. On a 128 draw every result sent the operator back to
 * the first match (IONSport, 2026-12).
 *
 * Containers are matched by position: a re-render of the same draw builds the same structures in the same order.
 * One that no longer exists is skipped; the browser clamps a position the new content cannot reach.
 */

export const DRAW_SCROLL_HOST = '.chc-container';

type Position = { top: number; left: number };
export type DrawScroll = { window: Position; containers: Position[] };

type Scrollable = { scrollTop: number; scrollLeft: number };
type ScrollRoot = { querySelectorAll(selector: string): ArrayLike<Scrollable> } | null | undefined;
type ScrollWindow = { scrollX: number; scrollY: number; scrollTo(options: { left: number; top: number }): void };

export function captureDrawScroll(root: ScrollRoot, win: ScrollWindow = globalThis.window): DrawScroll {
  const containers = Array.from(root?.querySelectorAll(DRAW_SCROLL_HOST) ?? [], (el) => ({
    top: el.scrollTop,
    left: el.scrollLeft,
  }));
  return { window: { top: win?.scrollY ?? 0, left: win?.scrollX ?? 0 }, containers };
}

export function restoreDrawScroll(root: ScrollRoot, scroll: DrawScroll, win: ScrollWindow = globalThis.window): void {
  const containers = Array.from(root?.querySelectorAll(DRAW_SCROLL_HOST) ?? []);
  scroll.containers.forEach((position, index) => {
    const el = containers[index];
    if (!el) return;
    el.scrollTop = position.top;
    el.scrollLeft = position.left;
  });
  win?.scrollTo({ left: scroll.window.left, top: scroll.window.top });
}
