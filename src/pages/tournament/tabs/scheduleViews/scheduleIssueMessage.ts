import { CONFLICT_COURT_IN_PLAY } from 'constants/tmxConstants';
import { t } from 'i18n';

/**
 * How a proConflicts issue reads, in the Issues popover (`gridActionBar`) and in its plain message. Most read as the
 * factory's issue type, then the matchUp, "conflicts with", and the matchUps it clashes with. Two matchUps live on one
 * court (competition-factory `courtInPlayConflict`) says what is wrong instead, and lists the matchUps together: a
 * court plays one matchUp at a time, so an earlier one was left unfinished or one is on the wrong court.
 */

/** The lead before the matchUps: the issue in words where it has them, else its type. */
export function scheduleIssueLabel(issueType?: string): string {
  return issueType === CONFLICT_COURT_IN_PLAY ? t('gridView.courtInPlay') : issueType || '';
}

/** Between the matchUp and the matchUps it is with. */
export function scheduleIssueSeparator(issueType?: string): string {
  return issueType === CONFLICT_COURT_IN_PLAY ? ', ' : t('gridActions.conflictsWith');
}

export function scheduleIssueMessage({
  conflictLabels,
  participants,
  issueType,
  prefix = '',
}: {
  conflictLabels: string[];
  participants: string;
  issueType?: string;
  prefix?: string;
}): string {
  const others = conflictLabels.length ? scheduleIssueSeparator(issueType) + conflictLabels.join(', ') : '';
  return `${prefix}${scheduleIssueLabel(issueType)}: ${participants}${others}`;
}
