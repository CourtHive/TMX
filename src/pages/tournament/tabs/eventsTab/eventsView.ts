/**
 * Events view with cards (default) or table. Orchestrator owns the
 * banner-style tab header so the title + Cards/Table icon toggle render on
 * the same line. View mode persists in `localStorage.tmx_events_view_mode`.
 */

import { openEventDatesOutsideTournamentModal } from 'components/modals/eventDatesOutsideTournament';
import { createSearchFilter } from 'components/tables/common/filters/createSearchFilter';
import { getEventsWithDatesOutsideTournament } from './eventDatesOutsideTournament';
import { createEventsTable } from 'components/tables/eventsTable/createEventsTable';
import { buildViewToggleElement } from 'components/tables/common/viewToggle';
import { readEventsViewMode, writeEventsViewMode } from './eventsViewMode';
import { setTabHeader } from 'components/tables/common/setTabHeader';
import { mapEvent } from 'pages/tournament/tabs/eventsTab/mapEvent';
import { deleteEvents } from 'components/modals/deleteEvents';
import { destroyTable } from 'pages/tournament/destroyTable';
import { tournamentEngine } from 'services/factory/engine';
import { providerConfig } from 'config/providerConfig';
import { renderEventsGrid } from './createEventsGrid';
import { controlBar } from 'courthive-components';
import { editEvent } from './editEvent';
import { t } from 'i18n';

// constants
import { EVENTS_CONTROL, LEFT, OVERLAY, RIGHT, TOURNAMENT_EVENTS } from 'constants/tmxConstants';

export function eventsView(): void {
  let mode = readEventsViewMode();
  let table: any;
  let setSearchFilter: (q: string) => void = () => {};
  let currentQuery = '';
  let shownCount = 0;
  let selectedCount: number | undefined;

  const anchor = document.getElementById(TOURNAMENT_EVENTS);

  function buildToggle(): HTMLElement {
    return buildViewToggleElement({
      mode,
      onChange: (m) => {
        if (m === mode) return;
        mode = m;
        writeEventsViewMode(m);
        renderForMode();
      },
    });
  }

  function refreshHeader(count: number): void {
    if (!anchor) return;
    shownCount = count;
    setTabHeader({
      anchor,
      label: t('pages.events.title'),
      count,
      selected: selectedCount,
      trailing: buildToggle(),
    });
  }

  function renderGrid(): void {
    if (!anchor) return;
    destroyTable({ anchorId: TOURNAMENT_EVENTS });
    table = undefined;
    selectedCount = undefined;
    const count = renderEventsGrid(anchor, currentQuery.toLowerCase());
    refreshHeader(count);
    setSearchFilter = (q: string) => {
      currentQuery = q;
      if (!anchor) return;
      const filteredCount = renderEventsGrid(anchor, q.toLowerCase());
      refreshHeader(filteredCount);
    };
  }

  function renderTable(): void {
    const result = createEventsTable();
    table = result.table;
    selectedCount = 0;
    const initialCount = table?.getDataCount?.() ?? table?.getData?.().length ?? 0;
    refreshHeader(initialCount);
    table?.on?.('dataChanged', (rows: any[]) => refreshHeader(rows.length));
    table?.on?.('dataFiltered', (_filters: any, rows: any[]) => refreshHeader(rows.length));
    table?.on?.('rowSelectionChanged', (data: any[]) => {
      selectedCount = data?.length ?? 0;
      refreshHeader(shownCount);
    });
    setSearchFilter = createSearchFilter(table);
    if (currentQuery) setSearchFilter(currentQuery);
  }

  function renderForMode(): void {
    if (mode === 'grid') renderGrid();
    else renderTable();
    renderControls();
  }

  const eventAdded = (result: any) => {
    if (mode === 'grid') {
      if (anchor) {
        const count = renderEventsGrid(anchor, currentQuery.toLowerCase());
        refreshHeader(count);
      }
    } else if (result?.event && table) {
      const tableRow = mapEvent({ event: result.event });
      table.updateOrAddData([tableRow]);
    }
  };

  const deleteAction = () => {
    const eventIds = table?.getSelectedData?.().map(({ eventId }: any) => eventId) ?? [];
    const callback = (r: any) => {
      if (!r.success) return;
      if (mode === 'grid') renderGrid();
      else table?.deleteRow(eventIds);
    };
    return deleteEvents({ eventIds, callback });
  };

  function buildItems(): any[] {
    const datesOutsideTournament = getEventsWithDatesOutsideTournament();
    return [
      {
        onClick: () => openEventDatesOutsideTournamentModal({ issues: datesOutsideTournament, onFixed: renderForMode }),
        label: t('eventDates.outsideTournament.button', { count: datesOutsideTournament.length }),
        hide: !datesOutsideTournament.length,
        intent: 'is-warning',
        location: RIGHT,
      },
      {
        onClick: deleteAction,
        label: t('pages.events.deleteSelected'),
        intent: 'is-danger',
        stateChange: true,
        hide: !providerConfig.isAllowed('canDeleteEvents') || mode === 'grid',
        location: OVERLAY,
      },
      {
        onKeyDown: (e: KeyboardEvent) =>
          e.key === 'Backspace' && (e.target as HTMLInputElement).value.length === 1 && setSearchFilter(''),
        onChange: (e: Event) => setSearchFilter((e.target as HTMLInputElement).value),
        onKeyUp: (e: Event) => setSearchFilter((e.target as HTMLInputElement).value),
        clearSearch: () => setSearchFilter(''),
        clearSearchLabel: t('common.clearSearch'),
        placeholder: t('pages.events.searchEvents'),
        location: LEFT,
        search: true,
        value: currentQuery || undefined,
      },
      {
        onClick: () => (editEvent as any)({ callback: eventAdded }),
        label: t('pages.events.addEvent'),
        intent: 'is-info',
        hide: !providerConfig.isAllowed('canCreateEvents'),
        location: RIGHT,
      },
    ];
  }

  function renderControls(): void {
    const target = document.getElementById(EVENTS_CONTROL) || undefined;
    controlBar({ table, target, items: buildItems() });
  }

  // Prime the header before async work so the title is always visible.
  // Read events.length directly — readEventCardData() also returned this
  // count but it ran the full event→card mapping (incl. allEventMatchUps
  // per event) just to take `.length`. The cards render path below recomputes
  // the same count anyway, so this prime call only needs a cheap event count.
  if (!anchor) return;
  refreshHeader(tournamentEngine.q.tournament()?.events?.length ?? 0);
  renderForMode();
}
