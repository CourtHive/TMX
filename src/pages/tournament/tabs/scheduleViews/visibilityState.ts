/**
 * Cross-view court visibility state for the Schedule2 tab.
 *
 * gridView changes the set through its eye-icon popover; profileView reads it
 * to scope Apply Grid / Apply Schedule to the visible courts; clear actions
 * use it to scope which matchUps to clear.
 *
 * Visibility is reset whenever the active date changes — each day is its own
 * scheduling pass.
 *
 * A hidden court also remembers the matchUps the user has already seen on it: those on it when it was hidden, and
 * those on it the last time the court list was opened. A matchUp on a hidden court that is not among them was added
 * out of sight (by another desk, another tab, or after "Hide empty"), and the grid flags it. Only added matchUps
 * count: one moved off a hidden court is not news.
 */

// Hide and show through the functions below, so a court's seen matchUps stay in step with the set. Tests and
// older callers that add to the set directly get a court with no seen matchUps: everything on it counts as new.
export const hiddenCourtIds = new Set<string>();

const seenOnHidden = new Map<string, Set<string>>();

let trackedDate = '';

export function syncVisibilityDate(scheduledDate: string): void {
  if (trackedDate !== scheduledDate) {
    showAllCourts();
    trackedDate = scheduledDate;
  }
}

export function getVisibleCourtIds(allCourtIds: string[]): string[] {
  return allCourtIds.filter((id) => !hiddenCourtIds.has(id));
}

/** Hide a court; the matchUps on it now are already seen. */
export function hideCourt(courtId: string, matchUpIds: Iterable<string> = []): void {
  hiddenCourtIds.add(courtId);
  seenOnHidden.set(courtId, new Set(matchUpIds));
}

export function showCourt(courtId: string): void {
  hiddenCourtIds.delete(courtId);
  seenOnHidden.delete(courtId);
}

export function showAllCourts(): void {
  hiddenCourtIds.clear();
  seenOnHidden.clear();
}

/** Forget hidden courts that no longer exist. */
export function pruneHiddenCourts(existingCourtIds: Iterable<string>): void {
  const existing = new Set(existingCourtIds);
  for (const courtId of [...hiddenCourtIds]) {
    if (!existing.has(courtId)) showCourt(courtId);
  }
}

/**
 * The matchUps added to each hidden court since the user last saw it, keyed by courtId. Courts with none are left
 * out, so an empty map means there is nothing to flag.
 */
export function newMatchUpsOnHiddenCourts(courtMatchUpIds: Map<string, string[]>): Map<string, string[]> {
  const added = new Map<string, string[]>();
  for (const courtId of hiddenCourtIds) {
    const seen = seenOnHidden.get(courtId);
    const fresh = (courtMatchUpIds.get(courtId) ?? []).filter((id) => !seen?.has(id));
    if (fresh.length) added.set(courtId, fresh);
  }
  return added;
}

/** The user has seen every hidden court as it is now (the court list was opened). */
export function acknowledgeHiddenCourts(courtMatchUpIds: Map<string, string[]>): void {
  for (const courtId of hiddenCourtIds) {
    seenOnHidden.set(courtId, new Set(courtMatchUpIds.get(courtId) ?? []));
  }
}
