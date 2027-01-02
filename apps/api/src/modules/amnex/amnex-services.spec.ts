/**
 * The AMNEX services against a scripted database: which rule refuses what, and what is written when it does not.
 * The SQL itself, and tenant isolation, are proven against a real Postgres in amnex.db.spec.ts and test/stack.
 */
import { amnexAccess } from '@engineeringos/types';
import { AmnexActionsService } from './amnex-actions.service';
import { AmnexAssessmentsService } from './amnex-assessments.service';
import { AmnexCommonService, type Ctx } from './amnex-common.service';
import { AmnexFilesService } from './amnex-files.service';
import { AmnexHazardsService } from './amnex-hazards.service';
import { AmnexIncidentsService } from './amnex-incidents.service';
import { AmnexInspectionsService } from './amnex-inspections.service';
import { AmnexRemindersService } from './amnex-reminders.service';
import { AmnexSetupService } from './amnex-setup.service';
import { AmnexController } from './amnex.controller';

type Rows = Record<string, unknown>[];
type Answer = [RegExp, Rows | ((values: unknown[]) => Rows)];

/** A query only answers when awaited, so the fragments composed inside it stay part of its text. */
interface Query { text: string; values: unknown[]; then(resolve: (rows: Rows) => unknown, reject: (e: unknown) => unknown): unknown }

function database(answers: Answer[] = []) {
  const ran: string[] = [];
  const sql = ((first: TemplateStringsArray | string | string[], ...values: unknown[]) => {
    if (!Array.isArray(first) || !('raw' in first)) return { text: String(first), values: [] };
    const text = (first as unknown as string[]).map((part, i) => {
      const v = values[i - 1] as { text?: string } | undefined;
      return (i && typeof v?.text === 'string' ? v.text : i ? '?' : '') + part;
    }).join('').replace(/\s+/g, ' ');
    const query: Query = {
      text, values,
      then(resolve, reject) {
        ran.push(text);
        const hit = answers.find(([pattern]) => pattern.test(text));
        const rows = hit ? (typeof hit[1] === 'function' ? hit[1](values) : hit[1]) : [];
        return Promise.resolve(rows).then(resolve, reject);
      },
    };
    return query;
  }) as unknown as { (...a: unknown[]): unknown; json: (v: unknown) => unknown };
  sql.json = (v) => v;
  const withDb = <T>(fn: (s: typeof sql) => T | Promise<T>) => Promise.resolve(fn(sql));
  const db = { withTenant: <T>(_company: string, fn: (s: typeof sql) => T) => withDb(fn), withSystemBypass: <T>(fn: (s: typeof sql) => T) => withDb(fn) };
  return { db, ran, wrote: (pattern: RegExp) => ran.some((q) => pattern.test(q)) };
}

const ctxFor = (companyRole: Ctx['companyRole'], projectRole = 'viewer', userId = 'me'): Ctx => ({
  companyId: 'co', projectId: 'pr', userId, userName: 'Me', companyRole, access: amnexAccess({ companyRole, projectRole }),
});
const manager = ctxFor('hse_manager');
const officer = ctxFor('hse_officer');
const engineer = ctxFor('civil_engineer', 'viewer');

function build(answers: Answer[] = []) {
  const database_ = database(answers);
  const projects = { isAssignableUser: jest.fn().mockResolvedValue(true), accessibleProjectIds: jest.fn().mockResolvedValue(null) };
  const notifications = { create: jest.fn().mockResolvedValue(undefined) };
  const storage = {
    generateKey: jest.fn().mockReturnValue('co/pr/amnex/a.jpg'), getUploadUrl: jest.fn().mockResolvedValue({ url: 'put' }),
    getReadUrl: jest.fn().mockResolvedValue('read'), deleteIfExists: jest.fn().mockResolvedValue(undefined),
  };
  const common = new AmnexCommonService(database_.db as never, projects as never, notifications as never);
  const incidents = new AmnexIncidentsService(common);
  return {
    ...database_, common, projects, notifications, storage, incidents,
    hazards: new AmnexHazardsService(common),
    assessments: new AmnexAssessmentsService(common),
    inspections: new AmnexInspectionsService(common),
    actions: new AmnexActionsService(common),
    setup: new AmnexSetupService(common, projects as never),
    files: new AmnexFilesService(common, storage as never, incidents),
    reminders: new AmnexRemindersService(database_.db as never, common),
  };
}

