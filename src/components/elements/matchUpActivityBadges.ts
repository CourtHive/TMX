/**
 * The two "something is happening on this match" signals, built once and used by
 * both the matchUps table's score cell and the bracket:
 *
 * - LIVE — a tracker (epixodic, IONSport) is streaming this match's score over the
 *   relay. Unofficial: the score shown beside it is what the tracker reported.
 * - Crowd (👥 N) — N active crowd-scoring sessions on this match. Clicking opens
 *   the crowd trackers dialog, where the TD promotes or accepts one. Once one is
 *   promoted the badge turns green with a ✓ and its score is shown as LIVE.
 */
import { openCrowdTrackersModal } from 'components/modals/crowdTrackersModal';
import { venueLocaleString } from 'functions/venueTimeFrame';
import { t } from 'i18n';

const ARIA_LABEL = 'aria-label';

function reportedLabel(receivedAt: string): string {
  const time = venueLocaleString(receivedAt, { dateStyle: 'short', timeStyle: 'short' });
  return time ? t('crowd.tooltip.lastReported', { time }) : t('crowd.lastReported');
}

/** Reuse the renderer's status slot so a quiet feed never shows two conflicting labels. */
export function markLastReported(tag: HTMLElement, receivedAt: string, compact = true): void {
  tag.classList.add('tmx-last-reported');
  tag.title = reportedLabel(receivedAt);
  tag.setAttribute(ARIA_LABEL, tag.title);
  tag.textContent = compact ? t('crowd.earlier') : t('crowd.lastReported');
}

/** LIVE ahead of a live score — in a table's score cell and on a schedule grid cell's score line. */
export function createLiveTag(lastReportedAt?: string): HTMLSpanElement {
  const tag = document.createElement('span');
  tag.className = 'tmx-live-tag';
  if (lastReportedAt) {
    markLastReported(tag, lastReportedAt, false);
    return tag;
  }
  tag.textContent = t('crowd.live');
  const tooltip = t('crowd.tooltip.liveScore');
  tag.title = tooltip;
  tag.setAttribute(ARIA_LABEL, tooltip);
  return tag;
}

export function createCrowdBadge({
  matchUpId,
  count,
  trusted,
  lastReportedAt,
  matchUpLabel,
}: {
  matchUpId: string;
  count: number;
  trusted?: boolean;
  lastReportedAt?: string;
  matchUpLabel?: string;
}): HTMLSpanElement {
  const badge = document.createElement('span');
  badge.className = trusted ? 'tmx-crowd-badge tmx-crowd-badge--trusted' : 'tmx-crowd-badge';
  const key = trusted && !lastReportedAt ? 'crowd.tooltip.crowdTrusted' : 'crowd.tooltip.crowdSessions';
  const label = [lastReportedAt && reportedLabel(lastReportedAt), t(key, { count })].filter(Boolean).join(' · ');
  if (lastReportedAt) badge.classList.add('tmx-last-reported');
  badge.title = label;
  badge.setAttribute(ARIA_LABEL, label);
  badge.setAttribute('role', 'button');
  badge.tabIndex = 0;

  const icon = document.createElement('i');
  icon.className = 'fa-solid fa-users';
  badge.appendChild(icon);
  badge.appendChild(document.createTextNode(trusted ? `${count} ✓` : String(count)));

  const open = (event: Event) => {
    // The cell under the badge has its own click (scoring / matchUp actions).
    event.stopPropagation();
    event.preventDefault();
    openCrowdTrackersModal({ matchUpId, matchUpLabel });
  };
  badge.addEventListener('click', open);
  badge.addEventListener('keydown', (event: KeyboardEvent) => {
    if (event.key === 'Enter' || event.key === ' ') open(event);
  });
  return badge;
}
