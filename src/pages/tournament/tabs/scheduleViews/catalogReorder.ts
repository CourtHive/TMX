/**
 * Catalog reorder → schedule writes (pure, DOM-free).
 *
 * The catalog's time grouping lets the operator reorder the matchUps that share a `scheduledTime`
 * (drag, or Alt+ArrowUp/Down). The catalog never reorders its own cards: it reports the block's new
 * order and the `timeOrder` values that change, and the consumer writes those and pushes a fresh
 * catalog. `timeOrder` is a first-class `schedule` field (competition-factory 8.1.0, CA 2026-12-05):
 * the factory refuses anything but a non-negative integer or `null`, and clears it whenever the
 * matchUp's date or time changes.
 */
import { ADD_MATCHUP_SCHEDULE_ITEMS } from 'constants/mutationConstants';
import type { CatalogReorderChange } from 'courthive-components';

/**
 * One `addMatchUpScheduleItems` per matchUp whose `timeOrder` changes. Only `timeOrder` is sent, so
 * the court, time and date already on the matchUp are untouched.
 *
 * All or nothing: a matchUp whose draw cannot be resolved (removed by another client since the
 * catalog was built) yields no methods at all. Writing part of a renumbering would leave the block
 * with two matchUps claiming one place.
 */
export function buildCatalogReorderMethods(
  change: CatalogReorderChange,
  drawIdOf: (matchUpId: string) => string | undefined,
): Array<{ method: string; params: any }> {
  const methods: Array<{ method: string; params: any }> = [];
  for (const { matchUpId, timeOrder } of change?.timeOrders ?? []) {
    const drawId = drawIdOf(matchUpId);
    if (!drawId) return [];
    methods.push({ method: ADD_MATCHUP_SCHEDULE_ITEMS, params: { matchUpId, drawId, schedule: { timeOrder } } });
  }
  return methods;
}
