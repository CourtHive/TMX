/**
 * Text sizes in `rem` (Mentat/standards/design-standards.md, section 6: "Sizes in rem, so text follows the user's
 * font-size setting. No fixed px for text").
 *
 * The root is `html { font-size: var(--tmx-font-size, 16px) }`, set from Settings: a `rem` size follows it, a `px`
 * size ignores it. At the default 16px, N px is N/16 rem, so converting changes nothing until a user changes the
 * setting. The root rule itself is where that setting lands, so `theme.css`'s `html` block is the one exception.
 */
import { readdirSync, readFileSync, statSync } from 'node:fs';
import { describe, expect, it } from 'vitest';
import path from 'node:path';

const ROOT = path.resolve(__dirname, '..', '..');
const SRC = path.join(ROOT, 'src');
const VENDORED = new Set(['src/styles/fa.min.css', 'src/styles/leaflet.css']);
const PX_FONT = /(?:font-size\s*:|fontSize\s*[:=])\s*['"`]?[^;'"`\n]*\d(?:\.\d+)?px/g;

function files(dir: string): string[] {
  return readdirSync(dir).flatMap((name) => {
    const full = path.join(dir, name);
    if (statSync(full).isDirectory()) return files(full);
    return /\.(ts|css)$/.test(name) && !/\.(test|stories)\.ts$/.test(name) ? [full] : [];
  });
}

const scanned = files(SRC)
  .map((file) => path.relative(ROOT, file).split(path.sep).join('/'))
  .filter((file) => !VENDORED.has(file));

function pxFontSizes(file: string): string[] {
  let text = readFileSync(path.join(ROOT, file), 'utf8').replace(/\/\*[\s\S]*?\*\//g, (c) => c.replace(/[^\n]/g, ' '));
  // the root rule: where the user's setting lands
  if (file === 'src/styles/theme.css') text = text.replace('font-size: var(--tmx-font-size, 16px);', '');
  return text
    .split('\n')
    .flatMap((line, i) => [...line.matchAll(PX_FONT)].map((m) => `${file}:${i + 1}  ${m[0].trim()}`));
}

describe('text sizes', () => {
  it('scans the TMX source', () => {
    expect(scanned.length).toBeGreaterThan(500);
    expect(scanned).toContain('src/styles/theme.css');
  });

  it('are in rem, not px', () => {
    expect(scanned.flatMap(pxFontSizes)).toEqual([]);
  });
});
