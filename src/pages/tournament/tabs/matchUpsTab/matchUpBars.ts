/** The display toggle selects a summary bar. Only its segments change table filters. */
import { aggregateCompetitiveness, buildCompetitivenessBar, buildSegmentedBar } from 'courthive-components';
import { TODAY_STATUS_PREFIX } from 'components/tables/common/filters/matchUpStatusPredicates';
import { rowsPassingOthers } from 'components/tables/common/filters/rowsPassingOthers';
import { countMatchUpStatuses, getStatusSegments } from './todayView';
import { t } from 'i18n';

// types
import type {
  BuildCompetitivenessBarResult,
  BuildSegmentedBarResult,
  CompetitivenessBucket,
} from 'courthive-components';

type FilterBridge = {
  setStatus: (status?: string) => void;
  getStatus: () => string | undefined;
  setProfile: (profile?: string) => void;
  getProfile: () => string | undefined;
  statusRowFilter: (rowData: any) => boolean;
};

type MountArgs = {
  table: any;
  optionsCenter: HTMLElement;
  optionsLeft: HTMLElement;
  filters: FilterBridge;
  updateBadge: () => void;
  data: any[];
};

const BAR_FLEX = ';flex:1 1 auto;max-width:600px;';

export function mountMatchUpBars({
  table,
  optionsCenter,
  optionsLeft,
  filters,
  updateBadge,
  data,
}: MountArgs): () => void {
  let mode: 'competitiveness' | 'status' = 'competitiveness';

  let comp: BuildCompetitivenessBarResult;
  let statusBar: BuildSegmentedBarResult;

  const currentStatusKey = (): string | null => {
    const status = filters.getStatus();
    return status?.startsWith(TODAY_STATUS_PREFIX) ? status.slice(TODAY_STATUS_PREFIX.length) : null;
  };

  const paintCompetitiveness = (rows: any[]): void => {
    statusBar.element.style.display = 'none';
    comp.update(aggregateCompetitiveness(rows));
    comp.setActive((filters.getProfile() as CompetitivenessBucket) ?? null);
  };

  // A segment replaces the status detail filter. Count the rows each choice would show.
  const paintStatus = (): void => {
    comp.element.style.display = 'none';
    statusBar.update(countMatchUpStatuses(rowsPassingOthers(table, filters.statusRowFilter)));
    statusBar.setActive(currentStatusKey());
  };

  // Competitiveness reflects the filtered rows. Prefer the row set Tabulator
  // hands to `dataFiltered`; otherwise read getData('active') — reliable once
  // the table is built (toggle/click time). The initial seed paints directly
  // from `data` because getData('active') is empty mid-build (would flash off).
  const refresh = (filteredRows?: any[]): void => {
    if (mode === 'competitiveness') paintCompetitiveness(filteredRows ?? table.getData('active'));
    else paintStatus();
  };

  // Repaint explicitly after each click. Tabulator fires `dataFiltered` when a
  // filter is ADDED but not reliably when the last-changed filter is REMOVED, so
  // relying on the event alone leaves the active-segment dimming stuck on the
  // deselect (second) click. refresh() reads getData('active'), which respects
  // the current filters at click time, so this is correct — not a full-data paint.
  const onCompetitivenessClick = (bucket: CompetitivenessBucket): void => {
    filters.setProfile(filters.getProfile() === bucket ? undefined : bucket);
    updateBadge();
    refresh();
  };

  const onStatusClick = (key: string): void => {
    const token = `${TODAY_STATUS_PREFIX}${key}`;
    filters.setStatus(filters.getStatus() === token ? undefined : token);
    updateBadge();
    refresh();
  };

  comp = buildCompetitivenessBar({ onSegmentClick: onCompetitivenessClick });
  statusBar = buildSegmentedBar({ segments: getStatusSegments(), onSegmentClick: onStatusClick });
  comp.element.style.cssText += BAR_FLEX;
  statusBar.element.style.cssText += BAR_FLEX;
  statusBar.element.style.display = 'none';
  optionsCenter.append(comp.element, statusBar.element);

  const toggle = document.createElement('button');
  toggle.type = 'button';
  toggle.className = 'button font-medium is-light';
  toggle.innerHTML = '<i class="fa-solid fa-arrow-right-arrow-left" aria-hidden="true"></i>';

  const syncToggleTitle = (): void => {
    toggle.title = mode === 'status' ? t('pages.matchUps.showCompetitivenessView') : t('pages.matchUps.showStatusBar');
    toggle.setAttribute('aria-label', toggle.title);
  };

  toggle.onclick = () => {
    mode = mode === 'competitiveness' ? 'status' : 'competitiveness';
    syncToggleTitle();
    refresh();
  };

  syncToggleTitle();
  optionsLeft.appendChild(toggle);

  // Keep the bar (and its active-segment highlight) synced with any filter
  // change, including popover-driven ones. `dataFiltered` hands us the filtered
  // rows directly, which is reliable even mid-build.
  table.on('dataFiltered', (_filters: any, rows: any[]) => refresh(rows));

  // Seed the first paint from the source array — the table has not built its
  // rows yet, so getData('active') would return [] and hide the bar.
  paintCompetitiveness(data);

  return refresh;
}
