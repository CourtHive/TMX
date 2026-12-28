/**
 * Notes on a matchUp: the one place TMX writes `matchUp.notes`.
 *
 * Every write is `setMatchUpNotes({ drawId, matchUpId, notes })` (factory 8.9.0). It writes the note alone: no
 * result, status, reason, schedule or anything further on changes, on any kind of matchUp (a BYE, a double exit, a
 * team match and its lines included). Empty text removes the note; the same text again is accepted and changes
 * nothing.
 *
 * `saveMatchUpNote.test.ts` compares the whole tournament record before and after a note, through this module, on
 * every kind of matchUp: only the note and the time stamps change.
 */
import { mutationRequest } from 'services/mutation/mutationRequest';
import { SET_MATCHUP_NOTES } from 'constants/mutationConstants';
import { tournamentEngine } from 'services/factory/engine';

type NoteTarget = { drawId: string; matchUpId: string };

/** The one method a note write sends. Text is trimmed; empty text removes the note. */
export function matchUpNoteMethod({ drawId, matchUpId, notes }: NoteTarget & { notes: string }) {
  return { method: SET_MATCHUP_NOTES, params: { drawId, matchUpId, notes: notes.trim() } };
}

/** The stored note on a matchUp, or '' where there is none. */
export function readMatchUpNote({ drawId, matchUpId }: NoteTarget): string {
  const notes = tournamentEngine.findMatchUp({ drawId, matchUpId })?.matchUp?.notes;
  return typeof notes === 'string' ? notes : '';
}

export function saveMatchUpNote({
  drawId,
  matchUpId,
  notes,
  callback,
}: NoteTarget & { notes: string; callback?: (result: any) => void }): void {
  mutationRequest({ methods: [matchUpNoteMethod({ drawId, matchUpId, notes })], callback });
}
