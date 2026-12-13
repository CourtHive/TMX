import { test, expect, type Page, type Route } from '@playwright/test';
import { initDevBridge, loginAsProviderMember, resetState, waitForAppReady } from '../helpers/dev-bridge';

/**
 * Journey 233 — tournament chat shows who has read a message, and a message can be deleted.
 *
 * Decided by CA 2026-12-13 (Mentat/planning/CHAT_READ_RECEIPTS_AND_DELETION.md): under an own message, ✓ Sent and then
 * "Read by N" with the readers' names on hover; this tab reports its own position while the panel is open; a user can
 * stop sending receipts; a sender deletes their message, which then reads "Message deleted" for everyone.
 *
 * AMS is answered here (its chat endpoints, at the dev origin the app derives); the relay is absent, so this is the
 * history path, which is also how a tab catches up on everything the relay sent while it was away. The live path
 * (chatRead / chatDeleted) is pinned by amsChatTransport.test.ts and the relay's own namespace tests.
 */

const PROVIDER_ID = 'e2e-provider-1';
const ME = 'jason@e2e.test';
const TOURNAMENT_ID = 'e2e-chat-reads';
const AMS = 'http://localhost:3130';
const PANEL = '#chatPanel';

type AmsLog = { reads: unknown[]; deletes: string[]; preferences: unknown[] };

async function seedProviderTournament(page: Page): Promise<void> {
  await page.evaluate(
    async ({ tournamentId, providerId }) => {
      await dev.tmx2db.initDB();
      const { tournamentRecord } = dev.factory.mocksEngine.generateTournamentRecord({
        nonRandom: 1,
        setState: true,
        tournamentName: 'E2E Chat Reads',
        tournamentAttributes: { tournamentId },
        drawProfiles: [{ drawSize: 4 }],
      });
      tournamentRecord.parentOrganisation = {
        organisationId: providerId,
        organisationName: 'E2E Provider',
        organisationAbbreviation: 'E2EP',
      };
      dev.factory.tournamentEngine.setState(tournamentRecord);
      await dev.tmx2db.addTournament(tournamentRecord);
    },
    { tournamentId: TOURNAMENT_ID, providerId: PROVIDER_ID },
  );
}

/** Answer AMS's chat endpoints, recording what TMX sends. Registered after the login's isolation, so it wins. */
async function answerAmsChat(page: Page, readReceipts: boolean): Promise<AmsLog> {
  const log: AmsLog = { reads: [], deletes: [], preferences: [] };
  const base = `/chat/tournaments/${TOURNAMENT_ID}`;
  await page.context().route(
    (url) => url.origin === AMS && url.pathname.startsWith('/chat/'),
    async (route: Route) => {
      const request = route.request();
      const { pathname } = new URL(request.url());
      const json = (body: unknown) => route.fulfill({ status: 200, json: body });
      if (pathname === `${base}/messages` && request.method() === 'GET') {
        return json({
          tournamentId: TOURNAMENT_ID,
          messages: [
            {
              tournamentId: TOURNAMENT_ID,
              seq: 5,
              userName: ME,
              message: 'Hi Bea',
              timestamp: 1_800_000_000_000,
              isAdmin: false,
            },
            {
              tournamentId: TOURNAMENT_ID,
              seq: 6,
              userName: 'bea@e2e.test',
              message: 'Hi Jason',
              timestamp: 1_800_000_060_000,
              isAdmin: false,
            },
          ],
          reads: [
            { readerId: 'u-bea', name: 'Bea Brown', seq: 6 },
            { readerId: 'u-clubx', name: 'clubx', seq: 5 },
            { readerId: 'e2e-provider-member', name: 'Jason', seq: 6 },
          ],
        });
      }
      if (pathname === '/chat/preferences' && request.method() === 'GET') return json({ readReceipts });
      if (pathname === '/chat/preferences' && request.method() === 'PUT') {
        const body = request.postDataJSON();
        log.preferences.push(body);
        return json({ readReceipts: body.readReceipts });
      }
      if (pathname === `${base}/read`) {
        log.reads.push(request.postDataJSON());
        return json({ readerId: 'e2e-provider-member', name: 'Jason', seq: 6 });
      }
      if (pathname.startsWith(`${base}/messages/`) && request.method() === 'DELETE') {
        log.deletes.push(pathname.slice(`${base}/messages/`.length));
        return json({ deleted: { seq: 5 } });
      }
      return route.fulfill({ status: 404, json: {} });
    },
  );
  return log;
}

