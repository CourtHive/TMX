import { describe, expect, it } from 'vitest';

import { captureDrawScroll, DRAW_SCROLL_HOST, restoreDrawScroll } from './drawScrollMemory';

const box = (scrollTop = 0, scrollLeft = 0) => ({ scrollTop, scrollLeft });
const rootOf = (containers: { scrollTop: number; scrollLeft: number }[]) => ({
  querySelectorAll: (selector: string) => (selector === DRAW_SCROLL_HOST ? containers : []),
});
const windowAt = (scrollX: number, scrollY: number) => {
  const win = {
    scrollX,
    scrollY,
    scrollTo: ({ left, top }: { left: number; top: number }) => Object.assign(win, { scrollX: left, scrollY: top }),
  };
  return win;
};

describe('draw scroll memory', () => {
  it('carries each structure container and the window across a rebuild', () => {
    const win = windowAt(0, 494);
    const scroll = captureDrawScroll(rootOf([box(6345, 120), box(40)]), win);

    // the rebuild: new containers at the top, the window clamped by the briefly empty view
    const rebuilt = [box(), box()];
    win.scrollY = 0;
    restoreDrawScroll(rootOf(rebuilt), scroll, win);

    expect(rebuilt).toEqual([box(6345, 120), box(40)]);
    expect(win.scrollY).toBe(494);
  });

  it('skips a container the rebuilt draw no longer has', () => {
    const win = windowAt(0, 0);
    const scroll = captureDrawScroll(rootOf([box(100), box(200)]), win);
    const rebuilt = [box()];
    restoreDrawScroll(rootOf(rebuilt), scroll, win);
    expect(rebuilt).toEqual([box(100)]);
  });

  it('tolerates a view that is not there', () => {
    const win = windowAt(0, 30);
    const scroll = captureDrawScroll(null, win);
    expect(scroll.containers).toEqual([]);
    restoreDrawScroll(undefined, scroll, win);
    expect(win.scrollY).toBe(30);
  });
});
