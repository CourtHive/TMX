/** Match status segments share their classifier with the table filter. */
import { classifyTodayBucket, type TodayBucket } from 'components/tables/common/filters/matchUpStatusPredicates';
import { TODAY_COLORS } from 'components/tables/common/filters/statusColors';
import type { SegmentDef } from 'courthive-components';
import { t } from 'i18n';

type StatusCounts = Record<TodayBucket, number>;

// Segment colours reuse the ecosystem status tokens (both light/dark themed), shared with the status chips.
export function getStatusSegments(): SegmentDef[] {
  return [
    { key: 'complete', label: t('pages.matchUps.complete'), color: TODAY_COLORS.complete },
    { key: 'live', label: t('pages.matchUps.live'), color: TODAY_COLORS.live },
    { key: 'suspended', label: t('pages.matchUps.suspended'), color: TODAY_COLORS.suspended },
    // Called sits between suspended and ready: already sent on court, not yet started.
    { key: 'called', label: t('pages.matchUps.called'), color: TODAY_COLORS.called },
    { key: 'readyToScore', label: t('pages.matchUps.readyToScore'), color: TODAY_COLORS.readyToScore },
    { key: 'notReady', label: t('pages.matchUps.notReady'), color: TODAY_COLORS.notReady },
  ];
}

export function countMatchUpStatuses(rows: any[]): StatusCounts {
  const counts: StatusCounts = { complete: 0, live: 0, suspended: 0, called: 0, readyToScore: 0, notReady: 0 };
  for (const row of rows) counts[classifyTodayBucket(row)] += 1;
  return counts;
}
