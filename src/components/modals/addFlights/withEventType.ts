import { matchUpTypes } from 'competition-factory';

const { SINGLES } = matchUpTypes;

/** The scale attributes the factory reads an event's entries by: the chosen scale, for the event's type. */
export const withEventType = (event: any, values: any) => ({
  eventType: event.eventType || SINGLES, // Add eventType from event context
  ...values.scaleAttributes,
});
