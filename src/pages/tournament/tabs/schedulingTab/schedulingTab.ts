/**
 * Scheduling workspace — Option C unified surface.
 *
 * Replaces the two previously-separate tabs (`/schedule2` and
 * `/venues/availability`) with a single workspace that switches between
 * five modes (Plan is feature-gated).
 *
 * Profile and Grid modes reuse the exact same view-rendering machinery as
 * `/schedule2` (renderGridView, renderProfileView, buildGridHeaderActions,
 * openClearScheduleMenu). Availability mounts its painter; Plan edits a scenario
 * independently of the official schedule.
 *
 * Routes:
 *   /tournament/:id/scheduling                                    → default mode for today's date
 *   /tournament/:id/scheduling/:date                              → grid mode (default)
 *   /tournament/:id/scheduling/:date/availability
 *   /tournament/:id/scheduling/:date/profile
 *   /tournament/:id/scheduling/:date/check-in                     → live match check-in desk
 *   /tournament/:id/scheduling/:date/grid
 *   /tournament/:id/scheduling/:date/queue                         → the venue's today only; any other date opens Grid
 *   /tournament/:id/scheduling/:date/plan                         → only while featureFlags.schedulePlan is on
 */

import { loadReservedCells, reloadReservedCells, clearReservedCells } from 'services/facilitySchedule/reservedCells';
import { primaryVenueIds, facilityEventTouchesVenues } from 'services/facilitySchedule/facilityScheduleHelpers';
import { renderAvailabilityGrid, type AvailabilityGridInstance } from '../venuesTab/renderAvailabilityGrid';
import { mountTournamentClock, unmountTournamentClock } from 'components/tournamentClock/tournamentClock';
import { registerDraftGuard, registerRecoverySurface } from 'services/staleness/authoritativeRecovery';
import { onFacilityScheduleChanged, onSocketReconnect } from 'services/messaging/socketIo';
import { renderProfileView, destroyProfileView } from '../scheduleViews/profileView';
import { invalidateAllScheduleCaches } from '../scheduleViews/schedule2DataCache';
import { renderQueueView, type QueueView } from '../scheduleViews/queue/queueView';
import { openClearScheduleMenu } from '../scheduleViews/clearScheduleActions';
import { buildSchedulingHeader, SchedulingHeader } from './schedulingHeader';
import { peerLinkedTournamentIds } from 'functions/peerLinkedTournamentIds';
import { buildGridHeaderActions } from '../scheduleViews/gridHeaderActions';
import { createDemoClockSlot } from 'components/demoClock/demoClockDock';
import { queueAvailable } from '../scheduleViews/queue/queueAvailability';
import { confirmModal } from 'components/modals/baseModal/baseModal';
import { recoverIfSafe } from 'services/messaging/remoteMutations';
import { renderCheckInView } from '../scheduleViews/checkInView';
import { readTournamentInfo } from 'services/factory/passReads';
import { tournamentEngine } from 'services/factory/engine';
import { renderPlanMode } from '../scheduleViews/planView';
import { resolveScheduleDate } from '../scheduleUtils';
import { venueToday } from 'functions/venueTimeFrame';
import { featureFlags } from 'config/featureFlags';
import { context } from 'services/context';
import { t } from 'i18n';
import {
  renderGridView,
  destroyGridView,
  hasUnsavedGridChanges,
  discardPendingGridChanges,
  setGridBulkMode,
  getGridBulkMode,
  getUnsavedGridChangeCount,
  searchGridCells,
  buildScheduleDates,
  refreshGridView,
  setGridActiveStripVisible,
  setGridSidebarVisible,
  shiftCourtsDown,
  resolveColumnConflicts,
  DEFAULT_MIN_COURT_GRID_ROWS,
} from '../scheduleViews/gridView';
import {
  subscribeQueue,
  hasUnsavedChanges,
  getPendingCount,
  savePending,
  discardPending,
  executeMethods,
  setAvailabilityDirty,
  isAvailabilityDirty,
} from 'services/schedulingWorkspace/queueService';
import {
  readScheduleDisplayConfig,
  writeScheduleDisplayConfig,
} from 'services/schedulePreferences/scheduleDisplayExtension';

import { SCHEDULING_CONTAINER, SCHEDULING_CONTROL, SCHEDULING_TAB, TOURNAMENT } from 'constants/tmxConstants';

