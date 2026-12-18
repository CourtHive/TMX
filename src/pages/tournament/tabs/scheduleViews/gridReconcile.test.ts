import { planGridReconcile, signatureOf } from './gridReconcile';
import { describe, expect, it } from 'vitest';

const frame = (key: string, signatures: string[]) => ({ key, signatures });

describe('planGridReconcile', () => {
  it('rebuilds everything on the first render', () => {
    expect(planGridReconcile(undefined, frame('k', ['a']))).toEqual({ rebuild: true });
  });

  it('rebuilds everything when the frame changes, whatever the slots', () => {
    expect(planGridReconcile(frame('k1', ['a', 'b']), frame('k2', ['a', 'b']))).toEqual({ rebuild: true });
  });

  it('rebuilds everything when the slot count differs under the same frame key', () => {
    expect(planGridReconcile(frame('k', ['a', 'b']), frame('k', ['a', 'b', 'c']))).toEqual({ rebuild: true });
  });

  it('names only the slots whose signature changed', () => {
    const previous = frame('k', ['a', 'b', 'c', 'd']);
    expect(planGridReconcile(previous, frame('k', ['a', 'B', 'c', 'D']))).toEqual({ rebuild: false, changed: [1, 3] });
  });

  it('names nothing when nothing changed', () => {
    expect(planGridReconcile(frame('k', ['a', 'b']), frame('k', ['a', 'b']))).toEqual({ rebuild: false, changed: [] });
  });
});

describe('signatureOf', () => {
  it('differs when any nested input differs', () => {
    const base = { mapped: { matchUpId: 'm', score: { scoreStringSide1: '6-4' } }, lock: null };
    const scored = { mapped: { matchUpId: 'm', score: { scoreStringSide1: '6-4 2-1' } }, lock: null };
    expect(signatureOf(base)).not.toBe(signatureOf(scored));
    expect(signatureOf(base)).toBe(signatureOf(structuredClone(base)));
  });

  it('tells an absent input from a present one', () => {
    expect(signatureOf({ timeLate: undefined })).not.toBe(signatureOf({ timeLate: 'late' }));
    expect(signatureOf({ timeLate: undefined })).toBe(signatureOf({ timeLate: null }));
  });
});
