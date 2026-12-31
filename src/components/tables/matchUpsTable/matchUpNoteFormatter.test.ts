import { matchUpNoteFormatter, matchUpNoteTooltip, rowNote } from './matchUpNoteFormatter';
import { beforeEach, describe, expect, it, vi } from 'vitest';

vi.mock('i18n', () => ({ t: (key: string) => key }));

// The unit suite runs in node: a stand-in element records what the formatter sets on it.
const fakeElement = (tagName: string) => {
  const attributes: Record<string, string> = {};
  return {
    tagName: tagName.toUpperCase(),
    className: '',
    style: {} as Record<string, string>,
    attributes,
    setAttribute: (name: string, value: string) => (attributes[name] = value),
    getAttribute: (name: string) => attributes[name],
  };
};
beforeEach(() => vi.stubGlobal('document', { createElement: fakeElement }));

const cellOf = (matchUp: any) => ({ getRow: () => ({ getData: () => ({ matchUp }) }) });

describe('matchUpNoteFormatter', () => {
  it('draws nothing for a matchUp without a note, or with only blanks', () => {
    expect(matchUpNoteFormatter(cellOf({}))).toEqual('');
    expect(matchUpNoteFormatter(cellOf({ notes: '   ' }))).toEqual('');
  });

  it('draws an icon named by the note, and hovers the note as text', () => {
    const icon: any = matchUpNoteFormatter(cellOf({ notes: 'Cleared at the referee’s request' }));
    expect(icon.tagName).toEqual('I');
    expect(icon.getAttribute('aria-label')).toEqual('matchUpNotes.markLabel: Cleared at the referee’s request');
    expect(matchUpNoteTooltip(new Event('mouseover'), cellOf({ notes: 'Cleared' }))).toEqual('Cleared');
  });

  it('never renders a note as markup', () => {
    const icon: any = matchUpNoteFormatter(cellOf({ notes: '<img src=x onerror=alert(1)>' }));
    // the note is only ever an attribute value; nothing writes markup into the element
    expect(icon).not.toHaveProperty('innerHTML');
    expect(Object.keys(icon.attributes)).toEqual(['role', 'aria-label']);
    expect(rowNote({ matchUp: { notes: 42 } })).toEqual('');
  });
});
