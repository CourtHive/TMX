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
/**
 * The count's ink on a status fill. The `--chc-status-*` and muted fills lighten in the dark palettes, where white
 * falls to 1.65-2.77:1; the page ground is the opposite of the fill in every palette (5.41:1 or more in all five).
 * Called and ready-to-score are fixed dark fills (`--tmx-fill-violet`, `--tmx-fill-teal`) and keep the white default.
 */
const ON_STATUS_FILL = 'var(--chc-bg-primary)';

export function getStatusSegments(): SegmentDef[] {
  return [
    { key: 'complete', label: t('pages.matchUps.complete'), color: TODAY_COLORS.complete, ink: ON_STATUS_FILL },
    { key: 'live', label: t('pages.matchUps.live'), color: TODAY_COLORS.live, ink: ON_STATUS_FILL },
    { key: 'suspended', label: t('pages.matchUps.suspended'), color: TODAY_COLORS.suspended, ink: ON_STATUS_FILL },
    { key: 'incomplete', label: t('pages.matchUps.incomplete'), color: TODAY_COLORS.incomplete, ink: ON_STATUS_FILL },
    // Called sits between suspended and ready: already sent on court, not yet started.
    { key: 'called', label: t('pages.matchUps.called'), color: TODAY_COLORS.called },
    { key: 'readyToScore', label: t('pages.matchUps.readyToScore'), color: TODAY_COLORS.readyToScore },
    { key: 'notReady', label: t('pages.matchUps.notReady'), color: TODAY_COLORS.notReady, ink: ON_STATUS_FILL },
  ];
}

export function countMatchUpStatuses(rows: any[]): StatusCounts {
  // from the bucket list, so a new bucket is counted without a second edit here
  const counts = Object.fromEntries(TODAY_BUCKETS.map((bucket) => [bucket, 0])) as StatusCounts;
  for (const row of rows) counts[classifyTodayBucket(row)] += 1;
  return counts;
}
