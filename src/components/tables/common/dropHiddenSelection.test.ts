import { dropHiddenSelection, hiddenSelectedRows } from './dropHiddenSelection';
import { describe, expect, it } from 'vitest';

const row = (id: string) => ({ getIndex: () => id });

function fakeTable(selectedIds: string[]) {
  let selected = selectedIds.map(row);
  let onFiltered: ((filters: unknown, rows: any[]) => void) | undefined;
  return {
    on: (_event: string, handler: any) => (onFiltered = handler),
    getSelectedRows: () => selected,
    deselectRow: (rows: any[]) => {
      const drop = new Set(rows.map((r) => r.getIndex()));
      selected = selected.filter((r) => !drop.has(r.getIndex()));
    },
    filter: (shownIds: string[]) => onFiltered?.([], shownIds.map(row)),
    selectedIds: () => selected.map((r) => r.getIndex()),
  };
}

describe('a filter that hides selected rows', () => {
  it('names the selected rows the filter no longer shows', () => {
    expect(hiddenSelectedRows([row('a'), row('b')], [row('b'), row('c')]).map((r) => r.getIndex())).toEqual(['a']);
  });

  it('deselects them and keeps the selected rows still shown', () => {
    const table = fakeTable(['a', 'b', 'c']);
    dropHiddenSelection(table as any);
    table.filter(['b', 'c', 'd']);
    expect(table.selectedIds()).toEqual(['b', 'c']);
  });

  it('leaves the selection alone when every selected row is still shown', () => {
    const table = fakeTable(['a']);
    let deselected = false;
    const watched = { ...table, deselectRow: () => (deselected = true) };
    dropHiddenSelection(watched as any);
    table.filter(['a', 'b']);
    expect(deselected).toBe(false);
  });
});