export type SchedulingMode = 'availability' | 'profile' | 'check-in' | 'grid' | 'queue' | 'plan';

interface RenderSchedulingTabParams {
  scheduledDate?: string;
  mode?: SchedulingMode;
}

const VALID_MODES: SchedulingMode[] = ['availability', 'profile', 'check-in', 'grid', 'queue', 'plan'];
const DEFAULT_MODE: SchedulingMode = 'grid';

// Share the same localStorage keys as /schedule2 so a user's catalog +
// active-strip preferences carry across the two routes. When /schedule2 is
// retired, these keys can stay — they're scoped to the user, not the route.
const LAYOUT_SEL = '.spl-layout';
const COLLAPSED_CLASS = 'spl-sidebar-collapsed';
const GRID_CATALOG_VISIBILITY_KEY = 'schedule2:catalog:grid';
const PROFILE_CATALOG_VISIBILITY_KEY = 'schedule2:catalog:profile';
const ACTIVE_STRIP_VISIBILITY_KEY = 'schedule2:activeStrip';

let queueUnsubscribe: (() => void) | null = null;
// The mounted header, held so its date-selector subscription + tippy instance
// are torn down before a rebuild and on tab teardown.
let currentHeader: SchedulingHeader | null = null;
let currentMode: SchedulingMode | null = null;
let checkInView: ReturnType<typeof renderCheckInView> | null = null;
// The Check-In workspace is the one surface that recovers a stale record without a click (option B).
let stopCheckInRecovery: (() => void) | null = null;
let queueView: QueueView | null = null;
let stopQueueRecovery: (() => void) | null = null;
let stopDraftGuard: (() => void) | null = null;
let availabilityInstance: AvailabilityGridInstance | null = null;
// Tournament id whose shared-facility reserved cells (other tournaments' court occupancy) are cached,
// so we fetch them once per tab session rather than on every date change.
let reservedLoadedFor: string | null = null;
// Reserved cells are kept live by the server's `facilityScheduleChanged` broadcast (a linked peer
// rescheduled — its record isn't loaded, so its mutations never reach us directly). Focus re-fetch +
// a long safety poll + a reconnect re-fetch backstop missed events / offline gaps.
let reservedSafetyTimer: ReturnType<typeof setInterval> | null = null;
let reservedFocusHandler: (() => void) | null = null;
// Reconnect listeners can't be unregistered, so register exactly once (module-lifetime).
let reservedReconnectRegistered = false;
const RESERVED_SAFETY_POLL_MS = 300_000; // 5 min — backstop only; the broadcast is the live path.

/**
 * Fetch the loaded tournament's shared-facility reserved cells (a slim projection of other
 * facility-sharing tournaments' court occupancy) and, once cached, refresh the grid so they render
 * as read-only reserved cells. No records are loaded; best-effort — a no-op when there are none.
 * When the tournament has linked peers, also starts the live refresh.
 */
async function loadReservedCellsForGrid(tournamentId: string): Promise<void> {
  const primary = tournamentEngine.q.tournament();
  if (primary?.tournamentId !== tournamentId) return; // tab changed underneath us
  const count = await loadReservedCells(primary);
  if (reservedLoadedFor !== tournamentId) return; // tab moved on during the fetch
  if (count > 0) refreshGridView();
  if (peerLinkedTournamentIds(primary).length) startReservedCellsLiveRefresh();
}

/** Re-fetch reserved cells for the currently-mounted linked-peer grid; re-render only on change. */
async function refreshReservedCellsIfChanged(): Promise<void> {
  const tournamentId = reservedLoadedFor;
  if (!tournamentId) return; // no linked-peer grid mounted
  const primary = tournamentEngine.q.tournament();
  if (primary?.tournamentId !== tournamentId) return; // tab moved on
  if (await reloadReservedCells(primary)) refreshGridView();
}

/**
 * A linked facility peer's schedule changed on the server (opaque broadcast). Re-fetch when the
 * event's touched venues overlap the loaded tournament's venues. Empty venue scope is treated as
 * relevant (defensive — the re-fetch re-gates server-side anyway).
 */
