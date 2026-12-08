import { describe, expect, it } from 'vitest';
import {
  clampToTarget,
  feedersOf,
  offeredQualifiers,
  selectTarget,
  targetNotice,
  targetOptionLabel,
  targetsWithCapacity,
} from './qualifyingTargets';

import type { QualifyingTarget } from './qualifyingTargets';

const t = (key: string, values: Record<string, unknown> = {}) =>
  `${key.split('.').pop()}:${Object.entries(values)
    .map(([k, v]) => `${k}=${v}`)
    .join(',')}`;

function target(overrides: Partial<QualifyingTarget>): QualifyingTarget {
  return {
    roundNumber: 1,
    drawPositionsCount: 32,
    unfilledPositionsCount: 32,
    qualifierPositionsCount: 0,
    unplacedDirectEntriesCount: 0,
    feedingStructures: [],
    promisedQualifiers: 0,
    reservedQualifiers: 0,
    structuralCapacity: 32,
    remainingCapacity: 32,
    ...overrides,
  };
}

describe('qualifyingTargets', () => {
  it('keeps only rounds with an open position a new qualifier could take', () => {
    const open = target({ roundNumber: 1, remainingCapacity: 8 });
    const full = target({ roundNumber: 2, remainingCapacity: 0 });
    // CA, 2026-10-09: every position filled, so no room, whatever the structural capacity says
    const filled = target({ roundNumber: 3, structuralCapacity: 24, remainingCapacity: 0 });
    expect(targetsWithCapacity([full, open, filled])).toEqual([open]);
    expect(targetsWithCapacity(undefined)).toEqual([]);
  });

  it('selects the requested round, or the first open one when the request is absent or unknown', () => {
    const r1 = target({ roundNumber: 1 });
    const r3 = target({ roundNumber: 3 });
    expect(selectTarget([r1, r3], '3')).toBe(r3);
    expect(selectTarget([r1, r3], 3)).toBe(r3);
    expect(selectTarget([r1, r3], undefined)).toBe(r1);
    expect(selectTarget([r1, r3], '9')).toBe(r1);
    expect(selectTarget([], 1)).toBeUndefined();
  });

  it('clamps the qualifiers count into [1, remainingCapacity]', () => {
    const r1 = target({ structuralCapacity: 30, remainingCapacity: 24 });
    expect(clampToTarget(40, r1)).toBe(24);
    expect(clampToTarget(0, r1)).toBe(1);
    expect(clampToTarget(Number.NaN, r1)).toBe(1);
    expect(clampToTarget(8, r1)).toBe(8);
    expect(clampToTarget(8, undefined)).toBe(8);
  });

  it('describes a round nobody feeds yet, and one already fed, without counting placeholders as feeders', () => {
    const empty = target({ roundNumber: 1, drawPositionsCount: 64, structuralCapacity: 64, remainingCapacity: 64 });
    expect(targetNotice(empty, t)).toBe('noFeeders:round=1 targetCapacity:open=64,total=64,round=1');

    const fed = target({
      feedingStructures: [
        { structureId: 'q', structureName: 'Qualifying', qualifiersCount: 16, placeholder: false },
        { structureId: 'p', structureName: undefined, qualifiersCount: 4, placeholder: true },
      ],
      drawPositionsCount: 64,
      promisedQualifiers: 16,
      structuralCapacity: 48,
      remainingCapacity: 40,
    });
    expect(feedersOf(fed).map((f) => f.structureId)).toEqual(['q']);
    expect(targetNotice(fed, t)).toBe(
      'alreadyFed:round=1,feederNames=Qualifying (16),count=16 targetCapacity:open=40,total=64,round=1',
    );
    expect(targetOptionLabel(fed, t)).toBe('targetRoundOption:total=64,open=40,round=1');
  });

  it('offers no more than the factory accepts, nor than the room left today', () => {
    // a 32 main fed by a qualifying sending 4, participants placed, 8 direct entrants withdrawn: 4 qualifier positions
    // and 8 vacated ones are open, 4 of them owed. Vacated positions are room: 8 offered, as the attach accepts
    const vacated = target({
      feedingStructures: [{ structureId: 'q', structureName: 'Qualifying', qualifiersCount: 4, placeholder: false }],
      unfilledPositionsCount: 12,
      availableQualifiersCount: 8,
      structuralCapacity: 28,
      promisedQualifiers: 4,
      remainingCapacity: 8,
      owedQualifiers: 4,
    });
    expect(offeredQualifiers(vacated)).toBe(8);
    expect(clampToTarget(40, vacated)).toBe(8);
    expect(targetOptionLabel(vacated, t)).toBe('targetRoundOption:total=32,open=8,round=1');

    // the same round with 3 direct entrants still to place: they keep their positions, so the room left is smaller
    const unplaced = { ...vacated, unplacedDirectEntriesCount: 3, remainingCapacity: 5 };
    expect(offeredQualifiers(unplaced)).toBe(5);
    expect(clampToTarget(8, unplaced)).toBe(5);

    // the round's qualifying structures would fill every open position: closed
    const closed = { ...vacated, unfilledPositionsCount: 4, remainingCapacity: 0, availableQualifiersCount: 0 };
    expect(offeredQualifiers(closed)).toBe(0);

    // whichever is smaller bounds the offer
    const accepts = target({ remainingCapacity: 6, availableQualifiersCount: 2 });
    expect(offeredQualifiers(accepts)).toBe(2);
    expect(clampToTarget(8, accepts)).toBe(2);
    expect(targetNotice(accepts, t)).toBe('noFeeders:round=1 targetCapacity:open=2,total=32,round=1');

    expect(targetsWithCapacity([closed, vacated, unplaced, accepts])).toEqual([vacated, unplaced, accepts]);
    // a target read before the factory reported the count is offered as it was
    expect(offeredQualifiers(target({ remainingCapacity: 8 }))).toBe(8);
  });
});
