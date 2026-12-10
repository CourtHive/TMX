import { roundDependencyKey } from './roundDependencyKey';
import { describe, expect, it } from 'vitest';

/**
 * A round robin round is one catalog round, named by its container structure; every matchUp played in it must file
 * its dependencies under that round's key, whichever group structure it was hydrated with.
 */
const base = { tournamentId: 't1', eventId: 'e1', drawId: 'd1', roundNumber: 2 };
const FALLBACK = 'fallback';
const ROUND_ROBIN_KEY = 't1|e1|d1|rr|2';

describe('roundDependencyKey', () => {
  it('keys a round robin tie line by its round robin container, not its group', () => {
    const line = { ...base, structureId: 'group-1', containerStructureId: 'rr' };
    expect(roundDependencyKey(line, FALLBACK)).toEqual(ROUND_ROBIN_KEY);
  });

  it('keys a round robin dual by its round robin container, not its group', () => {
    const dual = { ...base, structureId: 'group-2', containerStructureId: 'rr' };
    expect(roundDependencyKey(dual, FALLBACK)).toEqual(ROUND_ROBIN_KEY);
  });

  it('keys a line and its dual in the same round together', () => {
    const line = { ...base, structureId: 'group-1', containerStructureId: 'rr' };
    const dual = { ...base, structureId: 'group-1', containerStructureId: 'rr' };
    expect(roundDependencyKey(line, 'x')).toEqual(roundDependencyKey(dual, 'x'));
  });

  it('keys a line already named by its container (no group) by that container', () => {
    const line = { ...base, structureId: 'rr' };
    expect(roundDependencyKey(line, FALLBACK)).toEqual(ROUND_ROBIN_KEY);
  });

  it('keys an elimination matchUp by its own structure', () => {
    const elimination = { ...base, structureId: 'main' };
    expect(roundDependencyKey(elimination, FALLBACK)).toEqual('t1|e1|d1|main|2');
  });

  it('falls back to the given tournamentId when the matchUp carries none', () => {
    const { tournamentId: _omit, ...rest } = base;
    expect(roundDependencyKey({ ...rest, structureId: 'main' }, FALLBACK)).toEqual('fallback|e1|d1|main|2');
  });
});
