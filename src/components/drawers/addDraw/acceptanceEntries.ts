/**
 * The topology Fit mode's acceptance line, on TMX's side (TOPOLOGY_FIT_MODE.md § levers, step 3; CA 2026-11-08).
 *
 * The control (courthive-components) draws the line through the event's entries in ACCEPTANCE ORDER (CA, 2026-11-16;
 * the plan's first version ranked them by the active rating scale): the stage's accepted entries as the one list the
 * factory numbers with `entryPosition`, then its alternates by theirs, then the rest; entries without a position follow
 * the positioned ones of their group in event order — the entries table's own order (`compareEntryPosition`). The
 * active scale's rating is the row's label, not its order. A cut makes pending entry changes; the fit is asked with them as trial
 * `drawEntries`, and Generate applies them in the same request that adds the draw, so the statuses and the draw
 * land together or not at all.
 *
 * Pure: the participants and the scale are handed in.
 */
import { drawDefinitionConstants, entryStatusConstants, resolveScaleValueNumber } from 'competition-factory';
import { compareEntryPosition } from 'components/tables/eventsTable/unified/entryPosition';

import { MODIFY_ENTRIES_STATUS, SET_ENTRY_QUALIFYING_PATH } from 'constants/mutationConstants';

type Entry = { participantId: string; entryStatus?: string; entryStage?: string; entryPosition?: number };
type Scale = { scaleName: string; accessor?: string };
export type EntryChange = { participantId: string; from: string; to: string; fromStage?: string; toStage?: string };
export type AcceptanceEntry = {
  participantId: string;
  name: string;
  entryStatus: string;
  entryStage?: string;
  rankLabel?: string;
  rankOrder?: number;
};

const { MAIN, QUALIFYING } = drawDefinitionConstants;
const { ALTERNATE, STRUCTURE_SELECTED_STATUSES } = entryStatusConstants;
const ACCEPTED = new Set<string>(STRUCTURE_SELECTED_STATUSES);

// the lists acceptance order is kept in: the accepted statuses together, then alternates, then the rest
const groupRank = (entryStatus?: string) =>
  entryStatus && ACCEPTED.has(entryStatus) ? 0 : entryStatus === ALTERNATE ? 1 : 2;
const ENTRY_STAGES = new Set<string>([MAIN, QUALIFYING]);

/**
 * The event's entries for the acceptance line, in acceptance order (see the module comment), each labelled with its
 * rating on `ratingScale` when it has one. `stage` 'ALL' keeps MAIN and QUALIFYING, each in its own order.
 */
export function acceptanceEntries({
  entries,
  participants,
  eventType = 'SINGLES',
  ratingScale: scale,
  stage = MAIN,
}: {
  entries: Entry[];
  stage?: string;
  participants: any[];
  /** the ratings read are the event type's; an event without one reads singles ratings */
  eventType?: string;
  ratingScale?: Scale;
}): AcceptanceEntry[] {
  const byId = new Map(participants.map((participant) => [participant.participantId, participant]));

  const ordered = entries
    .map((entry, index) => ({ entry, entryPosition: entry.entryPosition, _entryIndex: index }))
    .filter(({ entry }) =>
      stage === 'ALL' ? ENTRY_STAGES.has(entry.entryStage ?? MAIN) : (entry.entryStage ?? MAIN) === stage,
    )
    .sort((a, b) => groupRank(a.entry.entryStatus) - groupRank(b.entry.entryStatus) || compareEntryPosition(a, b));

  return ordered.map(({ entry }, rankOrder) => {
    const participant = byId.get(entry.participantId);
    const rawValue = scale
      ? participant?.ratings?.[eventType]?.find((rating: any) => rating.scaleName === scale.scaleName)?.scaleValue
      : undefined;
    const value = scale
      ? resolveScaleValueNumber(rawValue, { accessor: scale.accessor, scaleName: scale.scaleName })
      : undefined;
    return {
      rankOrder,
      entryStage: entry.entryStage ?? MAIN,
      participantId: entry.participantId,
      name: participant?.participantName ?? entry.participantId,
      entryStatus: entry.entryStatus ?? '',
      ...(value !== undefined && scale && { rankLabel: `${scale.scaleName} ${value}` }),
    };
  });
}

/** The entries with the acceptance line's changes: the trial a fit is asked about, and the draw generated from. */
export function withEntryChanges<T extends Entry>(entries: T[], changes: EntryChange[] = []): T[] {
  if (!changes.length) return entries;
  const bySource = new Map(changes.map((change) => [`${change.fromStage ?? MAIN}:${change.participantId}`, change]));
  return entries.map((entry) => {
    const change = bySource.get(`${entry.entryStage ?? MAIN}:${entry.participantId}`);
    return change ? { ...entry, entryStatus: change.to, entryStage: change.toStage ?? entry.entryStage } : entry;
  });
}

/** Keep the original source through successive previews, so stage moves are applied once at Generate. */
export function composeEntryChanges(entries: Entry[], ...groups: EntryChange[][]): EntryChange[] {
  return entries.flatMap((entry) => {
    const fromStage = entry.entryStage ?? MAIN;
    let stage = fromStage;
    let status = entry.entryStatus;
    for (const changes of groups) {
      const change = changes.find(
        (change) => change.participantId === entry.participantId && (change.fromStage ?? MAIN) === stage,
      );
      if (change) {
        status = change.to;
        stage = change.toStage ?? stage;
      }
    }
    return status === entry.entryStatus && stage === fromStage
      ? []
      : [
          {
            participantId: entry.participantId,
            from: entry.entryStatus ?? '',
            to: status ?? '',
            fromStage,
            ...(stage !== fromStage && { toStage: stage }),
          },
        ];
  });
}

