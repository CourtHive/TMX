/**
 * MatchUps tab with filtering and statistics.
 * Displays all tournament matches with search and popover-based filters for event, flight, team, status, and type.
 * Dynamically creates predictive accuracy buttons for all rating types present in tournament data.
 */
import { focusFirstFieldWhenRendered, isHotkeyEntryMode } from 'components/tables/matchUpsTable/hotkeyScoreField';
import { getMatchUpProfileFilter } from 'components/tables/common/filters/matchUpProfileFilter';
import { getMatchUpFlightFilter } from 'components/tables/common/filters/matchUpFlightFilter';
import { getMatchUpStatusFilter } from 'components/tables/common/filters/matchUpStatusFilter';
import { getMatchUpEventFilter } from 'components/tables/common/filters/matchUpEventFilter';
import { filterPopoverButton } from 'components/tables/common/filters/filterPopoverButton';
import { mountStatusQuickStrip } from 'pages/tournament/tabs/matchUpsTab/statusQuickStrip';
import { createMatchUpsTable } from 'components/tables/matchUpsTable/createMatchUpsTable';
import { getMatchUpTeamFilter } from 'components/tables/common/filters/matchUpTeamFilter';
import { getMatchUpTypeFilter } from 'components/tables/common/filters/matchUpTypeFilter';
import { getMatchUpDateFilter } from 'components/tables/common/filters/matchUpDateFilter';
import { createSearchFilter } from 'components/tables/common/filters/createSearchFilter';
import { getActionsItem } from 'pages/tournament/tabs/matchUpsTab/abandonMatchUpsAction';
import { getMoveToTodayItem } from 'pages/tournament/tabs/matchUpsTab/moveToTodayAction';
import { getBulkStatusItem } from 'pages/tournament/tabs/matchUpsTab/bulkStatusAction';
import { mountMatchUpBars } from 'pages/tournament/tabs/matchUpsTab/matchUpBars';
import { preferencesConfig } from 'config/preferencesConfig';
import { tournamentEngine } from 'services/factory/engine';
import { setActiveScale } from 'settings/setActiveScale';
import { deviceConfig } from 'config/deviceConfig';
import { controlBar } from 'courthive-components';
import { context } from 'services/context';
import { t } from 'i18n';

// constants
import {
  MATCHUPS_FILTER_BUTTON,
  LEFT,
  MATCHUPS_CONTROL,
  NONE,
  OVERLAY,
  RIGHT,
  TEAM_STATS,
} from 'constants/tmxConstants';

