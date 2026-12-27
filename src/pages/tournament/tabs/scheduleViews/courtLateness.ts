/**
 * Schedule2 — how far ahead of or behind its plan each court ran through a day (CA, 2026-12-19).
 *
 * For every matchUp on a court that day with a planned time, lateness is the call time minus the planned time, in
 * whole minutes: negative is early, positive is late. A matchUp not yet called whose planned time has passed is
 * WAITING, and its lateness is how long it has waited so far (`minutesLate`, with its grace period and its
 * venue-today rule). A matchUp neither called nor overdue has no point yet.
 *
 * A court with no planned times (FOLLOWED_BY order, or times never set) has nothing to compare against, and says so:
 * no plan is estimated (CA, 2026-12-19).
 *
 * A matchUp under way or finished with no call time has no point either, but it is counted (`uncalledCount`). A day
 * run through a dispatch board that never writes `calledAt` ends with every matchUp played and none called, and the
 * view must say that, not that nothing has happened yet (CA, 2026-12-26). Its lateness is not estimated from
 * `scoredTime`: that is when the result was entered, not when the match was called.
 *
 * Pure: the caller supplies the matchUps, the courts, the instant and the venue zone, so the tests need no clock.
 * Times are read on the venue's clock (`venueWallClockToMs`), not with a fixed UTC offset.
 */

import { factoryConstants, matchUpStatusConstants } from 'competition-factory';
import { venueWallClockToMs } from 'functions/venueTimeFrame';
import { isCompletedStatus } from 'courthive-components';
import { minutesLate } from './scheduledTimeLate';

const { FOLLOWED_BY } = factoryConstants.timeItemConstants;
const { BYE, IN_PROGRESS } = matchUpStatusConstants;
const MS_PER_MINUTE = 60_000;

export type LatenessPoint = {
  matchUpId: string;
  /** the planned time as an instant */
  plannedMs: number;
  /** the planned wall-clock time, as scheduled */
  scheduledTime: string;
  /** minutes after the planned time it was called (negative: early); for a waiting matchUp, minutes waited so far */
  lateMinutes: number;
  waiting: boolean;
  label: string;
};

export type CourtLateness = {
  courtId: string;
  courtName: string;
  /** in planned order */
  points: LatenessPoint[];
  /** whether any matchUp on the court that day has a planned time; false: nothing to compare against */
  planned: boolean;
  /** the latest point's lateness: how far behind the court is now */
  current?: number;
  /** the greatest lateness of the day */
  worst?: number;
  calledCount: number;
  waitingCount: number;
  /** matchUps with a planned time, under way or finished, that carry no call time: played, but nothing to time */
  uncalledCount: number;
};

type CourtSource = { courtId: string; courtName?: string };

export type LatenessParams = {
  matchUps: any[];
  courts: CourtSource[];
  scheduledDate: string;
  now: Date;
  timeZone?: string;
};

function plannedInstant(matchUp: any, scheduledDate: string, timeZone?: string): number | undefined {
  const { scheduledTime, timeModifiers } = matchUp?.schedule ?? {};
  if (!scheduledTime || timeModifiers?.includes(FOLLOWED_BY)) return undefined;
  return venueWallClockToMs(scheduledDate, scheduledTime, timeZone);
}

function sidesLabel(matchUp: any): string {
  const names = (matchUp?.sides ?? []).map((side: any) => side?.participant?.participantName).filter(Boolean);
  return names.join(' – ');
}

/** Under way or finished with no call time: played, so not waiting, and with no call to measure. */
function playedUncalled(matchUp: any): boolean {
  const status = matchUp?.matchUpStatus;
  if (matchUp?.schedule?.calledAt || status === BYE || matchUp?.sides?.some((side: any) => side?.bye)) return false;
  return status === IN_PROGRESS || isCompletedStatus(status);
}

function pointFor(matchUp: any, params: LatenessParams): LatenessPoint | undefined {
  const { scheduledDate, now, timeZone } = params;
  const plannedMs = plannedInstant(matchUp, scheduledDate, timeZone);
  if (plannedMs === undefined) return undefined;
  const base = {
    matchUpId: matchUp.matchUpId,
    plannedMs,
    scheduledTime: matchUp.schedule.scheduledTime,
    label: sidesLabel(matchUp),
  };

  const calledMs = matchUp.schedule.calledAt ? Date.parse(matchUp.schedule.calledAt) : Number.NaN;
  if (!Number.isNaN(calledMs)) {
    return { ...base, lateMinutes: Math.round((calledMs - plannedMs) / MS_PER_MINUTE), waiting: false };
  }
  const waited = minutesLate(matchUp, now, timeZone);
  return waited === undefined ? undefined : { ...base, lateMinutes: waited, waiting: true };
}

/** Each court's lateness through the day, in the order the courts are given. */
export function courtLateness(params: LatenessParams): CourtLateness[] {
  const { matchUps, courts, scheduledDate, timeZone } = params;
  const onDate = matchUps.filter(
    (m) => m?.schedule?.scheduledDate === scheduledDate && m?.schedule?.courtId && m?.matchUpId,
  );

  return courts.map(({ courtId, courtName }) => {
    const onCourt = onDate.filter((m) => m.schedule.courtId === courtId);
    const planned = onCourt.some((m) => plannedInstant(m, scheduledDate, timeZone) !== undefined);
    const points = onCourt
      .map((m) => pointFor(m, params))
      .filter((p): p is LatenessPoint => !!p)
      .sort((a, b) => a.plannedMs - b.plannedMs);
    const lates = points.map((p) => p.lateMinutes);
    return {
      courtId,
      courtName: courtName ?? courtId,
      points,
      planned,
      current: points.at(-1)?.lateMinutes,
      worst: lates.length ? Math.max(...lates) : undefined,
      calledCount: points.filter((p) => !p.waiting).length,
      waitingCount: points.filter((p) => p.waiting).length,
      uncalledCount: onCourt.filter(
        (m) => plannedInstant(m, scheduledDate, timeZone) !== undefined && playedUncalled(m),
      ).length,
    };
  });
}

/** The colour band a lateness falls in; the overlay and its legend share these. Exact minutes are in the hover text. */
export type LatenessBand = 'early' | 'onTime' | 'late' | 'veryLate';

export const LATENESS_BANDS: LatenessBand[] = ['early', 'onTime', 'late', 'veryLate'];

export function latenessBand(minutes: number): LatenessBand {
  if (minutes <= -5) return 'early';
  if (minutes < 5) return 'onTime';
  if (minutes < 15) return 'late';
  return 'veryLate';
}
