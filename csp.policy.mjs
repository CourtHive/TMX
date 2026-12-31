/**
 * TMX web Content Security Policy — the single source of truth.
 *
 * Shipped as `Content-Security-Policy-Report-Only` (CA, 2026-10-17): the browser enforces nothing, it
 * reports what it WOULD have blocked to `/csp-report` on CFS. Once the reports show only noise, the
 * same string ships as the enforcing header.
 *
 * Read by `vite.config.ts` (the dev server sends it, so the e2e journeys run under it) and printed for
 * nginx by `node csp.policy.mjs [extra-connect-origin ...]`; the `/tmx/` blocks in Mentat's
 * `infra/nginx` carry the printed string. Change it here, then re-print it there.
 *
 * Why each directive:
 * - script-src 'self': only the bundle, `theme-init.js` and the Cloudflare beacon run; no inline code, no handlers, no eval.
 *   This is the directive that turns an `<img onerror>` that slipped past escaping into a report.
 * - style-src 'unsafe-inline': Tabulator, courthive-components and TMX set inline styles throughout.
 *   Google Fonts CSS is loaded by the theme service.
 * - img-src https: map tiles (openstreetmap, arcgisonline) and provider logos at arbitrary hosts.
 *   http: as well: older records carry club logos at plain-http addresses, and the reports showed them. Any
 *   https host is already allowed, so the scheme restricts nothing; the browser's own mixed-content rule
 *   still decides whether a plain-http image loads.
 * - connect-src 'self': the API, Socket.IO, /relay/ and /query/ are same-origin behind nginx. A server
 *   on another origin (a LAN host, a local CFS) is passed in as an extra origin.
 *   docs.google.com: the participant import reads a public Google Sheet from the browser
 *   (`services/sheets/fetchGoogleSheet.ts`). The reports showed it; enforcing without it breaks the import.
 * - worker-src/frame-src blob: PDF and print previews are built as blobs.
 * - Cloudflare Web Analytics: Cloudflare injects its beacon script into pages it proxies and the beacon
 *   posts to cloudflareinsights.com. TMX cannot remove it, so it is allowed (CA, 2026-10-17).
 */

const FONT_CSS = 'https://fonts.googleapis.com';
const FONT_FILES = 'https://fonts.gstatic.com';
const CF_BEACON_SCRIPT = 'https://static.cloudflareinsights.com';
const CF_BEACON_REPORT = 'https://cloudflareinsights.com';
const GOOGLE_SHEETS = 'https://docs.google.com';

/**
 * @param {{ connect?: string[]; reportUri?: string }} [options]
 * @returns {string}
 */
export function buildCsp({ connect = [], reportUri = '/csp-report' } = {}) {
  const directives = [
    ["default-src 'self'"],
    [`script-src 'self' ${CF_BEACON_SCRIPT}`],
    [`style-src 'self' 'unsafe-inline' ${FONT_CSS}`],
    [`font-src 'self' data: ${FONT_FILES}`],
    ["img-src 'self' data: blob: https: http:"],
    [["connect-src 'self'", CF_BEACON_REPORT, GOOGLE_SHEETS, ...connect].join(' ')],
    ["worker-src 'self' blob:"],
    ["frame-src 'self' blob:"],
    ["media-src 'self' data: blob:"],
    ["manifest-src 'self'"],
    ["object-src 'none'"],
    ["base-uri 'none'"],
    ["form-action 'self'"],
    ["frame-ancestors 'self'"],
    reportUri ? [`report-uri ${reportUri}`] : [],
  ];
  return directives.flat().join('; ');
}

/** The dev server adds Vite's HMR socket and a local CFS / relay. */
export const DEV_CONNECT = ['ws://localhost:*', 'http://localhost:*', 'ws://127.0.0.1:*', 'http://127.0.0.1:*'];

if (import.meta.url === `file://${process.argv[1]}`) {
  process.stdout.write(`${buildCsp({ connect: process.argv.slice(2) })}\n`);
}