const notified = (n: { create: jest.Mock }) => n.create.mock.calls.map(([, input]) => input);
const hazard = { id: 'h', seq: 4, title: 'Open edge', status: 'open', createdBy: 'them', controls: [{}], residualLikelihood: 1 };
const hazardDto = { kind: 'hazard', title: ' Open edge ', category: 'fall', likelihood: 5, severity: 5 } as never;

describe('hazards', () => {
  it('records one, numbers it and tells the HSE leads when the risk is critical', async () => {
    const t = build([
      [/MAX\(seq\)/, [{ next: 4 }]], [/INSERT INTO amnex_hazards/, [{ id: 'h' }]], [/FROM amnex_hazards h/, [hazard]],
      [/FROM users u LEFT JOIN project_members/, [{ id: 'lead', lead: true }]],
    ]);
    await expect(t.hazards.create(manager, hazardDto)).resolves.toMatchObject({ reference: 'HAZ-0004' });
    expect(notified(t.notifications)).toEqual([expect.objectContaining({ userId: 'lead', priority: 'critical' })]);
    expect(t.wrote(/INSERT INTO amnex_events/)).toBe(true);
  });

  it('answers a resent request with the record it already made, and tells nobody twice', async () => {
    const t = build([[/client_request_id = /, [{ id: 'h' }]], [/MAX\(seq\)/, [{ next: 5 }]], [/FROM amnex_hazards h/, [hazard]]]);
    await t.hazards.create(manager, { ...(hazardDto as object), clientRequestId: 'r' } as never);
    expect(t.wrote(/INSERT INTO amnex_hazards/)).toBe(false);
    expect(t.notifications.create).not.toHaveBeenCalled();
  });

  it('refuses half a residual rating, one without a control and one above the initial risk', async () => {
    const t = build();
    const withResidual = (extra: object) => t.hazards.create(manager, { ...(hazardDto as object), likelihood: 2, severity: 2, ...extra } as never);
    await expect(withResidual({ residualLikelihood: 1 })).rejects.toThrow('both residual');
    await expect(withResidual({ residualLikelihood: 1, residualSeverity: 1 })).rejects.toThrow('at least one control');
    await expect(withResidual({ residualLikelihood: 5, residualSeverity: 5, controls: [{}] })).rejects.toThrow('cannot be higher');
  });

  it('lets a reporter correct their own open hazard but nobody else\'s', async () => {
    const reporter = ctxFor('civil_engineer', 'viewer', 'them');
    const t = build([[/FOR UPDATE/, [hazard]], [/FROM amnex_hazards h/, [hazard]]]);
    await expect(t.hazards.update(reporter, 'h', hazardDto)).resolves.toMatchObject({ id: 'h' });
    const other = { ...reporter, userId: 'someone', access: { ...reporter.access, record: false } };
    await expect(t.hazards.update(other, 'h', hazardDto)).rejects.toThrow('does not allow');
  });

  it('needs controls to send for approval, a second person to approve and a reason to return', async () => {
    const bare = build([[/FOR UPDATE/, [{ ...hazard, controls: [] }]]]);
    await expect(bare.hazards.move(manager, 'h', 'submit')).rejects.toThrow('Add controls');
    const mine = build([[/FOR UPDATE/, [{ ...hazard, status: 'submitted', createdBy: 'me' }]]]);
    await expect(mine.hazards.move(manager, 'h', 'approve')).rejects.toThrow('Someone else');
    await expect(mine.hazards.move(manager, 'h', 'return', '  ')).rejects.toThrow('Say why');
    await expect(mine.hazards.move(manager, 'h', 'reopen')).rejects.toThrow('cannot be reopend');
    const theirs = build([[/FOR UPDATE/, [{ ...hazard, status: 'submitted' }]], [/FROM amnex_hazards h/, [hazard]]]);
    await theirs.hazards.move(manager, 'h', 'approve');
    expect(theirs.wrote(/UPDATE amnex_hazards SET status/)).toBe(true);
  });

  it('lists the register and reports a missing record', async () => {
    const t = build([[/ORDER BY h.seq/, [hazard]]]);
    await expect(t.hazards.list(manager, { status: 'open', kind: 'hazard', contractorId: 'c' } as never)).resolves.toHaveLength(1);
    await expect(build().hazards.get(manager, 'h')).rejects.toThrow('not found');
  });
});

