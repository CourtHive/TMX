import { factoryWriteError, pendingFactoryCheck } from 'services/version/checkFactoryVersion';
import { setServerSyncFrom } from 'services/staleness/serverSync';
import { authUrl, baseApi } from './baseApi';

import type { ProvidersResponse, UsersResponse } from 'types/tmx';

export async function requestTournament({ tournamentId, silent }: { tournamentId: string; silent?: boolean }) {
  return await baseApi.post('/factory/fetch', { tournamentId }, silent ? { silenceErrors: true } : undefined);
}

/** Lightweight staleness probe — returns only `{ tournamentId, updatedAt }`,
 * never the full tournament record. Used to cheaply detect whether the local
 * copy has fallen behind the server. */
export async function requestTournamentUpdatedAt({ tournamentId, silent }: { tournamentId: string; silent?: boolean }) {
  return await baseApi.post('/factory/updated-at', { tournamentId }, silent ? { silenceErrors: true } : undefined);
}

/** Operational (unpublished) shared-facility schedule projection: slim ScheduleCell[] for the
 * requested tournaments the caller is authorized to view, optionally filtered to venueIds. Used to
 * overlay linked peers' court claims without loading their full records. */
export async function fetchScheduleProjection({
  tournamentId,
  tournamentIds,
  venueIds,
  silent,
}: {
  tournamentId?: string;
  tournamentIds?: string[];
  venueIds?: string[];
  silent?: boolean;
}) {
  return await baseApi.post(
    '/factory/schedule-projection',
    { tournamentId, tournamentIds, venueIds },
    silent ? { silenceErrors: true } : undefined,
  );
}

export async function addProvider({ provider }: { provider: any }) {
  return await baseApi.post('/provider/add', provider);
}

export async function modifyProvider({ provider }: { provider: any }) {
  return await baseApi.post('/provider/modify', provider);
}

export async function getProvider({ providerId }: { providerId: string }) {
  return await baseApi.post('/provider/detail', { providerId });
}

/**
 * PUBLIC calendar — one page. The endpoint is paged (competition-factory-server #974), so a
 * bare call returns at most the server's default. Callers wanting the whole calendar use
 * `fetchPublicCalendar`.
 */
export async function getCalendar({
  providerAbbr,
  limit,
  offset,
}: {
  providerAbbr: string;
  limit?: number;
  offset?: number;
}) {
  return await baseApi.post('/provider/calendar', { providerAbbr, limit, offset });
}

/**
 * Authenticated multi-provider calendar — returns one filtered calendar
 * per provider the user is associated with. Used by TMX when logged in.
 *
 * ONE PAGE. The server caps the response and reports `paging.hasMore`; callers
 * that want the whole list use `fetchMyCalendars`, which walks the pages. A
 * SUPER_ADMIN who passes no `providerAbbr` receives an empty list by design —
 * see `ProvidersService.resolveTargetAbbrs` in competition-factory-server.
 */
export async function getMyCalendars({
  providerAbbr,
  limit,
  offset,
}: { providerAbbr?: string; limit?: number; offset?: number } = {}) {
  return await baseApi.post('/provider/my-calendars', { providerAbbr, limit, offset });
}

/**
 * The read-model (courthive-query) origin.
 *
 * A SEPARATE service from CFS, and deliberately so: CFS is the mutation authority, and every
 * person-, team-, provider-scoped read belongs in the warehouse
 * (`Mentat/planning/READ_MODEL_QUERY_SERVICE.md`). In development they are different ports — CFS
 * :8383, query :3150 — so `QUERY_SERVER` must be set. In production nginx routes same-origin
 * `/query/*` to the query service, so the empty default plus the `/query` prefix is correct and
 * nothing needs configuring.
 *
 * Mirrors `courthive-public/src/services/api/programsApi.ts`, which resolves the same origin the
 * same way; keep the two in step.
 */
function queryServiceUrl(path: string): string {
  const configured = process.env.QUERY_SERVER;
  return configured ? `${configured}${path}` : `/query${path}`;
}

