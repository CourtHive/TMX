/**
 * Schedule Desk — when the Desk is offered (CA, 2026-12-26).
 *
 * Only on the venue's actual calendar today: the date the grid's live scores and the Now strip are live for. On any
 * other date the Desk's toggle is disabled and a Desk route falls back to Grid. Pure: the caller supplies the dates
 * and whether a score entry is open, so the tests need no clock.
 */

/** The Desk is offered for `selectedDate` only when it is the venue's today. An unresolved date offers nothing. */
export function deskAvailable(selectedDate: string | undefined, venueToday: string | undefined): boolean {
  return !!selectedDate && !!venueToday && selectedDate === venueToday;
}

export type DeskBoundary = 'stay' | 'wait' | 'leave';

/**
 * What an open Desk does when the clock is checked: stay while its date is still today; at the venue's midnight,
 * `wait` while a score entry is open (the dialog must not be torn away), then `leave` to Grid once it is safe.
 */
export function deskBoundary(params: {
  deskDate: string;
  venueToday: string | undefined;
  scoringActive: boolean;
}): DeskBoundary {
  if (deskAvailable(params.deskDate, params.venueToday)) return 'stay';
  return params.scoringActive ? 'wait' : 'leave';
}
