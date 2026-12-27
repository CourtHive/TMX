/**
 * The Schedule Desk's day stats (the right panel), read off the board the Desk already built, so the figures always
 * agree with the columns beside them.
 *
 * What needs the finish projection (the projected end of play, each court's end against its next block) joins when
 * the projection does; until then the panel shows only what the day's records answer.
 */
import type { DeskBoard, DeskCard } from 'courthive-components';

export interface DeskStats {
  completed: number;
  /** Waiting and on court. */
  remaining: number;
  onCourt: number;
  live: number;
  /** Live matches showing a live score. */
  liveCovered: number;
  /** Mean minutes from start to end over completed matches that recorded both; undefined when none did. */
  averageMinutes?: number;
  /** Completed matches by competitive band, in the board's order of first appearance. */
  bands: [string, number][];
}

const cardsOf = (board: DeskBoard, index: 0 | 1 | 2): DeskCard[] =>
  board.columns[index].groups.flatMap((group) => group.cards);

function minutesPlayed(card: DeskCard): number | undefined {
  if (!card.startTime || !card.endTime) return undefined;
  const minutes = (Date.parse(card.endTime) - Date.parse(card.startTime)) / 60_000;
  return Number.isFinite(minutes) && minutes > 0 ? minutes : undefined;
}

export function deskStats(board: DeskBoard): DeskStats {
  const [queue, onCourt, completed] = board.columns;
  const live = cardsOf(board, 1).filter((card) => card.state === 'live');
  const done = cardsOf(board, 2);
  const lengths = done.map(minutesPlayed).filter((minutes): minutes is number => minutes !== undefined);
  const bands = new Map<string, number>();
  for (const card of done) {
    const band = card.competitiveness?.band;
    if (band) bands.set(band, (bands.get(band) ?? 0) + 1);
  }
  return {
    completed: completed.count,
    remaining: queue.count + onCourt.count,
    onCourt: onCourt.count,
    live: live.length,
    liveCovered: live.filter((card) => card.liveScore).length,
    averageMinutes: lengths.length ? Math.round(lengths.reduce((sum, m) => sum + m, 0) / lengths.length) : undefined,
    bands: [...bands],
  };
}
