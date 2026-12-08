/**
 * Add draw configuration drawer.
 * Provides form for creating new draw/flight with matchUp format and generation options.
 */
import { clampToTarget, selectTarget, targetNotice, type QualifyingTarget } from './qualifyingTargets';
import { attachTopologyStructures, topologyDrawEntries } from './topologyPostGeneration';
import { getDrawFormItems, QUALIFYING_TARGET_NOTICE_ID } from './getDrawFormItems';
import { getMatchFormatLabels } from 'components/modals/matchFormatLabels';
import { navigateToEvent } from 'components/tables/common/navigateToEvent';
import { prepareRotatingDraw } from 'services/rotatingPartners/creation';
import { getDrawFormRelationships } from './getDrawFormRelationships';
import { informModal } from 'components/modals/baseModal/baseModal';
import { mutationRequest } from 'services/mutation/mutationRequest';
import { mountRotatingFormatFields } from './rotatingFormatFields';
import { parallelQualifyingRefusal } from './generationRefusal';
import { drawDefinitionConstants } from 'competition-factory';
import { getDrawTypeInfoKey } from './drawTypeDescriptions';
import { tournamentEngine } from 'services/factory/engine';
import { findTopologyTemplate } from './topologyTemplates';
import { navigateToTopology } from 'pages/tournament/topologyPage';
import { tmxToast } from 'services/notifications/tmxToast';
import { resolveDrawFormMode } from './drawFormModel';
import { submitDrawParams } from './submitDrawParams';
import { generateDraw } from './generateDraw';
import { context } from 'services/context';
import { t, translate } from 'i18n';

const WARNING_INTENT = 'is-warning';
const ROTATING_CONFIG_ERROR = 'rotatingPartners.creation.configError';
const { LUCKY_DRAW, MAIN } = drawDefinitionConstants;
import {
  getMatchUpFormatModal,
  mountRoundProfileEditor,
  renderButtons,
  renderForm,
  validators,
  topologyToDrawOptions,
  type RoundProfileEditorController,
} from 'courthive-components';

// constants
import {
  CUSTOM,
  DRAW_NAME,
  DRAW_SIZE,
  DRAW_TYPE,
  NONE,
  QUALIFIERS_COUNT,
  QUALIFYING_FIRST,
  QUALIFYING_TARGET_ROUND,
  RIGHT,
  STRUCTURE_NAME,
  TOPOLOGY_TEMPLATE_PREFIX,
} from 'constants/tmxConstants';

type AddDrawParams = {
  callback?: (result: any) => void;
  isPopulateMain?: boolean;
  isQualifying?: boolean;
  flightNumber?: number;
  drawName?: string;
  structureId?: string;
  eventId: string;
  drawId?: string;
  /** When supplied, the new draw's `drawEntries` are derived from these
   *  participantIds (cross-stage allowed) instead of falling back to
   *  `event.entries` filtered by `DIRECT_ENTRY_STATUSES`. Passed through
   *  from the unified entries panel when rows are selected at click time. */
  selectedParticipantIds?: string[];
  /** ATTACH_QUALIFYING: `getAvailableQualifyingTargets().targets` for `structureId`, read by the
   *  caller that offered the action, so the drawer can show what already feeds each round and clamp
   *  the qualifiers count to the chosen round's capacity. */
  qualifyingTargets?: QualifyingTarget[];
};

