import { removeFromTeam } from 'pages/tournament/tabs/participantTab/controlBar/removeFromTeam';
import { SELECT_ALL_FILTERED } from 'components/tables/common/selectAllHeader';
import { formatParticipant } from '../common/formatters/participantFormatter';
import { selectParticipant } from 'components/modals/selectParticipant';
import { positionActionConstants, tools } from 'competition-factory';
import { mutationRequest } from 'services/mutation/mutationRequest';
import { TabulatorFull as Tabulator } from 'tabulator-tables';
import { destroyTipster } from 'components/popovers/tipster';
import { tournamentEngine } from 'services/factory/engine';
import { controlBar } from 'courthive-components';

import { ADD_INDIVIDUAL_PARTICIPANT_IDS, MODIFY_PARTICIPANT } from 'constants/mutationConstants';
import { LEFT, NONE, OVERLAY, RIGHT, SUB_TABLE } from 'constants/tmxConstants';
import { t } from 'i18n';

const { ASSIGN_PARTICIPANT } = positionActionConstants;
const xa = tools.extractAttributes;

export const teamRowFormatter = (row: any): void => {
  const holderEl = document.createElement('div');

  const controlEl = document.createElement('div');
  controlEl.className = 'tableControl';
  controlEl.style.marginBottom = '1em';

  holderEl.appendChild(controlEl);

  const borderStyle = '1px solid var(--tmx-border-primary)';
  const tableEl = document.createElement('div');
  tableEl.style.backgroundColor = 'var(--tmx-bg-primary)';
  tableEl.style.border = borderStyle;
  tableEl.style.width = '99%';

  holderEl.className = SUB_TABLE;
  holderEl.style.display = NONE;
  holderEl.style.boxSizing = 'border-box';
  holderEl.style.paddingLeft = '10px';
  holderEl.style.borderTop = borderStyle;
  holderEl.style.borderBottom = borderStyle;

  holderEl.appendChild(tableEl);

  row.getElement().appendChild(holderEl);

  const participant = row.getData();

  const getData = (individualParticipants: any[]) => {
    const genderCounts: Record<string, number> = {};
    return individualParticipants?.map((p) => {
      const sex = p.person?.sex || 'OTHER';
      if (!genderCounts[sex]) genderCounts[sex] = 0;
      genderCounts[sex] += 1;
      return { ...p, order: genderCounts[sex] };
    });
  };

  const data = getData(participant.individualParticipants);

  const ipTable = new Tabulator(tableEl, {
    placeholder: t('entries.noIndividualParticipants'),
    index: 'participantId',
    layout: 'fitColumns',
    movableRows: true,
    maxHeight: 400,
    data,
    columns: [
      {
        cellClick: (_: any, cell: any) => cell.getRow().toggleSelect(),
        ...SELECT_ALL_FILTERED,
        formatter: 'rowSelection',
        headerSort: false,
        responsive: false,
        hozAlign: LEFT,
        width: 5,
      },
      { title: t('tables.teamRow.order'), headerSort: false, field: 'order', width: 70 },
      { title: t('tables.teamRow.name'), field: 'participantName', formatter: formatParticipant(undefined) },
      { title: t('tables.teamRow.gender'), field: 'person.sex', width: 100 },
    ],
  });
  ipTable.on('scrollVertical', destroyTipster);
  ipTable.on('rowMoved', (row: any) => {
    const table = row.getTable();
    const tableData = table.getData().map((p: any, i: number) => ({ ...p, order: i + 1 }));
    const individualParticipantIds = tableData.map(({ participantId }: any) => participantId);
    const methods = [
      {
        params: { participant: { participantId: participant.participantId, individualParticipantIds } },
        method: MODIFY_PARTICIPANT,
      },
    ];
    const postMutation = (result: any) => {
      if (result.success) {
        const rows = table.getRows();
        const individualParticipants = rows.map((r: any) => r.getData());
        const data = getData(individualParticipants);
        rows.forEach((r: any, i: number) => r.update(data[i]));
      }
    };
    mutationRequest({ methods, callback: postMutation });
  });

  const addIndividualParticipants = () => {
    const onSelection = (result: any) => {
      if (result.participantId) {
        const individualParticipants = result.selected;
        const individualParticipantIds = (
          result.selected ? result.selected.map(xa('participantId')) : [result.participantId]
        ).filter(Boolean);
        const newParticipantIds = (participant.individualParticipants ?? [])
          .map(xa('participantId'))
          .concat(individualParticipantIds);

        if (individualParticipantIds?.length) {
          const methods = [
            {
              method: ADD_INDIVIDUAL_PARTICIPANT_IDS,
              params: {
                groupingParticipantId: participant.participantId,
                individualParticipantIds,
              },
            },
            {
              params: {
                participant: { participantId: participant.participantId, individualParticipantIds: newParticipantIds },
              },
              method: MODIFY_PARTICIPANT,
            },
          ];
          const postMutation = (result: any) => {
            if (result.success) {
              participant.individualParticipants = (participant.individualParticipants ?? []).concat(
                individualParticipants,
              );
              participant.membersCount = participant.individualParticipants.length;
              row.update(participant);
              const table = row.getTable();
              table.redraw(true);
            }
          };
          mutationRequest({ methods, callback: postMutation });
        }
      }
    };

    const existingParticipantIds = participant.individualParticipants?.map(xa('participantId')) || [];
    const { participants = [] } = tournamentEngine.getParticipants({
      participantFilters: { participantTypes: ['INDIVIDUAL'] },
      withISO2: true,
    });

    const participantsAvailable = participants.filter(
      ({ participantId }: any) => !existingParticipantIds.includes(participantId),
    );

    const action = {
      type: ASSIGN_PARTICIPANT,
      participantsAvailable,
    };

    selectParticipant({
      title: t('tables.teamRow.selectPlayersToAdd'),
      activeOnEnter: true,
      selectionLimit: 99,
      onSelection,
      action,
    });
  };

  const items = [
    {
      onClick: () => removeFromTeam({ table: ipTable, team: participant }),
      label: t('pages.events.deleteSelected'),
      intent: 'is-danger',
      stateChange: true,
      location: OVERLAY,
    },
    {
      onClick: addIndividualParticipants,
      label: t('entries.addPlayers'),
      intent: 'is-primary',
      location: RIGHT,
    },
  ];

  controlBar({ table: ipTable, target: controlEl, items });
};
