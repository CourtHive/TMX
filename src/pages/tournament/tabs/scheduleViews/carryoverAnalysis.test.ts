import { mocksEngine, tournamentEngine } from 'competition-factory';
import { analyzeCarryover, isConcluded, moveToTodaySchedule, partitionMoveToToday } from './carryoverAnalysis';
import { describe, expect, it } from 'vitest';

const START = '2026-11-20';
const YESTERDAY = '2026-11-21';
const TODAY = '2026-11-22';
const END = '2026-11-24';

/** an 8-draw; `outcomes` resolve first-round matchUps by round position */
function setup(outcomes: any[] = []) {
  const {
    drawIds: [drawId],
  } = mocksEngine.generateTournamentRecord({
    drawProfiles: [{ drawSize: 8, outcomes }],
    startDate: START,
    endDate: END,
    setState: true,
  });
  const matchUp = (roundNumber: number, roundPosition: number): any =>
    tournamentEngine
      .allTournamentMatchUps({ inContext: true })
      .matchUps?.find((m: any) => m.roundNumber === roundNumber && m.roundPosition === roundPosition);
  const schedule = (target: any, scheduledDate: string, scheduledTime?: string): any =>
    tournamentEngine.addMatchUpScheduleItems({
      schedule: { scheduledDate, ...(scheduledTime ? { scheduledTime } : {}) },
      matchUpId: target.matchUpId,
      drawId,
    });
  const analyze = () => {
    const { matchUps } = tournamentEngine.allTournamentMatchUps({ inContext: true });
    const { matchUpDependencies } = tournamentEngine.getMatchUpDependencies({ matchUps });
    return analyzeCarryover({ matchUps, matchUpDependencies, today: TODAY });
  };
  const bounds = (target: any): any =>
    tournamentEngine.getMatchUpScheduleBounds({ drawId, matchUpId: target.matchUpId }).bounds;
  return { drawId, matchUp, schedule, analyze, bounds };
}

describe('analyzeCarryover', () => {
  it('flags a past-dated unresulted matchUp as blocking while a matchUp feeding it has no result', () => {
    const { matchUp, schedule, analyze, bounds } = setup();
    const semi = matchUp(2, 1);
    expect(schedule(semi, YESTERDAY, '14:30').success).toEqual(true);

    const { carryover, blocking, heldBackMatchUpIds } = analyze();
    expect(carryover.map((item) => item.matchUpId)).toEqual([semi.matchUpId]);
    expect(blocking.map((item) => item.matchUpId)).toEqual([semi.matchUpId]);
    expect(heldBackMatchUpIds.sort()).toEqual([matchUp(1, 1).matchUpId, matchUp(1, 2).matchUpId].sort());

    // the premise the warning rests on: the factory gives the feeder no day after the carryover's
    expect(bounds(matchUp(1, 1)).latestDate).toEqual(YESTERDAY);
  });

  it('frees the feeders once the carryover loses its date', () => {
    const { matchUp, schedule, analyze, bounds } = setup();
    const semi = matchUp(2, 1);
    schedule(semi, YESTERDAY, '14:30');
    const feeder = matchUp(1, 1);
    expect(schedule(feeder, TODAY, '09:00').error).toBeDefined();

    const result: any = tournamentEngine.bulkScheduleMatchUps({
      schedule: { courtId: '', venueId: '', courtOrder: '', scheduledDate: '', scheduledTime: '' },
      matchUpIds: [semi.matchUpId],
      removePriorValues: true,
    });
    expect(result.success).toEqual(true);

    expect(analyze().blocking).toEqual([]);
    expect(bounds(feeder).latestDate).toEqual(END);
    expect(schedule(feeder, TODAY, '09:00').success).toEqual(true);
  });

  it('lists a carryover whose feeders are all decided without calling it blocking', () => {
    const { matchUp, schedule, analyze } = setup([
      { roundNumber: 1, roundPosition: 1, scoreString: '6-1 6-1', winningSide: 1 },
      { roundNumber: 1, roundPosition: 2, scoreString: '6-2 6-2', winningSide: 2 },
    ]);
    const semi = matchUp(2, 1);
    schedule(semi, YESTERDAY, '14:30');

    const { carryover, blocking } = analyze();
    expect(carryover.map((item) => item.matchUpId)).toEqual([semi.matchUpId]);
    expect(carryover[0].heldBackMatchUpIds).toEqual([]);
    expect(blocking).toEqual([]);
  });

  it('ignores a resulted matchUp from an earlier day and anything dated today', () => {
    const { matchUp, schedule, analyze } = setup([
      { roundNumber: 1, roundPosition: 1, scoreString: '6-1 6-1', winningSide: 1 },
    ]);
    schedule(matchUp(1, 1), YESTERDAY, '09:00');
    schedule(matchUp(1, 2), TODAY, '09:00');
    schedule(matchUp(2, 1), TODAY, '14:00');

    expect(analyze().carryover).toEqual([]);
  });

  it('marks a carryover already under way, so the modal does not select it for clearing', () => {
    const { drawId, matchUp, schedule, analyze } = setup();
    const first = matchUp(1, 3);
    schedule(first, YESTERDAY, '09:00');
    const started: any = tournamentEngine.setMatchUpStatus({
      outcome: { matchUpStatus: 'IN_PROGRESS' },
      matchUpId: first.matchUpId,
      drawId,
    });
    expect(started.success).toEqual(true);

    const [item] = analyze().carryover;
    expect(item.matchUpId).toEqual(first.matchUpId);
    expect(item.underWay).toEqual(true);
  });

  // CA 2026-12-14 (Battle of Boca): stopped on Sunday evening, feeders all decided — holds nothing back, but is still
  // dated Sunday, so Monday's sidebar never lists it. The warning now opens on it; moving it keeps the score.
  it('lists an INCOMPLETE carryover as under way and not blocking; moving it to today keeps its score', () => {
    const { drawId, matchUp, schedule, analyze } = setup();
    const first = matchUp(1, 3);
    schedule(first, YESTERDAY, '18:00');
    const stopped: any = tournamentEngine.setMatchUpStatus({
      outcome: {
        matchUpStatus: 'INCOMPLETE',
        score: { sets: [{ setNumber: 1, side1Score: 2, side2Score: 1 }] },
      },
      matchUpId: first.matchUpId,
      drawId,
    });
    expect(stopped.success).toEqual(true);

    const { carryover, blocking } = analyze();
    expect(carryover.map((item) => item.matchUpId)).toEqual([first.matchUpId]);
    expect(blocking).toEqual([]);
    expect(carryover[0].underWay).toEqual(true);

    const moved: any = tournamentEngine.bulkScheduleMatchUps({
      matchUpIds: [first.matchUpId],
      schedule: moveToTodaySchedule(TODAY),
      removePriorValues: true,
    });
    expect(moved.success).toEqual(true);
    expect(analyze().carryover).toEqual([]);

    const after = matchUp(1, 3);
    expect(after.schedule.scheduledDate).toEqual(TODAY);
    expect(after.schedule.scheduledTime).toBeFalsy();
    expect(after.matchUpStatus).toEqual('INCOMPLETE');
    expect(after.score.sets[0]).toMatchObject({ side1Score: 2, side2Score: 1 });
  });

  it('orders the carryover by day, then time', () => {
    const { matchUp, schedule, analyze } = setup();
    schedule(matchUp(1, 2), YESTERDAY, '11:00');
    schedule(matchUp(1, 1), YESTERDAY, '09:00');
    schedule(matchUp(1, 3), START);

    expect(analyze().carryover.map((item) => item.scheduledDate + (item.scheduledTime ?? ''))).toEqual([
      START,
      `${YESTERDAY}09:00`,
      `${YESTERDAY}11:00`,
    ]);
  });
});

