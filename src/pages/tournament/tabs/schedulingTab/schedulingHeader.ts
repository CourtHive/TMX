/**
 * Scheduling workspace header — mirrors schedule2's `.sch2-header` shape so the
 * control bar visual is shared across Availability, Profile, Check-In, Grid and Plan.
 *
 * Left: the carryover WARNING (shown only while a past day holds unresulted matchUps that block today's
 *       scheduling, `carryoverWarning.ts`), then the shared `buildScheduleDateSelector` component (calendar
 *       button + match-count badge + tippy date-chip popover + its own recompute subscription).
 * Right: workspace mode switcher; Plan appears only when enabled. The Queue is offered only on the venue's today: on
 *        any other date its segment is disabled and says why.
 */
import { buildCarryoverWarning } from 'pages/tournament/tabs/scheduleViews/carryoverWarning';
import { buildScheduleDateSelector } from 'components/schedule/scheduleDateSelector';
import { ScheduleDate } from 'courthive-components';
import { featureFlags } from 'config/featureFlags';

import type { SchedulingMode } from './schedulingTab';
import { t } from 'i18n';

const BORDER_PRIMARY = 'border: 1px solid var(--tmx-border-primary)';
const BG_PRIMARY = 'background: var(--tmx-bg-primary)';
const COLOR_PRIMARY = 'color: var(--chc-primary-text)';
const CURSOR_POINTER = 'cursor: pointer';
const DISPLAY_INLINE_FLEX = 'display: inline-flex';
const ALIGN_CENTER = 'align-items: center';

interface SchedulingHeaderParams {
  selectedDate: string;
  activeMode: SchedulingMode;
  scheduleDates: ScheduleDate[];
  /** Recompute the per-date counts on demand (after a mutation). */
  recomputeDates: () => ScheduleDate[];
  onDateChange: (date: string) => void;
  onModeChange: (mode: SchedulingMode) => void;
  /** The selected date is the venue's today, so the Queue can open. */
  queueOffered: boolean;
}

interface ModeOption {
  key: SchedulingMode;
  label: string;
  icon: string;
}

export interface SchedulingHeader {
  element: HTMLElement;
  /** Tear down the carryover warning's and the date selector's subscriptions + the selector's tippy instance. */
  destroy: () => void;
}

// Order follows the lifecycle: set up Availability → plan with Profile → run Grid.
// Plan = alternate ("contingency") schedules staged off the live grid.
const modeOptions = (): ModeOption[] => [
  { key: 'availability', label: t('schedulingTab.availability'), icon: 'fa-calendar-check' },
  { key: 'profile', label: t('tables.rounds.profile'), icon: 'fa-layer-group' },
  { key: 'check-in', label: t('checkIn.desk.title'), icon: 'fa-user-check' },
  { key: 'grid', label: t('ui.grid'), icon: 'fa-table-cells' },
  { key: 'queue', label: t('schedulingTab.queue'), icon: 'fa-list-check' },
  { key: 'plan', label: t('schedulingTab.plan'), icon: 'fa-clipboard-list' },
];

export function buildSchedulingHeader(params: SchedulingHeaderParams): SchedulingHeader {
  const { selectedDate, activeMode, scheduleDates, recomputeDates, onDateChange, onModeChange, queueOffered } = params;

  const bar = document.createElement('div');
  bar.className = 'sch2-header';

  // ── Left: carryover warning + shared date selector ──
  const left = document.createElement('div');
  const carryover = buildCarryoverWarning();
  const selector = buildScheduleDateSelector({ selectedDate, dates: scheduleDates, recomputeDates, onDateChange });
  left.append(carryover.element, selector.element);
  bar.appendChild(left);

  // ── Right: Mode switcher ──
  const right = document.createElement('div');

  const switcher = document.createElement('div');
  switcher.style.cssText = 'display: flex; align-items: center; gap: 0;';

  // Plan and Queue are in-flight betas — each segment shows only while its flag is on.
  const { schedulePlan, scheduleQueue } = featureFlags.get();
  const modes = modeOptions().filter(
    (mode) => (mode.key !== 'plan' || schedulePlan) && (mode.key !== 'queue' || scheduleQueue),
  );

  modes.forEach((mode, index) => {
    const btn = document.createElement('button');
    btn.style.cssText = segmentBtnStyle(mode.key === activeMode);
    btn.type = 'button';
    // Off today the Queue segment stays focusable (aria-disabled, not disabled) so its tooltip can say why.
    const unavailable = mode.key === 'queue' && !queueOffered;
    btn.title = unavailable ? t('schedulingTab.queueTodayOnly') : mode.label;
    btn.setAttribute('aria-label', mode.label);
    btn.dataset.mode = mode.key;
    if (unavailable) {
      btn.setAttribute('aria-disabled', 'true');
      btn.style.opacity = '0.5';
      btn.style.cursor = 'not-allowed';
    }
    btn.innerHTML = `<i class="fa-solid ${mode.icon}" style="margin-right: 4px;"></i>${mode.label}`;

    if (mode.key === activeMode) {
      btn.setAttribute('aria-pressed', 'true');
    }

    btn.addEventListener('click', () => {
      if (mode.key !== activeMode && !unavailable) onModeChange(mode.key);
    });

    if (index === 0) btn.style.borderRadius = '6px 0 0 6px';
    else if (index === modes.length - 1) btn.style.borderRadius = '0 6px 6px 0';
    else btn.style.borderRadius = '0';

    switcher.appendChild(btn);
  });

  right.appendChild(switcher);
  bar.appendChild(right);

  return {
    element: bar,
    destroy: () => {
      carryover.destroy();
      selector.destroy();
    },
  };
}

function segmentBtnStyle(active: boolean): string {
  const base = `font-size: 0.75rem; padding: 5px 12px; ${BORDER_PRIMARY}; ${CURSOR_POINTER}; ${DISPLAY_INLINE_FLEX}; ${ALIGN_CENTER}; transition: background 0.15s;`;
  if (active) {
    return base + 'background: var(--tmx-fill-accent); color: var(--chc-on-link); font-weight: 600;';
  }
  return base + `${BG_PRIMARY}; ${COLOR_PRIMARY};`;
}
