import { refreshTournamentCrowdActivity } from 'services/crowd/tournamentCrowdPoller';
import { providerFeedPolicy } from 'services/crowd/scoreRelayClient';
import { isCrowdScoringEnabled } from 'services/apis/scoreRelayApi';
import { isTimeWarpActive } from 'services/timeWarp/warpState';
import { PROVIDER_ADMIN, SUPER_ADMIN } from 'constants/tmxConstants';
import { settingsCheckbox } from './settingsCheckbox';
import type { LoginState } from 'types/tmx';
import { t } from 'i18n';

export function appendProviderFeedSetting(
  panel: HTMLElement,
  tournamentId: string | undefined,
  providerId: string | undefined,
  state: LoginState | undefined,
): void {
  if (
    !tournamentId ||
    !providerId ||
    !state ||
    state.providerSelectionRequired ||
    isTimeWarpActive() ||
    !isCrowdScoringEnabled()
  )
    return;
  const managesProvider =
    state.providerId === providerId &&
    state.providerAssociations?.some((a) => a.providerId === providerId && a.providerRole === PROVIDER_ADMIN);
  if (!state.roles?.includes(SUPER_ADMIN) && !managesProvider) return;

  const key = { tournamentId, providerId };
  const group = document.createElement('div');
  group.className = 'provider-feed-setting';
  // The shared form checkbox, as every other checkbox in Settings: the input, then the label that draws its box.
  const field = settingsCheckbox('autoPromoteProviderFeeds', t('crowd.autoPromote'));
  const toggle = field.input;
  toggle.setAttribute('aria-describedby', 'providerFeedHint');
  const hint = document.createElement('p');
  hint.id = 'providerFeedHint';
  hint.textContent = t('crowd.autoPromoteHint');
  const status = document.createElement('span');
  status.setAttribute('role', 'status');
  const retry = document.createElement('button');
  retry.type = 'button';
  retry.className = 'button is-small';
  retry.textContent = t('crowd.retryPolicy');
  group.append(field.row, hint, status, retry);
  panel.append(group);

  let confirmed: boolean | undefined;
  async function sync(enabled?: boolean): Promise<void> {
    toggle.disabled = true;
    toggle.indeterminate = confirmed === undefined;
    retry.hidden = true;
    status.textContent = t(enabled === undefined ? 'crowd.loading' : 'crowd.savingPolicy');
    try {
      confirmed = await providerFeedPolicy(key, enabled);
      toggle.checked = confirmed;
      toggle.indeterminate = false;
      toggle.disabled = false;
      status.textContent = enabled === undefined ? '' : t('crowd.policySaved');
      if (group.isConnected && enabled !== undefined) void refreshTournamentCrowdActivity();
    } catch {
      toggle.checked = confirmed ?? false;
      toggle.indeterminate = true;
      status.textContent = t('crowd.policyUnavailable');
      retry.hidden = false;
    }
  }
  retry.addEventListener('click', () => void sync());
  toggle.addEventListener('change', () => void sync(toggle.checked));
  void sync();
}