const action = { id: 'a', seq: 2, title: 'Fix rail', status: 'open', assigneeId: 'me', completedBy: 'me', createdBy: 'x', priority: 'high', sourceType: 'hazard', sourceSeq: 4 };
const actionDto = { sourceType: 'hazard', sourceId: 'h', title: 'Fix rail', actionType: 'corrective', priority: 'critical', assigneeId: 'them' } as never;
const person: Answer = [/SELECT company_role FROM users/, [{ companyRole: 'civil_engineer' }]];

describe('corrective actions', () => {
  it('raises one from a record on the project and tells the person responsible', async () => {
    const t = build([
      person, [/SELECT 1 FROM amnex_hazards/, [{}]], [/MAX\(seq\)/, [{ next: 2 }]], [/INSERT INTO amnex_actions/, [{ id: 'a' }]],
      [/FROM amnex_actions a/, [{ ...action, assigneeId: 'them' }]],
    ]);
    await expect(t.actions.create(officer, actionDto)).resolves.toMatchObject({ reference: 'CA-0002', sourceReference: 'HAZ-0004' });
    expect(notified(t.notifications)).toEqual([expect.objectContaining({ userId: 'them', category: 'assignment' })]);
  });

  it('refuses a source that is not on the project and a person who cannot open it', async () => {
    await expect(build([person]).actions.create(officer, actionDto)).rejects.toThrow('comes from');
    const t = build([person]);
    t.projects.isAssignableUser.mockResolvedValue(false);
    await expect(t.actions.create(officer, actionDto)).rejects.toThrow('cannot be given work');
  });

  it('tells the new person when it is passed on', async () => {
    const t = build([person, [/FOR UPDATE/, [action]], [/FROM amnex_actions a/, [{ ...action, assigneeId: 'them' }]]]);
    await t.actions.update(officer, 'a', actionDto);
    expect(notified(t.notifications)).toEqual([expect.objectContaining({ userId: 'them' })]);
  });

  it('closes only with an account of the work, and never verified by whoever did it', async () => {
    const t = build([[/FOR UPDATE/, [action]]]);
    await expect(t.actions.move(officer, 'a', 'complete')).rejects.toThrow('Say what was done');
    await expect(t.actions.move(officer, 'a', 'progress')).rejects.toThrow('Add a note');
    const done = build([[/FOR UPDATE/, [{ ...action, status: 'pending_verification' }]]]);
    await expect(done.actions.move(manager, 'a', 'verify')).rejects.toThrow('Someone else');
    await expect(done.actions.move(engineer, 'a', 'verify')).rejects.toThrow('does not allow');
    const stranger = { ...engineer, userId: 'nobody', access: { ...engineer.access, record: false } };
    await expect(t.actions.move(stranger, 'a', 'progress', 'n')).rejects.toThrow('Only the person responsible');
  });

  it('asks the leads to verify completed work and tells the assignee when it is rejected', async () => {
    const leads: Answer = [/FROM users u LEFT JOIN project_members/, [{ id: 'lead', lead: true }]];
    const t = build([leads, [/FOR UPDATE/, [action]], [/FROM amnex_files/, [{}]], [/FROM amnex_actions a/, [action]]]);
    await t.actions.move(officer, 'a', 'complete');
    expect(notified(t.notifications)).toEqual([expect.objectContaining({ userId: 'lead', category: 'approval' })]);
    const back = build([[/FOR UPDATE/, [{ ...action, status: 'pending_verification', assigneeId: 'them' }]], [/FROM amnex_actions a/, [action]]]);
    await back.actions.move(manager, 'a', 'reject', 'rail still loose');
    expect(notified(back.notifications)).toEqual([expect.objectContaining({ userId: 'them', title: 'CA-0002 was rejected' })]);
  });

  it('lists with its filters', async () => {
    const t = build([[/FROM amnex_actions a/, [action]]]);
    await expect(t.actions.list(manager, { status: 'open', sourceId: 'h', mine: 'true', overdue: 'true' } as never)).resolves.toHaveLength(1);
    await expect(build().actions.get(manager, 'a')).rejects.toThrow('not found');
  });
});

