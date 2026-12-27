/**
 * The Desk board's words, translated. States and bands reuse the MatchUps tab's Today labels, and the Queue
 * groupings the scheduled catalog's, so the same thing reads the same everywhere.
 */
import { t } from 'i18n';

// constants and types
import type { DeskBoardLabels } from 'courthive-components';

export function getDeskLabels(): Partial<DeskBoardLabels> {
  return {
    columns: {
      queue: t('desk.columns.queue'),
      onCourt: t('desk.columns.onCourt'),
      completed: t('desk.columns.completed'),
    },
    states: {
      notReady: t('pages.matchUps.notReady'),
      readyToScore: t('pages.matchUps.readyToScore'),
      suspended: t('pages.matchUps.suspended'),
      incomplete: t('pages.matchUps.incomplete'),
      called: t('pages.matchUps.called'),
      live: t('pages.matchUps.live'),
      complete: t('pages.matchUps.complete'),
    },
    sorts: {
      time: t('schedule.groupBy.time'),
      event: t('schedule.groupBy.event'),
      draw: t('schedule.groupBy.draw'),
      round: t('schedule.groupBy.round'),
      structure: t('schedule.groupBy.structure'),
      status: t('schedule.groupBy.status'),
      court: t('desk.sorts.court'),
      finishingNext: t('desk.sorts.finishingNext'),
      finish: t('desk.sorts.finish'),
      competitiveness: t('desk.sorts.competitiveness'),
    },
    actions: {
      score: t('desk.actions.score'),
      call: t('desk.actions.call'),
      moveUp: t('desk.actions.moveUp'),
      moveDown: t('desk.actions.moveDown'),
    },
    bands: {
      COMPETITIVE: t('pages.matchUps.competitive'),
      ROUTINE: t('pages.matchUps.routine'),
      DECISIVE: t('pages.matchUps.decisive'),
      WALKOVER: t('pages.matchUps.walkover'),
    },
    unassigned: t('desk.unassigned'),
    empty: t('desk.empty'),
    sort: t('desk.sort'),
    columnSwitch: t('desk.columnSwitch'),
    changed: t('desk.changed'),
    live: t('pages.matchUps.live'),
    showPanel: t('desk.showPanel'),
    hidePanel: t('desk.hidePanel'),
    minutesLeft: (minutes: number) =>
      minutes <= 2
        ? t('desk.finishing')
        : t('desk.aboutMinutes', { minutes: Math.max(5, Math.round(minutes / 5) * 5) }),
  };
}
