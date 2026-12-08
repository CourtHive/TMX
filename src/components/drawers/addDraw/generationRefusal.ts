import { parallelQualifying, validateTopology } from 'courthive-components';

/**
 * Why a topology template cannot generate: two qualifying chains into the same main round, which the factory refuses.
 * The builder's own message for the chain's card, so a template says what the builder would have said; `undefined`
 * when the template has no such chains.
 */
export function parallelQualifyingRefusal(state: any): { message?: string } | undefined {
  const parallel = new Set(parallelQualifying(state).map(({ id }) => id));
  if (!parallel.size) return undefined;
  const reason = validateTopology(state).find(({ nodeId }) => nodeId && parallel.has(nodeId));
  return { message: reason?.message };
}

/** A refused generation in words: the factory's error message, and its reason when it gives one. */
export function generationRefusalMessage(result: any): string {
  const info = typeof result?.info === 'string' ? result.info : undefined;
  return [result?.error?.message || 'Error', info].filter(Boolean).join(': ');
}