function onFacilityScheduleChangedEvent(data: any): void {
  const tournamentId = reservedLoadedFor;
  if (!tournamentId) return;
  const primary = tournamentEngine.q.tournament();
  if (primary?.tournamentId !== tournamentId) return;
  const eventVenueIds: string[] = Array.isArray(data?.venueIds) ? data.venueIds : [];
  if (!facilityEventTouchesVenues(eventVenueIds, primaryVenueIds(primary))) return;
  void refreshReservedCellsIfChanged();
}

/**
 * Live refresh for the reserved-cell overlay. Primary trigger: the server's `facilityScheduleChanged`
 * broadcast. Backstops (missed events / reconnect gaps, and the case where the broadcast flag is off
 * server-side): refresh-on-focus, a long safety poll, and a re-fetch on socket reconnect.
 */
function startReservedCellsLiveRefresh(): void {
  stopReservedCellsLiveRefresh();
  onFacilityScheduleChanged(onFacilityScheduleChangedEvent);
  reservedSafetyTimer = setInterval(() => void refreshReservedCellsIfChanged(), RESERVED_SAFETY_POLL_MS);
  reservedFocusHandler = () => {
    if (document.visibilityState === 'visible') void refreshReservedCellsIfChanged();
  };
  globalThis.addEventListener('focus', reservedFocusHandler);
  document.addEventListener('visibilitychange', reservedFocusHandler);
  // Register once — the handler no-ops unless a linked-peer grid is mounted (guarded by reservedLoadedFor).
  if (!reservedReconnectRegistered) {
    onSocketReconnect(() => void refreshReservedCellsIfChanged());
    reservedReconnectRegistered = true;
  }
}

function stopReservedCellsLiveRefresh(): void {
  onFacilityScheduleChanged(null);
  if (reservedSafetyTimer) {
    clearInterval(reservedSafetyTimer);
    reservedSafetyTimer = null;
  }
  if (reservedFocusHandler) {
    globalThis.removeEventListener('focus', reservedFocusHandler);
    document.removeEventListener('visibilitychange', reservedFocusHandler);
    reservedFocusHandler = null;
  }
}

function readBoolFlag(key: string, fallback: boolean): boolean {
  try {
    const stored = localStorage.getItem(key);
    if (stored === null) return fallback;
    return stored !== 'false';
  } catch {
    return fallback;
  }
}

function writeBoolFlag(key: string, value: boolean): void {
  try {
    localStorage.setItem(key, String(value));
  } catch {
    // storage unavailable
  }
}

function isValidMode(value: string | undefined): value is SchedulingMode {
  if (!value || !(VALID_MODES as string[]).includes(value)) return false;
  // Plan and Queue are in-flight betas — a direct/bookmarked `.../plan` or `.../queue` URL
  // falls back to the default mode unless its flag is on (mirrors the hidden segment).
  if (value === 'plan' && !featureFlags.get().schedulePlan) return false;
  if (value === 'queue' && !featureFlags.get().scheduleQueue) return false;
  return true;
}

