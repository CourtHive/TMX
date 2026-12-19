import { beforeEach, describe, expect, it } from 'vitest';
import {
  acknowledgeHiddenCourts,
  getVisibleCourtIds,
  hiddenCourtIds,
  hideCourt,
  newMatchUpsOnHiddenCourts,
  pruneHiddenCourts,
  showAllCourts,
  showCourt,
  syncVisibilityDate,
} from './visibilityState';

const onCourts = (entries: Record<string, string[]>) => new Map(Object.entries(entries));

describe('hidden courts: matchUps added out of sight', () => {
  beforeEach(() => showAllCourts());

  it('a matchUp on a court when it was hidden is not new', () => {
    hideCourt('c1', ['m1', 'm2']);
    expect(newMatchUpsOnHiddenCourts(onCourts({ c1: ['m1', 'm2'] })).size).toBe(0);
  });

  it('a matchUp added to a hidden court is new; one on a visible court is not', () => {
    hideCourt('c1', ['m1']);
    const added = newMatchUpsOnHiddenCourts(onCourts({ c1: ['m1', 'm3'], c2: ['m9'] }));
    expect([...added.entries()]).toEqual([['c1', ['m3']]]);
  });

  it('a court hidden as empty flags its first matchUp', () => {
    hideCourt('c4');
    expect(newMatchUpsOnHiddenCourts(onCourts({ c4: ['m5'] })).get('c4')).toEqual(['m5']);
  });

  it('a matchUp moved off a hidden court is not news, and one moved on is, even at the same count', () => {
    hideCourt('c1', ['m1', 'm2']);
    expect(newMatchUpsOnHiddenCourts(onCourts({ c1: ['m1'] })).size).toBe(0);
    expect(newMatchUpsOnHiddenCourts(onCourts({ c1: ['m1', 'm7'] })).get('c1')).toEqual(['m7']);
  });

  it('opening the court list acknowledges what is on every hidden court now', () => {
    hideCourt('c1', ['m1']);
    hideCourt('c2');
    const now = onCourts({ c1: ['m1', 'm3'], c2: ['m4'] });
    expect(newMatchUpsOnHiddenCourts(now).size).toBe(2);
    acknowledgeHiddenCourts(now);
    expect(newMatchUpsOnHiddenCourts(now).size).toBe(0);
    expect(newMatchUpsOnHiddenCourts(onCourts({ c1: ['m1', 'm3', 'm8'], c2: ['m4'] })).get('c1')).toEqual(['m8']);
  });

  it('showing a court forgets what was seen on it, so hiding it again starts afresh', () => {
    hideCourt('c1', ['m1']);
    showCourt('c1');
    expect(getVisibleCourtIds(['c1', 'c2'])).toEqual(['c1', 'c2']);
    hideCourt('c1', ['m1', 'm2']);
    expect(newMatchUpsOnHiddenCourts(onCourts({ c1: ['m1', 'm2'] })).size).toBe(0);
  });

  it('a court added to the set directly has no seen matchUps: everything on it is new', () => {
    hiddenCourtIds.add('c9');
    expect(newMatchUpsOnHiddenCourts(onCourts({ c9: ['m1'] })).get('c9')).toEqual(['m1']);
  });

  it('pruning drops courts that no longer exist', () => {
    hideCourt('c1');
    hideCourt('gone');
    pruneHiddenCourts(['c1', 'c2']);
    expect([...hiddenCourtIds]).toEqual(['c1']);
  });

  it('changing the date shows every court again', () => {
    syncVisibilityDate('2026-12-19');
    hideCourt('c1', ['m1']);
    syncVisibilityDate('2026-12-20');
    expect(hiddenCourtIds.size).toBe(0);
    expect(newMatchUpsOnHiddenCourts(onCourts({ c1: ['m1', 'm2'] })).size).toBe(0);
  });
});
