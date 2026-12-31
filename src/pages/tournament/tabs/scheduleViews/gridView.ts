import { nameIconButton } from 'components/buttons/nameIconButton';
import { isTimeWarpActive } from 'services/timeWarp/warpState';
/**
 * Schedule 2 — Grid View
 *
 * Wires the courthive-components Schedule Page into TMX using real factory data.
 * Builds a court grid from competitionScheduleMatchUps and passes it as the
 * courtGridElement to createSchedulePage. Handles drop/remove callbacks via
 * mutationRequest (immediate mode) or queues locally (bulk mode).
 *
 * Drag-drop flow:
 *  - Catalog → Grid: card dragstart sets CATALOG_MATCHUP payload; grid cell drop fires onMatchUpDrop
 *  - Grid → Grid: filled cell dragstart sets GRID_MATCHUP payload; target cell drop fires onMatchUpDrop
 *  - Grid → Catalog: filled cell dragged onto catalog drop zone fires onMatchUpRemove
 *  - After each mutation the grid, catalog, and dates are rebuilt from factory state.
 *
 * Bulk mode:
 *  - Mutations run locally on competitionEngine for visual feedback
 *  - Methods are queued in bulkDraft.pending for batch server send
 *  - A floating Save/Discard bar appears when changes are pending
 *  - On Save: all queued methods sent as single mutationRequest
 *  - On Discard: restore the draft baseline while retaining concurrent changes
 */
import { venueClock, venueNowClock, venueNowOnDate, venueToday, venueWallClockToMs } from 'functions/venueTimeFrame';
import { listScheduleScenarios, updateScheduleScenario } from 'services/scheduleScenarios/scheduleScenariosService';
import { readUserMinCourtWidth, writeUserMinCourtWidth } from 'services/schedulePreferences/userMinCourtWidth';
import { holdCatalogDockHeight, releaseCatalogDockHeight, resetCatalogDockHeight } from './catalogDockHeight';
import { competitionNow, competitionNowMs, onCompetitionClockChange } from 'services/clock/competitionClock';
import { buildGridDropMethods, shouldRejectStripDrop, type GridDropPayload } from './gridDropMethods';
import { eventDateGridIssues, eventDateIssueIds, warnInactiveEventDates } from './eventDateGrid';
import { reconcileScheduledFilters, scheduledFilterSections } from './scheduledCatalogFilters';
import { TOGGLE_BTN_BASE_STYLE, applyToggleState } from 'components/buttons/toggleIconButton';
import { scheduleErrorMessage } from 'components/tables/matchUpsTable/setMatchUpSchedule';
import { autoCallStamp, computeDueMatchUps, planAutoCalls } from './autoCallDueMatches';
import { destroyTipster, getTipster, tipster } from 'components/popovers/tipster';
import { isReclick } from 'components/popovers/popoverReclick';
import { createAutoCallGuard } from './autoCallInFlight';
import { isScheduleLocked, lockedInDrop, scheduleLockReason } from './scheduleLocks';
import { captureTournamentOperation } from 'services/tournament/operationOwnership';
import { foldMethodsIntoScenario } from 'services/scheduleScenarios/planMutations';
import { playedOrderRefusalMessage } from 'services/scheduling/playedOrderRefusal';
import { getActiveRegistrationNamesByCourtId } from './practiceRegistrationStrip';
import { planGridReconcile, signatureOf, type GridFrame } from './gridReconcile';
import { formatDateLabel } from 'components/schedule/scheduleDateSelectorLogic';
import { competitionEngine, tournamentEngine } from 'services/factory/engine';
import * as cellLayouts from 'services/schedulePreferences/userCellLayout';
import { printCourtMatchUpCards } from 'components/modals/printCourtCards';
import { buildGridActionBar, type GridActionBar } from './gridActionBar';
import { isRunningDesk } from 'services/authentication/isRunningDesk';
import { confirmModal } from 'components/modals/baseModal/baseModal';
import { decoratesCell, severityOf } from './scheduleIssueSeverity';
import { mutationRequest } from 'services/mutation/mutationRequest';
import { isLiveFeedDown, liveFeedLostAt, onLiveFeedChange } from 'services/messaging/liveFeedStatus';
import { buildInlineNotice } from 'components/notices/inlineNotice';
import { getLoginState } from 'services/authentication/loginState';
import { getScheduleCellConfig } from './scheduleAnnotationLabels';
import { readTournamentRecord } from 'services/factory/passReads';
import { isDemoClockEligible } from 'services/clock/demoClock';
import { buildCatalogReorderMethods } from './catalogReorder';
import { scheduleIssueMessage } from './scheduleIssueMessage';
import { openClearListedUnplaced } from './clearScheduleActions';
import { openScheduleLockMenu } from './scheduleLockActions';
import { EVENT_DATE_INACTIVE } from './eventDateScheduling';
import { renameCourt } from 'components/modals/renameCourt';
import { plainDateRange } from 'functions/plainDateRange';
import { hasFinalResult } from 'functions/hasFinalResult';
import { BulkScheduleDraft } from './bulkScheduleDraft';
import { scheduleConfig } from 'config/scheduleConfig';
import { isOnGrid } from './clearScheduleScopes';
import { attachCatalogSend } from './catalogSend';
import './scheduledClear.css';
import { scheduleToast } from './scheduleToast';
import tippy, { type Instance } from 'tippy.js';
import { context } from 'services/context';
import { t, i18next } from 'i18n';
import {
  createSchedulePage,
  buildScheduleGridCell,
  mapMatchUpToCellData,
  matchUpLabel,
  filterMatchUpCatalog,
  computeBaseRoundByEvent,
  groupMatchUpCatalog,
  setCardTimeLate,
  sharedGender,
  isCompletedStatus,
  buildActiveStripPanel,
  buildMatchUpCard,
  clearRelatedHighlight,
  wrapSearchWithClear,
  syncClearVisibility,
  computeActiveStrip,
  computeReschedulePlacements,
  allCatalogGroupsCollapsed,
  attachCatalogReorder,
  visibleCatalogGroups,
} from 'courthive-components';
import type {
  CatalogReorderChange,
  ScheduleCellLayout,
  SchedulePageConfig,
  SchedulePageControl,
  CatalogMatchUpItem,
  CatalogFilters,
  MatchUpCatalogGroupBy,
  ScheduleDate,
  ScheduleIssue,
  ScheduleIssueSeverity,
  ActiveStripPanel,
  ActiveStripPanelData,
  ActiveStripCourtBlock,
  ActiveStripUpcomingBlock,
  ActiveStripCell,
} from 'courthive-components';
import {
  invalidateMatchUpCaches,
  getCachedScheduleMatchUps,
  getCachedCompetitionDateRange,
  getCachedTournamentInfo,
  getCachedProConflicts,
  getCachedAllMatchUps,
  getCachedMatchUpById,
} from './schedule2DataCache';
import {
  handleActiveStripNowClick,
  handleSchedule2CellClick,
  handleSchedule2RowClick,
  openShiftCourtsModal,
  Schedule2NowContext,
} from './schedule2CellActions';
import {
  getOrderOfPlayPublishState,
  isOrderOfPlayDatePublished,
  buildOrderOfPlayDateToggleMethods,
} from 'services/publishing/orderOfPlayPublish';
import {
  getExistingDrawIds,
  batchReferencesMissingDraw,
  partitionBatchesByDrawExistence,
} from 'services/scheduling/drawExistenceGuard';
import {
  matchUpStatusConstants,
  factoryConstants,
  scoreGovernor,
  unwrapOr,
  AvailabilityEngine,
} from 'competition-factory';
import {
  readScheduleDisplayConfig,
  writeScheduleDisplayConfig,
} from 'services/schedulePreferences/scheduleDisplayExtension';

// constants
import {
  COMPETITION_ENGINE,
  LIVE_FEED_NOTICE,
  MINIMUM_SCHEDULE_COLUMNS,
  REPORTS_TAB,
  TOURNAMENT,
} from 'constants/tmxConstants';
import { mergeReservedCellsIntoRows } from 'services/facilitySchedule/facilityScheduleHelpers';
import { getReservedCellsForDate } from 'services/facilitySchedule/reservedCells';
import { addVenue } from 'pages/tournament/tabs/venuesTab/addVenue';
import {
  acknowledgeHiddenCourts,
  hiddenCourtIds,
  hideCourt,
  newMatchUpsOnHiddenCourts,
  pruneHiddenCourts,
  showAllCourts,
  showCourt,
  syncVisibilityDate,
} from './visibilityState';
import {
  courtUseMenuOptions,
  decorateDisabledCell,
  decorateDisabledHeader,
  gridDisabledCourtIds,
  refuseDisabledCourt,
  refuseDisabledPlacement,
} from './courtUseGrid';
import {
  ADD_MATCHUP_SCHEDULE_ITEMS,
  BULK_SCHEDULE_MATCHUPS,
  SET_MATCHUP_CALLED_AT,
  PRO_COLUMN_RESOLVE,
  SET_MATCHUP_STATUS,
} from 'constants/mutationConstants';

const { scheduleConstants } = factoryConstants;

const { BYE, IN_PROGRESS, TO_BE_PLAYED } = matchUpStatusConstants;
/** Aliased rather than destructured with the rest: `SUSPENDED` is already a local in this module. */
const SUSPENDED_STATUS = matchUpStatusConstants.SUSPENDED;
/** Only when the engine cannot answer at all — see `defaultAverageMinutes`. */
const FALLBACK_AVERAGE_MINUTES = 90;

/**
 * Fallback row count when a tournament hasn't yet had its scheduleDisplay
 * extension set via the in-grid Rows stepper. Used to seed the very first
 * render and any code path that doesn't pull from the extension. Exported
 * so the header (which renders the stepper) can seed its initial display
 * from the same value.
 */
export const DEFAULT_MIN_COURT_GRID_ROWS = 10;

// Class applied to a filter <select> and its preceding label inside the
// scheduled-panel filter popover when the select carries a non-empty value.
// Mirrors `FILTERING_CLASS` inside the unscheduled `matchUpCatalog` widget
// so the visual highlight is consistent across the two panels.
const FILTER_HIGHLIGHT_CLASS = 'is-filtering';

const ARIA_LABEL = 'aria-label';
const CLOSE_KEY = 'common.close';

const DATA_COURT_ID = 'data-court-id';
const DATA_VENUE_ID = 'data-venue-id';
const DATA_COURT_ORDER = 'data-court-order';
const DATA_MATCHUP_ID = 'data-matchup-id';
const DATA_DRAW_ID = 'data-draw-id';
const DATA_SCHEDULED_TIME = 'data-scheduled-time';
const INTENT_WARNING = 'is-warning';
const INTENT_SUCCESS = 'is-success';
const INTENT_DANGER = 'is-danger';
// Custom drag MIME marker — present only on grid-sourced drags. The payload
// itself is unreadable mid-drag (browsers block getData during dragover), but
// dataTransfer.types is readable, so this marker lets the Now-strip affordance
// tell a grid drag from a catalog drag while hovering.
const GRID_DRAG_MARKER = 'application/x-tmx-grid-matchup';
const STRIP_CELL_CLASS = 'spl-active-strip-cell';
const STRIP_FREE_CLASS = 'state-free';
const DROP_OVER_CLASS = 'drop-over';
const STRIP_DROP_BLOCKED_CLASS = 'tmx-strip-drop-blocked';
const POSITION_STICKY = 'position: sticky';
const FONT_SIZE_11 = 'font-size: 0.6875rem';
const DISPLAY_FLEX = 'display: flex';
const PLACEMENT_BOTTOM_START = 'bottom-start';

// Grid layout constants — shared with the active strip so its leading spacer
// matches the row-number column and its court cells align with grid columns.
// The minimum court column width is a user preference (readUserMinCourtWidth)
// adjustable from the footer stepper, NOT a constant.
const GRID_TIME_COL_WIDTH_PX = 50;
const STRIP_CELL_HEIGHT_PX = 80;
/** The space between cells in a fixed layout. The grid and the Now strip must agree, or their columns part. */
const FIXED_LAYOUT_GAP_PX = 8;

/** The space between columns: a 1px rule in the classic grid, a gutter between cards in a fixed layout. */
function columnGapPx(layout: string): number {
  return layout === 'classic' ? 1 : FIXED_LAYOUT_GAP_PX;
}

/**
 * Room after the last court column, so its cards stand off the grid's right edge as every other column's stand off
 * their neighbour (CA, 27 December 2026: "the card's right edge is undifferentiated"). The classic grid is ruled
 * lines, edge to edge, and takes none.
 */
function trailingGapPx(layout: string): number {
  return layout === 'classic' ? 0 : FIXED_LAYOUT_GAP_PX;
}

/**
 * The narrowest the grid, and the Now strip over it, may be, as a border-box width: every column at its floor, the
 * gaps between them and the room after the last. Without the gaps the columns spilled past the grid's own box (80px
 * at ten courts), over any room left after them.
 */
function gridMinWidthPx(layout: string, totalColumns: number, minCourtWidth: number): number {
  return GRID_TIME_COL_WIDTH_PX + totalColumns * (minCourtWidth + columnGapPx(layout)) + trailingGapPx(layout);
}

let activeControl: SchedulePageControl | null = null;
let currentDate = '';
let bulkMode = false;
const bulkDraft = new BulkScheduleDraft();
let suppressAutoCall = false;
// Plan mode: when set, the grid renders a scenario's projected schedule (via the
// factory `getScenarioScheduleView` — a throwaway deep-copy overlay, so engine
// state is NEVER mutated) and drops edit the scenario instead of the official
// schedule. `plannedMatchUpIdSet` drives the planned-cell tint; refreshed on
// every render by `getScheduleGridData`.
let planContext: { scenarioId: string; tournamentId: string } | null = null;
let plannedMatchUpIdSet = new Set<string>();
// matchUpIds the plan double-books (same court + courtOrder/time) — surfaced from
// getScenarioScheduleView's mergeFacilitySchedule conflicts so a plan warns before commit.
let plannedConflictMatchUpIdSet = new Set<string>();

function ensurePlanModeStyles(): void {
  if (document.getElementById('tmx-plan-mode-styles')) return;
  const style = document.createElement('style');
  style.id = 'tmx-plan-mode-styles';
  style.textContent =
    '.tmx-planned-cell{box-shadow:inset 3px 0 0 var(--tmx-accent-blue);' +
    'background:color-mix(in srgb, var(--tmx-accent-blue) 12%, transparent) !important;}' +
    // Plan mode: the catalog stays visible for reference but is inert — the plan
    // never pulls matchUps out of the catalog until it is made official.
    '.tmx-plan-catalog-inert{pointer-events:none;opacity:0.55;filter:grayscale(0.3);position:relative;}' +
    ".tmx-plan-catalog-inert::before{content:'Plan mode — reference only';position:sticky;top:0;left:0;right:0;" +
    'display:block;z-index:5;font-size:0.625rem;font-weight:700;letter-spacing:0.03em;text-align:center;' +
    // The warning FILL with its ink: --tmx-status-warning is a text color, too dark to carry ink.
    'padding:3px 4px;background:var(--tmx-container-warning);color:var(--chc-on-warning);}' +
    // Completed matchUps can't be re-planned (a commit skips them) — render them
    // visibly pinned in Plan mode. The PIN glyph, not a padlock: 🔒 means a
    // director's schedule lock (below), and one glyph cannot mean both.
    '.tmx-plan-locked-cell{opacity:0.6;filter:grayscale(0.4);position:relative;}' +
    ".tmx-plan-locked-cell::after{content:'📌';position:absolute;top:2px;right:3px;font-size:0.6rem;opacity:0.75;}" +
    // A director's schedule lock — this placement survives Clear and re-scheduling.
    '.tmx-schedule-locked-cell{position:relative;box-shadow:inset 0 0 0 2px var(--tmx-accent-orange);}' +
    ".tmx-schedule-locked-cell::before{content:'🔒';position:absolute;top:2px;left:3px;font-size:0.6rem;" +
    'opacity:0.9;z-index:2;}' +
    // Plan introduces a court double-booking — warn.
    '.tmx-plan-conflict-cell{box-shadow:inset 0 0 0 2px var(--tmx-status-error) !important;' +
    'background:color-mix(in srgb, var(--tmx-status-error) 10%, transparent) !important;}';
  document.head.appendChild(style);
}

// Data source for the grid render: the cached official schedule normally, or the
// scenario overlay in Plan mode (same `{ rows, courtsData, courtPrefix }` shape).
function getScheduleGridData(date: string, opts: { minCourtGridRows?: number }): any {
  if (!planContext) {
    plannedMatchUpIdSet = new Set();
    plannedConflictMatchUpIdSet = new Set();
    return getCachedScheduleMatchUps(date, opts);
  }
  const view = competitionEngine.getScenarioScheduleView({
    tournamentId: planContext.tournamentId,
    scenarioId: planContext.scenarioId,
    matchUpFilters: { scheduledDate: date },
    withCourtGridRows: true,
    minCourtGridRows: opts.minCourtGridRows,
  });
  if (!view || view.error) {
    plannedMatchUpIdSet = new Set();
    plannedConflictMatchUpIdSet = new Set();
    return {};
  }
  plannedMatchUpIdSet = new Set(view.plannedMatchUpIds ?? []);
  // Double-booking conflicts come from the projection query (mergeFacilitySchedule),
  // not the grid-shape view query.
  const projection: any = competitionEngine.getScenarioScheduleProjection({
    tournamentId: planContext.tournamentId,
    scenarioId: planContext.scenarioId,
  });
  plannedConflictMatchUpIdSet = new Set((projection?.conflicts ?? []).flatMap((c: any) => c.matchUpIds ?? []));
  return view;
}
let actionBar: HTMLElement | null = null;
let actionBarContainer: HTMLElement | null = null;
let gridRootElement: HTMLElement | null = null;
let visibilityTip: Instance | null = null;
/**
 * Opens the court list on this render's corner. A change in the list re-renders the grid, which rebuilds the corner
 * the popover hangs from, so the change reopens the list here, on the new corner and from the new state: the
 * operator may want several changes in one visit (CA 2026-12-20). It closes on its ×, a second click on the corner,
 * or a click outside.
 */
let openVisibilityTip: (() => void) | null = null;
// Late-bound refresh closure for the active grid render. Exposed via refreshGridView()
// so remote mutations (other clients editing the tournament) can update cells in place.
let currentRefresh: (() => void) | null = null;
let activeStrip: ActiveStripPanel | null = null;
let activeStripUnsubscribe: (() => void) | null = null;
let activeStripBlockTicker: ReturnType<typeof setInterval> | null = null;
/**
 * The layout the grid was last drawn in. The Now strip and the action bar, which are built after it and
 * have no court count of their own to hand, read it so all three agree.
 */
let latestCellLayout: ScheduleCellLayout = 'classic';
/**
 * The Now strip's cell config, resolved once per strip refresh (`refreshActiveStrip`) for every court's cell
 * rather than by each one: it is a dozen or more translations, and it varies with the layout and the locale only.
 */
let stripCellConfig: ReturnType<typeof getScheduleCellConfig> | null = null;
let stripHeightObserver: ResizeObserver | null = null;
/** A fixed-layout cell's floor: three lines of larger type and its padding. */
const LAYOUT_CELL_MIN_HEIGHT = '6.5rem';
/** Lateness is a minutes quantity; the same cadence as the strip and the rest badges. */
const LATENESS_REFRESH_MS = 30_000;
// a moved competition clock refreshes the strip at once, not on the next 30s tick
let activeStripClockUnsubscribe: (() => void) | null = null;
// matchUps the last auto-call pass held back only for their time; calling one next is time-triggered
let awaitingAutoCall = new Set<string>();
// Calls in flight or just answered. Module-scoped, not reset with the grid: an answer can arrive after the grid it
// was sent from has been torn down and rebuilt, and the new grid must not send the same call meanwhile.
const autoCallGuard = createAutoCallGuard();
// Per-court record of which matchUp currently occupies the "Now" strip cell.
let catalogStateUnsubscribe: (() => void) | null = null;

/**
 * What the sidebar has on screen. A card's rest and check-in badges cost engine work per card, and
 * the catalog builds every card whether or not anyone can see it: hidden behind the Scheduled tab,
 * or with the whole sidebar collapsed. Battle of Boca opened on the Scheduled tab and still graded
 * every catalog card behind it. `sidebarTab` is null until the mount resolves its initial tab, so
 * the first catalog render, built before that, carries no badges.
 */
let sidebarVisible = true;
let currentCatalogPlacement: 'left' | 'bottom' = 'left';
let sidebarTab: SidebarTab | null = null;
/** Repaints whichever sidebar panel has just come on screen. Assigned per mount. */
let onSidebarShown: (() => void) | null = null;

function catalogOnScreen(): boolean {
  return sidebarVisible && sidebarTab === 'unscheduled';
}
// Persisted view state (sidebar tab + scheduled-panel search / groupBy /
// filters) lives in `gridViewStorage.ts` — extracted so the localStorage
// round-trips + default / malformed paths can be unit-tested without
// spinning up this entire module.
import { createCollapseAllButton, everyGroupCollapsed, toggledCollapsedGroups } from './catalogCollapseAll';
import { registerScheduleMutationControl, resetScheduleMutationControl } from './scheduleMutationControl';
import { buildGridSearchIndex, matchUpIdsForQuery, type GridSearchIndex } from './gridSearchIndex';
import { createCrowdBadge, createLiveTag, markLastReported } from 'components/elements/matchUpActivityBadges';
import {
  getActiveSessionCount,
  getTrustedCrowdScore,
  hasTrustedSessions,
  subscribeCrowdActivity,
} from 'services/crowd/crowdActivityIndex';
import { courtBlockSignal, formatRunway, type CourtBlockWindow } from './courtBlockRunway';
import { refreshTournamentCrowdActivity } from 'services/crowd/tournamentCrowdPoller';
import { highlightLiveChange } from 'services/messaging/liveScoreChange';
import { pickLiveScore, withLiveScore } from 'services/messaging/liveScoreDisplay';
import { retryRelayNow } from 'services/messaging/scoreRelay';
import { evaluateReadiness, renderInspectorSections } from './inspectorReadiness';
import { confirmCheckInCall } from 'components/checkIn/confirmCheckInCall';
import { getLiveTrackedScore } from 'services/messaging/liveTrackedScores';
import { cellSearchText, searchNormalize } from './gridSearchMatch';
import { lateClock, scheduledTimeLate } from './scheduledTimeLate';
import { expectedAverageMinutes } from './matchUpExpectedMinutes';
import { shownByCompletedToggle } from './catalogShownByCompleted';
import { buildCheckInModeToggle } from './checkInModeToggle';
import { scheduledTimeModel } from './scheduledTimeStatus';
import { openCourtLateness } from './courtLatenessView';
import { type TimeBlockCourt } from './timeBlockModal';
import { relatedMatchUpIds } from './relatedMatchUps';
import { renderCheckInBadge } from './checkInBadge';
import { courtLateness } from './courtLateness';
import { evaluateRest } from './inspectorRest';
import { renderRestBadge } from './restBadge';
import {
  readCatalogPlacement,
  writeCatalogPlacement,
  readInspectorPlacement,
  writeInspectorPlacement,
  readInspectorGeometry,
  writeInspectorGeometry,
  readSidebarTab,
  writeSidebarTab,
  readScheduledSearch,
  writeScheduledSearch,
  readScheduledGroupBy,
  writeScheduledGroupBy,
  readScheduledFilters,
  writeScheduledFilters,
  readScheduledCollapsedGroups,
  writeScheduledCollapsedGroups,
  readInspectorVisible,
  writeInspectorVisible,
  readGridWarningBars,
  writeGridWarningBars,
  readRevealHiddenOnNew,
  writeRevealHiddenOnNew,
  type SidebarTab,
} from './gridViewStorage';
import {
  compareStructure,
  matchUpStructureSequences,
  orderByReadiness,
  readinessKey,
  readinessRank,
} from './catalogOrder';

// Latest schedule snapshot used by the strip — also consulted by the strip's
// click handler so popovers open against the same row data the cell renders.
let latestStripSnapshot: { rows: any[]; courtPrefix: string; courtsData: any[] } | null = null;
// Latest ActiveStripPanelData (visible-court filtered grid + labels). The "Now"
// bulk popover reduces this via computeActiveStrip so it operates on exactly the
// matchUps the strip displays — one per occupied court.
let latestStripData: ActiveStripPanelData | null = null;

// Live scoring is about now: only today's schedule shows live scores and crowd badges. Any other day is
// planning, where an in-flight score is noise.
const isLiveDay = () => currentDate === todayIso();

// A live score — a tracker's, or a promoted crowd session's — for display only. It is overlaid on copies at
// render time (the grid cell and the active strip) and never written back to the schedule cache.
const liveScoreFor = (matchUpId?: string) =>
  isLiveDay() ? pickLiveScore(getLiveTrackedScore(matchUpId), getTrustedCrowdScore(matchUpId)) : undefined;

// A promoted feed is already on court. Keep the planned time on the record for
// scheduling, but on a live card show only an actual start time when known.
function scheduleDisplayCell(matchUp: any) {
  const cell = mapMatchUpToCellData(matchUp);
  if (matchUp.liveTracked && cell.schedule) {
    cell.schedule = { ...cell.schedule, scheduledTime: undefined, timeModifiers: undefined };
  }
  return cell;
}

function createCrowdBadgeFor(matchUpId?: string): HTMLElement | undefined {
  const count = matchUpId && isLiveDay() ? getActiveSessionCount(matchUpId) : 0;
  if (!matchUpId || !count) return undefined;
  const trusted = getTrustedCrowdScore(matchUpId);
  return createCrowdBadge({ matchUpId, count, trusted: !!trusted, lastReportedAt: trusted?.lastReportedAt });
}

/**
 * Grid cell: the crowd badge and, when the cell shows a live score, LIVE — both on the score line, since the
 * cell's top line is taken by the event and round (the default layout shows the score but no status, so
 * without LIVE a tracker's score would read as official). The Now strip needs no LIVE of ours: its own state
 * pill says it. Reserved cells carry no matchUpId, so they get neither.
 */
function decorateGridCellActivity(cellContent: HTMLElement, cellData: any): void {
  const matchUpId = cellContent.getAttribute(DATA_MATCHUP_ID) || undefined;
  if (!matchUpId) return;
  const display = withLiveScore(cellData ?? {}, liveScoreFor);
  const isLive = !!display.liveTracked;
  if (isLive) highlightLiveChange(cellContent, display.liveChangedAt);
  const crowdBadge = createCrowdBadgeFor(matchUpId);
  if (!isLive && !crowdBadge) return;
  if (display.lastReportedAt) {
    const status = cellContent.querySelector<HTMLElement>('.spl-gc-status, .spl-grid-cell__status-badge--live');
    if (status) markLastReported(status, display.lastReportedAt);
  }

  // A fixed layout already says "Live" (its status word, and its fill); only the crowd badge is new
  // information, and it goes on the cell's bottom line.
  const foot = cellContent.querySelector<HTMLElement>('.spl-gc-foot');
  if (foot) {
    if (crowdBadge) foot.append(crowdBadge);
    return;
  }

  let scoreLine = cellContent.querySelector<HTMLElement>('.spl-grid-cell__score');
  if (!scoreLine) {
    scoreLine = document.createElement('div');
    scoreLine.className = 'tmx-cell-activity';
    cellContent.appendChild(scoreLine);
  }
  if (isLive) scoreLine.prepend(createLiveTag(display.lastReportedAt));
  if (crowdBadge) scoreLine.prepend(crowdBadge);
}

