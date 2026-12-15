import { onTournamentContextChanged } from 'services/tournament/tournamentContextObservers';
import { readCompetitionDateRange, readTournamentInfo } from 'services/factory/passReads';
import type { AppliedMutation } from 'services/mutation/mutationObservers';
import { onMutationApplied } from 'services/mutation/mutationObservers';
import { competitionEngine } from 'services/factory/engine';
import { dropPassValues } from 'functions/renderPass';
import { unwrapOr } from 'competition-factory';
import {
  ADD_MATCHUP_SCHEDULE_ITEMS,
  SET_MATCHUP_SCHEDULE_LOCK,
  BULK_SCHEDULE_MATCHUPS,
  SET_MATCHUP_CALLED_AT,
  PRO_COLUMN_RESOLVE,
  SET_MATCHUP_STATUS,
} from 'constants/mutationConstants';

/**
 * Page-scoped factory-call cache for the schedule2 surface.
 *
 * Before this cache: a single date change ran ~8 `allTournamentMatchUps`,
 * 2 `competitionScheduleMatchUps`, 3 `proConflicts`, and 3 each of
 * `getCompetitionDateRange` / `getTournamentInfo` calls — the bulk of the
 * duplication came from the schedule-page store's subscription firing once
 * per `setX()` write (catalog, dates, issues), and each subscriber re-
 * pulling matchUps from the factory.
 *
 * This module memoizes those calls across the render and the cascading
 * subscriber fires, then drops the cache when state changes. Two
 * lifetimes:
 *
 *  - `allMatchUps` and `scheduleMatchUps(date)` — invalidated on every
 *    mutation (anything routed through `executeMethods`), because matchUp
 *    state and court placement can change.
 *  - `competitionDateRange` and `tournamentInfo` — cached across reads, invalidated
 *    with matchUps after acknowledged writes and full record reloads. Remote metadata
 *    changes can arrive without navigation. Tournament switches and schedule-tab teardown
 *    also drop the complete cache (`invalidateAllScheduleCaches`).
 *
 * `allMatchUps` is read in context WITHOUT `nextMatchUps`. That option adds `winnerTo`, `loserTo`, `sidesTo` and
 * `potentialParticipants`, which nothing reading this cache uses, and it ties the matchUps together: `winnerTo` carries
 * the next matchUp's schedule, so scheduling one matchUp changes its feeders' entries too. Without it, a schedule-only
 * mutation changes exactly the entries of the matchUps it names, so those are re-read and the rest kept
 * (`patchScheduledMatchUps`). A read of named matchUps in context costs a fraction of a full read; with
 * `nextMatchUps` it costs as much as a full read. `winnerMatchUpId` / `loserMatchUpId` are present either way.
 */

let allMatchUpsCache: any = null;
let matchUpByIdCache: Map<string, any> | null = null;
/** matchUps a schedule-only mutation changed since `allMatchUpsCache` was read: re-read on the next read of it. */
let staleMatchUpIds = new Set<string>();
const scheduleMatchUpsByKey = new Map<string, any>();
const proConflictsByDate = new Map<string, any>();
let competitionDateRangeCache: any = null;
let tournamentInfoCache: any = null;

interface ScheduleMatchUpsParams {
  minCourtGridRows?: number;
}

export function getCachedAllMatchUps(): any {
  if (allMatchUpsCache && staleMatchUpIds.size) refreshStaleMatchUps();
  allMatchUpsCache ??= competitionEngine.allTournamentMatchUps({ inContext: true });
  return allMatchUpsCache;
}

/**
 * A team dual carries its lines in context (`tieMatchUps`), so a line's change is also its dual's: the named matchUps
 * with the dual of each named line, and the lines of each named dual.
 */
function withTieRelatives(matchUpIds: string[], cached: any[]): string[] {
  const named = new Set(matchUpIds);
  const related = new Set(matchUpIds);
  for (const matchUp of cached) {
    if (named.has(matchUp.matchUpId) && matchUp.matchUpTieId) related.add(matchUp.matchUpTieId);
    if (matchUp.matchUpTieId && named.has(matchUp.matchUpTieId)) related.add(matchUp.matchUpId);
  }
  return [...related];
}

/**
 * Re-read the matchUps a schedule-only mutation named, and put them in place of their cached entries. Anything short
 * of every named matchUp coming back (a refusal, a matchUp the cache never held) drops the cache, so the next read is
 * a full one rather than a partly stale one.
 */
