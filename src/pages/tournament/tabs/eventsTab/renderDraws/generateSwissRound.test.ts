import { beforeEach, describe, expect, it, vi } from 'vitest';
import { generateSwissRound } from './generateSwissRound';

const engine = vi.hoisted(() => ({
  getEvent: vi.fn(),
  generateSwissRound: vi.fn(() => ({ success: true, matchUps: [{ matchUpId: 'match-1' }] })),
}));
vi.mock('services/factory/engine', () => ({ tournamentEngine: engine }));
vi.mock('services/mutation/mutationRequest', () => ({ mutationRequest: vi.fn() }));

describe('generateSwissRound scale selection', () => {
  beforeEach(() => vi.clearAllMocks());

  it.each([
    {
      label: 'a nonempty string',
      extensions: [{ name: 'swissScaleName', value: 'WTN' }],
      expected: { scaleName: 'WTN' },
    },
    { label: 'a missing extension', extensions: undefined, expected: {} },
    { label: 'an empty string', extensions: [{ name: 'swissScaleName', value: '' }], expected: {} },
    { label: 'a non-string value', extensions: [{ name: 'swissScaleName', value: 12 }], expected: {} },
  ])('uses the expected engine parameters for $label', ({ extensions, expected }) => {
    engine.getEvent.mockReturnValue({ drawDefinition: { extensions } });
    generateSwissRound({ drawId: 'draw-1', structure: { structureId: 'structure-1' } });
    expect(engine.generateSwissRound.mock.calls).toStrictEqual([[{ drawId: 'draw-1', ...expected }]]);
  });
});