export function renderGridView(
  container: HTMLElement,
  scheduledDate: string,
  options?: {
    headerActions?: HTMLElement[];
    footerControls?: HTMLElement[];
    titleLeadingActions?: HTMLElement[];
    titleSlot?: HTMLElement;
    activeStripVisible?: boolean;
    /** Whether the sidebar (catalog / Scheduled panel) starts expanded. */
    catalogVisible?: boolean;
    bulkMode?: boolean;
    onBulkModeChange?: (enabled: boolean) => void;
    onClearSchedule?: (target: HTMLElement) => void;
    planContext?: { scenarioId: string; tournamentId: string } | null;
  },
): void {
  // Current crowd state for today's schedule now, not on the next poll tick (see createMatchUpsTable).
  if (scheduledDate === todayIso()) void refreshTournamentCrowdActivity();
  syncVisibilityDate(scheduledDate);
  currentDate = scheduledDate;
  sidebarVisible = options?.catalogVisible ?? true;
  currentCatalogPlacement = readCatalogPlacement();
  sidebarTab = null;
  planContext = options?.planContext ?? null;
  if (planContext) ensurePlanModeStyles();
  actionBarContainer = container;
  clearStaleDrawBanner();
  destroyVisibilityTip();

  // Holds the action bar's live updater so refresh() can re-render the issues
  // cluster in place after a schedule change. Assigned once the bar is built.
  let gridActionBar: GridActionBar | null = null;

  // Late-binding refresh: grid cells reference this via closure, but grid is built
  // before activeControl exists. The wrapper defers to the real refresh once ready.
  function refresh(): void {
    if (!activeControl || !grid) return;
    const control = activeControl;
    grid.rebuild(currentDate);
    const freshIssues = buildIssues(currentDate);
    // One store notification for the three pushes. Each write notified on its own (four with the
    // selection re-point), and every notification re-rendered the Inspector, which grades the
    // selected matchUp's readiness, rest and timing through the engine, plus the issues and dates.
    control.batch(() => {
      control.setMatchUpCatalog(buildCatalog(currentDate, { ordered: true }));
      control.setScheduleDates(buildScheduleDates(currentDate));
      control.setIssues(freshIssues);
    });
    // Surface new/cleared conflicts (e.g. a drag that puts court times out of
    // order) in the action bar's issues button without rebuilding the bar.
    gridActionBar?.setIssues(freshIssues);
    gridActionBar?.setTimingAvailable(hasCallTimingData());
    // The venue-frame pill is removed by its own action — setting the zone from
    // the notice's modal makes the notice obsolete, so it has to be re-evaluated
    // on the same refresh that re-frames the clocks.
    gridActionBar?.setVenueFrame();
    refreshActiveStrip(currentDate);
  }
  currentRefresh = refresh;

  // The Inspector's schedule actions dispatch through here rather than calling
  // `mutationRequest` themselves — `executeMethods` is what honours plan mode,
  // bulk mode and the deleted-draw check. See `scheduleMutationControl`.
  registerScheduleMutationControl({ execute: (methods) => executeMethods(methods, refresh) });

  const gridCallbacks: GridCallbacks = { onRefresh: refresh, executeMethods };

  const catalog = buildCatalog(scheduledDate, { ordered: true });
  const scheduleDates = buildScheduleDates(scheduledDate);
  const grid = buildInteractiveGrid(scheduledDate, gridCallbacks);
  const issues = buildIssues(scheduledDate);

  // ── Active Strip: one-row court summary above the grid ──
  activeStrip = buildActiveStripPanel(
    {
      onMatchUpDrop: (payload, target, event) => {
        handleActiveStripDrop(payload, target, refresh, event);
      },
    },
    {
      cellHeight: `${STRIP_CELL_HEIGHT_PX}px`,
      // Small label in the leading spacer cell.
      spacerLabel: t('schedule.now'),
      renderCell: (matchUp) => {
        const cellData = matchUp.payload as any;
        if (!cellData) return null;
        // `payload` already carries any live score (buildActiveStripData), so the cell shows it with LIVE.
        // The strip draws the grid's layout in its compact form: the strip's own badge states the status.
        stripCellConfig ??= getScheduleCellConfig(latestCellLayout, true);
        const cell = buildScheduleGridCell(scheduleDisplayCell(cellData), stripCellConfig);
        // The strip is where the call-to-court gesture happens, so the check-in state has to be
        // legible HERE and not only back on the catalog card. Never gated by the prompt mode:
        // `off` means "do not interrupt me", not "show me nothing".
        const badge = renderCheckInBadge(matchUp.matchUpId);
        if (badge) cell.appendChild(badge);
        const crowdBadge = createCrowdBadgeFor(matchUp.matchUpId);
        if (crowdBadge) cell.appendChild(crowdBadge);
        if (cellData.liveTracked) highlightLiveChange(cell, cellData.liveChangedAt);
        if (cellData.lastReportedAt) cell.dataset.lastReportedAt = cellData.lastReportedAt;
        return cell;
      },
    },
  );
  attachStripDropAffordance(activeStrip.element);

  // Wrap strip + grid in a single scroll container so they pan horizontally as
  // one. The grid root's own overflow:auto is overridden — only the wrapper
  // scrolls, ensuring the strip's columns stay aligned with the grid below.
  // The strip is sticky-pinned so it stays visible while the grid scrolls
  // vertically. Grid column headers reference --strip-offset to stick BELOW
  // the strip rather than overlapping it; the offset toggles to 0 when the
  // strip is hidden.
  const gridWrapper = document.createElement('div');
  // overscroll-behavior: a swipe that reaches the grid's edge stops there, instead of scrolling the page or
  // starting the browser's back/forward swipe.
  gridWrapper.style.cssText =
    'display: flex; flex-direction: column; height: 100%; min-height: 0; overflow: auto; overscroll-behavior: contain;';
  // +2 accounts for the strip's bottom accent rule.
  gridWrapper.style.setProperty('--strip-offset', `${STRIP_CELL_HEIGHT_PX + 2}px`);
  activeStrip.element.style.position = 'sticky';
  activeStrip.element.style.top = '0';
  activeStrip.element.style.zIndex = '3';
  activeStrip.element.style.flexShrink = '0';
  gridWrapper.appendChild(activeStrip.element);
  grid.element.style.overflow = 'visible';
  grid.element.style.flex = '1';
  grid.element.style.minHeight = '0';
  gridWrapper.appendChild(grid.element);

  const config: SchedulePageConfig = {
    matchUpCatalog: catalog,
    scheduleDates,
    issues,
    courtGridElement: gridWrapper,
    // Built here rather than by each caller: three entry points (schedulingTab, planView,
    // profileView) thread headerActions, and the prompt mode belongs to the schedule surface itself
    // rather than to any one of them.
    headerActions: [buildCheckInModeToggle(), ...(options?.headerActions ?? [])],
    titleLeadingActions: options?.titleLeadingActions,
    titleSlot: options?.titleSlot,
    // Seed the store with the persisted visibility so the very first click
    // dispatches a real state change (default-true store + false-localStorage
    // otherwise causes a no-op on first toggle).
    activeStripVisible: options?.activeStripVisible ?? true,
    // Same reason as activeStripVisible: seed from localStorage so the first
    // click on the toggle dispatches a real change rather than a no-op against
    // the store's default-true.
    inspectorVisible: readInspectorVisible(),
    // Consumer-supplied Inspector detail: rest + readiness for the selected
    // matchUp. A render hook rather than an external append — the Inspector rebuilds its
    // body on every store tick and would wipe anything appended from outside.
    renderInspectorExtra: (matchUp, state) => renderInspectorSections(matchUp, state.selectedDate),
    // The rest and check-in headlines go on the card itself: the "which do I call
    // next" decision is made while scanning the catalog, before any card is selected
    // and before the drag starts, so the Inspector is one interaction too late.
    // Rest asks whether they are fit to be called, check-in whether they are here.
    renderCardExtra: (matchUp) => (catalogOnScreen() ? renderCardBadges(matchUp.matchUpId, currentDate) : null),
    // Hovering a card lights up what it is waiting on, wherever the page draws
    // it. The question a red scheduled time raises is "waiting on WHICH match",
    // and pointing at the grid answers it faster than a sentence can.
    relatedMatchUpIds: (matchUp) => relatedFor(matchUp.matchUpId, currentDate),
    // The store owns `selectedDate`, which the Inspector reads; `currentDate` is
    // what every other surface here reads. They must never name different days —
    // rest computed against day one while the card beside it computed against
    // today is the failure this closes. TMX collapses the component's own date
    // strip, so this fires only if that panel is ever surfaced; wiring it anyway
    // is what makes "one viewed date" a property of the page rather than of the
    // current layout.
    onDateSelected: (date: string) => {
      if (!date || date === currentDate) return;
      currentDate = date;
      refresh();
    },
    // Restore catalog filter state captured from a previous mount within
    // this tournament session. Cleared on tournament load (see loadTournament).
    initialCatalogState: context.scheduleCatalogState,
    hideLeft: true,
    catalogSide: 'left',
    catalogPlacement: currentCatalogPlacement,
    inspectorPlacement: readInspectorPlacement(),
    inspectorGeometry: readInspectorGeometry(),
    onInspectorGeometryChange: writeInspectorGeometry,
    onInspectorPlacementChange: writeInspectorPlacement,
    scheduledBehavior: 'dim',
    schedulingMode: 'immediate',

    onMatchUpDrop: (payload, event) => {
      // Walk up from event.target to find the grid cell with data attributes
      let target = event.target as HTMLElement | null;
      while (target && !target.getAttribute(DATA_COURT_ID)) {
        target = target.parentElement;
      }

      const courtId = target?.getAttribute(DATA_COURT_ID);
      const venueId = target?.getAttribute(DATA_VENUE_ID);
      const courtOrder = target?.getAttribute(DATA_COURT_ORDER);

      if (!courtId || !venueId || !courtOrder) return;
      // A court not in use takes no drops; refuse before any confirmation is shown for it.
      if (refuseDisabledCourt(courtId, currentDate)) return;

      const existingMatchUpId = target?.getAttribute(DATA_MATCHUP_ID);
      const existingDrawId = target?.getAttribute(DATA_DRAW_ID);

      const applyDrop = (overrideScheduleLock?: boolean) => {
        const methods = buildGridDropMethods({
          payload: payload as unknown as GridDropPayload,
          target: {
            courtId,
            venueId,
            courtOrder: Number.parseInt(courtOrder, 10),
            scheduledTime: target?.getAttribute(DATA_SCHEDULED_TIME) ?? undefined,
          },
          occupant: existingMatchUpId ? { matchUpId: existingMatchUpId, drawId: existingDrawId ?? undefined } : null,
          scheduledDate: currentDate,
          overrideScheduleLock,
        });

        if (methods.length) executeMethods(methods, refresh);
      };

      // A drop can move TWO matchUps — the dragged one and the occupant it
      // displaces or swaps with — so both are checked before asking. Warn, then
      // allow: the factory refuses the write without the override, and the lock
      // survives the move either way.
      const { matchUps: liveMatchUps } = getCachedAllMatchUps();
      const byId = (id?: string | null) => (liveMatchUps || []).find((m: any) => m.matchUpId === id);
      const lockedIds = lockedInDrop({
        dragged: byId((payload as unknown as GridDropPayload)?.matchUp?.matchUpId),
        occupant: byId(existingMatchUpId),
      });

      if (lockedIds.length) {
        confirmModal({
          title: t('schedule.lockedMoveTitle'),
          query: t('schedule.lockedMoveConfirm'),
          okIntent: INTENT_WARNING,
          okAction: () => applyDrop(true),
          cancelAction: undefined,
        });
        return;
      }

      applyDrop();
    },

    onMatchUpRemove: (matchUpId) => {
      // Find the matchUp's drawId from the catalog
      const catalog = buildCatalog(currentDate);
      const item = catalog.find((m) => m.matchUpId === matchUpId);

      const methods = [
        {
          method: ADD_MATCHUP_SCHEDULE_ITEMS,
          params: {
            matchUpId,
            drawId: item?.drawId ?? '',
            schedule: { scheduledTime: '', scheduledDate: '', courtOrder: '', venueId: '', courtId: '' },
            removePriorValues: true,
          },
        },
        // Explicit unschedule — clear any prior active-strip "called" stamp.
        {
          method: SET_MATCHUP_CALLED_AT,
          params: { matchUpId, drawId: item?.drawId ?? '', calledAt: null },
        },
      ];

      // Un-start a called/started-but-unscored match: an off-court matchUp must
      // not remain IN_PROGRESS (two live matches in one column is impossible).
      methods.push(...buildUnstartOnRemoveMethods(matchUpId, item?.drawId ?? ''));

      executeMethods(methods, refresh);
    },

    // Reordering a time block in the catalog (time grouping only) writes each changed `timeOrder` and
    // pushes a fresh catalog through the refresh: the catalog never reorders its own cards. Through
    // `executeMethods`, so bulk mode stages it like any other schedule change. Not offered in Plan
    // mode: a scenario placement holds a matchUp's whole schedule, and a `{ timeOrder }`-only write
    // folded into it would erase the planned time and court.
    onCatalogReorder: planContext ? undefined : (change) => writeCatalogReorder(change, refresh),

    onMatchUpSelected: () => {
      // Selection is store-local: the Inspector reads `state.selectedMatchUp`
      // and re-renders itself. Nothing global to update — the hook stays so a
      // future consumer (deep link, cross-panel highlight) has a seam.
    },
  };

  // Mount the schedule page inside a flex-column wrapper so a bottom
  // action bar (Issues / Bulk mode / Clear) can sit below the panel —
  // mirrors the profile view's action-bar pattern. Without the wrapper,
  // #schedule2Container is plain block layout and the bar would push
  // outside the fixed-height viewport.
  const panelWrapper = document.createElement('div');
  panelWrapper.style.cssText = 'display: flex; flex-direction: column; height: 100%; overflow: hidden;';
  container.appendChild(panelWrapper);
  liveFeedHost = panelWrapper;

  const panelArea = document.createElement('div');
  panelArea.style.cssText = 'flex: 1; min-height: 0; overflow: hidden;';
  panelWrapper.appendChild(panelArea);

  const presentationActions = document.createElement('div');
  presentationActions.className = 'tmx-schedule-presentation';
  const catalogPlacement = buildPlacementSelect(
    t('schedule.presentation.catalogPlacement'),
    [
      ['left', t('schedule.presentation.catalogLeft')],
      ['bottom', t('schedule.presentation.catalogBottom')],
    ],
    currentCatalogPlacement,
  );
  catalogPlacement.addEventListener('change', () => {
    const placement = catalogPlacement.value === 'bottom' ? 'bottom' : 'left';
    currentCatalogPlacement = placement;
    writeCatalogPlacement(placement);
    activeControl?.setCatalogPlacement(placement);
    syncCatalogToolbar?.();
    resetCatalogDockHeight();
    holdDock();
    layoutTip.hide();
  });
  const inspectorPlacement = buildPlacementSelect(
    t('schedule.presentation.inspectorPlacement'),
    [
      ['docked', t('schedule.presentation.inspectorDocked')],
      ['floating', t('schedule.presentation.inspectorFloating')],
    ],
    readInspectorPlacement(),
  );
  inspectorPlacement.addEventListener('change', () => {
    const placement = inspectorPlacement.value === 'floating' ? 'floating' : 'docked';
    activeControl?.setInspectorPlacement(placement);
    layoutTip.hide();
  });
  const priorPlacementChange = config.onInspectorPlacementChange;
  config.onInspectorPlacementChange = (placement) => {
    priorPlacementChange?.(placement);
    inspectorPlacement.value = placement;
  };
  const showInspector = document.createElement('button');
  showInspector.type = 'button';
  showInspector.dataset.gridInspectorToggle = 'true';
  showInspector.style.cssText = TOGGLE_BTN_BASE_STYLE;
  showInspector.innerHTML =
    '<svg width="13" height="13" viewBox="0 0 24 24" fill="none" stroke="currentColor" stroke-width="2" stroke-linecap="round" stroke-linejoin="round" aria-hidden="true"><rect x="3" y="3" width="18" height="18" rx="2"/><line x1="3" y1="15" x2="21" y2="15"/></svg>';
  const syncInspectorToggle = (visible: boolean) => {
    applyToggleState(showInspector, visible, t('schedule.inspector.hide'), t('schedule.inspector.show'));
    showInspector.setAttribute(ARIA_LABEL, showInspector.title);
  };
  showInspector.addEventListener('click', () => activeControl?.toggleInspector());
  presentationActions.append(catalogPlacement, inspectorPlacement);
  const layoutButton = document.createElement('button');
  layoutButton.type = 'button';
  layoutButton.style.cssText = TOGGLE_BTN_BASE_STYLE + '; background: transparent; color: var(--tmx-accent-blue)';
  layoutButton.innerHTML =
    '<i class="fa-solid fa-table-cells-large" style="font-size: 0.75rem;" aria-hidden="true"></i>';
  layoutButton.title = t('schedule.presentation.layoutLabel');
  layoutButton.setAttribute(ARIA_LABEL, t('schedule.presentation.layoutLabel'));
  const layoutTip = tippy(layoutButton, {
    content: presentationActions,
    interactive: true,
    trigger: 'click',
    placement: PLACEMENT_BOTTOM_START,
    appendTo: () => document.body,
  });
  disposePresentationActions = () => layoutTip.destroy();
  config.titleLeadingActions = [...[config.titleLeadingActions ?? []].flat(), layoutButton];
  activeControl = createSchedulePage(config, panelArea);
  activeControl.setCatalogVisible(sidebarVisible);
  let inspectorShown = activeControl.inspectorVisible;
  activeControl.getStore().subscribe((state) => {
    if (state.inspectorVisible === inspectorShown) return;
    inspectorShown = state.inspectorVisible;
    writeInspectorVisible(inspectorShown);
    syncInspectorToggle(inspectorShown);
  });
  syncInspectorToggle(inspectorShown);

  // Action bar — always rendered; it owns the min-width stepper even when
  // there are no issues / no bulk toggle / no clear menu. The provider
  // permission check inside buildGridActionBar decides whether the bulk
  // toggle appears.
  const actionBar = buildGridActionBar({
    issues,
    bulkMode: options?.bulkMode ?? false,
    // In a fixed layout the stepper starts from that layout's floor, so every step it offers does something.
    minCourtWidth: cellLayouts.layoutMinCourtWidth(latestCellLayout, readUserMinCourtWidth()),
    minCourtWidthFloor: cellLayouts.layoutMinCourtWidth(latestCellLayout, 0),
    footerControls: options?.footerControls,
    onMinCourtWidthChange: (width) => {
      writeUserMinCourtWidth(width);
      refresh();
    },
    cellLayout: cellLayouts.readUserCellLayout(),
    onCellLayoutChange: (choice) => {
      cellLayouts.writeUserCellLayout(choice);
      // The redraw resolves the new layout; the stepper then takes that layout's floor.
      refresh();
      gridActionBar?.setMinCourtWidth(
        cellLayouts.layoutMinCourtWidth(latestCellLayout, readUserMinCourtWidth()),
        cellLayouts.layoutMinCourtWidth(latestCellLayout, 0),
      );
    },
    onBulkModeChange: options?.onBulkModeChange ?? (() => undefined),
    onClearSchedule: options?.onClearSchedule,
    warningBarsVisible: readGridWarningBars(),
    // `grid.rebuild` rather than `refresh()`: refresh re-renders the issues cluster,
    // which destroys the popover the operator just clicked in. Re-annotating the cells
    // is the whole of the change, and it leaves the list open beside the grid it is
    // explaining. The issue SET is unchanged either way — this hides decoration, not
    // issues — so nothing in the popover goes stale.
    onWarningBarsChange: (visible: boolean) => {
      writeGridWarningBars(visible);
      grid?.rebuild(currentDate);
    },
    // Bulk pin/unpin for the viewed date. Refreshes rather than mutating cells
    // in place: a lock changes the affordance on every affected cell.
    onScheduleLock: (target: HTMLElement) =>
      openScheduleLockMenu({ target, scheduledDate: currentDate, onLocksChanged: refresh }),
    timingAvailable: hasCallTimingData(),
    onOpenTimingReport: openTimingVarianceReport,
    onOpenCourtTiming: () => openCourtTiming(),
    datePublished: isOrderOfPlayDatePublished(currentDate, getOrderOfPlayPublishState()),
    onTogglePublish: () => confirmTogglePublish(),
    // Setting the venue zone re-frames every clock on the page, so redraw.
    onVenueTimeZoneSet: refresh,
  });
  gridActionBar = actionBar;

  // Confirm + apply publish/unpublish of the viewed date's order of play,
  // reusing the same mutation path as the publishing tab. On success the footer
  // pill updates in place; the date selector refreshes via its own
  // onMutationApplied subscription.
  function confirmTogglePublish(): void {
    const publishState = getOrderOfPlayPublishState();
    const fullRange = plainDateRange(
      getCachedCompetitionDateRange().startDate ?? '',
      getCachedCompetitionDateRange().endDate ?? '',
    );
    const { methods, willPublish } = buildOrderOfPlayDateToggleMethods(currentDate, fullRange, publishState);
    const label = formatDateLabel(currentDate);
    confirmModal({
      title: willPublish ? 'Publish order of play' : 'Unpublish order of play',
      query: willPublish
        ? `Publish the order of play for ${label}? It will become visible to the public.`
        : `Unpublish the order of play for ${label}? It will no longer be visible to the public.`,
      okIntent: willPublish ? INTENT_SUCCESS : INTENT_WARNING,
      okAction: () => {
        mutationRequest({
          methods,
          callback: (result: any) => {
            if (result?.error) {
              scheduleToast({ message: t('gridView.publishFailed'), intent: INTENT_DANGER });
              return;
            }
            actionBar.setDatePublished(willPublish);
            scheduleToast({
              message: willPublish ? `Order of play published for ${label}` : `Order of play unpublished for ${label}`,
              intent: willPublish ? INTENT_SUCCESS : INTENT_WARNING,
            });
          },
        });
      },
    });
  }
  panelWrapper.appendChild(actionBar.element);

  // Wire the strip's visibility toggle through the schedule page store, and
  // push the initial data snapshot now that the activeControl exists. We also
  // sync the --strip-offset CSS var on the wrapper so the grid's sticky column
  // headers stick BELOW the strip when it's visible, and at top:0 when hidden.
  // Measured, not assumed: a fixed-layout strip cell is taller than the classic one, and both grow
  // with the font size setting.
  //
  // The height comes from the ResizeObserver's entry, never from reading `offsetHeight` here: the store emits
  // after every mutation, right after the DOM was changed, and that read forced a synchronous layout of the whole
  // grid on each one (about a tenth of a Call to court's main-thread time on the Boca-sized grid, 2026-12-13).
  const stripElement = activeStrip.element;
  let stripHeight = 0;
  let stripVisible = false;
  const syncStripOffset = () => {
    // before the observer's first measurement, the classic cell's height stands in
    const height = stripHeight || STRIP_CELL_HEIGHT_PX + 2;
    gridWrapper.style.setProperty('--strip-offset', stripVisible ? `${height}px` : '0px');
  };
  stripHeightObserver?.disconnect();
  stripHeightObserver = new ResizeObserver((entries) => {
    // rounded as offsetHeight is, so the headers land on the same whole pixel they always did
    stripHeight = Math.round(entries.at(-1)?.borderBoxSize?.[0]?.blockSize ?? 0);
    syncStripOffset();
  });
  stripHeightObserver.observe(stripElement);
  // The "Now" strip is only meaningful today — force it hidden on any other date,
  // regardless of the user's visibility preference.
  const applyStripVisibility = (nextState: any) => {
    stripVisible = !!nextState.activeStripVisible && scheduledDate === todayIso();
    activeStrip?.update({ ...nextState, activeStripVisible: stripVisible });
    syncStripOffset();
  };
  activeStripUnsubscribe = activeControl.getStore().subscribe((nextState) => {
    applyStripVisibility(nextState);
  });

  // Capture catalog filter changes into context so they survive tab navigation
  // within the same tournament. Cleared on tournament load (see loadTournament
  // in tournamentDisplay.ts). Stored as a fresh object reference on every
  // change so the next renderGridView seeds from the latest snapshot.
  catalogStateUnsubscribe = activeControl.getStore().subscribe((nextState) => {
    context.scheduleCatalogState = {
      catalogSearchQuery: nextState.catalogSearchQuery,
      catalogGroupBy: nextState.catalogGroupBy,
      catalogFilters: nextState.catalogFilters,
      showCompleted: nextState.showCompleted,
      showScheduled: nextState.showScheduled,
      catalogCollapsedGroups: nextState.catalogCollapsedGroups,
    };
  });
  const initialState = activeControl.getStore().getState();
  applyStripVisibility(initialState);
  refreshActiveStrip(currentDate);

  // Periodic refresh of just the courtBlocks portion so availability blocks
  // (PRACTICE / MAINTENANCE / etc.) appear and disappear with the clock.
  // 30s cadence trades a small re-render cost for ~30s worst-case lag.
  if (activeStripBlockTicker) clearInterval(activeStripBlockTicker);
  activeStripBlockTicker = setInterval(() => {
    if (!activeStrip) return;
    refreshActiveStrip(currentDate);
  }, 30000);
  activeStripClockUnsubscribe?.();
  activeStripClockUnsubscribe = onCompetitionClockChange(() => {
    if (activeStrip) refreshActiveStrip(currentDate);
  });

  // Strip cell clicks open the same popover as grid-cell clicks. The leading
  // spacer ("Now") opens the bulk Now-row popover. Delegated listener so both
  // survive the strip's render() rebuilds.
  activeStrip.element.addEventListener('click', (e) => {
    const spacer = (e.target as HTMLElement | null)?.closest('.spl-active-strip-spacer');
    if (spacer) {
      handleActiveStripNowClick(e as MouseEvent, buildNowRowContext(refresh));
      return;
    }
    const target = (e.target as HTMLElement | null)?.closest('.spl-active-strip-cell') as HTMLElement | null;
    if (!target) return;
    handleStripCellClick(e as MouseEvent, target, refresh);
  });
  makeSpacerInteractive(activeStrip.element);

  // ── Inject sidebar controls: collapse toggle + Unscheduled/Scheduled tabs ──
  injectSidebarControls(container, refresh, showInspector);

  syncLiveFeedNotice();
}

// ============================================================================
// Sidebar Controls (collapse + scheduled matchUp list)
// ============================================================================

function buildPlacementSelect(label: string, options: [string, string][], value: string): HTMLSelectElement {
  const select = document.createElement('select');
  select.setAttribute(ARIA_LABEL, label);
  for (const [optionValue, optionLabel] of options) {
    const option = document.createElement('option');
    option.value = optionValue;
    option.textContent = optionLabel;
    select.appendChild(option);
  }
  select.value = value;
  return select;
}

let syncCatalogToolbar: (() => void) | null = null;
/** The catalog region's dock: docked at the bottom it holds its tallest height (`catalogDockHeight.ts`). */
let catalogDock: HTMLElement | null = null;
function holdDock(): void {
  holdCatalogDockHeight(catalogDock, currentCatalogPlacement === 'bottom');
}
let disposePresentationActions: (() => void) | null = null;
let disposeCatalogPopover: (() => void) | null = null;
let disposeScheduledReorder: (() => void) | null = null;
let disposeScheduledLateness: (() => void) | null = null;