export function addDraw({
  isPopulateMain,
  isQualifying,
  flightNumber,
  structureId,
  callback,
  drawName,
  eventId,
  drawId,
  selectedParticipantIds,
  qualifyingTargets,
}: AddDrawParams): void {
  const event = tournamentEngine.q.event({ eventId });
  if (!event) return;

  // Phase D: resolve the flag tuple into a single DrawFormMode at the
  // drawer boundary. Downstream functions receive the mode directly.
  const mode = resolveDrawFormMode({ event, drawId, isQualifying, isPopulateMain, structureId, qualifyingTargets });
  const {
    items,
    structurePositionAssignments,
    maxQualifiers: targetMaxQualifiers,
    qualifyingTargets: openTargets,
  } = getDrawFormItems({ event, mode });
  const relationships = getDrawFormRelationships({
    maxQualifiers: targetMaxQualifiers ?? structurePositionAssignments?.length,
    isQualifying,
    isPopulateMain,
    drawId,
    event,
  });

  let rotatingFields: ReturnType<typeof mountRotatingFormatFields> | undefined;
  let inputs: any;
  let roundProfileEditor: RoundProfileEditorController | undefined;
  const content = (elem: HTMLElement) => {
    inputs = renderForm(elem, items, relationships);
    attachDrawTypeHelp(inputs);
    attachTargetRoundSync({ inputs, qualifyingTargets: openTargets });

    // LUCKY_DRAW: bespoke chained-input round-profile editor mounted after the
    // form. Visible whenever LUCKY_DRAW is selected; if the user touches the
    // strip the explicit roundProfile is sent to the factory, otherwise the
    // submit just lets the factory derive the default ceil-halving cascade.
    const initialDrawSize = Number.parseInt(inputs[DRAW_SIZE]?.value) || 0;
    roundProfileEditor = mountRoundProfileEditor(elem, {
      drawSize: initialDrawSize,
      labels: {
        title: t('addDrawForm.roundProfile'),
        subtitle: t('addDrawForm.matchUpsPerRound'),
        reset: t('formatWizard.reset'),
        evenDrawSizeRequired: t('addDrawForm.evenDrawSize'),
      },
    });
    roundProfileEditor.setVisible(false);

    const drawTypeInput = inputs[DRAW_TYPE] as HTMLSelectElement | undefined;
    const drawSizeInput = inputs[DRAW_SIZE] as HTMLInputElement | undefined;

    const syncEditorDrawSize = () => {
      const size = Number.parseInt(drawSizeInput?.value || '0') || 0;
      roundProfileEditor?.setDrawSize(size);
    };
    const syncEditorVisibility = () => {
      const selectedDrawType =
        drawTypeInput?.options?.[drawTypeInput.selectedIndex]?.getAttribute('value') || drawTypeInput?.value;
      const isLucky = selectedDrawType === LUCKY_DRAW;
      // drawType change triggers a drawSize coercion in getDrawFormRelationships
      // (raw entry count for LUCKY_DRAW vs nextPowerOf2 for elimination types).
      // Re-read drawSize before showing the editor so the freshly-coerced value
      // populates the strip — otherwise the editor stays on the pre-change size.
      if (isLucky) syncEditorDrawSize();
      roundProfileEditor?.setVisible(isLucky);
    };

    drawTypeInput?.addEventListener('change', syncEditorVisibility);
    drawSizeInput?.addEventListener('input', syncEditorDrawSize);
    drawSizeInput?.addEventListener('change', syncEditorDrawSize);
    syncEditorVisibility();
    if (event.eventType === 'DOUBLES' && !drawId && !isQualifying && !isPopulateMain) {
      rotatingFields = mountRotatingFormatFields({ target: elem, inputs, event, selectedParticipantIds });
    }
    // a new draw can go on in the draw builder, laid out as the drawer now describes it (CA, 2026-11-17)
    // a flight's drawer (its reserved drawId) hands over the flight, so the builder works on the flight's entries
    if (mode.kind === 'NEW_MAIN') elem.appendChild(openInBuilderLink({ eventId, drawId, inputs: () => inputs }));
  };

  const isValid = () => {
    const isQualifyingFirst = inputs[QUALIFYING_FIRST]?.checked;
    if (isQualifying || isQualifyingFirst) {
      return validators.nameValidator(4)(inputs[STRUCTURE_NAME].value);
    }
    return validators.nameValidator(3)(inputs[DRAW_NAME].value);
  };

  let rotatingCreationPending = false;
  const createRotating = () => {
    if (rotatingCreationPending) return;
    const { config, error } = rotatingFields!.read();
    if (!config || error) {
      tmxToast({ message: error || t(ROTATING_CONFIG_ERROR), intent: WARNING_INTENT });
      return;
    }
    const seed = crypto.getRandomValues(new Uint32Array(1))[0];
    const prepared = prepareRotatingDraw(eventId, inputs[DRAW_NAME].value, config, seed);
    if (!prepared.drawDefinition || prepared.error) {
      tmxToast({
        message:
          prepared.error === 'roster'
            ? t('rotatingPartners.creation.rosterError')
            : String(prepared.error || t(ROTATING_CONFIG_ERROR)),
        intent: WARNING_INTENT,
      });
      return;
    }
    rotatingCreationPending = true;
    mutationRequest({
      methods: prepared.methods,
      callback: (result) => {
        rotatingCreationPending = false;
        if (result.success) {
          context.drawer.close();
          callback?.({ ...result, drawDefinition: prepared.drawDefinition });
        }
      },
    });
  };

  const checkParams = () => {
    if (rotatingFields?.active()) {
      if (!isValid()) tmxToast({ message: t('drawers.addDraw.missingName'), intent: 'is-danger' });
      else createRotating();
      return;
    }
    const selectedDrawType =
      inputs[DRAW_TYPE]?.options?.[inputs[DRAW_TYPE].selectedIndex]?.getAttribute?.('value') ||
      inputs[DRAW_TYPE]?.value;
    if (selectedDrawType?.startsWith(TOPOLOGY_TEMPLATE_PREFIX)) {
      context.drawer.close();
      const templateName = selectedDrawType.slice(TOPOLOGY_TEMPLATE_PREFIX.length);
      generateFromTopologyTemplate({ templateName, eventId, drawId, callback });
      return;
    }
    if (!isValid()) {
      tmxToast({ message: t('drawers.addDraw.missingName'), intent: 'is-danger' });
    } else if (inputs.matchUpFormat?.value === CUSTOM) {
      const setMatchUpFormat = (matchUpFormat: string) => {
        if (matchUpFormat) {
          (submitDrawParams as any)({
            isPopulateMain,
            event,
            inputs,
            callback,
            structureId,
            matchUpFormat,
            drawId,
            drawName,
            isQualifying,
            roundProfileEditor,
            selectedParticipantIds,
          });
        }
      };
      (getMatchUpFormatModal as any)({
        callback: setMatchUpFormat,
        config: { labels: getMatchFormatLabels() },
        modalConfig: {
          style: {
            fontSize: '12px',
            border: '3px solid var(--tmx-border-focus)',
          },
        },
      });
    } else {
      (submitDrawParams as any)({
        isPopulateMain,
        event,
        inputs,
        callback,
        structureId,
        drawId,
        drawName,
        isQualifying,
        roundProfileEditor,
        selectedParticipantIds,
      });
    }
  };

  const buttons = [
    { label: t('common.cancel'), intent: NONE, onClick: () => context.drawer.close() },
    {
      label: t('drawers.addDraw.generate'),
      id: 'generateDraw',
      intent: 'is-primary',
      onClick: checkParams,
    },
  ];

  const title = isPopulateMain
    ? t('drawers.addDraw.generateMainDraw')
    : flightNumber
      ? t('drawers.addDraw.generateFlight')
      : t('drawers.addDraw.configureDraw');

  const footer = (elem: HTMLElement, close: () => void) =>
    renderButtons(elem, buttons, () => {
      if (!rotatingFields?.active() && isValid()) close();
    });
  context.drawer.open({ title, content, footer, side: RIGHT, width: '300px' });
}

