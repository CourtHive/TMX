import { matchUpLabel } from 'pages/tournament/tabs/scheduleViews/matchUpReadiness';
import { navigateToEvent } from 'components/tables/common/navigateToEvent';
import { tmxToast } from 'services/notifications/tmxToast';
import { tournamentEngine } from 'services/factory/engine';
import { errorConditionConstants } from 'competition-factory';
import { t } from 'i18n';

/**
 * The result that stands in the way of a refused clear or correction.
 *
 * Since factory 8.7.0 a refusal caused by a later entered result names that result in `context.blockingMatchUpId`:
 * a clear (`ERR_RESULTS_DOWNSTREAM`), a correction that would take back an award a later result depends on
 * (`ERR_UNCHANGED_CANNOT_CHANGE_OUTCOME`), or one that would change who was fed into a round already played
 * (`ERR_CANNOT_CHANGE_FEED_ELIGIBILITY`). The release notes ask clients to show that matchUp. This names it and offers
 * Show, which goes to its structure and highlights it the way the schedule's "View draw" does (`navigateToEvent`
 * with a pending matchUp focus). Plan: Mentat `planning/TMX_BLOCKING_MATCHUP_NAVIGATION.md`.
 */
export type BlockingMatchUp = {
  /** The matchUp the factory named. */
  matchUpId: string;
  /** The matchUp to highlight: a TEAM line shows in its dual, so its dual. */
  focusMatchUpId: string;
  eventId: string;
  drawId: string;
  label: string;
};

/**
 * The wording for each code that can name a blocker. Read when a message is built, not when the module loads:
 * `mutationRequest` imports this, and like it (`factory.errorConditionConstants` inside its calls) nothing here should
 * need the factory's constants just to be imported.
 */
function messageKey(code: string | undefined): string {
  const { RESULTS_DOWNSTREAM, CANNOT_CHANGE_OUTCOME, CANNOT_CHANGE_FEED_ELIGIBILITY } = errorConditionConstants;
  const keys: Record<string, string> = {
    [RESULTS_DOWNSTREAM.code]: 'toasts.blocking.clear',
    [CANNOT_CHANGE_OUTCOME.code]: 'toasts.blocking.correction',
    [CANNOT_CHANGE_FEED_ELIGIBILITY.code]: 'toasts.blocking.feedEligibility',
  };
  return (code && keys[code]) || 'toasts.blocking.other';
}

/** The id of the result a refusal names as standing in its way, if it names one. */
export function blockingMatchUpIdOf(result: any): string | undefined {
  const matchUpId = result?.context?.blockingMatchUpId;
  return typeof matchUpId === 'string' && matchUpId ? matchUpId : undefined;
}

/**
 * The named matchUp, found in the local record. Undefined when it is not there (a server refusal can be ahead of the
 * local sync), so a caller names no match and offers nothing to show rather than navigating to nowhere.
 */
export function resolveBlockingMatchUp(
  matchUpId: string,
  find: (matchUpId: string) => any = engineMatchUp,
): BlockingMatchUp | undefined {
  const matchUp = find(matchUpId);
  if (!matchUp?.eventId || !matchUp?.drawId) return undefined;
  return {
    matchUpId,
    focusMatchUpId: matchUp.matchUpTieId ?? matchUpId,
    eventId: matchUp.eventId,
    drawId: matchUp.drawId,
    label: matchUpLabel(matchUp),
  };
}

/** Go to the structure holding the matchUp and highlight it (its own event and draw, which may differ from the source's). */
export function showBlockingMatchUp(blocking: BlockingMatchUp): void {
  const { eventId, drawId, focusMatchUpId } = blocking;
  navigateToEvent({ eventId, drawId, matchUpId: focusMatchUpId, renderDraw: true });
}

/** The message for a refusal that names a blocking result; undefined when it names none. */
export function blockingRefusalMessage(result: any, blocking?: BlockingMatchUp): string | undefined {
  if (!blockingMatchUpIdOf(result)) return undefined;
  return t(messageKey(result?.error?.code), { matchUp: blocking?.label ?? t('toasts.blocking.laterMatch') });
}

type ShowRefusalOptions = {
  /** The message when the refusal names no blocking result: the caller's own wording for its refusal. */
  fallback?: string;
  /** The intent of the fallback toast. A refusal naming a blocker is a warning: the factory is right to refuse. */
  intent?: string;
  /** Runs before Show navigates: a caller with a dialog open closes it, so the highlighted matchUp is not behind it. */
  beforeShow?: () => void;
  /** Resolves the blocking matchUp; tests pass their own. */
  find?: (matchUpId: string) => any;
};

/**
 * Show a refused mutation. One that names a blocking result says which match and offers Show; any other shows the
 * caller's fallback, as it did before. Returns whether the refusal named a blocking result.
 */
export function showRefusal(result: any, options: ShowRefusalOptions = {}): boolean {
  const { fallback, intent = 'is-danger', beforeShow, find } = options;
  const blockingMatchUpId = blockingMatchUpIdOf(result);
  if (!blockingMatchUpId) {
    tmxToast({ message: fallback ?? result?.error?.message ?? t('common.error'), intent });
    return false;
  }

  const blocking = resolveBlockingMatchUp(blockingMatchUpId, find);
  const message = blockingRefusalMessage(result, blocking);
  // An action of the caller's replaces tmxToast's "Report a problem", which is right: this refusal is not a fault.
  const action = blocking && {
    text: t('toasts.blocking.show'),
    onClick: () => {
      beforeShow?.();
      showBlockingMatchUp(blocking);
    },
  };
  tmxToast({ message, intent: 'is-warning', pauseOnHover: true, duration: 8000, ...(action ? { action } : {}) });
  return true;
}

function engineMatchUp(matchUpId: string): any {
  return tournamentEngine.allTournamentMatchUps({ matchUpFilters: { matchUpIds: [matchUpId] } })?.matchUps?.[0];
}