function injectSidebarControls(container: HTMLElement, refresh: () => void, showInspector: HTMLButtonElement): void {
  const layout = container.querySelector('.spl-layout') as HTMLElement;
  if (!layout) return;

  const sidebar = activeControl?.getCatalogRegion();
  if (!sidebar) return;

  const inspectorHeader = layout.querySelector('[data-panel="inspector"] > .sp-panel-header');
  const detachInspector = document.createElement('button');
  detachInspector.type = 'button';
  detachInspector.className = 'tb-editor-detach tmx-docked-inspector-detach';
  detachInspector.title = t('schedule.inspector.detach');
  detachInspector.setAttribute(ARIA_LABEL, t('schedule.inspector.detachInspector'));
  detachInspector.innerHTML =
    '<svg viewBox="0 0 16 16" width="14" height="14" aria-hidden="true" fill="none" stroke="currentColor" stroke-width="1.6" stroke-linecap="round" stroke-linejoin="round"><path d="M9 2h5v5M14 2L8 8"/><path d="M12 9.5V13a1 1 0 0 1-1 1H3a1 1 0 0 1-1-1V5a1 1 0 0 1 1-1h3.5"/></svg>';
  detachInspector.addEventListener('click', () => {
    activeControl?.setInspectorPlacement('floating');
    layout.querySelector<HTMLElement>('.spl-floating-header')?.focus();
  });

  const closeInspector = document.createElement('button');
  closeInspector.type = 'button';
  closeInspector.className = 'tmx-docked-inspector-close';
  closeInspector.textContent = '×';
  closeInspector.title = t('schedule.inspector.hide');
  closeInspector.setAttribute(ARIA_LABEL, closeInspector.title);
  closeInspector.addEventListener('click', () => {
    activeControl?.setInspectorVisible(false);
    showInspector.focus();
  });
  inspectorHeader?.append(detachInspector, closeInspector);

  // Build the Unscheduled / Scheduled tab switcher.
  const controlBar = document.createElement('div');
  controlBar.style.cssText =
    'display: flex; align-items: center; gap: 4px; padding: 6px 8px; flex-shrink: 0; border-bottom: 1px solid var(--sp-border, var(--tmx-border-primary));';

  const unschedTab = document.createElement('button');
  unschedTab.dataset.sidebarTab = 'unscheduled';
  const schedTab = document.createElement('button');
  schedTab.dataset.sidebarTab = 'scheduled';
  const tabStyle = (active: boolean) =>
    [
      FONT_SIZE_11,
      'padding: 3px 8px',
      'border-radius: 10px',
      'cursor: pointer',
      'border: 1px solid transparent',
      'white-space: nowrap',
      active
        ? 'background: var(--tmx-fill-accent); color: var(--chc-on-link); font-weight: 600;'
        : 'background: var(--sp-chip-bg); color: inherit;',
    ].join('; ');
  // Both Unscheduled and Scheduled tabs carry an inline (n) count badge —
  // populated on initial render and refreshed whenever the store ticks. The
  // badges give operators an at-a-glance hint of how much work remains on
  // each side without switching tabs. A tint of the tab's own text color reads
  // against both the active (accent) and inactive (chip) tab fills, in every palette.
  const badgeCss =
    'display: inline-block; font-size: 0.625rem; font-weight: 700; padding: 0 6px; border-radius: 9px; background: color-mix(in srgb, currentColor 20%, transparent); color: inherit; min-width: 16px; text-align: center;';

  unschedTab.textContent = t('schedule.unscheduled');
  unschedTab.appendChild(document.createTextNode(' '));
  const unschedBadge = document.createElement('span');
  unschedBadge.style.cssText = badgeCss;
  unschedBadge.textContent = '0';
  unschedTab.appendChild(unschedBadge);

  schedTab.textContent = t('schedule.scheduled');
  schedTab.appendChild(document.createTextNode(' '));
  const schedBadge = document.createElement('span');
  schedBadge.style.cssText = badgeCss;
  schedBadge.textContent = '0';
  schedTab.appendChild(schedBadge);

  controlBar.appendChild(unschedTab);
  controlBar.appendChild(schedTab);

  // "Collapse all" for whichever tab is showing (`catalogCollapseAll.ts`). Placed by `syncCatalogToolbar`.
  const collapseAll = createCollapseAllButton(() => {
    if (sidebarTab === 'scheduled') {
      const next = toggledCollapsedGroups(scheduledVisibleGroupKeys, scheduledCollapsedGroups);
      scheduledCollapsedGroups.clear();
      for (const key of next) scheduledCollapsedGroups.add(key);
      writeScheduledCollapsedGroups(scheduledGroupBy, scheduledCollapsedGroups);
      updateScheduledPanel();
      return;
    }
    const store = activeControl?.getStore();
    if (store) store.setAllCatalogGroupsCollapsed(!allCatalogGroupsCollapsed(store.getState()));
  });

  // Scheduled matchUp list container — same DOM layout as the unscheduled
  // catalog widget (header with title + filter icon, toolbar with search +
  // group-by select, body with grouped cards) so the two panels read as
  // sibling surfaces rather than two different designs.
  const scheduledPanel = document.createElement('div');
  scheduledPanel.dataset.sidebarPanel = 'scheduled';
  // `flex: 3` matches the unscheduled catalog panel's flex in the component's
  // sidebar layout, so the Inspector below it gets the identical share of the
  // sidebar on both tabs.
  scheduledPanel.style.cssText = 'display: none; flex: 3; min-height: 0; flex-direction: column;';

  let scheduledSearchQuery = readScheduledSearch();
  let scheduledGroupBy: MatchUpCatalogGroupBy = readScheduledGroupBy();
  let scheduledFilters: CatalogFilters = readScheduledFilters();
  let scheduledFilterTip: Instance | undefined;
  // Restored for this tournament visit, so leaving the schedule page and coming back keeps the
  // operator's collapsed groups (cleared on tournament load: `resetScheduledCatalogFilters`).
  const scheduledCollapsedGroups = new Set<string>(readScheduledCollapsedGroups(scheduledGroupBy));
  // What the panel last drew, for "collapse all" to act on and judge against.
  let scheduledVisibleGroupKeys: string[] = [];

  function syncCollapseAll(): void {
    if (sidebarTab === 'scheduled') {
      collapseAll.sync({
        allCollapsed: everyGroupCollapsed(scheduledVisibleGroupKeys, scheduledCollapsedGroups),
        groupCount: scheduledVisibleGroupKeys.length,
      });
      return;
    }
    const state = activeControl?.getStore().getState();
    if (!state) return;
    collapseAll.sync({ allCollapsed: allCatalogGroupsCollapsed(state), groupCount: visibleCatalogGroups(state).size });
  }

  // Header (title row with filter icon on the right, then a meta row below).
  // Mirrors the unscheduled catalog's `sp-panel-header > spl-catalog-title-row`
  // structure so the visual treatment matches without redeclaring styles.
  const scheduledHeader = document.createElement('div');
  scheduledHeader.className = 'sp-panel-header';
  const scheduledTitleRow = document.createElement('div');
  scheduledTitleRow.className = 'spl-catalog-title-row';
  const scheduledTitle = document.createElement('div');
  scheduledTitle.className = 'sp-panel-title';
  scheduledTitle.textContent = t('schedule.scheduledTitle');

  const scheduledFilterBtn = document.createElement('button');
  scheduledFilterBtn.className = 'spl-catalog-filter-btn';
  nameIconButton(scheduledFilterBtn, t('schedule.filterMatchUps'));
  scheduledFilterBtn.innerHTML =
    '<svg xmlns="http://www.w3.org/2000/svg" width="14" height="14" viewBox="0 0 24 24" fill="none" stroke="currentColor" stroke-width="2.5" stroke-linecap="round" stroke-linejoin="round"><polygon points="22 3 2 3 10 12.46 10 19 14 21 14 12.46 22 3"/></svg>';

  // Clear the listed cards (CA 2026-12-20): at the end of a day the matchUps still dated today but never placed on a
  // court go back to Unscheduled. It acts on what the search and filters list, so one event's leftovers can go alone.
  const scheduledClearBtn = document.createElement('button');
  scheduledClearBtn.type = 'button';
  scheduledClearBtn.className = 'tmx-scheduled-clear-btn';
  scheduledClearBtn.dataset.scheduledClear = 'true';
  scheduledClearBtn.title = t('clearSchedule.listedTip');
  scheduledClearBtn.setAttribute(ARIA_LABEL, t('clearSchedule.listedTip'));
  scheduledClearBtn.innerHTML = '<i class="fa-solid fa-eraser" aria-hidden="true"></i>';
  scheduledClearBtn.addEventListener('click', () => {
    if (bulkMode) {
      scheduleToast({ message: t('clearSchedule.exitBulkMode'), intent: 'is-info' });
      return;
    }
    openClearListedUnplaced({ scheduledDate: currentDate, listedIds: new Set(scheduledListedIds), onCleared: refresh });
  });

  scheduledTitleRow.appendChild(scheduledTitle);
  scheduledTitleRow.appendChild(scheduledClearBtn);
  scheduledTitleRow.appendChild(scheduledFilterBtn);

  const scheduledMeta = document.createElement('div');
  scheduledMeta.className = 'sp-panel-meta';

  scheduledHeader.appendChild(scheduledTitleRow);
  scheduledHeader.appendChild(scheduledMeta);
  scheduledPanel.appendChild(scheduledHeader);

  // Toolbar — search + group-by select (no filter button; filter lives in the
  // header row above, matching the unscheduled catalog).
  const scheduledToolbar = document.createElement('div');
  scheduledToolbar.className = 'sp-catalog-toolbar';

  const scheduledSearchInput = document.createElement('input');
  scheduledSearchInput.type = 'text';
  scheduledSearchInput.className = 'sp-input';
  scheduledSearchInput.placeholder = t('schedule.searchScheduledMatchUps');
  scheduledSearchInput.value = scheduledSearchQuery;
  scheduledSearchInput.addEventListener('input', () => {
    scheduledSearchQuery = scheduledSearchInput.value;
    writeScheduledSearch(scheduledSearchQuery);
    shareSearch(scheduledSearchQuery);
    updateScheduledPanel();
  });

  const scheduledSearchWrap = wrapSearchWithClear(scheduledSearchInput, () => {
    scheduledSearchInput.value = '';
    scheduledSearchQuery = '';
    writeScheduledSearch('');
    shareSearch('');
    scheduledSearchInput.focus();
    updateScheduledPanel();
  });

  // One search across both tabs (CA 2026-11-22): an operator looking for a matchUp switches tabs to look on the other
  // side, and two fields holding different queries hid it. The Unscheduled query lives in the component's store, the
  // Scheduled one here; each change is handed to the other, and an equal value ends the exchange.
  function shareSearch(query: string): void {
    const store = activeControl?.getStore();
    if (store && store.getState().catalogSearchQuery !== query) store.setCatalogSearch(query);
  }
  function adoptSearch(query: string): void {
    if (query === scheduledSearchQuery) return;
    scheduledSearchQuery = query;
    scheduledSearchInput.value = query;
    syncClearVisibility(scheduledSearchWrap);
    writeScheduledSearch(query);
    if (sidebarTab === 'scheduled') updateScheduledPanel();
  }

  const scheduledGroupSelect = document.createElement('select');
  scheduledGroupSelect.className = 'sp-select';
  for (const [val, label] of [
    ['time', t('schedule.groupBy.time')],
    ['event', t('schedule.groupBy.event')],
    ['draw', t('schedule.groupBy.draw')],
    ['round', t('schedule.groupBy.round')],
    ['structure', t('schedule.groupBy.structure')],
    ['status', t('schedule.groupBy.status')],
  ] as const) {
    const opt = document.createElement('option');
    opt.value = val;
    opt.textContent = label;
    if (val === scheduledGroupBy) opt.selected = true;
    scheduledGroupSelect.appendChild(opt);
  }
  scheduledGroupSelect.addEventListener('change', () => {
    scheduledGroupBy = scheduledGroupSelect.value as MatchUpCatalogGroupBy;
    writeScheduledGroupBy(scheduledGroupBy);
    // Group identity changes when the grouping mode changes; clear the
    // collapsed-groups set so the new grouping doesn't start half-collapsed
    // based on stale keys from the previous mode.
    scheduledCollapsedGroups.clear();
    writeScheduledCollapsedGroups(scheduledGroupBy, scheduledCollapsedGroups);
    updateScheduledPanel();
  });

  scheduledToolbar.appendChild(scheduledSearchWrap);
  scheduledToolbar.appendChild(scheduledGroupSelect);
  scheduledPanel.appendChild(scheduledToolbar);

  // Cards container — re-populated each `updateScheduledPanel` call.
  const scheduledCardsContainer = document.createElement('div');
  scheduledCardsContainer.className = 'sp-catalog';
  for (const [label, direction] of [
    [t('schedule.presentation.previousCards'), -1],
    [t('schedule.presentation.nextCards'), 1],
  ] as const) {
    const button = document.createElement('button');
    button.type = 'button';
    button.className = 'spl-catalog-scroll';
    button.textContent = direction < 0 ? '◀' : '▶';
    button.setAttribute(ARIA_LABEL, label);
    button.addEventListener('click', () =>
      scheduledCardsContainer.scrollBy({
        left: direction * Math.max(280, scheduledCardsContainer.clientWidth * 0.8),
        behavior: 'smooth',
      }),
    );
    scheduledToolbar.appendChild(button);
  }
  scheduledCardsContainer.style.cssText = 'flex: 1; min-height: 0;';
  scheduledPanel.appendChild(scheduledCardsContainer);

  // Reorder within a time block (time grouping; drag, or Alt+ArrowUp/Down). Attached once: each rebuild
  // re-enables the new cards. Renumbering reads the date's FULL catalog, because a time block also holds
  // matchUps already on a court, which this panel does not list. Not offered in Plan mode (see
  // `writeCatalogReorder`).
  const scheduledReorder = attachCatalogReorder(scheduledCardsContainer, {
    catalog: () => buildCatalog(currentDate),
    onReorder: (change) => writeCatalogReorder(change, refresh),
  });
  disposeScheduledReorder?.();
  disposeScheduledReorder = () => scheduledReorder.destroy();
  /** Only a card in a real time block, while the panel is grouped by time, outside Plan mode. */
  function enableScheduledReorder(card: HTMLElement, item: CatalogMatchUpItem): void {
    if (planContext || scheduledGroupBy !== 'time' || !item.scheduledTime) return;
    scheduledReorder.enable(card, item);
  }

  function isAnyScheduledFilterActive(): boolean {
    return !!(
      scheduledFilters.eventType ||
      scheduledFilters.eventName ||
      scheduledFilters.drawName ||
      scheduledFilters.gender ||
      scheduledFilters.roundName
    );
  }

  function updateScheduledFilterBadge(): void {
    scheduledFilterBtn.classList.toggle('active', isAnyScheduledFilterActive());
  }
  updateScheduledFilterBadge();

  disposeCatalogPopover = () => destroyScheduledFilterTip();

  function destroyScheduledFilterTip(): void {
    if (scheduledFilterTip) {
      scheduledFilterTip.destroy();
      scheduledFilterTip = undefined;
    }
  }

  function clearScheduledFilters(): void {
    scheduledFilters = {};
    scheduledSearchQuery = '';
    scheduledSearchInput.value = '';
    syncClearVisibility(scheduledSearchWrap);
    writeScheduledFilters(scheduledFilters);
    writeScheduledSearch('');
    shareSearch('');
    updateScheduledFilterBadge();
    updateScheduledPanel();
  }

  function reconcileScheduledSelections(): void {
    const items = listScheduledOrphans(currentDate).map((m) => scheduledMatchUpToCatalogItem(m));
    const retained = reconcileScheduledFilters(scheduledFilters, items);
    if (JSON.stringify(retained) === JSON.stringify(scheduledFilters)) return undefined;
    scheduledFilters = retained;
    writeScheduledFilters(scheduledFilters);
    updateScheduledFilterBadge();
    destroyScheduledFilterTip();
  }

  function buildScheduledFilterPopover(): HTMLElement {
    // Build option lists from the unfiltered catalog source for the current
    // date so the popover always offers every available value — filtering
    // by one dimension shouldn't shrink the choices on the others.
    const items = listScheduledOrphans(currentDate).map((m) => scheduledMatchUpToCatalogItem(m));

    const container = document.createElement('div');
    container.className = 'spl-filter-popover';

    const popoverHeader = document.createElement('div');
    popoverHeader.className = 'spl-filter-header';

    const clearAll = document.createElement('button');
    clearAll.className = 'spl-filter-clear-btn';
    clearAll.textContent = t('schedule.filterClearAll');
    clearAll.addEventListener('click', (ev) => {
      ev.stopPropagation();
      clearScheduledFilters();
      destroyScheduledFilterTip();
    });
    popoverHeader.appendChild(clearAll);

    const closeBtn = document.createElement('button');
    closeBtn.type = 'button';
    closeBtn.className = 'spl-filter-close-btn';
    closeBtn.textContent = '×';
    nameIconButton(closeBtn, t(CLOSE_KEY));
    closeBtn.addEventListener('click', (ev) => {
      ev.stopPropagation();
      destroyScheduledFilterTip();
    });
    popoverHeader.appendChild(closeBtn);

    container.appendChild(popoverHeader);

    for (const section of scheduledFilterSections(items, scheduledFilters)) {
      const label = document.createElement('label');
      label.className = 'spl-filter-label';
      label.textContent = t(section.labelKey);
      container.appendChild(label);

      const select = document.createElement('select');
      select.className = 'spl-filter-select';

      const allOpt = document.createElement('option');
      allOpt.value = '';
      allOpt.textContent = t(section.labelKey);
      select.appendChild(allOpt);

      for (const val of section.values) {
        const opt = document.createElement('option');
        opt.value = val;
        opt.textContent = val;
        select.appendChild(opt);
      }

      select.value = scheduledFilters[section.key] ?? '';

      const syncHighlight = () => {
        const filtering = select.value !== '';
        select.classList.toggle(FILTER_HIGHLIGHT_CLASS, filtering);
        label.classList.toggle(FILTER_HIGHLIGHT_CLASS, filtering);
      };
      syncHighlight();

      select.addEventListener('change', () => {
        scheduledFilters = { ...scheduledFilters, [section.key]: select.value || undefined };
        writeScheduledFilters(scheduledFilters);
        updateScheduledFilterBadge();
        syncHighlight();
        updateScheduledPanel();
      });

      container.appendChild(select);
    }

    // "Show completed" toggle — always rendered so the popover has at
    // least one functional control. Without it, dates where every orphan
    // is completed (e.g. the morning after a finished day whose courts
    // were cleared) produced an empty Clear All / × husk. Writes to the
    // shared store flag so this and the Unscheduled-side toggle stay in
    // lockstep — one mental model, one switch.
    const toggleRow = document.createElement('label');
    toggleRow.className = 'spl-filter-toggle';
    const showCompletedCheckbox = document.createElement('input');
    showCompletedCheckbox.type = 'checkbox';
    showCompletedCheckbox.checked = activeControl?.getStore().getState().showCompleted ?? false;
    showCompletedCheckbox.addEventListener('change', () => {
      activeControl?.getStore().setShowCompleted(showCompletedCheckbox.checked);
    });
    toggleRow.appendChild(showCompletedCheckbox);
    toggleRow.appendChild(document.createTextNode(` ${t('schedule.showCompleted')}`));
    container.appendChild(toggleRow);

    return container;
  }

  scheduledFilterBtn.addEventListener('click', () => {
    const reclick = isReclick(scheduledFilterTip);
    destroyScheduledFilterTip();
    if (reclick) return;
    scheduledFilterTip = tippy(scheduledFilterBtn, {
      content: buildScheduledFilterPopover(),
      placement: currentCatalogPlacement === 'bottom' ? 'top-start' : PLACEMENT_BOTTOM_START,
      interactive: true,
      trigger: 'manual',
      appendTo: () => document.body,
      onClickOutside: () => destroyScheduledFilterTip(),
      theme: '',
    });
    scheduledFilterTip.show();
  });

  const catalogContent = Array.from(sidebar.children);
  sidebar.prepend(controlBar);
  sidebar.appendChild(scheduledPanel);
  controlBar.classList.add('tmx-catalog-control-strip');
  const catalogPanel = sidebar.querySelector<HTMLElement>('[data-panel="catalog"]')!;
  const catalogHeader = catalogPanel.querySelector<HTMLElement>('.sp-panel-header')!;
  const catalogToolbar = catalogPanel.querySelector<HTMLElement>('.sp-catalog-toolbar')!;
  const catalogFilter = catalogHeader.querySelector<HTMLElement>('.spl-catalog-filter-btn')!;
  const catalogFilterHome = catalogFilter.parentElement!;
  const scheduledFilterHome = scheduledFilterBtn.parentElement!;
  const tools = document.createElement('div');
  tools.className = 'tmx-catalog-tools';
  controlBar.appendChild(tools);
  syncCatalogToolbar = () => {
    const bottom = currentCatalogPlacement === 'bottom';
    if (bottom) {
      tools.append(catalogFilter, catalogToolbar, scheduledClearBtn, scheduledFilterBtn, scheduledToolbar);
      // In the strip: after the group-by select, before the ◀ ▶ card navigation, in the active toolbar.
      const activeToolbar = sidebarTab === 'scheduled' ? scheduledToolbar : catalogToolbar;
      activeToolbar.insertBefore(collapseAll.element, activeToolbar.querySelector('.spl-catalog-scroll'));
    } else {
      // Beside the sidebar: right-justified on the Unscheduled / Scheduled row.
      controlBar.appendChild(collapseAll.element);
      catalogPanel.insertBefore(catalogToolbar, catalogPanel.querySelector('.sp-catalog'));
      catalogFilterHome.appendChild(catalogFilter);
      scheduledPanel.insertBefore(scheduledToolbar, scheduledCardsContainer);
      scheduledFilterHome.append(scheduledClearBtn, scheduledFilterBtn);
    }
    collapseAll.element.after(showInspector);
    const scheduled = sidebarTab === 'scheduled';
    catalogToolbar.hidden = bottom && scheduled;
    catalogFilter.hidden = bottom && scheduled;
    scheduledToolbar.hidden = bottom && !scheduled;
    scheduledFilterBtn.hidden = bottom && !scheduled;
    scheduledClearBtn.hidden = bottom && !scheduled;
  };
  catalogDock = layout.querySelector<HTMLElement>(':scope > [data-panel="catalog-region"]');
  holdDock();

  // Default sidebar tab is resolved after the scheduled-orphan helpers are
  // declared (see `resolveInitialTab` below), so we can land on "Scheduled"
  // when the selected date already has scheduled-but-unplaced matchUps.
  let activeTab: SidebarTab = readSidebarTab();

  function getScheduledNotPlacedOnCourt(): any[] {
    // Honors the shared "Show completed" store flag so a completed matchUp
    // whose court was cleared (manual unschedule or upstream sync wiping
    // courtId while preserving scheduledDate/scheduledTime) has a surface
    // to be re-assigned from — without the toggle, it had nowhere to live.
    const showCompleted = activeControl?.getStore().getState().showCompleted ?? false;
    const all = listScheduledOrphans(currentDate);
    return shownByCompletedToggle(all, showCompleted, isCompletedStatus);
  }

  function updateBadge(): void {
    reconcileScheduledSelections();
    // Single factory pass; split into visible-count (respects the toggle)
    // and absolute-count (gates funnel visibility). The funnel is hidden
    // when there's nothing for the popover to act on even with the toggle
    // on — otherwise opening it surfaces an empty Clear All / × husk.
    const orphans = listScheduledOrphans(currentDate);
    const showCompleted = activeControl?.getStore().getState().showCompleted ?? false;
    const visibleCount = shownByCompletedToggle(orphans, showCompleted, isCompletedStatus).length;
    schedBadge.textContent = String(visibleCount);
    scheduledFilterBtn.style.display = orphans.length === 0 && !isAnyScheduledFilterActive() ? 'none' : '';
    // Unscheduled badge: the catalog's unscheduled items for the current date, through the same Show completed rule
    // as the catalog body. `buildCatalog` does not apply that toggle (the widget does), so counting it bare put the
    // completed matchUps in the badge but not in the groups under it.
    const unscheduled = buildCatalog(currentDate).filter((item) => !item.isScheduled);
    const unscheduledCount = shownByCompletedToggle(unscheduled, showCompleted, isCompletedStatus).length;
    unschedBadge.textContent = String(unscheduledCount);
  }

  // ── Lateness: a scheduled time that has passed with the matchUp still waiting ──
  // The rule is `scheduledTimeLate.ts`. The cards age in place on a ticker rather than by rebuilding
  // the panel: a rebuild cancels a drag in progress and re-grades readiness and rest for every card.

  /** The matchUps behind the listed cards (after search and filters), by id, as last rendered. */
  let lateSources = new Map<string, any>();
  let scheduledListedCount = 0;
  /** The ids of the listed cards (after search and filters), for the Clear button to act on. */
  let scheduledListedIds = new Set<string>();

  /** Not in Plan mode: a plan's times are a projection, and nobody is waiting on a projection. */
  const lateFor = (matchUpId: string, now: Date, timeZone?: string) =>
    planContext ? undefined : scheduledTimeLate(withLiveScore(lateSources.get(matchUpId), liveScoreFor), now, timeZone);

  /** "{N} scheduled", then "{N} past time" when any listed matchUp is late — collapsed groups included. */
  function paintScheduledMeta(now: Date, timeZone?: string): void {
    let late = 0;
    for (const matchUpId of lateSources.keys()) if (lateFor(matchUpId, now, timeZone)) late += 1;
    const parts = [t('schedule.scheduledCount', { count: scheduledListedCount })];
    if (late) parts.push(t('schedule.pastTimeCount', { count: late }));
    scheduledMeta.textContent = parts.join(' · ');
  }

  function refreshScheduledLateness(): void {
    if (!sidebarVisible || !lateSources.size) return;
    const { now, timeZone } = lateClock();
    for (const card of scheduledCardsContainer.querySelectorAll<HTMLElement>('.spl-matchup-card[data-match-up-id]'))
      setCardTimeLate(card, lateFor(card.dataset.matchUpId ?? '', now, timeZone));
    paintScheduledMeta(now, timeZone);
  }

  disposeScheduledLateness?.();
  const latenessTicker = setInterval(refreshScheduledLateness, LATENESS_REFRESH_MS);
  const latenessClockUnsubscribe = onCompetitionClockChange(refreshScheduledLateness);
  disposeScheduledLateness = () => {
    clearInterval(latenessTicker);
    latenessClockUnsubscribe();
  };

  /** Nothing listed to act on, or a Plan scenario's projection, which a clear would not touch: no button. */
  function syncScheduledClearButton(): void {
    scheduledClearBtn.style.display = scheduledListedIds.size && !planContext ? '' : 'none';
  }

  function updateScheduledPanel(): void {
    reconcileScheduledSelections();
    // Hidden with the sidebar: built when it is shown again (`onSidebarShown`).
    if (!sidebarVisible) return;
    scheduledReorder.reset();
    scheduledCardsContainer.innerHTML = '';
    const showCompleted = activeControl?.getStore().getState().showCompleted ?? false;
    const filterItems = (list: CatalogMatchUpItem[]) =>
      filterMatchUpCatalog(list, scheduledSearchQuery, 'dim', scheduledFilters, showCompleted);

    // Readiness separates cards placed at the same time; it does not reorder the day. Ordered here, on
    // the panel's rebuild, and never by the badge ticker — see `catalogOrder.ts`. Ordering costs a rest
    // pass, and the order is only seen on drawn cards: when the search, the filters and the collapsed
    // groups leave none, the pass is skipped. One pass answers the whole day, so when any card is drawn
    // the hidden ones are ordered in it at no extra cost.
    const candidates = getScheduledNotPlacedOnCourt();
    const drawsCards = [
      ...groupMatchUpCatalog(filterItems(candidates.map(scheduledMatchUpToCatalogItem)), scheduledGroupBy),
    ].some(([gk, groupItems]) => groupItems.length > 0 && !scheduledCollapsedGroups.has(gk));
    const scheduled = drawsCards
      ? orderByReadiness(candidates, (id) => evaluateRest(id, currentDate), {
          byTime: (m) => scheduledTimeToMinutes(m.schedule?.scheduledTime),
        })
      : candidates;
    const items = scheduled.map((m) => scheduledMatchUpToCatalogItem(m));

    // Round-emphasis base per event — computed off the FULL items list
    // (pre-filter) so the offset assigned to a card stays stable as the
    // operator types in the search box. Shares the canonical
    // `computeBaseRoundByEvent` helper with the courthive-components
    // catalog widget on the Unscheduled side; before extraction TMX and
    // courthive-components each had their own inlined copy.
    const baseRoundByEvent = computeBaseRoundByEvent(items);

    // Same filter + group pipeline the unscheduled catalog runs. `behavior:
    // 'hide'` would normally drop items where `isScheduled === true`, but
    // `scheduledMatchUpToCatalogItem` already forces `isScheduled: false`
    // (so the card stays draggable), so behavior is a no-op here — explicit
    // 'dim' avoids the hide branch entirely.
    // showCompleted MUST be threaded through: `getScheduledNotPlacedOnCourt`
    // honors it (so completed orphans reach this step), but
    // `filterMatchUpCatalog` re-applies `isCompletedStatus` internally and
    // would drop them again if we left the default `false`.
    const filtered = filterItems(items);

    // Match the unscheduled catalog meta line ("{N} unscheduled") on the
    // Scheduled side so the panel header carries the same shape and the
    // count reflects the active search + filter.
    const listed = new Set(filtered.map((item) => item.matchUpId));
    lateSources = new Map(scheduled.filter((m: any) => listed.has(m.matchUpId)).map((m: any) => [m.matchUpId, m]));
    scheduledListedCount = filtered.length;
    scheduledListedIds = listed;
    syncScheduledClearButton();
    const { now, timeZone } = lateClock();
    paintScheduledMeta(now, timeZone);
    // Reset first: the two early returns below draw no groups, and the button must not offer to act on
    // the groups of a previous render.
    scheduledVisibleGroupKeys = [];
    syncCollapseAll();

    if (!scheduled.length) {
      const hint = document.createElement('div');
      hint.style.cssText =
        'font-size: 0.6875rem; color: var(--sp-muted, var(--tmx-text-muted)); text-align: center; padding: 24px 8px;';
      hint.textContent = t('schedule.noScheduledMatchUps');
      scheduledCardsContainer.appendChild(hint);
      return;
    }

    if (!filtered.length) {
      const hint = document.createElement('div');
      hint.style.cssText =
        'font-size: 0.6875rem; color: var(--sp-muted, var(--tmx-text-muted)); text-align: center; padding: 24px 8px;';
      hint.textContent = t('schedule.noScheduledMatchUpsMatch');
      const clear = document.createElement('button');
      clear.className = 'spl-filter-clear-btn';
      clear.textContent = t('schedule.filterClearAll');
      clear.addEventListener('click', clearScheduledFilters);
      hint.appendChild(clear);
      scheduledCardsContainer.appendChild(hint);
      return;
    }

    const groups = groupMatchUpCatalog(filtered, scheduledGroupBy);
    scheduledVisibleGroupKeys = [...groups.keys()];
    syncCollapseAll();

    // This panel builds its cards directly, so it owns the same teardown the
    // component's catalog does: a hovered card about to be destroyed never fires
    // `mouseleave`, and its highlight would be stranded on the grid.
    clearRelatedHighlight();

    for (const [gk, groupItems] of groups) {
      const groupEl = document.createElement('div');
      groupEl.className = 'sp-group';

      const isCollapsed = scheduledCollapsedGroups.has(gk);

      const gh = document.createElement('div');
      gh.className = 'sp-group-header';

      const chevron = document.createElement('span');
      chevron.className = 'sp-group-chevron';
      chevron.textContent = isCollapsed ? '▶' : '▼';

      const ghLabel = document.createElement('span');
      ghLabel.className = 'sp-group-label';
      ghLabel.textContent = `${gk} (${groupItems.length})`;
      // A group holding one gender takes its colour, as the unscheduled catalog's headers do.
      const groupGender = sharedGender(groupItems);
      if (groupGender) gh.dataset.gender = groupGender;

      gh.appendChild(chevron);
      gh.appendChild(ghLabel);

      gh.addEventListener('click', () => {
        if (scheduledCollapsedGroups.has(gk)) scheduledCollapsedGroups.delete(gk);
        else scheduledCollapsedGroups.add(gk);
        writeScheduledCollapsedGroups(scheduledGroupBy, scheduledCollapsedGroups);
        updateScheduledPanel();
      });

      const gb = document.createElement('div');
      gb.className = 'sp-group-body';
      if (isCollapsed) gb.style.display = 'none';

      // A collapsed group's cards are not built: each one grades readiness and rest. Expanding the
      // group re-runs this function.
      for (const item of isCollapsed ? [] : groupItems) {
        // isScheduled is forced to false so buildMatchUpCard attaches its
        // dragstart listener — these sidebar cards must be promotable onto a
        // court. The prominent time header (via the option) is what visually
        // marks them as already having a scheduledTime.
        // Round-offset is computed against the pre-filter `items` set so the
        // visual priority stays stable while the operator searches.
        const base = baseRoundByEvent.get(item.eventId);
        const roundOffset = base === undefined ? undefined : Math.max(0, item.roundNumber - base);
        // The time header is graded by the same readiness analysis the Inspector
        // shows, so a card cannot read green while the panel behind it reads red.
        // `evaluateReadiness` shares one engine pass across every card here.
        const time = item.scheduledTime ? scheduledTimeModel(evaluateReadiness(item.matchUpId)) : null;
        const card = buildMatchUpCard(
          item,
          { onClick: (m) => selectFromScheduledPanel(m.matchUpId) },
          {
            prominentTime: true,
            roundOffset,
            timeStatus: time?.status,
            timeTitle: time?.title,
            timeLate: lateFor(item.matchUpId, now, timeZone),
            relatedMatchUpIds: (m) => relatedFor(m.matchUpId, currentDate),
            // Same hook as the catalog. The Scheduled panel builds its cards
            // directly rather than through the component's catalog, so the
            // badge has to be passed here too or it would appear on only half
            // the cards an operator looks at.
            renderExtra: (m) => renderCardBadges(m.matchUpId, currentDate),
          },
        );
        if (!planContext) {
          attachCatalogSend(card, matchUpLabel(item), catalogSendCourts, (courtId) =>
            sendScheduledCard(item, courtId, refresh),
          );
        }
        card.dataset.matchUpId = item.matchUpId;
        if (!item.scheduledTime) card.classList.add('no-time');
        if (activeControl?.getStore().getState().selectedMatchUp?.matchUpId === item.matchUpId) {
          card.classList.add('selected');
        }
        gb.appendChild(card);
        enableScheduledReorder(card, item);
      }

      groupEl.appendChild(gh);
      groupEl.appendChild(gb);
      scheduledCardsContainer.appendChild(groupEl);
    }
    scheduledReorder.restoreFocus();
  }

  /**
   * Select a Scheduled-panel card into the Inspector.
   *
   * ⚠️ Resolves the item out of `state.matchUpCatalog` rather than passing the
   * card's own item. `scheduledMatchUpToCatalogItem` forces `isScheduled: false`
   * so `buildMatchUpCard` attaches its dragstart listener; handing that object to
   * the store would make the Inspector report "Scheduled: No" for a matchUp that
   * plainly is. `buildCatalog(currentDate)` includes scheduled-on-this-date
   * matchUps, so the lookup hits — and because the id IS in the catalog, the
   * store's "clear selection when it leaves the catalog" guard cannot wrongly
   * clear it either. The card's item is only a fallback.
   */
  function selectFromScheduledPanel(matchUpId: string): void {
    const store = activeControl?.getStore();
    if (!store) return;
    const resolved =
      store.getState().matchUpCatalog.find((m) => m.matchUpId === matchUpId) ??
      buildCatalog(currentDate).find((m) => m.matchUpId === matchUpId);
    // The store's emit moves the highlight (see the subscriber); no rebuild of the panel.
    if (resolved) store.selectMatchUp(resolved);
  }

  /** Move the Scheduled panel's highlight without rebuilding its cards. */
  function markScheduledSelection(selectedId: string | undefined): void {
    for (const card of scheduledCardsContainer.querySelectorAll<HTMLElement>('[data-match-up-id]')) {
      card.classList.toggle('selected', card.dataset.matchUpId === selectedId);
    }
  }

  // The default tab reflects the selected date's schedule state; the operator's
  // last *explicit* tab choice (persisted) is only the fallback. Land on
  // "Scheduled" when that date already has scheduled-but-unplaced matchUps — the
  // same set that drives the tab's "(#)" badge — so the actionable list shows
  // first. renderGridView re-runs on every date/mode change, so this is a
  // per-mount view decision and is applied without persisting (see setTab).
  function resolveInitialTab(): SidebarTab {
    return getScheduledNotPlacedOnCourt().length > 0 ? 'scheduled' : readSidebarTab();
  }

  function setTab(tab: SidebarTab, options?: { persist?: boolean }): void {
    const catalogWasShown = catalogOnScreen();
    activeTab = tab;
    sidebarTab = tab;
    syncCatalogToolbar?.();
    syncCollapseAll();
    // Persist only explicit operator choices, not the auto-resolved default, so
    // `readSidebarTab()` keeps meaning "the last tab the operator clicked".
    if (options?.persist !== false) writeSidebarTab(tab);
    unschedTab.style.cssText = tabStyle(tab === 'unscheduled');
    schedTab.style.cssText = tabStyle(tab === 'scheduled');

    if (tab === 'unscheduled') {
      scheduledPanel.style.display = 'none';
      for (const el of catalogContent) (el as HTMLElement).style.display = '';
      // Its cards were built without badges while it was out of sight.
      if (!catalogWasShown && catalogOnScreen()) repaintCatalog();
    } else {
      for (const el of catalogContent) (el as HTMLElement).style.display = 'none';
      // Explicit `flex` rather than `''` so the panel's flex-direction:column
      // takes effect (default `block` would stack the search bar above the
      // cards container without honoring the flex layout).
      scheduledPanel.style.display = 'flex';
      updateScheduledPanel();
    }
  }

  /** Rebuild the catalog's cards, so ones built while it was hidden get their badges. */
  function repaintCatalog(): void {
    activeControl?.setMatchUpCatalog(buildCatalog(currentDate, { ordered: true }));
  }

  onSidebarShown = () => {
    if (activeTab === 'unscheduled') repaintCatalog();
    else updateScheduledPanel();
  };

  // The search is the only control in the catalog that takes typing, so a tab switch puts the cursor in it.
  function focusSearch(tab: SidebarTab): void {
    const input =
      tab === 'scheduled' ? scheduledSearchInput : catalogToolbar.querySelector<HTMLInputElement>('input[type="text"]');
    input?.focus({ preventScroll: true });
  }
  for (const [button, tab] of [
    [unschedTab, 'unscheduled'],
    [schedTab, 'scheduled'],
  ] as const) {
    button.addEventListener('click', () => {
      setTab(tab);
      focusSearch(tab);
    });
  }

  // Drop-to-unschedule: dragging a placed matchUp onto the Scheduled tab or
  // its panel removes the court assignment. If the matchUp has a scheduled
  // time it stays in the Scheduled list; if it has no time it routes back
  // to Unscheduled. Without this, the only way to free a court was to
  // switch tabs and drop on Unscheduled.
  attachUnscheduleDropTarget(schedTab, refresh);
  attachUnscheduleDropTarget(scheduledPanel, refresh, () => scheduledReorder.dragging());

  // Apply the resolved default tab (Scheduled when the selected date has
  // scheduled-but-unplaced matchUps, else the operator's last explicit choice).
  // Not persisted — this is a per-mount view decision, not a preference change.
  activeTab = resolveInitialTab();
  // the two queries are one from here on: the tab the operator lands on keeps its own
  if (activeTab === 'scheduled') shareSearch(scheduledSearchQuery);
  else adoptSearch(activeControl?.getStore().getState().catalogSearchQuery ?? '');
  setTab(activeTab, { persist: false });
  updateBadge();

  // Hook into refresh to update scheduled panel when visible. The badge
  // updates regardless of which tab is active so operators can see the
  // count grow after running the scheduler without switching tabs.
  // The unsubscribe is deliberately not kept: `destroyGridView` disposes the whole control
  // via `activeControl.destroy()`, which drops its subscribers with it, so there is nothing
  // for this scope to clean up. Binding the handle only to discard it is what the `void` was
  // hiding — and a bound-but-unused handle reads as an unsubscribe someone forgot to call.
  // Only a change of data rebuilds the panel. The store emits on every write, selection included,
  // and a click on a card used to rebuild every card in the panel to move one highlight.
  let renderedCatalog: unknown = activeControl?.getStore().getState().matchUpCatalog;
  let renderedShowCompleted = activeControl?.getStore().getState().showCompleted;
  activeControl?.getStore().subscribe((state) => {
    // The Unscheduled catalog's groups follow its search, filters and collapsed set, all store state.
    if (activeTab !== 'scheduled') syncCollapseAll();
    const dataChanged = state.matchUpCatalog !== renderedCatalog || state.showCompleted !== renderedShowCompleted;
    renderedCatalog = state.matchUpCatalog;
    renderedShowCompleted = state.showCompleted;
    adoptSearch(state.catalogSearchQuery ?? '');
    if (dataChanged) updateBadge();
    if (activeTab !== 'scheduled' || !sidebarVisible) return;
    if (dataChanged) updateScheduledPanel();
    else markScheduledSelection(state.selectedMatchUp?.matchUpId);
  });
}

