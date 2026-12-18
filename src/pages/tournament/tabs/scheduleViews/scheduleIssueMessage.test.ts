import { CONFLICT_COURT_DOUBLE_BOOKING, CONFLICT_COURT_IN_PLAY } from 'constants/tmxConstants';
import { scheduleIssueLabel, scheduleIssueMessage, scheduleIssueSeparator } from './scheduleIssueMessage';
import { describe, expect, it } from 'vitest';

const THIS = 'Abe v Brun';
const OTHER = 'Cho v Diaz';

describe('scheduleIssueMessage', () => {
  it('names every matchUp live on one court, in the English copy', () => {
    const message = scheduleIssueMessage({
      issueType: CONFLICT_COURT_IN_PLAY,
      conflictLabels: [OTHER],
      participants: THIS,
    });
    expect(message).toBe('Live on one court at the same time: Abe v Brun, Cho v Diaz');
  });

  it('keeps the row prefix', () => {
    const message = scheduleIssueMessage({
      issueType: CONFLICT_COURT_IN_PLAY,
      conflictLabels: [OTHER],
      participants: THIS,
      prefix: 'Row 2: ',
    });
    expect(message.startsWith('Row 2: Live on one court')).toBe(true);
  });

  it('reads any other issue as its type and the matchUps it clashes with, as before', () => {
    expect(
      scheduleIssueMessage({
        issueType: CONFLICT_COURT_DOUBLE_BOOKING,
        conflictLabels: [OTHER],
        participants: THIS,
      }),
    ).toBe('courtDoubleBooking: Abe v Brun conflicts with Cho v Diaz');
    expect(scheduleIssueMessage({ issueType: 'courtTimeOrderConflict', conflictLabels: [], participants: THIS })).toBe(
      'courtTimeOrderConflict: Abe v Brun',
    );
  });

  it('gives the Issues popover the same lead and separator', () => {
    expect(scheduleIssueLabel(CONFLICT_COURT_IN_PLAY)).toBe('Live on one court at the same time');
    expect(scheduleIssueSeparator(CONFLICT_COURT_IN_PLAY)).toBe(', ');
    expect(scheduleIssueLabel(CONFLICT_COURT_DOUBLE_BOOKING)).toBe(CONFLICT_COURT_DOUBLE_BOOKING);
    expect(scheduleIssueSeparator(CONFLICT_COURT_DOUBLE_BOOKING)).toBe(' conflicts with ');
    expect(scheduleIssueLabel(undefined)).toBe('');
  });
});
