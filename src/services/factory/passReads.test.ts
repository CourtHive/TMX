import { notifyMutationApplied } from 'services/mutation/mutationObservers';
import { describe, expect, it, vi } from 'vitest';

const engine = vi.hoisted(() => ({ getTournament: vi.fn(), version: 1 }));

vi.mock('services/factory/engine', () => ({
  tournamentEngine: {
    // as the factory: a fresh deep copy on every call
    getTournament: () => {
      engine.getTournament();
      return { tournamentRecord: { tournamentId: 't1', version: engine.version } };
    },
  },
  competitionEngine: {},
}));

import { readTournamentRecord } from './passReads';

const nextMicrotask = () => Promise.resolve();

describe('readTournamentRecord', () => {
  it('copies the record once for a pass, however many readers ask', async () => {
    engine.getTournament.mockClear();
    const dayBlocks = readTournamentRecord();
    const courtBlocks = readTournamentRecord();
    const deskCheck = readTournamentRecord();
    expect(engine.getTournament).toHaveBeenCalledTimes(1);
    expect(courtBlocks).toBe(dayBlocks);
    expect(deskCheck).toBe(dayBlocks);
    await nextMicrotask();
  });

  it('reads the record again after a mutation, so a refresh never sees the pre-mutation copy', async () => {
    engine.getTournament.mockClear();
    engine.version = 1;
    expect(readTournamentRecord().version).toBe(1);
    engine.version = 2;
    notifyMutationApplied({ methods: [{ method: 'setMatchUpCalledAt' }] });
    expect(readTournamentRecord().version).toBe(2);
    expect(engine.getTournament).toHaveBeenCalledTimes(2);
    await nextMicrotask();
  });
});