/** The drawer's choices, handed to the draw builder: a saved template chosen as the type opens as that template. */
function openInBuilderLink({
  eventId,
  drawId,
  inputs,
}: {
  eventId: string;
  drawId?: string;
  inputs: () => any;
}): HTMLElement {
  const link = document.createElement('button');
  link.type = 'button';
  link.className = 'add-draw-open-in-builder';
  link.textContent = `${t('drawers.addDraw.openInBuilder')} \u2192`;
  link.style.cssText =
    'margin-top: 1em; border: none; background: none; padding: 0; cursor: pointer; color: var(--tmx-accent-blue); text-decoration: underline;';
  link.onclick = () => {
    const values = inputs();
    const select = values[DRAW_TYPE] as HTMLSelectElement | undefined;
    const drawType = select?.options?.[select.selectedIndex]?.getAttribute('value') || select?.value;
    context.drawer.close();
    if (drawType?.startsWith(TOPOLOGY_TEMPLATE_PREFIX)) {
      navigateToTopology({ eventId, drawId, templateName: drawType.slice(TOPOLOGY_TEMPLATE_PREFIX.length) });
      return;
    }
    const count = (field: string) => {
      const value = Number.parseInt(values[field]?.value, 10);
      return Number.isFinite(value) ? value : undefined;
    };
    navigateToTopology({
      eventId,
      drawId,
      formChoices: {
        drawName: values[DRAW_NAME]?.value,
        drawSize: count(DRAW_SIZE),
        qualifiersCount: count(QUALIFIERS_COUNT),
        drawType,
      },
    });
  };
  return link;
}

