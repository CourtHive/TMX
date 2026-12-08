/**
 * Parallel qualifying structures (two or more into the same MAIN round) share one pool of qualifying entries. Who
 * plays in which structure is decided when the draw is generated, by the method the director chooses here:
 *   - Seeded: the pool is ordered by a rating scale and dealt across the structures;
 *   - Random: the pool is shuffled across them;
 *   - Operator: the structures are generated empty, and the director places each structure's participants.
 * This is the pure half: what a draw's options ask for, the choices offered and what the factory is given. The
 * scale itself is resolved in `qualifyingScale`.
 */
import { drawDefinitionConstants } from 'competition-factory';

// constants and types
import { QUALIFYING_GROUP_METHOD } from 'constants/tmxConstants';
import type { Translate } from 'i18n';

const { QUALIFYING_GROUP_OPERATOR, QUALIFYING_GROUP_RANDOM, QUALIFYING_GROUP_SEEDED } = drawDefinitionConstants;

export type QualifyingGroupMethod =
  typeof QUALIFYING_GROUP_OPERATOR | typeof QUALIFYING_GROUP_RANDOM | typeof QUALIFYING_GROUP_SEEDED;

export type QualifyingDistribution = {
  qualifyingGroupMethod: QualifyingGroupMethod;
  scaleAttributes?: any;
};

/** The MAIN rounds that two or more of the draw options' qualifying profiles feed: an absent `roundTarget` is 1. */
export function parallelQualifyingRounds(drawOptions: { qualifyingProfiles?: any[] } | undefined): number[] {
  const profilesByRound = new Map<number, number>();
  for (const profile of drawOptions?.qualifyingProfiles ?? []) {
    const roundTarget = profile?.roundTarget ?? 1;
    profilesByRound.set(roundTarget, (profilesByRound.get(roundTarget) ?? 0) + 1);
  }
  return [...profilesByRound].filter(([, count]) => count > 1).map(([roundTarget]) => roundTarget);
}

/** Whether the draw the options describe has qualifying structures sharing a pool: the director then chooses. */
export function hasParallelQualifying(drawOptions: { qualifyingProfiles?: any[] } | undefined): boolean {
  return parallelQualifyingRounds(drawOptions).length > 0;
}

/** Seeded when the pool can be ordered by a scale, otherwise Random. */
export function defaultQualifyingGroupMethod(scaleAttributes?: any): QualifyingGroupMethod {
  return scaleAttributes ? QUALIFYING_GROUP_SEEDED : QUALIFYING_GROUP_RANDOM;
}

/**
 * The form's select for the method. Without a scale Seeded is shown disabled, and the help says why: there is
 * nothing to order the pool by.
 */
export function qualifyingGroupMethodItem({
  scaleAttributes,
  translate,
  visible = true,
}: {
  scaleAttributes?: any;
  translate: Translate;
  visible?: boolean;
}) {
  const selected = defaultQualifyingGroupMethod(scaleAttributes);
  const methods: [QualifyingGroupMethod, string][] = [
    [QUALIFYING_GROUP_SEEDED, 'drawers.addDraw.qualifyingGroupSeeded'],
    [QUALIFYING_GROUP_RANDOM, 'drawers.addDraw.qualifyingGroupRandom'],
    [QUALIFYING_GROUP_OPERATOR, 'drawers.addDraw.qualifyingGroupOperator'],
  ];
  const help = scaleAttributes
    ? translate('drawers.addDraw.qualifyingGroupHelp', { scaleName: scaleAttributes.scaleName })
    : translate('drawers.addDraw.qualifyingGroupNoScale');
  return {
    options: methods.map(([value, key]) => ({
      disabled: value === QUALIFYING_GROUP_SEEDED && !scaleAttributes,
      selected: value === selected,
      label: translate(key),
      value,
    })),
    label: translate('drawers.addDraw.qualifyingGroupMethod'),
    help: { text: help, visible: true },
    field: QUALIFYING_GROUP_METHOD,
    id: QUALIFYING_GROUP_METHOD,
    value: selected,
    visible,
  };
}

/**
 * What the factory is given for the director's choice. Seeded cannot be asked for without a scale (the factory
 * refuses it), so it falls back to Random; the scale goes with Random too, where it keeps the seeds apart. Operator
 * positions nobody, so it carries no scale.
 */
export function qualifyingDistribution({
  method,
  scaleAttributes,
}: {
  method?: string;
  scaleAttributes?: any;
}): QualifyingDistribution {
  if (method === QUALIFYING_GROUP_OPERATOR) return { qualifyingGroupMethod: QUALIFYING_GROUP_OPERATOR };
  const seeded = method ? method === QUALIFYING_GROUP_SEEDED : !!scaleAttributes;
  return {
    qualifyingGroupMethod: seeded && scaleAttributes ? QUALIFYING_GROUP_SEEDED : QUALIFYING_GROUP_RANDOM,
    ...(scaleAttributes && { scaleAttributes }),
  };
}
