/**
 * Edit matchUp format for a draw structure.
 * Prompts for format selection and updates via mutation if changed.
 */
import { getMatchFormatLabels } from 'components/modals/matchFormatLabels';
import { mutationRequest } from 'services/mutation/mutationRequest';
import { getMatchUpFormatModal } from 'courthive-components';
import { tournamentEngine } from 'services/factory/engine';
import { tmxToast } from 'services/notifications/tmxToast';
import { t } from 'i18n';

import { SET_MATCHUP_FORMAT } from 'constants/mutationConstants';

export function editMatchUpFormat({ structureId, drawId }: { structureId: string; drawId: string }): void {
  const existingMatchUpFormat = tournamentEngine.getMatchUpFormat({ drawId, structureId }).matchUpFormat;
  const callback = (matchUpFormat: any) => {
    if (matchUpFormat) {
      if (matchUpFormat === existingMatchUpFormat) {
        tmxToast({ message: t('pages.events.editFormat.noChanges'), intent: 'is-warning' });
      } else {
        const methods = [
          {
            params: { matchUpFormat, structureId, drawId },
            method: SET_MATCHUP_FORMAT,
          },
        ];
        const postMutation = (result: any) =>
          result.success && tmxToast({ message: t('pages.events.editFormat.scoringChanged') });
        mutationRequest({ methods, callback: postMutation });
      }
    }
  };
  getMatchUpFormatModal({
    callback,
    existingMatchUpFormat,
    config: { labels: getMatchFormatLabels() },
    modalConfig: {
      style: {
        fontSize: '0.75rem',
        border: '3px solid var(--tmx-border-focus)',
      },
    },
  } as any);
}
