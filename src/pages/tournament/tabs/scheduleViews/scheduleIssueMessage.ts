import { CONFLICT_COURT_IN_PLAY } from 'constants/tmxConstants';
import { t } from 'i18n';

/**
 * The issues panel's line for one proConflicts issue. Most read as the factory's issue type and the matchUps it
 * clashes with. Two matchUps live on one court (competition-factory `courtInPlayConflict`) says what is wrong
 * instead: a court plays one matchUp at a time, so an earlier one was left unfinished or one is on the wrong court.
 */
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
  if (issueType === CONFLICT_COURT_IN_PLAY) {
    return `${prefix}${t('gridView.courtInPlay', { matchUps: [participants, ...conflictLabels].join(', ') })}`;
  }
  const clashes = conflictLabels.length ? ' conflicts with ' + conflictLabels.join(', ') : '';
  return `${prefix}${issueType}: ${participants}${clashes}`;
}
