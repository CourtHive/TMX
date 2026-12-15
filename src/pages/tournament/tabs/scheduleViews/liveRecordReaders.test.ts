import { getActiveRegistrationNamesByCourtId } from './practiceRegistrationStrip';
import { AvailabilityEngine, mocksEngine, tournamentEngine } from 'competition-factory';
import { isStandaloneLocal } from 'services/authentication/isStandaloneLocal';
import { isRunningDesk } from 'services/authentication/isRunningDesk';
import { afterEach, beforeEach, describe, expect, it, vi } from 'vitest';
import { isWarpRecord } from 'services/timeWarp/warpState';
import { structureSequences } from './catalogOrder';

// signed out: an anonymous local record (the login state module reaches the browser on import)
vi.mock('services/authentication/loginState', () => ({ getLoginState: () => undefined }));

/**
 * The schedule reads the engine's live record, not a copy (`getTournament({ readOnly: true })`): the Now strip's pass
 * read (`passReads`), the catalog's structure order (`drawStructures`). Each reader below is given the record with the
 * factory's `readOnlyGuard` on, which makes it a view that throws on any write, so a reader that writes fails here.
 */

const DATE = '2026-12-15';

describe('the readers of the live tournament record never write into it', () => {
  let record: any;

  beforeEach(() => {
    mocksEngine.generateTournamentRecord({
      drawProfiles: [{ drawSize: 16 }, { drawSize: 8, drawType: 'COMPASS' }],
      venueProfiles: [{ courtsCount: 4 }],
      startDate: DATE,
      setState: true,
    });
    tournamentEngine.devContext({ readOnlyGuard: true });
    record = tournamentEngine.getTournament({ readOnly: true }).tournamentRecord;
  });

  afterEach(() => {
    tournamentEngine.devContext(false);
  });

  it('the guard is on: a write into the record throws', () => {
    expect(() => (record.tournamentName = 'written')).toThrow(/read-only/);
    expect(() => record.venues[0].courts.push({})).toThrow(/read-only/);
  });

  it('the Now strip: day blocks, practice registrations and the running-desk check', () => {
    const engine = new AvailabilityEngine();
    engine.init(record);
    expect(Array.isArray(engine.getDayBlocks(DATE))).toBe(true);
    expect(getActiveRegistrationNamesByCourtId({ tournamentRecord: record, date: DATE, currentHM: '10:00' })).toEqual(
      {},
    );
    expect(isRunningDesk({ loginState: undefined, tournamentRecord: record, demoTournament: true })).toBe(true);
  });

  it('the mutation gate: standalone and time-warp checks', () => {
    expect(isStandaloneLocal([record])).toBe(true);
    expect(isWarpRecord(record)).toBe(false);
  });

  it('the catalog structure order sorts a copy of a draw’s structures', () => {
    const compass = record.events
      .flatMap((event: any) => event.drawDefinitions ?? [])
      .find((draw: any) => draw.structures?.length > 1);
    const sequences = structureSequences(compass.structures);
    expect(sequences.size).toBe(compass.structures.length);
  });
});
