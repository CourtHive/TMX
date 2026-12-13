import {
  layoutMinCourtWidth,
  readUserCellLayout,
  resolveCellLayout,
  rootFontPx,
  writeUserCellLayout,
} from './userCellLayout';
import { afterEach, beforeEach, describe, expect, it, vi } from 'vitest';

describe('userCellLayout — the grid cell layout preference', () => {
  // Vitest's node environment has no `localStorage`: stub an in-memory one per test.
  beforeEach(() => {
    const store = new Map<string, string>();
    vi.stubGlobal('localStorage', {
      getItem: (key: string) => store.get(key) ?? null,
      setItem: (key: string, value: string) => void store.set(key, value),
      removeItem: (key: string) => void store.delete(key),
    });
  });
  afterEach(() => vi.unstubAllGlobals());

  it('falls back to auto when storage is unavailable', () => {
    vi.stubGlobal('localStorage', {
      getItem: () => {
        throw new Error('denied');
      },
      setItem: () => {
        throw new Error('denied');
      },
    });
    expect(readUserCellLayout()).toBe('auto');
    expect(() => writeUserCellLayout('tiles')).not.toThrow();
  });

  it('is auto until the user chooses, and ignores a value it does not know', () => {
    expect(readUserCellLayout()).toBe('auto');
    localStorage.setItem('schedule2:cell-layout', 'mosaic');
    expect(readUserCellLayout()).toBe('auto');
  });

  it('stores a choice, and forgets it when set back to auto', () => {
    writeUserCellLayout('draw');
    expect(readUserCellLayout()).toBe('draw');
    writeUserCellLayout('auto');
    expect(readUserCellLayout()).toBe('auto');
    expect(localStorage.getItem('schedule2:cell-layout')).toBeNull();
  });

  it('follows the court count on auto: tiles for a small grid, classic for a large one', () => {
    expect(resolveCellLayout(6)).toBe('tiles');
    expect(resolveCellLayout(10)).toBe('tiles');
    expect(resolveCellLayout(11)).toBe('classic');
    expect(resolveCellLayout(0)).toBe('classic');
  });

  it('lets a stored choice win over the court count, in both directions', () => {
    writeUserCellLayout('classic');
    expect(resolveCellLayout(4)).toBe('classic');
    writeUserCellLayout('cards');
    expect(resolveCellLayout(24)).toBe('cards');
  });

  it('raises the court width floor for a fixed layout and leaves the classic one alone', () => {
    expect(layoutMinCourtWidth('classic', 110)).toBe(110);
    expect(layoutMinCourtWidth('tiles', 110)).toBe(200);
    expect(layoutMinCourtWidth('draw', 260)).toBe(260);
  });

  it('scales the fixed layouts floor with the font size setting, in steps the stepper can show', () => {
    expect(layoutMinCourtWidth('tiles', 110, 13)).toBe(170);
    expect(layoutMinCourtWidth('tiles', 110, 16)).toBe(200);
    expect(layoutMinCourtWidth('tiles', 110, 20)).toBe(250);
    // The classic cell's floor is the user's own, whatever the font size.
    expect(layoutMinCourtWidth('classic', 110, 20)).toBe(110);
  });
});

describe('rootFontPx — the root font size without a computed-style read', () => {
  const root = (value: string) => ({
    style: { getPropertyValue: (name: string) => (name === '--tmx-font-size' ? value : '') },
  });

  it('reads the font size setting the theme service writes on the root', () => {
    expect(rootFontPx(root('18px'))).toBe(18);
    expect(rootFontPx(root('13px'))).toBe(13);
  });

  it('falls back to the stylesheet default when the setting was never applied, or there is no document', () => {
    expect(rootFontPx(root(''))).toBe(16);
    expect(rootFontPx(undefined)).toBe(16);
  });
});
