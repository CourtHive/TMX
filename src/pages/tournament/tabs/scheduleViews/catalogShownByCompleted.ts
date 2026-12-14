/**
 * The matchUps the "Show completed" toggle lets through, for every count and list beside the grid.
 *
 * The catalog widget hides completed matchUps itself (`filterMatchUpCatalog`), but the Unscheduled tab's badge counted
 * `buildCatalog` directly, before that filter: a tournament with 113 unscheduled matchUps, 85 of them completed, read
 * "Unscheduled (113)" above groups totalling 28. The badges and the Scheduled list now take their items through this
 * one rule, so a count cannot disagree with the cards under it.
 *
 * `isCompleted` is the components' `isCompletedStatus`, passed in so this stays a pure function.
 */
export function shownByCompletedToggle<T extends { matchUpStatus?: string }>(
  items: T[],
  showCompleted: boolean,
  isCompleted: (matchUpStatus?: string) => boolean,
): T[] {
  return showCompleted ? items : items.filter((item) => !isCompleted(item.matchUpStatus));
}
