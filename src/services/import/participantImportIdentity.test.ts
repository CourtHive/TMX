import { commitParticipantImport, type CommitImportResult } from './commitParticipantImport';
import { mocksEngine, tournamentEngine } from 'competition-factory';
import { tmxToast } from 'services/notifications/tmxToast';
import type { TargetField } from './participantFieldModel';
import { afterEach, expect, it, vi } from 'vitest';
import { hashCode } from 'functions/hashCode';

const transport = vi.hoisted(() => ({ refuseTeam: false, teamWrites: 0, requests: 0 }));

vi.mock('services/mutation/mutationRequest', () => ({
  mutationRequest: ({ methods, callback }: any) => {
    transport.requests++;
    const teamWrite = methods.some((m: any) => m.params?.participants?.some((p: any) => p.participantType === 'TEAM'));
    if (teamWrite) transport.teamWrites++;
    if (teamWrite && transport.refuseTeam) return callback({ error: 'Team save refused' });
    callback(tournamentEngine.executionQueue(methods));
  },
}));
vi.mock('services/notifications/tmxToast', () => ({ tmxToast: vi.fn() }));
vi.mock('i18n', () => ({ t: (key: string) => key }));

afterEach(() => {
  tournamentEngine.reset();
  vi.clearAllMocks();
  transport.refuseTeam = false;
  transport.teamWrites = 0;
  transport.requests = 0;
});

const mapping: Record<number, TargetField> = {
  0: { kind: 'participantId' },
  1: { kind: 'firstName' },
  2: { kind: 'lastName' },
  3: { kind: 'email' },
};
const firstRow = ['row-37', 'Ana', 'Rivas', 'ana@example.test'];

function submit(rows: string[][], fields = mapping, dedupeKey: 'email' | 'participantId' = 'participantId') {
  return new Promise<CommitImportResult>((callback) =>
    commitParticipantImport({ headers: [], rows, mapping: fields, dedupeKey, callback }),
  );
}

it('preserves the mapped identity across single and repeated rows', async () => {
  mocksEngine.generateTournamentRecord({ setState: true });
  expect(await submit([firstRow])).toMatchObject({ success: true, addedCount: 1 });
  expect(await submit([firstRow, firstRow])).toMatchObject({ addedCount: 0, mergeCount: 1 });
  const players = tournamentEngine
    .getParticipants()
    .participants!.filter((p) => p.person?.standardFamilyName === 'Rivas');
  expect(players.map((p) => p.participantId)).toEqual([`XXX-${hashCode('row-37')}`]);
});

it('refuses distinct email identities with a colliding ID before sending any mutation', async () => {
  mocksEngine.generateTournamentRecord({ setState: true });
  const fields: Record<number, TargetField> = {
    0: { kind: 'firstName' },
    1: { kind: 'lastName' },
    2: { kind: 'email' },
  };
  const result = await submit(
    [
      ['Ana', 'Rivas', 'first@example.test'],
      ['Ana', 'Rivas', 'second@example.test'],
    ],
    fields,
    'email',
  );
  expect(result).toMatchObject({ success: false, addedCount: 0 });
  expect(result.warnings).toContainEqual(expect.objectContaining({ field: 'participantId', rowIndex: 1 }));
  expect(transport.requests).toBe(0);
});

it('reports partial completion and retries only the team write', async () => {
  mocksEngine.generateTournamentRecord({ setState: true });
  const fields: Record<number, TargetField> = { ...mapping, 4: { kind: 'teamKey' } };
  const rows = [
    [...firstRow, 'North'],
    ['row-38', 'Ben', 'Rivas', 'ben@example.test', 'North'],
  ];
  transport.refuseTeam = true;
  const first = await submit(rows, fields);
  expect(first).toMatchObject({ success: false, partial: true, addedCount: 2, teamsAdded: 0 });
  expect(tmxToast).toHaveBeenCalledWith(
    expect.objectContaining({ message: 'toasts.importTeamSaveFailed', intent: 'is-danger' }),
  );
  expect(transport.requests).toBe(2);
  transport.refuseTeam = false;
  expect(await submit(rows, fields)).toMatchObject({ success: true, addedCount: 0, teamsAdded: 1 });
  expect(transport.requests).toBe(3);
  expect(transport.teamWrites).toBe(2);
  expect(tournamentEngine.getParticipants().participants!.filter((p) => p.participantType === 'TEAM')).toHaveLength(1);
});

it('recognizes a legacy name-keyed record when a mapped ID is supplied on re-import', async () => {
  const { tournamentRecord } = mocksEngine.generateTournamentRecord();
  const participantId = `XXX-${hashCode('Ana Rivas')}`;
  tournamentRecord.participants = [
    {
      participantId,
      participantName: 'Ana Rivas',
      participantType: 'INDIVIDUAL',
      participantRole: 'COMPETITOR',
      person: { personId: 'original-person', standardGivenName: 'Ana', standardFamilyName: 'Rivas' },
    },
  ];
  tournamentEngine.setState(tournamentRecord);
  expect(await submit([firstRow])).toMatchObject({ addedCount: 0 });
  expect(tournamentEngine.getParticipants().participants!.map((p) => p.participantId)).toEqual([participantId]);
});

it('refuses different mapped IDs sharing a hash instead of merging their rows', async () => {
  mocksEngine.generateTournamentRecord({ setState: true });
  expect(hashCode('Aa')).toBe(hashCode('BB'));
  const result = await submit([
    ['Aa', 'One', 'Player', 'one@example.test'],
    ['BB', 'Two', 'Players', 'two@example.test'],
  ]);
  expect(result).toMatchObject({ success: false, addedCount: 0, mergeCount: 0 });
  expect(transport.requests).toBe(0);
});

it('refuses a new email identity that collides with a previously saved namesake', async () => {
  mocksEngine.generateTournamentRecord({ setState: true });
  const fields: Record<number, TargetField> = { 0: { kind: 'fullName' }, 1: { kind: 'email' } };
  expect(await submit([['Ana Rivas', 'original@example.test']], fields, 'email')).toMatchObject({
    success: true,
    addedCount: 1,
  });
  expect(await submit([['Ana Rivas', 'other@example.test']], fields, 'email')).toMatchObject({
    success: false,
    addedCount: 0,
    warnings: [expect.objectContaining({ field: 'participantId' })],
  });
  expect(transport.requests).toBe(1);
});

it('refuses a mapped hash collision with an existing player whose name and email both differ', async () => {
  mocksEngine.generateTournamentRecord({ setState: true });
  expect(await submit([['Aa', 'One', 'Player', 'one@example.test']])).toMatchObject({ success: true });
  const second = await submit([['BB', 'Two', 'Players', 'two@example.test']]);
  expect(second).toMatchObject({
    success: false,
    addedCount: 0,
    warnings: [expect.objectContaining({ field: 'participantId' })],
  });
  expect(transport.requests).toBe(1);
});
