/**
 * MatchUp actions popover menu.
 * Provides options for start/end time, official selection, and schedule clearing.
 */
import { openNominateScorekeeper, removeScorekeeperNomination } from 'services/crowd/nominateScorekeeperFlow';
import { matchUpMenuGates, timeOutsideBounds, type MenuAction } from 'components/popovers/matchUpMenuGates';
import { resolveTimeSeed, validateTimeValue } from 'components/tables/matchUpsTable/scheduleTimeFields';
import { confirmDelegatedOutcome, openSetDelegatedOutcome } from 'services/crowd/delegatedOutcomeFlow';
import { clearHomeMethod, homeTeamMenu, setHomeMethod } from 'components/overlays/scorecard/homeTeam';
import { evaluateCandidate, resolveConflictPolicy } from 'services/officiating/officialConflicts';
import { evaluateEligibility, mergeVerdicts } from 'services/officiating/officialEligibility';
import { openRotatingPartnerSettlement } from 'components/modals/rotatingPartnerSettlement';
import { buildScheduleLockMethod } from 'pages/tournament/tabs/scheduleViews/scheduleLocks';
import { setMatchUpSchedule } from 'components/tables/matchUpsTable/setMatchUpSchedule';
import { getMatchUpCheckInState, checkInSummary } from 'services/checkIn/checkInState';
import { getCourtTimeBounds } from 'components/tables/matchUpsTable/courtTimeBounds';
import { noteRefusal, readMatchUpNote } from 'services/transitions/saveMatchUpNote';
import type { CandidateConflicts } from 'services/officiating/officialConflicts';
import { openScheduleDatePicker } from 'components/popovers/scheduleDatePicker';
import { openCrowdTrackersModal } from 'components/modals/crowdTrackersModal';
import { getSettlementContext } from 'services/rotatingPartners/settlement';
import { getActiveSessionCount } from 'services/crowd/crowdActivityIndex';
import { readDelegatedOutcome } from 'services/crowd/delegatedOutcome';
import { openMatchUpNotes } from 'components/modals/matchUpNotesModal';
import { enterMatchUpScore } from 'services/transitions/scoreMatchUp';
import { openCheckInEditor } from 'components/checkIn/checkInEditor';
import { fetchOfficialRecords } from 'services/apis/officiatingApi';
import { mutationRequest } from 'services/mutation/mutationRequest';
import { printMatchCards } from 'components/modals/printMatchCards';
import { addPenaltyModal } from 'components/modals/addPenaltyModal';
import { nameIconButton } from 'components/buttons/nameIconButton';
import { ParticipantRoleEnum, tools } from 'competition-factory';
import { exportStatCrew } from 'services/export/exportStatCrew';
import { logMutationError } from 'functions/logMutationError';
import { canExportStatCrew } from 'services/export/statCrew';
import { tmxToast } from 'services/notifications/tmxToast';
import { tournamentEngine } from 'services/factory/engine';
import { timePicker } from 'components/modals/timePicker';
import { tipster } from 'components/popovers/tipster';
import { isFunction } from 'functions/typeOf';
import tippy, { Instance } from 'tippy.js';
import { t } from 'i18n';

// constants
import type { ScheduleTimeField } from 'components/tables/matchUpsTable/scheduleTimeFields';
import { ADD_MATCHUP_OFFICIAL, DELETE_ADHOC_MATCHUPS } from 'constants/mutationConstants';
import { BOTTOM } from 'constants/tmxConstants';

// ParticipantRoleEnum, not the participantRoles object: the object's members
// widen to `string` by object-literal inference and cannot satisfy factory's own
// ParticipantRoleUnion. Enum members keep their literal type.
const OFFICIAL = ParticipantRoleEnum.OFFICIAL;

let officialTip: Instance | undefined;

/** Shared tippy theme for the popover panels this module opens. */
const TIP_THEME = 'light-border';
const ARIA_HIDDEN = 'aria-hidden';

function destroyOfficialTip() {
  if (officialTip) {
    officialTip.destroy();
    officialTip = undefined;
  }
}