function generateFromTopologyTemplate({
  templateName,
  eventId,
  drawId,
  callback,
}: {
  templateName: string;
  eventId: string;
  drawId?: string;
  callback?: (result: any) => void;
}): void {
  const template = findTopologyTemplate(templateName);
  if (!template) {
    tmxToast({ message: `Template "${templateName}" not found`, intent: 'is-danger' });
    return;
  }

  const state = {
    ...template.state,
    selectedNodeId: null,
    selectedEdgeId: null,
  };

  // two qualifying chains into one main round cannot generate: say why, in the builder's words
  const refusal = parallelQualifyingRefusal(state);
  if (refusal) {
    tmxToast({ message: refusal.message ?? t('topology.drawFailed'), intent: 'is-danger', pauseOnHover: true });
    return;
  }

  let drawOptions: any;
  let postGenerationMethods: any[];
  try {
    const result = topologyToDrawOptions(state);
    drawOptions = result.drawOptions;
    postGenerationMethods = result.postGenerationMethods;
  } catch (err: any) {
    tmxToast({ message: err.message || 'Failed to convert topology', intent: 'is-danger' });
    return;
  }

  drawOptions.eventId = eventId;
  if (drawId) drawOptions.drawId = drawId;

  const event = tournamentEngine.q.event({ eventId });
  if (!event) return;

  drawOptions.drawEntries = topologyDrawEntries({ event, state });

  const postGeneration = (result: any) => {
    if (!result?.drawDefinition) {
      tmxToast({ message: t('topology.drawFailed'), intent: 'is-danger' });
      return;
    }

    const generatedDrawId = result.drawDefinition.drawId;
    const mainStructureId = result.drawDefinition.structures?.find((s: any) => s.stage === MAIN)?.structureId;

    attachTopologyStructures({
      drawDefinition: result.drawDefinition,
      postGenerationMethods,
      onDone: ({ unresolved }) => {
        if (unresolved.length) {
          tmxToast({
            message: t('topology.structuresNotAttached', { unattached: unresolved.join(', ') }),
            intent: WARNING_INTENT,
          });
        } else {
          tmxToast({ message: t('topology.drawGenerated'), intent: 'is-success' });
        }
        navigateToEvent({ eventId, drawId: generatedDrawId, structureId: mainStructureId, renderDraw: true });
        if (callback) callback(result);
      },
    });
  };

  generateDraw({ drawOptions, eventId, callback: postGeneration });
}

/** When the operator changes the target round, the notice and the qualifiers ceiling follow it. */
function attachTargetRoundSync({
  qualifyingTargets,
  inputs,
}: {
  qualifyingTargets: QualifyingTarget[];
  inputs: any;
}): void {
  const roundSelect = inputs?.[QUALIFYING_TARGET_ROUND] as HTMLSelectElement | undefined;
  if (!roundSelect || qualifyingTargets.length < 2) return;
  roundSelect.addEventListener('change', () => {
    const target = selectTarget(qualifyingTargets, roundSelect.value);
    if (!target) return;
    const notice = document.getElementById(QUALIFYING_TARGET_NOTICE_ID);
    if (notice) notice.innerHTML = targetNotice(target, translate);
    const qualifiersInput = inputs[QUALIFIERS_COUNT] as HTMLInputElement | undefined;
    if (qualifiersInput) {
      const requested = Number.parseInt(qualifiersInput.value, 10);
      qualifiersInput.value = String(clampToTarget(requested, target));
    }
  });
}

function attachDrawTypeHelp(inputs: any) {
  const drawTypeSelect = inputs[DRAW_TYPE] as HTMLSelectElement;
  if (!drawTypeSelect) return;

  // Find the field container (parent label row) for the draw type select
  const fieldContainer = drawTypeSelect.closest('.field');
  if (!fieldContainer) return;
  const labelEl = fieldContainer.querySelector('label');
  if (!labelEl) return;

  // Create (?) button next to the label
  const helpBtn = document.createElement('span');
  helpBtn.textContent = '\u24D8';
  helpBtn.title = t('drawers.addDraw.drawTypeInfo');
  helpBtn.style.cssText = 'cursor: pointer; margin-left: 0.4em; color: var(--tmx-text-muted, #888); font-size: 0.9em;';
  labelEl.appendChild(helpBtn);

  const showInfo = () => {
    const selectedValue =
      drawTypeSelect.options[drawTypeSelect.selectedIndex]?.getAttribute('value') || drawTypeSelect.value;
    const infoKey = getDrawTypeInfoKey(selectedValue);
    const description = t(`drawers.addDraw.drawTypeDescriptions.${infoKey}`, { defaultValue: '' });
    const selectedLabel = drawTypeSelect.options[drawTypeSelect.selectedIndex]?.textContent || selectedValue;
    const message = description
      ? `<div><strong>${selectedLabel}</strong></div><div style="margin-top: 0.5em;">${description}</div>`
      : `<div><strong>${selectedLabel}</strong></div>`;

    informModal({
      title: t('drawers.addDraw.drawTypeInfo'),
      message,
      okAction: undefined,
    });
  };

  helpBtn.addEventListener('click', (e) => {
    e.preventDefault();
    e.stopPropagation();
    showInfo();
  });
}
