import {
  isFinalIssueStatus, PRIORITY_LEVELS, RFI_CLARIFICATION_SOURCE_STATUSES, RFI_RESPOND_SOURCE_STATUSES,
  RFI_REVIEW_SOURCE_STATUSES, RFI_TERMINAL_STATUSES,
} from '@engineeringos/types';

// These sets used to be typed out separately in the API and the web app.
// Both now import them from packages/types; this pins their meaning.
describe('shared status sets', () => {
  it('an issue is finished when resolved, closed or void', () => {
    expect(['resolved', 'closed', 'void'].every(isFinalIssueStatus)).toBe(true);
    expect(['open', 'pending_verification', 'reopened', '', undefined, null].some(isFinalIssueStatus)).toBe(false);
  });

  it('RFI transitions: legacy open/answered count as submitted/responded', () => {
    expect([...RFI_TERMINAL_STATUSES].sort()).toEqual(['cancelled', 'closed', 'rejected', 'void']);
    expect(RFI_CLARIFICATION_SOURCE_STATUSES.has('open')).toBe(true);
    expect(RFI_RESPOND_SOURCE_STATUSES.has('awaiting_clarification')).toBe(true);
    expect(RFI_REVIEW_SOURCE_STATUSES.has('answered')).toBe(true);
    expect(RFI_RESPOND_SOURCE_STATUSES.has('closed')).toBe(false);
  });

  it('priority levels run from most to least urgent', () => {
    expect(PRIORITY_LEVELS).toEqual(['critical', 'high', 'medium', 'low']);
  });
});
