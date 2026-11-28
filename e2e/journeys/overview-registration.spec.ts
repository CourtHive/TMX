import { PROFILE_DRAW_GENERATED, PROFILE_R1_COMPLETE, seedTournament } from '../helpers/seed';
import { initDevBridge, resetState, waitForAppReady } from '../helpers/dev-bridge';
import { TournamentPage } from '../pages/TournamentPage';
import { expect, test } from '@playwright/test';

test.beforeEach(async ({ page }) => {
  await page.goto('/');
  await waitForAppReady(page);
  await initDevBridge(page);
  await resetState(page);
});

test('registration shows the player roster before draws and before the first result', async ({ page }) => {
  const tournament = new TournamentPage(page);
  const id = await seedTournament(page, PROFILE_DRAW_GENERATED);
  await tournament.goto(id);
  await tournament.navigateToOverview();
  const panel = page.locator('.dash-burst');
  await expect(panel.getByRole('heading', { name: 'Registration' })).toBeVisible();
  await expect(panel.getByRole('combobox')).toHaveValue('all');
  await expect(panel.getByText('Event entries by category')).toBeVisible();
  await panel.screenshot({ path: test.info().outputPath('registration-before-play.png') });

  await page.evaluate(async () => {
    const record = dev.factory.tournamentEngine.getTournament().tournamentRecord;
    const template = record.participants[0];
    record.participants = ['FEMALE', 'MALE', undefined, 'MALE'].map((sex, i) => ({
      ...template,
      participantId: `overview-person-${i}`,
      participantType: 'INDIVIDUAL',
      participantRole: i === 3 ? 'OFFICIAL' : 'COMPETITOR',
      person: {
        ...template.person,
        personId: `overview-person-${i}`,
        sex,
        birthDate: undefined,
        birthYear: i === 1 ? 2010 : undefined,
      },
      timeItems: i === 0 ? [{ itemType: 'SIGN_IN_STATUS', itemValue: 'SIGNED_IN', itemDate: record.startDate }] : [],
    }));
    record.events = [
      { eventName: 'Junior singles', category: { ageCategoryCode: 'U18' }, entrants: [0, 1] },
      { eventName: 'Junior consolation', category: { ageCategoryCode: 'U18' }, entrants: [1] },
      { eventName: 'Open singles', category: { categoryName: 'Open' }, entrants: [0, 2] },
    ].map(({ eventName, category, entrants }, index) => ({
      eventId: `overview-event-${index}`,
      eventType: 'SINGLES',
      eventName,
      category,
      entries: entrants.map((i) => ({
        participantId: record.participants[i].participantId,
        entryStatus: i === 2 ? 'WITHDRAWN' : 'DIRECT_ACCEPTANCE',
      })),
    }));
    await dev.load(record);
  });
  await expect(panel.getByText('1 of 3 players')).toBeVisible();
  await expect(panel.getByText('33%')).toBeVisible();
  await expect(panel.getByText('Unspecified')).toBeVisible();
  await expect(panel.locator('.dash-age-band')).toHaveCount(1);
  const entries = panel.getByRole('figure', { name: 'Event entries by category' });
  await expect(entries.getByRole('listitem').filter({ hasText: 'U18' }).locator('strong')).toHaveText('3');
  await expect(entries.getByRole('listitem').filter({ hasText: 'Open' }).locator('strong')).toHaveText('1');
  await expect(panel.getByRole('combobox')).toHaveCount(0);

  await page.setViewportSize({ width: 390, height: 844 });
  const charts = panel.locator('.dash-registration');
  expect(await charts.evaluate((el) => el.scrollWidth <= el.clientWidth)).toBe(true);
  await page.evaluate(async () => {
    const record = dev.factory.tournamentEngine.getTournament().tournamentRecord;
    record.events = [];
    record.participants = [];
    await dev.load(record);
  });
  await expect(panel.getByText('No players registered yet.')).toBeVisible();
});

test('scored tournaments open on competitiveness and keep registration available', async ({ page }) => {
  const tournament = new TournamentPage(page);
  const id = await seedTournament(page, PROFILE_R1_COMPLETE);
  await tournament.goto(id);
  await tournament.navigateToOverview();
  const panel = page.locator('.dash-burst');
  await expect(panel.locator('.donut-center')).toBeVisible();
  const views = panel.getByRole('combobox');
  await views.selectOption({ label: 'Registration' });
  await expect(panel.getByText('Players signed in')).toBeVisible();
  await views.selectOption({ label: 'All structures' });
  await expect(panel.locator('.donut-center')).toBeVisible();
});
