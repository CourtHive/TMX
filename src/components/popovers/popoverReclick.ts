/**
 * A second click on whatever opened a popover closes it.
 *
 * The click handler cannot ask "is my popover open?": tippy hides an open popover on the PRESS that
 * begins a click (its document mousedown listener), so by the time `click` runs the popover is already
 * closing and the handler reopens it. Every popover opened from a click therefore needs to know what was
 * open when the press began. This module records that once, for every tippy instance, in a window
 * capture listener, which runs before tippy's own document listener.
 *
 * A keyboard click (Enter or Space, `detail === 0`) has no press, and tippy hides nothing before it, so
 * the same snapshot is taken at the click instead.
 */
import type { Instance } from 'tippy.js';

let openAtPress: Instance[] = [];

/** Open tippy instances anchored on `target` or one of its ancestors. */
function openTipsAround(target: EventTarget | null): Instance[] {
  const open: Instance[] = [];
  for (let el = target instanceof Element ? target : null; el; el = el.parentElement) {
    const tip = (el as any)._tippy as Instance | undefined;
    if (tip?.state.isVisible) open.push(tip);
  }
  return open;
}

if (typeof window !== 'undefined') {
  window.addEventListener('mousedown', (e) => (openAtPress = openTipsAround(e.target)), true);
  window.addEventListener(
    'click',
    (e) => {
      if (e.detail === 0) openAtPress = openTipsAround(e.target);
    },
    true,
  );
}

/** True when the click being handled began on `tip`'s anchor while `tip` was open: close it, open nothing. */
export function isReclick(tip: Instance | null | undefined): boolean {
  return !!tip && openAtPress.includes(tip);
}
