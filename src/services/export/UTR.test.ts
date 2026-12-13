import { mocksEngine, tournamentEngine } from 'competition-factory';
import { parseDelimited } from 'services/import/parseDelimited';
import { afterEach, expect, it, vi } from 'vitest';
import { downloadUTRmatches } from './UTR';
import { downloadText } from './download';

vi.mock('./download', () => ({ downloadText: vi.fn() }));
afterEach(() => {
  tournamentEngine.reset();
  vi.clearAllMocks();
});

function exportMatch(eventType: 'SINGLES' | 'DOUBLES') {
  const { tournamentRecord } = mocksEngine.generateTournamentRecord({
    drawProfiles: [{ drawSize: 2, eventType }],
    completeAllMatchUps: true,
    nonRandom: 1,
    startDate: '2026-06-15',
    endDate: '2026-06-16',
  });
  const countries = ['USA', 'CAN', 'GBR', 'AUS'];
  const expected = new Map<string, Record<string, string>>();
  tournamentRecord
    .participants!.filter((p) => p.participantType === 'INDIVIDUAL')
    .forEach((p, i) => {
      const utr = String(1001 + i);
      const sex = i % 2 ? 'FEMALE' : 'MALE';
      const country = countries[i];
      const otherId = { organisationId: 'other', personId: 'wrong-' + i };
      const utrId = { organisationId: 'c77b47e2-f084-474f-a10d-1c7d5a6d029f', personId: utr };
      Object.assign(p.person!, {
        sex,
        addresses: i % 2 ? [] : [{ countryCode: country }],
        personOtherIds: i % 2 ? [utrId, otherId] : [otherId, utrId],
      });
      if (i % 2) Object.assign(p, { addresses: [{ nationalityCode: country }] });
      expected.set(p.participantId, {
        Name: p.participantName!,
        'Third Party ID': p.participantId,
        'UTR ID': utr,
        Gender: sex[0],
        Country: country,
      });
    });
  tournamentEngine.setState(tournamentRecord);
  const match = tournamentEngine.tournamentMatchUps().completedMatchUps![0];
  const cells: Record<string, string> = {};
  for (const side of match.sides!) {
    const label = side.sideNumber === match.winningSide ? 'Winner' : 'Loser';
    const people = eventType === 'SINGLES' ? [side.participant!] : side.participant!.individualParticipants!;
    people.forEach((p, i) => {
      for (const [column, value] of Object.entries(expected.get(p.participantId)!))
        cells[`${label} ${i + 1} ${column}`] = value;
    });
  }
  downloadUTRmatches();
  const { headers, rows } = parseDelimited(vi.mocked(downloadText).mock.lastCall![1]);
  expect(rows).toHaveLength(1);
  return { csv: Object.fromEntries(headers.map((h, i) => [h, rows[0][i]])), cells };
}

it('exports both doubles winners and losers in their own positions', () => {
  const { csv, cells } = exportMatch('DOUBLES');
  expect(cells['Winner 2 Name']).toBeTruthy();
  expect(csv).toMatchObject(cells);
});

it('resolves all four doubles UTR IDs by issuer independently of ID array order', () => {
  const { csv, cells } = exportMatch('DOUBLES');
  for (const label of ['Winner 1', 'Winner 2', 'Loser 1', 'Loser 2']) {
    expect(csv[label + ' UTR ID']).toBe(cells[label + ' UTR ID']);
  }
});

it('exports singles IDs, gender and country from the correct player', () => {
  const { csv, cells } = exportMatch('SINGLES');
  expect(csv).toMatchObject(cells);
  expect(csv['Winner 2 Name']).toBe('');
  expect(csv['Loser 2 UTR ID']).toBe('');
});

it('preserves tournament calendar dates in the exported CSV', () => {
  const { csv } = exportMatch('SINGLES');
  expect(csv).toMatchObject({
    'Tournament Start Date': '06/15/2026',
    'Tournament End Date': '06/16/2026',
    Date: '06/16/2026',
  });
});

it('exports the lines of a team dual but not the dual itself', () => {
  const { tournamentRecord } = mocksEngine.generateTournamentRecord({
    drawProfiles: [{ drawSize: 2, eventType: 'TEAM' }],
    completeAllMatchUps: true,
  });
  tournamentEngine.setState(tournamentRecord);
  const { completedMatchUps = [] } = tournamentEngine.tournamentMatchUps();
  const lineIds = completedMatchUps
    .filter(({ matchUpType }) => matchUpType !== 'TEAM')
    .map(({ matchUpId }) => matchUpId);
  expect(lineIds.length).toBeGreaterThan(0);
  expect(lineIds.length).toBeLessThan(completedMatchUps.length);
  downloadUTRmatches();
  const { headers, rows } = parseDelimited(vi.mocked(downloadText).mock.lastCall![1]);
  const exportedIds = rows.map((row) => row[headers.indexOf('Match ID')]);
  expect(exportedIds.sort()).toEqual(lineIds.sort());
});
