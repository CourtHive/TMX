/**
 * The scale a shared qualifying pool can be ordered by: the active rating scale (as `generateDraw` resolves it), in
 * the scale attributes flighting gives the factory, and only while the factory finds an entry of the pool holding a
 * value for it. Without one, a seeded distribution would be a shuffle under another name.
 */
import { withEventType } from 'components/modals/addFlights/withEventType';
import { tournamentEngine } from 'services/factory/engine';
import { drawDefinitionConstants } from 'competition-factory';
import { preferencesConfig } from 'config/preferencesConfig';
import { scalesMap } from 'config/scalesConfig';

const { QUALIFYING } = drawDefinitionConstants;

export function qualifyingScaleAttributes(event: { eventType?: string; entries?: any[] } | undefined): any {
  const scale = scalesMap[preferencesConfig.get().activeScale?.toLowerCase()];
  if (!event || !scale) return undefined;
  const { accessor, scaleName, scaleType } = scale;
  const scaleAttributes = withEventType(event, { scaleAttributes: { accessor, scaleName, scaleType } });
  const entries = (event.entries ?? []).filter((entry: any) => entry.entryStage === QUALIFYING);
  const { scaledEntries = [] } =
    tournamentEngine.getScaledEntries({ stage: QUALIFYING, scaleAttributes, entries }) ?? {};
  return scaledEntries.length ? scaleAttributes : undefined;
}