const row = { likelihood: 3, severity: 3, residualLikelihood: 1, residualSeverity: 2, controls: ['net'] };
const assessmentDto = { kind: 'jsa', title: 'Lift', rows: [row] } as never;
const assessment = { id: 's', seq: 1, kind: 'jsa', title: 'Lift', status: 'draft', revision: 1, assessmentRows: [row], submittedBy: 'them' };

describe('risk assessments', () => {
  it('creates a draft and returns its revisions', async () => {
    const t = build([[/MAX\(seq\)/, [{ next: 1 }]], [/INSERT INTO amnex_assessments/, [{ id: 's' }]], [/FROM amnex_assessments a/, [assessment]]]);
    await expect(t.assessments.create(officer, assessmentDto)).resolves.toMatchObject({ reference: 'JSA-0001', revisions: [] });
    await expect(t.assessments.list(officer)).resolves.toHaveLength(1);
    await expect(build().assessments.get(officer, 's')).rejects.toThrow('not found');
  });

  it('refuses a residual risk above the initial one', async () => {
    const dto = { kind: 'risk', title: 'x', rows: [{ ...row, residualLikelihood: 5, residualSeverity: 5 }] } as never;
    await expect(build().assessments.create(officer, dto)).rejects.toThrow('Row 1');
  });

  it('starts a new revision when an approved one is changed', async () => {
    const t = build([[/FOR UPDATE/, [{ ...assessment, status: 'approved' }]], [/FROM amnex_assessments a/, [assessment]]]);
    await t.assessments.update(officer, 's', assessmentDto);
    expect(t.wrote(/revision = \?, status = 'draft'/)).toBe(true);
  });

  it('will not submit without hazards and controls, and tells the leads when it can', async () => {
    const empty = build([[/FOR UPDATE/, [{ ...assessment, assessmentRows: [] }]]]);
    await expect(empty.assessments.submit(officer, 's')).rejects.toThrow('at least one hazard');
    const bare = build([[/FOR UPDATE/, [{ ...assessment, assessmentRows: [{ ...row, controls: [] }] }]]]);
    await expect(bare.assessments.submit(officer, 's')).rejects.toThrow('at least one control');
    const t = build([[/FOR UPDATE/, [assessment]], [/FROM amnex_assessments a/, [assessment]], [/FROM users u LEFT JOIN project_members/, [{ id: 'lead', lead: true }]]]);
    await t.assessments.submit(officer, 's');
    expect(notified(t.notifications)).toEqual([expect.objectContaining({ userId: 'lead' })]);
  });

  it('keeps the approved revision, and returns one only with a reason', async () => {
    const t = build([[/FOR UPDATE/, [{ ...assessment, status: 'submitted' }]], [/FROM amnex_assessments a/, [assessment]]]);
    await expect(t.assessments.decide(manager, 's', false)).rejects.toThrow('Say why');
    await t.assessments.decide(manager, 's', true);
    expect(t.wrote(/INSERT INTO amnex_assessment_revisions/)).toBe(true);
    await t.assessments.decide(manager, 's', false, 'more detail');
    expect(t.wrote(/return_note = \?/)).toBe(true);
  });
});

const items = [{ id: 'g', label: 'Guard rail', type: 'pass_fail' }, { id: 'n', label: 'Notes', type: 'text' }];
const template = { id: 't', familyId: 'f', name: 'Scaffold', version: 1, status: 'published', items };
const inspection = {
  id: 'i', seq: 3, status: 'draft', inspectorId: 'me', items, templateName: 'Scaffold', failCount: 1, contractorId: null,
  answers: { g: { value: 'fail', severity: 'high', note: 'loose', assigneeId: 'them' }, n: { value: 'seen' } },
};

