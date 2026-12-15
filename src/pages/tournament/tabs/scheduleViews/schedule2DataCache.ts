import { onTournamentContextChanged } from 'services/tournament/tournamentContextObservers';
import { readCompetitionDateRange, readTournamentInfo } from 'services/factory/passReads';
import type { AppliedMutation } from 'services/mutation/mutationObservers';
import { onMutationApplied } from 'services/mutation/mutationObservers';
import { onFactoryNotice } from 'services/factory/factoryNotices';
import { competitionEngine } from 'services/factory/engine';
import { dropPassValues } from 'functions/renderPass';
import { factoryConstants, unwrapOr } from 'competition-factory';
import {
  REMOVE_DRAW_POSITION_ASSIGNMENT,
  ASSIGN_DRAW_POSITION_BYE,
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
/**
 * Draws a result or a position change touched: re-read whole, in the factory's order. The factory lists a draw's
 * matchUps grouped by status (abandoned, completed, upcoming, pending, BYE), so a result moves a matchUp within its
 * draw's run; a draw read in place keeps the cache in the order a full read gives.
 */
let staleDrawIds = new Set<string>();
const scheduleMatchUpsByKey = new Map<string, any>();
const proConflictsByDate = new Map<string, any>();
/**
 * The dependency graph each date's `proConflicts` returned, passed back on the next run (competition-factory 8.3.2).
 * The graph is structural: results, position changes and schedule changes leave it as it was, so it survives the
 * patch paths and is dropped with everything else when a mutation may have changed a draw. The factory rebuilds a
 * graph that does not hold every matchUp checked.
 */
const conflictGraphByDate = new Map<string, any>();
let competitionDateRangeCache: any = null;
let tournamentInfoCache: any = null;
/**
 * The hydrated participants the last matchUp read used (`returnParticipants`), handed back to the next one, so a read
 * after the first hydrates no participant (competition-factory, after 8.3.2): a re-read of one matchUp 3.0 to 1.6 ms,
 * of one draw 3.1 to 1.9, a full read 11.3 to 9.2 (616 matchUps, 1,200 participants). The factory takes back only a
 * list it returned that still holds every participant of the tournament; an edit to a participant it cannot see, so
 * the list is kept only across mutations that change no participant (`invalidateForMutation`).
 */
let heldParticipants: any[] | undefined;

interface ScheduleMatchUpsParams {
  minCourtGridRows?: number;
}

export function getCachedAllMatchUps(): any {
  if (allMatchUpsCache && (staleMatchUpIds.size || staleDrawIds.size)) refreshStaleMatchUps();
  allMatchUpsCache ??= readMatchUps();
  return allMatchUpsCache;
}

/** An in-context read of the matchUps the filters select (every matchUp without), from the held participants. */
function readMatchUps(matchUpFilters?: Record<string, string[]>): any {
  const { participants, ...result }: any = competitionEngine.allTournamentMatchUps({
    ...(matchUpFilters && { matchUpFilters }),
    ...(heldParticipants && { participants: heldParticipants }),
    returnParticipants: true,
    inContext: true,
  });
  heldParticipants = participants;
  // a read of every matchUp hydrated the participants as they are now: a participant notice raised before it is in it
  if (!matchUpFilters) noticeScope.participantsChanged = false;
  return result;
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
  const drawIds = staleDrawIds;
  staleDrawIds = new Set();
  matchUpByIdCache = null;
  if (drawIds.size && !refreshStaleDraws(drawIds, cached)) {
    staleMatchUpIds = new Set();
    allMatchUpsCache = null;
    return;
  }
  const current: any[] = allMatchUpsCache?.matchUps ?? [];
  const drawOf = new Map<string, string>(current.map((m: any) => [m.matchUpId, m.drawId]));
  const matchUpIds = withTieRelatives(
    [...staleMatchUpIds].filter((id) => !drawIds.has(drawOf.get(id) ?? '')),
    current,
  );
  staleMatchUpIds = new Set();
  if (!matchUpIds.length) return;
  const fresh = readMatchUps({ matchUpIds }).matchUps;
  const freshById = new Map<string, any>((fresh ?? []).map((m: any) => [m.matchUpId, m]));
  const cachedIds = new Set(current.map((m: any) => m.matchUpId));
  if (!matchUpIds.every((id) => freshById.has(id) && cachedIds.has(id))) {
    allMatchUpsCache = null;
    return;
  }
  allMatchUpsCache = { ...allMatchUpsCache, matchUps: current.map((m: any) => freshById.get(m.matchUpId) ?? m) };
}

/**
 * Re-read whole draws and put each in place of its run in the cache. False (and the cache is then read whole) unless
 * every draw comes back with the same matchUps it held, as one contiguous run: a result or a position change never
 * adds or removes a matchUp.
 */
function refreshStaleDraws(drawIds: Set<string>, cached: any[]): boolean {
  const fresh = readMatchUps({ drawIds: [...drawIds] }).matchUps;
  if (!fresh) return false;
  let matchUps = cached;
  for (const drawId of drawIds) {
    const replacement = fresh.filter((m: any) => m.drawId === drawId);
    const first = matchUps.findIndex((m: any) => m.drawId === drawId);
    const run = matchUps.filter((m: any) => m.drawId === drawId);
    const contiguous = first >= 0 && matchUps.slice(first, first + run.length).every((m: any) => m.drawId === drawId);
    const replacementIds = new Set(replacement.map((m: any) => m.matchUpId));
    const sameMatchUps = run.length === replacement.length && run.every((m: any) => replacementIds.has(m.matchUpId));
    if (!contiguous || !sameMatchUps) return false;
    matchUps = [...matchUps.slice(0, first), ...replacement, ...matchUps.slice(first + run.length)];
  }
  allMatchUpsCache = { ...allMatchUpsCache, matchUps };
  return true;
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
  const dependencyGraph = conflictGraphByDate.get(scheduledDate);
  const result: any = scheduledMatchUps.length
    ? unwrapOr(competitionEngine.proConflicts({ matchUps: scheduledMatchUps, dependencyGraph }), null)
    : null;
  if (result?.dependencyGraph) conflictGraphByDate.set(scheduledDate, result.dependencyGraph);
  const entry = { ...result, scheduledMatchUps, evaluated: !!result };
  proConflictsByDate.set(scheduledDate, entry);
  return entry;
}

/**
 * The court grid for a date. The cached matchUps (patched current first) are passed as `matchUps`, so the factory
 * lays the grid out from them instead of hydrating every matchUp again (competition-factory, after 8.3.2): 10.1 to
 * 1.2 ms on 756 matchUps. The grid page reads the cached matchUps on every render anyway. A list that does not hold
 * exactly the records' matchUps (a tournament still loading beside another) is ignored and the factory hydrates.
 */
export function getCachedScheduleMatchUps(scheduledDate: string, params: ScheduleMatchUpsParams = {}): any {
  const minRows = params.minCourtGridRows ?? 0;
  const key = `${scheduledDate}|${minRows}`;
  let entry = scheduleMatchUpsByKey.get(key);
  if (!entry) {
    entry = competitionEngine.competitionScheduleMatchUps({
      matchUps: getCachedAllMatchUps().matchUps,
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
  dropMatchUpCaches({ keepParticipants: false });
}

/** Drop the matchUps and what is derived from them; the held participants too unless participants are unchanged. */
function dropMatchUpCaches({ keepParticipants }: { keepParticipants: boolean }): void {
  if (!keepParticipants) heldParticipants = undefined;
  allMatchUpsCache = null;
  matchUpByIdCache = null;
  staleMatchUpIds = new Set();
  staleDrawIds = new Set();
  scheduleMatchUpsByKey.clear();
  proConflictsByDate.clear();
  conflictGraphByDate.clear();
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
  takeNoticeScope();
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
 * Mark matchUps and structures for re-reading and drop what is derived from the whole date (the grid's rows, the
 * conflicts), which those matchUps feed into.
 */
function patchMatchUps(matchUpIds: Iterable<string>, drawIds: Iterable<string> = []): void {
  matchUpByIdCache = null;
  scheduleMatchUpsByKey.clear();
  proConflictsByDate.clear();
  if (!allMatchUpsCache) return;
  for (const matchUpId of matchUpIds) staleMatchUpIds.add(matchUpId);
  for (const drawId of drawIds) staleDrawIds.add(drawId);
}

/**
 * Methods whose changes the engine's notices name in full (measured 2026-12-15 on elimination, feed-in, round robin,
 * Curtis, BYE-heavy and team draws): a result names, in MODIFY_MATCHUP, every matchUp it moves a participant into;
 * a consolation feed or a position change names its structure in MODIFY_POSITION_ASSIGNMENTS, whose matchUps all
 * re-read. Not participant edits (a rename is noticed only as MODIFY_PARTICIPANTS, untested here), nor anything that
 * renames a structure or a round (noticed only as MODIFY_DRAW_DEFINITION, which every matchUp change also raises).
 */
const NOTICE_SCOPED_METHODS = new Set<string>([
  SET_MATCHUP_STATUS,
  ASSIGN_DRAW_POSITION_BYE,
  REMOVE_DRAW_POSITION_ASSIGNMENT,
  'swapDrawPositionAssignments',
]);

/** What the engine's notices named since the last mutation was applied. */
let noticeScope = newNoticeScope();

function newNoticeScope() {
  return { matchUpIds: new Set<string>(), drawIds: new Set<string>(), received: false, participantsChanged: false };
}

function takeNoticeScope(): typeof noticeScope {
  const scope = noticeScope;
  noticeScope = newNoticeScope();
  return scope;
}

const { MODIFY_MATCHUP, MODIFY_POSITION_ASSIGNMENTS } = factoryConstants.topicConstants;
onFactoryNotice(MODIFY_MATCHUP, (payload: any) => {
  noticeScope.received = true;
  for (const notice of [payload].flat()) {
    const matchUpId = notice?.matchUp?.matchUpId;
    if (matchUpId) noticeScope.matchUpIds.add(matchUpId);
    const drawId = notice?.drawId ?? notice?.matchUp?.drawId;
    if (drawId) noticeScope.drawIds.add(drawId);
  }
});
onFactoryNotice(MODIFY_POSITION_ASSIGNMENTS, (payload: any) => {
  noticeScope.received = true;
  for (const notice of [payload].flat()) {
    if (notice?.drawId) noticeScope.drawIds.add(notice.drawId);
  }
});

/**
 * Notices of a change to participants. A participant is copied onto the side of every matchUp it plays, so such a
 * change is in matchUps no notice names: the matchUp caches drop whole, and the held participants with them.
 */
const PARTICIPANT_TOPICS = [
  factoryConstants.topicConstants.ADD_PARTICIPANTS,
  factoryConstants.topicConstants.MODIFY_PARTICIPANTS,
  factoryConstants.topicConstants.DELETE_PARTICIPANTS,
  factoryConstants.topicConstants.ADD_SCALE_ITEMS,
  factoryConstants.topicConstants.MERGE_INDIVIDUAL_PARTICIPANTS,
];
for (const topic of PARTICIPANT_TOPICS) {
  onFactoryNotice(topic, () => {
    noticeScope.participantsChanged = true;
  });
}

/**
 * What a mutation can have changed. A schedule-only mutation re-reads just the matchUps it named (a full re-hydration
 * of every matchUp was 33 ms per Call to court on a 361-matchUp tournament at 4x CPU). Any other matchUp-only mutation
 * drops the matchUp caches; only one that may have changed tournament-level data also drops the date range and
 * tournament info (8 and 9 ms per Call to court, re-read for nothing after a call or a move).
 */
export function invalidateForMutation(applied?: AppliedMutation): void {
  const methods = applied?.methods;
  const scope = takeNoticeScope();
  if (scope.participantsChanged) {
    // a change to a participant reaches every matchUp the participant plays: nothing is patched or kept
    if (methods?.length && methods.every(({ method }) => MATCHUP_ONLY_METHODS.has(method))) invalidateMatchUpCaches();
    else invalidateAllScheduleCaches();
    return;
  }
  // Below, every path that keeps or patches the matchUps is a mutation of matchUps alone (the allowlists), and no
  // participant notice was raised: the held participants are kept.
  const scheduled = scheduleOnlyMatchUpIds(methods);
  if (scheduled) {
    // schedule fields move no matchUp between status groups: the named matchUps are re-read where they sit
    patchMatchUps([...scheduled, ...scope.matchUpIds]);
    return;
  }
  // A result or a position change re-reads what the engine's notices named. With no notice at all (notifications
  // disabled, or a refusal the queue reported as applied) nothing says which matchUps moved: everything is re-read.
  if (methods?.length && scope.received && methods.every(({ method }) => NOTICE_SCOPED_METHODS.has(method))) {
    if (!scope.drawIds.size) {
      dropMatchUpCaches({ keepParticipants: true });
      return;
    }
    patchMatchUps([], scope.drawIds);
    if (!methods.every(({ method }) => MATCHUP_ONLY_METHODS.has(method))) {
      dropPassValues();
      competitionDateRangeCache = null;
      tournamentInfoCache = null;
    }
    return;
  }
  if (methods?.length && methods.every(({ method }) => MATCHUP_ONLY_METHODS.has(method))) {
    dropMatchUpCaches({ keepParticipants: true });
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
