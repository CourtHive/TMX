import { tournamentEngine } from 'services/factory/engine';

/** Read the source record and the projection used to select and paint the structure in this render. */
export function readDrawViewData(eventId: string, drawId: string) {
  const { event, drawDefinition } = tournamentEngine.getEvent({ eventId, drawId });
  const eventData =
    drawDefinition &&
    tournamentEngine.getEventData({
      eventId,
      includePositionAssignments: true,
      participantsProfile: {
        convertExtensions: true,
        withScaleValues: true,
        withGroupings: true,
        withISO2: true,
        withIOC: true,
      },
    }).eventData;
  return { event, drawDefinition, eventData };
}
