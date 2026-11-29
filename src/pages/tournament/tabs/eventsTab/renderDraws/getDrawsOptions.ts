/**
 * Get draw navigation options for event.
 * Provides menu options to navigate to draws or delete flights.
 */
import { canDeleteAllFlights, deleteAllFlightsMethod } from 'components/modals/flights/flightDeletion';
import { remainingParticipantIds } from 'components/modals/addFlights/remainingFlights';
import { selectAndDeleteEventFlights } from 'components/modals/selectAndDeleteFlights';
import { addRemainingFlights } from 'components/modals/addFlights/addFlights';
import { navigateToEvent } from 'components/tables/common/navigateToEvent';
import { confirmModal } from 'components/modals/baseModal/baseModal';
import { mutationRequest } from 'services/mutation/mutationRequest';
import { tournamentEngine } from 'services/factory/engine';
import { defaultStructureId } from './defaultStructureId';
import { sortByDrawOrder } from 'functions/drawOrder';
import type { Event } from 'tods-competition-factory';
import { escapeHtml } from 'utilities/escapeHtml';
import { t } from 'i18n';

function deleteAllFlights(eventId: string): void {
  confirmModal({
    okAction: () =>
      mutationRequest({
        methods: [deleteAllFlightsMethod(eventId)],
        callback: (result: any) => result?.success && navigateToEvent({ eventId, renderDraw: true }),
      }),
    query: t('modals.deleteFlights.confirmAll'),
    title: t('ui.deleteAllFlights'),
    okIntent: 'is-danger',
  });
}

export function getDrawsOptions({ eventData, event }: { eventData: any; event?: Event }): any[] {
  const deleteFlights = () => selectAndDeleteEventFlights({ eventData });

  const eventId = eventData?.eventInfo?.eventId;

  // Count total draw items including ungenerated flights
  event ??= tournamentEngine.q.event({ eventId });
  const drawDefs = event?.drawDefinitions || [];
  const flightProfile = tournamentEngine.q.flightProfile({ event });
  const ungeneratedCount =
    flightProfile?.flights?.filter((f: any) => !drawDefs.find((dd: any) => dd.drawId === f.drawId))?.length || 0;
  const totalDrawItems = eventData.drawsData.length + ungeneratedCount;

  const allDrawsOption = {
    onClick: () => navigateToEvent({ eventId, renderDraw: true }),
    label: t('drawActions.allDraws'),
    modifyLabel: false,
    close: true,
  };

  const options: any[] = [allDrawsOption];

  for (const draw of sortByDrawOrder<any>({ items: eventData.drawsData, event })) {
    options.push({
      onClick: () => {
        const structureId = defaultStructureId(draw.structures);
        const drawId = draw.drawId;
        navigateToEvent({ eventId, drawId, structureId, renderDraw: true });
      },
      label: escapeHtml(draw.drawName),
      close: true,
    });
  }

  if (totalDrawItems > 0) {
    options.push({
      onClick: deleteFlights,
      label: t('ui.deleteFlights'),
      modifyLabel: false,
      close: true,
    });
  }

  const remaining = remainingParticipantIds({ event, flightProfile }).length;
  if (flightProfile && remaining) {
    options.push({
      onClick: () => addRemainingFlights({ eventId, callback: () => navigateToEvent({ eventId, renderDraw: true }) }),
      label: t('modals.addFlights.remaining', { count: remaining }),
      modifyLabel: false,
      close: true,
    });
  }

  // only while no flight has a draw: draws are deleted explicitly, with a reason, first
  if (canDeleteAllFlights({ event, flightProfile })) {
    options.push({
      onClick: () => deleteAllFlights(eventId),
      label: t('ui.deleteAllFlights'),
      modifyLabel: false,
      close: true,
    });
  }

  return options;
}
