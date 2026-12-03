import { drawDefinitionConstants } from 'tods-competition-factory';

// constants and types
import type { ItemStructure, Structure } from 'tods-competition-factory';

/** The value, or a thrown Error naming what was missing: narrows a test's lookup without a cast. */
export function defined<T>(value: T | null | undefined, what = 'value'): T {
  if (value === null || value === undefined) throw new Error(`expected ${what} to be defined`);
  return value;
}

/** The structure, narrowed to one holding matchUps and position assignments; a container (or nothing) throws. */
export function itemStructure(structure: Structure | null | undefined, what = 'structure'): ItemStructure {
  const value = defined(structure, what);
  if (value.structureType === drawDefinitionConstants.CONTAINER) throw new Error(`expected ${what} to hold matchUps`);
  return value;
}
