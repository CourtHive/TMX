import { test, expect, type Page } from '@playwright/test';
import { initDevBridge, resetState, waitForAppReady } from '../helpers/dev-bridge';
import { seedTournament, getTournamentRecord, PROFILE_ROUND_ROBIN, PROFILE_WITH_VENUES } from '../helpers/seed';

/**
 * Icon-only controls are buttons with names (Mentat design standards, section 8: "Every icon-only button has an
 * accessible name (`aria-label`) and a `title`").
 *
 * On each page this finds, among visible elements:
 * - a `button`, `[role=button]` or link whose only content is an icon and which has no `aria-label` or
 *   `aria-labelledby`. A `title` alone is not enough: it shows only on hover, and screen readers treat it as a
 *   last-resort description;
 * - an icon (`<i>`, `<svg>`, a Font Awesome class) that is itself the click target, shown by a pointer cursor its
 *   parent does not have, outside any button or link. The keyboard cannot reach it at all.
 *
 * Controls built by courthive-components are left out until TMX takes the components release that names them
 * (courthive-components #1180): control-bar buttons (`barButton`), the schedule catalog's filter button
 * (`matchUpCatalog`) and the round header's visibility icon (`renderRoundHeader`). The PR that bumps components
 * empties `PENDING_LIBRARY_RELEASE`.
 */
const PENDING_LIBRARY_RELEASE = ['button.button.font-medium', 'button.spl-catalog-filter-btn', '.tmx-rh-vis'].join(
  ', ',
);

type Offender = { kind: string; what: string };

async function offenders(page: Page): Promise<Offender[]> {
  return page.evaluate((pending) => {
    const found: { kind: string; what: string }[] = [];
    const visible = (el: Element) => {
      const box = (el as HTMLElement).getBoundingClientRect();
      const style = getComputedStyle(el);
      return box.width > 0 && box.height > 0 && style.visibility !== 'hidden' && style.display !== 'none';
    };
    const describe = (el: Element) => {
      const anchor = el.closest('[id]');
      const cls = (el.getAttribute('class') || '').trim().split(/\s+/).slice(0, 3).join('.');
      const title = el.getAttribute('title');
      const titled = title ? ' title="' + title + '"' : '';
      return `${el.tagName.toLowerCase()}${cls ? '.' + cls : ''}${titled} in #${anchor?.id ?? '-'}`;
    };
    const named = (el: Element) => !!(el.getAttribute('aria-label')?.trim() || el.getAttribute('aria-labelledby'));
    const iconOnly = (el: Element) =>
      !(el.textContent || '').replace(/\s+/g, '') && !!el.querySelector('i, svg, img, [class*="fa-"]');

    for (const el of document.querySelectorAll('button, [role="button"], a[href]')) {
      if (!visible(el) || named(el) || !iconOnly(el) || el.matches(pending)) continue;
      if (el.querySelector('img[alt]:not([alt=""])')) continue;
      found.push({ kind: 'icon-only control without aria-label', what: describe(el) });
    }

    for (const el of document.querySelectorAll('i, svg, [class*="fa-"]')) {
      if (!visible(el) || el.closest('button, a[href], [role="button"], [role="menuitem"], label')) continue;
      if (el.matches(pending)) continue;
      if (getComputedStyle(el).cursor !== 'pointer') continue;
      const parent = el.parentElement;
      if (parent && getComputedStyle(parent).cursor === 'pointer') continue;
      found.push({ kind: 'clickable icon that is not a button', what: describe(el) });
    }
    return found;
  }, PENDING_LIBRARY_RELEASE);
}

async function expectNone(page: Page, route: string, ready: string) {
  await page.goto(route);
  await page.locator(ready).first().waitFor({ state: 'visible', timeout: 15_000 });
  // a hash route swaps the tab in place: let the new tab finish rendering before reading it
  await page.waitForLoadState('networkidle');
  await page.waitForTimeout(750);
  const list = await offenders(page);
  expect(list.map((o) => `${o.kind}: ${o.what}`)).toEqual([]);
}

test.describe('icon-only controls are named buttons', () => {
  let tournamentId = '';
  let eventId = '';
  let drawId = '';
  let date = '';

  test.beforeEach(async ({ page }) => {
    await page.goto('/');
    await waitForAppReady(page);
    await initDevBridge(page);
    await resetState(page);
    tournamentId = await seedTournament(page, PROFILE_WITH_VENUES);
    const record: any = await getTournamentRecord(page);
    eventId = record.events[0].eventId;
    drawId = record.events[0].drawDefinitions[0].drawId;
    date = record.startDate;
  });

  test('overview', async ({ page }) => {
    await expectNone(page, `/#/tournament/${tournamentId}/overview`, '#overview');
  });

  test('participants', async ({ page }) => {
    await expectNone(page, `/#/tournament/${tournamentId}/participants`, '.tabulator-row');
  });

  test('events and a draw', async ({ page }) => {
    await expectNone(page, `/#/tournament/${tournamentId}/events`, '#eventsTable');
    await expectNone(page, `/#/tournament/${tournamentId}/event/${eventId}/draw/${drawId}`, '#drawsView');
  });

  test('schedule grid', async ({ page }) => {
    await expectNone(page, `/#/tournament/${tournamentId}/scheduling/${date}/grid`, '#schedulingContainer');
  });

  test('schedule profile', async ({ page }) => {
    await expectNone(page, `/#/tournament/${tournamentId}/scheduling/${date}/profile`, '#schedulingContainer');
  });

  test('venues, publishing and settings', async ({ page }) => {
    // officials is an opt-in preference, off by default, and its route refuses while off (116-officials-board-option.spec.ts)
    const tabs: [string, string][] = [
      ['venues', '.venues_tab'],
      ['publishing', '.publishing_tab'],
      ['settings', '.settings_tab'],
    ];
    for (const [tab, ready] of tabs) {
      await expectNone(page, `/#/tournament/${tournamentId}/${tab}`, ready);
    }
  });

  test('a round robin draw', async ({ page }) => {
    const rrId = await seedTournament(page, PROFILE_ROUND_ROBIN);
    const record: any = await getTournamentRecord(page);
    const event = record.events[0];
    await expectNone(
      page,
      `/#/tournament/${rrId}/event/${event.eventId}/draw/${event.drawDefinitions[0].drawId}`,
      '#drawsView .bracket-table',
    );
  });
});
