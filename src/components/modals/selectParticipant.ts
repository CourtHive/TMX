/**
 * Select participant modal with search and filtering.
 * Supports single/multiple selection, alternates, qualifiers, swapping, and lucky losers.
 */
import { createSearchFilter } from 'components/tables/common/filters/createSearchFilter';
import { createSelectionTable } from 'components/tables/selection/createSelectionTable';
import { positionActionConstants } from 'competition-factory';
import { closeModal, openModal } from './baseModal/baseModal';
import { controlBar } from 'courthive-components';
import { context } from 'services/context';
import { t } from 'i18n';

import { LEFT } from 'constants/tmxConstants';

const { ALTERNATE_PARTICIPANT, ASSIGN_PARTICIPANT, LUCKY_PARTICIPANT, QUALIFYING_PARTICIPANT, SWAP_PARTICIPANTS } =
  positionActionConstants;

const getActionTypes = (): Record<string, any> => ({
  [ALTERNATE_PARTICIPANT]: {
    selections: 'availableAlternates',
    targetAttribute: 'participantId',
    param: 'alternateParticipantId',
    title: t('modals.selectParticipant.assignAlternate'),
  },
  [ASSIGN_PARTICIPANT]: {
    selections: 'participantsAvailable',
    targetAttribute: 'participantId',
    title: t('modals.selectParticipant.selectParticipant'),
  },
  [LUCKY_PARTICIPANT]: {
    selections: 'availableLuckyLosers',
    targetAttribute: 'participantId',
    param: 'luckyLoserParticipantId',
    title: t('modals.selectParticipant.assignLuckyLoser'),
  },
  [QUALIFYING_PARTICIPANT]: {
    selections: 'qualifyingParticipants',
    targetAttribute: 'participantId',
    param: 'qualifyingParticipantId',
    title: t('modals.selectParticipant.assignQualifier'),
  },
  [SWAP_PARTICIPANTS]: {
    selections: ['availableAssignments', 'swappableParticipants'],
    targetAttribute: 'drawPosition',
    title: t('modals.selectParticipant.swapDrawPositions'),
    param: 'drawPositions',
  },
  selectParticipants: {
    selections: 'participantsAvailable',
    targetAttribute: 'participantId',
    title: t('modals.selectParticipant.selectParticipants'),
  },
});

export function selectParticipant(params: any): void {
  const { selectedParticipantIds, selectionLimit, activeOnEnter, selectOnEnter, onSelection, update, action } = params;
  // the selection is submitted with the Select button, not as soon as the limit is reached
  const confirmSelection = !!params.confirmSelection;
  const actionTypes = getActionTypes();
  const actionType = actionTypes[action.type];
  if (!actionType?.targetAttribute) return;

  const title = params.title || actionType.title || t('modals.selectParticipant.selectParticipant');
  let selected: any;
  let controlInputs: any;

  const onClick = () => {
    const attribute = actionType.targetAttribute;
    const param = actionType.param || actionType.targetAttribute;
    const value = Array.isArray(selected) ? selected[0]?.[attribute] : selected?.[attribute];
    if (action.type === 'SWAP') {
      if (value) {
        action.payload.drawPositions.push(value);
        onSelection({ [param]: action.payload.drawPositions });
      } else if (selected?.length === 1) {
        const participantId = selected?.[0]?.participantId;
        action.payload.participantIds.push(participantId);
        onSelection({ participantIds: action.payload.participantIds });
      }
    } else if (value) {
      onSelection({ [param]: value, selected });
    }
  };

  const controlId = 'selectionControl';
  const anchorId = 'selectionTable';
  const buttons = [
    { label: t('common.cancel'), intent: 'none', close: true },
    { hide: selectionLimit === 1 && !confirmSelection, label: t('select'), intent: 'is-info', onClick, close: true },
  ];
  const onClose = () => {
    const table = context.tables['selectionTable'];
    table?.destroy();

    delete context.tables['selectionTable'];
  };
  const content = `
    <div style='min-height: 420px'>
      <div id='${controlId}'></div>
      <div id='${anchorId}'></div>
    </div>
  `;

  if (update) {
    update({ title, content, buttons, onClose });
  } else {
    openModal({ title, content, buttons, onClose });
  }

  const onSelected = (value: any) => {
    selected = value;
    if (!confirmSelection && selectionLimit && selected?.length === selectionLimit) {
      closeModal();
      onClick();
    }
  };
  const data = Array.isArray(actionType.selections)
    ? action[actionType.selections.find((s: string) => action[s])]
    : action[actionType.selections];
  const { table } = (createSelectionTable as any)({
    selectedParticipantIds,
    targetAttribute: actionType.targetAttribute,
    selectionLimit,
    onSelected,
    anchorId,
    data,
  });

  const setSearchFilter = createSearchFilter(table);
  const checkSelection = () => {
    const active = table.getData('active');
    if (active.length === 1) {
      if (selectOnEnter) {
        selected = active[0];
        closeModal();
        onClick();
      } else if (activeOnEnter) {
        const selectedIds = selected?.map((s: any) => s.participantId) || [];
        const activeId = active[0].participantId;
        if (!selectedIds.includes(activeId)) {
          if (Array.isArray(selected)) {
            selected.push(active[0]);
          } else {
            selected = active;
          }
          table.selectRow([activeId]);
          controlInputs['participantSearch'].value = '';
        }
      }
    }
  };

  const onSearchKeyDown = (e: KeyboardEvent) => {
    if (e.key === 'Backspace' && (e.target as HTMLInputElement).value.length === 1) {
      setSearchFilter('');
    }
    if (e.key === 'Enter') {
      checkSelection();
    }
  };
  const items = [
    {
      onKeyDown: onSearchKeyDown,
      onChange: (e: Event) => setSearchFilter((e.target as HTMLInputElement).value),
      onKeyUp: (e: Event) => setSearchFilter((e.target as HTMLInputElement).value),
      clearSearch: () => setSearchFilter(''),
      clearSearchLabel: t('common.clearSearch'),
      placeholder: t('modals.selectParticipant.searchEntries'),
      id: 'participantSearch',
      location: LEFT,
      search: true,
      focus: true,
    },
  ];

  const target = document.getElementById(controlId) || undefined;

  controlInputs = controlBar({ table, target, items })?.inputs;
}