async function openChat(page: Page, readReceipts = true): Promise<AmsLog> {
  await seedProviderTournament(page);
  await loginAsProviderMember(page, PROVIDER_ID, { email: ME });
  const log = await answerAmsChat(page, readReceipts);
  // Boot signed in, as a director returning to TMX does: the chat icon is set up at boot and at sign-in, and rendering
  // the tournament with a signed-in user enters its chat (history, preferences).
  await page.goto(`/#/tournament/${TOURNAMENT_ID}/participants`);
  await page.reload();
  await waitForAppReady(page);
  await page.locator('#chatIndicator').click();
  await expect(page.locator(PANEL)).toBeVisible();
  await expect(page.locator(PANEL)).toContainText('Hi Jason');
  return log;
}

const ownMessageMeta = (page: Page) => page.locator(`${PANEL} div:has(> div:text-is("Hi Bea")) > div`).nth(1);

test.describe('Journey 233 — chat read receipts and deleting a message', () => {
  test.beforeEach(async ({ page }) => {
    await page.goto('/');
    await waitForAppReady(page);
    await initDevBridge(page);
    await resetState(page);
    await page.evaluate(() => localStorage.clear());
  });

  test('an own message shows Sent and how many others read it, their names on hover; this tab reports its own position', async ({
    page,
  }) => {
    const log = await openChat(page);

    const meta = ownMessageMeta(page);
    await expect(meta).toContainText('Read by 2');
    // the sender is never among their own readers
    await expect(meta.locator('.chat-read-mark')).toHaveAttribute('title', 'Bea Brown, clubx');
    await expect(meta.locator('[title="Sent"]')).toHaveCount(1);
    // someone else's message carries no read mark
    await expect(page.locator(`${PANEL} .chat-read-mark`)).toHaveCount(1);

    // the panel is open on the newest message: after it settles, its seq goes to AMS
    await expect.poll(() => log.reads, { timeout: 6_000 }).toEqual([{ seq: 6 }]);
  });

  test('a user who turned receipts off reports nothing, and can turn them back on', async ({ page }) => {
    const log = await openChat(page, false);
    const toggle = page.locator(`${PANEL} .chat-read-receipts input`);
    await expect(toggle).not.toBeChecked();
    await page.waitForTimeout(3_000);
    expect(log.reads).toEqual([]);

    await toggle.check();
    await expect.poll(() => log.preferences).toEqual([{ readReceipts: true }]);
    await expect.poll(() => log.reads, { timeout: 6_000 }).toEqual([{ seq: 6 }]);
  });

  test('the sender deletes a message: confirmed, sent to AMS, and it reads "Message deleted"', async ({ page }) => {
    const log = await openChat(page);
    // a member may delete their own message only
    await expect(page.locator(`${PANEL} .chat-delete`)).toHaveCount(1);
    await ownMessageMeta(page).locator('.chat-delete').click();

    const dialog = page.locator('.chc-modal-dialog');
    await expect(dialog).toContainText('Delete this message for everyone?');
    await dialog.getByRole('button', { name: 'OK' }).click();

    await expect.poll(() => log.deletes).toEqual(['5']);
    await expect(page.locator(`${PANEL} .chat-deleted`)).toHaveText('Message deleted');
    await expect(page.locator(PANEL)).not.toContainText('Hi Bea');
    await expect(page.locator(`${PANEL} .chat-delete`), 'nothing left to delete').toHaveCount(0);
  });
});