describe('isConcluded', () => {
  it('treats a winner, a completed status and a BYE as decided', () => {
    expect(isConcluded({ winningSide: 1 })).toEqual(true);
    expect(isConcluded({ matchUpStatus: 'WALKOVER' })).toEqual(true);
    expect(isConcluded({ matchUpStatus: 'BYE' })).toEqual(true);
    expect(isConcluded({ matchUpStatus: 'TO_BE_PLAYED' })).toEqual(false);
    expect(isConcluded({ matchUpStatus: 'IN_PROGRESS' })).toEqual(false);
  });
});

describe('partitionMoveToToday', () => {
  const row = (over: any = {}) => ({ matchUpStatus: 'INCOMPLETE', scheduledDate: YESTERDAY, ...over });

  it('moves unresulted rows dated before today and names the rest', () => {
    const rows = [
      row({ matchUpId: 'incomplete' }),
      row({ matchUpId: 'suspended', matchUpStatus: 'SUSPENDED' }),
      row({ matchUpId: 'unplayed', matchUpStatus: 'TO_BE_PLAYED', scheduledDate: START }),
      row({ matchUpId: 'done', matchUpStatus: 'COMPLETED', winningSide: 'side1' }),
      row({ matchUpId: 'retired', matchUpStatus: 'RETIRED' }),
      row({ matchUpId: 'today', scheduledDate: TODAY }),
      row({ matchUpId: 'undated', scheduledDate: undefined }),
      row({ matchUpId: 'locked', scheduleLocked: true }),
    ];
    const { movable, skipped } = partitionMoveToToday(rows, TODAY);
    expect(movable.map((r) => r.matchUpId)).toEqual(['incomplete', 'suspended', 'unplayed']);
    expect(skipped.map(({ row, reason }) => [row.matchUpId, reason])).toEqual([
      ['done', 'concluded'],
      ['retired', 'concluded'],
      ['today', 'notPastDated'],
      ['undated', 'notPastDated'],
      ['locked', 'locked'],
    ]);
  });

  it('writes today and clears the earlier court, order and time', () => {
    expect(moveToTodaySchedule(TODAY)).toEqual({
      scheduledDate: TODAY,
      courtId: '',
      venueId: '',
      courtOrder: '',
      scheduledTime: '',
    });
  });
});
