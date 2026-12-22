/**
 * Every theme token TMX reads is defined somewhere.
 *
 * A `var(--token)` whose token no stylesheet defines is not an error anywhere: with no fallback the declaration is
 * dropped (a `color:` falls back to the inherited colour), and with one the fallback paints in every palette, light
 * and dark. Measured 2026-12-22, 24 tokens were in that state, among them `--tmx-color-primary` (17 controls that
 * meant to be primary-coloured were plain text) and `--tmx-border-color` (15 light-grey borders on dark palettes).
 * See Mentat/standards/design-standards.md, sections 1 and 2.
 *
 * Defined means declared in TMX's source (a stylesheet or a `--token:` in a style string), named as a string literal
 * (a custom property set from code, as the demo clock does), or declared by the courthive-components stylesheets TMX
 * resolves: `courthive-components.css`, the one library stylesheet TMX imports (initialState.ts).
 */
import { readdirSync, readFileSync, statSync } from 'node:fs';
import { describe, expect, it } from 'vitest';
import path from 'node:path';

const ROOT = path.resolve(__dirname, '..', '..');
const SRC = path.join(ROOT, 'src');
const COMPONENTS_CSS = path.join(ROOT, 'node_modules', 'courthive-components', 'dist', 'courthive-components.css');

const READ = /var\(\s*(--(?:tmx|chc|sp)-[a-z0-9-]+)/g;
const DECLARED = /(?:^|[\s;{'"`])(--[a-z0-9-]+)\s*:/g;
const NAMED = /['"`](--[a-z0-9-]+)['"`]/g;

function files(dir: string, pattern: RegExp): string[] {
  return readdirSync(dir).flatMap((name) => {
    const full = path.join(dir, name);
    if (statSync(full).isDirectory()) return files(full, pattern);
    return pattern.test(name) && !name.endsWith('.test.ts') ? [full] : [];
  });
}

function collect(text: string, pattern: RegExp): string[] {
  return [...text.matchAll(pattern)].map((match) => match[1]);
}

const sources = files(SRC, /\.(ts|css)$/).map((file) => ({ file, text: readFileSync(file, 'utf8') }));
const libraryCss = [readFileSync(COMPONENTS_CSS, 'utf8')];

const defined = new Set([
  ...sources.flatMap(({ text }) => [...collect(text, DECLARED), ...collect(text, NAMED)]),
  ...libraryCss.flatMap((text) => collect(text, DECLARED)),
]);

describe('theme tokens', () => {
  it('scans the TMX source and the library stylesheets', () => {
    expect(sources.length).toBeGreaterThan(500);
    expect(libraryCss.length).toBeGreaterThan(0);
    // known definitions, one per layer, so an empty scan cannot pass
    expect(defined.has('--tmx-text-primary')).toBe(true);
    expect(defined.has('--chc-text-primary')).toBe(true);
  });

  it('are all defined', () => {
    const undefinedReads = sources.flatMap(({ file, text }) =>
      collect(text, READ)
        // a prefix completed in a template literal (`var(--tmx-accent-${color})`) is not a token name
        .filter((token) => !token.endsWith('-') && !defined.has(token))
        .map((token) => `${path.relative(ROOT, file)}  ${token}`),
    );
    expect([...new Set(undefinedReads)]).toEqual([]);
  });
});