/**
 * Write a time-block reorder from the catalog or the Scheduled panel: each changed `timeOrder`, then a
 * refresh that pushes fresh cards (neither list reorders its own cards). Through `executeMethods`, so
 * bulk mode stages it like any other schedule change. Callers do not offer reorder in Plan mode.
 */
function writeCatalogReorder(change: CatalogReorderChange, refresh: () => void): void {
  const { matchUps } = getCachedAllMatchUps();
  const drawIdOf = (id: string) => (matchUps || []).find((m: any) => m.matchUpId === id)?.drawId;
  const methods = buildCatalogReorderMethods(change, drawIdOf);
  if (methods.length) executeMethods(methods, refresh);
  else refresh();
}

/** `ignore` refuses a drag the target must not take, such as a Scheduled-panel reorder. */
function attachUnscheduleDropTarget(el: HTMLElement, refresh: () => void, ignore?: () => boolean): void {
  el.addEventListener('dragover', (e) => {
    if (ignore?.()) return;
    e.preventDefault();
    e.dataTransfer!.dropEffect = 'move';
    el.style.outline = '2px dashed var(--sp-accent-focus)';
    el.style.outlineOffset = '-2px';
  });
  el.addEventListener('dragleave', () => {
    el.style.outline = '';
    el.style.outlineOffset = '';
  });
  el.addEventListener('drop', (e) => {
    if (ignore?.()) return;
    e.preventDefault();
    el.style.outline = '';
    el.style.outlineOffset = '';
    const raw = e.dataTransfer?.getData('application/json');
    if (!raw) return;
    let payload: any;
    try {
      payload = JSON.parse(raw);
    } catch {
      return;
    }
    if (payload?.type !== 'GRID_MATCHUP') return;
    const matchUp = payload.matchUp;
    if (!matchUp?.matchUpId) return;
    unscheduleFromCourt(matchUp.matchUpId, matchUp.drawId ?? '', refresh);
  });
}

function unscheduleFromCourt(matchUpId: string, drawId: string, refresh: () => void): void {
  // Inspect the live matchUp to decide whether to preserve the scheduled
  // time. With a time → keep it (stays on the Scheduled tab). Without a
  // time → clear the date too (drops onto the Unscheduled tab).
  const { matchUps } = getCachedAllMatchUps();
  const matchUp = (matchUps || []).find((m: any) => m.matchUpId === matchUpId);
  const hasTime = !!matchUp?.schedule?.scheduledTime;

  const schedule: Record<string, string> = {
    courtId: '',
    venueId: '',
    courtOrder: '',
  };
  if (!hasTime) {
    schedule.scheduledDate = '';
    schedule.scheduledTime = '';
  } else {
    // The date goes with the court clear, unchanged: the factory applies `courtId` only together with a
    // `scheduledDate` (a court is assigned for a day), so without it the court stayed while its venue and order were
    // cleared — a matchUp on no grid cell and in neither sidebar list (production, 2026-11-17).
    schedule.scheduledDate = matchUp?.schedule?.scheduledDate ?? '';
  }

  executeMethods(
    [
      {
        method: ADD_MATCHUP_SCHEDULE_ITEMS,
        params: { matchUpId, drawId, schedule, removePriorValues: true },
      },
      // Explicit unschedule — clear any prior active-strip "called" stamp.
      {
        method: SET_MATCHUP_CALLED_AT,
        params: { matchUpId, drawId, calledAt: null },
      },
    ],
    refresh,
  );
}

// Convert an "HH:mm" schedule string to total minutes; missing/invalid times
// sort to the bottom of the Scheduled tab by returning +Infinity.
function scheduledTimeToMinutes(time: string | undefined): number {
  if (!time || typeof time !== 'string') return Number.POSITIVE_INFINITY;
  const parts = time.split(':');
  if (parts.length < 2) return Number.POSITIVE_INFINITY;
  const h = Number.parseInt(parts[0], 10);
  const m = Number.parseInt(parts[1], 10);
  if (Number.isNaN(h) || Number.isNaN(m)) return Number.POSITIVE_INFINITY;
  return h * 60 + m;
}

export function destroyGridView(): void {
  // the held height itself survives: the next mount (a date change) starts the dock where this one left it
  releaseCatalogDockHeight({ keepHeight: true });
  disposePresentationActions?.();
  disposePresentationActions = null;
  disposeCatalogPopover?.();
  disposeCatalogPopover = null;
  disposeScheduledReorder?.();
  disposeScheduledReorder = null;
  disposeScheduledLateness?.();
  disposeScheduledLateness = null;
  stripHeightObserver?.disconnect();
  stripHeightObserver = null;
  if (activeStripUnsubscribe) {
    activeStripUnsubscribe();
    activeStripUnsubscribe = null;
  }
  if (catalogStateUnsubscribe) {
    catalogStateUnsubscribe();
    catalogStateUnsubscribe = null;
  }
  if (activeStripBlockTicker) {
    clearInterval(activeStripBlockTicker);
    activeStripBlockTicker = null;
  }
  activeStripClockUnsubscribe?.();
  activeStripClockUnsubscribe = null;
  awaitingAutoCall = new Set();
  activeStrip = null;
  latestStripSnapshot = null;
  if (activeControl) {
    activeControl.destroy();
    activeControl = null;
  }
  removeActionBar();
  clearStaleDrawBanner();
  // The draft belongs to the operation, not to the DOM being destroyed.
  actionBarContainer = null;
  gridRootElement = null;
  lastGridSearchText = '';
  currentRefresh = null;
  onSidebarShown = null;
  syncCatalogToolbar = null;
  sidebarTab = null;
  // An Inspector left on screen by another surface must not dispatch into a dead
  // render; the action declines to offer itself instead.
  resetScheduleMutationControl();
}

/**
 * The sidebar was collapsed or expanded. Its panels skip their cards while it is collapsed, so
 * expanding it repaints whichever one is showing.
 */
export function setGridSidebarVisible(visible: boolean): void {
  activeControl?.setCatalogVisible(visible);
  const wasVisible = sidebarVisible;
  sidebarVisible = visible;
  if (visible && !wasVisible) onSidebarShown?.();
}

/** Toggle visibility of the one-row active courts strip via the store flag. */
export function setGridActiveStripVisible(visible: boolean): void {
  activeControl?.setActiveStripVisible(visible);
}

// Factory reportId for the Call Timing Variance report (see factory
// reportConstants.CALL_TIMING_VARIANCE_REPORT).
const CALL_TIMING_VARIANCE_REPORT = 'scheduling.callTimingVariance';

/**
 * Whether the Call Timing Variance report has anything to show: any matchUp
 * that has both a planned scheduledTime and an actual calledAt. Reuses the
 * page's already-cached matchUps — no extra factory call.
 */
function hasCallTimingData(): boolean {
  const { matchUps } = getCachedAllMatchUps() || {};
  return (matchUps || []).some((m: any) => m?.schedule?.calledAt && m?.schedule?.scheduledTime);
}

/**
 * Open the court timing overlay for the viewed date (CA, 2026-12-19): every court's lateness on one time axis, or
 * one court's line when `courtId` is given. Built from the page's cached matchUps and the courts the grid draws
 * (every court of the date, shown or hidden).
 */
function openCourtTiming(courtId?: string): void {
  const courts: any[] = getScheduleGridData(currentDate, {}).courtsData || [];
  const { matchUps } = getCachedAllMatchUps() || {};
  const { now, timeZone } = lateClock();
  const scheduledDate = currentDate;
  const model = courtLateness({
    matchUps: (matchUps || []).map((matchUp) => withLiveScore(matchUp, liveScoreFor)),
    courts,
    scheduledDate,
    now,
    timeZone,
  });
  openCourtLateness({ courts: model, scheduledDate, now, timeZone }, courtId);
}

/** Deep-link straight to the Call Timing Variance report for this tournament. */
function openTimingVarianceReport(): void {
  const tournamentId = tournamentEngine.getTournament()?.tournamentRecord?.tournamentId;
  if (!tournamentId) return;
  context.router?.navigate(`/${TOURNAMENT}/${tournamentId}/${REPORTS_TAB}/${CALL_TIMING_VARIANCE_REPORT}`);
}

/** Refresh grid cells, catalog, dates, and issues from current factory state. */
export function refreshGridView(): void {
  currentRefresh?.();
}

/** Whether there are unsaved bulk scheduling changes. */
export function hasUnsavedGridChanges(): boolean {
  return bulkDraft.pending.length > 0;
}

/** Drop disposable sandbox intents without applying a rollback to any restored production record. */
export function abandonWarpGridDraft(): void {
  if (!isTimeWarpActive()) return;
  bulkDraft.clear();
  bulkMode = false;
}

/** Number of unsaved bulk scheduling changes — for caller-side confirm copy. */
export function getUnsavedGridChangeCount(): number {
  return bulkMode ? bulkDraft.pending.length : 0;
}

/**
 * Flip bulk mode on/off. Idempotent. When turning OFF with pending changes
 * the queue is discarded — the caller is responsible for any "are you sure"
 * confirmation prompt before invoking this (we never open a native browser
 * dialog from inside a pure state mutation). Returns the new state.
 */
export function setGridBulkMode(enabled: boolean): boolean {
  if (bulkDraft.saving || bulkMode === enabled) return bulkMode;
  if (!enabled && bulkDraft.pending.length > 0 && !discardPendingGridChanges()) return bulkMode;
  bulkMode = enabled;
  return bulkMode;
}

export function getGridBulkMode(): boolean {
  return bulkMode;
}

const SEARCH_HIGHLIGHT_CLASS = 'sch2-search-highlight';
/** courthive-components' conflict hover class (`scheduleGridCell.ts`, not exported). */
const CONFLICT_HOVER_CLASS = 'spl-cell--conflict-highlight';
/** The grid search last asked for, re-applied after each redraw. */
let lastGridSearchText = '';
const LAYOUT_SEARCH_CLASS = 'spl-cell--search-match';

function ensureSearchHighlightStyle(): void {
  if (document.getElementById('sch2-search-style')) return;
  const style = document.createElement('style');
  style.id = 'sch2-search-style';
  // A fixed-layout cell takes courthive-components' own search-match style instead (LAYOUT_SEARCH_CLASS):
  // this translucent fill would replace a filled cell's background and leave its light text unreadable.
  style.textContent = `.${SEARCH_HIGHLIGHT_CLASS}:not(.spl-grid-cell--layout) { outline: 2px solid var(--tmx-container-warning); outline-offset: -2px; background: color-mix(in srgb, var(--tmx-container-warning) 15%, transparent) !important; }`;
  document.head.appendChild(style);
}

/**
 * The identity index, rebuilt only when the matchUps behind it are replaced.
 *
 * `getCachedAllMatchUps()` is mutation-invalidated, so a new `matchUps` array IS the
 * signal that the index is stale — keying the memo on the array's identity means a
 * keystroke costs a Map lookup rather than a walk over every matchUp in the
 * tournament, and a score entry or a drag still gets a fresh index on the next
 * search without this module subscribing to anything.
 */
let searchIndexSource: any = null;
let searchIndexCache: GridSearchIndex | null = null;

/** MatchUps the query resolves to by participant identity. Empty for a non-name query. */
function identityMatchUpIds(query: string): Set<string> {
  const { matchUps } = getCachedAllMatchUps() || {};
  if (searchIndexSource !== matchUps || !searchIndexCache) {
    searchIndexSource = matchUps;
    searchIndexCache = buildGridSearchIndex(matchUps);
  }
  return new Set(matchUpIdsForQuery(searchIndexCache, query));
}

/**
 * Highlight grid cells matching the search; scroll the first match into view.
 *
 * Two matchers, unioned, because they answer different questions and neither
 * subsumes the other:
 *
 *   - **identity** — `matchUpIdsForQuery` resolves a name to participantIds and those
 *     to matchUps. This is what finds a player in DOUBLES: the cell displays the pair
 *     participant's name, which the factory composes from family names alone, so
 *     "Aiden Phoebus" is not in that cell's text and never can be. Clicking his rest
 *     row used to highlight his singles and silently miss his doubles;
 *   - **text** — `cellSearchText`, unchanged. Cells render an event name, a round
 *     label, an umpire, a score and a court annotation, none of which is in the index.
 *     Replacing the text walk would have fixed doubles and broken "find the cell with
 *     the umpire I need to move".
 *
 * So identity only ever ADDS cells, which is also what makes it safe for the index to
 * fold diacritics when the text path does not.
 */
export function searchGridCells(text: string): void {
  lastGridSearchText = text;
  highlightGridSearch(text, true);
}

/** After a redraw: replaced cells take the current search again; the view does not scroll. */
function reapplyGridSearch(): void {
  if (lastGridSearchText) highlightGridSearch(lastGridSearchText, false);
}

function highlightGridSearch(text: string, scroll: boolean): void {
  if (!gridRootElement) return;
  ensureSearchHighlightStyle();

  // Remove previous highlights
  const prev = gridRootElement.querySelectorAll(`.${SEARCH_HIGHLIGHT_CLASS}`);
  for (const el of prev) el.classList.remove(SEARCH_HIGHLIGHT_CLASS, LAYOUT_SEARCH_CLASS);

  const needle = searchNormalize(text);
  if (!needle) return;

  const identityMatches = identityMatchUpIds(text);
  const cells = gridRootElement.querySelectorAll(`[${DATA_MATCHUP_ID}]`);
  let firstMatch: HTMLElement | null = null;

  for (const cell of cells) {
    const el = cell as HTMLElement;
    const matchUpId = el.dataset.matchupId;
    const matched = (!!matchUpId && identityMatches.has(matchUpId)) || cellSearchText(el).includes(needle);
    if (matched) {
      el.classList.add(SEARCH_HIGHLIGHT_CLASS);
      if (el.classList.contains('spl-grid-cell--layout')) el.classList.add(LAYOUT_SEARCH_CLASS);
      firstMatch ??= el;
    }
  }

  if (scroll && firstMatch) {
    firstMatch.scrollIntoView({ behavior: 'smooth', block: 'nearest', inline: 'nearest' });
  }
}

// ============================================================================
// Bulk Mode — Execute / Save / Discard
// ============================================================================

let staleDrawBanner: HTMLElement | null = null;

/** Remove the "draw deleted" explanatory banner if present. */
function clearStaleDrawBanner(): void {
  if (staleDrawBanner) {
    staleDrawBanner.remove();
    staleDrawBanner = null;
  }
}

/**
 * Show a persistent inline banner explaining that some queued scheduling
 * changes could not be saved because their draw was deleted by another user.
 * Persistent (not a toast) so the director can read the reason after the fact;
 * cleared on the next grid render or on manual dismiss.
 */
function showStaleDrawBanner(droppedCount: number): void {
  if (!actionBarContainer) return;
  clearStaleDrawBanner();

  const banner = buildInlineNotice({
    intent: 'warning',
    message: t('schedule.staleDrawSaveSkipped', { count: droppedCount }),
    onDismiss: () => clearStaleDrawBanner(),
  });

  actionBarContainer.insertBefore(banner, actionBarContainer.firstChild);
  staleDrawBanner = banner;
}

// ── Live score feed notice ──
// Today's grid draws live scores from the score relay. When the relay has been down for the grace period
// (liveFeedStatus), the scores on screen stay and a notice says they may be out of date, since when, with a Retry
// as other stale data does. It sits at the top of the grid's flex column, so the grid shrinks to make room.
//
// Only while live scores are expected: a promoted session (by the TD or automatically) is the only way a live score
// reaches the grid, so with none the feed being down changes nothing on screen and says nothing (CA, 27 December
// 2026). A failed sessions poll keeps the sessions already known, so an outage mid-match is still reported.

let liveFeedHost: HTMLElement | null = null;
let liveFeedNotice: HTMLElement | null = null;
let liveFeedSubscribed = false;

function liveFeedMessage(): string {
  const at = liveFeedLostAt();
  const outOfDate = t('schedule.liveFeed.outOfDate');
  if (at === undefined) return outOfDate;
  const time = new Date(at).toLocaleTimeString(undefined, { hour: 'numeric', minute: '2-digit' });
  return `${outOfDate} ${t('schedule.liveFeed.lastUpdated', { time })}`;
}

/** The feed is down on a day and grid that would show its scores, with a promoted session sending them. */
function liveFeedExpectedDown(): boolean {
  return isLiveFeedDown() && isLiveDay() && hasTrustedSessions() && !!liveFeedHost?.isConnected;
}

function syncLiveFeedNotice(): void {
  if (!liveFeedSubscribed) {
    liveFeedSubscribed = true;
    onLiveFeedChange(syncLiveFeedNotice);
    // Sessions promoted or ended move the notice too; the index notifies once per changed matchUp.
    subscribeCrowdActivity(() => {
      if (!!liveFeedNotice !== liveFeedExpectedDown()) syncLiveFeedNotice();
    });
  }
  liveFeedNotice?.remove();
  liveFeedNotice = null;
  const host = liveFeedHost;
  if (!host || !liveFeedExpectedDown()) return;

  liveFeedNotice = buildInlineNotice({
    intent: 'warning',
    message: liveFeedMessage(),
    action: { label: t('schedule.liveFeed.retry'), onClick: () => retryRelayNow() },
  });
  liveFeedNotice.id = LIVE_FEED_NOTICE;
  host.insertBefore(liveFeedNotice, host.firstChild);
}

/**
 * Execute mutation methods — immediate or bulk.
 * In immediate mode: sends via mutationRequest (server + local).
 * In bulk mode: runs locally on competitionEngine, queues for batch send.
 */
/**
 * `onSettled` runs exactly once, on every path, when the methods have been answered, refused, staged or dropped,
 * and before the refresh that follows: a caller tracking what it sent (the auto-call guard) sees the outcome first.
 */
function executeMethods(methods: any[], onRefresh: () => void, onSettled?: () => void): void {
  let pendingSettle = onSettled;
  const settled = () => {
    const settle = pendingSettle;
    pendingSettle = undefined;
    settle?.();
  };
  // Every grid placement funnels through here: none may land on a court not in use on its date.
  if (refuseDisabledPlacement(methods, currentDate)) return settled();
  // A placement on a day its event does not play lands, with a warning (never refused).
  warnInactiveEventDates(methods);
  // Plan mode: a drop edits the SCENARIO, never the official schedule. Fold the
  // drop's methods into the scenario's placements and persist via
  // updateScheduleScenario (which touches scheduling.scenarios, not matchUps);
  // the re-render re-projects the plan. Engine matchUp state is never mutated.
  if (planContext) {
    const { scenarioId, tournamentId } = planContext;
    const current = listScheduleScenarios(tournamentId).find((s: any) => s.scenarioId === scenarioId);
    const placements = foldMethodsIntoScenario(current?.placements ?? [], methods, tournamentId);
    void updateScheduleScenario(tournamentId, scenarioId, { placements })
      .then((result: any) => {
        settled();
        if (result?.error) {
          scheduleToast({ message: t('schedule.plan.updateFailed'), intent: INTENT_DANGER });
          return;
        }
        onRefresh();
      })
      .finally(settled);
    return;
  }
  if (!bulkMode) {
    // A draw may have been deleted by another client between render and this
    // drop. Sending a schedule method for a now-missing draw errors
    // server-side ("Missing drawDefinition"); detect it here and refresh
    // instead — the refresh re-derives the grid so the orphaned matchUp drops.
    if (batchReferencesMissingDraw(methods, getExistingDrawIds())) {
      scheduleToast({
        message: t('schedule.drawRemovedRefreshing'),
        intent: INTENT_WARNING,
      });
      settled();
      invalidateMatchUpCaches();
      onRefresh();
      return;
    }
    mutationRequest({
      methods,
      engine: COMPETITION_ENGINE,
      callback: (result: any) => {
        if (!result.success) {
          console.error('[schedule2] mutation error', result);
          // a refused drop used to snap back in silence; say why (the played-order refusal names the blocking match)
          if (!result.notified)
            scheduleToast({
              message: playedOrderRefusalMessage(result) ?? scheduleErrorMessage(result.error),
              intent: INTENT_DANGER,
            });
        }
        settled();
        // No cache drop here: mutationRequest notifies the moment the engine changes (engineExecution), and
        // schedule2DataCache drops itself then. Everything read since is post-mutation truth, including the
        // date selector's recompute that refilled the matchUp cache; dropping it again made every mutation
        // hydrate the whole tournament twice. A refused mutation left the engine as it was.
        onRefresh();
      },
    });
    return;
  }

  // Bulk mode: execute locally for visual feedback
  const ids = competitionEngine.getTournamentIds().tournamentIds;
  const result = bulkDraft.stage(methods, competitionEngine, captureTournamentOperation(ids));
  settled();
  if (result?.error) {
    console.error('[schedule2] local execution error', result);
    scheduleToast({ message: playedOrderRefusalMessage(result) ?? t('gridView.localFailed'), intent: INTENT_DANGER });
    return;
  }

  // Queue methods for batch server send
  // Bulk mode runs the mutation locally, so the cached matchUp data is
  // already stale relative to the engine — invalidate before the refresh
  // pulls fresh data.
  invalidateMatchUpCaches();
  onRefresh();
  updateActionBar();
}

/** Save all pending bulk changes to server. */
async function savePending(): Promise<void> {
  if (!bulkDraft.pending.length || bulkDraft.saving) return;

  // Guard at submission: a draw may have been deleted by another client since
  // these changes were queued. Submitting a schedule method for a missing draw
  // errors server-side with an opaque "Missing drawDefinition"; instead drop
  // those whole batches (keeping a swap's interdependent methods atomic), send
  // only the valid ones, and tell the user which changes could not be saved
  // and why. The remote-deletion broadcast already pruned the orphaned
  // matchUps from local state, so no extra re-render is needed here.
  const { valid, stale } = partitionBatchesByDrawExistence(bulkDraft.pending, getExistingDrawIds());

  if (stale.length) {
    showStaleDrawBanner(stale.length);
    invalidateMatchUpCaches();
  }

  const allMethods = valid.flat();
  if (!allMethods.length) {
    // Everything queued referenced a deleted draw — nothing to send.
    bulkDraft.clear();
    updateActionBar();
    return;
  }

  bulkDraft.save(
    allMethods,
    (done) => {
      mutationRequest({
        methods: allMethods,
        engine: COMPETITION_ENGINE,
        retryAfterLogin: false,
        commandId: bulkDraft.commandId,
        callback: done,
      }).catch((error) => done({ error }));
    },
    (result) => {
      if (result?.success && !result.error) {
        scheduleToast({ message: `Saved ${allMethods.length} scheduling changes`, intent: INTENT_SUCCESS });
      } else {
        console.error('[schedule2] bulk save error', result);
        scheduleToast({
          message: playedOrderRefusalMessage(result) ?? t('gridView.serverFailed'),
          intent: INTENT_DANGER,
        });
      }
      updateActionBar();
    },
  );
  updateActionBar();
}

/** Discard the preview against its in-memory baseline, preserving concurrent changes. */
export function discardPendingGridChanges(): boolean {
  const result = bulkDraft.discard(competitionEngine);
  if (!result.success) {
    console.error('[schedule2] bulk discard error', result);
    scheduleToast({
      message: t('gridView.discardFailed'),
      intent: INTENT_DANGER,
    });
    return false;
  }
  invalidateMatchUpCaches();
  scheduleToast({ message: t('gridView.discarded'), intent: INTENT_WARNING });
  updateActionBar();
  // Repainting a discarded preview must not immediately queue new automatic calls,
  // especially when this refresh is part of confirmed navigation away.
  suppressAutoCall = true;
  try {
    currentRefresh?.();
  } finally {
    suppressAutoCall = false;
  }
  return true;
}

