import { describe, expect, it } from 'vitest';

import { ADD_MATCHUP_SCHEDULE_ITEMS } from 'constants/mutationConstants';
import { buildCatalogReorderMethods } from './catalogReorder';

const draws: Record<string, string> = { m1: 'd1', m2: 'd1', m3: 'd2' };
const drawIdOf = (matchUpId: string) => draws[matchUpId];

describe('buildCatalogReorderMethods', () => {
  it('writes only timeOrder, one method per changed matchUp, with its own draw', () => {
    const methods = buildCatalogReorderMethods(
      {
        scheduledTime: '10:00',
        order: ['m3', 'm1', 'm2'],
        timeOrders: [
          { matchUpId: 'm3', timeOrder: 0 },
          { matchUpId: 'm1', timeOrder: 1 },
        ],
      },
      drawIdOf,
    );

    expect(methods).toEqual([
      { method: ADD_MATCHUP_SCHEDULE_ITEMS, params: { matchUpId: 'm3', drawId: 'd2', schedule: { timeOrder: 0 } } },
      { method: ADD_MATCHUP_SCHEDULE_ITEMS, params: { matchUpId: 'm1', drawId: 'd1', schedule: { timeOrder: 1 } } },
    ]);
  });

  it('writes nothing when no timeOrder changes', () => {
    expect(
      buildCatalogReorderMethods({ scheduledTime: '10:00', order: ['m1', 'm2'], timeOrders: [] }, drawIdOf),
    ).toEqual([]);
  });

  it('writes nothing at all when any matchUp has lost its draw', () => {
    const methods = buildCatalogReorderMethods(
      {
        scheduledTime: '10:00',
        order: ['m1', 'gone'],
        timeOrders: [
          { matchUpId: 'm1', timeOrder: 0 },
          { matchUpId: 'gone', timeOrder: 1 },
        ],
      },
      drawIdOf,
    );

    expect(methods).toEqual([]);
  });
});
