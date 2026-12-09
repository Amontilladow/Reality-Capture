import { planEvents, type DrawingSnapshot } from './drawing-change-events';

const snap = (o: Partial<DrawingSnapshot> = {}): DrawingSnapshot => ({
  drawingId: 'd1', projectId: 'p1', drawingNumber: 'ARC-001', drawingTitle: 'GA', currentRevisionId: 'r1', revisionNumber: '00',
  workflowStatus: 'UNDER_REVIEW', classification: 'CONSTRUCTION', sourceProvider: 'aconex', ...o,
});

describe('planEvents: only a real change produces an event', () => {
  it('a brand-new drawing is one drawing_created event', () => {
    expect(planEvents(null, snap()).map((e) => e.eventType)).toEqual(['drawing_created']);
  });
  it('an identical before/after (idempotent sync, identical re-import, metadata-only refresh) produces nothing', () => {
    expect(planEvents(snap(), snap())).toEqual([]);
    expect(planEvents(snap(), snap({ drawingTitle: 'Renamed title', sourceProvider: 'bim360' }))).toEqual([]);
  });
  it('a promoted revision is ONE event that carries its status (no second status event)', () => {
    const ev = planEvents(snap(), snap({ currentRevisionId: 'r2', revisionNumber: '01', workflowStatus: 'APPROVED' }));
    expect(ev).toHaveLength(1);
    expect(ev[0]).toMatchObject({ eventType: 'revision_changed', fromRevision: '00', toRevision: '01', fromStatus: 'UNDER_REVIEW', toStatus: 'APPROVED' });
  });
  it('a status change on the same revision is one status event', () => {
    const ev = planEvents(snap(), snap({ workflowStatus: 'REJECTED' }));
    expect(ev.map((e) => e.eventType)).toEqual(['workflow_status_changed']);
    expect(ev[0]).toMatchObject({ fromStatus: 'UNDER_REVIEW', toStatus: 'REJECTED' });
  });
  it('a classification change is its own event; status and classification together are two', () => {
    expect(planEvents(snap(), snap({ classification: 'FINAL' })).map((e) => e.eventType)).toEqual(['classification_changed']);
    expect(planEvents(snap(), snap({ classification: 'FINAL', workflowStatus: 'APPROVED' })).map((e) => e.eventType)).toEqual(['workflow_status_changed', 'classification_changed']);
  });
  it('a drawing that disappeared (rolled back or deleted) produces nothing', () => {
    expect(planEvents(snap(), null)).toEqual([]);
  });
  it('a valid older revision stored as superseded history is a historical_revision_added event (current revision untouched)', () => {
    const before = snap({ revisions: [{ id: 'r1', label: '05', superseded: false, status: 'UNDER_REVIEW' }] });
    const after = snap({ revisions: [{ id: 'r1', label: '05', superseded: false, status: 'UNDER_REVIEW' }, { id: 'r0', label: '02', superseded: true, status: 'UNDER_REVIEW' }] });
    const ev = planEvents(before, after);
    expect(ev).toHaveLength(1);
    expect(ev[0]).toMatchObject({ eventType: 'historical_revision_added', toRevision: '02', revisionId: 'r0' });
  });
  it('a revision stored for review (not superseded, not current) is NOT announced as a committed revision', () => {
    const before = snap({ revisions: [{ id: 'r1', label: '05', superseded: false, status: null }] });
    const after = snap({ revisions: [{ id: 'r1', label: '05', superseded: false, status: null }, { id: 'rx', label: '06', superseded: false, status: null }] });
    expect(planEvents(before, after)).toEqual([]);
  });
  it('promotion of a new current revision does not also emit a historical event for the revision it superseded', () => {
    const before = snap({ revisions: [{ id: 'r1', label: '00', superseded: false, status: null }] });
    const after = snap({ currentRevisionId: 'r2', revisionNumber: '01', revisions: [{ id: 'r1', label: '00', superseded: true, status: null }, { id: 'r2', label: '01', superseded: false, status: null }] });
    expect(planEvents(before, after).map((e) => e.eventType)).toEqual(['revision_changed']);
  });
});
