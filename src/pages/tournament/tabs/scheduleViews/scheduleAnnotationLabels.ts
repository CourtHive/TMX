import { DEFAULT_SCHEDULE_CELL_CONFIG } from 'courthive-components';
import { t } from 'i18n';

// constants and types
import type { ScheduleCellLayout, ScheduleCellLayoutLabels } from 'courthive-components';

// Rebuilt at render time so a locale change never leaves a module-level English snapshot.
export function getScheduleAnnotationLabels() {
  return {
    NOT_BEFORE: {
      label: t('schedule.timeModifiers.NOT_BEFORE.label'),
      short: t('schedule.timeModifiers.NOT_BEFORE.short'),
    },
    FOLLOWED_BY: {
      label: t('schedule.timeModifiers.FOLLOWED_BY.label'),
      short: t('schedule.timeModifiers.FOLLOWED_BY.short'),
    },
    NEXT_AVAILABLE: {
      label: t('schedule.timeModifiers.NEXT_AVAILABLE.label'),
      short: t('schedule.timeModifiers.NEXT_AVAILABLE.short'),
    },
    AFTER_REST: {
      label: t('schedule.timeModifiers.AFTER_REST.label'),
      short: t('schedule.timeModifiers.AFTER_REST.short'),
    },
    TO_BE_ANNOUNCED: {
      label: t('schedule.timeModifiers.TO_BE_ANNOUNCED.label'),
      short: t('schedule.timeModifiers.TO_BE_ANNOUNCED.short'),
    },
    RAIN_DELAY: {
      label: t('schedule.timeModifiers.RAIN_DELAY.label'),
      short: t('schedule.timeModifiers.RAIN_DELAY.short'),
    },
  };
}

/** The words the fixed cell layouts print. Rebuilt at render time, as the annotation labels are. */
function getCellLayoutLabels(): ScheduleCellLayoutLabels {
  const labels = {
    final: t('schedule.cell.final'),
    retired: t('schedule.cell.retired'),
    defaulted: t('schedule.cell.defaulted'),
    walkover: t('schedule.cell.walkover'),
    doubleWalkover: t('schedule.cell.doubleWalkover'),
    abandoned: t('schedule.cell.abandoned'),
    cancelled: t('schedule.cell.cancelled'),
    live: t('schedule.cell.live'),
    called: t('schedule.cell.called'),
    waiting: t('schedule.cell.waiting'),
    tbd: t('schedule.cell.tbd'),
    bye: t('schedule.cell.bye'),
    byeReserved: t('schedule.cell.byeReserved'),
    winner: t('schedule.cell.winner'),
  };
  return labels;
}

/** `layout` omitted is the classic cell: the Now strip and other fixed-height surfaces use it. */
export function getScheduleCellConfig(layout: ScheduleCellLayout = 'classic', compact = false) {
  const config = { ...DEFAULT_SCHEDULE_CELL_CONFIG, timeModifierLabels: getScheduleAnnotationLabels() };
  return layout === 'classic' ? config : { ...config, layout, compact, layoutLabels: getCellLayoutLabels() };
}
