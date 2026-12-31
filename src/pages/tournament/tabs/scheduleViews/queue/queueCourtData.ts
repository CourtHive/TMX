/**
 * The Schedule Queue's courts, read from the day the Grid reads: each court's matches, whether it is free or has a
 * live match, and the row a match takes when it goes on (`queueCourts.ts` holds the rules).
 */
import { getReservedCellsForDate } from 'services/facilitySchedule/reservedCells';
import { nextOpenRow, occupiesCourt, type CourtRowEntry } from './queueCourts';
import { getCachedScheduleMatchUps } from '../schedule2DataCache';
import { tournamentEngine } from 'services/factory/engine';
import { gridDisabledCourtIds } from '../courtUseGrid';

// constants and types
import type { QueueCardState } from 'courthive-components';
import type { QueueDay } from './queueData';

export interface QueueCourt {
  courtId: string;
  venueId: string;
  label: string;
  /** Out of use today. */
  disabled: boolean;
  /** A match is called, live, suspended or incomplete here: the court takes no other call (CA, 27 December 2026). */
  occupied: boolean;
  /** In use and holding no match: a match may be called onto it, by the operator or by itself. */
  free: boolean;
  entries: CourtRowEntry[];
}

type StateOf = (matchUp: any) => QueueCardState;

/** The day's courts in grid order. */
export function readQueueCourts(date: string, day: QueueDay, stateOf: StateOf): QueueCourt[] {
  const courtsData: any[] = getCachedScheduleMatchUps(date)?.courtsData ?? [];
  const disabled = gridDisabledCourtIds(date);
  const multipleVenues = new Set(courtsData.map((court) => court.venueId)).size > 1;
  return courtsData.map((court) => {
    const onCourt = day.matchUps.filter((matchUp) => matchUp.schedule?.courtId === court.courtId);
    const entries = onCourt.map((matchUp) => ({ courtOrder: matchUp.schedule?.courtOrder, state: stateOf(matchUp) }));
    const isDisabled = disabled.has(court.courtId);
    const occupied = entries.some((entry) => occupiesCourt(entry.state));
    return {
      courtId: court.courtId,
      venueId: court.venueId,
      label: [multipleVenues && court.venueName, court.courtName ?? court.courtId].filter(Boolean).join(' · '),
      disabled: isDisabled,
      occupied,
      free: !isDisabled && !occupied,
      entries,
    };
  });
}

/** Rows no match may take on this court: a booking's, or a linked tournament's reservation. */
function reservedRows(date: string, courtId: string): Set<number> {
  const tournamentId = tournamentEngine.getTournamentId();
  if (!tournamentId) return new Set();
  return new Set(
    getReservedCellsForDate(date, tournamentId)
      .filter((cell) => cell.courtId === courtId)
      .map((cell) => Number(cell.courtOrder)),
  );
}

/** How far the row search looks past the last row before giving up: a booking is never this long. */
const MAX_ROW_SEARCH = 200;

/**
 * The row a match takes when it goes on this court now. A booking can sit in rows the day's grid does not show, so
 * the grid is asked about the row found until it is not a booked one.
 */
export function queueRowFor(date: string, court: QueueCourt): number | undefined {
  const blocked = reservedRows(date, court.courtId);
  for (let tries = 0; tries < MAX_ROW_SEARCH; tries++) {
    const row = nextOpenRow(court.entries, blocked);
    const result = getCachedScheduleMatchUps(date, { minCourtGridRows: row });
    const index = (result?.courtsData ?? []).findIndex((c: any) => c.courtId === court.courtId);
    if (index < 0) return undefined;
    const cell = result?.rows?.[row - 1]?.[`${result.courtPrefix ?? 'C|'}${index}`];
    if (!cell?.isBlocked) return row;
    blocked.add(row);
  }
  return undefined;
}
