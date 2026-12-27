/**
 * The Schedule Desk's data: the day's schedule matchUps, read the way the Grid reads them, turned into the inputs of
 * the components Desk model (`buildDeskModel`). The model sorts and groups; everything only TMX can answer comes from
 * here: the Today classifier, rest and readiness order, live scores, competitive bands and score permissions.
 */
import { classifyTodayBucket } from 'components/tables/common/filters/matchUpStatusPredicates';
import { scheduledMatchUpToCatalogItem, scheduledTimeToMinutes } from '../scheduledCatalog';
import { exitBeforeArrivalAction } from 'services/transitions/recordExitBeforeArrival';
import { pickLiveScore, withLiveScore } from 'services/messaging/liveScoreDisplay';
import { scoreActionPermitted } from 'services/transitions/scoreActionPermitted';
import { getLiveTrackedScore } from 'services/messaging/liveTrackedScores';
import { getTrustedCrowdScore } from 'services/crowd/crowdActivityIndex';
import { getCachedScheduleMatchUps } from '../schedule2DataCache';
import { participantConstants } from 'competition-factory';
import { tournamentEngine } from 'services/factory/engine';
import { orderByReadiness } from '../catalogOrder';
import { evaluateRest } from '../inspectorRest';

// constants and types
import type { DeskCardState, DeskModelInputs, DeskSorts } from 'courthive-components';

const { TEAM } = participantConstants;

/** The fields the Today classifier reads, from a schedule matchUp. */
export function todayRow(matchUp: any, venueTimeZone?: string): any {
  return {
    matchUpStatus: matchUp?.matchUpStatus,
    winningSide: matchUp?.winningSide,
    score: matchUp?.score?.scoreStringSide1,
    readyToScore: matchUp?.readyToScore,
    calledAt: matchUp?.schedule?.calledAt,
    scheduledDate: matchUp?.schedule?.scheduledDate,
    venueTimeZone,
  };
}

/** The Desk counts with the Today classifier, so its columns agree with the MatchUps tab's Today bar. */
export const deskStateOf =
  (venueTimeZone?: string) =>
  (matchUp: any): DeskCardState =>
    classifyTodayBucket(todayRow(matchUp, venueTimeZone)) as DeskCardState;

/** Whether a card's score action opens something: the scorecard, an exit before arrival, or score entry. */
export function deskCanScore(matchUp: any): boolean {
  if (matchUp?.matchUpType === TEAM) return true;
  if (scoreActionPermitted(matchUp)) return true;
  if (matchUp?.readyToScore || !matchUp?.drawId) return false;
  return !!exitBeforeArrivalAction({ matchUpId: matchUp.matchUpId, drawId: matchUp.drawId });
}

/** A decided matchUp's competitive band, from the engine. Undefined when it has none. */
export function deskCompetitiveness(matchUp: any): { band: string; pctSpread?: number } | undefined {
  const profile = tournamentEngine.getMatchUpCompetitiveProfile({ matchUp });
  return profile?.competitiveness ? { band: profile.competitiveness, pctSpread: profile.pctSpread } : undefined;
}

const liveScoreFor = (matchUpId?: string) =>
  pickLiveScore(getLiveTrackedScore(matchUpId), getTrustedCrowdScore(matchUpId));

export interface DeskDay {
  /** The matchUps as the board shows them: a live score overlaid as IN_PROGRESS, as on the Grid. */
  matchUps: any[];
  /** The record's matchUps by id, for actions: score entry gets the record, never a display copy. */
  originals: Map<string, any>;
  courtIds: string[];
}

/** The day's schedule matchUps (scheduled and completed) and its courts in grid order. */
export function readDeskDay(date: string): DeskDay {
  const result = getCachedScheduleMatchUps(date);
  const originals: any[] = (result?.dateMatchUps ?? []).concat(result?.completedMatchUps ?? []);
  return {
    matchUps: originals.map((matchUp) => withLiveScore(matchUp, liveScoreFor)),
    originals: new Map(originals.map((matchUp) => [matchUp.matchUpId, matchUp])),
    courtIds: (result?.courtsData ?? []).map((court: any) => court.courtId),
  };
}

/** The model's inputs for one day. */
export function deskInputs(params: {
  date: string;
  day: DeskDay;
  sorts: DeskSorts;
  venueTimeZone?: string;
  finishingOrder?: DeskModelInputs['finishingOrder'];
}): DeskModelInputs {
  const { date, day, sorts, venueTimeZone, finishingOrder } = params;
  const liveText = new Map(
    day.matchUps.filter((m) => m.liveTracked).map((m) => [m.matchUpId, m.score?.scoreStringSide1 as string]),
  );
  return {
    date,
    matchUps: day.matchUps,
    sorts,
    courtIds: day.courtIds,
    toCatalogItem: scheduledMatchUpToCatalogItem,
    stateOf: deskStateOf(venueTimeZone),
    orderQueue: (matchUps) =>
      orderByReadiness(matchUps, (id) => evaluateRest(id, date), {
        byTime: (m: any) => scheduledTimeToMinutes(m.schedule?.scheduledTime),
      }),
    liveScoreFor: (matchUpId) => liveText.get(matchUpId),
    competitivenessOf: deskCompetitiveness,
    canScore: (matchUp) => deskCanScore(day.originals.get(matchUp.matchUpId) ?? matchUp),
    finishingOrder,
  };
}
