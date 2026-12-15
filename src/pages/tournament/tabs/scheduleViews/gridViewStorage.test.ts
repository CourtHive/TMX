import { afterEach, beforeEach, describe, expect, it, vi } from 'vitest';
import {
  readCatalogPlacement,
  writeCatalogPlacement,
  readInspectorPlacement,
  writeInspectorPlacement,
  readInspectorGeometry,
  writeInspectorGeometry,
  readInspectorVisible,
  readScheduledFilters,
  readScheduledCollapsedGroups,
  resetScheduledCatalogFilters,
  writeScheduledCollapsedGroups,
  readScheduledGroupBy,
  readScheduledSearch,
  readGridWarningBars,
  readSidebarTab,
  writeGridWarningBars,
  writeInspectorVisible,
  writeScheduledFilters,
  writeScheduledGroupBy,
  writeScheduledSearch,
  writeSidebarTab,
} from './gridViewStorage';

// Vitest's node environment has no `localStorage`, so each test stubs an
// in-memory shim. Failing reads / writes are simulated by replacing the
// stub with one whose methods throw — exercises the catch branches in the
// adapters.
function installMemoryStorage(): void {
  const store: Record<string, string> = {};
  vi.stubGlobal('localStorage', {
    getItem: (k: string) => (k in store ? store[k] : null),
    setItem: (k: string, v: string) => {
      store[k] = String(v);
    },
    removeItem: (k: string) => {
      delete store[k];
    },
    clear: () => {
      for (const k of Object.keys(store)) delete store[k];
    },
    key: (i: number) => Object.keys(store)[i] ?? null,
    get length() {
      return Object.keys(store).length;
    },
  });
}

function installThrowingStorage(): void {
  vi.stubGlobal('localStorage', {
    getItem: () => {
      throw new Error('blocked');
    },
    setItem: () => {
      throw new Error('blocked');
    },
    removeItem: () => {
      throw new Error('blocked');
    },
    clear: () => {
      throw new Error('blocked');
    },
    key: () => {
      throw new Error('blocked');
    },
    get length() {
      return 0;
    },
  });
}

beforeEach(() => installMemoryStorage());
afterEach(() => vi.unstubAllGlobals());

// ── sidebar tab ──

describe('sidebar tab', () => {
  it('defaults to `unscheduled` when nothing is persisted', () => {
    expect(readSidebarTab()).toBe('unscheduled');
  });

  it('round-trips both tab values', () => {
    writeSidebarTab('scheduled');
    expect(readSidebarTab()).toBe('scheduled');
    writeSidebarTab('unscheduled');
    expect(readSidebarTab()).toBe('unscheduled');
  });

  it('falls back to `unscheduled` when storage throws', () => {
    installThrowingStorage();
    expect(readSidebarTab()).toBe('unscheduled');
    // write should swallow the throw rather than propagate it
    expect(() => writeSidebarTab('scheduled')).not.toThrow();
  });
});

// ── scheduled search ──

describe('scheduled search', () => {
  it('returns empty string when nothing is persisted', () => {
    expect(readScheduledSearch()).toBe('');
  });

  it('round-trips a non-empty query', () => {
    writeScheduledSearch('Alice');
    expect(readScheduledSearch()).toBe('Alice');
  });

  it('removes the key entirely when the query is empty', () => {
    writeScheduledSearch('Alice');
    expect(localStorage.getItem('schedule2:scheduled-search')).toBe('Alice');
    writeScheduledSearch('');
    expect(localStorage.getItem('schedule2:scheduled-search')).toBeNull();
  });
});

// ── scheduled group-by ──

describe('scheduled group-by', () => {
  it('defaults to `event` when nothing is persisted', () => {
    expect(readScheduledGroupBy()).toBe('event');
  });

  it('round-trips every valid group-by value', () => {
    for (const v of ['event', 'draw', 'round', 'structure', 'time', 'status'] as const) {
      writeScheduledGroupBy(v);
      expect(readScheduledGroupBy()).toBe(v);
    }
  });

  it('falls back to `event` when the stored value is invalid', () => {
    localStorage.setItem('schedule2:scheduled-groupby', 'cosmic');
    expect(readScheduledGroupBy()).toBe('event');
  });
});

