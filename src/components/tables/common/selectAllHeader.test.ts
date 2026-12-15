import { SELECT_ALL_FILTERED } from './selectAllHeader';
import { describe, expect, it } from 'vitest';
import path from 'node:path';
import fs from 'node:fs';

const SRC = path.resolve(__dirname, '../../..');
const HELPER = path.join(SRC, 'components/tables/common/selectAllHeader.ts');
// a title formatter named directly, in either quote style: Tabulator then selects every row, filtered or not
const BARE_HEADER = /titleFormatter\s*:\s*['"`]rowSelection['"`]/;

function sourceFiles(dir: string): string[] {
  return fs.readdirSync(dir, { withFileTypes: true }).flatMap((entry) => {
    const full = path.join(dir, entry.name);
    if (entry.isDirectory()) return sourceFiles(full);
    return /\.(ts|js)$/.test(entry.name) && !/\.test\.ts$/.test(entry.name) ? [full] : [];
  });
}

describe('the header checkbox of a selection column', () => {
  it('selects only the rows the filters let through', () => {
    expect(SELECT_ALL_FILTERED).toEqual({
      titleFormatter: 'rowSelection',
      titleFormatterParams: { rowRange: 'active' },
    });
  });

  it('is never named bare: every selection column spreads SELECT_ALL_FILTERED', () => {
    const files = sourceFiles(SRC);
    const spreading = files.filter((file) => fs.readFileSync(file, 'utf8').includes('...SELECT_ALL_FILTERED'));
    // the sweep looked at something: the 13 selection columns of 2026-12-14 spread the helper
    expect(spreading.length).toBeGreaterThanOrEqual(13);

    const bare = files
      .filter((file) => file !== HELPER && BARE_HEADER.test(fs.readFileSync(file, 'utf8')))
      .map((file) => path.relative(SRC, file));
    expect(bare).toEqual([]);
  });
});
