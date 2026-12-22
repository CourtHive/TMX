/**
 * Event control bar items configuration.
 * Provides search, event/draw/structure navigation, and action options.
 */
import { drawDefinitionConstants, eventConstants, extensionConstants } from 'competition-factory';
import { editDisplaySettings } from 'components/modals/displaySettings/editDisplaySettings';
import type { DrawDefinition, Event as TournamentEvent } from 'competition-factory';
import { renderInlineTopology, destroyInlineTopology } from './inlineTopology';
import { enterParticipantAssignmentMode } from '../participantAssignmentMode';
import { openCompleteMatchUpsPopover } from './completeMatchUpsPopover';
import { openConfigureDraft } from 'components/modals/draftConfigure';
import { mutationRequest } from 'services/mutation/mutationRequest';
import { getQualifierPlacementState } from '../qualifierPlacement';
import { getStructureOptions } from '../getStructureOptions';
import { tournamentEngine } from 'services/factory/engine';
import { editMatchUpFormat } from '../editMatchUpFormat';
import { getActionOptions } from '../getActionOptions';
import { getDrawsOptions } from '../getDrawsOptions';
import { displayConfig } from 'config/displayConfig';
import { placeQualifiers } from '../placeQualifiers';
import { compositions } from 'courthive-components';
import { renderDrawView } from '../renderDrawView';
import { escapeHtml } from 'utilities/escapeHtml';
import { t } from 'i18n';

import { ADD_DRAW_DEFINITION_EXTENSION, ADD_EVENT_EXTENSION } from 'constants/mutationConstants';
import { LEFT, PLACE_QUALIFIERS_BUTTON, RIGHT } from 'constants/tmxConstants';

const { MAIN, QUALIFYING } = drawDefinitionConstants;
const { TEAM } = eventConstants;