describe('inspections', () => {
  it('adds the standard checklists once and versions a published one when it changes', async () => {
    const t = build([[/INSERT INTO amnex_templates/, [{ id: 't' }]], [/MAX\(version\)/, [{ next: 2 }]], [/FROM amnex_templates WHERE id/, [template]]]);
    await t.inspections.addStandard(manager);
    expect(t.wrote(/INSERT INTO amnex_templates/)).toBe(true);
    await t.inspections.createTemplate(manager, { name: 'New', items } as never);
    await t.inspections.saveTemplate(manager, 't', { name: 'Changed', items } as never);
    const draft = build([[/FROM amnex_templates WHERE id/, [{ ...template, status: 'draft' }]]]);
    await draft.inspections.saveTemplate(manager, 't', { name: 'Changed', items } as never);
    expect(draft.wrote(/UPDATE amnex_templates SET name/)).toBe(true);
    await draft.inspections.publishTemplate(manager, 't');
    expect(draft.wrote(/SET status = 'published'/)).toBe(true);
    await expect(build([[/FROM amnex_templates WHERE id/, [{ ...template, status: 'draft', items: [] }]]]).inspections.publishTemplate(manager, 't'))
      .rejects.toThrow('at least one check');
    await expect(build().inspections.publishTemplate(manager, 't')).rejects.toThrow('not found');
    const twice = build([[/FROM amnex_templates WHERE id/, [template]], [/status = 'draft'/, [{ id: 'd' }]]]);
    await expect(twice.inspections.saveTemplate(manager, 't', { name: 'x', items } as never)).rejects.toThrow('already has a draft');
  });

  it('refuses checklists with repeated ids, a choice without options and a condition on a later item', async () => {
    const t = build();
    const create = (list: object[]) => t.inspections.createTemplate(manager, { name: 'x', items: list } as never);
    await expect(create([items[0], items[0]])).rejects.toThrow('share an id');
    await expect(create([{ id: 'c', label: 'C', type: 'choice' }])).rejects.toThrow('needs its options');
    await expect(create([{ id: 'c', label: 'C', type: 'text', showIf: { item: 'later' } }])).rejects.toThrow('earlier');
  });

  it('starts only from a published checklist', async () => {
    const t = build([[/FROM amnex_templates WHERE id/, [template]], [/MAX\(seq\)/, [{ next: 3 }]], [/INSERT INTO amnex_inspections/, [{ id: 'i' }]], [/FROM amnex_inspections i/, [inspection]]]);
    await expect(t.inspections.start(officer, { templateId: 't' } as never)).resolves.toMatchObject({ reference: 'INS-0003' });
    await expect(t.inspections.list(officer)).resolves.toHaveLength(1);
    await expect(build([[/FROM amnex_templates WHERE id/, [{ ...template, status: 'draft' }]]]).inspections.start(officer, { templateId: 't' } as never))
      .rejects.toThrow('published');
  });

  it('is filled in only by its inspector or an HSE lead', async () => {
    const t = build([[/FROM amnex_inspections i/, [{ ...inspection, inspectorId: 'them' }]], [/FOR UPDATE/, [inspection]], person]);
    await expect(t.inspections.save(officer, 'i', { answers: {} } as never)).rejects.toThrow('Only the inspector');
    const answers = { g: { value: 'fail', contractorId: '11111111-1111-4111-8111-111111111111' } };
    await expect(t.inspections.save(manager, 'i', { answers } as never)).rejects.toThrow('contractor is not on this project');
    await t.inspections.save(manager, 'i', { answers: {} } as never);
    expect(t.wrote(/UPDATE amnex_inspections SET answers/)).toBe(true);
  });

  it('raises an action for each failed check when signed, and tells the assignee and the leads', async () => {
    const t = build([
      [/FROM amnex_inspections i/, [inspection]], [/FOR UPDATE/, [inspection]], [/MAX\(seq\)/, [{ next: 1 }]], [/INSERT INTO amnex_actions/, [{ id: 'a' }]],
      [/FROM users u LEFT JOIN project_members/, [{ id: 'lead', lead: true }]],
    ]);
    await t.inspections.submit(officer, 'i', ' Me ');
    expect(t.wrote(/INSERT INTO amnex_actions/)).toBe(true);
    expect(notified(t.notifications).map((n) => n.userId)).toEqual(['them', 'lead']);
    const incomplete = build([[/FROM amnex_inspections i/, [inspection]], [/FOR UPDATE/, [{ ...inspection, answers: {} }]]]);
    await expect(incomplete.inspections.submit(officer, 'i', 'Me')).rejects.toThrow();
    expect(incomplete.wrote(/INSERT INTO amnex_actions/)).toBe(false);
  });

  it('is approved by a second person or returned with a reason', async () => {
    const t = build([[/FOR UPDATE/, [{ ...inspection, status: 'submitted' }]], [/FROM amnex_inspections i/, [inspection]]]);
    await expect(t.inspections.review(manager, 'i', true)).rejects.toThrow('Someone else');
    await expect(t.inspections.review(manager, 'i', false)).rejects.toThrow('Say why');
    await t.inspections.review(manager, 'i', false, 'redo');
    expect(t.wrote(/reviewed_by/)).toBe(true);
    await expect(build().inspections.get(manager, 'i')).rejects.toThrow('not found');
  });
});

