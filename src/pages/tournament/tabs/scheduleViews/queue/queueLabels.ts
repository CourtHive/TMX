/**
 * The Queue board's words, translated. States and bands reuse the MatchUps tab's Today labels, and the Waiting
 * groupings the scheduled catalog's, so the same thing reads the same everywhere.
 */
import { t } from 'i18n';

// constants and types
import type { QueueBoardLabels } from 'courthive-components';

export function getQueueLabels(): Partial<QueueBoardLabels> {
  return {
    columns: {
      waiting: t('queue.columns.waiting'),
      onCourt: t('queue.columns.onCourt'),
      completed: t('queue.columns.completed'),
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
      court: t('queue.sorts.court'),
      finishingNext: t('queue.sorts.finishingNext'),
      finish: t('queue.sorts.finish'),
      competitiveness: t('queue.sorts.competitiveness'),
    },
    actions: {
      score: t('queue.actions.score'),
      call: t('queue.actions.call'),
      court: t('queue.actions.court'),
      uncall: t('queue.actions.uncall'),
      moveUp: t('queue.actions.moveUp'),
      moveDown: t('queue.actions.moveDown'),
    },
    bands: {
      COMPETITIVE: t('pages.matchUps.competitive'),
      ROUTINE: t('pages.matchUps.routine'),
      DECISIVE: t('pages.matchUps.decisive'),
      WALKOVER: t('pages.matchUps.walkover'),
    },
    unassigned: t('queue.unassigned'),
    empty: t('queue.empty'),
    sort: t('queue.sort'),
    columnSwitch: t('queue.columnSwitch'),
    changed: t('queue.changed'),
    live: t('pages.matchUps.live'),
    showPanel: t('queue.showPanel'),
    hidePanel: t('queue.hidePanel'),
    forCourt: (courtName: string) => t('queue.forCourt', { court: courtName }),
    minutesLeft: (minutes: number) =>
      minutes <= 2
        ? t('queue.finishing')
        : t('queue.aboutMinutes', { minutes: Math.max(5, Math.round(minutes / 5) * 5) }),
  };
}