export function renderSchedulingTab(params: RenderSchedulingTabParams = {}): void {
  const controlEl = document.getElementById(SCHEDULING_CONTROL);
  const containerEl = document.getElementById(SCHEDULING_CONTAINER);
  if (!controlEl || !containerEl) return;

  // 'today' is a sentinel used by the /venues/availability redirect when the
  // engine isn't reachable from the router callback — resolve it here.
  const isExplicitDate = params.scheduledDate && params.scheduledDate !== 'today';
  const resolvedDate = isExplicitDate ? params.scheduledDate! : resolveScheduleDate();
  const requestedMode: SchedulingMode = isValidMode(params.mode) ? params.mode : DEFAULT_MODE;
  // The Queue shows the venue's today only (CA, 2026-12-26): a Queue route on any other date opens Grid.
  const queueOffered = queueAvailable(resolvedDate, venueToday());
  const resolvedMode: SchedulingMode = requestedMode === 'queue' && !queueOffered ? DEFAULT_MODE : requestedMode;
  const tournamentId = readTournamentInfo()?.tournamentInfo?.tournamentId ?? '';

  // Persist selected date for cross-route continuity with /schedule2.
  context.displayed.selectedScheduleDate = resolvedDate;

  // Build the header into SCHEDULING_CONTROL (mirrors schedule2's pattern).
  // Destroy the outgoing header first so its date selector unsubscribes from
  // mutations + disposes its tippy instance before the DOM node is dropped.
  currentHeader?.destroy();
  currentHeader = null;
  controlEl.innerHTML = '';
  destroyCurrentMode();
  containerEl.innerHTML = '';

  // Whatever the mode, an install of the server's record must never be what discards the grid's draft, the
  // workspace queue or unsaved availability paint: neither on its own (option B) nor on the stale indicator's click.
  stopDraftGuard ??= registerDraftGuard(() => hasUnsavedGridChanges() || hasUnsavedChanges() || isAvailabilityDirty());

  const header = buildSchedulingHeader({
    selectedDate: resolvedDate,
    activeMode: resolvedMode,
    scheduleDates: buildScheduleDates(resolvedDate),
    recomputeDates: () => buildScheduleDates(resolvedDate),
    onDateChange: (date: string) => {
      guardUnsavedAndProceed(() => {
        // Leaving today from the Queue returns to Grid.
        const mode = resolvedMode === 'queue' && !queueAvailable(date, venueToday()) ? DEFAULT_MODE : resolvedMode;
        context.router?.navigate(`/${TOURNAMENT}/${tournamentId}/${SCHEDULING_TAB}/${date}/${mode}`);
      });
    },
    onModeChange: (newMode: SchedulingMode) => {
      guardUnsavedAndProceed(() => {
        context.router?.navigate(`/${TOURNAMENT}/${tournamentId}/${SCHEDULING_TAB}/${resolvedDate}/${newMode}`);
      });
    },
    queueOffered,
  });
  currentHeader = header;
  controlEl.appendChild(header.element);

  // Render the active mode into the workspace container.
  if (resolvedMode === 'profile') {
    renderProfileMode(containerEl, resolvedDate);
  } else if (resolvedMode === 'check-in') {
    currentMode = 'check-in';
    checkInView = renderCheckInView(containerEl, resolvedDate);
    context.refreshActiveTable = checkInView.refresh;
    // Opts in to automatic recovery; the other modes' drafts stay protected by the tab's draft guard.
    stopCheckInRecovery = registerRecoverySurface(() => !!checkInView?.isBusy());
    // Arriving with a copy already known to be stale: no new signal will come (the probe skips a stale copy), so
    // the desk catches up now, if nothing is in progress.
    recoverIfSafe();
  } else if (resolvedMode === 'queue') {
    renderQueueMode(containerEl, resolvedDate, tournamentId);
  } else if (resolvedMode === 'grid') {
    renderGridMode(containerEl, resolvedDate, params);
  } else if (resolvedMode === 'plan') {
    currentMode = 'plan';
    renderPlanMode(containerEl, resolvedDate, tournamentId);
  } else {
    renderAvailabilityMode(containerEl, resolvedDate);
  }

  // Subscribe to the workspace queue so the action bar reflects bulk-queue
  // changes. (Grid has its own draft, and Profile dispatches directly; the
  // workspace bar stays inert; only the Availability mode currently writes
  // through queueService.)
  queueUnsubscribe?.();
  queueUnsubscribe = subscribeQueue(refreshActionBar);
  refreshActionBar();
  mountTournamentClock();

  // Shared-facility overlay: in grid mode, fetch other tournaments' court occupancy once per tab
  // session so it renders as read-only reserved cells. Gated on tournamentId so a date change within
  // the tab doesn't re-fetch.
  if (resolvedMode === 'grid' && tournamentId && reservedLoadedFor !== tournamentId) {
    reservedLoadedFor = tournamentId;
    void loadReservedCellsForGrid(tournamentId);
  }
}

export function destroySchedulingTab(): void {
  currentHeader?.destroy();
  currentHeader = null;
  queueUnsubscribe?.();
  queueUnsubscribe = null;
  // Stop the reserved-cell live refresh + drop the cache so the next mount (possibly a different
  // tournament) starts clean.
  stopReservedCellsLiveRefresh();
  clearReservedCells();
  reservedLoadedFor = null;
  destroyCurrentMode();
  stopDraftGuard?.();
  stopDraftGuard = null;
  // Drop every cached factory result so the next mount (possibly a different
  // tournament, or after external mutations that bypassed onMutationApplied)
  // starts clean. The retired schedule2 shell did this in destroySchedule2Tab;
  // the workspace previously inherited it only by bouncing through that shell.
  invalidateAllScheduleCaches();
  unmountTournamentClock();
}

