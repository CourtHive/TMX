/**
 * Notes on a matchUp: the one place TMX writes `matchUp.notes` (a CODES field the engine already stores).
 *
 * ## There is no engine method for a note alone
 *
 * A note is written with `setMatchUpStatus({ drawId, matchUpId, outcome, notes })`. That call is a result write, so
 * the note has to travel with the matchUp's COMPLETE stored result. A call with `notes` and no `outcome`, or with
 * `outcome: {}`, takes the winner away from a played matchUp (it becomes IN_PROGRESS) and still reports success.
 * Every write below therefore rebuilds the outcome from what the engine has stored at the moment of saving, never
 * from a table row, which can be older.
 *
 * `allowChangePropagation` is left out: a note changes no result, so nothing downstream may move.
 *
 * ## What is not offered
 *
 * - Removing a note. An empty string or null leaves the old note in place and reports success. Replacing the text
 *   works, so the dialog edits text and never offers Clear.
 * - A BYE, a double walkover or a double default. The call reports success and stores nothing.
 *
 * ## The engine method for notes (factory 8.9.0)
 *
 * `setMatchUpNotes({ drawId, matchUpId, notes })` writes the note alone and touches nothing else; '' and null remove
 * it, and BYEs and double exits take one. It is used only when BOTH engines that run the write know it: the one in
 * this browser and the server's, which reports its factory version (`checkFactoryVersion`). A server that has not
 * answered counts as not knowing it. Until then every write is the `setMatchUpStatus` form below, with its limits.
 *
 * `saveMatchUpNote.test.ts` compares the whole tournament record before and after a note on every other kind of
 * matchUp (unplayed, in progress, completed, retired, walkover and default with and without a reason and carried into
 * a consolation, a team dual and one of its lines): only the note and the time stamps change. When the engine gains a
 * method for notes, this module is the one place to switch to it.
 */
import { getServerFactoryVersion, releaseParts } from 'services/version/versionStatus';
import { SET_MATCHUP_NOTES, SET_MATCHUP_STATUS } from 'constants/mutationConstants';
import { mutationRequest } from 'services/mutation/mutationRequest';
import { tournamentEngine } from 'services/factory/engine';
import { matchUpStatusConstants } from 'competition-factory';

const { BYE, DOUBLE_WALKOVER, DOUBLE_DEFAULT } = matchUpStatusConstants;

/** The first factory release with `setMatchUpNotes`. */
const NOTES_METHOD_SINCE = [8, 9];

/**
 * Whether notes are written with `setMatchUpNotes`: the engine here has the method and the server's factory is 8.9.0
 * or later. Both, because the write runs on each.
 */
export function notesMethodAvailable({
  engine = tournamentEngine,
  serverVersion = getServerFactoryVersion(),
}: { engine?: any; serverVersion?: string } = {}): boolean {
  if (typeof engine?.[SET_MATCHUP_NOTES] !== 'function') return false;
  const parts = releaseParts(serverVersion);
  if (!parts) return false;
  const [major, minor] = parts;
  return major > NOTES_METHOD_SINCE[0] || (major === NOTES_METHOD_SINCE[0] && minor >= NOTES_METHOD_SINCE[1]);
}

/** Why a matchUp is not offered a note. The keys are i18n keys under `matchUpNotes.unavailable`. */
export type NoteRefusal = 'bye' | 'doubleExit' | 'notFound';

/**
 * The parts of a stored matchUp that make up its result: what a note must carry back unchanged.
 *
 * Only what the engine accepts as input: the status, the winner and the sets. The per-side score strings are derived
 * from the sets, not accepted. Reasons (`sideStatusCodes`, `matchUpStatusCode`) are deliberately NOT sent: a write
 * that submits no reason keeps the reasons that still describe the result, and resubmitting them would be a second
 * write of data the note has no business touching.
 */
export function storedOutcome(matchUp: any): Record<string, any> {
  const outcome: Record<string, any> = { matchUpStatus: matchUp.matchUpStatus };
  if (matchUp.winningSide) outcome.winningSide = matchUp.winningSide;
  if (matchUp.score?.sets?.length) outcome.score = { sets: structuredClone(matchUp.score.sets) };
  return outcome;
}

/**
 * Whether a matchUp may take a note, and if not why. Read from the stored matchUp, so the answer is the engine's
 * state at the time of asking.
 */
export function noteRefusal(matchUp: any, notesMethod = notesMethodAvailable()): NoteRefusal | undefined {
  if (!matchUp) return 'notFound';
  if (notesMethod) return undefined;
  if (matchUp.matchUpStatus === BYE) return 'bye';
  if ([DOUBLE_WALKOVER, DOUBLE_DEFAULT].includes(matchUp.matchUpStatus)) return 'doubleExit';
  return undefined;
}

function findStored({ drawId, matchUpId }: { drawId: string; matchUpId: string }): any {
  return tournamentEngine.findMatchUp({ drawId, matchUpId })?.matchUp;
}

/** The single method that writes a note, or why none can be written. */
export function matchUpNoteMethod({ drawId, matchUpId, notes }: { drawId: string; matchUpId: string; notes: string }): {
  method?: { method: string; params: Record<string, any> };
  refusal?: NoteRefusal;
} {
  const notesMethod = notesMethodAvailable();
  const matchUp = findStored({ drawId, matchUpId });
  const refusal = noteRefusal(matchUp, notesMethod);
  if (refusal) return { refusal };
  if (notesMethod) return { method: { method: SET_MATCHUP_NOTES, params: { drawId, matchUpId, notes } } };
  return {
    method: {
      method: SET_MATCHUP_STATUS,
      params: { drawId, matchUpId, outcome: storedOutcome(matchUp), notes },
    },
  };
}

/** The stored note of a matchUp, or an empty string. */
export function readMatchUpNote({ drawId, matchUpId }: { drawId: string; matchUpId: string }): string {
  const notes = findStored({ drawId, matchUpId })?.notes;
  return typeof notes === 'string' ? notes : '';
}

/** Whether a stored note can be removed: only through `setMatchUpNotes`, which removes on ''. */
export function noteRemovable(): boolean {
  return notesMethodAvailable();
}

/**
 * Save a note on a matchUp. Text that is empty after trimming removes the note where the engine can
 * (`noteRemovable`); elsewhere it is not sent, because the `setMatchUpStatus` form would report success and keep the
 * old note.
 */
export function saveMatchUpNote({
  drawId,
  matchUpId,
  notes,
  callback,
}: {
  drawId: string;
  matchUpId: string;
  notes: string;
  callback?: (result: any) => void;
}): { refusal?: NoteRefusal | 'empty' } {
  const text = notes.trim();
  if (!text && !noteRemovable()) return { refusal: 'empty' };
  const { method, refusal } = matchUpNoteMethod({ drawId, matchUpId, notes: text });
  if (!method) return { refusal };
  mutationRequest({ methods: [method], callback });
  return {};
}
