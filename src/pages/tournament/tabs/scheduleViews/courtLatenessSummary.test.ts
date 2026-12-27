/**
 * The court timing summary line: what a court says when there is nothing to draw (CA, 2026-12-26). "Nothing called
 * yet" belongs to a day that has not started; a day played through a board that writes no call times says so.
 * Content only: TMX covers the overlay's DOM in Playwright.
 */
import { describe, expect, it, vi } from 'vitest';

vi.mock('components/modals/baseModal/baseModal', () => ({ openModal: vi.fn() }));
vi.mock('i18n', () => ({ t: (key: string, options?: any) => (options ? `${key}:${JSON.stringify(options)}` : key) }));

import type { CourtLateness } from './courtLateness';
import { summary } from './courtLatenessView';

const court = (overrides: Partial<CourtLateness>): CourtLateness => ({
  courtId: 'c1',
  courtName: 'Court 1',
  points: [],
  planned: true,
  calledCount: 0,
  waitingCount: 0,
  uncalledCount: 0,
  ...overrides,
});

const point = { matchUpId: 'm1', plannedMs: 0, scheduledTime: '09:00', lateMinutes: 12, waiting: false, label: '' };

describe('court timing summary', () => {
  it('a planned court with nothing played yet: nothing called yet', () => {
    expect(summary(court({}))).toBe('schedule.lateness.nothingYet');
  });

  it('a court played with no call times says so, not that nothing has happened', () => {
    expect(summary(court({ uncalledCount: 8 }))).toBe('schedule.lateness.noCallTimes:{"count":8}');
  });

  it('a court with no planned times has nothing to compare against', () => {
    expect(summary(court({ planned: false, uncalledCount: 3 }))).toBe('schedule.lateness.noPlan');
  });

  it('a court with some calls names the matchUps played without one', () => {
    const text = summary(court({ points: [point], current: 12, worst: 12, calledCount: 1, uncalledCount: 2 }));
    expect(text).toContain('schedule.lateness.calledCount:{"count":1}');
    expect(text).toContain('schedule.lateness.uncalledCount:{"count":2}');
  });

  it('a court where every matchUp was called carries no uncalled part', () => {
    const text = summary(court({ points: [point], current: 12, worst: 12, calledCount: 1 }));
    expect(text).not.toContain('schedule.lateness.uncalledCount');
  });
});