// ============================================================================
// Action Bar (floating save/discard bar for bulk mode)
// ============================================================================

function updateActionBar(): void {
  if (!bulkMode || !bulkDraft.pending.length) {
    removeActionBar();
    return;
  }
  if (!actionBarContainer) return;

  if (!actionBar) {
    actionBar = document.createElement('div');
    actionBar.style.cssText = [
      POSITION_STICKY,
      'bottom: 0',
      'z-index: 10',
      DISPLAY_FLEX,
      'align-items: center',
      'gap: 12px',
      'padding: 10px 16px',
      'background: var(--sp-panel-bg, var(--tmx-bg-primary))',
      'border-top: 2px solid var(--sp-accent)',
      'box-shadow: 0 -2px 8px color-mix(in srgb, var(--tmx-shade) 10%, transparent)',
    ].join('; ');
    actionBarContainer.appendChild(actionBar);
  }

  const count = bulkDraft.pending.length;
  const totalMethods = bulkDraft.pending.flat().length;

  actionBar.innerHTML = '';

  // Save button
  const saveBtn = document.createElement('button');
  saveBtn.className = 'sp-btn sp-btn--success';
  saveBtn.disabled = bulkDraft.saving;
  saveBtn.innerHTML = `<i class="fa-solid fa-cloud-arrow-up" style="margin-right:6px;"></i>Save ${totalMethods} change${totalMethods === 1 ? '' : 's'}`;
  saveBtn.addEventListener('click', () => savePending());
  actionBar.appendChild(saveBtn);

  // Discard button
  const discardBtn = document.createElement('button');
  discardBtn.className = 'sp-btn sp-btn--danger';
  discardBtn.disabled = bulkDraft.saving;
  discardBtn.innerHTML = '<i class="fa-solid fa-rotate-left" style="margin-right:6px;"></i>Discard';
  discardBtn.addEventListener('click', () => discardPendingGridChanges());
  actionBar.appendChild(discardBtn);

  // Status text
  const status = document.createElement('span');
  status.style.cssText = 'font-size: 0.75rem; color: var(--sp-warn-text);';
  status.textContent = `${count} unsaved action${count === 1 ? '' : 's'} — changes are local only`;
  actionBar.appendChild(status);
}

function removeActionBar(): void {
  if (actionBar) {
    actionBar.remove();
    actionBar = null;
  }
}

// ============================================================================
// Interactive Court Grid (with drag/drop + data attributes)
// ============================================================================

interface InteractiveGrid {
  element: HTMLElement;
  rebuild: (date: string) => void;
}

interface GridCallbacks {
  onRefresh: () => void;
  executeMethods: (methods: any[], onRefresh: () => void) => void;
}

/**
 * Mark a grid cell whose placement a director has pinned. Extracted from the
 * cell builder to keep that function under the cognitive-complexity ceiling.
 */
function applyScheduleLockDecoration(cellContent: HTMLElement, cellData: any): void {
  if (!isScheduleLocked(cellData)) return;
  cellContent.classList.add('tmx-schedule-locked-cell');
  const reason = scheduleLockReason(cellData);
  cellContent.title = reason ? t('schedule.lockedWithReason', { reason }) : t('schedule.lockedTip');
}

/**
 * What every court cell of a render shares for a layout: the config, the wrapper's style, and the cell data
 * mapper. Resolved once per render, not per row: the config alone is a dozen or more translations. One
 * reading of the clock serves the render; lateness is printed by the fixed layouts only, and never in Plan
 * mode, where the times are a projection.
 */
function gridCellContext(layout: ScheduleCellLayout) {
  const fixedLayout = layout !== 'classic';
  const { now, timeZone } = lateClock();
  const cellDataFor = (cellData: any) => {
    // The renderer and late clock must see the same status, including a promoted score.
    const display = withLiveScore(cellData || {}, liveScoreFor);
    const mapped = scheduleDisplayCell(display);
    const timeLate = fixedLayout && !planContext ? scheduledTimeLate(display, now, timeZone) : undefined;
    return timeLate ? { ...mapped, timeLate } : mapped;
  };
  return {
    cellConfig: getScheduleCellConfig(layout),
    wrapperStyle: fixedLayout ? `min-height: ${LAYOUT_CELL_MIN_HEIGHT};` : 'min-height: 60px; font-size: 0.6875rem;',
    cellDataFor,
  };
}

/** A cell below the headers: what it is drawn from, how to draw it, and what its click, drag and drop read. */
interface GridSlot {
  signature: string;
  build: () => HTMLElement;
  context?: GridCellContext;
}

/**
 * The grid's ground (the fixed layouts' gutters, classic's ruled lines): the time column and the court columns only,
 * so the placeholder columns, which hold no court, show nothing under their header. Absolutely positioned, so it
 * takes no part in placing the cells; its courtCount is in the frame key, so a change of courts rebuilds it.
 */
function gridGround(courtCount: number, fixedLayout: boolean): HTMLElement {
  const ground = document.createElement('div');
  ground.className = 'schedule-grid-ground';
  ground.setAttribute('aria-hidden', 'true');
  ground.style.cssText = [
    'position: absolute',
    'inset: 0',
    'z-index: -1',
    'pointer-events: none',
    `grid-column: 1 / ${courtCount + 2}`,
    'grid-row: auto / auto',
    fixedLayout ? 'background: var(--sp-bg)' : 'background: var(--sp-line)',
  ].join('; ');
  return ground;
}

function emptyGridCell(style: string): HTMLElement {
  const cell = document.createElement('div');
  cell.style.cssText = style;
  return cell;
}

/** What `decorateGridCellActivity` draws from outside the cell's data: LIVE, and the crowd badge with its trust. */
function cellActivityKey(matchUpId: string | undefined, cellData: any): unknown {
  if (!matchUpId) return null;
  const isLive = !!(withLiveScore(cellData ?? {}, liveScoreFor) as any).liveTracked;
  const count = isLiveDay() ? getActiveSessionCount(matchUpId) : 0;
  const trusted = count ? getTrustedCrowdScore(matchUpId) : undefined;
  return [isLive, count, !!trusted, trusted?.lastReportedAt];
}

/** One court cell, from the data its signature describes. */
function buildCourtCell(
  data: any,
  cellData: any,
  cellConfig: ReturnType<typeof getScheduleCellConfig>,
  wrapperStyle: string,
  place: { courtId: string; venueId: string; courtOrder: number; disabled: boolean },
): HTMLElement {
  // Reserved cells (another facility-sharing tournament's occupancy) are opaque + read-only: built from their own
  // data (not the matchUp mapper) and carrying no matchUpId, so no drag source is attached.
  const cellContent = buildScheduleGridCell(data, cellConfig);

  const cell = document.createElement('div');
  cell.style.cssText = wrapperStyle;
  cell.setAttribute(DATA_COURT_ID, place.courtId);
  cell.setAttribute(DATA_VENUE_ID, place.venueId);
  cell.setAttribute(DATA_COURT_ORDER, String(place.courtOrder));

  const matchUpId = cellContent.getAttribute(DATA_MATCHUP_ID);
  decorateGridCellActivity(cellContent, cellData);
  const drawId = cellContent.getAttribute(DATA_DRAW_ID);
  // Plan mode: tint cells the scenario relocates so "planned" reads distinctly
  // from "official" placements sharing the grid.
  if (matchUpId && plannedMatchUpIdSet.has(matchUpId)) cellContent.classList.add('tmx-planned-cell');
  // Completed matchUps can't be re-planned — mark them locked in Plan mode.
  if (planContext && matchUpId && (cellData?.winningSide || isCompletedStatus(cellData?.matchUpStatus))) {
    cellContent.classList.add('tmx-plan-locked-cell');
    cellContent.title = t('schedule.plan.completedLocked');
  }
  // Plan double-books this court slot — warn before commit.
  if (planContext && matchUpId && plannedConflictMatchUpIdSet.has(matchUpId)) {
    cellContent.classList.add('tmx-plan-conflict-cell');
    cellContent.title = t('schedule.plan.conflictTip');
  }
  // A director's schedule lock — survives Clear and re-scheduling.
  if (matchUpId) applyScheduleLockDecoration(cellContent, cellData);
  if (matchUpId) cell.setAttribute(DATA_MATCHUP_ID, matchUpId);
  if (drawId) cell.setAttribute(DATA_DRAW_ID, drawId);
  // The occupant's own scheduledTime — read by the swap path so the two
  // matchUps trade times along with court/order (a true positional swap).
  if (matchUpId && cellData?.schedule?.scheduledTime) {
    cell.setAttribute(DATA_SCHEDULED_TIME, cellData.schedule.scheduledTime);
  }

  cell.appendChild(cellContent);

  if (cellData?.matchUpId) {
    cell.draggable = true;
    cell.title = `${cellData.eventName || ''} ${cellData.roundName || ''}`.trim();
  }

  // Greyed, not hidden: the matchUps already on a court not in use stay visible where they are.
  if (place.disabled) decorateDisabledCell(cell);
  cell.style.cursor = cell.draggable ? 'grab' : 'pointer';
  return cell;
}

/**
 * The court cells of one row, as slots: each cell's signature is every input `buildCourtCell` draws it from (the
 * mapped cell data with its live score, lateness and conflict annotation; activity; plan tints; lock; the court's use;
 * the wrapper's attributes). Click, drag and drop are handled once, on the grid root (`delegateGridEvents`), from
 * the slot's context.
 */
function describeRowCourtCells(params: {
  row: any;
  ri: number;
  visibleCourts: { court: any; originalIndex: number }[];
  courtPrefix: string;
  emptyCellStyle: string;
  allRows: any[];
  disabledIds: Set<string>;
  cellContext: ReturnType<typeof gridCellContext>;
}): GridSlot[] {
  const { row, ri, visibleCourts, courtPrefix, emptyCellStyle, allRows, disabledIds } = params;
  const { cellConfig, cellDataFor, wrapperStyle } = params.cellContext;
  return visibleCourts.map((visibleCourt): GridSlot => {
    if (!row) return { signature: 'empty', build: () => emptyGridCell(emptyCellStyle) };

    const cellData = row[`${courtPrefix}${visibleCourt.originalIndex}`];
    const courtInfo = visibleCourt.court;
    const courtId = cellData?.schedule?.courtId ?? courtInfo?.courtId ?? '';
    const venueId = cellData?.schedule?.venueId ?? courtInfo?.venueId ?? '';
    const courtOrder = cellData?.schedule?.courtOrder ?? ri + 1;
    const disabled = disabledIds.has(courtInfo?.courtId);

    const data = cellData?.isReserved
      ? { matchUpId: '', isReserved: true, reservation: cellData.reservation, schedule: cellData.schedule }
      : cellDataFor(cellData);
    const id: string | undefined = data.matchUpId || undefined;
    const completed = !!(cellData?.winningSide || isCompletedStatus(cellData?.matchUpStatus));
    const context: GridCellContext = {
      droppable: !disabled && !cellData?.isBlocked,
      rowIndex: ri,
      courtPrefix,
      courtOrder,
      cellData,
      allRows,
      courtId,
      venueId,
    };
    const signature = signatureOf({
      data,
      courtId,
      venueId,
      courtOrder,
      disabled,
      droppable: context.droppable,
      draggable: !!cellData?.matchUpId,
      title: [cellData?.eventName, cellData?.roundName],
      scheduledTime: cellData?.schedule?.scheduledTime,
      activity: cellActivityKey(id, cellData),
      planned: !!id && plannedMatchUpIdSet.has(id),
      planLocked: !!(planContext && id && completed),
      planConflict: !!(planContext && id && plannedConflictMatchUpIdSet.has(id)),
      lock: id && isScheduleLocked(cellData) ? (scheduleLockReason(cellData) ?? '') : null,
    });
    return {
      signature,
      context,
      build: () => buildCourtCell(data, cellData, cellConfig, wrapperStyle, { courtId, venueId, courtOrder, disabled }),
    };
  });
}

function getFilteredMatchUpList(date: string, control: SchedulePageControl | null): { label: string; value: string }[] {
  const catalog = buildCatalog(date);
  const storeState = control?.getStore().getState();
  const filters = storeState?.catalogFilters;
  const showCompleted = storeState?.showCompleted ?? false;
  return catalog
    .filter(
      (m) =>
        !m.isScheduled &&
        (m.sides?.length ?? 0) >= 1 &&
        (showCompleted || !isCompletedStatus(m.matchUpStatus)) &&
        (!filters?.eventType || m.matchUpType === filters.eventType) &&
        (!filters?.eventName || m.eventName === filters.eventName) &&
        (!filters?.drawName || (m.drawName ?? m.drawId) === filters.drawName) &&
        (!filters?.gender || m.gender === filters.gender) &&
        (!filters?.roundName || m.roundName === filters.roundName),
    )
    .map((m) => ({
      label: `${m.eventName} ${m.roundName || ''} — ${matchUpLabel(m)}`.trim(),
      value: m.matchUpId,
    }));
}

/** What a grid cell's click, drag and drop read, recorded when the cell is built. */
interface GridCellContext {
  cellData: any;
  courtId: string;
  venueId: string;
  courtOrder: number;
  rowIndex: number;
  allRows: any[];
  courtPrefix: string;
  /** false on a court not in use and on a blocked slot: nothing may be dropped there */
  droppable: boolean;
}

/** What a row label's click reads. */
interface GridRowContext {
  rowData: any;
  courtPrefix: string;
  courtsData: any[];
}

const gridCellContexts = new WeakMap<HTMLElement, GridCellContext>();
const gridRowContexts = new WeakMap<HTMLElement, GridRowContext>();

/** The nearest element from `target` up to `root` that `contexts` holds, with its context. */
function contextFor<T>(
  contexts: WeakMap<HTMLElement, T>,
  root: HTMLElement,
  target: EventTarget | null,
): { element: HTMLElement; context: T } | undefined {
  let element = target instanceof HTMLElement ? target : null;
  while (element && element !== root) {
    const context = contexts.get(element);
    if (context) return { element, context };
    element = element.parentElement;
  }
  return undefined;
}

function dragPayload(cellData: any): string {
  return JSON.stringify({
    type: 'GRID_MATCHUP',
    matchUp: {
      matchUpId: cellData.matchUpId,
      drawId: cellData.drawId,
      eventId: cellData.eventId,
      eventName: cellData.eventName,
      roundName: cellData.roundName,
      matchUpType: cellData.matchUpType,
      sides: (cellData.sides || []).map((s: any) => ({
        participantName: s.participant?.participantName ?? s.participantName,
        participantId: s.participantId ?? s.participant?.participantId,
      })),
    },
    // The dragged matchUp's origin slot. When it's dropped onto an occupied
    // grid cell, the occupant is relocated here — a true swap. Without this
    // the displaced matchUp would have nowhere to go and fall off the grid.
    source: {
      courtId: cellData.schedule?.courtId,
      venueId: cellData.schedule?.venueId,
      courtOrder: cellData.schedule?.courtOrder,
      scheduledTime: cellData.schedule?.scheduledTime,
      scheduledDate: cellData.schedule?.scheduledDate,
    },
  });
}

function clearDropOutline(cell: HTMLElement): void {
  cell.style.outline = '';
  cell.style.outlineOffset = '';
}

/**
 * Click, drag and drop for every grid cell and row label, bound once on the grid root, which outlives each render.
 * A cell carries no listeners of its own: each render built and bound about six per slot (about 570 slots on a
 * 19-court day), and a cell that can be replaced on its own must not hold closures over the render that built it.
 * The drop itself is the schedule page's (`onMatchUpDrop`); here a drop target only takes the drag and shows the
 * outline.
 */
function delegateGridEvents(root: HTMLElement, callbacks: GridCallbacks): void {
  const cellOf = (event: Event) => contextFor(gridCellContexts, root, event.target);

  root.addEventListener('click', (event: MouseEvent) => {
    const row = contextFor(gridRowContexts, root, event.target);
    if (row) {
      handleSchedule2RowClick(event, {
        executeMethods: callbacks.executeMethods,
        onRefresh: callbacks.onRefresh,
        rowData: row.context.rowData,
        courtPrefix: row.context.courtPrefix,
        courtsData: row.context.courtsData,
      });
      return;
    }
    const hit = cellOf(event);
    if (!hit) return;
    const { element: cell, context } = hit;
    if (cell.draggable && cell.style.opacity === '0.4') return;
    handleSchedule2CellClick(event, {
      cellData: context.cellData,
      courtId: context.courtId,
      venueId: context.venueId,
      courtOrder: context.courtOrder,
      scheduledDate: currentDate,
      allRows: context.allRows,
      courtPrefix: context.courtPrefix,
      rowIndex: context.rowIndex,
      onRefresh: callbacks.onRefresh,
      executeMethods: callbacks.executeMethods,
      matchUpListProvider: () => getFilteredMatchUpList(currentDate, activeControl),
      findCatalogItem: (mid: string) => buildCatalog(currentDate).find((m) => m.matchUpId === mid),
    });
  });

  root.addEventListener('dragstart', (event: DragEvent) => {
    const hit = cellOf(event);
    if (!hit?.context.cellData?.matchUpId || !hit.element.draggable || !event.dataTransfer) return;
    event.dataTransfer.setData('application/json', dragPayload(hit.context.cellData));
    // Marker so the Now-strip dragover affordance can detect a grid-sourced
    // drag without reading the (drag-protected) payload mid-drag.
    event.dataTransfer.setData(GRID_DRAG_MARKER, '1');
    event.dataTransfer.effectAllowed = 'move';
    hit.element.style.opacity = '0.4';
  });

  root.addEventListener('dragend', (event: DragEvent) => {
    const hit = cellOf(event);
    if (hit) hit.element.style.opacity = '';
  });

  root.addEventListener('dragover', (event: DragEvent) => {
    const hit = cellOf(event);
    if (!hit?.context.droppable) return;
    event.preventDefault();
    hit.element.style.outline = '2px solid var(--sp-accent-focus)';
    hit.element.style.outlineOffset = '-2px';
    if (event.dataTransfer) event.dataTransfer.dropEffect = 'move';
  });

  root.addEventListener('dragleave', (event: DragEvent) => {
    const hit = cellOf(event);
    if (hit?.context.droppable) clearDropOutline(hit.element);
  });

  root.addEventListener('drop', (event: DragEvent) => {
    const hit = cellOf(event);
    if (!hit?.context.droppable) return;
    event.preventDefault();
    clearDropOutline(hit.element);
  });
}

// ============================================================================
// Court Visibility
// ============================================================================

/** The matchUpIds on each court, keyed by courtId; every court has an entry. */
function getCourtMatchUpIds(rows: any[], courtsData: any[], courtPrefix: string): Map<string, string[]> {
  const ids = new Map<string, string[]>();
  for (const court of courtsData) ids.set(court.courtId, []);
  for (const row of rows) {
    for (let ci = 0; ci < courtsData.length; ci++) {
      const cellData = row[`${courtPrefix}${ci}`];
      if (cellData?.matchUpId) ids.get(courtsData[ci].courtId)?.push(cellData.matchUpId);
    }
  }
  return ids;
}

/** What the court-visibility corner and its popover need to know about the courts. */
type CourtVisibility = {
  allCourtsData: any[];
  /** matchUpIds per court, hidden courts included */
  courtMatchUpIds: Map<string, string[]>;
  /** matchUps added to hidden courts since the court list was last opened */
  newOnHidden: Map<string, string[]>;
  /** `close`: a whole-list action (Show all, Hide empty) is done with the list, so it closes it (CA 2026-12-21). */
  onVisibilityChanged: (options?: { close?: boolean }) => void;
};

function countNew(newOnHidden: Map<string, string[]>): number {
  let total = 0;
  for (const ids of newOnHidden.values()) total += ids.length;
  return total;
}

function destroyVisibilityTip(): void {
  if (visibilityTip) {
    visibilityTip.destroy();
    visibilityTip = null;
  }
}

const POPOVER_BUTTON_CLASS = 'button font-medium';
const POPOVER_BUTTON_STYLE = 'font-size: 0.6875rem; padding: 2px 8px; border-radius: 4px; cursor: pointer;';

function buildVisibilityPopover({
  allCourtsData,
  courtMatchUpIds,
  newOnHidden,
  onVisibilityChanged,
}: CourtVisibility): HTMLElement {
  const countOn = (courtId: string) => courtMatchUpIds.get(courtId)?.length ?? 0;
  const pop = document.createElement('div');
  pop.dataset.courtVisibilityList = 'true';
  pop.className = 'tmx-court-visibility';

  // quick actions, with the list's close button at the right: a change keeps the list open, so it needs one
  const actions = document.createElement('div');
  actions.className = 'tmx-court-visibility-actions';

  const closeBtn = document.createElement('button');
  closeBtn.type = 'button';
  closeBtn.dataset.courtVisibilityClose = 'true';
  closeBtn.setAttribute(ARIA_LABEL, t(CLOSE_KEY));
  closeBtn.title = t(CLOSE_KEY);
  closeBtn.textContent = '\u00D7';
  closeBtn.style.cssText =
    'margin-left: auto; background: none; border: none; cursor: pointer; font-size: 1rem; line-height: 1;' +
    ' padding: 0 2px; color: var(--chc-text-primary);';
  closeBtn.addEventListener('click', destroyVisibilityTip);

  const showAllBtn = document.createElement('button');
  showAllBtn.className = POPOVER_BUTTON_CLASS;
  showAllBtn.style.cssText = POPOVER_BUTTON_STYLE;
  showAllBtn.textContent = t('schedule.showAll');
  showAllBtn.addEventListener('click', () => {
    showAllCourts();
    onVisibilityChanged({ close: true });
  });

  const hideEmptyBtn = document.createElement('button');
  hideEmptyBtn.className = POPOVER_BUTTON_CLASS;
  hideEmptyBtn.style.cssText = POPOVER_BUTTON_STYLE;
  hideEmptyBtn.textContent = t('schedule.hideEmpty');
  hideEmptyBtn.addEventListener('click', () => {
    for (const court of allCourtsData) {
      if (countOn(court.courtId) === 0) hideCourt(court.courtId);
    }
    onVisibilityChanged({ close: true });
  });

  actions.appendChild(showAllBtn);
  actions.appendChild(hideEmptyBtn);
  actions.appendChild(closeBtn);
  pop.appendChild(actions);

  if (newOnHidden.size) {
    const showNewBtn = document.createElement('button');
    showNewBtn.className = POPOVER_BUTTON_CLASS;
    showNewBtn.style.cssText =
      POPOVER_BUTTON_STYLE +
      ' margin-bottom: 8px; width: 100%;' +
      ' background: var(--tmx-fill-caution); color: var(--tmx-fill-caution-ink); border-color: var(--tmx-fill-caution);';
    showNewBtn.textContent = t('schedule.showCourtsWithNew', { count: newOnHidden.size });
    showNewBtn.addEventListener('click', () => {
      for (const courtId of newOnHidden.keys()) showCourt(courtId);
      onVisibilityChanged();
    });
    pop.appendChild(showNewBtn);
  }

  // Long lists scroll independently so actions and the reveal setting remain reachable.
  const list = document.createElement('div');
  list.className = 'tmx-court-visibility-rows';
  pop.appendChild(list);
  // court list grouped by venue
  const venueMap = new Map<string, any[]>();
  for (const court of allCourtsData) {
    const key = court.venueName || court.venueId || '';
    if (!venueMap.has(key)) venueMap.set(key, []);
    venueMap.get(key)!.push(court);
  }

  for (const [venueName, courts] of venueMap) {
    if (venueMap.size > 1) {
      const venueLabel = document.createElement('div');
      venueLabel.style.cssText =
        'font-size: 0.5625rem; font-weight: 700; text-transform: uppercase; letter-spacing: 0.5px; color: var(--chc-text-primary); margin: 6px 0 2px;';
      venueLabel.textContent = venueName;
      list.appendChild(venueLabel);
    }

    for (const court of courts) {
      const count = countOn(court.courtId);
      const added = newOnHidden.get(court.courtId)?.length ?? 0;
      const isHidden = hiddenCourtIds.has(court.courtId);

      const row = document.createElement('label');
      if (!count) row.className = 'is-empty';

      const checkbox = document.createElement('input');
      checkbox.type = 'checkbox';
      checkbox.checked = !isHidden;
      checkbox.dataset.visibilityCourt = court.courtId;
      checkbox.addEventListener('change', () => {
        if (checkbox.checked) {
          showCourt(court.courtId);
        } else {
          hideCourt(court.courtId, courtMatchUpIds.get(court.courtId));
        }
        onVisibilityChanged();
      });

      const name = document.createElement('span');
      name.className = 'tmx-court-visibility-name';
      name.textContent = court.courtName || court.courtId;
      name.title = court.courtName || court.courtId;

      const badge = document.createElement('span');
      badge.className = 'tmx-court-visibility-count';
      badge.textContent = count > 0 ? `${count}` : t('schedule.empty');

      row.appendChild(checkbox);
      row.appendChild(name);
      if (added) {
        const fresh = document.createElement('span');
        fresh.style.cssText = 'font-size: 0.625rem; font-weight: 700; color: var(--tmx-status-warning);';
        fresh.textContent = t('schedule.newOnCourt', { count: added });
        row.appendChild(fresh);
      }
      row.appendChild(badge);
      list.appendChild(row);
    }
  }

  // Off by default: hiding a court is a choice, so a new matchUp is flagged rather than shown.
  const reveal = document.createElement('label');
  reveal.className = 'tmx-court-visibility-reveal';
  reveal.title = t('schedule.revealHiddenOnNewHint');
  const revealBox = document.createElement('input');
  revealBox.type = 'checkbox';
  revealBox.checked = readRevealHiddenOnNew();
  revealBox.setAttribute('aria-description', t('schedule.revealHiddenOnNewHint'));
  revealBox.addEventListener('change', () => writeRevealHiddenOnNew(revealBox.checked));
  const revealText = document.createElement('span');
  revealText.textContent = t('schedule.revealHiddenOnNew');
  reveal.appendChild(revealBox);
  reveal.appendChild(revealText);
  pop.appendChild(reveal);

  return pop;
}

function buildGridHeaders(params: {
  grid: HTMLElement;
  stickyHeader: string;
  courtsData: any[];
  courtCount: number;
  emptyCount: number;
  handleAddVenue: () => void;
  visibility?: CourtVisibility;
  scheduledDate?: string;
  disabledIds?: Set<string>;
  onUseChanged?: () => void;
}): HTMLElement[] {
  const {
    grid,
    stickyHeader,
    courtsData,
    courtCount,
    emptyCount,
    handleAddVenue,
    visibility,
    scheduledDate,
    disabledIds,
    onUseChanged,
  } = params;
  const corner = document.createElement('div');
  corner.style.cssText =
    stickyHeader +
    '; left: 0; z-index: 3; color: var(--sp-muted); cursor: pointer;' +
    DISPLAY_FLEX +
    '; align-items: center; justify-content: center; gap: 4px;';

  corner.dataset.courtVisibility = 'true';
  const eyeIcon = document.createElement('i');
  eyeIcon.className = hiddenCourtIds.size > 0 ? 'fa-solid fa-eye-slash' : 'fa-solid fa-eye';
  eyeIcon.style.cssText = 'font-size: 0.75rem;';
  corner.appendChild(eyeIcon);

  // The badge counts hidden courts; while a hidden court has a matchUp added out of sight it turns caution and
  // counts those matchUps instead, until the court list is opened.
  let badge: HTMLElement | undefined;
  const showHiddenCount = () => {
    if (!badge) return;
    badge.style.background = 'var(--tmx-fill-accent)';
    badge.style.color = 'var(--chc-on-link)';
    badge.textContent = String(hiddenCourtIds.size);
    corner.title = '';
  };
  if (hiddenCourtIds.size > 0) {
    badge = document.createElement('span');
    badge.style.cssText =
      'font-size: 0.5625rem; font-weight: 700; border-radius: 50%; min-width: 14px; height: 14px; display: inline-flex; align-items: center; justify-content: center;';
    corner.appendChild(badge);
    const added = visibility ? countNew(visibility.newOnHidden) : 0;
    if (added) {
      badge.style.background = 'var(--tmx-fill-caution)';
      badge.style.color = 'var(--tmx-fill-caution-ink)';
      badge.textContent = String(added);
      corner.title = t('schedule.newOnHiddenCourts', { count: added });
    } else {
      showHiddenCount();
    }
  }

  openVisibilityTip = null;
  if (visibility) {
    const open = () => {
      destroyVisibilityTip();
      const content = buildVisibilityPopover(visibility);
      // Opening the list is seeing it: the rows above still say what was added, and the corner stops flagging it.
      acknowledgeHiddenCourts(visibility.courtMatchUpIds);
      visibility.newOnHidden = new Map();
      showHiddenCount();
      visibilityTip = tippy(corner, {
        content,
        theme: 'light-border',
        trigger: 'manual',
        interactive: true,
        placement: PLACEMENT_BOTTOM_START,
        appendTo: () => document.body,
      });
      visibilityTip.show();
    };
    openVisibilityTip = open;
    corner.addEventListener('click', () => {
      // A second click on the corner closes the court list, as a second click on a cell closes its menu.
      if (isReclick(visibilityTip)) {
        destroyVisibilityTip();
        return;
      }
      open();
    });
  }

  grid.appendChild(corner);

  const courtHeaders: HTMLElement[] = [];
  const showCourtIdentifiers = () => scheduleConfig.get().court_identifiers !== false;
  for (let ci = 0; ci < courtCount; ci++) {
    const court = courtsData[ci];
    const courtName = court.courtName || `Court ${ci + 1}`;
    const th = document.createElement('div');
    th.style.cssText = stickyHeader + '; cursor: pointer;';
    th.title = courtName;
    th.dataset.courtHeader = court.courtId;
    th.textContent = showCourtIdentifiers() ? courtName : '';
    if (disabledIds?.has(court.courtId)) decorateDisabledHeader(th, courtName);
    th.addEventListener('click', (e: MouseEvent) => {
      e.stopPropagation();
      // A second click on the header closes its menu rather than opening it again.
      if (isReclick(getTipster())) {
        destroyTipster();
        return;
      }
      const visible = showCourtIdentifiers();
      const addremove = visible ? t('remove') : t('add');
      const courtInfo = { courtId: court.courtId, courtName };
      const columnShim = {
        updateDefinition: ({ title }: { title: string }) => {
          th.textContent = showCourtIdentifiers() ? title : '';
          th.title = title;
        },
      };
      tipster({
        target: e.currentTarget as HTMLElement,
        options: [
          {
            option: `${addremove} ${t('settings.courtidentifiers')}`,
            onClick: () => {
              scheduleConfig.set({ court_identifiers: !visible });
              const showing = showCourtIdentifiers();
              for (let i = 0; i < courtHeaders.length; i++) {
                const c = courtsData[i];
                const name = c?.courtName || `Court ${i + 1}`;
                courtHeaders[i].textContent = showing ? name : '';
              }
            },
          },
          {
            option: t('rename'),
            onClick: () => renameCourt({ column: columnShim, courtInfo }),
          },
          {
            option: 'Print court card(s)',
            onClick: () => printCourtMatchUpCards({ courtId: court.courtId, courtName, scheduledDate }),
          },
          {
            option: t('schedule.lateness.title'),
            onClick: () => openCourtTiming(court.courtId),
          },
          ...headerUseOptions(court.courtId, courtName, scheduledDate, onUseChanged),
        ],
      });
    });
    courtHeaders.push(th);
    grid.appendChild(th);
  }

  for (let ei = 0; ei < emptyCount; ei++) {
    const th = document.createElement('div');
    th.style.cssText = stickyHeader + '; opacity: 0.6;';
    if (ei === 0) {
      th.dataset.addVenue = 'true';
      const addVenueLabel = t('pages.venues.addVenue.title');
      if (courtCount === 0) {
        th.innerHTML = `<button style="font-size: 0.6875rem; font-weight: 600; padding: 3px 10px; border-radius: 6px; border: 1px solid var(--tmx-accent-blue); background: var(--tmx-bg-primary); color: var(--tmx-accent-blue); cursor: pointer;">${addVenueLabel}</button>`;
      } else {
        th.innerHTML = `<span style="font-weight: normal; color: var(--tmx-accent-blue); cursor: pointer;">${addVenueLabel}</span>`;
      }
      th.style.cursor = 'pointer';
      th.addEventListener('click', (e) => {
        e.stopPropagation();
        handleAddVenue();
      });
    }
    grid.appendChild(th);
  }

  return courtHeaders;
}

