/**
 * "Move to today" on the matchUps table's selection overlay (CA 2026-12-14, Battle of Boca).
 *
 * Play stopped on Sunday evening with eight matchUps INCOMPLETE on court. On Monday they were still dated Sunday,
 * and the schedule grid's sidebar lists only matchUps dated the day on view (Unscheduled: no date; Scheduled: that
 * date, not in a cell), so Monday showed them nowhere and the director could not put them on a court.
 *
 * Select them (the Incomplete chip finds them), then Move to today: each selected matchUp still dated on a past day
 * without a result is dated today. Its court, court order and time are cleared, because yesterday's slots mean
 * nothing on today's grid; the score and status are kept, so the match resumes where it stopped. Dated today with no
 * cell, it is listed in today's SCHEDULED panel (`listScheduledOrphans`: the date alone suffices), which the sidebar
 * opens on, ready to be dropped on a court.
 *
 * Rows that are concluded, not dated on a past day, or schedule-locked are left alone and named in the confirmation.
 */
import { moveToTodaySchedule, partitionMoveToToday } from 'pages/tournament/tabs/scheduleViews/carryoverAnalysis';
import { confirmModal, informModal } from 'components/modals/baseModal/baseModal';
import { describeBulkRow } from 'services/transitions/bulkMatchUpStatus';
import { mutationRequest } from 'services/mutation/mutationRequest';
import { tmxToast } from 'services/notifications/tmxToast';
import { venueToday } from 'functions/venueTimeFrame';
import { cannot } from 'services/capability/can';
import { t } from 'i18n';

import { BULK_SCHEDULE_MATCHUPS } from 'constants/mutationConstants';
import { OVERLAY } from 'constants/tmxConstants';

function listElement(intro: string, lines: string[], note?: string): HTMLElement {
  const wrap = document.createElement('div');
  wrap.style.cssText = 'display:flex;flex-direction:column;gap:8px;font-size:0.875rem;';
  const summary = document.createElement('div');
  summary.textContent = intro;
  const list = document.createElement('ul');
  list.style.cssText = 'margin:0;padding-left:1.25rem;max-height:16rem;overflow-y:auto;';
  for (const line of lines) {
    const item = document.createElement('li');
    item.textContent = line;
    list.appendChild(item);
  }
  wrap.append(summary, list);
  if (note) {
    const skippedNote = document.createElement('div');
    skippedNote.textContent = note;
    wrap.appendChild(skippedNote);
  }
  return wrap;
}

function moveSelectedToToday(table: any, onDone: () => void): void {
  const rows = table.getSelectedData();
  if (!rows.length) return;

  const today = venueToday();
  const { movable, skipped } = partitionMoveToToday(rows, today);

  if (!movable.length) {
    informModal({
      title: t('matchUpsActions.moveToToday.label'),
      message: t('matchUpsActions.moveToToday.nothingToMove'),
      okAction: undefined,
    });
    return;
  }

  const matchUpIds = movable.map((row) => row.matchUpId);
  const note = skipped.length ? t('matchUpsActions.moveToToday.skipped', { count: skipped.length }) : undefined;

  confirmModal({
    title: t('matchUpsActions.moveToToday.confirmTitle', { count: movable.length }),
    query: listElement(t('matchUpsActions.moveToToday.confirmExplain'), movable.map(describeBulkRow), note),
    okAction: () =>
      mutationRequest({
        methods: [
          {
            method: BULK_SCHEDULE_MATCHUPS,
            params: { matchUpIds, schedule: moveToTodaySchedule(today), removePriorValues: true },
          },
        ],
        callback: (result: any) => {
          if (!result?.success) return;
          tmxToast({
            message: t('matchUpsActions.moveToToday.moved', { count: matchUpIds.length }),
            intent: 'is-success',
          });
          table.deselectRow();
          onDone();
        },
      }),
  });
}

/** The selection-overlay item; hidden where the caller may not change the schedule. */
export function getMoveToTodayItem(table: any, replaceTableData: () => void): any {
  return {
    onClick: () => moveSelectedToToday(table, replaceTableData),
    label: t('matchUpsActions.moveToToday.label'),
    hide: cannot('modifySchedule'),
    intent: 'is-info',
    location: OVERLAY,
  };
}