function refreshStaleMatchUps(): void {
  const cached: any[] = allMatchUpsCache?.matchUps ?? [];
  const matchUpIds = withTieRelatives([...staleMatchUpIds], cached);
  staleMatchUpIds = new Set();
  matchUpByIdCache = null;
  const fresh = competitionEngine.allTournamentMatchUps({ inContext: true, matchUpFilters: { matchUpIds } }).matchUps;
  const freshById = new Map<string, any>((fresh ?? []).map((m: any) => [m.matchUpId, m]));
  const cachedIds = new Set(cached.map((m: any) => m.matchUpId));
  if (!matchUpIds.every((id) => freshById.has(id) && cachedIds.has(id))) {
    allMatchUpsCache = null;
    return;
  }
  allMatchUpsCache = { ...allMatchUpsCache, matchUps: cached.map((m: any) => freshById.get(m.matchUpId) ?? m) };
}

/** The cached `inContext` matchUps by id, so a per-card lookup is not a scan of every matchUp. */
export function getCachedMatchUpById(): Map<string, any> {
  matchUpByIdCache ??= new Map((getCachedAllMatchUps().matchUps ?? []).map((m: any) => [m.matchUpId, m]));
  return matchUpByIdCache;
}

/**
 * `proConflicts` over the matchUps placed on a court on `scheduledDate`, with those matchUps.
 * `evaluated` is false when there were none, or when `proConflicts` refused.
 *
 * The header/row indicators, the issues list and the column-conflict resolver all asked the same
 * question of the same input, so a render ran it three times; each run walks every draw's
 * dependencies. Lives and dies with `allMatchUps`, which is its input.
 */
export function getCachedProConflicts(scheduledDate: string): any {
  if (proConflictsByDate.has(scheduledDate)) return proConflictsByDate.get(scheduledDate);
  const scheduledMatchUps = (getCachedAllMatchUps().matchUps ?? []).filter(
    (m: any) => m.schedule?.courtId && m.schedule?.scheduledDate === scheduledDate,
  );
  const result = scheduledMatchUps.length
    ? unwrapOr(competitionEngine.proConflicts({ matchUps: scheduledMatchUps }), null)
    : null;
  const entry = { ...result, scheduledMatchUps, evaluated: !!result };
  proConflictsByDate.set(scheduledDate, entry);
  return entry;
}

export function getCachedScheduleMatchUps(scheduledDate: string, params: ScheduleMatchUpsParams = {}): any {
  const minRows = params.minCourtGridRows ?? 0;
  const key = `${scheduledDate}|${minRows}`;
  let entry = scheduleMatchUpsByKey.get(key);
  if (!entry) {
    entry = competitionEngine.competitionScheduleMatchUps({
      matchUpFilters: { scheduledDate },
      courtCompletedMatchUps: true,
      // A BYE that HOLDS A COURT gets a cell. Assigning a BYE deliberately preserves
      // scheduling — a director may be mid-swap — so the slot really is taken, and
      // hiding it is what produced the phantom `courtDoubleBooking` reported on
      // 2026-08-22: an invisible occupant the operator then placed a match over.
      // Court-holders only; a date/time-only BYE occupies no cell.
      courtByeMatchUps: true,
      withCourtGridRows: true,
      minCourtGridRows: params.minCourtGridRows,
    });
    scheduleMatchUpsByKey.set(key, entry);
  }
  return entry;
}

// Filled through the pass reads (passReads), so the render that resolves the schedule date (scheduleUtils) and
// the header/grid reading these share one factory call; the cache then keeps the value for the mount.
export function getCachedCompetitionDateRange(): any {
  competitionDateRangeCache ??= readCompetitionDateRange();
  return competitionDateRangeCache;
}

export function getCachedTournamentInfo(): any {
  tournamentInfoCache ??= readTournamentInfo();
  return tournamentInfoCache;
}

/**
 * Invalidate after any matchUp / court / venue mutation. Tournament-level
 * metadata (date range, tournamentInfo) has a separate full invalidation path.
 */
export function invalidateMatchUpCaches(): void {
  allMatchUpsCache = null;
  matchUpByIdCache = null;
  staleMatchUpIds = new Set();
  scheduleMatchUpsByKey.clear();
  proConflictsByDate.clear();
}

/**
 * Full invalidation — clears every cached entry. Called when the schedule2
 * tab tears down (so a stale cache from one mount can't leak into the
 * next) and when the user navigates between tournaments.
 */
export function invalidateAllScheduleCaches(): void {
  // The date range and tournament info fill through pass reads; a reset must not be answered by a
  // pass value read earlier in the same task.
  dropPassValues();
  invalidateMatchUpCaches();
  competitionDateRangeCache = null;
  tournamentInfoCache = null;
}

/**
 * Methods that change matchUps (their schedule, call, lock or result) and nothing the date range or tournament info
 * is read from: the tournaments' dates, `activeDates`, venues, events or publish state.
 *
 * An allowlist, so a method missing from it costs one extra read of the date range and tournament info, never a
 * stale date strip. Anything unlisted, and a notification with no methods (a remote mutation, a reload), drops
 * everything.
 */
