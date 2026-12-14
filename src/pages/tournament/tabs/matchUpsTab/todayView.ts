/** Match status segments share their classifier with the table filter. */
import { TODAY_COLORS } from 'components/tables/common/filters/statusColors';
import type { SegmentDef } from 'courthive-components';
import { t } from 'i18n';
import {
  classifyTodayBucket,
  TODAY_BUCKETS,
  type TodayBucket,
} from 'components/tables/common/filters/matchUpStatusPredicates';

type StatusCounts = Record<TodayBucket, number>;

// Segment colours reuse the ecosystem status tokens (both light/dark themed), shared with the status chips.
export function getStatusSegments(): SegmentDef[] {
  return [
    { key: 'complete', label: t('pages.matchUps.complete'), color: TODAY_COLORS.complete },
    { key: 'live', label: t('pages.matchUps.live'), color: TODAY_COLORS.live },
    { key: 'suspended', label: t('pages.matchUps.suspended'), color: TODAY_COLORS.suspended },
    { key: 'incomplete', label: t('pages.matchUps.incomplete'), color: TODAY_COLORS.incomplete },
    // Called sits between suspended and ready: already sent on court, not yet started.
    { key: 'called', label: t('pages.matchUps.called'), color: TODAY_COLORS.called },
    { key: 'readyToScore', label: t('pages.matchUps.readyToScore'), color: TODAY_COLORS.readyToScore },
    { key: 'notReady', label: t('pages.matchUps.notReady'), color: TODAY_COLORS.notReady },
  ];
}

export function countMatchUpStatuses(rows: any[]): StatusCounts {
  // from the bucket list, so a new bucket is counted without a second edit here
  const counts = Object.fromEntries(TODAY_BUCKETS.map((bucket) => [bucket, 0])) as StatusCounts;
  for (const row of rows) counts[classifyTodayBucket(row)] += 1;
  return counts;
}
