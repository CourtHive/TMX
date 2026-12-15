/**
 * The header checkbox of a selection column: it selects the rows the filters let through, never the hidden ones.
 *
 * Tabulator's `rowSelection` title formatter calls `table.selectRow(formatterParams.rowRange)`, and with no range that
 * is EVERY row in the table. On the matchUps table filtered to "To be played" (27 of 317 rows), ticking the header
 * selected all 317, and a bulk action would then have changed matchUps the director could not see. `'active'` is the
 * rows that pass the current filters, across every page.
 *
 * Every selection column spreads this instead of naming the title formatter itself; `selectAllHeader.test.ts` fails
 * on a bare `titleFormatter: 'rowSelection'` anywhere in `src/`.
 */
export const SELECT_ALL_FILTERED = {
  titleFormatter: 'rowSelection',
  titleFormatterParams: { rowRange: 'active' },
} as const;
