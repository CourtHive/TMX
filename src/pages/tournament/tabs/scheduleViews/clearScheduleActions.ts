/**
 * Clear Schedule actions for the Schedule2 grid view.
 *
 * Five options, scoped to courts visible in gridView (hiddenCourtIds is the
 * operator's "operational scope" — see visibilityState.ts). What each clears is
 * `clearScheduleScopes.ts`:
 *
 *   1. Clear this day's unplaced              — the Scheduled tab's list, not started
 *   2. Clear this day's unplayed              — not started, on a court or not
 *   3. Clear this day (keep completed)        — active date, exclude COMPLETED
 *   4. Clear this day (including completed)   — active date, include all
 *   5. Clear all schedule data                — every date, include all
 *
 * The Scheduled tab's own Clear button (`openClearListedUnplaced`) is option 1
 * narrowed to the cards its search and filters list.
 *
 * All use bulkScheduleMatchUps with empty schedule values + removePriorValues
 * (mirrors the original Schedule page's clearSchedule.ts).
 *
 * When matchUps on hidden courts fall within scope, the confirmation surfaces
 * the count and offers "Show all courts" to clear visibility before proceeding.
 */
import { confirmModal, closeModal } from 'components/modals/baseModal/baseModal';
import { mutationRequest } from 'services/mutation/mutationRequest';
import { isScheduleLocked } from './scheduleLocks';
import { competitionEngine } from 'services/factory/engine';
import { isCompletedStatus } from 'courthive-components';
import { tipster } from 'components/popovers/tipster';
import { CLEAR_SCOPE, clearScopeBuckets, narrowToListed } from './clearScheduleScopes';
import { hiddenCourtIds, showAllCourts } from './visibilityState';
import { scheduleToast } from './scheduleToast';

import { BULK_SCHEDULE_MATCHUPS } from 'constants/mutationConstants';
import { BOTTOM } from 'constants/tmxConstants';
import { t } from 'i18n';

import type { ClearBucket, ClearScope } from './clearScheduleScopes';

type Scope = ClearScope;
type Bucket = ClearBucket;
const SCOPE = CLEAR_SCOPE;

type OpenClearMenuParams = {
  target: HTMLElement;
  scheduledDate: string;
  onCleared?: () => void;
};

/**
 * The buckets used by both the menu (counts) and the confirm (execution).
 * "Hidden" = matchUps in scope that sit on a hidden court: they are *excluded*
 * from the clear and surfaced as a warning so the operator can broaden scope.
 */
function buildBuckets(scheduledDate: string): Record<Scope, Bucket> {
  const result = competitionEngine.competitionScheduleMatchUps({ courtCompletedMatchUps: true });
  const matchUps: any[] = (result?.dateMatchUps ?? []).concat(result?.completedMatchUps ?? []);
  return clearScopeBuckets({
    matchUps,
    scheduledDate,
    isHiddenCourt: (courtId) => hiddenCourtIds.has(courtId),
    isLocked: isScheduleLocked,
    isCompleted: isCompletedStatus,
  });
}

const CLEAR_SCHEDULE: any = {
  schedule: { courtId: '', scheduledDate: '', courtOrder: '', scheduledTime: '', venueId: '' },
  removePriorValues: true,
};

function executeClear(matchUps: any[], includeCompleted: boolean, onCleared?: () => void): void {
  const matchUpIds = matchUps.map((m) => m.matchUpId);
  if (!matchUpIds.length) return;

  // bulkScheduleMatchUps silently skips COMPLETED matchUps unless scheduleCompletedMatchUps is true,
  // which leaves their schedule assignment intact even on an explicit "clear" request.
  const params: any = { ...CLEAR_SCHEDULE, matchUpIds };
  if (includeCompleted) params.scheduleCompletedMatchUps = true;

  mutationRequest({
    methods: [{ method: BULK_SCHEDULE_MATCHUPS, params }],
    callback: (result: any) => {
      if (result?.success) {
        scheduleToast({
          message: t('toasts.scheduleCleared', { count: matchUpIds.length }),
          intent: 'is-success',
        });
        onCleared?.();
      }
    },
  });
}

