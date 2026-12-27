/**
 * The scheduled catalog's card mapping, time key and reorder write, shared by the Grid's Scheduled panel and the
 * Schedule Queue's Waiting so both show and reorder a day's matchUps the same way.
 */
import { buildCatalogReorderMethods } from './catalogReorder';
import { getCachedAllMatchUps } from './schedule2DataCache';

// constants and types
import type { CatalogMatchUpItem, CatalogReorderChange } from 'courthive-components';

/** Runs schedule methods and then refreshes: the Grid's executor (plan, bulk and deleted-draw aware), or a direct one. */
export type ScheduleExecutor = (methods: any[], onRefresh: () => void) => void;

/**
 * Write a time-block reorder from the catalog, the Scheduled panel or the Queue's Waiting: each changed `timeOrder`, then
 * a refresh that pushes fresh cards (no list reorders its own cards). Through the caller's executor, so the Grid's
 * bulk mode stages it like any other schedule change. Callers do not offer reorder in Plan mode.
 */
export function writeCatalogReorder(
  change: CatalogReorderChange,
  execute: ScheduleExecutor,
  refresh: () => void,
): void {
  const { matchUps } = getCachedAllMatchUps();
  const drawIdOf = (id: string) => (matchUps || []).find((m: any) => m.matchUpId === id)?.drawId;
  const methods = buildCatalogReorderMethods(change, drawIdOf);
  if (methods.length) execute(methods, refresh);
  else refresh();
}

// Convert an "HH:mm" schedule string to total minutes; missing/invalid times
// sort to the bottom of the Scheduled tab by returning +Infinity.
export function scheduledTimeToMinutes(time: string | undefined): number {
  if (!time || typeof time !== 'string') return Number.POSITIVE_INFINITY;
  const parts = time.split(':');
  if (parts.length < 2) return Number.POSITIVE_INFINITY;
  const h = Number.parseInt(parts[0], 10);
  const m = Number.parseInt(parts[1], 10);
  if (Number.isNaN(h) || Number.isNaN(m)) return Number.POSITIVE_INFINITY;
  return h * 60 + m;
}

/**
 * A scheduled matchUp as a catalog card. `isScheduled: false` keeps the card draggable, and `timeOrder` carries the
 * operator's order within its time block.
 */
export function scheduledMatchUpToCatalogItem(m: any): CatalogMatchUpItem {
  return {
    matchUpId: m.matchUpId,
    eventId: m.eventId ?? '',
    eventName: m.eventName ?? '',
    drawId: m.drawId ?? '',
    drawName: m.drawName,
    structureId: m.structureId ?? '',
    structureName: m.structureName,
    stage: m.stage,
    roundNumber: m.roundNumber ?? 0,
    roundName: m.roundName,
    matchUpFormat: m.matchUpFormat,
    matchUpType: m.matchUpType,
    matchUpStatus: m.matchUpStatus,
    gender: m.gender,
    sides: (m.sides || []).map((s: any) => ({
      participantName: s.participant?.participantName ?? s.participantName,
      participantId: s.participantId ?? s.participant?.participantId,
      seedNumber: s.seedValue ?? s.seedNumber,
      individualParticipants: s.participant?.individualParticipants,
    })),
    isScheduled: false,
    scheduledTime: m.schedule?.scheduledTime,
    scheduledCourtName: m.schedule?.courtName,
    timeOrder: m.schedule?.timeOrder,
  };
}
