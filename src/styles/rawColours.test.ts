/**
 * No raw colour in component code (Mentat/standards/design-standards.md, sections 1 and 10).
 *
 * A hex, `rgb()`/`hsl()` or named colour in a `.ts` or `.css` file paints the same value in all five palettes, light
 * and dark. That includes a `var(--token, #hex)` fallback: it is what paints when the token is missing, and it is
 * always a light-mode value. Colour values live in `src/styles/theme.css`, as tokens defined per palette; code reads
 * the token. A shadow or scrim mixes `--tmx-shade`; a tint mixes a role token (`color-mix(in srgb, var(--role) N%,
 * transparent)`).
 *
 * The allowlist names files where a raw colour is not a themed UI colour, each with its reason.
 */
import { readdirSync, readFileSync, statSync } from 'node:fs';
import { describe, expect, it } from 'vitest';
import path from 'node:path';

const ROOT = path.resolve(__dirname, '..', '..');
const SRC = path.join(ROOT, 'src');

/** Where colour values are defined, and vendored stylesheets TMX does not edit. */
const NOT_SCANNED = new Set(['src/styles/theme.css', 'src/styles/fa.min.css', 'src/styles/leaflet.css']);

const ALLOWED: Record<string, string> = {
  'src/services/setDev.ts': 'devtools console styling (%c), not UI',
  'src/services/storage/saveTournamentRecord.ts': 'devtools console styling (%c), not UI',
  'src/config/scalesConfig.ts': 'scaleColor is composition data, edited in a colour picker that takes hex',
  'src/components/modals/printPlayerList.ts': 'print output, on white paper whatever the palette',
  'src/components/modals/participant-fingerprint.css': "the fingerprint chart's own scoped palette, per mode",
  'src/components/tables/swissChartView/renderSwissChart.ts': 'score groups take computed hues (hsl), with white ink',
  'src/pages/tournament/tabs/eventsTab/renderDraws/applySwissScoreGroupShading.ts':
    'score groups take computed hues (hsl), with white ink',
  'src/pages/tournament/tabs/overviewTab/registrationInsights.ts':
    'colour words name accent tokens (`--tmx-accent-${color}`)',
};

const HEX = String.raw`(?<!&)#[0-9a-fA-F]{3}(?:[0-9a-fA-F]{3})?(?:[0-9a-fA-F]{2})?(?![\w-])`;
const FUNCTION = String.raw`\b(?:rgba?|hsla?)\(`;
const NAMED = String.raw`(?<![\w-])(?:white|black|red|green|blue|gray|grey|orange|yellow|purple|pink)(?![\w-])`;
const RAW = new RegExp(`${HEX}|${FUNCTION}|${NAMED}`, 'g');

function files(dir: string): string[] {
  return readdirSync(dir).flatMap((name) => {
    const full = path.join(dir, name);
    if (statSync(full).isDirectory()) return files(full);
    return /\.(ts|css)$/.test(name) && !/\.(test|stories)\.ts$/.test(name) ? [full] : [];
  });
}

/** Comments may name colours: blank them, keeping line numbers. */
function code(text: string): string[] {
  const noBlocks = text.replace(/\/\*[\s\S]*?\*\//g, (block) => block.replace(/[^\n]/g, ' '));
  return noBlocks.split('\n').map((line) => line.replace(/(^|\s)\/\/.*$/, ''));
}

const scanned = files(SRC)
  .map((file) => path.relative(ROOT, file).split(path.sep).join('/'))
  .filter((file) => !NOT_SCANNED.has(file));

function rawColours(file: string): string[] {
  return code(readFileSync(path.join(ROOT, file), 'utf8')).flatMap((line, i) =>
    [...line.matchAll(RAW)].map((match) => `${file}:${i + 1}  ${match[0]}  ${line.trim().slice(0, 100)}`),
  );
}

describe('raw colours', () => {
  it('scans the TMX source', () => {
    expect(scanned.length).toBeGreaterThan(500);
  });

  it('appear only in the token file', () => {
    const found = scanned.filter((file) => !ALLOWED[file]).flatMap(rawColours);
    expect(found).toEqual([]);
  });

  it('allowlist entries still hold a raw colour, so the list does not go stale', () => {
    const stale = Object.keys(ALLOWED).filter((file) => !scanned.includes(file) || rawColours(file).length === 0);
    expect(stale).toEqual([]);
  });
});