/** Don't use / use again — official schedule only, so Plan mode (a scenario) offers none. */
function headerUseOptions(
  courtId: string,
  courtName: string,
  scheduledDate?: string,
  onUseChanged?: () => void,
): { option: string; onClick: () => void }[] {
  if (planContext || !scheduledDate || !onUseChanged) return [];
  return courtUseMenuOptions({
    matchUps: getCachedAllMatchUps().matchUps ?? [],
    onDone: onUseChanged,
    date: scheduledDate,
    courtName,
    courtId,
  });
}

function buildInteractiveGrid(selectedDate: string, callbacks: GridCallbacks): InteractiveGrid {
  const TIME_COL_WIDTH = GRID_TIME_COL_WIDTH_PX;
  const MIN_PLACEHOLDER_ROWS = 8;

  const root = document.createElement('div');
  root.style.cssText = 'width: 100%; height: 100%; overflow: auto; overscroll-behavior: contain;';
  gridRootElement = root;
  delegateGridEvents(root, callbacks);

  const handleAddVenue = () => {
    addVenue((result: any) => {
      if (result?.success) {
        // addVenue bypasses our executeMethods invalidation hook — the
        // new court column would never appear on refresh without an
        // explicit cache drop here (Journey 41 caught this).
        invalidateMatchUpCaches();
        // Refresh in place via the grid's own rebuild path (matches every
        // other mutation in this file). A full tab re-render tore down the
        // entire tab and short-circuited back to a router navigate when
        // currentDate happened to be empty, so the new venue's column would
        // silently fail to appear.
        callbacks.onRefresh();
      }
    }, COMPETITION_ENGINE);
  };

  // The grid this root shows, and what each of its slots was drawn from (`planGridReconcile`).
  let mounted:
    | { grid: HTMLElement; frame: GridFrame; slotNodes: HTMLElement[]; chrome: HTMLElement[]; rowLabels: HTMLElement[] }
    | undefined;

  function render(date: string): void {
    // Tournament-level minCourtGridRows extension wins over the hardcoded
    // default so all directors editing the tournament see the same grid
    // density once anyone has nudged the Rows stepper in the header.
    const extensionMinRows = readScheduleDisplayConfig().minCourtGridRows;
    const minCourtGridRows = extensionMinRows ?? DEFAULT_MIN_COURT_GRID_ROWS;
    const scheduleResult = getScheduleGridData(date, { minCourtGridRows });

    // Shallow-clone each row so the reserved-cell injection below never mutates the CACHED schedule
    // rows. Without this, a prior render's reserved cell lingers in the cache and ghosts alongside the
    // new one when the projection changes under live refresh (a peer reschedules to a different slot).
    const rows: any[] = (scheduleResult.rows || []).map((row: any) => ({ ...row }));
    const allCourtsData: any[] = scheduleResult.courtsData || [];
    const courtPrefix: string = scheduleResult.courtPrefix || 'C|';
    const disabledIds = gridDisabledCourtIds(date);

    // Overlay read-only reserved cells (other facility-sharing tournaments' court occupancy) into the
    // empty slots of the owned grid. Data is a slim projection cached by reservedCells — no records
    // are loaded. Runs before conflict annotation so a reserved slot participates in nothing else.
    const primaryTournamentId = getCachedTournamentInfo()?.tournamentInfo?.tournamentId ?? '';
    mergeReservedCellsIntoRows(rows, getReservedCellsForDate(date, primaryTournamentId), allCourtsData, courtPrefix);

    // Run proConflicts and annotate cell data with issue styling info
    if (allCourtsData.length) annotateConflicts(rows, allCourtsData, courtPrefix, date);

    // Court visibility: the matchUps on each court, then filter to visible courts
    const courtMatchUpIds = getCourtMatchUpIds(rows, allCourtsData, courtPrefix);
    pruneHiddenCourts(allCourtsData.map((c) => c.courtId));

    // A matchUp added to a hidden court out of sight is flagged, or its court shown if the user asked for that.
    let newOnHidden = newMatchUpsOnHiddenCourts(courtMatchUpIds);
    if (newOnHidden.size && readRevealHiddenOnNew()) {
      for (const courtId of newOnHidden.keys()) showCourt(courtId);
      newOnHidden = new Map();
    }

    // Build visible courts with mapping to original indices (for cell data lookup)
    const visibleCourts: { court: any; originalIndex: number }[] = [];
    for (let i = 0; i < allCourtsData.length; i++) {
      if (!hiddenCourtIds.has(allCourtsData[i].courtId)) {
        visibleCourts.push({ court: allCourtsData[i], originalIndex: i });
      }
    }
    const courtsData = visibleCourts.map((vc) => vc.court);
    const courtCount = courtsData.length;
    // The cell layout follows the courts on screen unless the user has chosen one; a fixed layout
    // needs wider columns than the classic cell, and draws its own cards in place of ruled lines.
    const layout = cellLayouts.resolveCellLayout(courtCount);
    latestCellLayout = layout;
    const fixedLayout = layout !== 'classic';
    const MIN_COURT_WIDTH = cellLayouts.layoutMinCourtWidth(layout, readUserMinCourtWidth());

    // Calculate placeholder columns to fill remaining space (always at least 1 for "Add venue")
    const emptyCalc = MINIMUM_SCHEDULE_COLUMNS - courtCount;
    const emptyCount = emptyCalc <= 0 ? 1 : emptyCalc;
    const totalColumns = courtCount + emptyCount;

    // Ensure we have enough rows to display even when no courts
    const displayRows = rows.length || MIN_PLACEHOLDER_ROWS;

    const gridStyle = [
      'display: grid',
      // Classic: a 1px gap over a line-coloured ground is the ruled grid. Fixed layouts: the gaps are the grid.
      `gap: ${columnGapPx(layout)}px`,
      // The ground is its own layer (gridGround), under the time and court columns only; isolation keeps it
      // above whatever is behind the grid and below every cell.
      'position: relative',
      'isolation: isolate',
      'box-sizing: border-box',
      `padding-inline-end: ${trailingGapPx(layout)}px`,
      `min-width: ${gridMinWidthPx(layout, totalColumns, MIN_COURT_WIDTH)}px`,
      `grid-template-columns: ${TIME_COL_WIDTH}px repeat(${totalColumns}, minmax(${MIN_COURT_WIDTH}px, 1fr))`,
    ].join('; ');

    const STICKY_HEADER = [
      POSITION_STICKY,
      // top tracks the sticky strip above (set on the scroll wrapper). When
      // the strip is hidden the var resolves to 0px so headers stick to the
      // viewport top.
      'top: var(--strip-offset, 0px)',
      'z-index: 2',
      'background: var(--sp-panel-bg)',
      'padding: 6px 4px',
      FONT_SIZE_11,
      'font-weight: 700',
      'text-align: center',
      'white-space: nowrap',
      'overflow: hidden',
      'text-overflow: ellipsis',
    ].join('; ');

    const STICKY_ROW = [
      POSITION_STICKY,
      'left: 0',
      'z-index: 1',
      'background: var(--sp-panel-bg)',
      'padding: 6px 4px',
      FONT_SIZE_11,
      'font-weight: 600',
      'color: var(--sp-muted)',
      DISPLAY_FLEX,
      'align-items: center',
      'justify-content: center',
    ].join('; ');

    // A court's empty slot: in a fixed layout it is bare ground, so only real slots are drawn.
    const EMPTY_CELL = fixedLayout
      ? `min-height: ${LAYOUT_CELL_MIN_HEIGHT};`
      : 'min-height: 60px; background: var(--sp-panel-bg); opacity: 0.4;';
    // A placeholder column has no court, so it has no cells: its slots only hold the row height, over no ground.
    const PLACEHOLDER_CELL = fixedLayout ? `min-height: ${LAYOUT_CELL_MIN_HEIGHT};` : 'min-height: 60px;';

    // A change made in the court list: redraw, then reopen the list on the new corner (`openVisibilityTip`), unless
    // the change was a whole-list action, which leaves nothing more to choose there.
    const onVisibilityChanged = ({ close = false }: { close?: boolean } = {}) => {
      // The reopened list is new elements: put the focus back on the court the operator was on.
      const focusedCourt = (document.activeElement as HTMLElement | null)?.dataset?.visibilityCourt;
      destroyVisibilityTip();
      render(date);
      refreshActiveStrip(date);
      if (close) return;
      openVisibilityTip?.();
      if (focusedCourt)
        document
          .querySelector<HTMLElement>(
            `[data-court-visibility-list] [data-visibility-court="${CSS.escape(focusedCourt)}"]`,
          )
          ?.focus();
    };
    // The corner, court headers and placeholder headers: rebuilt on every render, cheap, and their handlers close
    // over this render's courts. Built off-grid, then placed.
    const scratch = document.createElement('div');
    const courtHeaders = buildGridHeaders({
      grid: scratch,
      stickyHeader: STICKY_HEADER,
      courtsData,
      courtCount,
      emptyCount,
      handleAddVenue,
      visibility: { allCourtsData, courtMatchUpIds, newOnHidden, onVisibilityChanged },
      scheduledDate: date,
      disabledIds,
      onUseChanged: () => {
        // a court or venue changed use state: re-read courts and matchUps, then redraw
        invalidateMatchUpCaches();
        callbacks.onRefresh();
      },
    });
    const chrome = Array.from(scratch.children) as HTMLElement[];

    // ── Data rows ──

    const rowLabels: HTMLElement[] = [];
    const rowSlots: GridSlot[][] = [];
    const cellContext = gridCellContext(layout);
    for (let ri = 0; ri < displayRows; ri++) {
      const row = ri < rows.length ? rows[ri] : null;

      const rowCell = document.createElement('div');
      rowCell.style.cssText = STICKY_ROW + (row ? '; cursor: pointer;' : '');
      rowCell.textContent = String(ri + 1);
      if (row) gridRowContexts.set(rowCell, { rowData: row, courtPrefix, courtsData });
      rowLabels.push(rowCell);

      const placeholders: GridSlot[] = [];
      // Placeholder cells for empty columns
      for (let ei = 0; ei < emptyCount; ei++) {
        placeholders.push({ signature: 'placeholder', build: () => emptyGridCell(PLACEHOLDER_CELL) });
      }
      rowSlots.push([
        ...describeRowCourtCells({
          row,
          ri,
          visibleCourts,
          courtPrefix,
          emptyCellStyle: EMPTY_CELL,
          allRows: rows,
          disabledIds,
          cellContext,
        }),
        ...placeholders,
      ]);
    }
    const slots = rowSlots.flat();
    const frame: GridFrame = {
      key: signatureOf({
        date,
        layout,
        minCourtWidth: MIN_COURT_WIDTH,
        totalColumns,
        courts: courtsData.map((court) => court.courtId),
        courtPrefix,
        displayRows,
        plan: !!planContext,
        language: i18next.language,
      }),
      signatures: slots.map((slot) => slot.signature),
    };

    const plan = mounted && root.firstChild === mounted.grid ? planGridReconcile(mounted.frame, frame) : undefined;
    if (mounted && plan && !plan.rebuild && mounted.chrome.length === chrome.length) {
      // Same shape: place the new headers and row labels, and replace only the cells whose inputs changed. A kept
      // cell takes this render's context, so a click or a drop reads this render's rows.
      const kept = mounted;
      kept.chrome.forEach((node, i) => node.replaceWith(chrome[i]));
      kept.rowLabels.forEach((node, i) => node.replaceWith(rowLabels[i]));
      for (const i of plan.changed) {
        const node = slots[i].build();
        kept.slotNodes[i].replaceWith(node);
        kept.slotNodes[i] = node;
      }
      kept.slotNodes.forEach((node, i) => {
        const context = slots[i].context;
        if (context) gridCellContexts.set(node, context);
      });
      // A conflict hover paints the cells its issues name and clears them on mouseleave, which a replaced cell never
      // fires: drop it as the full rebuild did, so a kept cell is never left painted.
      for (const node of kept.grid.querySelectorAll(`.${CONFLICT_HOVER_CLASS}`)) {
        node.classList.remove(CONFLICT_HOVER_CLASS);
      }
      mounted = { grid: kept.grid, frame, slotNodes: kept.slotNodes, chrome, rowLabels };
    } else {
      root.innerHTML = '';
      const grid = document.createElement('div');
      grid.dataset.cellLayout = layout;
      grid.style.cssText = gridStyle;
      grid.append(gridGround(courtCount, fixedLayout), ...chrome);
      const slotNodes: HTMLElement[] = [];
      rowSlots.forEach((row, ri) => {
        grid.appendChild(rowLabels[ri]);
        for (const slot of row) {
          const node = slot.build();
          if (slot.context) gridCellContexts.set(node, slot.context);
          slotNodes.push(node);
          grid.appendChild(node);
        }
      });
      root.appendChild(grid);
      mounted = { grid, frame, slotNodes, chrome, rowLabels };
    }

    // ── Apply issue indicators to court headers and row labels ──
    // Use allTournamentMatchUps-based proConflicts (annotateConflicts' cell data misses some conflict types)
    applyHeaderRowIssueIndicators(courtHeaders, rowLabels, courtsData, date);
    // A search stays shown across a redraw: replaced cells take it again, kept ones keep it.
    reapplyGridSearch();
  }

  // Initial render
  render(selectedDate);

  return {
    element: root,
    rebuild: (date: string) => render(date),
  };
}

// ============================================================================
// Factory Data Helpers
// ============================================================================

/** Pull side participant IDs out of a factory matchUp (handles team/individual nesting). */
function extractParticipantIds(matchUp: any): string[] {
  const ids: string[] = [];
  for (const side of matchUp?.sides ?? []) {
    const participant = side.participant;
    if (!participant) {
      const sideId = side.participantId;
      if (sideId) ids.push(sideId);
      continue;
    }
    if (participant.individualParticipantIds?.length) {
      // Single variadic push rather than one per id — SonarJS flags repeated
      // `Array#push()` at the same scope.
      ids.push(...participant.individualParticipantIds);
    } else if (participant.participantId) {
      ids.push(participant.participantId);
    }
  }
  return ids;
}

/**
 * The day's non-SCHEDULED availability blocks, loaded once.
 *
 * Building an `AvailabilityEngine` costs an `init(tournamentRecord)` over every
 * venue and court. The banner, the idle-court runway and the mid-match edge all
 * need the same list, and `checkBlockInterruption` builds its own on every drop
 * — doing it per strip cell as well would multiply a per-tournament cost by the
 * court count on every 30-second tick.
 *
 * SCHEDULED blocks are excluded here rather than at each call site: they are
 * matchUps, already drawn as cells, and no consumer of this wants them.
 */
function loadDayBlocks(date: string): any[] {
  const tournamentRecord = readTournamentRecord();
  if (!tournamentRecord) return [];

  let engine: any;
  try {
    engine = new AvailabilityEngine();
    engine.init(tournamentRecord);
  } catch {
    return [];
  }

  try {
    return (engine.getDayBlocks(date) || []).filter((block: any) => block?.type !== 'SCHEDULED');
  } catch {
    return [];
  }
}

/**
 * Build a courtId → ActiveStripCourtBlock map describing which availability
 * blocks are active on each court right now. Used by the live strip to
 * surface PRACTICE / MAINTENANCE / RESERVED time windows that aren't
 * matchUps. Excludes SCHEDULED blocks since those are already shown as
 * cells in the grid.
 */
function buildCurrentCourtBlocks(date: string, dayBlocks: any[]): Record<string, ActiveStripCourtBlock> {
  const tournamentRecord = readTournamentRecord();
  if (!tournamentRecord) return {};

  const blocks = dayBlocks;
  if (!blocks.length) return {};

  // Use the strip's date as the time anchor so painted blocks on a non-today
  // date (e.g. tournament startDate) still surface as active when the
  // operator is working at the matching time-of-day.
  const now = venueNowOnDate(date);
  // A date the venue has not reached has no "now" on it, so nothing painted on
  // it is in effect. Without this the evening before an event marks every block
  // earlier than the current time-of-day as active on tomorrow's strip.
  if (!now) return {};
  const courtBlocks: Record<string, ActiveStripCourtBlock> = {};
  const activeRegsByCourtId = getActiveRegistrationNamesByCourtId({
    tournamentRecord,
    date,
    currentHM: formatHM(now),
  });

  for (const block of blocks) {
    if (!block.start || !block.end || !block.court?.courtId) continue;

    const start = new Date(block.start);
    const end = new Date(block.end);
    if (Number.isNaN(start.getTime()) || Number.isNaN(end.getTime())) continue;
    if (now < start || now >= end) continue;

    const courtId = block.court.courtId;
    if (courtBlocks[courtId]) continue;

    const registrantNames = block.type === 'PRACTICE' ? activeRegsByCourtId[courtId] : undefined;
    const detail = registrantNames?.length ? registrantNames.join(', ') : block.reason || undefined;

    // Type and window are separate fields so the banner stacks them: the window gets its own line
    // and is never ellipsized at the column floor. The banner drops a detail that repeats the type.
    courtBlocks[courtId] = {
      type: block.type,
      label: block.type,
      timeRange: `${formatHM(start)}–${formatHM(end)}`,
      detail,
    };
  }

  return courtBlocks;
}

/**
 * `HH:MM` from a **naive** Date — one built from a zone-less
 * `YYYY-MM-DDTHH:MM:SS` string (court block bounds, `venueNowOnDate`).
 *
 * Raw accessors are correct here and a venue-zone conversion would be the bug:
 * these values were never instants, so their digits are already venue wall
 * clock, and parsing-then-reading in the same browser zone hands them back
 * unchanged. See the "What is NOT an instant" note in `venueTimeFrame.ts`.
 */
function formatHM(d: Date): string {
  const hh = String(d.getHours()).padStart(2, '0');
  const mm = String(d.getMinutes()).padStart(2, '0');
  return `${hh}:${mm}`;
}

/** Translate the factory schedule snapshot into the active-strip pure-logic shape. */
function buildActiveStripData(date: string): ActiveStripPanelData {
  const extensionMinRows = readScheduleDisplayConfig().minCourtGridRows;
  const result = getCachedScheduleMatchUps(date, {
    minCourtGridRows: extensionMinRows ?? DEFAULT_MIN_COURT_GRID_ROWS,
  });

  const rows: any[] = result.rows ?? [];
  const allCourtsData: any[] = result.courtsData ?? [];
  const courtPrefix: string = result.courtPrefix ?? 'C|';

  // Cache the full snapshot so the strip's delegated click handler can resolve
  // cellData via courtId + rowIndex without re-querying the engine.
  latestStripSnapshot = { rows, courtPrefix, courtsData: allCourtsData };

  // Mirror gridView's visible-court filter so the strip and grid agree
  const visibleCourts: { court: any; originalIndex: number }[] = [];
  for (let i = 0; i < allCourtsData.length; i++) {
    if (!hiddenCourtIds.has(allCourtsData[i].courtId)) {
      visibleCourts.push({ court: allCourtsData[i], originalIndex: i });
    }
  }

  const columns = visibleCourts.map(({ court, originalIndex }) => ({
    courtId: court.courtId,
    cells: rows.map((row) => {
      const official = row?.[`${courtPrefix}${originalIndex}`];
      if (!official?.matchUpId) return null;
      // A live-scored match is on court now: as IN_PROGRESS the strip shows it LIVE (not NEXT) with its score.
      const cell = withLiveScore(official, liveScoreFor);
      return {
        matchUpId: cell.matchUpId,
        drawId: cell.drawId,
        roundNumber: cell.roundNumber,
        matchUpStatus: cell.matchUpStatus,
        winningSide: cell.winningSide,
        // A pending matchUp only surfaces on the strip once it's been called to
        // court; the strip's computeActiveStripCell keys off calledAt.
        calledAt: cell.schedule?.calledAt,
        hasScore: !!(cell.score?.scoreStringSide1 || cell.score?.scoreStringSide2),
        participantIds: extractParticipantIds(cell),
        // Stash the raw factory cell so the panel's renderCell can build the
        // same grid-cell DOM (eventName, sides, score, etc.) as the grid below.
        payload: cell,
      };
    }),
  }));

  const courts = visibleCourts.map(({ court }) => ({
    courtId: court.courtId,
    label: court.courtName ?? court.courtId,
  }));

  // Match the grid's grid-template-columns (sticky row-number col + visible
  // courts + placeholder columns) so the strip's leading spacer + court cells
  // line up exactly with the grid below.
  const courtCount = visibleCourts.length;
  const emptyCalc = MINIMUM_SCHEDULE_COLUMNS - courtCount;
  const emptyCount = emptyCalc <= 0 ? 1 : emptyCalc;
  const totalColumns = courtCount + emptyCount;
  // The same floor the grid below uses, so the strip's columns stay over the grid's.
  latestCellLayout = cellLayouts.resolveCellLayout(courtCount);
  const minCourtWidthPx = cellLayouts.layoutMinCourtWidth(latestCellLayout, readUserMinCourtWidth());
  const gridTemplateColumns = `${GRID_TIME_COL_WIDTH_PX}px repeat(${totalColumns}, minmax(${minCourtWidthPx}px, 1fr))`;
  const minWidth = `${gridMinWidthPx(latestCellLayout, totalColumns, minCourtWidthPx)}px`;

  const dayBlocks = loadDayBlocks(date);
  const courtBlocks = buildCurrentCourtBlocks(date, dayBlocks);
  const { courtUpcomingBlocks, courtBlockEdges } = buildCourtBlockSignals(date, dayBlocks, columns, courtBlocks);

  // "Should have started by now" is only a question about today, and only on the
  // venue's clock — a director west of the tournament would otherwise read the
  // day as running late from the moment they opened it. Every other date is
  // history or plan, where nothing can be overdue.
  const dueMatchUpIds = date === todayIso() ? computeDueMatchUps(columns as any, venueNowClock()) : [];

  return {
    grid: { columns },
    courts,
    courtBlocks,
    courtUpcomingBlocks,
    courtBlockEdges,
    dueMatchUpIds,
    gridTemplateColumns,
    minWidth,
  };
}

/** Venue-local minutes from midnight for a naive block bound. See `formatHM` on why the raw accessors are right. */
function naiveMinutes(value: string | Date): number | undefined {
  const d = value instanceof Date ? value : new Date(value);
  if (Number.isNaN(d.getTime())) return undefined;
  return d.getHours() * 60 + d.getMinutes();
}

/** `HH:MM` to venue-local minutes from midnight. */
function clockMinutes(value?: string): number | undefined {
  if (!value) return undefined;
  const [hh, mm] = value.split(':').map(Number);
  if (!Number.isFinite(hh) || !Number.isFinite(mm)) return undefined;
  return hh * 60 + mm;
}

/**
 * When the matchUp showing on a court's strip cell is expected to finish, in
 * venue-local minutes — or undefined when the court is idle, which is what
 * selects between the runway and the edge.
 *
 * "Showing" follows `computeActiveStripCell`'s own precedence: a live or
 * suspended matchUp, else one that has been called. An un-called pending matchUp
 * is not on the court, so the court counts as idle here — the same reading the
 * strip itself takes.
 */
function occupiedUntil(column: any, averageFor: (cell: any) => number): number | undefined {
  const live = column.cells.find(
    (cell: any) => cell && (cell.matchUpStatus === IN_PROGRESS || cell.matchUpStatus === SUSPENDED_STATUS),
  );
  const showing = live ?? column.cells.find((cell: any) => cell?.calledAt && !hasFinalResult(cell));
  if (!showing) return undefined;

  const schedule = showing.payload?.schedule ?? {};
  // Strongest anchor first: when it actually started, then when it was called,
  // then when it was due. Each is a start, so the projected finish is that plus
  // the format's average — the ladder the rest analysis walks, in miniature.
  const start =
    clockMinutes(schedule.startTime) ??
    (schedule.calledAt ? naiveMinutes(new Date(schedule.calledAt)) : undefined) ??
    clockMinutes(schedule.scheduledTime);
  if (start === undefined) return undefined;
  return start + averageFor(showing);
}

/**
 * The idle-court runway and the mid-match block edge, for every court.
 *
 * Only ever about today on the venue's clock — a block on a past or future date
 * is history or plan, and counting down to it would be arithmetic against a
 * clock that does not exist on that day.
 */
function buildCourtBlockSignals(
  date: string,
  dayBlocks: any[],
  columns: any[],
  courtBlocks: Record<string, ActiveStripCourtBlock>,
): {
  courtUpcomingBlocks: Record<string, ActiveStripUpcomingBlock>;
  courtBlockEdges: Record<string, ActiveStripUpcomingBlock>;
} {
  const courtUpcomingBlocks: Record<string, ActiveStripUpcomingBlock> = {};
  const courtBlockEdges: Record<string, ActiveStripUpcomingBlock> = {};
  if (!dayBlocks.length) return { courtUpcomingBlocks, courtBlockEdges };

  const now = venueNowOnDate(date);
  if (!now) return { courtUpcomingBlocks, courtBlockEdges };
  const nowMinutes = now.getHours() * 60 + now.getMinutes();

  const windows: CourtBlockWindow[] = [];
  for (const block of dayBlocks) {
    const courtId = block?.court?.courtId;
    if (!courtId || !block.start || !block.end) continue;
    const startMinutes = naiveMinutes(block.start);
    const endMinutes = naiveMinutes(block.end);
    if (startMinutes === undefined || endMinutes === undefined) continue;
    windows.push({ courtId, type: String(block.type), startMinutes, endMinutes });
  }
  if (!windows.length) return { courtUpcomingBlocks, courtBlockEdges };

  // The tournament's own scheduling-policy average, resolved once: the threshold
  // is "a typical match no longer fits HERE", which a hardcoded figure would get
  // wrong for any event that configured its timing.
  const averageMinutes = defaultAverageMinutes();
  const averageFor = (cell: any) => matchUpAverageMinutes(cell) ?? averageMinutes;

  for (const column of columns) {
    const courtId = column.courtId;
    // A block in force already owns this cell's second row as a banner.
    if (courtBlocks[courtId]) continue;

    const signal = courtBlockSignal({
      courtId,
      nowMinutes,
      blocks: windows,
      averageMinutes,
      occupiedUntilMinutes: occupiedUntil(column, averageFor),
    });
    if (!signal) continue;

    const runway = formatRunway(signal.minutes);
    const target = signal.kind === 'runway' ? courtUpcomingBlocks : courtBlockEdges;
    const hintKey = signal.kind === 'runway' ? 'schedule.strip.runwayHint' : 'schedule.strip.blockEdgeHint';
    target[courtId] = {
      type: signal.type,
      label: `${runway} \u2192 ${signal.type}`,
      title: t(hintKey, { minutes: runway, type: signal.type }),
    };
  }

  return { courtUpcomingBlocks, courtBlockEdges };
}

/** The scheduling policy's average for a matchUp with no format of its own. */
function defaultAverageMinutes(): number {
  try {
    const timing = competitionEngine.getMatchUpFormatTiming?.({}) as any;
    const average = Number(timing?.averageMinutes);
    return Number.isFinite(average) && average > 0 ? average : FALLBACK_AVERAGE_MINUTES;
  } catch {
    return FALLBACK_AVERAGE_MINUTES;
  }
}