/**
 * One TEAM's SCHEDULE — every competition it took part in, whoever owned them, published or not.
 *
 * This is NOT `getCalendar`. A calendar answers "what does this provider own", and a tournament
 * lives in exactly one of them (`detachFromOtherCalendars` enforces it). A college dual belongs to
 * the seasons of TWO programmes, so it is deliberately in neither calendar; the relation it needs
 * is participation.
 *
 * Served by **courthive-query**, not CFS. It was briefly read from CFS's `participation_index`
 * while that was the only implementation; that read model duplicated one courthive-query already
 * answered, for the same id, out of the same database — punch-list **M8**. The operator route is
 * role-gated `ADMIN` / `SUPER_ADMIN` there exactly as it was on CFS, so {@link hasGlobalAdminRole}
 * remains the matching client gate.
 *
 * An absolute (or `/query`-prefixed) URL is passed to `baseApi` on purpose: axios ignores
 * `baseURL` for an absolute URL, so the request still carries the Authorization header, the
 * single-flight 401 refresh and the error toast that every other call gets.
 */
export async function getParticipation({ subjectId }: { subjectId: string }) {
  return await baseApi.get(queryServiceUrl(`/programs/${encodeURIComponent(subjectId)}/participations`));
}

export async function getProviders(): Promise<ProvidersResponse> {
  return await baseApi.post('/provider/allProviders', {});
}

export async function getUsers(): Promise<UsersResponse> {
  return await baseApi.post(authUrl('/auth/allusers'), {});
}

export async function removeUser({ email }: { email: string }) {
  return await baseApi.post(authUrl('/auth/remove'), { email });
}

// Whole-record writes bypass mutationRequest. Return the refusal in the shape their callers already handle.
async function factoryWriteRefusal() {
  await pendingFactoryCheck();
  const error = factoryWriteError();
  return error && { status: 409, data: { error: error.message, errorCode: error.code } };
}

/**
 * Replace the server's record (`POST /factory/save`). With a `commandId` (C3, see durableSave.ts) the
 * save is durable and optionally conditional, and every answer but a 401 resolves, so the caller can
 * tell a 409 conflict and a refusal from a lost answer; baseApi raises no toast, the caller reports.
 * Without one it behaves as it always has: refusals toasted by baseApi and resolved to `undefined`.
 */
export async function sendTournament({
  tournamentRecord,
  commandId,
  expectedServerUpdatedAt,
}: {
  tournamentRecord: any;
  commandId?: string;
  expectedServerUpdatedAt?: Record<string, string | null>;
}) {
  const refusal = await factoryWriteRefusal();
  if (refusal) return refusal;
  const durable = commandId !== undefined;
  const body = {
    tournamentRecord,
    ...(durable && { commandId }),
    ...(expectedServerUpdatedAt && { expectedServerUpdatedAt }),
  };
  const options = durable
    ? {
        timeout: 20_000,
        // A 401 still rejects, so baseApi's interceptor gets its one silent refresh-and-retry.
        validateStatus: (status: number) => status !== 401,
        silenceErrors: true,
      }
    : undefined;
  const response = await baseApi.post('/factory/save', body, options);
  // The saved record replaced the server's: this copy is the server's as of that write (P49). Only on
  // success: a 409 carries the server's current write as a bare string, and this copy is not at it.
  if (response?.data?.success) setServerSyncFrom(response.data.serverUpdatedAt);
  return response;
}

export async function removeTournament({ providerId, tournamentId }: { providerId: string; tournamentId: string }) {
  const refusal = await factoryWriteRefusal();
  if (refusal) return refusal;
  // silenceErrors: callers inspect response.data.error themselves so they can
  // map errorCode to a localized message and decide whether to run localDelete.
  return await baseApi.post('/factory/remove', { providerId, tournamentId }, { silenceErrors: true });
}

/**
 * PUBLIC tournament SEARCH — one page, from the READ MODEL (courthive-query), not from CFS.
 *
 * `search` is a pre-built query string (`?q=…&limit=…&offset=…`) because its encoding — which
 * facets are present, how arrays become CSV — is a contract worth testing on its own; it is built
 * by `buildSearchQueryString` in `searchTournaments.ts`, which also walks the pages.
 *
 * Unauthenticated by design: the published gate is a SQL predicate on the endpoint, not a guard on
 * the caller, so this route can never serve an unpublished tournament and needs no token.
 */
export async function getTournamentSearch(search: string) {
  return await baseApi.get(queryServiceUrl(`/tournaments/search${search}`));
}
