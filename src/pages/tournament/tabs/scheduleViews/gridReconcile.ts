/**
 * Which court-grid cells a render has to replace.
 *
 * The grid's data is still computed for the whole date on every render: conflicts, the strip and rest all cross cells,
 * so recomputing one matchUp would be wrong. Only the DOM work is targeted. Each slot (every cell below the headers, in
 * DOM order) is described by a signature: the inputs its node is drawn from. A slot whose signature is unchanged keeps
 * its node; one that changed is rebuilt in place. Anything that changes the grid's shape (layout, the courts on
 * screen, the row count, the date, the language, Plan mode) is in the frame key, and a different frame rebuilds
 * everything.
 *
 * A signature that changes when nothing visible did only costs a rebuild of that cell. A signature that misses an
 * input leaves a cell stale, so every input the cell is drawn from goes in.
 */

export interface GridFrame {
  /** The grid's shape: a different key rebuilds every slot. */
  key: string;
  /** One per slot, in DOM order. */
  signatures: string[];
}

export type GridReconcilePlan = { rebuild: true } | { rebuild: false; changed: number[] };

export function planGridReconcile(previous: GridFrame | undefined, next: GridFrame): GridReconcilePlan {
  if (!previous || previous.key !== next.key) return { rebuild: true };
  // The frame fixes the slot count; a mismatch means the frame key missed an input, so rebuild rather than guess.
  if (previous.signatures.length !== next.signatures.length) return { rebuild: true };
  const changed: number[] = [];
  for (let i = 0; i < next.signatures.length; i++) {
    if (previous.signatures[i] !== next.signatures[i]) changed.push(i);
  }
  return { rebuild: false, changed };
}

/** A slot's or frame's inputs as one comparable string. */
export function signatureOf(inputs: unknown): string {
  return JSON.stringify(inputs, (_key, value) => (value === undefined ? null : value));
}