function buildConfirmContent(bucket: Bucket, summary: string, onShowAllCourts: () => void): HTMLElement {
  const wrap = document.createElement('div');
  wrap.style.cssText = 'display: flex; flex-direction: column; gap: 10px; font-size: 0.875rem;';

  const summaryLine = document.createElement('div');
  summaryLine.textContent = summary;
  wrap.appendChild(summaryLine);

  if (bucket.locked.length > 0) {
    const note = document.createElement('div');
    note.style.cssText = [
      'display: flex',
      'align-items: center',
      'gap: 6px',
      'padding: 8px 12px',
      'border: 1px solid var(--tmx-accent-orange, #d97706)',
      'background: color-mix(in srgb, var(--tmx-accent-orange, #d97706) 10%, transparent)',
      'border-radius: 6px',
      'font-size: 0.8125rem',
    ].join('; ');
    note.textContent = t('schedule.lockedPreserved', { count: bucket.locked.length });
    wrap.appendChild(note);
  }

  if (bucket.hidden.length > 0) {
    const warn = document.createElement('div');
    warn.style.cssText = [
      'display: flex',
      'flex-direction: column',
      'gap: 6px',
      'padding: 10px 12px',
      'border: 1px solid var(--tmx-panel-yellow-border, #f59e0b)',
      'background: var(--tmx-panel-yellow-bg, rgba(245,158,11,0.08))',
      'border-radius: 6px',
      'font-size: 0.8125rem',
    ].join('; ');

    const msg = document.createElement('div');
    msg.innerHTML =
      `<i class="fa-solid fa-triangle-exclamation" style="margin-right:6px; color: var(--tmx-panel-yellow-border, #f59e0b);"></i>` +
      `<strong>${bucket.hidden.length}</strong> matchUp${bucket.hidden.length === 1 ? '' : 's'} on hidden courts will not be cleared.`;
    warn.appendChild(msg);

    const showAllBtn = document.createElement('button');
    showAllBtn.type = 'button';
    showAllBtn.className = 'button is-light is-small';
    showAllBtn.style.cssText = 'align-self: flex-start; font-size: 0.75rem;';
    showAllBtn.innerHTML = '<i class="fa-solid fa-eye" style="margin-right:6px;"></i>Show all courts and re-evaluate';
    showAllBtn.addEventListener('click', onShowAllCourts);
    warn.appendChild(showAllBtn);

    wrap.appendChild(warn);
  }

  return wrap;
}

function summaryFor(
  scope: Scope,
  bucket: Bucket,
  scheduledDate: string,
  listed?: Set<string>,
): { title: string; summary: string } {
  const n = bucket.visible.length;
  if (listed) {
    // The listed cards the clear leaves alone: completed or under way. Locked ones have their own note.
    const lockedIds = new Set(bucket.locked.map((m) => m.matchUpId));
    const kept = listed.size - n - lockedIds.size;
    const summary = t('clearSchedule.listedSummary', { count: n, date: scheduledDate });
    return {
      title: t('clearSchedule.listedTitle'),
      summary: kept > 0 ? `${summary} ${t('clearSchedule.listedKept', { count: kept })}` : summary,
    };
  }
  switch (scope) {
    case SCOPE.DAY_UNPLACED:
      return {
        title: t('clearSchedule.dayUnplaced'),
        summary: t('clearSchedule.dayUnplacedSummary', { count: n, date: scheduledDate }),
      };
    case SCOPE.DAY_UNPLAYED:
      return {
        title: t('clearSchedule.dayUnplayed'),
        summary: t('clearSchedule.dayUnplayedSummary', { count: n, date: scheduledDate }),
      };
    case SCOPE.DAY_PENDING:
      return {
        title: t('clearSchedule.dayKeepCompleted'),
        summary: `Will clear ${n} pending matchUp${n === 1 ? '' : 's'} on ${scheduledDate}. Completed matchUps are preserved.`,
      };
    case SCOPE.DAY_ALL:
      return {
        title: t('clearSchedule.dayIncludingCompleted'),
        summary: `Will clear ${n} matchUp${n === 1 ? '' : 's'} on ${scheduledDate} — including completed results.`,
      };
    case SCOPE.ALL: {
      const dates = new Set(bucket.visible.map((m) => m.schedule?.scheduledDate).filter(Boolean));
      return {
        title: t('clearSchedule.allData'),
        summary: `Will clear ${n} matchUp${n === 1 ? '' : 's'} across ${dates.size} date${dates.size === 1 ? '' : 's'} — every scheduling assignment is removed.`,
      };
    }
  }
}

