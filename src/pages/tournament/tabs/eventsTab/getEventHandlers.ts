/**
 * Event handlers for draw view interactions.
 * Handles clicks on participants, scores, schedules, venues, and round headers.
 */
import { recordExitBeforeArrival } from 'services/transitions/recordExitBeforeArrival';
import { getAdditionalSeedContext } from 'components/popovers/additionalSeedContext';
import { handleRoundVisibilityClick } from './options/handleRoundVisibilityClick';
import { selectPositionAction } from 'components/popovers/selectPositionAction';
import { fixtures, participantConstants, tools } from 'competition-factory';
import { handleRoundHeaderClick } from './options/handleRoundHeaderClick';
import { openScorecard } from 'components/overlays/scorecard/scorecard';
import { enterMatchUpScore } from 'services/transitions/scoreMatchUp';
import { mutationRequest } from 'services/mutation/mutationRequest';
import { resolveSideDrawPosition } from './resolveSideDrawPosition';
import { showRefusal } from 'services/transitions/blockingMatchUp';
import { InlineScoringManager } from 'courthive-components';
import { tournamentEngine } from 'services/factory/engine';
import { hasFinalResult } from 'functions/hasFinalResult';

import { matchUpActions } from 'components/popovers/matchUpActions';
import { SET_MATCHUP_STATUS } from 'constants/mutationConstants';
import { getTargetAttribute } from 'services/dom/parentAndChild';
import { getFollowActions } from './getFollowActions';
import { tipster } from 'components/popovers/tipster';

import { BOTTOM } from 'constants/tmxConstants';
import { t } from 'i18n';

const { TEAM } = participantConstants;

interface EventHandlersParams {
  callback: (params?: any) => void;
  composition?: any;
  drawId: string;
  /**
   * Read on every click, never captured. The draw view refreshes in place after a score, and handlers
   * holding the eventData of the FIRST render answered with matchUps from before it.
   */
  getEventData: () => any;
}

function indexMatchUps(eventData: any) {
  const matchUps = eventData?.drawsData?.flatMap(({ structures }: any) =>
    structures
      .flatMap((structure: any) => [
        ...[structure.structures?.flatMap((structure: any) => Object.values(structure.roundMatchUps || {}).flat())],
        ...Object.values(structure.roundMatchUps || {}).flat(),
      ])
      .filter(Boolean),
  );
  return { eventData, matchUps, matchUpsMap: tools.createMap(matchUps, 'matchUpId') };
}