function destroyCurrentMode(): void {
  stopCheckInRecovery?.();
  stopCheckInRecovery = null;
  stopQueueRecovery?.();
  stopQueueRecovery = null;
  queueView?.destroy();
  queueView = null;
  checkInView?.destroy();
  checkInView = null;
  actionBarRef = null;
  actionBarContentRef = null;
  context.refreshActiveTable = undefined;
  if (currentMode === 'grid' || currentMode === 'plan') destroyGridView();
  else if (currentMode === 'profile') destroyProfileView();
  else if (currentMode === 'availability' && availabilityInstance) {
    availabilityInstance.destroy();
    availabilityInstance = null;
    // Unregister painter dirty state so the workspace bar doesn't keep
    // showing "painter has unsaved paint" after we've torn the grid down.
    setAvailabilityDirty(false, null);
  }
  currentMode = null;
}

// ── Mode renderers ──

function renderProfileMode(container: HTMLElement, scheduledDate: string): void {
  currentMode = 'profile';
  const profileCatalogVisible = readBoolFlag(PROFILE_CATALOG_VISIBILITY_KEY, true);

  renderProfileView(container, scheduledDate, {
    catalogVisible: profileCatalogVisible,
    onToggleCatalog: (next: boolean) => {
      writeBoolFlag(PROFILE_CATALOG_VISIBILITY_KEY, next);
      const layout = container.querySelector(LAYOUT_SEL) as HTMLElement | null;
      if (layout) layout.classList.toggle(COLLAPSED_CLASS, !next);
    },
  });

  // Profile view is configuration, not live data.
  context.refreshActiveTable = undefined;

  if (!profileCatalogVisible) {
    const layout = container.querySelector(LAYOUT_SEL) as HTMLElement | null;
    if (layout) layout.classList.add(COLLAPSED_CLASS);
  }

  container.appendChild(buildActionBarMount());
}

function renderGridMode(container: HTMLElement, scheduledDate: string, params: RenderSchedulingTabParams): void {
  currentMode = 'grid';
  const gridCatalogVisible = readBoolFlag(GRID_CATALOG_VISIBILITY_KEY, true);
  const activeStripVisible = readBoolFlag(ACTIVE_STRIP_VISIBILITY_KEY, true);
  const controlAnchor = document.getElementById(SCHEDULING_CONTROL);

  const scheduleDisplayConfig = readScheduleDisplayConfig();
  const extensionMinRows = scheduleDisplayConfig.minCourtGridRows;
  const effectiveMinRows = extensionMinRows ?? DEFAULT_MIN_COURT_GRID_ROWS;

  const gridActions = buildGridHeaderActions({
    selectedDate: scheduledDate,
    bulkMode: getGridBulkMode(),
    catalogVisible: gridCatalogVisible,
    activeStripVisible,
    startOnDrop: scheduleDisplayConfig.startOnDrop ?? false,
    minRows: effectiveMinRows,
    onToggleCatalog: (next: boolean) => {
      writeBoolFlag(GRID_CATALOG_VISIBILITY_KEY, next);
      setGridSidebarVisible(next);
    },
    onToggleActiveStrip: (next: boolean) => {
      writeBoolFlag(ACTIVE_STRIP_VISIBILITY_KEY, next);
      setGridActiveStripVisible(next);
    },
    onToggleStartOnDrop: (enabled: boolean) => {
      writeScheduleDisplayConfig({ startOnDrop: enabled, startOnDropPrompted: true });
    },
    onMinRowsChange: (rows: number) => {
      // Refresh ON COMPLETION, not on the next line. The grid reads the row
      // count from the tournament extension, and the write is asynchronous on
      // every path that matters: under `serverFirst` the engine executes inside
      // the socket ack, and a tournament past its end date parks the whole
      // mutation behind the "Not in date range — Modify?" toast. Refreshing
      // immediately read the pre-mutation value and nothing re-rendered
      // afterwards, so added rows only appeared after navigating away and back.
      writeScheduleDisplayConfig({ minCourtGridRows: rows }, refreshGridView);
    },
    onSearch: (text: string) => searchGridCells(text),
    onShiftCourts: shiftCourtsDown,
    onResolveConflicts: resolveColumnConflicts,
  });

  renderGridView(container, scheduledDate, {
    headerActions: gridActions.trailing,
    footerControls: gridActions.footerControls,
    titleLeadingActions: gridActions.leading,
    titleSlot: gridActions.titleSlot,
    activeStripVisible,
    catalogVisible: gridCatalogVisible,
    bulkMode: getGridBulkMode(),
    onBulkModeChange: (enabled: boolean) => {
      if (!enabled && hasUnsavedGridChanges()) {
        const count = getUnsavedGridChangeCount();
        confirmModal({
          title: t('schedulingTab.discardChanges'),
          query: `You have ${count} unsaved scheduling change(s). Switching to immediate mode will discard them. Continue?`,
          okIntent: 'is-warning',
          okAction: () => {
            setGridBulkMode(enabled);
          },
          cancelAction: () => {
            if (controlAnchor) controlAnchor.innerHTML = '';
            renderSchedulingTab(params);
          },
        });
        return;
      }
      setGridBulkMode(enabled);
    },
    onClearSchedule: (target: any) =>
      openClearScheduleMenu({
        target,
        scheduledDate,
        onCleared: () => refreshGridView(),
      }),
  });

  // Wire remote-mutation refresh so cells update when other clients schedule matchUps.
  context.refreshActiveTable = refreshGridView;

  setGridSidebarVisible(gridCatalogVisible);

  container.appendChild(buildActionBarMount());
}