/**
 * The changes as mutations, one per status they move to, to run before the draw is added. With a flight's drawId they
 * are the flight's: the factory changes that flight's entries (`modifyEntriesStatus`), not the event's.
 */
export function entryChangeMethods(eventId: string, changes: EntryChange[] = [], flightDrawId?: string | null): any[] {
  const groups = new Map<
    string,
    { stage: string; entryStage: string; entryStatus: string; participantIds: Set<string> }
  >();
  for (const { participantId, to, fromStage = MAIN, toStage = fromStage } of changes) {
    const key = `${fromStage}:${toStage}:${to}`;
    const group = groups.get(key) ?? {
      stage: fromStage,
      entryStage: toStage,
      entryStatus: to,
      participantIds: new Set<string>(),
    };
    group.participantIds.add(participantId);
    groups.set(key, group);
  }
  return [...groups.values()].map(({ participantIds, ...group }) => ({
    method: MODIFY_ENTRIES_STATUS,
    params: { eventId, ...(flightDrawId && { drawId: flightDrawId }), ...group, participantIds: [...participantIds] },
  }));
}

/**
 * A band of the QUALIFYING acceptance list, as the topology builder assigns it: a pool of entries and the path they
 * take. A pool is one qualifying card's entries or, for parallel cards into the same MAIN round, the entries they
 * share: `structureNames` then lists each card and `structureName` joins them (`Qualifying 1 + Qualifying 2`). The
 * assignment does not say which entry plays which card; that is decided when the draw is generated.
 */
export type QualifyingPathAssignment = {
  participantIds: string[];
  entryStageSequence: number;
  structureNames?: string[];
  structureName: string;
  roundTarget: number;
};

/**
 * The assignments as pools: one per path (MAIN round and stage sequence), each entry once. The builder gives one
 * assignment per pool; assignments that name the same path are the same pool, and are read as one.
 */
export function qualifyingPools(assignments: QualifyingPathAssignment[] = []): QualifyingPathAssignment[] {
  const pools = new Map<string, QualifyingPathAssignment>();
  const assigned = new Set<string>();
  for (const assignment of assignments) {
    const key = `${assignment.roundTarget}:${assignment.entryStageSequence}`;
    const structureNames = assignment.structureNames ?? [assignment.structureName];
    const pool = pools.get(key);
    const names = [...new Set([...(pool?.structureNames ?? []), ...structureNames])];
    const participantIds = assignment.participantIds.filter((participantId) => !assigned.has(participantId));
    participantIds.forEach((participantId) => assigned.add(participantId));
    pools.set(key, {
      participantIds: [...(pool?.participantIds ?? []), ...participantIds],
      entryStageSequence: assignment.entryStageSequence,
      roundTarget: assignment.roundTarget,
      structureName: names.join(' + '),
      structureNames: names,
    });
  }
  return [...pools.values()];
}

/**
 * Whether the pools route their entries: more than one, or one into a MAIN round after the first. A lone pool into
 * round 1 (one qualifying structure, or parallel ones sharing it) needs no path.
 */
function routesQualifying(pools: QualifyingPathAssignment[]): boolean {
  return pools.length > 1 || pools.some(({ roundTarget }) => roundTarget > 1);
}

/**
 * The entries with the paths the bands give them, as Generate will write them: the fit and the draw are asked about
 * the entries as they will be. Without the paths the factory cannot tell which qualifying structure an entry plays,
 * and a stronger field of 16 for R3 beside a weaker 32 for R1 reads as 48 entries for one structure of 32.
 */
export function withQualifyingPaths(entries: any[], assignments: QualifyingPathAssignment[] = []): any[] {
  const pools = qualifyingPools(assignments);
  if (!routesQualifying(pools)) return entries;
  const paths = new Map(
    pools.flatMap(({ participantIds, roundTarget, entryStageSequence }) =>
      participantIds.map((participantId) => [participantId, { roundTarget, entryStageSequence }] as const),
    ),
  );
  return entries.map((entry) => {
    const path = entry.entryStage === QUALIFYING ? paths.get(entry.participantId) : undefined;
    return path ? { ...entry, ...path } : entry;
  });
}

/**
 * The paths the topology builder decided for the QUALIFYING entries, as `setEntryQualifyingPath` methods for Generate's
 * request (CA, 2026-11-18): each band's entries take its card's MAIN round and stage sequence. Written only when the
 * routing needs them — more than one band, or a band into a MAIN round after the first — so a draw with one qualifying
 * structure into round 1 changes no entry it did not change before.
 */
export function qualifyingPathMethods(
  eventId: string,
  assignments: QualifyingPathAssignment[] = [],
  flightDrawId?: string | null,
): any[] {
  const pools = qualifyingPools(assignments);
  if (!routesQualifying(pools)) return [];
  return pools
    .filter(({ participantIds }) => participantIds.length)
    .map(({ participantIds, roundTarget, entryStageSequence }) => ({
      method: SET_ENTRY_QUALIFYING_PATH,
      params: {
        eventId,
        ...(flightDrawId && { drawId: flightDrawId }),
        participantIds,
        roundTarget,
        entryStageSequence,
      },
    }));
}
