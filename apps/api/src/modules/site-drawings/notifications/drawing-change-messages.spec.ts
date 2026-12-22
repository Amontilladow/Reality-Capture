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

// Projects Documents Hub, Phase 3: notifications name what changed, and the link opens its category tab.
describe('drawing change messages by document category', () => {
  it('Site Drawings read exactly as before', () => {
    expect(describeEvent(ev({ eventType: 'drawing_created' })).headline).toBe('New drawing ARC-001');
    expect(describeEvent(ev()).headline.startsWith('Drawing ARC-001:')).toBe(true);
    expect(drawingLink('https://app.test/', 'p', 'd1')).toBe('https://app.test/projects/p/site-drawings?drawing=d1');
    expect(drawingLink('https://app.test', 'p', 'd1', 'SITE_DRAWING')).toBe('https://app.test/projects/p/site-drawings?drawing=d1');
  });

  it('other categories are named in the headline, and the link opens their tab', () => {
    expect(describeEvent(ev({ eventType: 'drawing_created', drawingNumber: 'MS-01', documentCategory: 'METHOD_STATEMENT' })).headline).toBe('New method statement MS-01');
    expect(describeEvent(ev({ drawingNumber: 'MAT-01', documentCategory: 'SUBCONTRACTOR_MATERIAL' })).headline.startsWith('Subcontractor material MAT-01:')).toBe(true);
    expect(describeEvent(ev({ eventType: 'revision_changed', drawingNumber: 'CAL-01', documentCategory: 'MAIN_CONTRACTOR_CALCULATION' })).headline)
      .toMatch(/^Main contractor calculation CAL-01: revision/);
    expect(drawingLink('https://app.test', 'p', 'd1', 'METHOD_STATEMENT')).toBe('https://app.test/projects/p/site-drawings?category=METHOD_STATEMENT&drawing=d1');
  });

  it('a batch with any non-drawing document counts documents', () => {
    const drawingsOnly = batchSummaryMessage({ events: [ev(), ev({ drawingNumber: 'ARC-002' })], projectName: 'Tower A', link: 'l', actorName: null });
    expect(drawingsOnly.title).toBe('Tower A: 2 drawings updated');
    const mixed = batchSummaryMessage({
      events: [ev({ eventType: 'drawing_created' }), ev({ eventType: 'drawing_created', drawingNumber: 'MS-01', documentCategory: 'METHOD_STATEMENT' })],
      projectName: 'Tower A', link: 'l', actorName: null,
    });
    expect(mixed.title).toBe('Tower A: 2 documents updated');
    expect(mixed.body).toContain('2 new documents');
  });
});
