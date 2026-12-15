/**
 * Keeps a table's selection to the rows its filters show: when a filter hides a selected row, that row is deselected.
 *
 * Tabulator keeps a selection across filtering. Select five matchUps under "To be played", switch to "Complete", and
 * the five stay selected out of sight, so a bulk action would change matchUps the director cannot see. The header
 * checkbox already selects only the filtered rows (`SELECT_ALL_FILTERED`); this closes the other way in.
 *
 * Rows are matched by index (the table's `index` field), not by component identity.
 */
type RowLike = { getIndex: () => unknown };
type SelectableTable = {
  on: (event: 'dataFiltered', handler: (filters: unknown, rows: RowLike[]) => void) => void;
  getSelectedRows: () => RowLike[];
  deselectRow: (rows: RowLike[]) => void;
};

export function hiddenSelectedRows(selected: RowLike[], shown: RowLike[]): RowLike[] {
  const visible = new Set(shown.map((row) => row.getIndex()));
  return selected.filter((row) => !visible.has(row.getIndex()));
}

export function dropHiddenSelection(table: SelectableTable): void {
  table.on('dataFiltered', (_filters, rows) => {
    const hidden = hiddenSelectedRows(table.getSelectedRows(), rows);
    if (hidden.length) table.deselectRow(hidden);
  });
}