// ── scheduled filters ──

const FILTERS_KEY = 'schedule2:scheduled-filters';

describe('scheduled filters', () => {
  it('returns an empty object when nothing is persisted', () => {
    expect(readScheduledFilters()).toEqual({});
  });

  it('round-trips a populated CatalogFilters object', () => {
    const filters = { eventType: 'SINGLES', gender: 'MALE' };
    writeScheduledFilters(filters);
    expect(readScheduledFilters()).toEqual(filters);
  });

  it('removes the key when every filter dimension is empty', () => {
    writeScheduledFilters({ eventType: 'SINGLES' });
    expect(localStorage.getItem(FILTERS_KEY)).not.toBeNull();
    writeScheduledFilters({});
    expect(localStorage.getItem(FILTERS_KEY)).toBeNull();
  });

  it('returns an empty object when stored JSON is malformed', () => {
    localStorage.setItem(FILTERS_KEY, 'not-json');
    expect(readScheduledFilters()).toEqual({});
  });
});

const INSPECTOR_KEY = 'schedule2:inspector-visible';

describe('inspector visibility', () => {
  beforeEach(installMemoryStorage);
  afterEach(() => vi.unstubAllGlobals());

  it('defaults to visible when nothing is stored', () => {
    expect(readInspectorVisible()).toBe(true);
  });

  it('round-trips hidden', () => {
    writeInspectorVisible(false);
    expect(readInspectorVisible()).toBe(false);
  });

  it('round-trips back to visible', () => {
    writeInspectorVisible(false);
    writeInspectorVisible(true);
    expect(readInspectorVisible()).toBe(true);
  });

  it('stores nothing for the default — visible removes the key rather than writing "true"', () => {
    writeInspectorVisible(false);
    expect(localStorage.getItem(INSPECTOR_KEY)).toBe('false');
    writeInspectorVisible(true);
    expect(localStorage.getItem(INSPECTOR_KEY)).toBeNull();
  });

  it('treats any value other than "false" as visible, so malformed storage cannot hide the panel', () => {
    localStorage.setItem(INSPECTOR_KEY, 'nonsense');
    expect(readInspectorVisible()).toBe(true);
    localStorage.setItem(INSPECTOR_KEY, 'FALSE');
    expect(readInspectorVisible()).toBe(true);
  });

  it('falls back to visible when storage throws on read', () => {
    installThrowingStorage();
    expect(readInspectorVisible()).toBe(true);
  });

  it('does not throw when storage throws on write', () => {
    installThrowingStorage();
    expect(() => writeInspectorVisible(false)).not.toThrow();
  });
});

/**
 * The warning-bars preference governs whether warning-severity scheduling issues
 * decorate their grid cells. The failure direction that matters is asymmetric: losing
 * the preference must restore the bars, never remove them, because an operator who never
 * touched the toggle must not silently stop being shown warnings.
 */
const WARNING_BARS_KEY = 'schedule2:grid-warning-bars';