/** The average for one strip cell's matchUp (its event's timing), or undefined when its format cannot be resolved. */
function matchUpAverageMinutes(cell: any): number | undefined {
  return expectedAverageMinutes(cell.payload);
}

/**
 * The **venue's** calendar date for "today" — the only day the Now strip is live.
 *
 * The venue's, not the operator's: a director west of the tournament would
 * otherwise see the strip go live a day late (or early, east of it), and every
 * surface that keys "today" has to give the same answer as this one.
 */
function todayIso(): string {
  return venueToday();
}

function refreshActiveStrip(date: string): void {
  const data = buildActiveStripData(date);
  latestStripData = data;
  // After the data: building it settles `latestCellLayout`, which the config is drawn for.
  stripCellConfig = getScheduleCellConfig(latestCellLayout, true);
  activeStrip?.setData(data);
  for (const cell of activeStrip?.element.querySelectorAll<HTMLElement>('[data-last-reported-at]') ?? []) {
    const pill = cell.closest('.spl-active-strip-cell')?.querySelector<HTMLElement>('.spl-active-strip-state-pill');
    if (pill && cell.dataset.lastReportedAt) markLastReported(pill, cell.dataset.lastReportedAt);
  }
  // The strip is a grid of its own over the court grid; with a different gap each court sits further off.
  // It takes the same room after its last court, inside the same border-box minimum width.
  if (activeStrip) {
    const style = activeStrip.element.style;
    style.gap = latestCellLayout === 'classic' ? '' : `${FIXED_LAYOUT_GAP_PX}px`;
    style.boxSizing = 'border-box';
    style.paddingInlineEnd = `${trailingGapPx(latestCellLayout)}px`;
  }
  // "Now" only means something today: never auto-call on another date.
  if (date === todayIso()) runAutoCallPass(data.grid.columns, date);
}

/**
 * When a court has no live or already-called match, auto-call its next scheduled
 * match — unless that match's scheduledTime is strictly in the future. Runs on
 * every strip refresh (mutation + the 30s ticker), so a match is called both the
 * moment its court frees up and the moment its scheduledTime arrives. The pure
 * decision lives in planAutoCalls; here we stamp and fire the mutation.
 *
 * FUTURE: notify the called matchUp's participants (email / push) from here.
 */
function runAutoCallPass(columns: ActiveStripPanelData['grid']['columns'], date: string): void {
  if (suppressAutoCall || !currentRefresh) return;
  // Auto-call is a running-desk action, not a viewer side effect: on a provider's
  // tournament only that provider's staff trigger it, so a super-admin (or any
  // cross-provider viewer) merely observing never stamps calledAt. The anonymous
  // scheduling demo is a local record, so this client is its desk; other
  // anonymous local records do not auto-call. Deferred: a per-provider on/off
  // toggle (default ON for provider staff) + calling roles.
  const tournamentRecord = readTournamentRecord();
  const demoTournament = isDemoClockEligible();
  if (!isRunningDesk({ loginState: getLoginState(), tournamentRecord, demoTournament })) return;
  const now = competitionNow();
  // Compared against `scheduledTime`, which is a venue wall clock — so "now"
  // has to be one too, or the desk auto-calls on the operator's clock.
  const { calls: planned, awaiting } = planAutoCalls(columns as any, venueClock(now));
  const awaitedBefore = awaitingAutoCall;
  awaitingAutoCall = new Set(awaiting);
  // The plan reads the local engine, which a server-first call reaches only when the server answers: without this,
  // every refresh in that window sent the same call again (autoCallInFlight.ts).
  const calls = autoCallGuard.admit(planned, Date.now());
  if (!calls.length) return;

  // A match the last pass held back for its time was called by the clock, not by its court freeing:
  // stamp its scheduled instant, not the tick that noticed (30s cadence, slower in a hidden tab).
  const nowMs = now.getTime();
  const methods = calls.map((call) => {
    const scheduledMs = call.scheduledTime ? venueWallClockToMs(date, call.scheduledTime) : undefined;
    const stampMs = autoCallStamp({ nowMs, scheduledMs, awaited: awaitedBefore.has(call.matchUpId) });
    return {
      method: SET_MATCHUP_CALLED_AT,
      params: { matchUpId: call.matchUpId, drawId: call.drawId, calledAt: new Date(stampMs).toISOString() },
    };
  });
  const calledIds = calls.map((call) => call.matchUpId);
  autoCallGuard.begin(calledIds, Date.now());
  executeMethods(methods, currentRefresh, () => autoCallGuard.settle(calledIds, Date.now()));
}

/** Offer exactly the courts in the displayed grid. A block banner covers the Now slot even on an idle court. */
function catalogSendCourts(data = latestStripData) {
  if (!data) return [];
  const disabled = gridDisabledCourtIds(currentDate);
  const states = computeActiveStrip(data.grid, { dueMatchUpIds: new Set(data.dueMatchUpIds) });
  const venues = new Map(latestStripSnapshot?.courtsData.map((c) => [c.courtId, c.venueName]));
  const multipleVenues = new Set(venues.values()).size > 1;
  return states.map((cell, index) => ({
    courtId: cell.courtId,
    label: [multipleVenues && venues.get(cell.courtId), data.courts?.[index]?.label ?? cell.courtId]
      .filter(Boolean)
      .join(' · '),
    now: cell.state === 'free' && !data.courtBlocks?.[cell.courtId],
    disabled: disabled.has(cell.courtId),
    activeRow: cell.rowIndex ?? -1,
  }));
}

/** Resolve again after a confirmation: another desk may have called a match or taken the target row. */
function resolveCatalogSend(matchUpId: string, courtId: string) {
  const matchUp = getCachedMatchUpById().get(matchUpId);
  const schedule = matchUp?.schedule;
  if (
    planContext ||
    schedule?.scheduledDate !== currentDate ||
    (schedule.courtId && schedule.courtOrder) ||
    matchUp.winningSide ||
    isCompletedStatus(matchUp.matchUpStatus) ||
    matchUp.matchUpStatus === BYE
  )
    return;
  const court = catalogSendCourts(buildActiveStripData(currentDate)).find((c) => c.courtId === courtId);
  if (!court || court.disabled || !latestStripSnapshot) return;
  const { rows, courtsData, courtPrefix } = latestStripSnapshot;
  const index = courtsData.findIndex((c) => c.courtId === courtId);
  const venueId = courtsData[index]?.venueId;
  if (!venueId) return;

  // The same round and participant constraints as re-seating a scheduled match. Keep holes above
  // the active match, grid bookings and linked-tournament reservations out of the available rows.
  const grid = buildDateGrid(currentDate);
  const column = grid.columns.find((c) => c.courtId === courtId);
  if (!column) return;
  const tournamentId = tournamentEngine.getTournamentId();
  if (!tournamentId) return;
  const reserved = new Set(
    getReservedCellsForDate(currentDate, tournamentId)
      .filter((cell) => cell.courtId === courtId)
      .map((cell) => Number(cell.courtOrder)),
  );
  const key = `${courtPrefix}${index}`;
  const unavailable = { matchUpId: '', participantIds: [] };
  column.cells = column.cells.map(
    (cell, row) =>
      cell ?? (row <= court.activeRow || rows[row]?.[key]?.isBlocked || reserved.has(row + 1) ? unavailable : null),
  );
  const [placement] = computeReschedulePlacements(grid, [
    {
      matchUpId,
      courtId,
      drawId: matchUp.drawId,
      roundNumber: matchUp.roundNumber,
      participantIds: extractParticipantIds(matchUp),
    },
  ]);
  if (placement.rowIndex === undefined) return;
  // A full column can extend past the displayed grid. Ask the grid about bookings in those
  // additional rows too; one booking can reserve several consecutive orders.
  let rowIndex = placement.rowIndex;
  while (rowIndex >= rows.length) {
    if (reserved.has(rowIndex + 1)) {
      rowIndex++;
      continue;
    }
    const extra = getCachedScheduleMatchUps(currentDate, { minCourtGridRows: rowIndex + 1 }).rows?.[rowIndex]?.[key];
    if (!extra) return;
    if (!extra.isBlocked) break;
    rowIndex = Math.max(rowIndex + 1, extra.booking.courtOrder + (extra.booking.rowCount || 1) - 1);
  }
  return { courtId, rowIndex, venueId, now: court.now, locked: isScheduleLocked(matchUp) };
}

function sendScheduledCard(item: CatalogMatchUpItem, courtId: string, refresh: () => void) {
  const date = currentDate;
  const target = resolveCatalogSend(item.matchUpId, courtId);
  const unavailable = () => scheduleToast({ message: t('schedule.sendUnavailable'), intent: INTENT_WARNING });
  if (!target) return unavailable();
  const valid = () => {
    if (currentDate !== date || currentRefresh !== refresh) return false;
    const latest = resolveCatalogSend(item.matchUpId, courtId);
    return latest?.rowIndex === target.rowIndex && latest.now === target.now && latest.locked === target.locked;
  };
  const payload = { type: 'CATALOG_MATCHUP' as const, matchUp: item };
  const place = () => {
    if (target.now) {
      handleActiveStripDrop(payload, target, refresh, undefined, { valid, overrideScheduleLock: target.locked });
    } else {
      executeMethods(
        buildGridDropMethods({
          payload,
          target: { courtId, venueId: target.venueId, courtOrder: target.rowIndex + 1 },
          occupant: null,
          scheduledDate: date,
          overrideScheduleLock: target.locked,
        }),
        refresh,
      );
    }
  };
  if (target.locked) {
    confirmModal({
      title: t('schedule.lockedMoveTitle'),
      query: t('schedule.lockedMoveConfirm'),
      okIntent: INTENT_WARNING,
      okAction: () => (valid() ? place() : unavailable()),
    });
  } else place();
}

/**
 * Build the context for the "Now" row bulk popover. Reduces the cached strip
 * data via computeActiveStrip so the popover operates on exactly the matchUps
 * the strip shows — one occupied cell per visible court. The grid
 * is already visible-court filtered, so no hidden-court handling is needed here.
 */
function buildNowRowContext(refresh: () => void): Schedule2NowContext {
  const grid = latestStripData?.grid ?? { columns: [] };
  const courtLabels = new Map((latestStripData?.courts ?? []).map((c) => [c.courtId, c.label]));

  const cells = computeActiveStrip(grid, { dueMatchUpIds: new Set(latestStripData?.dueMatchUpIds) })
    .filter((cell: ActiveStripCell) => cell.state !== 'free' && !!cell.matchUp)
    .map((cell: ActiveStripCell) => {
      const matchUp = cell.matchUp as NonNullable<ActiveStripCell['matchUp']>;
      const payload = matchUp.payload as any;
      return {
        matchUpId: matchUp.matchUpId,
        drawId: matchUp.drawId,
        courtId: cell.courtId,
        roundNumber: matchUp.roundNumber,
        matchUpStatus: matchUp.matchUpStatus,
        winningSide: matchUp.winningSide,
        state: cell.state,
        participantIds: matchUp.participantIds ?? [],
        sides: payload?.sides,
        courtName: courtLabels.get(cell.courtId) ?? cell.courtId,
      };
    });

  return { cells, onRefresh: refresh, executeMethods, buildDateGrid, scheduledDate: currentDate };
}

/**
 * Build a bare ActiveStripGrid for an arbitrary date across ALL courts (no
 * visible-court filter — a rescheduled match may sit on a hidden court). Used by
 * the "Now" reschedule to re-seat moved matchUps against the target date's
 * existing schedule. Mirrors buildActiveStripData's column shape, minus the
 * panel/renderCell concerns.
 */
function buildDateGrid(date: string): { columns: { courtId: string; cells: any[] }[] } {
  const result = getCachedScheduleMatchUps(date, {
    minCourtGridRows: readScheduleDisplayConfig().minCourtGridRows ?? DEFAULT_MIN_COURT_GRID_ROWS,
  });
  const rows: any[] = result.rows ?? [];
  const courtsData: any[] = result.courtsData ?? [];
  const courtPrefix: string = result.courtPrefix ?? 'C|';

  const columns = courtsData.map((court: any, index: number) => ({
    courtId: court.courtId,
    cells: rows.map((row) => {
      const cell = row?.[`${courtPrefix}${index}`];
      if (!cell?.matchUpId) return null;
      return {
        matchUpId: cell.matchUpId,
        drawId: cell.drawId,
        roundNumber: cell.roundNumber,
        matchUpStatus: cell.matchUpStatus,
        winningSide: cell.winningSide,
        participantIds: extractParticipantIds(cell),
      };
    }),
  }));

  return { columns };
}

/**
 * Shift one or more courts' placed matchUps down by N grid rows on the current
 * date — freeing the top N rows so a previous day's rain-delayed matches can be
 * inserted ABOVE an already-placed day. Opens a court picker; on apply, bumps
 * courtOrder by N for every placed matchUp on the selected courts (courtId is
 * untouched, so each match keeps its court).
 */
export function shiftCourtsDown(): void {
  const snapshot = latestStripSnapshot;
  if (!snapshot) return;

  const courts = snapshot.courtsData
    .filter((c: any) => !hiddenCourtIds.has(c.courtId))
    .map((c: any) => ({ courtId: c.courtId, label: c.courtName ?? c.courtId }));
  if (!courts.length) return;

  openShiftCourtsModal(courts, (courtIds, rows) => {
    const selected = new Set(courtIds);
    const courtPrefix = snapshot.courtPrefix;
    const methods: any[] = [];
    snapshot.courtsData.forEach((court: any, index: number) => {
      if (!selected.has(court.courtId)) return;
      snapshot.rows.forEach((row: any, ri: number) => {
        const cell = row?.[`${courtPrefix}${index}`];
        if (!cell?.matchUpId) return;
        const currentOrder = cell.schedule?.courtOrder ?? ri + 1;
        methods.push({
          method: ADD_MATCHUP_SCHEDULE_ITEMS,
          params: {
            matchUpId: cell.matchUpId,
            drawId: cell.drawId,
            schedule: { courtOrder: currentOrder + rows },
            removePriorValues: true,
          },
        });
      });
    });
    if (methods.length && currentRefresh) executeMethods(methods, currentRefresh);
  });
}

/**
 * Resolve player conflicts on the selected day by invoking the factory
 * `proColumnResolve` mutation: it re-lays the grid vertically (courtOrder +
 * inserted blank rows) so conflicting matchUps land on different rows, WITHOUT
 * changing any match's court or scheduledTime. Confirm-first; whole grid.
 *
 * We count the currently-flagged participant / potential-participant conflicts
 * client-side (same `proConflicts` the header/row indicators use) to decide
 * whether there is anything to do. After the mutation, the grid refresh re-runs
 * those indicators, so any conflict the resolver could NOT fix (e.g. a feeder
 * scheduled at a later time than the match it feeds) stays visibly highlighted.
 */
export function resolveColumnConflicts(): void {
  if (!currentRefresh || !currentDate) return;

  const conflictResult = getCachedProConflicts(currentDate);
  const { scheduledMatchUps } = conflictResult;
  if (!scheduledMatchUps.length) {
    scheduleToast({ message: t('gridView.noScheduled'), intent: INTENT_WARNING });
    return;
  }

  const { CONFLICT_PARTICIPANTS, CONFLICT_POTENTIAL_PARTICIPANTS, SCHEDULE_CONFLICT } = scheduleConstants;
  const participantConflicts = Object.values(conflictResult.rowIssues || {})
    .flat()
    .filter(
      (issue: any) =>
        issue?.issue === SCHEDULE_CONFLICT &&
        (issue.issueType === CONFLICT_PARTICIPANTS || issue.issueType === CONFLICT_POTENTIAL_PARTICIPANTS),
    );
  if (!participantConflicts.length) {
    scheduleToast({ message: t('gridView.noConflicts'), intent: INTENT_SUCCESS });
    return;
  }

  confirmModal({
    title: t('gridView.resolveConflicts'),
    query:
      `Space matches down to clear player conflicts on ${currentDate}. ` +
      'Courts and start times stay the same — only the row order changes. Continue?',
    okIntent: 'is-warning',
    okAction: () => {
      const methods = [
        { method: PRO_COLUMN_RESOLVE, params: { scheduledDate: currentDate, matchUps: scheduledMatchUps } },
      ];
      if (currentRefresh) executeMethods(methods, currentRefresh);
    },
  });
}

/**
 * Give the "Now" spacer a pointer affordance. The click itself is delegated on
 * the strip root; this only styles the spacer so it reads as actionable. Runs
 * on a delegated pointer basis so it survives the strip's render() rebuilds.
 */
function makeSpacerInteractive(stripEl: HTMLElement): void {
  stripEl.addEventListener('pointerover', (e) => {
    const spacer = (e.target as HTMLElement | null)?.closest('.spl-active-strip-spacer') as HTMLElement | null;
    if (spacer) spacer.style.cursor = 'pointer';
  });
}

/**
 * Click handler for active-strip cells — opens the same popover as grid cells.
 * Resolves cellData from the cached schedule snapshot via courtId + rowIndex.
 */
function handleStripCellClick(event: MouseEvent, cellRoot: HTMLElement, refresh: () => void): void {
  if (!latestStripSnapshot) return;

  const courtId = cellRoot.dataset.courtId ?? '';
  if (!courtId) return;

  // Free strip cells have no rowIndex: they show no matchUp, even when the grid
  // holds completed or uncalled matches. Row 0 is only the placement fallback,
  // never the identity of a matchUp to open on this surface.
  const rowAttr = cellRoot.dataset.rowIndex;
  const rowIndex = rowAttr === undefined ? 0 : Number(rowAttr);

  const courtIndex = latestStripSnapshot.courtsData.findIndex((c) => c.courtId === courtId);
  if (courtIndex < 0) return;

  const court = latestStripSnapshot.courtsData[courtIndex];
  const cellKey = `${latestStripSnapshot.courtPrefix}${courtIndex}`;
  const cellData = rowAttr === undefined ? undefined : latestStripSnapshot.rows[rowIndex]?.[cellKey];
  const courtOrder = cellData?.schedule?.courtOrder ?? rowIndex + 1;

  handleSchedule2CellClick(event, {
    cellData,
    courtId,
    venueId: court?.venueId ?? '',
    courtOrder,
    scheduledDate: currentDate,
    allRows: latestStripSnapshot.rows,
    courtPrefix: latestStripSnapshot.courtPrefix,
    rowIndex,
    onRefresh: refresh,
    executeMethods,
    matchUpListProvider: () => getFilteredMatchUpList(currentDate, activeControl),
    findCatalogItem: (mid: string) => buildCatalog(currentDate).find((m) => m.matchUpId === mid),
    // The strip books by clock, not by grid row — see `Schedule2CellContext.surface`.
    surface: 'strip',
    blockCourtsProvider: () => blockableCourts(),
  });
}

/**
 * Every court the time-block modal can write to, with the `dateAvailability` it
 * has to read-modify-write.
 *
 * Read fresh on open rather than captured with the strip's snapshot: the modal
 * is a separate interaction, and writing back an array that was read minutes ago
 * would silently drop whatever another client did in between.
 */
function blockableCourts(): TimeBlockCourt[] {
  const { tournamentRecord }: any = tournamentEngine.getTournament() ?? {};
  return ((tournamentRecord?.venues ?? []) as any[])
    .flatMap((venue: any) => venue.courts ?? [])
    .map((court: any) => ({
      courtId: court.courtId,
      courtName: court.courtName ?? court.courtId,
      dateAvailability: court.dateAvailability ?? [],
    }));
}

/** Drop handler for the active strip — uses the resolved (courtId, rowIndex). */
/**
 * Pre-drop affordance for the Now strip. While a GRID matchUp is dragged over a
 * court whose Now slot is already occupied, show the OS "not-allowed" cursor
 * (dropEffect = 'none') and a danger outline, and suppress the component's
 * valid-target highlight — so the rejection enforced by handleActiveStripDrop
 * is visible before the drop. Catalog drags and free cells are unaffected.
 *
 * Delegated on the strip root (not per-cell) so it survives the strip's
 * re-renders, which rebuild the cell DOM on every setData.
 */
function attachStripDropAffordance(stripEl: HTMLElement): void {
  const findCell = (node: EventTarget | null): HTMLElement | null => {
    let el = node as HTMLElement | null;
    while (el && el !== stripEl && !el.classList?.contains(STRIP_CELL_CLASS)) {
      el = el.parentElement;
    }
    return el?.classList?.contains(STRIP_CELL_CLASS) ? el : null;
  };
  const clearBlocked = (cell: HTMLElement): void => {
    cell.classList.remove(STRIP_DROP_BLOCKED_CLASS);
    cell.style.outline = '';
    cell.style.outlineOffset = '';
  };

  stripEl.addEventListener('dragover', (e) => {
    const cell = findCell(e.target);
    if (!cell) return;
    const isGridDrag = !!e.dataTransfer?.types?.includes(GRID_DRAG_MARKER);
    const occupied = !cell.classList.contains(STRIP_FREE_CLASS);
    if (isGridDrag && occupied) {
      if (e.dataTransfer) e.dataTransfer.dropEffect = 'none';
      cell.classList.remove(DROP_OVER_CLASS); // kill the component's valid-target highlight
      cell.classList.add(STRIP_DROP_BLOCKED_CLASS);
      cell.style.outline = '2px solid var(--sp-danger)';
      cell.style.outlineOffset = '-2px';
    } else {
      clearBlocked(cell);
    }
  });
  stripEl.addEventListener('dragleave', (e) => {
    const cell = findCell(e.target);
    if (cell) clearBlocked(cell);
  });
  stripEl.addEventListener('drop', (e) => {
    const cell = findCell(e.target);
    if (cell) clearBlocked(cell);
  });
}

interface CatalogSendGuard {
  valid: () => boolean;
  overrideScheduleLock: boolean;
}

function handleActiveStripDrop(
  payload: { type: 'CATALOG_MATCHUP' | 'GRID_MATCHUP'; matchUp: any },
  target: { courtId: string; rowIndex: number },
  refresh: () => void,
  event?: DragEvent,
  sendGuard?: CatalogSendGuard,
): void {
  if (refuseDisabledCourt(target.courtId, currentDate)) return;
  // A matchUp dragged FROM the grid may only land on an EMPTY Now-strip cell.
  // If the court's Now slot already shows a live/next matchUp, reject the drop —
  // the strip is what's imminent and shouldn't be displaced by a grid drag.
  // Catalog drags are unaffected; re-dropping the same matchUp is a no-op.
  if (payload.type === 'GRID_MATCHUP' && event) {
    let cellEl = event.target as HTMLElement | null;
    while (cellEl && !cellEl.classList?.contains(STRIP_CELL_CLASS)) {
      cellEl = cellEl.parentElement;
    }
    if (cellEl) {
      const reject = shouldRejectStripDrop({
        payloadType: payload.type,
        draggedMatchUpId: payload.matchUp.matchUpId,
        cellOccupied: !cellEl.classList.contains(STRIP_FREE_CLASS),
        occupantMatchUpId: cellEl.querySelector(`[${DATA_MATCHUP_ID}]`)?.getAttribute(DATA_MATCHUP_ID),
      });
      if (reject) {
        scheduleToast({ message: t('gridView.nowOccupied'), intent: INTENT_WARNING });
        return;
      }
    }
  }

  const extensionMinRows = readScheduleDisplayConfig().minCourtGridRows;
  const result = getCachedScheduleMatchUps(currentDate, {
    minCourtGridRows: extensionMinRows ?? DEFAULT_MIN_COURT_GRID_ROWS,
  });
  const courtsData: any[] = result.courtsData ?? [];
  const court = courtsData.find((c) => c.courtId === target.courtId);
  if (!court) return;

  // Row #2.7 — when an availability block on this court would either be
  // active right now OR start before the matchUp's average duration
  // completes, surface a confirm modal so the TD makes the call
  // deliberately. Skip when no block info or no format timing is
  // available; the original drop behavior stands in those cases.
  const blockCheck = checkBlockInterruption(payload.matchUp, target.courtId);
  if (blockCheck) {
    const title =
      blockCheck.kind === 'active'
        ? `Court currently has ${blockCheck.blockType}`
        : 'Court will be unavailable before this matchUp completes';
    const query =
      blockCheck.kind === 'active'
        ? `${blockCheck.blockType} runs until ${blockCheck.edgeLabel} on this court — only ${blockCheck.availableMinutes} min until the court is free. Expected play time is ~${blockCheck.averageMinutes} min. Schedule anyway?`
        : `${blockCheck.blockType} starts at ${blockCheck.edgeLabel} on this court. Expected play time is ~${blockCheck.averageMinutes} min, leaving only ${blockCheck.availableMinutes} min before the block. Schedule anyway?`;
    confirmModal({
      title,
      query,
      okIntent: INTENT_WARNING,
      okAction: () => {
        if (sendGuard && !sendGuard.valid()) {
          scheduleToast({ message: t('schedule.sendUnavailable'), intent: INTENT_WARNING });
          return;
        }
        commitActiveStripDrop(payload, target, court, refresh, sendGuard);
      },
    });
    return;
  }

  commitActiveStripDrop(payload, target, court, refresh, sendGuard);
}

function commitActiveStripDrop(
  payload: { type: 'CATALOG_MATCHUP' | 'GRID_MATCHUP'; matchUp: any },
  target: { courtId: string; rowIndex: number },
  court: any,
  refresh: () => void,
  sendGuard?: CatalogSendGuard,
): void {
  const date = currentDate;
  const destination = () =>
    JSON.stringify(
      (getCachedAllMatchUps()?.matchUps ?? [])
        .filter(
          (matchUp: any) =>
            matchUp.schedule?.scheduledDate === date &&
            matchUp.schedule?.courtId === target.courtId &&
            matchUp.schedule?.courtOrder === target.rowIndex + 1,
        )
        .map((matchUp: any) => [matchUp.matchUpId, matchUp.matchUpStatus]),
    );
  const before = destination();
  confirmCheckInCall({
    matchUpId: payload.matchUp.matchUpId,
    drawId: payload.matchUp.drawId,
    scheduledDate: date,
    drop: true,
    validate: () =>
      (!sendGuard || sendGuard.valid()) &&
      date === currentDate &&
      destination() === before &&
      !refuseDisabledCourt(target.courtId, date),
    onConfirmed: () => applyActiveStripDrop(payload, target, court, refresh, sendGuard?.overrideScheduleLock),
  });
}

function applyActiveStripDrop(
  payload: { type: 'CATALOG_MATCHUP' | 'GRID_MATCHUP'; matchUp: any },
  target: { courtId: string; rowIndex: number },
  court: any,
  refresh: () => void,
  overrideScheduleLock?: boolean,
): void {
  const courtOrder = target.rowIndex + 1;
  const methods: any[] = [];

  if (payload.type === 'GRID_MATCHUP') {
    // Clear the matchUp's prior grid placement (court/order/venue) before it
    // lands on the strip — but intentionally PRESERVE scheduledTime. Calling a
    // match to court doesn't erase its planned time; omitting scheduledTime here
    // leaves the existing value untouched (removePriorValues acts per-attribute).
    methods.push({
      method: ADD_MATCHUP_SCHEDULE_ITEMS,
      params: {
        matchUpId: payload.matchUp.matchUpId,
        drawId: payload.matchUp.drawId ?? '',
        schedule: { scheduledDate: '', courtOrder: '', venueId: '', courtId: '' },
        removePriorValues: true,
      },
    });
  }

  methods.push({
    method: ADD_MATCHUP_SCHEDULE_ITEMS,
    params: {
      matchUpId: payload.matchUp.matchUpId,
      drawId: payload.matchUp.drawId ?? '',
      ...(overrideScheduleLock && { overrideScheduleLock }),
      schedule: {
        courtOrder,
        scheduledDate: currentDate,
        courtId: target.courtId,
        venueId: court.venueId,
      },
      removePriorValues: true,
    },
  });

  // Stamp the "called to court" timestamp — the active-strip drop is the
  // deliberate signal that this matchUp is imminent. Distinct from regular
  // grid drops (which leave calledAt untouched as historical record).
  // With no usable competition instant there is nothing true to stamp: place it, but do not call it.
  const calledAtMs = competitionNowMs();
  if (calledAtMs !== undefined)
    methods.push({
      method: SET_MATCHUP_CALLED_AT,
      params: {
        matchUpId: payload.matchUp.matchUpId,
        drawId: payload.matchUp.drawId ?? '',
        calledAt: new Date(calledAtMs).toISOString(),
      },
    });

  // Start-on-drop: a TD dragging to Now often intends to START the match, not
  // just call it. The start methods (startTime + IN_PROGRESS) are only produced
  // when the match is actually startable — otherwise the drop is a pure call.
  // Start-on-drop is only meaningful today — a drop on a past/future strip calls
  // the match to court but never starts it.
  const startMethods =
    currentDate === todayIso() ? buildStartOnDropMethods(payload.matchUp.matchUpId, payload.matchUp.drawId ?? '') : [];
  const cfg = readScheduleDisplayConfig();
  const prompted = cfg.startOnDropPrompted;

  if (startMethods.length && prompted && cfg.startOnDrop) {
    // Preference already opted-in — start atomically with the call to court.
    methods.push(...startMethods);
  }

  executeMethods(methods, refresh);

  // First time a startable match lands on Now, ask once and remember the choice.
  // The call to court has already committed above; only the start is deferred.
  if (startMethods.length && !prompted) {
    confirmModal({
      title: t('schedule.startOnDropTitle'),
      query: t('schedule.startOnDropPrompt'),
      okIntent: 'is-info',
      okAction: () => {
        writeScheduleDisplayConfig({ startOnDrop: true, startOnDropPrompted: true });
        executeMethods(startMethods, refresh);
      },
      cancelAction: () => writeScheduleDisplayConfig({ startOnDrop: false, startOnDropPrompted: true }),
    });
  }
}

/**
 * Build the [startTime, IN_PROGRESS] mutation pair for a start-on-drop, or an
 * empty array when the matchUp can't be started (already in progress, decided,
 * or missing a second participant). Reads authoritative status/sides from the
 * cached matchUps rather than the drag payload, which may be stale.
 */
