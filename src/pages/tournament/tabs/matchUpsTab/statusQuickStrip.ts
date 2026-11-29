/** Footer shortcuts share the popover filters. Each count applies every filter except the one its chip replaces. */
import { type getMatchUpDateFilter, isoToday, TODAY_TOKEN } from 'components/tables/common/filters/matchUpDateFilter';
import { STATUS_BUCKETS, statusBucketOf } from 'components/tables/common/filters/matchUpStatusPredicates';
import { isNarrowing, paintChipColor, paintChipState } from 'components/tables/common/filters/chipFilter';
import type { ChipFilter, ChipOption, ChipSection } from 'components/tables/common/filters/chipFilter';
import { rowsPassingOthers } from 'components/tables/common/filters/rowsPassingOthers';
import { t } from 'i18n';

type StripArgs = {
  table: any;
  element: HTMLElement;
  chips: ChipSection;
  bucketFilter: ChipFilter;
  dateFilter: Pick<ReturnType<typeof getMatchUpDateFilter>, 'setDate' | 'getDate' | 'rowFilter'>;
  /** after a chip here changes the filter: the popover's badge */
  onToggle: () => void;
};

export { rowsPassingOthers };

export function bucketCounts(rows: any[]): Record<string, number> {
  const counts: Record<string, number> = Object.fromEntries(STATUS_BUCKETS.map((bucket) => [bucket, 0]));
  for (const rowData of rows) counts[statusBucketOf(rowData)] += 1;
  return counts;
}

export function mountStatusQuickStrip({ table, element, chips, bucketFilter, dateFilter, onToggle }: StripArgs): {
  refresh: () => void;
} {
  element.classList.add('tmx-status-strip');
  element.setAttribute('role', 'group');
  element.setAttribute('aria-label', t('pages.matchUps.statusStripLabel'));

  const makeChip = ({ value, label, color, ink }: ChipOption, toggle: () => void) => {
    const chip = document.createElement('button');
    chip.type = 'button';
    chip.className = 'filter-popover-chip tmx-status-strip-chip font-medium';
    chip.dataset.value = value;
    paintChipColor(chip, { color, ink });
    const name = document.createElement('span');
    name.textContent = label;
    const count = document.createElement('span');
    count.className = 'tmx-status-strip-count';
    chip.append(name, count);
    chip.addEventListener('click', () => {
      toggle();
      refresh();
      onToggle();
    });
    return chip;
  };
  const buttons = chips.options.map((option) => makeChip(option, () => chips.toggle(option.value)));
  const todayChip = makeChip({ value: TODAY_TOKEN, label: t('pages.matchUps.today') }, () => {
    dateFilter.setDate(dateFilter.getDate() === TODAY_TOKEN ? undefined : TODAY_TOKEN);
  });
  element.replaceChildren(todayChip, ...buttons);

  let frame = 0;
  const paint = () => {
    frame = 0;
    // Tabulator warns when getFilters runs before the table is built (journey 115); `tableBuilt` repaints
    if (table.initialized === false) return;
    const today = isoToday();
    const todayCount = rowsPassingOthers(table, dateFilter.rowFilter).filter(
      (row) => row.scheduledDate === today,
    ).length;
    paintChipState(todayChip, dateFilter.getDate() === TODAY_TOKEN);
    (todayChip.lastElementChild as HTMLElement).textContent = String(todayCount);
    const counts = bucketCounts(rowsPassingOthers(table, bucketFilter.rowFilter));
    for (const chip of buttons) {
      const value = chip.dataset.value as string;
      paintChipState(chip, isNarrowing(bucketFilter, value));
      (chip.lastElementChild as HTMLElement).textContent = String(counts[value] ?? 0);
    }
  };
  // one paint per frame however many filters change together
  const refresh = () => {
    if (!frame) frame = requestAnimationFrame(paint);
  };

  table.on?.('dataFiltered', refresh);
  table.on?.('tableBuilt', refresh);
  table.on?.('dataProcessed', refresh);
  refresh();
  return { refresh };
}