const names = [{ name: 'Injured Person' }];
const incident = { id: 'n', seq: 7, type: 'lti', severity: 3, status: 'reported', title: 'Fall', reportedById: 'them', reportedBy: 'them', persons: names, witnesses: names, investigation: {} };
const incidentDto = { type: 'lti', severity: 3, title: 'Fall', description: 'd', occurredAt: '2026-01-01T08:00:00Z', lostDays: 2, persons: [], witnesses: [] } as never;

describe('incidents', () => {
  it('shows names only to the HSE team and to whoever reported it', async () => {
    const t = build([[/FROM amnex_incidents i/, [incident]]]);
    await expect(t.incidents.get(officer, 'n')).resolves.toMatchObject({ reference: 'INC-0007', persons: names, confidentialVisible: true });
    await expect(t.incidents.get(engineer, 'n')).resolves.toMatchObject({ persons: [], witnesses: [], confidentialVisible: false });
    await expect(t.incidents.list(officer, { status: 'reported', type: 'lti' } as never)).resolves.toMatchObject([{ persons: [] }]);
    await expect(build().incidents.get(officer, 'n')).rejects.toThrow('not found');
  });

  it('records one and raises the alarm with the leads', async () => {
    const t = build([
      [/MAX\(seq\)/, [{ next: 7 }]], [/INSERT INTO amnex_incidents/, [{ id: 'n' }]], [/FROM amnex_incidents i/, [incident]],
      [/FROM users u LEFT JOIN project_members/, [{ id: 'lead', lead: true }]],
    ]);
    await t.incidents.create(engineer, incidentDto);
    expect(notified(t.notifications)).toEqual([expect.objectContaining({ userId: 'lead', priority: 'critical' })]);
    await expect(t.incidents.create(engineer, { ...(incidentDto as object), occurredAt: '2999-01-01T00:00:00Z' } as never)).rejects.toThrow('future');
  });

  it('keeps names that the editor was not shown', async () => {
    let written: unknown[] = [];
    const leadOnly = { ...manager, access: { ...manager.access, confidential: false } };
    const t = build([
      [/FOR UPDATE/, [incident]], [/FROM amnex_incidents i/, [incident]], [/UPDATE amnex_incidents SET type/, (values) => { written = values; return []; }],
    ]);
    await t.incidents.update(leadOnly, 'n', { ...(incidentDto as object), type: 'near_miss' } as never);
    expect(written).toContain(names);
  });

  it('moves through investigation only with a root cause, a second approver and no open actions', async () => {
    const at = (status: string, extra: object = {}) => build([[/FOR UPDATE/, [{ ...incident, status, ...extra }]], [/COUNT\(\*\) AS open/, [{ open: 2 }]], [/FROM amnex_incidents i/, [incident]]]);
    await expect(at('investigating', { type: 'accident' }).incidents.move(manager, 'n', 'submit')).rejects.toThrow('Classify');
    await expect(at('investigating').incidents.move(manager, 'n', 'submit')).rejects.toThrow('Five Whys');
    await expect(at('pending_approval', { submittedBy: 'me' }).incidents.move(manager, 'n', 'approve')).rejects.toThrow('Someone else');
    await expect(at('pending_approval').incidents.move(manager, 'n', 'return')).rejects.toThrow('Say why');
    await expect(at('approved').incidents.move(manager, 'n', 'close')).rejects.toThrow('2 corrective action(s)');
    const ready = at('investigating', { investigation: { rootCause: 'no rail', fiveWhys: ['why'] } });
    await ready.incidents.move(manager, 'n', 'submit');
    expect(ready.wrote(/submitted_by = \?/)).toBe(true);
  });

  it('counts which types are recordable and lost time', () => {
    expect(AmnexIncidentsService.classify('lti')).toEqual({ recordable: true, lostTime: true });
    expect(AmnexIncidentsService.classify('near_miss')).toEqual({ recordable: false, lostTime: false });
  });
});

