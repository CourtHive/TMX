import { describe, expect, it } from 'vitest';
import { queueStats } from './queueStats';

// constants and types
import type { QueueBoard, QueueCard } from 'courthive-components';

const card = (matchUpId: string, extra: Partial<QueueCard> = {}): QueueCard =>
  ({ matchUpId, drawId: 'd', state: 'complete', sides: [], actions: [], ...extra }) as QueueCard;

function board(waiting: QueueCard[], onCourt: QueueCard[], completed: QueueCard[]): QueueBoard {
  const column = (key: any, cards: QueueCard[]) => ({
    key,
    count: cards.length,
    sort: 'time',
    sorts: [],
    groups: [{ key: 'all', label: '', cards }],
  });
  return {
    date: '2026-12-26',
    columns: [column('waiting', waiting), column('onCourt', onCourt), column('completed', completed)],
  } as QueueBoard;
}

describe('queueStats', () => {
  it('counts the columns, live coverage and bands', () => {
    const stats = queueStats(
      board(
        [card('q1', { state: 'readyToScore' }), card('q2', { state: 'notReady' })],
        [
          card('l1', { state: 'live', liveScore: true }),
          card('l2', { state: 'live' }),
          card('c1', { state: 'called' }),
        ],
        [
          card('d1', { competitiveness: { band: 'COMPETITIVE' } }),
          card('d2', { competitiveness: { band: 'DECISIVE' } }),
          card('d3', { competitiveness: { band: 'COMPETITIVE' } }),
          card('d4'),
        ],
      ),
    );
    expect(stats).toMatchObject({ completed: 4, remaining: 5, onCourt: 3, live: 2, liveCovered: 1 });
    expect(stats.bands).toEqual([
      ['COMPETITIVE', 2],
      ['DECISIVE', 1],
    ]);
  });

  it('averages match length over completed matches that recorded a start and an end', () => {
    const played = (id: string, start: string, end: string) =>
      card(id, { startTime: `2026-12-26T${start}:00Z`, endTime: `2026-12-26T${end}:00Z` });
    const stats = queueStats(
      board([], [], [played('a', '10:00', '11:30'), played('b', '10:00', '11:00'), card('c', { endTime: 'x' })]),
    );
    expect(stats.averageMinutes).toBe(75);
    expect(queueStats(board([], [], [card('d')])).averageMinutes).toBeUndefined();
  });
});