function buildStartOnDropMethods(matchUpId: string, drawId: string): any[] {
  const { matchUps } = getCachedAllMatchUps() || {};
  const matchUp = (matchUps || []).find((m: any) => m.matchUpId === matchUpId);
  if (!matchUp || matchUp.matchUpStatus === IN_PROGRESS || matchUp.winningSide) return [];

  const assigned = (matchUp.sides || []).filter((s: any) => s?.participantId || s?.participant?.participantId).length;
  if (assigned < 2) return [];

  // `startTime` is stored as a bare venue wall clock, so it must be read off the
  // venue's clock rather than the operator's.
  const startTime = venueNowClock();
  return [
    {
      method: BULK_SCHEDULE_MATCHUPS,
      params: { matchUpIds: [matchUpId], schedule: { startTime }, removePriorValues: true },
    },
    {
      method: SET_MATCHUP_STATUS,
      params: { matchUpId, drawId, outcome: { matchUpStatus: IN_PROGRESS } },
    },
  ];
}

/**
 * Inverse of buildStartOnDropMethods: when a matchUp is removed from the grid
 * back to the catalog (unscheduled), a match that was called/started-on-drop
 * but never actually scored must not stay IN_PROGRESS — an IN_PROGRESS matchUp
 * off-court is a phantom that lets two matches in the same column both read as
 * live, which is impossible on one court. Revert it to TO_BE_PLAYED and clear
 * the start time. A match with any score entered keeps its status (it genuinely
 * started); only the empty-score case is un-started. Reads authoritative
 * status/score from the cache rather than the drag payload, which may be stale.
 */
function buildUnstartOnRemoveMethods(matchUpId: string, drawId: string): any[] {
  const { matchUps } = getCachedAllMatchUps() || {};
  const matchUp = (matchUps || []).find((m: any) => m.matchUpId === matchUpId);
  if (!matchUp || matchUp.matchUpStatus !== IN_PROGRESS) return [];
  if (matchUp.winningSide || scoreGovernor.checkScoreHasValue(matchUp)) return [];

  return [
    {
      method: BULK_SCHEDULE_MATCHUPS,
      params: { matchUpIds: [matchUpId], schedule: { startTime: '' }, removePriorValues: true },
    },
    {
      method: SET_MATCHUP_STATUS,
      params: { matchUpId, drawId, outcome: { matchUpStatus: TO_BE_PLAYED } },
    },
  ];
}

/**
 * Resolve the effective matchUpFormat for a matchUp. The catalog payload
 * often lacks a matchUpFormat (inherited from the drawDefinition); fall back
 * to that draw's format so downstream timing lookups work.
 */
interface BlockInterruptionWarning {
  /** 'active' when the block is in effect right now; 'upcoming' when it starts later. */
  kind: 'active' | 'upcoming';
  blockType: string;
  /** For 'upcoming': start time. For 'active': end time. */
  edgeLabel: string;
  averageMinutes: number;
  /** Minutes between "now" and the block edge that matters (start for upcoming, end for active). */
  availableMinutes: number;
}

/**
 * Returns warning details when scheduling the given matchUp on a court at
 * "now" would conflict with an availability block — either an active block
 * the matchUp would overlap, or an upcoming block that would interrupt the
 * matchUp before its average duration completes. Returns undefined when no
 * conflict — caller proceeds directly to the drop commit.
 */
function checkBlockInterruption(matchUp: any, courtId: string): BlockInterruptionWarning | undefined {
  const { tournamentRecord } = tournamentEngine.getTournament() || {};
  if (!tournamentRecord) return undefined;

  // Average minutes for this matchUp under the active scheduling timing, its event's own included.
  const averageMinutes = expectedAverageMinutes(matchUp);
  if (!averageMinutes) return undefined;

  let engine: any;
  try {
    engine = new AvailabilityEngine();
    engine.init(tournamentRecord);
  } catch {
    return undefined;
  }

  let blocks: any[];
  try {
    blocks = engine.getDayBlocks(currentDate) || [];
  } catch {
    return undefined;
  }
  if (!blocks.length) return undefined;

  const now = venueNowOnDate(currentDate);
  // The whole check is anchored on "now" — an active block overlapping it, or
  // the next one arriving before the matchUp could finish. A future date has no
  // now to anchor on, so there is no conflict to report: take the same exit as
  // missing block data, where the caller's documented behaviour is that the
  // original drop stands.
  if (!now) return undefined;

  // First: is a non-SCHEDULED block currently active on this court?
  for (const block of blocks) {
    if (block?.type === 'SCHEDULED') continue;
    if (!block.start || !block.end || block.court?.courtId !== courtId) continue;
    const start = new Date(block.start);
    const end = new Date(block.end);
    if (Number.isNaN(start.getTime()) || Number.isNaN(end.getTime())) continue;
    if (now >= start && now < end) {
      const minutesUntilEnd = Math.max(0, Math.floor((end.getTime() - now.getTime()) / 60000));
      return {
        kind: 'active',
        blockType: String(block.type),
        edgeLabel: formatHM(end),
        averageMinutes,
        availableMinutes: minutesUntilEnd,
      };
    }
  }

  // Otherwise: does an upcoming block start before this matchUp could complete?
  // `any` already admits undefined; `any | undefined` collapses to `any` and
  // SonarJS flags the redundant member.
  let nextBlock: any;
  for (const block of blocks) {
    if (block?.type === 'SCHEDULED') continue;
    if (!block.start || block.court?.courtId !== courtId) continue;
    const start = new Date(block.start);
    if (Number.isNaN(start.getTime()) || start <= now) continue;
    if (!nextBlock || start < new Date(nextBlock.start)) nextBlock = block;
  }
  if (!nextBlock) return undefined;

  const availableMinutes = Math.floor((new Date(nextBlock.start).getTime() - now.getTime()) / 60000);
  if (availableMinutes >= averageMinutes) return undefined;

  return {
    kind: 'upcoming',
    blockType: String(nextBlock.type),
    edgeLabel: formatHM(new Date(nextBlock.start)),
    averageMinutes,
    availableMinutes: Math.max(availableMinutes, 0),
  };
}

/**
 * Single source of truth for "scheduled but not placed" — used by both the
 * Scheduled-panel renderer and the tab badge so they cannot drift. Sorted by
 * scheduledTime ascending (no-time entries fall to the bottom) so that the list
 * reflects the play order produced by the scheduler, then by draw order. The
 * panel re-orders by rest readiness within a time; counts and filter options
 * do not need rest, so this stays free of it.
 *
 * Orphans = scheduled-for-this-date, no court assigned, not BYE. Completion
 * status is NOT filtered here — callers decide based on the operator's
 * "Show completed" toggle. Splitting the call this way lets `updateBadge`
 * compute both the visible count (respects the toggle) and the absolute count
 * (drives funnel visibility) from one factory call.
 *
 * Takes `scheduledDate` explicitly rather than reading the module-level
 * `currentDate` it used to close over: pure given its input, so it is
 * independently testable and is not re-created on every render pass.
 */
function listScheduledOrphans(scheduledDate: string): any[] {
  const { matchUps } = getCachedAllMatchUps();
  // In Plan mode the list reflects the projected plan (T7, rain-day recovery): a times-only plan's matchUps have a date
  // and a time but no court, so they belong here. Each is returned with its effective schedule, so the card shows the
  // plan's time. Outside Plan mode the placement map is empty and every schedule is the official one.
  const placements = planPlacementMap();
  const projected = (matchUps || []).map((m: any) =>
    placements[m.matchUpId] ? { ...m, schedule: effectiveMatchUpSchedule(m, placements) } : m,
  );
  const filtered = projected.filter((m: any) => {
    if (m.matchUpStatus === BYE) return false;
    if (m.schedule?.scheduledDate !== scheduledDate) return false;
    // Already on the grid — don't show. The grid places a matchUp by court AND order (the factory's
    // `courtGridRows`), so a court with no order is on no cell, and is listed here to be placed again.
    if (isOnGrid(m.schedule)) return false;
    return true; // date match is sufficient — time is optional
  });
  filtered.sort((a: any, b: any) => {
    const am = scheduledTimeToMinutes(a.schedule?.scheduledTime);
    const bm = scheduledTimeToMinutes(b.schedule?.scheduledTime);
    if (am !== bm) return am - bm;
    return compareStructure(a, b);
  });
  return filtered;
}

/**
 * Map a raw matchUp (from competitionEngine.allTournamentMatchUps) into the
 * CatalogMatchUpItem shape expected by buildMatchUpCard. Used by the Scheduled
 * sidebar panel so it can render the same card component as the Unscheduled
 * catalog. `isScheduled` is forced to false so dragstart wires up — the
 * prominent-time option on buildMatchUpCard handles the visual differentiation.
 */
function scheduledMatchUpToCatalogItem(m: any): CatalogMatchUpItem {
  return {
    matchUpId: m.matchUpId,
    eventId: m.eventId ?? '',
    eventName: m.eventName ?? '',
    drawId: m.drawId ?? '',
    drawName: m.drawName,
    structureId: m.structureId ?? '',
    structureName: m.structureName,
    stage: m.stage,
    roundNumber: m.roundNumber ?? 0,
    roundName: m.roundName,
    matchUpFormat: m.matchUpFormat,
    matchUpType: m.matchUpType,
    matchUpStatus: m.matchUpStatus,
    gender: m.gender,
    sides: (m.sides || []).map((s: any) => ({
      participantName: s.participant?.participantName ?? s.participantName,
      participantId: s.participantId ?? s.participant?.participantId,
      seedNumber: s.seedValue ?? s.seedNumber,
      individualParticipants: s.participant?.individualParticipants,
    })),
    isScheduled: false,
    scheduledTime: m.schedule?.scheduledTime,
    scheduledCourtName: m.schedule?.courtName,
    timeOrder: m.schedule?.timeOrder,
  };
}

// Active plan's placements keyed by matchUpId (empty outside Plan mode).
function planPlacementMap(): { [matchUpId: string]: any } {
  if (!planContext) return {};
  const scenario = listScheduleScenarios(planContext.tournamentId).find(
    (s: any) => s.scenarioId === planContext?.scenarioId,
  );
  const map: { [matchUpId: string]: any } = {};
  for (const p of scenario?.placements ?? []) map[p.matchUpId] = p.schedule ?? {};
  return map;
}

// A matchUp's schedule as the plan sees it: the scenario placement when present
// (and the matchUp is uncompleted — the plan skips completed matchUps), else the
// official schedule.
function effectiveMatchUpSchedule(m: any, placements: { [matchUpId: string]: any }): any {
  const override = placements[m.matchUpId];
  if (!override) return m.schedule;
  const completed = m.winningSide || isCompletedStatus(m.matchUpStatus);
  return completed ? m.schedule : override;
}

/**
 * A draw's top-level structures, for `matchUpStructureSequences`, read from the live records (`readOnly`): `getEvent`
 * deep-copied the whole event, every matchUp included, to read a structure order (5.6 ms per Call to court on a
 * 361-matchUp tournament at 4x CPU). The sequencing only sorts a copy of the list.
 */
function drawStructures(drawId: string): readonly any[] {
  const { tournamentRecords } = competitionEngine.getState({ readOnly: true }) ?? {};
  for (const record of Object.values(tournamentRecords ?? {}) as any[]) {
    for (const event of record.events ?? []) {
      const drawDefinition = (event.drawDefinitions ?? []).find((draw: any) => draw.drawId === drawId);
      if (drawDefinition) return drawDefinition.structures ?? [];
    }
  }
  return [];
}

/**
 * `ordered` lists the catalog by rest readiness (see `catalogOrder.ts`). Only the pushes that draw the
 * catalog ask for it: lookups and counts read `buildCatalog` too, and have no use for an order that
 * costs a rest evaluation.
 */
function buildCatalog(selectedDate: string, { ordered = false }: { ordered?: boolean } = {}): CatalogMatchUpItem[] {
  const { matchUps } = getCachedAllMatchUps();
  // In Plan mode the catalog reflects the PROJECTED plan, not the official
  // schedule: a match the plan schedules leaves the catalog; a match the plan
  // unschedules returns to it. Overlay the active scenario's placements onto
  // each matchUp's schedule. An empty map (grid mode) ⇒ official schedule.
  const placements = planPlacementMap();

  const onDate = (matchUps || []).filter((m: any) => {
    if (m.matchUpStatus === BYE) return false;
    // A matchUp scheduled on a DIFFERENT date does not belong in this date's
    // catalog — its chips reference that other day. (Projected schedule in
    // Plan mode.)
    const scheduledDate = effectiveMatchUpSchedule(m, placements)?.scheduledDate;
    if (scheduledDate && scheduledDate !== selectedDate) return false;
    return true;
  });

  // Rest is measured against the official schedule, not a Plan scenario's projection: a planned
  // match has not been played, so it cannot have tired anyone.
  const evaluate = (id: string) => evaluateRest(id, selectedDate);
  const listed = ordered ? orderByReadiness(onDate, evaluate) : onDate;
  const sequenceOf = ordered ? matchUpStructureSequences(onDate, drawStructures) : new Map<string, number>();

  return listed.map((m: any) => {
    // After the filter above, any `scheduledDate` we see is the selected
    // date, so onSelectedDate is implicit — collapse to a single isScheduled
    // check. Uses the projected (plan-overlaid) schedule in Plan mode.
    const schedule = effectiveMatchUpSchedule(m, placements);
    const hasDate = !!schedule?.scheduledDate;
    const hasCourtAssignment = !!(schedule?.courtId && hasDate);
    const hasTimeAssignment = !!(schedule?.scheduledTime && hasDate);
    const isScheduled = hasCourtAssignment || hasTimeAssignment || hasDate;

    return {
      matchUpId: m.matchUpId,
      eventId: m.eventId ?? '',
      eventName: m.eventName ?? '',
      drawId: m.drawId ?? '',
      drawName: m.drawName,
      structureId: m.structureId ?? '',
      structureName: m.structureName,
      stage: m.stage,
      roundNumber: m.roundNumber ?? 0,
      roundName: m.roundName,
      matchUpFormat: m.matchUpFormat,
      matchUpType: m.matchUpType,
      matchUpStatus: m.matchUpStatus,
      gender: m.gender,
      sides: (m.sides || []).map((s: any) => ({
        participantName: s.participant?.participantName ?? s.participantName,
        participantId: s.participantId ?? s.participant?.participantId,
        seedNumber: s.seedValue ?? s.seedNumber,
        individualParticipants: s.participant?.individualParticipants,
      })),
      isScheduled,
      scheduledTime: isScheduled ? schedule?.scheduledTime : undefined,
      scheduledCourtName: isScheduled ? schedule?.courtName : undefined,
      // The order within the time block (competition-factory 8.1.0): the catalog sorts a time group by it.
      timeOrder: isScheduled ? schedule?.timeOrder : undefined,
      // Lets the catalog order GROUPS by readiness too, below structure. The pass's evaluator has
      // already answered for this matchUp, so this is a lookup, not a second evaluation.
      readinessRank: ordered ? readinessRank(readinessKey(evaluate(m.matchUpId))) : undefined,
      structureSequence: sequenceOf.get(m.matchUpId),
    } satisfies CatalogMatchUpItem;
  });
}

export function buildScheduleDates(selectedDate: string): ScheduleDate[] {
  const { startDate, endDate } = getCachedCompetitionDateRange();
  const { tournamentInfo } = getCachedTournamentInfo();
  const activeDates = tournamentInfo?.activeDates;
  const dates = activeDates?.length ? [...activeDates].sort() : plainDateRange(startDate ?? '', endDate ?? '');

  const { matchUps } = getCachedAllMatchUps();
  const dateCounts = new Map<string, number>();
  for (const m of matchUps || []) {
    if (m.matchUpStatus === BYE) continue;
    const d = m.schedule?.scheduledDate;
    if (d) dateCounts.set(d, (dateCounts.get(d) || 0) + 1);
  }

  const publishState = getOrderOfPlayPublishState();

  return dates.map((date: string) => ({
    date,
    isActive: date === selectedDate,
    isPublished: isOrderOfPlayDatePublished(date, publishState),
    matchUpCount: dateCounts.get(date) ?? 0,
  }));
}

/**
 * Apply issue severity indicators to court column headers and row number labels.
 * Uses a left border accent matching the cell issue colors.
 *
 * Gated on the same warning-bars preference as the cells. Leaving the headers out of it
 * would be half a feature: the cells would go quiet while every court column kept a
 * yellow underline, which is the same noise the operator turned off, drawn one row
 * higher. Errors are never filtered, so a red header survives regardless.
 */
function applyHeaderRowIssueIndicators(
  courtHeaders: HTMLElement[],
  rowLabels: HTMLElement[],
  courtsData: any[],
  selectedDate: string,
): void {
  // Use allTournamentMatchUps for conflict detection (grid cell data lacks fields proConflicts needs).
  // Shared with `buildIssues` through the cache: same question, same input.
  const result = getCachedProConflicts(selectedDate);
  if (!result.evaluated) return;

  const warningBarsVisible = readGridWarningBars();
  /** Drops the issues whose decoration the operator has turned off. Errors always survive. */
  const decorated = (issues: any[] | undefined): any[] =>
    (issues ?? []).filter((issue) => decoratesCell(issue?.issue, warningBarsVisible));
  const conflicts = { courtIssues: result.courtIssues || {}, rowIssues: result.rowIssues || {} };

  const { SCHEDULE_ERROR, SCHEDULE_CONFLICT, SCHEDULE_WARNING } = scheduleConstants;

  // Issues from proConflicts are pushed in event-iteration order, not severity order.
  // Pick the highest severity so a red error always wins over a yellow warning.
  const severityRank = (issue: string): number => {
    if (issue === SCHEDULE_ERROR || issue === SCHEDULE_CONFLICT) return 2;
    if (issue === SCHEDULE_WARNING) return 1;
    return 0;
  };
  // Seeded with the first issue so the accumulator is a plain severity string.
  // Both callers already guard `!issues?.length`, but a seedless reduce THROWS on
  // an empty array — the seed makes this correct on its own terms rather than
  // dependent on those guards staying in place. Equivalent for non-empty input.
  const topSeverity = (issues: any[]): string =>
    issues.reduce(
      (top, cur) => (severityRank(cur.issue) > severityRank(top) ? cur.issue : top),
      issues[0]?.issue ?? '',
    );

  const severityColor = (issue: string): string => {
    if (issue === SCHEDULE_ERROR || issue === SCHEDULE_CONFLICT) return 'var(--sp-err)';
    if (issue === SCHEDULE_WARNING) return 'var(--sp-warn)';
    return 'var(--sp-accent)';
  };

  // Semi-transparent tint for headers (they don't overlap scrolling content)
  const severityBg = (issue: string): string => {
    if (issue === SCHEDULE_ERROR || issue === SCHEDULE_CONFLICT)
      return 'color-mix(in srgb, var(--tmx-status-error) 8%, transparent)';
    if (issue === SCHEDULE_WARNING) return 'color-mix(in srgb, var(--tmx-status-warning) 6%, transparent)';
    return 'color-mix(in srgb, var(--tmx-accent-blue) 6%, transparent)';
  };

  // Opaque tint for sticky row labels — layers a semi-transparent tint over the panel bg
  // so it works in both light and dark mode while hiding scrolling content behind it
  const severityBgOpaque = (issue: string): string => {
    const tint = severityBg(issue);
    return `linear-gradient(${tint}, ${tint}), var(--sp-panel-bg)`;
  };

  // Court headers: match courtId from courtsData to courtIssues keys
  for (let ci = 0; ci < courtHeaders.length; ci++) {
    const courtId = courtsData[ci]?.courtId;
    if (!courtId) continue;
    const issues = decorated(conflicts.courtIssues[courtId]);
    if (!issues.length) continue;
    const topIssue = topSeverity(issues);
    courtHeaders[ci].style.borderBottom = `3px solid ${severityColor(topIssue)}`;
    courtHeaders[ci].style.background = severityBgOpaque(topIssue);
  }

  // Row labels: rowIssues keyed by row index
  const rowIssueEntries = conflicts.rowIssues || {};
  for (const [rowIdx, rawIssues] of Object.entries(rowIssueEntries)) {
    const ri = Number.parseInt(rowIdx);
    const issues = decorated(rawIssues as any[]);
    if (Number.isNaN(ri) || ri >= rowLabels.length || !issues.length) continue;
    const topIssue = topSeverity(issues);
    rowLabels[ri].style.borderRight = `3px solid ${severityColor(topIssue)}`;
    rowLabels[ri].style.background = severityBgOpaque(topIssue);
  }
}

/**
 * `matchUpId` -> the one issue that decides its cell, from a `proConflicts` result.
 *
 * Row issues win over court issues on a tie: a row issue is about the matchUp's place in
 * the order of play, which is what the cell's own decoration is saying. Extracted to
 * module level rather than inlined — `annotateConflicts` sits right against the
 * cognitive-complexity ceiling, and a nested builder is what pushes it over.
 */
function buildMatchUpIssueMap(courtIssues: any, rowIssues: any): Map<string, any> {
  const matchUpIssueMap = new Map<string, any>();

  if (rowIssues) {
    const flatIssues = Array.isArray(rowIssues) ? rowIssues.flat() : Object.values(rowIssues).flat();
    for (const issue of flatIssues as any[]) {
      if (issue.matchUpId) matchUpIssueMap.set(issue.matchUpId, issue);
    }
  }

  if (courtIssues) {
    for (const issues of Object.values(courtIssues)) {
      for (const issue of issues as any[]) {
        if (issue.matchUpId && !matchUpIssueMap.has(issue.matchUpId)) matchUpIssueMap.set(issue.matchUpId, issue);
      }
    }
  }

  return matchUpIssueMap;
}

/**
 * The conflicts to annotate the grid's cells with.
 *
 * The official schedule reuses the date's cached run, which the court headers, the row labels and the issues list
 * already read: one `proConflicts` per refresh instead of two. It is also the run that sees a double-booked slot:
 * the grid holds one matchUp per slot, so a run over the cells never sees the second matchUp and reported a
 * participant conflict where the headers reported the court double-booking. With one matchUp per slot the two runs
 * return the same issues.
 *
 * Plan mode keeps its own run: its cells are a scenario's projection, and the cached run reads the tournament.
 */
function cellConflicts(allCellData: any[], scheduledDate: string): { courtIssues: any; rowIssues: any } {
  const none = { courtIssues: {}, rowIssues: {} };
  if (planContext) return unwrapOr(competitionEngine.proConflicts({ matchUps: allCellData }), none);
  const cached = getCachedProConflicts(scheduledDate);
  return cached.evaluated ? { courtIssues: cached.courtIssues ?? {}, rowIssues: cached.rowIssues ?? {} } : none;
}

/**
 * Run proConflicts and annotate cellData objects with scheduleState, issueType,
 * and issueIds so that buildScheduleGridCell applies the correct CSS classes.
 *
 * **Warning-severity decoration is suppressible, and this is the only place it can be
 * done from.** `courthive-components` derives `.spl-cell--warning` from `scheduleState`
 * alone (`scheduleGridCell.ts` -> `applyStatusClasses`), so withholding the annotation
 * here removes the bar with no change to that library and no publish cascade. Filtering
 * downstream of the annotation would mean teaching the component a preference it has no
 * business knowing about.
 *
 * `delete` rather than "annotate nothing": these cellData objects are shallow clones of
 * a CACHED row, so a stale annotation from a previous render survives into this one
 * unless it is removed. That is why the else-branch already existed, and it is why a
 * suppressed warning must take the same branch rather than simply being skipped.
 */
function annotateConflicts(rows: any[], courtsData: any[], courtPrefix: string, scheduledDate: string): void {
  // Collect all matchUp cellData objects from the grid
  const allCellData: any[] = [];
  for (const row of rows) {
    for (let ci = 0; ci < courtsData.length; ci++) {
      const cellData = row[`${courtPrefix}${ci}`];
      if (cellData?.matchUpId) allCellData.push(cellData);
    }
  }

  if (!allCellData.length) return;

  const { courtIssues, rowIssues } = cellConflicts(allCellData, scheduledDate);

  const matchUpIssueMap = buildMatchUpIssueMap(courtIssues, rowIssues);
  // a matchUp on a day its event does not play: decorated only when proConflicts gave it nothing
  const eventDateIds = eventDateIssueIds();
  const WARNING = scheduleConstants.SCHEDULE_WARNING;

  // Annotate each cellData with the issue info that mapMatchUpToCellData reads
  const warningBarsVisible = readGridWarningBars();
  for (const cellData of allCellData) {
    const issue = matchUpIssueMap.get(cellData.matchUpId);
    if (issue && decoratesCell(issue.issue, warningBarsVisible)) {
      cellData.scheduleState = issue.issue;
      cellData.issueType = issue.issueType;
      cellData.issueIds = issue.issueIds;
    } else if (!issue && eventDateIds.has(cellData.matchUpId) && decoratesCell(WARNING, warningBarsVisible)) {
      cellData.scheduleState = WARNING;
      cellData.issueType = EVENT_DATE_INACTIVE;
      delete cellData.issueIds;
    } else {
      delete cellData.scheduleState;
      delete cellData.issueType;
      delete cellData.issueIds;
    }
  }
}

function buildIssueEntry(
  issue: any,
  mapSeverity: (issue: string) => ScheduleIssueSeverity,
  labelFn: (id: string) => string,
  selectedDate: string,
  prefix?: string,
): ScheduleIssue {
  const participants = labelFn(issue.matchUpId);
  const conflictLabels = (issue.issueIds || []).map((id: string) => labelFn(id));
  return {
    severity: mapSeverity(issue.issue),
    message: scheduleIssueMessage({ issueType: issue.issueType, participants, conflictLabels, prefix }),
    issueType: issue.issueType,
    ...(prefix && { prefix }),
    participants,
    conflictParticipants: conflictLabels.length ? conflictLabels : undefined,
    conflictMatchUpIds: issue.issueIds?.length ? [issue.matchUpId, ...issue.issueIds] : undefined,
    matchUpId: issue.matchUpId,
    date: selectedDate,
  };
}

export function buildIssues(selectedDate: string): ScheduleIssue[] {
  // Always use allTournamentMatchUps for conflict detection — the grid cell data objects
  // lack fields that proConflicts needs to detect certain conflict types.
  const conflictResult = getCachedProConflicts(selectedDate);
  // matchUps on a day their event does not play: persistent, whoever placed them
  if (!conflictResult.evaluated) return eventDateGridIssues(selectedDate);
  const { scheduledMatchUps } = conflictResult;
  const conflictsResult = { courtIssues: conflictResult.courtIssues || {}, rowIssues: conflictResult.rowIssues || {} };

  // `severityOf` rather than a local copy: the action bar's count badge and the grid's
  // cell decoration now read the same mapping, and three private copies of it is how the
  // badge came to be red for a page of warnings in the first place.
  const mapSeverity = severityOf;

  // Build lookup from matchUpId to participant display string
  const scheduledById = new Map(scheduledMatchUps.map((mu: any) => [mu.matchUpId, mu]));
  const matchUpLabel = (id: string): string => {
    const m: any = scheduledById.get(id);
    if (!m) return 'Unknown';
    const names = (m.sides || []).map((s: any) => s.participant?.participantName ?? s.participantName).filter(Boolean);
    return names.length ? names.join(' vs ') : m.roundName || 'TBD vs TBD';
  };

  const issues: ScheduleIssue[] = [];

  // Deduplicate: for mirror pairs (A conflicts with B, B conflicts with A),
  // keep only the first occurrence by tracking seen matchUpId pairs.
  const seenPairs = new Set<string>();
  const dedupKey = (mid: string, ids: string[]): string => {
    const sorted = [mid, ...ids].sort((a, b) => a.localeCompare(b));
    return sorted.join('|');
  };

  for (const [, courtIssues] of Object.entries(conflictsResult.courtIssues || {})) {
    for (const ci of courtIssues as any[]) {
      const key = dedupKey(ci.matchUpId, ci.issueIds || []);
      if (seenPairs.has(key)) continue;
      seenPairs.add(key);
      issues.push(buildIssueEntry(ci, mapSeverity, matchUpLabel, selectedDate));
    }
  }

  for (const [rowIdx, rowIssues] of Object.entries(conflictsResult.rowIssues || {})) {
    for (const ri of rowIssues as any[]) {
      const key = dedupKey(ri.matchUpId, ri.issueIds || []);
      if (seenPairs.has(key)) continue;
      seenPairs.add(key);
      const rowPrefix = `Row ${Number.parseInt(rowIdx) + 1}: `;
      issues.push(buildIssueEntry(ri, mapSeverity, matchUpLabel, selectedDate, rowPrefix));
    }
  }

  return [...issues, ...eventDateGridIssues(selectedDate)];
}

// ── Helpers ──

/**
 * Both catalog card badges, composed into the single element `renderCardExtra` accepts.
 *
 * Rest answers *"are these players fit to be called?"*; check-in answers *"are they actually here?"*.
 * They are independent questions and an operator scanning the catalog needs both, so neither may
 * suppress the other. Returns null only when both decline to render, so a card with nothing to say
 * still gets no empty wrapper.
 */
/**
 * What one card's hover should light up — the impure half of `relatedMatchUps.ts`.
 *
 * Resolved per hover rather than per render: both evaluators are pass-scoped and
 * released on the next microtask, so a hover costs one engine pass rather than
 * one per card in every catalog rebuild.
 */
function relatedFor(matchUpId: string, viewedDate: string | null): string[] {
  return relatedMatchUpIds(evaluateReadiness(matchUpId), evaluateRest(matchUpId, viewedDate));
}

function renderCardBadges(matchUpId: string, viewedDate: string | null): HTMLElement | null {
  const badges = [renderRestBadge(matchUpId, viewedDate), renderCheckInBadge(matchUpId)].filter(Boolean);
  if (!badges.length) return null;
  if (badges.length === 1) return badges[0];

  const wrap = document.createElement('span');
  wrap.className = 'tmx-card-badges';
  wrap.append(...(badges as HTMLElement[]));
  return wrap;
}