describe('evidence', () => {
  const target = { entityType: 'hazard', entityId: 'h', fileName: 'edge.jpg' } as never;

  it('accepts listed file types on a record that exists', async () => {
    const t = build([[/SELECT \* FROM amnex_hazards/, [hazard]]]);
    await expect(t.files.uploadUrl(engineer, target)).resolves.toEqual({ url: 'put' });
    await expect(t.files.uploadUrl(engineer, { ...(target as object), fileName: 'run.exe' } as never)).rejects.toThrow('file types');
    await expect(build().files.uploadUrl(engineer, target)).rejects.toThrow('not found');
  });

  it('lets the assignee add to their own action', async () => {
    const t = build([[/SELECT \* FROM amnex_actions/, [{ assigneeId: 'me' }]]]);
    const client = { ...ctxFor('client_representative'), access: { ...engineer.access, record: false } };
    await expect(t.files.uploadUrl(client, { entityType: 'action', entityId: 'a', fileName: 'done.pdf' } as never)).resolves.toBeDefined();
  });

  it('keeps incident evidence to the HSE team and the reporter', async () => {
    const t = build([[/SELECT reported_by FROM amnex_incidents/, [{ reportedBy: 'them' }]]]);
    await expect(t.files.list(engineer, 'incident', 'n')).rejects.toThrow('restricted');
    await expect(build().files.list(engineer, 'incident', 'n')).rejects.toThrow('not found');
  });

  it('is removed only by an HSE lead, and the history keeps its name', async () => {
    const t = build([[/DELETE FROM amnex_files/, [{ entityType: 'hazard', entityId: 'h', fileName: 'edge.jpg', storageKey: 'k' }]]]);
    await expect(t.files.remove(engineer, 'f')).rejects.toThrow('HSE lead');
    await t.files.remove(manager, 'f');
    expect(t.storage.deleteIfExists).toHaveBeenCalledWith('k');
    expect(t.wrote(/INSERT INTO amnex_events/)).toBe(true);
    await expect(build().files.remove(manager, 'f')).rejects.toThrow('not found');
  });
});