export function getEventControlItems({
  updateParticipantFilter,
  structureId,
  eventData,
  drawData,
  eventId,
  drawId,
  roundsView,
  source = tournamentEngine.getEvent({ eventId, drawId }),
}: {
  updateParticipantFilter: (value: string) => void;
  structureId: string;
  eventData: any;
  drawData?: any;
  eventId: string;
  drawId: string;
  roundsView?: string;
  source?: { event?: TournamentEvent; drawDefinition?: DrawDefinition };
}): any[] {
  const { event, drawDefinition } = source;
  const drawsOptions = eventData?.eventInfo ? getDrawsOptions({ eventData, event }) : [];

  drawData = drawData || eventData?.drawsData?.find((data: any) => data.drawId === drawId);
  const structure = drawData?.structures?.find((s: any) => s.structureId === structureId);
  const structureName = structure?.structureName || structure?.stage || 'Structure';

  const structureOptions = getStructureOptions({
    drawDefinition,
    structureId,
    drawData,
    eventId,
  });

  const isTeam = eventData?.eventInfo?.eventType === TEAM;

  const items: any[] = [
    {
      onKeyDown: (e: KeyboardEvent) =>
        e.key === 'Backspace' && (e.target as HTMLInputElement).value.length === 1 && updateParticipantFilter(''),
      onChange: (e: Event) => updateParticipantFilter((e.target as HTMLInputElement).value),
      onKeyUp: (e: Event) => updateParticipantFilter((e.target as HTMLInputElement).value),
      clearSearch: () => updateParticipantFilter(''),
      clearSearchLabel: t('common.clearSearch'),
      placeholder: t('modals.importParticipants.target.participantName'),
      id: 'participantFilter',
      location: LEFT,
      search: true,
    },
    {
      options: drawsOptions.length > 1 ? drawsOptions : undefined,
      label: escapeHtml(drawData?.drawName),
      modifyLabel: true,
      location: LEFT,
    },
    {
      options: structureOptions.length > 1 ? structureOptions : undefined,
      label: escapeHtml(structureName),
      modifyLabel: true,
      location: LEFT,
    },
  ];

  // RIGHT side icon buttons (order: complete all, display, inline scoring, scoring, topology, then assign participants)

  // Complete all matchUps (local mode only — no provider)
  const hasProvider = !!tournamentEngine.q.tournament()?.parentOrganisation?.organisationId;
  if (!hasProvider) {
    items.push({
      onClick: (e: MouseEvent) =>
        openCompleteMatchUpsPopover({ anchor: e.currentTarget as HTMLElement, drawId, structureId, structureName }),
      label: '<i class="fa-solid fa-check-double"></i>',
      toolTip: { content: t('pages.events.completeMatchUps.tooltip'), placement: 'bottom' },
      location: RIGHT,
    });
  }

  // Display settings
  items.push({
    onClick: () =>
      editDisplaySettings({
        drawId,
        eventId,
        callback: () => renderDrawView({ eventId, drawId, structureId, redraw: true }),
      }),
    label: '<i class="fa-solid fa-palette"></i>',
    toolTip: { content: t('pages.events.actionOptions.displaySettings'), placement: 'bottom' },
    location: RIGHT,
  });

  // Inline scoring toggle
  if (!isTeam) {
    const display = drawData?.display || eventData?.eventInfo?.display || {};
    const isInlineActive = display?.compositionName === 'InlineScoring';

    const toggleInlineScoring = () => {
      const currentDisplay = tournamentEngine.findExtension({
        name: extensionConstants.DISPLAY,
        discover: true,
        eventId,
        drawId,
      })?.extension?.value as Record<string, unknown> | undefined;

      const newCompositionName = isInlineActive ? 'Australian' : 'InlineScoring';
      const newComposition = compositions[newCompositionName];
      const extension = {
        value: {
          ...currentDisplay,
          compositionName: newCompositionName,
          theme: newComposition?.theme,
          configuration: newComposition?.configuration,
        },
        name: extensionConstants.DISPLAY,
      };
      const method = drawId ? ADD_DRAW_DEFINITION_EXTENSION : ADD_EVENT_EXTENSION;
      mutationRequest({
        methods: [{ method, params: { eventId, drawId, extension } }],
        callback: () => {
          displayConfig.set({ composition: newComposition });
          renderDrawView({ eventId, drawId, structureId, redraw: true });
        },
      });
    };

    items.push({
      onClick: toggleInlineScoring,
      label: isInlineActive
        ? '<i class="fa-solid fa-table-tennis-paddle-ball" style="color: var(--chc-primary-text)"></i>'
        : '<i class="fa-solid fa-table-tennis-paddle-ball"></i>',
      toolTip: { content: isInlineActive ? 'Disable Inline Scoring' : 'Enable Inline Scoring', placement: 'bottom' },
      location: RIGHT,
    });
  }

  // Edit main scoring (non-TEAM events only)
  if (!isTeam) {
    items.push({
      onClick: () => editMatchUpFormat({ structureId, drawId }),
      label: '<i class="fa-solid fa-gear"></i>',
      toolTip: { content: t('pages.events.actionOptions.editScoring', { name: structureName }), placement: 'bottom' },
      location: RIGHT,
    });
  }

  // View topology — for every draw, a single structure included (CA, 2026-11-08): the topology is where a director
  // sees what a draw is made of and, in its Add playoffs mode, what it can still grow into. Hidden only while there is
  // no draw to show.
  if (drawData?.structures?.length) {
    items.push({
      onClick: () => renderInlineTopology({ eventId, drawId, structureId }),
      label: '<i class="fa-solid fa-sitemap"></i>',
      toolTip: { content: t('pages.events.actionOptions.viewTopology'), placement: 'bottom' },
      location: RIGHT,
    });
  }

  // Draft status button when a draft is active (mode-agnostic via getDraftState)
  const draftState = drawDefinition ? tournamentEngine.q.draftState({ drawDefinition }) : undefined;

  if (draftState) {
    const draftComplete = draftState.status === 'COMPLETED';
    items.push({
      onClick: () =>
        openConfigureDraft({ drawId, eventId, callback: () => renderDrawView({ eventId, drawId, structureId }) }),
      label: t('pages.events.actionOptions.draftStatus'),
      intent: draftComplete ? 'is-info' : 'is-primary',
      location: RIGHT,
    });
  }

  // "Assign participants" button when there are unassigned positions
  const isAssignableStage =
    (structure?.stage === MAIN && structure?.stageSequence === 1) || structure?.stage === QUALIFYING;
  if (isAssignableStage && !isTeam && !draftState) {
    const unassignedCount =
      structure.positionAssignments?.filter((pa: any) => !pa.participantId && !pa.bye && !pa.qualifier).length ?? 0;
    if (unassignedCount > 0) {
      items.push({
        onClick: () => enterParticipantAssignmentMode({ drawId, eventId, structureId }),
        label: t('pages.events.actionOptions.assignParticipants'),
        intent: 'is-warning',
        location: RIGHT,
      });
    }
  }

  // "Place qualifiers" when qualified participants wait for the viewed structure's qualifier positions: MAIN, or a
  // qualifying stage pre-qualifying feeds. A button, not an Actions entry nobody finds (CA, 2026-11-19)
  const isMainStructure = structure?.stage === MAIN && structure?.stageSequence === 1;
  const hasQualifying = drawData?.structures?.some((s: any) => s?.stage === QUALIFYING);
  if ((isMainStructure || structure?.stage === QUALIFYING) && hasQualifying && !draftState) {
    const placement = getQualifierPlacementState({ engine: tournamentEngine, structureId, drawId, eventId });
    // a qualifying stage nothing qualifies into answers for MAIN: no button there
    if (placement.eligible && placement.targetStructureId === structure.structureId) {
      items.push({
        onClick: () =>
          placeQualifiers({
            onPlaced: () => renderDrawView({ eventId, drawId, structureId }),
            structureId: isMainStructure ? undefined : structureId,
            eventId,
            drawId,
          }),
        label: t('pages.events.actionOptions.placeQualifiers'),
        id: PLACE_QUALIFIERS_BUTTON,
        intent: 'is-warning',
        location: RIGHT,
      });
    }
  }

  // [Actions ▼] dropdown — draw-specific actions (furthest right)
  const actionOptions = getActionOptions({
    structureId,
    eventData,
    drawData,
    drawId,
    roundsView,
    drawDefinition,
    hasDraft: !!draftState,
  });
  const visibleActions = actionOptions.filter((opt: any) => !opt.hide);
  if (visibleActions.length > 0) {
    items.push({
      options: visibleActions,
      label: t('pages.events.actions', 'Actions'),
      intent: 'is-info',
      location: RIGHT,
      align: RIGHT,
    });
  }

  return items;
}

/**
 * Returns simplified control bar items for topology view mode.
 * Only shows draw selector on left and "View Draw" button on right.
 */
export function getTopologyControlItems({
  structureId,
  eventData,
  eventId,
  drawId,
}: {
  structureId: string;
  eventData: any;
  eventId: string;
  drawId: string;
}): any[] {
  const drawsOptions = eventData?.eventInfo ? getDrawsOptions({ eventData }) : [];
  const drawData = eventData?.drawsData?.find((data: any) => data.drawId === drawId);

  return [
    {
      options: drawsOptions.length > 1 ? drawsOptions : undefined,
      label: escapeHtml(drawData?.drawName),
      modifyLabel: true,
      location: LEFT,
    },
    {
      onClick: () => {
        destroyInlineTopology();
        renderDrawView({ eventId, drawId, structureId, redraw: true });
      },
      label: t('pages.events.actionOptions.viewDraw'),
      intent: 'is-primary',
      location: RIGHT,
    },
  ];
}
