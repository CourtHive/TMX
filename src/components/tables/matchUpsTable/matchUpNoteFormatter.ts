/**
 * The matchUps table's notes mark: an icon where a matchUp has a note, with the note as its hover text and accessible
 * name. Built as DOM nodes, never as an HTML string: a note is free text entered by a director.
 */
import { t } from 'i18n';

/** The note on a row's matchUp, or '' where there is none. */
export function rowNote(rowData: any): string {
  const notes = rowData?.matchUp?.notes;
  return typeof notes === 'string' ? notes.trim() : '';
}

export function matchUpNoteFormatter(cell: any): HTMLElement | string {
  const note = rowNote(cell?.getRow?.().getData?.());
  if (!note) return '';
  const icon = document.createElement('i');
  icon.className = 'fa-regular fa-note-sticky';
  icon.setAttribute('role', 'img');
  icon.setAttribute('aria-label', `${t('matchUpNotes.markLabel')}: ${note}`);
  icon.style.color = 'var(--chc-text-secondary)';
  return icon;
}

/** Tabulator's hover text for the cell: the note itself, as plain text. */
export function matchUpNoteTooltip(_event: Event, cell: any): string {
  return rowNote(cell?.getRow?.().getData?.());
}