const MATCHUP_ONLY_METHODS = new Set<string>([
  ADD_MATCHUP_SCHEDULE_ITEMS,
  SET_MATCHUP_SCHEDULE_LOCK,
  BULK_SCHEDULE_MATCHUPS,
  SET_MATCHUP_CALLED_AT,
  PRO_COLUMN_RESOLVE,
  SET_MATCHUP_STATUS,
]);

/**
 * Methods that change only the schedule of the matchUps they name (date, time, court, order, call, lock), and so,
 * read without `nextMatchUps`, only those matchUps' entries. Not `proColumnResolve`, which names no matchUps, and not
 * `setMatchUpStatus`, whose result can move participants into other matchUps.
 */
const SCHEDULE_ONLY_METHODS = new Set<string>([
  ADD_MATCHUP_SCHEDULE_ITEMS,
  SET_MATCHUP_SCHEDULE_LOCK,
  BULK_SCHEDULE_MATCHUPS,
  SET_MATCHUP_CALLED_AT,
]);

/** The matchUps one method's params name: `matchUpId`, `matchUpIds`, `matchUpDetails[]` or `matchUpContextIds[]`. */
function namedMatchUpIds(params: any): string[] {
  if (typeof params?.matchUpId === 'string') return [params.matchUpId];
  const idsOf = (list: unknown): unknown[] =>
    Array.isArray(list) ? list.map((item: any) => (typeof item === 'string' ? item : item?.matchUpId)) : [];
  const ids = [...idsOf(params?.matchUpIds), ...idsOf(params?.matchUpDetails), ...idsOf(params?.matchUpContextIds)];
  return ids.filter((id): id is string => typeof id === 'string' && !!id);
}

/**
 * The matchUps a batch of schedule-only methods changed, or undefined when the batch holds any other method or a
 * method that names no matchUp: those drop the matchUp caches whole.
 */
export function scheduleOnlyMatchUpIds(methods: AppliedMutation['methods']): string[] | undefined {
  if (!methods?.length) return undefined;
  const matchUpIds: string[] = [];
  for (const { method, params } of methods) {
    if (!SCHEDULE_ONLY_METHODS.has(method)) return undefined;
    const named = namedMatchUpIds(params);
    if (!named.length) return undefined;
    matchUpIds.push(...named);
  }
  return matchUpIds;
}

/**
 * A schedule-only mutation: mark the matchUps it named for re-reading and drop what is derived from the whole date
 * (the grid's rows, the conflicts), which those matchUps feed into.
 */
function patchScheduledMatchUps(matchUpIds: string[]): void {
  matchUpByIdCache = null;
  scheduleMatchUpsByKey.clear();
  proConflictsByDate.clear();
  if (!allMatchUpsCache) return;
  for (const matchUpId of matchUpIds) staleMatchUpIds.add(matchUpId);
}

/**
 * What a mutation can have changed. A schedule-only mutation re-reads just the matchUps it named (a full re-hydration
 * of every matchUp was 33 ms per Call to court on a 361-matchUp tournament at 4x CPU). Any other matchUp-only mutation
 * drops the matchUp caches; only one that may have changed tournament-level data also drops the date range and
 * tournament info (8 and 9 ms per Call to court, re-read for nothing after a call or a move).
 */
export function invalidateForMutation(applied?: AppliedMutation): void {
  const methods = applied?.methods;
  const scheduled = scheduleOnlyMatchUpIds(methods);
  if (scheduled) {
    patchScheduledMatchUps(scheduled);
    return;
  }
  if (methods?.length && methods.every(({ method }) => MATCHUP_ONLY_METHODS.has(method))) {
    invalidateMatchUpCaches();
    return;
  }
  invalidateAllScheduleCaches();
}

// Self-maintaining freshness: any mutation routed through mutationRequest
// (the central client mutation path) drops the matchUp caches so the next
// schedule read pulls fresh truth. This is what makes score entry from the
// scoring modal — which calls mutationRequest directly rather than the
// schedule's executeMethods — reflect immediately on the grid. Tournament
// metadata caches are dropped too unless every method was matchUp-only
// (invalidateForMutation): remote edits and full reloads arrive without methods.
// A module-scoped subscription is fine: when schedule2 isn't mounted the
// caches are already empty, so the clear is a cheap no-op.
onMutationApplied(invalidateForMutation);

// Self-healing across tournament switches: the loader fires
// notifyTournamentContextChanged when the active tournament changes (only then,
// not on intra-tournament navigation), so drop the whole cache — the previous
// tournament's date range / tournamentInfo / matchUps must not leak into the
// next. Mirrors the onMutationApplied subscription above; replaces the old
// caller-driven syncTournamentContext, which every schedule surface had to
// remember to call (and the workspace didn't).
onTournamentContextChanged(invalidateAllScheduleCaches);