export function getEventHandlers({ callback, composition, drawId, getEventData }: EventHandlersParams) {
  let indexed = indexMatchUps(getEventData());
  const current = () => {
    const eventData = getEventData();
    if (eventData !== indexed.eventData) indexed = indexMatchUps(eventData);
    return indexed;
  };
  const getMatchUp = (props: any) => {
    const matchUpId = getTargetAttribute(props.pointerEvent.target, 'tmx-m', 'id');
    return current().matchUpsMap[matchUpId];
  };

  const getSideNumber = (props: any) => parseInt(getTargetAttribute(props.pointerEvent.target, 'tmx-sd', 'sideNumber'));
  const getStructureId = (props: any) => getTargetAttribute(props.pointerEvent.target, 'tmx-str', 'id');
  const getRoundNumber = (props: any) =>
    parseInt(getTargetAttribute(props.pointerEvent.target, 'tmx-rd', 'roundNumber'));

  const sideClick = (props: any) => {
    const matchUp = getMatchUp(props);
    if (!matchUp) return;

    const sideNumber = getSideNumber(props);

    const side = props.side || matchUp.sides?.find((side: any) => side.sideNumber === sideNumber);
    // by sideNumber, never by array index — see resolveSideDrawPosition for the measurement that
    // retired the index fallback this line used to carry
    const { drawPosition, unresolved } = resolveSideDrawPosition({ matchUp, sideNumber, side });
    if (unresolved) {
      console.warn('[TMX] side click could not resolve a side', {
        matchUpId: matchUp.matchUpId,
        sideNumber,
      });
    }

    const { validActions: actions } =
      (matchUp.drawId &&
        tournamentEngine.positionActions({
          structureId: matchUp?.structureId,
          matchUpId: matchUp?.matchUpId,
          drawId: matchUp?.drawId,
          drawPosition,
          policyDefinitions: {
            ...fixtures.policies.POLICY_POSITION_ACTIONS_UNRESTRICTED,
          },
        })) ||
      {};

    const participantId = side?.participantId || side?.participant?.participantId;
    const { eventData, matchUps } = current();
    const followActions = getFollowActions({
      // a group's matchUp is in its container: the structure the view shows, never offered as somewhere to go
      currentStructureId: matchUp?.containerStructureId ?? matchUp?.structureId,
      eventId: eventData?.eventInfo?.eventId,
      drawId: matchUp?.drawId,
      participantId,
      eventData,
      matchUps,
    });
    // Offered only where the seeding policy's `additionalSeeds` allowance has room and this
    // participant is not already seeded. It creates a seat rather than filling one, so it is
    // appended here alongside the other locally-derived actions rather than coming back from
    // `positionActions`, which enumerates what can be done with the seats the draw already has.
    const { action: additionalSeed, basisLabel } = participantId
      ? getAdditionalSeedContext({
          structureId: matchUp?.structureId,
          drawId: matchUp?.drawId,
          participantId,
        })
      : {};

    const augmentedActions = participantId
      ? [
          ...(actions || []),
          ...followActions,
          ...(additionalSeed ? [additionalSeed] : []),
          { type: 'VIEW_PLAYER_CARD', payload: { participantId } },
          // the whole path through the draw, in the topology — only where there is more than one structure
          ...(drawStructureCount(eventData, matchUp?.drawId) > 1
            ? [
                {
                  type: 'VIEW_PLAYER_JOURNEY',
                  payload: { participantId, eventId: eventData?.eventInfo?.eventId, drawId: matchUp?.drawId },
                },
              ]
            : []),
        ]
      : actions;

    selectPositionAction({ ...props, actions: augmentedActions, title: basisLabel, callback });
  };
  const scoreClick = (props: any) => {
    const sideNumber = getSideNumber(props);
    const matchUp = getMatchUp(props);
    if (!matchUp) return;

    const { validActions } =
      tournamentEngine.matchUpActions({
        matchUpId: matchUp.matchUpId,
        drawId: matchUp.drawId,
        sideNumber,
      }) || {};

    const readyToScore = validActions?.find(({ type }: any) => type === 'SCORE');
    // one participant here and the other not yet arrived: a walkover or default can be recorded now
    const exitAction = validActions?.find(({ type }: any) => type === 'EXIT');

    if (readyToScore) {
      if (matchUp.matchUpType === TEAM) {
        const onClose = () => callback();
        const title = current().eventData?.eventInfo?.eventName;

        const { matchUpId, drawId } = matchUp;
        openScorecard({ title, drawId, matchUpId, onClose });
      } else {
        enterMatchUpScore({ matchUpId: matchUp.matchUpId, callback });
      }
    } else if (exitAction) {
      recordExitBeforeArrival({ action: exitAction, matchUp, callback });
    } else if (matchUp.matchUpStatus && !['TO_BE_PLAYED', 'COMPLETED', 'BYE'].includes(matchUp.matchUpStatus)) {
      // For non-terminal statuses (SUSPENDED, IN_PROGRESS, etc.) that don't have a SCORE action,
      // still allow opening the scoring modal to edit/clear the score
      enterMatchUpScore({ matchUpId: matchUp.matchUpId, callback });
    }
  };

  // Inline scoring: create manager when composition has inlineScoring config
  let inlineManager: InlineScoringManager | undefined;
  if (composition?.configuration?.inlineScoring) {
    inlineManager = new InlineScoringManager({
      onSubmit: ({ matchUpId: mId, matchUp: scoredMatchUp }) => {
        const { matchUpStatus, matchUpFormat, winningSide, score } = scoredMatchUp;
        // Map sets for the factory outcome — include point scores (factory accepts
        // both string and numeric values) but ensure they are always paired.
        const sets = (score?.sets || []).map((s: any) => ({
          setNumber: s.setNumber,
          side1Score: s.side1Score,
          side2Score: s.side2Score,
          ...(s.side1TiebreakScore != null && { side1TiebreakScore: s.side1TiebreakScore }),
          ...(s.side2TiebreakScore != null && { side2TiebreakScore: s.side2TiebreakScore }),
          ...(s.side1PointScore != null &&
            s.side2PointScore != null && {
              side1PointScore: s.side1PointScore,
              side2PointScore: s.side2PointScore,
            }),
          ...(s.winningSide != null && { winningSide: s.winningSide }),
        }));
        const methods = [
          {
            method: SET_MATCHUP_STATUS,
            params: {
              allowChangePropagation: true,
              drawId: scoredMatchUp.drawId || drawId,
              outcome: {
                score: { sets },
                matchUpFormat,
                matchUpStatus,
                winningSide,
              },
              matchUpId: mId,
            },
          },
        ];
        // When a match completes (winningSide set), participants may advance —
        // trigger a full refresh so lucky draw highlighting and structural changes apply.
        // A completed tie has no winner but still finishes the match (and changes the group's tally).
        const finished = hasFinalResult({ winningSide, matchUpStatus });
        // A refused inline score used to snap back in silence; say why, and name the later result in the way if the
        // factory names one (8.7.0), with Show.
        const mutationCallback = (result: any) => {
          if (result?.error)
            showRefusal(result, { fallback: result.info ?? result.error.message ?? t('common.error') });
          callback({ ...result, refresh: finished });
        };
        mutationRequest({ methods, callback: mutationCallback });
      },
    });

    // Pre-create engines for all ready-to-score matchUps
    for (const matchUp of indexed.matchUps || []) {
      if (matchUp?.readyToScore && !hasFinalResult(matchUp) && matchUp?.matchUpFormat) {
        inlineManager.getOrCreate(matchUp.matchUpId, matchUp.matchUpFormat, matchUp);
      }
    }
  }

  const eventHandlers = {
    centerInfoClick: () => console.log('centerInfo click'),
    roundHeaderClick: (props: any) => {
      const roundNumber = getRoundNumber(props);
      const structureId = getStructureId(props);
      return handleRoundHeaderClick({
        pointerEvent: props.pointerEvent,
        roundNumber,
        structureId,
        eventData: current().eventData,
        callback,
        drawId,
      });
    },
    roundVisibilityClick: (props: any) => {
      const roundNumber = getRoundNumber(props);
      const structureId = getStructureId(props);
      handleRoundVisibilityClick({
        pointerEvent: props.pointerEvent,
        roundNumber,
        structureId,
        eventData: current().eventData,
        callback,
        drawId,
      });
    },
    scheduleClick: (props: any) => {
      if (props?.pointerEvent) {
        props.pointerEvent.stopPropagation();
        const matchUpId = getTargetAttribute(props.pointerEvent.target, 'tmx-m', 'id');
        const matchUp = current().matchUpsMap[matchUpId];
        matchUpActions({ pointerEvent: props.pointerEvent, matchUp, callback });
      }
    },
    venueClick: (props: any) => {
      const matchUp = getMatchUp(props);
      if (props?.pointerEvent && matchUp?.schedule?.venueId) {
        const venueId = matchUp.schedule.venueId;
        const address = tournamentEngine.q.venue({ venueId })?.addresses?.[0];
        const { latitude, longitude } = address || {};

        if (!latitude || !longitude) return;

        const google = `https://www.google.com/maps/@?api=1&map_action=map&center=${latitude}%2C${longitude}&zoom=18&basemap=satellite`;
        const bing = `https://bing.com/maps/default.aspx?cp=${latitude}~${longitude}&lvl=17&style=h`;
        const openMap = (provider: string) => {
          const url = provider && latitude && longitude && ((provider === 'google' && google) || bing);
          if (url) window.open(url, '_blank');
        };
        const venueOptions = [
          { heading: 'Venue Location' },
          { divider: 'divider' },
          {
            onClick: () => openMap('google'),
            hide: !latitude || !longitude,
            text: t('maps.google'),
          },
          {
            onClick: () => openMap('bing'),
            hide: !latitude || !longitude,
            text: t('maps.bing'),
          },
        ];

        tipster({ items: venueOptions, target: props.pointerEvent.target, config: { placement: BOTTOM } });
      }
    },
    participantClick: sideClick,
    matchUpClick: scoreClick,
    scoreClick,
  };

  return { eventHandlers, inlineManager };
}

/** The top-level structures of a draw, as the event's drawsData lists them. */
function drawStructureCount(eventData: any, drawId?: string): number {
  return eventData?.drawsData?.find((d: any) => d.drawId === drawId)?.structures?.length ?? 0;
}