describe('grid warning bars', () => {
  beforeEach(installMemoryStorage);
  afterEach(() => vi.unstubAllGlobals());

  it('defaults to visible when nothing is stored', () => {
    expect(readGridWarningBars()).toBe(true);
  });

  it('round-trips suppressed and back', () => {
    writeGridWarningBars(false);
    expect(readGridWarningBars()).toBe(false);
    writeGridWarningBars(true);
    expect(readGridWarningBars()).toBe(true);
  });

  it('stores nothing for the default — visible removes the key rather than writing "true"', () => {
    writeGridWarningBars(false);
    expect(localStorage.getItem(WARNING_BARS_KEY)).toBe('false');
    writeGridWarningBars(true);
    expect(localStorage.getItem(WARNING_BARS_KEY)).toBeNull();
  });

  it('treats any value other than "false" as visible, so malformed storage cannot hide the bars', () => {
    localStorage.setItem(WARNING_BARS_KEY, 'nonsense');
    expect(readGridWarningBars()).toBe(true);
    localStorage.setItem(WARNING_BARS_KEY, 'FALSE');
    expect(readGridWarningBars()).toBe(true);
  });

  it('falls back to visible when storage throws on read', () => {
    installThrowingStorage();
    expect(readGridWarningBars()).toBe(true);
  });

  it('does not throw when storage throws on write', () => {
    installThrowingStorage();
    expect(() => writeGridWarningBars(false)).not.toThrow();
  });

  it('does not share a key with the Inspector preference', () => {
    // Two booleans in one namespace with adjacent semantics: a copy-paste that reused
    // the Inspector key would pass every test above while hiding the Inspector.
    writeGridWarningBars(false);
    expect(localStorage.getItem(INSPECTOR_KEY)).toBeNull();
    expect(readInspectorVisible()).toBe(true);
  });
});

describe('catalog presentation preferences', () => {
  it('defaults to the current left and docked layout', () => {
    expect(readCatalogPlacement()).toBe('left');
    expect(readInspectorPlacement()).toBe('docked');
    expect(readInspectorGeometry()).toBeUndefined();
  });
  it('round-trips layout and geometry independently of visibility', () => {
    writeCatalogPlacement('bottom');
    writeInspectorPlacement('floating');
    const geometry = { left: 10, top: 20, width: 320, height: 400 };
    writeInspectorGeometry(geometry);
    expect(readCatalogPlacement()).toBe('bottom');
    expect(readInspectorPlacement()).toBe('floating');
    expect(readInspectorGeometry()).toEqual(geometry);
    expect(readInspectorVisible()).toBe(true);
  });
  it('rejects malformed preferences and nonfinite or negative dimensions', () => {
    localStorage.setItem('schedule2:catalog-placement', '"diagonal"');
    localStorage.setItem('schedule2:inspector-placement', '{');
    localStorage.setItem('schedule2:inspector-geometry', JSON.stringify({ left: 0, top: 0, width: -2, height: 30 }));
    expect(readCatalogPlacement()).toBe('left');
    expect(readInspectorPlacement()).toBe('docked');
    expect(readInspectorGeometry()).toBeUndefined();
  });
  it('remains usable when browser storage is blocked', () => {
    installThrowingStorage();
    expect(() => {
      writeCatalogPlacement('bottom');
      writeInspectorPlacement('floating');
    }).not.toThrow();
    expect(readCatalogPlacement()).toBe('left');
    expect(readInspectorGeometry()).toBeUndefined();
  });
});

describe('Scheduled-panel collapsed groups (per tournament visit, in memory)', () => {
  const MENS = 'Men’s Singles';
  afterEach(() => resetScheduledCatalogFilters());

  it('round-trips under the group-by it was collected in, and only that one', () => {
    writeScheduledCollapsedGroups('event', [MENS]);
    expect(readScheduledCollapsedGroups('event')).toEqual([MENS]);
    // A key under one grouping is not a key under another.
    expect(readScheduledCollapsedGroups('time')).toEqual([]);
  });

  it('is cleared by the tournament-load reset, with the filters and search', () => {
    writeScheduledCollapsedGroups('event', [MENS]);
    resetScheduledCatalogFilters();
    expect(readScheduledCollapsedGroups('event')).toEqual([]);
  });

  it('does not touch localStorage', () => {
    const setItem = vi.fn();
    vi.stubGlobal('localStorage', { getItem: () => null, setItem, removeItem: vi.fn() });
    writeScheduledCollapsedGroups('event', ['x']);
    expect(setItem).not.toHaveBeenCalled();
    vi.unstubAllGlobals();
  });
});
