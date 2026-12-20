/**
 * Schedule2 — whether a card's scheduled time has passed with the matchUp still waiting.
 *
 * `scheduledTimeStatus.ts` colours the time by whether it CAN be met. This is the other question:
 * the clock has passed it, nobody has been called and the matchUp is on no court. The two are
 * independent (a late time can be perfectly playable, and usually is — it is waiting for a court),
 * so lateness is drawn as a box and an elapsed label, never as a colour.
 *
 * ── The rule (CA, 2026-12-12) ──
 *
 *   - Only on the venue's own today. A past day would mark every card; a future day none.
 *   - A grace period of `LATE_GRACE_MINUTES`: a matchUp being called right now is not late.
 *     The label counts from the scheduled time, so the first one shown is `+10m`.
 *   - NOT_BEFORE counts. The time is a promise to the participants, and what is flagged is how
 *     long they have waited past it.
 *   - FOLLOWED_BY does not: it names an order, not a clock time. The factory clears the time when
 *     it writes one (`timeCommitment.ts`), so this only guards a record that carries both.
 *   - A BYE may hold a court, but nobody is waiting to play.
 *   - Called, in progress or completed: not waiting, so not late.
 *
 * `minutesLate` and `scheduledTimeLate` are pure: the caller supplies the instant and the venue zone
 * (`lateClock()` reads them once), so a whole panel shares one reading of the clock and the tests
 * need no clock mock.
 */

import { venueCalendarDate, venueTimeZone, venueWallClockToMs } from 'functions/venueTimeFrame';
import { factoryConstants, matchUpStatusConstants } from 'competition-factory';
import { competitionNow } from 'services/clock/competitionClock';
import { isCompletedStatus } from 'courthive-components';
import { formatDuration } from './inspectorRest';
import { t } from 'i18n';

// constants and types
import type { CardTimeLate } from 'courthive-components';

const { BYE, IN_PROGRESS } = matchUpStatusConstants;
const { FOLLOWED_BY } = factoryConstants.timeItemConstants;

export const LATE_GRACE_MINUTES = 10;
const MS_PER_MINUTE = 60_000;

/** The part of a matchUp lateness reads. Structural, so a hydrated matchUp satisfies it. */
export interface LateSource {
  matchUpStatus?: string;
  sides?: { bye?: boolean }[];
  schedule?: {
    scheduledDate?: string;
    scheduledTime?: string;
    timeModifiers?: string[];
    calledAt?: string;
  };
}

/** One reading of the competition clock and the venue zone, shared by every card of a pass. */
export function lateClock(): { now: Date; timeZone?: string } {
  return { now: competitionNow(), timeZone: venueTimeZone() };
}

/** Whole minutes past the scheduled time, once the grace period is over; otherwise undefined. */
export function minutesLate(matchUp: LateSource | undefined, now: Date, timeZone?: string): number | undefined {
  const { scheduledDate, scheduledTime, timeModifiers, calledAt } = matchUp?.schedule ?? {};
  if (!scheduledDate || !scheduledTime || calledAt) return undefined;
  if (matchUp?.matchUpStatus?.toUpperCase() === BYE || matchUp?.sides?.some((side) => side?.bye)) return undefined;
  if (timeModifiers?.includes(FOLLOWED_BY)) return undefined;
  if (matchUp?.matchUpStatus === IN_PROGRESS || isCompletedStatus(matchUp?.matchUpStatus)) return undefined;
  const nowMs = now.getTime();
  if (Number.isNaN(nowMs) || venueCalendarDate(now, timeZone) !== scheduledDate) return undefined;
  const scheduledMs = venueWallClockToMs(scheduledDate, scheduledTime, timeZone);
  if (scheduledMs === undefined) return undefined;
  const minutes = Math.floor((nowMs - scheduledMs) / MS_PER_MINUTE);
  return minutes >= LATE_GRACE_MINUTES ? minutes : undefined;
}

/** What the card draws for a late matchUp, or undefined when it is not late. */
export function scheduledTimeLate(
  matchUp: LateSource | undefined,
  now: Date,
  timeZone?: string,
): CardTimeLate | undefined {
  const minutes = minutesLate(matchUp, now, timeZone);
  if (minutes === undefined) return undefined;
  const duration = formatDuration(minutes);
  return {
    label: `+${duration}`,
    title: t('schedule.card.time.late', { time: matchUp?.schedule?.scheduledTime, duration }),
  };
}