function renderQueueMode(container: HTMLElement, scheduledDate: string, tournamentId: string): void {
  currentMode = 'queue';
  // At the venue's midnight the Queue's date is no longer today: back to Grid for the same date, once no score entry
  // is open (the view's own check).
  const toGrid = () =>
    context.router?.navigate(`/${TOURNAMENT}/${tournamentId}/${SCHEDULING_TAB}/${scheduledDate}/grid`);
  queueView = renderQueueView(container, scheduledDate, toGrid);
  context.refreshActiveTable = queueView.refresh;
  // Like the check-in desk, a live surface: it recovers a stale record on its own unless a score entry is open.
  stopQueueRecovery = registerRecoverySurface(() => !!queueView?.isBusy());
  recoverIfSafe();
}

function renderAvailabilityMode(container: HTMLElement, scheduledDate: string): void {
  currentMode = 'availability';

  // The painter mounts directly into a dedicated DIV inside the workspace
  // container so the workspace-level action bar can sit alongside it.
  // Horizontal padding mirrors the breathing room the capacity bar gets in
  // the schedule2 grid/profile views (which inherit it from createSchedulePage's
  // own layout chrome — the AvailabilityGrid component renders edge-to-edge).
  const gridHost = document.createElement('div');
  gridHost.style.cssText =
    'width: 100%; height: calc(100vh - 200px); overflow: hidden; padding: 0 16px; box-sizing: border-box;';
  container.appendChild(gridHost);
  container.appendChild(buildActionBarMount());

  // Live availability writes route through queueService.executeMethods. In
  // immediate mode it dispatches via mutationRequest (today's behavior); in
  // bulk mode it queues alongside Profile/Grid pending methods and lights up
  // the workspace's sticky save/discard bar.
  //
  // The painter's own toolbar Save button only renders when an onSave config
  // callback is provided — without it the user has no commit affordance and
  // any painted block evaporates on mode switch. The callback delegates back
  // to instance.save(), which calls saveGridState → onMutationMethods (above).
  let instance: AvailabilityGridInstance | null = null;
  instance = renderAvailabilityGrid(gridHost, {
    // Open the painter on the same date the operator was viewing in Grid /
    // Profile mode so paint, schedule, and warnings all share one date
    // context. Without this the painter defaults to the tournament's first
    // active day, which silently puts blocks on a different day than the
    // strip the operator is testing against.
    initialDay: scheduledDate,
    // Same i18n key venuesTab uses; the en.json value drives both surfaces
    // so we stay one-source-of-truth for the button text.
    labels: { saveToTournament: t('pages.venues.saveToTournament') },
    onMutationMethods: (methods, resetOnSuccess) => {
      executeMethods({
        mode: 'availability',
        methods,
        onResult: (result) => {
          // Only mark the painter clean when the server actually accepted
          // the save. Failure (e.g. ERR_SCHEDULE_CONFLICT) keeps the dirty
          // state so the user can adjust + retry without losing the paint.
          if (result.success) resetOnSuccess();
        },
      });
    },
    onSave: () => instance?.save(),
    // Propagate the painter's dirty state to the workspace queue so the
    // sticky save/discard bar surfaces 'painter has unsaved paint' the same
    // way it surfaces bulk pending batches. Workspace Save → painter.save();
    // mode switch with painter dirty → confirm modal via hasUnsavedChanges().
    onDirtyChange: (dirty) => {
      setAvailabilityDirty(dirty, dirty ? () => instance?.save() : null);
    },
  });
  availabilityInstance = instance;

  // Availability is mostly configuration; live data refresh isn't required.
  context.refreshActiveTable = undefined;
}