/** Only the two "including completed" scopes clear a completed matchUp's schedule. */
const CLEARS_COMPLETED = new Set<Scope>([SCOPE.DAY_ALL, SCOPE.ALL]);

/**
 * `listed`: the ids of the cards a list shows. The scope is narrowed to them, so a clear from the Scheduled tab
 * touches only what its search and filters leave on screen.
 */
function openConfirm(scope: Scope, scheduledDate: string, onCleared?: () => void, listed?: Set<string>): void {
  const buckets = buildBuckets(scheduledDate);
  const bucket = listed ? narrowToListed(buckets[scope], listed) : buckets[scope];
  if (!bucket.visible.length) {
    scheduleToast({ message: t('clearSchedule.nothingInScope'), intent: 'is-info' });
    return;
  }

  const { title, summary } = summaryFor(scope, bucket, scheduledDate, listed);
  const okIntent = scope === SCOPE.ALL ? 'is-danger' : 'is-warning';

  const reopen = () => {
    closeModal();
    showAllCourts();
    // Defer one tick so the previous modal teardown completes before reopening.
    setTimeout(() => openConfirm(scope, scheduledDate, onCleared, listed), 0);
  };

  confirmModal({
    title,
    query: buildConfirmContent(bucket, summary, reopen),
    okIntent,
    okAction: () => executeClear(bucket.visible, CLEARS_COMPLETED.has(scope), onCleared),
    cancelAction: undefined,
  });
}

/**
 * The Scheduled tab's Clear button: its listed cards that have not started go back to Unscheduled. Completed and
 * under-way cards stay, as in the menu's "unplaced" option.
 */
export function openClearListedUnplaced(params: {
  scheduledDate: string;
  listedIds: Set<string>;
  onCleared?: () => void;
}): void {
  const { scheduledDate, listedIds, onCleared } = params;
  openConfirm(SCOPE.DAY_UNPLACED, scheduledDate, onCleared, listedIds);
}

export function openClearScheduleMenu(params: OpenClearMenuParams): void {
  const { target, scheduledDate } = params;
  const buckets = buildBuckets(scheduledDate);

  const labelWithCount = (text: string, n: number) => {
    const suffix = n ? ` — ${n}` : '';
    return `${text}${suffix}`;
  };

  const option = (scope: Scope, label: string) => ({
    disabled: !buckets[scope].visible.length,
    option: labelWithCount(label, buckets[scope].visible.length),
    onClick: () => openConfirm(scope, scheduledDate, params.onCleared),
  });
  const options = [
    option(SCOPE.DAY_UNPLACED, t('clearSchedule.dayUnplaced')),
    option(SCOPE.DAY_UNPLAYED, t('clearSchedule.dayUnplayed')),
    option(SCOPE.DAY_PENDING, t('clearSchedule.dayKeepCompleted')),
    option(SCOPE.DAY_ALL, t('clearSchedule.dayIncludingCompleted')),
    option(SCOPE.ALL, t('clearSchedule.allData')),
  ];

  if (!options.filter((o) => !o.disabled).length) {
    scheduleToast({ message: t('clearSchedule.nothingVisible'), intent: 'is-info' });
    return;
  }

  tipster({ target, options, config: { placement: BOTTOM } });
}