describe('setup and dashboard', () => {
  it('offers only main contractor people', async () => {
    const t = build([[/FROM users u WHERE u.is_active/, [{ id: '1', name: 'Ours', companyRole: 'civil_engineer' }, { id: '2', name: 'Theirs', companyRole: 'client_representative' }]]]);
    await expect(t.setup.options(manager)).resolves.toMatchObject({ people: [{ id: '1', name: 'Ours' }] });
  });

  it('saves a risk matrix only when its bands are in order', async () => {
    const t = build();
    const five = ['a', 'b', 'c', 'd', 'e'];
    const dto = { likelihood: five, severity: five, medium: 5, high: 10, critical: 20 };
    await expect(t.setup.saveMatrix(manager, dto as never)).resolves.toMatchObject({ high: 10 });
    await expect(t.setup.saveMatrix(manager, { ...dto, high: 3 } as never)).rejects.toThrow('Medium must start');
    await expect(t.setup.saveMatrix(manager, { ...dto, likelihood: ['a'] } as never)).rejects.toThrow('five');
  });

  it('records man-hours by month and reads them as numbers', async () => {
    const t = build([[/FROM amnex_man_hours m/, [{ month: '2026-12', hours: '1200.5' }]]]);
    await expect(t.setup.saveManHours(manager, { month: '2026-12', hours: 1200.5 } as never)).resolves.toEqual([{ month: '2026-12', hours: 1200.5 }]);
    expect(t.wrote(/INSERT INTO amnex_man_hours/)).toBe(true);
  });

  it('builds the dashboard for a sensible period only', async () => {
    const t = build();
    await expect(t.setup.dashboard(manager, { from: '2026-01', to: '2026-12', contractorId: 'c', buildingId: 'b', levelId: 'l', locationId: 'o', area: '50%' } as never)).resolves.toBeDefined();
    await expect(t.setup.dashboard(manager, {} as never)).resolves.toBeDefined();
    await expect(t.setup.dashboard(manager, { from: '2026-02', to: '2026-01' } as never)).rejects.toThrow('before it starts');
    await expect(t.setup.dashboard(manager, { from: '2020-01', to: '2026-01' } as never)).rejects.toThrow('at most');
  });

  it('counts each project card for those who may open it', async () => {
    const t = build([
      [/FROM projects p/, [{ id: 'pr', role: 'viewer', matrix: null }]], [/FROM amnex_incidents/, [{ projectId: 'pr', n: 1 }]],
      [/FROM amnex_actions/, [{ projectId: 'pr', n: 3, overdue: 2 }]],
      [/FROM amnex_hazards/, [{ projectId: 'pr', status: 'open', likelihood: 5, severity: 5 }]],
    ]);
    const user = { id: 'me', companyId: 'co', companyRole: 'hse_manager' } as never;
    await expect(t.setup.projectSummaries(user)).resolves.toEqual([{ projectId: 'pr', openIncidents: 1, highRiskObservations: 1, openActions: 3, overdueActions: 2 }]);
    t.projects.accessibleProjectIds.mockResolvedValue([]);
    await expect(t.setup.projectSummaries(user)).resolves.toEqual([]);
  });
});

describe('overdue reminders', () => {
  const late = { id: 'a', companyId: 'co', projectId: 'pr', seq: 2, title: 'Fix rail', assigneeId: 'them' };

  it('reminds the assignee, then escalates to the leads', async () => {
    const t = build([
      [/SET overdue_notified_at/, [late]], [/SET escalated_at/, [late]], [/FROM users u LEFT JOIN project_members/, [{ id: 'lead', lead: true }]],
    ]);
    await t.reminders.sendOverdue();
    expect(notified(t.notifications).map((n) => [n.userId, n.priority])).toEqual([['them', 'high'], ['lead', 'critical']]);
  });

  it('survives a database failure', async () => {
    const t = build([[/SET overdue_notified_at/, () => { throw new Error('down'); }]]);
    await expect(t.reminders.sendOverdue()).resolves.toBeUndefined();
  });
});

describe('the controller', () => {
  it('passes every route to its service once the caller is allowed in', async () => {
    const service = () => new Proxy({}, { get: (_t, name) => (name === 'then' ? undefined : jest.fn().mockResolvedValue(String(name))) });
    const common = { context: jest.fn().mockResolvedValue(manager), history: jest.fn().mockResolvedValue([]) };
    const controller = new AmnexController(
      common as never, service() as never, service() as never, service() as never, service() as never, service() as never, service() as never, service() as never,
    );
    const routes = Object.getOwnPropertyNames(AmnexController.prototype).filter((n) => n !== 'constructor' && n !== 'act');
    for (const route of routes) {
      const handler = (controller as unknown as Record<string, (...a: unknown[]) => Promise<unknown>>)[route];
      await expect(handler.call(controller, { id: 'me' }, 'pr', {}, {})).resolves.toBeDefined();
    }
    expect(common.context).toHaveBeenCalledTimes(routes.length);
  });

  it('refuses someone with no place in AMNEX', async () => {
    const t = build([[/FROM projects/, [{}]]]);
    await expect(t.common.context({ id: 'c', companyId: 'co', companyRole: 'client_representative', firstName: 'C', lastName: 'R' } as never, 'pr')).rejects.toThrow();
  });
});