export function renderMatchUpTab(): void {
  // the table's footer holds the status chips (statusQuickStrip); Tabulator needs the element when it builds
  const statusFooter = document.createElement('div');
  const { data, table, presentRatings, replaceTableData } = createMatchUpsTable({ footerElement: statusFooter });
  context.refreshActiveTable = replaceTableData;
  const statsPanel = document.getElementById(TEAM_STATS)!;
  statsPanel.style.display = NONE;

  const setSearchFilter = createSearchFilter(table, { persistKey: 'search' });

  // Fetch events once and share across the event/flight/team filters
  // below. Each filter previously ran its own q.events() call, costing
  // three calls per matchUps-tab render where one suffices.
  const events = tournamentEngine.q.events() ?? [];

  const {
    eventOptions,
    eventChips,
    hasOptions: hasEventOptions,
    isFiltered: isEventFiltered,
    activeIndex: eventActiveIndex,
  } = getMatchUpEventFilter(table, events);
  const {
    flightOptions,
    flightChips,
    hasOptions: hasFlightOptions,
    isFiltered: isFlightFiltered,
    activeIndex: flightActiveIndex,
  } = getMatchUpFlightFilter(table, events);
  const {
    teamOptions,
    hasOptions: hasTeamOptions,
    isFiltered: isTeamFiltered,
    activeIndex: teamActiveIndex,
  } = getMatchUpTeamFilter(table, statsPanel, events);
  const {
    statusOptions,
    isFiltered: isStatusFiltered,
    activeIndex: statusActiveIndex,
    setStatus,
    getStatus,
    rowFilter: statusRowFilter,
    statusChips,
    bucketFilter,
    onBucketsChange,
  } = getMatchUpStatusFilter(table);
  const { chips: profileChips, isFiltered: isProfileFiltered, setProfile, getProfile } = getMatchUpProfileFilter(table);
  const {
    chips: typeChips,
    hasOptions: hasTypeOptions,
    isFiltered: isTypeFiltered,
  } = getMatchUpTypeFilter(table, data);
  const dateFilter = getMatchUpDateFilter(table);
  const { dateOptions, isFiltered: isDateFiltered, activeIndex: dateActiveIndex } = dateFilter;

  const filterSections = [
    {
      label: t('pages.matchUps.allEvents'),
      chipsLabel: t('pages.matchUps.eventLabel'),
      options: hasEventOptions ? eventOptions : [],
      chips: hasEventOptions ? eventChips : undefined,
      isFiltered: isEventFiltered,
      activeIndex: eventActiveIndex,
    },
    {
      label: t('pages.matchUps.allFlights'),
      chipsLabel: t('pages.matchUps.flightLabel'),
      options: hasFlightOptions ? flightOptions : [],
      chips: hasFlightOptions ? flightChips : undefined,
      isFiltered: isFlightFiltered,
      activeIndex: flightActiveIndex,
    },
    {
      label: t('pages.matchUps.allTeams'),
      options: hasTeamOptions ? teamOptions : [],
      isFiltered: isTeamFiltered,
      activeIndex: teamActiveIndex,
    },
    { label: t('pages.matchUps.statusLabel'), chips: statusChips, isFiltered: bucketFilter.isFiltered },
    {
      label: t('pages.matchUps.statusDetailLabel'),
      options: statusOptions,
      isFiltered: isStatusFiltered,
      activeIndex: statusActiveIndex,
    },
    { label: t('pages.matchUps.profileLabel'), chips: profileChips, isFiltered: isProfileFiltered },
    { label: t('pages.matchUps.typeLabel'), chips: hasTypeOptions ? typeChips : undefined, isFiltered: isTypeFiltered },
    {
      label: t('pages.matchUps.allDates'),
      options: dateOptions,
      isFiltered: isDateFiltered,
      activeIndex: dateActiveIndex,
    },
  ];
  let refreshBars: () => void = () => {};
  const { item: filterButton, updateBadge } = filterPopoverButton(
    MATCHUPS_FILTER_BUTTON,
    filterSections,
    undefined,
    () => {
      strip.refresh();
      refreshBars();
    },
  );

  const items = [
    {
      onClick: () => table?.deselectRow(),
      label: t('pages.matchUps.schedule'),
      stateChange: true,
      location: OVERLAY,
    },
    // Weather day: one no-score status on every selected matchUp, refused whole if any row would be refused
    getBulkStatusItem(table, replaceTableData),
    // Matches left on an earlier day without a result (an INCOMPLETE evening): date them today, off court, score kept
    getMoveToTodayItem(table, replaceTableData),
    {
      onKeyDown: (e: any) => e.keyCode === 8 && e.target.value.length === 1 && setSearchFilter(''),
      onChange: (e: any) => setSearchFilter(e.target.value),
      onKeyUp: (e: any) => setSearchFilter(e.target.value),
      clearSearch: () => setSearchFilter(''),
      clearSearchLabel: t('common.clearSearch'),
      placeholder: t('pages.matchUps.searchMatches'),
      value: context.matchUpFilters.search || '',
      location: LEFT,
      search: true,
    },
    filterButton,
    // Dynamically create predictive accuracy buttons for all rating types present in tournament
    ...getPredictiveAccuracyItems(presentRatings, replaceTableData),
    // Hotkey score entry: just left of [Actions]
    getHotkeyEntryToggle(replaceTableData),
    // End-of-tournament actions menu (only present on/past the last date)
    getActionsItem(replaceTableData),
  ].filter(Boolean);

  const target = document.getElementById(MATCHUPS_CONTROL)!;
  controlBar({ table, target, items });

  // Re-apply the filter-active class once the freshly-mounted button is in
  // the DOM. Without this, returning to the tab with persisted filters loses
  // the orange pulse (the inline label HTML doesn't carry the class).
  // See renderIndividuals for the participants-tab equivalent.
  updateBadge();

  const strip = mountStatusQuickStrip({
    table,
    element: statusFooter,
    chips: statusChips,
    bucketFilter,
    dateFilter,
    onToggle: () => {
      updateBadge();
      refreshBars();
    },
  });
  onBucketsChange(strip.refresh);

  const optionsCenter = target.getElementsByClassName('options_center')[0] as HTMLElement | undefined;
  const optionsLeft = target.getElementsByClassName('options_left')[0] as HTMLElement | undefined;
  if (optionsCenter && optionsLeft) {
    refreshBars = mountMatchUpBars({
      table,
      optionsCenter,
      optionsLeft,
      // a bar segment changes a filter: the badge, and the strip's counts
      updateBadge: () => {
        updateBadge();
        strip.refresh();
      },
      data,
      filters: { setStatus, getStatus, setProfile, getProfile, statusRowFilter },
    });
  }
}

const HOTKEY_TOGGLE = 'hotkeyScoringToggle';
const hotkeyIcon = (on: boolean) =>
  on
    ? '<i class="fa-solid fa-table-tennis-paddle-ball" style="color: var(--tmx-accent-blue)"></i>'
    : '<i class="fa-solid fa-table-tennis-paddle-ball"></i>';

/**
 * Hotkey score entry (CA, 2026-10-12): the inline-scoring icon, just left of [Actions]. On, every matchUp ready to
 * score is an entry field; Tab moves between them and Enter saves and moves to the next. Not offered on mobile,
 * where the keypad is never used.
 */
function getHotkeyEntryToggle(replaceTableData: () => void): any | null {
  if (deviceConfig.get().isMobile) return null;
  return {
    id: HOTKEY_TOGGLE,
    label: hotkeyIcon(isHotkeyEntryMode()),
    toolTip: { content: t('pages.matchUps.hotkeyScoring'), placement: 'bottom' },
    location: RIGHT,
    onClick: () => {
      const on = !isHotkeyEntryMode();
      preferencesConfig.set({ hotkeys: on });
      const toggle = document.getElementById(HOTKEY_TOGGLE);
      if (toggle) toggle.innerHTML = hotkeyIcon(on);
      replaceTableData();
      // The fields exist only once the table has redrawn
      if (on) focusFirstFieldWhenRendered();
    },
  };
}

const intentColors = ['is-danger', 'is-info', 'is-success', 'is-warning', 'is-link', 'is-primary'];

function getPredictiveAccuracyItems(presentRatings: Set<string>, replaceTableData: () => void): any[] {
  let colorIndex = 0;
  return Array.from(presentRatings).map((scaleName) => ({
    onClick: () => {
      setActiveScale(scaleName.toLowerCase());
      replaceTableData();
    },
    id: `${scaleName.toLowerCase()}PredictiveAccuracy`,
    intent: intentColors[colorIndex++ % intentColors.length],
    location: RIGHT,
    text: `${scaleName} %`,
    hide: true,
  }));
}