export function matchUpActions({
  pointerEvent,
  cell,
  matchUp: suppliedMatchUp,
  callback,
}: {
  pointerEvent: PointerEvent;
  cell?: any;
  matchUp?: any;
  callback?: (data: any) => void;
}): void {
  const matchUp =
    tournamentEngine.findMatchUp({ drawId: suppliedMatchUp?.drawId, matchUpId: suppliedMatchUp?.matchUpId })?.matchUp ??
    suppliedMatchUp;
  const tips = Array.from(document.querySelectorAll('.tippy-content'));
  if (tips.length) {
    tips.forEach((n) => n.remove());
    return;
  }

  const target = cell && (pointerEvent.target as HTMLElement)?.getElementsByClassName('fa-ellipsis-vertical')[0];
  const data = cell?.getRow().getData() || matchUp;

  // the factory decides which items a matchUp is offered (CA, 2026-10-30)
  const { validActions = [] } =
    (matchUp?.matchUpId && tournamentEngine.matchUpActions({ matchUpId: matchUp.matchUpId, drawId: matchUp.drawId })) ||
    {};
  const gates = matchUpMenuGates({ matchUp, validActions });

  const updateRow = (updates: any) => {
    if (!cell) {
      if (callback) callback({ refresh: true });
      return;
    }
    const row = cell.getRow();
    row.update({ ...data, ...updates });
  };

  const clearSchedule = () => {
    const schedule = {
      scheduledDate: '',
      scheduledTime: '',
      courtId: '',
      venueId: '',
    };
    setMatchUpSchedule({
      matchUpId: matchUp.matchUpId,
      schedule,
      callback: () => updateRow({ ...schedule, courtName: '', venueName: '' }),
    });
  };

  const toggleScheduleLock = () => {
    const drawId = matchUp?.drawId;
    if (!drawId) return;
    const locked = !!gates.scheduleLock?.scheduleLocked;
    mutationRequest({
      methods: [buildScheduleLockMethod({ matchUpId: matchUp.matchUpId, drawId, locked: !locked })],
      callback: () => updateRow({ scheduleLocked: !locked }),
    });
  };

  // the dates the write accepts, and why the rest are not offered (`scheduleDatePicker.ts`)
  const setScheduleDate = () =>
    openScheduleDatePicker({
      existingDate: matchUp?.schedule?.scheduledDate,
      matchUpId: matchUp.matchUpId,
      drawId: matchUp.drawId,
      onPicked: (date) =>
        setMatchUpSchedule({
          matchUpId: matchUp.matchUpId,
          schedule: { scheduledDate: date },
          callback: () => updateRow({ scheduledDate: date }),
        }),
    });

  const applySelectedTime = (field: ScheduleTimeField, time: string) => {
    const schedule = matchUp?.schedule || {};
    const bounds = getCourtTimeBounds(matchUp);
    const converted = tools.dateTime.convertTime(time, true) as string;
    if (!converted) return;

    // Previously each of these checks was a bare `return`, so a rejected time looked identical to
    // no interaction at all. The old ordering check also refused any end before its start, which
    // blocked the after-midnight finishes the engine accepts — `validateTimeValue` mirrors the
    // engine's own cross-midnight rule instead.
    const invalid = validateTimeValue({ field, value: converted, schedule, bounds });
    if (invalid) {
      tmxToast({ message: invalid, intent: 'is-danger' });
      return;
    }

    // linked matchUps bound the time; the factory refuses what falls outside, this says why before the round trip
    const outside = timeOutsideBounds({
      bounds: timeAction(field)?.bounds,
      date: schedule.scheduledDate,
      recorded: field !== 'scheduledTime',
      time: converted,
    });
    if (outside) {
      const { date, time } = outside.bound;
      tmxToast({ message: t(outside.key, { time: converted, boundTime: time, date }), intent: 'is-danger' });
      return;
    }

    setMatchUpSchedule({
      matchUpId: matchUp.matchUpId,
      schedule: { [field]: converted },
      callback: () => updateRow({ [field]: converted }),
    });
  };

  const timeAction = (field: ScheduleTimeField): MenuAction | undefined =>
    ({ scheduledTime: gates.scheduleTime, startTime: gates.start, endTime: gates.end })[field];

  const setTimeField = (field: ScheduleTimeField) => {
    const schedule = matchUp?.schedule || {};
    const bounds = getCourtTimeBounds(matchUp);

    timePicker({
      time: resolveTimeSeed({ field, schedule, bounds }),
      callback: ({ time }) => applySelectedTime(field, time),
    });
  };

  /** Bounded so an unconfigured or unreachable AMS cannot stall the picker. */
  const OFFICIALS_REGISTRY_TIMEOUT_MS = 1500;

  const selectOfficial = async () => {
    // without the map, the factory builds only the officials rather than every participant
    const { participants: officials = [] } = tournamentEngine.getParticipants({
      participantFilters: { participantRoles: [OFFICIAL] },
      returnParticipantMap: false,
    });

    if (!officials.length) {
      const noOfficialsEl = document.createElement('div');
      noOfficialsEl.style.cssText =
        'padding:12px; min-width:160px; text-align:center; color:var(--chc-text-secondary);';
      noOfficialsEl.textContent = t('officiating.noOfficialsFound');

      const anchorEl = (target || pointerEvent.target) as HTMLElement;
      destroyOfficialTip();
      officialTip = tippy(anchorEl, {
        content: noOfficialsEl,
        theme: TIP_THEME,
        trigger: 'manual',
        interactive: true,
        placement: BOTTOM as any,
        appendTo: document.body,
      });
      officialTip.show();
      setTimeout(() => destroyOfficialTip(), 2000);
      return;
    }

    const currentOfficialId = matchUp?.schedule?.official;

    // Conflict state per candidate, computed locally — no fetch. Evaluated up front so a TD is never
    // offered a choice that will be refused.
    const conflictPolicy = resolveConflictPolicy();

    // Certification / suspension state lives in courthive-ams, so this one is a fetch. It is bounded
    // rather than awaited indefinitely: most tournaments have no registry configured at all, and a
    // picker that stalls waiting for a service that will never answer is worse than one that opens
    // saying "not checked". A timeout resolves to `undefined`, which IS the not-checkable signal —
    // the failure mode and the honest answer are the same value, so there is nothing to get wrong.
    const recordsById = await fetchOfficialRecords(
      officials.map((official: any) => official?.person?.personId ?? official.participantId),
      AbortSignal.timeout(OFFICIALS_REGISTRY_TIMEOUT_MS),
    );

    const conflictByOfficial = new Map<string, CandidateConflicts>(
      officials.map((official: any) => [
        official.participantId,
        mergeVerdicts(
          evaluateCandidate({
            officialParticipantId: official.participantId,
            policyDefinitions: conflictPolicy,
            matchUpId: matchUp.matchUpId,
            drawId: matchUp.drawId,
          }),
          evaluateEligibility({
            recordsById,
            personId: official?.person?.personId ?? official.participantId,
            asOfDate: matchUp?.schedule?.scheduledDate,
          }),
        ),
      ]),
    );

    const wrapper = document.createElement('div');
    wrapper.style.cssText = 'position:relative; padding:8px; padding-top:20px; min-width:160px;';

    const closeBtn = document.createElement('button');
    closeBtn.type = 'button';
    closeBtn.className = 'tmx-icon-button';
    closeBtn.textContent = '\u00d7';
    nameIconButton(closeBtn, t('common.close'));
    closeBtn.style.cssText =
      'position:absolute; top:2px; right:6px; padding:0 4px; font-size:1rem; line-height:1; z-index:1;';
    closeBtn.onclick = (e) => {
      e.stopPropagation();
      destroyOfficialTip();
    };
    wrapper.appendChild(closeBtn);

    const list = document.createElement('ul');
    list.style.cssText = 'list-style:none; margin:0; padding:0;';

    for (const official of officials) {
      const li = document.createElement('li');
      li.style.cssText = 'padding:4px 8px; cursor:pointer; border-radius:4px;';
      if (official.participantId === currentOfficialId) {
        li.style.backgroundColor = 'var(--tmx-fill-accent)';
        li.style.color = 'var(--chc-on-link)';
      }
      const conflict = conflictByOfficial.get(official.participantId) ?? { level: 'none', reasons: [] };
      const isBlocked = conflict.level === 'blocked';
      // `unknown` = the check could not run. Rendered distinctly and still SELECTABLE: failing open is
      // the deliberate behaviour, and the factory gate re-runs the check on the mutation anyway. What
      // must not happen is it looking like `none`, which is "assessed and clean".
      const notChecked = conflict.level === 'unknown';

      li.textContent = official.participantName ?? null;
      if (notChecked) {
        li.title = `${t('officiating.notChecked')}\n${conflict.reasons.join('\n')}`;
        const mark = document.createElement('span');
        mark.textContent = '?';
        mark.setAttribute(ARIA_HIDDEN, 'true');
        mark.style.cssText = 'margin-left:6px; font-weight:700; color: var(--chc-text-secondary);';
        li.appendChild(mark);
        li.setAttribute('data-conflict', 'unknown');
      } else if (conflict.level !== 'none') {
        // Reasons come from the factory already human-readable, e.g. "Official shares a COACH grouping
        // (Team Alpha) with this participant" — the UI lists them rather than composing a sentence.
        li.title = conflict.reasons.join('\n');
        const dot = document.createElement('span');
        dot.textContent = '\u25cf';
        dot.setAttribute(ARIA_HIDDEN, 'true');
        dot.style.cssText = `margin-left:6px; color:${isBlocked ? 'var(--tmx-status-error)' : 'var(--tmx-status-warning)'};`;
        li.appendChild(dot);
        li.setAttribute('data-conflict', conflict.level);
      }
      if (isBlocked) {
        li.style.cursor = 'not-allowed';
        li.style.opacity = '0.55';
        li.setAttribute('aria-disabled', 'true');
      }

      li.onmouseenter = () => {
        if (official.participantId !== currentOfficialId) li.style.backgroundColor = 'var(--chc-hover-bg)';
      };
      li.onmouseleave = () => {
        if (official.participantId !== currentOfficialId) li.style.backgroundColor = '';
      };
      li.onclick = (e) => {
        e.stopPropagation();
        // A blocking conflict is not selectable. The factory refuses it too — this only avoids
        // dispatching a mutation that is certain to be rejected.
        if (isBlocked) return;
        if (
          conflict.level === 'warn' &&
          !window.confirm(`${t('officiating.conflictWarning')}\n\n${conflict.reasons.join('\n')}`)
        )
          return;
        destroyOfficialTip();
        const methods = [
          {
            method: ADD_MATCHUP_OFFICIAL,
            params: {
              matchUpId: matchUp.matchUpId,
              drawId: matchUp.drawId,
              participantId: official.participantId,
              // The factory gate is the enforcement point; the UI annotation is an affordance.
              policyDefinitions: conflictPolicy,
            },
          },
        ];
        mutationRequest({
          methods,
          callback: (result: any) => {
            if (result.success) updateRow({ official: official.participantName });
          },
        });
      };
      list.appendChild(li);
    }

    wrapper.appendChild(list);

    const anchorEl = (target || pointerEvent.target) as HTMLElement;
    destroyOfficialTip();
    officialTip = tippy(anchorEl, {
      content: wrapper,
      theme: TIP_THEME,
      trigger: 'manual',
      interactive: true,
      maxWidth: 'none',
      placement: BOTTOM as any,
      appendTo: document.body,
    });
    officialTip.show();
  };

  /**
   * The desk panel: one row per INDIVIDUAL, click to toggle.
   *
   * Rows are individuals even for doubles — four names, not two pairs — because the state a desk is
   * managing is "one of the partners is standing here" (D4c). The panel re-derives from the engine
   * after each toggle rather than mutating the row locally, so two operators working the same match
   * converge instead of drifting.
   */
  const openCheckInPanel = () =>
    openCheckInEditor({
      drawId: matchUp.drawId,
      matchUpId: matchUp.matchUpId,
      onChange: () => {
        if (callback) callback({ refresh: true });
        else if (cell) {
          const stored = tournamentEngine.findMatchUp({
            drawId: matchUp.drawId,
            matchUpId: matchUp.matchUpId,
          })?.matchUp;
          cell.getRow().update({ ...cell.getRow().getData(), matchUp: stored });
        }
      },
    });

  // a dual's home team, settable before line-ups exist: its two teams, and Clear for one that was set
  const homeMenu =
    matchUp?.matchUpType === 'TEAM' && matchUp.drawId
      ? homeTeamMenu({ drawId: matchUp.drawId, matchUpId: matchUp.matchUpId })
      : undefined;
  const chooseHomeTeam = () => {
    if (!homeMenu) return;
    const { drawId, matchUpId } = matchUp;
    const send = (method: any) => mutationRequest({ methods: [method], callback: () => callback?.({ refresh: true }) });
    const options = [
      ...homeMenu.teams.map(({ participantId, participantName, isHome }) => ({
        option: isHome ? `${participantName} (${t('overlays.scorecard.home')})` : participantName,
        onClick: () => send(setHomeMethod({ drawId, matchUpId, participantId })),
      })),
      ...(homeMenu.canClear
        ? [{ option: t('matchUpActions.clearHomeTeam'), onClick: () => send(clearHomeMethod({ drawId, matchUpId })) }]
        : []),
    ];
    tipster({
      options,
      title: t('matchUpActions.setHomeTeam'),
      target: target || (pointerEvent.target as HTMLElement),
      config: { placement: BOTTOM },
    });
  };

  // a note travels with the stored result (`saveMatchUpNote`); offered where the factory offers a status change
  const openNotes = () =>
    openMatchUpNotes({
      drawId: matchUp.drawId,
      matchUpId: matchUp.matchUpId,
      callback: () => {
        if (!cell) return callback?.({ refresh: true });
        const notes = readMatchUpNote({ drawId: matchUp.drawId, matchUpId: matchUp.matchUpId });
        updateRow({ matchUp: { ...data.matchUp, notes: notes || undefined } });
      },
    });
  const hasNote = !!matchUp?.notes;

  const crowdTrackerCount = matchUp?.matchUpId ? getActiveSessionCount(matchUp.matchUpId) : 0;
  const hasDelegatedOutcome = !!readDelegatedOutcome(matchUp);

  const items = [
    {
      text: t('rotatingPartners.settlement.title'),
      hide: !matchUp?.drawId || !getSettlementContext(matchUp.drawId, matchUp.matchUpId),
      onClick: () =>
        openRotatingPartnerSettlement({
          drawId: matchUp.drawId,
          matchUpId: matchUp.matchUpId,
          callback: () => callback?.({ refresh: true }),
        }),
    },
    {
      onClick: clearSchedule,
      text: t('pages.schedule.clearSchedule'),
      hide: !gates.clearSchedule,
    },
    {
      onClick: toggleScheduleLock,
      text: gates.scheduleLock?.scheduleLocked ? t('schedule.unlockSchedule') : t('schedule.lockSchedule'),
      hide: !gates.scheduleLock,
    },
    {
      onClick: setScheduleDate,
      text: t('matchUpActions.scheduleDate'),
      hide: !gates.scheduleDate,
    },
    {
      onClick: () => setTimeField('scheduledTime'),
      text: t('matchUpActions.scheduleTime'),
      hide: !gates.scheduleTime,
    },
    {
      onClick: () => setTimeField('startTime'),
      text: t('schedule.startTime'),
      hide: !gates.start,
    },
    {
      onClick: () => setTimeField('endTime'),
      text: t('schedule.endTime'),
      hide: !gates.end,
    },
    {
      // Per-matchUp check-in — the desk action. Deliberately worded "Check in", never "Sign in":
      // signing in is arrival at the tournament and is tournament-wide (D4a).
      onClick: openCheckInPanel,
      text: `${t('checkIn.action')} (${checkInSummary(getMatchUpCheckInState(matchUp))})`,
      hide: !gates.checkIn,
    },
    {
      onClick: () => void selectOfficial(),
      text: t('officiating.selectOfficial'),
      hide: !gates.referee,
    },
    {
      onClick: () =>
        enterMatchUpScore({ matchUp, matchUpId: matchUp.matchUpId, callback: () => callback?.({ refresh: true }) }),
      text: t('draws.changestatus'),
      hide: !gates.status,
    },
    {
      onClick: openNotes,
      text: t(hasNote ? 'matchUpNotes.editAction' : 'matchUpNotes.addAction'),
      hide: !gates.status || !matchUp?.drawId || !!noteRefusal(matchUp),
    },
    {
      onClick: () => gates.penalty && addPenaltyModal({ action: gates.penalty }),
      text: t('draws.penalty'),
      hide: !gates.penalty,
    },
    {
      onClick: chooseHomeTeam,
      text: t('matchUpActions.setHomeTeam'),
      hide: !homeMenu,
    },
    {
      onClick: () => exportStatCrew({ drawId: matchUp.drawId, matchUpId: matchUp.matchUpId }),
      text: t('matchUpActions.exportStatCrew'),
      hide: !matchUp?.drawId || !canExportStatCrew(matchUp),
    },
    {
      onClick: () => printMatchCards({ matchUpIds: [matchUp.matchUpId], drawId: matchUp.drawId, action: 'open' }),
      text: t('matchUpActions.printMatchCard'),
      hide: gates.hidePrint,
    },
    {
      onClick: () =>
        openCrowdTrackersModal({
          matchUpId: matchUp.matchUpId,
          matchUpLabel: matchUp?.roundName ? `${matchUp.roundName}` : undefined,
        }),
      text: t('crowd.viewTrackers', { count: crowdTrackerCount }),
      hide: crowdTrackerCount === 0,
    },
    {
      onClick: () => openNominateScorekeeper({ matchUpId: matchUp.matchUpId, drawId: matchUp.drawId }),
      text: t('crowd.nominateScorekeeper'),
      hide: !gates.scorekeeper,
    },
    {
      onClick: () => removeScorekeeperNomination({ matchUpId: matchUp.matchUpId, drawId: matchUp.drawId }),
      text: t('crowd.removeScorekeeper'),
      hide: !matchUp?.schedule?.scorekeeper,
    },
    {
      onClick: () => openSetDelegatedOutcome({ matchUpId: matchUp.matchUpId, drawId: matchUp.drawId }),
      text: t('crowd.setDelegatedOutcome'),
      hide: crowdTrackerCount === 0,
    },
    {
      onClick: () => confirmDelegatedOutcome({ matchUpId: matchUp.matchUpId, drawId: matchUp.drawId, matchUp }),
      text: t('crowd.confirmDelegatedOutcome'),
      hide: !hasDelegatedOutcome,
    },
  ];

  tipster({ items, target: target || (pointerEvent.target as HTMLElement), config: { placement: BOTTOM } });
}

export function deleteAdHocMatchUp({
  drawId,
  structureId,
  matchUpId,
  callback,
}: {
  drawId: string;
  structureId: string;
  matchUpId: string;
  callback?: () => void;
}): void {
  const methods = [
    {
      method: DELETE_ADHOC_MATCHUPS,
      params: {
        matchUpIds: [matchUpId],
        removeIncomplete: true,
        removeCompleted: true,
        structureId,
        drawId,
      },
    },
  ];
  const postMutation = (result: any) => {
    if (result.success) {
      if (isFunction(callback) && callback) callback();
    } else {
      logMutationError('deleteAdHocMatchUp', result);
    }
  };
  mutationRequest({ methods, callback: postMutation });
}
