import { batchSummaryMessage, describeEvent, drawingLink, eventFooter, singleEventMessage, toTemplateParam, type DrawingEventView } from './drawing-change-messages';

const ev = (o: Partial<DrawingEventView> = {}): DrawingEventView => ({
  eventType: 'workflow_status_changed', drawingId: 'd1', drawingNumber: 'ARC-001', drawingTitle: 'General Arrangement',
  fromRevision: '01', toRevision: '01', fromStatus: 'UNDER_REVIEW', toStatus: 'APPROVED', fromClassification: null, toClassification: null,
  sourceProvider: 'aconex', actorName: 'Sara Ali', occurredAt: '2026-12-05T08:30:00Z', ...o,
});

describe('drawing change messages', () => {
  it('names project, number, title, previous and new status, time, source and actor', () => {
    const { title, body } = singleEventMessage(ev(), 'Tower A', 'https://app.test/projects/p/site-drawings?drawing=d1');
    const all = `${title} ${body}`;
    for (const part of ['Tower A', 'ARC-001', 'General Arrangement', 'Under Review', 'Approved', '2026-12-05 08:30 UTC', 'Aconex', 'Sara Ali', 'https://app.test/projects/p/site-drawings?drawing=d1']) {
      expect(all).toContain(part);
    }
  });
  it('shows previous and new revision for a revision change', () => {
    const d = describeEvent(ev({ eventType: 'revision_changed', fromRevision: '00', toRevision: '01' }));
    expect(`${d.headline} ${d.detail}`).toMatch(/00/);
    expect(`${d.headline} ${d.detail}`).toMatch(/01/);
  });
  it('never contains a storage or signed URL', () => {
    const { title, body } = singleEventMessage(ev(), 'Tower A', drawingLink('https://app.test/', 'p', 'd1'));
    expect(`${title}${body}${eventFooter(ev())}`).not.toMatch(/X-Amz|signed|s3\.|storage/i);
  });
  it('builds an app deep link with no double slash', () => {
    expect(drawingLink('https://app.test//', 'p1', 'd9')).toBe('https://app.test/projects/p1/site-drawings?drawing=d9');
    expect(drawingLink('https://app.test', 'p1')).toBe('https://app.test/projects/p1/site-drawings');
  });
  it('summarises a bulk operation in one message that states the count', () => {
    const events = Array.from({ length: 10 }, (_, i) => ev({ drawingId: `d${i}`, drawingNumber: `A-${i}` }));
    const { body } = batchSummaryMessage({ events, projectName: 'Tower A', link: 'https://app.test/projects/p/site-drawings', actorName: 'Sara Ali' });
    expect(body).toMatch(/10 status changes/);
    expect(body).toContain('https://app.test/projects/p/site-drawings');
  });
  it('flattens template parameters (no newlines, tabs or long space runs) and caps their length', () => {
    expect(toTemplateParam('a\nb\tc      d', 100)).toBe('a | b | c   d');
    const long = toTemplateParam('x'.repeat(2000), 1024);
    expect(long).toHaveLength(1024);
    expect(long.endsWith('…')).toBe(true);
  });
});