// ── Unsaved-changes guard (mirrors schedule2Tab) ──

function guardUnsavedAndProceed(proceed: () => void): void {
  // Three independent unsaved-state sources need to gate mode switches:
  //   - schedule2 grid bulk-mode pending (drops queued but not committed)
  //   - workspace queue bulk batches (from any mode)
  //   - availability painter dirty state (block painted but not saved)
  // The painter case doesn't show in the workspace bar (it has its own
  // toolbar Save) — but we still need to confirm before switching modes
  // because mode destroy tears the painter down and the paint vanishes.
  if (!hasUnsavedGridChanges() && !hasUnsavedChanges() && !isAvailabilityDirty()) {
    proceed();
    return;
  }
  confirmModal({
    title: t('schedulingTab.discardChanges'),
    query: 'You have unsaved scheduling changes. Discard and continue?',
    okIntent: 'is-warning',
    okAction: () => {
      if (hasUnsavedGridChanges() && !discardPendingGridChanges()) return;
      proceed();
    },
  });
}

// ── Workspace queue action bar ──

let actionBarRef: HTMLElement | null = null;
let actionBarContentRef: HTMLElement | null = null;

function buildActionBarMount(): HTMLElement {
  actionBarRef = document.createElement('div');
  actionBarRef.style.cssText =
    'position: sticky; bottom: 0; padding: 8px 12px; background: var(--tmx-bg-secondary); border-top: 1px solid var(--tmx-border-primary); display: none; gap: 12px; align-items: center;';
  actionBarContentRef = document.createElement('div');
  actionBarContentRef.style.cssText = 'display: flex; align-items: center; gap: 12px; flex: 1;';
  actionBarRef.append(actionBarContentRef, createDemoClockSlot(actionBarRef, { workspace: true }));
  return actionBarRef;
}

function refreshActionBar(): void {
  const bar = actionBarRef;
  const content = actionBarContentRef;
  if (!bar || !content) return;
  if (!hasUnsavedChanges()) {
    bar.style.display = 'none';
    content.replaceChildren();
    return;
  }

  bar.style.display = 'flex';
  content.replaceChildren();

  const summary = document.createElement('div');
  summary.style.cssText = 'flex: 1; font-size: 0.9rem;';
  summary.textContent = `${getPendingCount()} unsaved change(s)`;
  content.appendChild(summary);

  const discardBtn = document.createElement('button');
  discardBtn.type = 'button';
  discardBtn.textContent = t('schedulingTab.discard');
  discardBtn.style.cssText = 'padding: 6px 14px; cursor: pointer;';
  discardBtn.addEventListener('click', () => {
    void discardPending();
  });
  content.appendChild(discardBtn);

  const saveBtn = document.createElement('button');
  saveBtn.type = 'button';
  saveBtn.textContent = t('common.save');
  saveBtn.style.cssText =
    'padding: 6px 14px; cursor: pointer; background: var(--tmx-fill-accent); color: var(--chc-on-link); border: 0; border-radius: 4px; font-weight: 600;';
  saveBtn.addEventListener('click', () => {
    void savePending();
  });
  content.appendChild(saveBtn);
}

// ── beforeunload guard ──
// Warn before an accidental tab/window close discards unsaved scheduling work.
// Relocated from the now-retired schedule2Tab shell (which only checked grid
// bulk changes); here it covers all three of the workspace's unsaved signals —
// the same predicate guardUnsavedAndProceed uses to gate date/mode switches.
// Registered once at module load (this module is imported by tournamentDisplay).
function onBeforeUnload(e: BeforeUnloadEvent): void {
  if (hasUnsavedGridChanges() || hasUnsavedChanges() || isAvailabilityDirty()) {
    e.preventDefault();
  }
}

window.addEventListener('beforeunload', onBeforeUnload);
