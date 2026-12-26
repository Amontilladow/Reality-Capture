import postgres from 'postgres';
import { randomUUID } from 'crypto';
import { WorkspaceTasksService } from './workspace-tasks.service';
import { WorkspacePreferencesService } from './workspace-preferences.service';
import { ProjectAccessService } from '../../common/authorization/project-access.service';
import { canDelegateTasks } from '@engineeringos/types';

// Task delegation against a real database. Opt-in on a DISPOSABLE database: DRAWING_DB_TEST_URL=postgres://...
const URL = process.env.DRAWING_DB_TEST_URL;
const d = URL ? describe : describe.skip;

describe('canDelegateTasks', () => {
  it('blocks every Draftsman and BIM Modeler (contractor and subcontractor side), allows other positions', () => {
    for (const r of ['architectural_draftsman', 'civil_bim_modeler', 'mep_draftsman', 'sub_mep_bim_modeler', 'sub_civil_draftsman']) expect(canDelegateTasks(r)).toBe(false);
    for (const r of ['bim_coordinator', 'technical_coordinator', 'architectural_bim_coordinator', 'civil_engineer', 'engineering_manager', 'super_admin']) expect(canDelegateTasks(r)).toBe(true);
    expect(canDelegateTasks(undefined)).toBe(false);
  });
});

d('Task delegation (real database)', () => {
  let sql: postgres.Sql;
  let svc: WorkspaceTasksService;
  const company = randomUUID(); const other = randomUUID();
  const ids = { lead: randomUUID(), draftsman: randomUUID(), coord: randomUUID(), outsider: randomUUID(), foreign: randomUUID(), inactive: randomUUID(), tm: randomUUID(), tmOff: randomUUID(), sa: randomUUID() };
  let project: string;
  const notified: Array<Record<string, unknown>> = [];

  const db = {
    withTenant: <T>(c: string, fn: (s: postgres.TransactionSql) => Promise<T>) =>
      sql.begin(async (tx) => { await tx`SELECT set_config('app.current_company_id', ${c}, true)`; return fn(tx as unknown as postgres.TransactionSql); }),
  } as never;
  const user = (id: string, c: string, role: string, active = true) => sql`
    INSERT INTO users (id, company_id, email, first_name, last_name, company_role, is_active)
    VALUES (${id}, ${c}, ${id + '@t.co'}, ${'F' + id.slice(0, 4)}, 'L', ${role}, ${active})`;

  beforeAll(async () => {
    sql = postgres(URL!, { transform: postgres.camel, max: 5, onnotice: () => undefined });
    for (const c of [company, other]) await sql`INSERT INTO companies (id, name, slug) VALUES (${c}, ${'t-' + c}, ${'t-' + c})`;
    await user(ids.lead, company, 'engineering_manager');
    await user(ids.draftsman, company, 'civil_draftsman');
    await user(ids.coord, company, 'bim_coordinator');
    await user(ids.outsider, company, 'bim_manager');
    await user(ids.inactive, company, 'civil_engineer', false);
    await user(ids.foreign, other, 'engineering_manager');
    await user(ids.tm, company, 'technical_manager');
    await user(ids.tmOff, company, 'technical_manager');
    await user(ids.sa, company, 'super_admin');
    project = randomUUID();
    await sql`INSERT INTO projects (id, company_id, name, created_by) VALUES (${project}, ${company}, 'P', ${ids.lead})`;
    await sql`INSERT INTO project_members (project_id, user_id, company_id, role) VALUES (${project}, ${ids.draftsman}, ${company}, 'viewer')`;
    await sql`INSERT INTO project_members (project_id, user_id, company_id, role) VALUES (${project}, ${ids.coord}, ${company}, 'viewer')`;
    await sql`INSERT INTO project_members (project_id, user_id, company_id, role) VALUES (${project}, ${ids.tm}, ${company}, 'viewer')`;
    const access = new ProjectAccessService(db, { get: () => undefined } as never);
    const notifications = { create: async (_c: string, input: Record<string, unknown>) => { notified.push(input); } };
    svc = new WorkspaceTasksService(db, new WorkspacePreferencesService(db), access, notifications as never);
  });
  afterAll(async () => {
    try {
      for (const c of [company, other]) {
        await sql`DELETE FROM notifications WHERE company_id = ${c}`;
        await sql`DELETE FROM user_tasks WHERE company_id = ${c}`;
        await sql`DELETE FROM project_members WHERE company_id = ${c}`;
        await sql`DELETE FROM projects WHERE company_id = ${c}`;
        await sql`DELETE FROM users WHERE company_id = ${c}`;
        await sql`DELETE FROM companies WHERE id = ${c}`;
      }
    } finally { await sql.end({ timeout: 2 }); }
  });

  it('one record: the assignee and the creator both see the same task, and nobody else', async () => {
    const t = await svc.createTask(company, ids.lead, { title: 'Update LOD 350 model', assigneeId: ids.draftsman, projectId: project }, 'engineering_manager');
    expect(t.assigneeId).toBe(ids.draftsman);
    expect(t.assignedById).toBe(ids.lead);
    const mine = await svc.listTasks(company, ids.lead, {});
    const theirs = await svc.listTasks(company, ids.draftsman, {});
    const stranger = await svc.listTasks(company, ids.coord, {});
    expect(mine.filter((r) => r.id === t.id)).toHaveLength(1);
    expect(theirs.filter((r) => r.id === t.id)).toHaveLength(1);
    expect(stranger.filter((r) => r.id === t.id)).toHaveLength(0);
    const [{ n }] = await sql`SELECT COUNT(*)::int AS n FROM user_tasks WHERE company_id = ${company} AND title = 'Update LOD 350 model'`;
    expect(n).toBe(1);
    expect(notified.some((n2) => n2.userId === ids.draftsman && n2.type === 'task_assigned' && n2.resourceId === t.id)).toBe(true);
  });

  it('a Draftsman can receive a task but cannot assign one to anybody else', async () => {
    await expect(svc.createTask(company, ids.draftsman, { title: 'x', assigneeId: ids.coord }, 'civil_draftsman')).rejects.toMatchObject({ response: { code: 'TASK_DELEGATION_NOT_ALLOWED' } });
    const own = await svc.createTask(company, ids.draftsman, { title: 'my own note' }, 'civil_draftsman');
    expect(own.assigneeId).toBe(ids.draftsman);
    expect(own.assignedById).toBeNull();
  });

  it('refuses another company, an inactive user, and a person who is not on the task project', async () => {
    await expect(svc.createTask(company, ids.lead, { title: 'x', assigneeId: ids.foreign }, 'engineering_manager')).rejects.toThrow(/not found in your company/);
    await expect(svc.createTask(company, ids.lead, { title: 'x', assigneeId: ids.inactive }, 'engineering_manager')).rejects.toThrow(/not found in your company/);
    await expect(svc.createTask(company, ids.lead, { title: 'x', assigneeId: ids.outsider, projectId: project }, 'engineering_manager')).rejects.toThrow(/not on this project/);
  });

  it('the assignee cannot rewrite, reassign, delete or re-note the task; the creator can', async () => {
    const t = await svc.createTask(company, ids.lead, { title: 'Clash report', assigneeId: ids.coord, steps: [{ text: 'Run clash', done: false }] }, 'engineering_manager');
    const started = await svc.updateTask(company, ids.coord, t.id, { status: 'in_progress' }, 'bim_coordinator');
    expect(started.status).toBe('in_progress');
    expect(started.assignedById).toBe(ids.lead); // still the creator's task
    expect(started.assigneeId).toBe(ids.coord);
    const ticked = await svc.updateTask(company, ids.coord, t.id, { steps: [{ text: 'Run clash', done: true }] }, 'bim_coordinator');
    expect(ticked.steps).toEqual([{ text: 'Run clash', done: true }]);
    const refuse = { response: { code: 'TASK_ASSIGNED_BY_OTHER' } };
    await expect(svc.updateTask(company, ids.coord, t.id, { title: 'renamed' }, 'bim_coordinator')).rejects.toMatchObject(refuse);
    await expect(svc.updateTask(company, ids.coord, t.id, { notes: 'my words over theirs' }, 'bim_coordinator')).rejects.toMatchObject(refuse);
    await expect(svc.updateTask(company, ids.coord, t.id, { description: 'x' }, 'bim_coordinator')).rejects.toMatchObject(refuse);
    await expect(svc.updateTask(company, ids.coord, t.id, { dueDate: '2099-01-01' }, 'bim_coordinator')).rejects.toMatchObject(refuse);
    await expect(svc.updateTask(company, ids.coord, t.id, { priority: 'low' }, 'bim_coordinator')).rejects.toMatchObject(refuse);
    await expect(svc.updateTask(company, ids.coord, t.id, { steps: [{ text: 'Something else', done: true }] }, 'bim_coordinator')).rejects.toMatchObject(refuse);
    await expect(svc.updateTask(company, ids.coord, t.id, { steps: [] }, 'bim_coordinator')).rejects.toMatchObject(refuse);
    await expect(svc.updateTask(company, ids.coord, t.id, { assigneeId: ids.lead }, 'bim_coordinator')).rejects.toMatchObject(refuse);
    await expect(svc.deleteTask(company, ids.coord, t.id)).rejects.toMatchObject(refuse);
    const [row] = await sql`SELECT title, notes, priority FROM user_tasks WHERE id = ${t.id}`;
    expect(row).toMatchObject({ title: 'Clash report', notes: null, priority: 'medium' });
    // the creator sees the assignee's progress on the same record and can edit it
    const seen = await svc.listTasks(company, ids.lead, {});
    expect(seen.find((r) => r.id === t.id)?.status).toBe('in_progress');
    const edited = await svc.updateTask(company, ids.lead, t.id, { title: 'Clash report v2', notes: 'Use the Rev 03 model' }, 'engineering_manager');
    expect(edited.title).toBe('Clash report v2');
    expect(edited.assigneeId).toBe(ids.coord);
    await svc.deleteTask(company, ids.lead, t.id);
    expect((await svc.listTasks(company, ids.coord, {})).some((r) => r.id === t.id)).toBe(false);
  });

  it('the assignee answers with a status; it is kept as history and the creator is told', async () => {
    const t = await svc.createTask(company, ids.lead, { title: 'Confirm sleeve sizes', assigneeId: ids.coord, projectId: project }, 'engineering_manager');
    notified.length = 0;
    const a1 = await svc.addTaskUpdate(company, ids.coord, t.id, { status: 'blocked', message: 'Waiting for the MEP model Rev 04.' });
    expect(a1.status).toBe('blocked');
    expect(a1.lastUpdateMessage).toBe('Waiting for the MEP model Rev 04.');
    expect(notified).toHaveLength(1);
    expect(notified[0]).toMatchObject({ userId: ids.lead, type: 'task_updated', resourceType: 'user_task', resourceId: t.id, actionRequired: true });
    await svc.addTaskUpdate(company, ids.coord, t.id, { message: 'Model received, checking now.' });
    const done = await svc.addTaskUpdate(company, ids.coord, t.id, { status: 'done', message: 'All 42 sleeves confirmed, see markup.' });
    expect(done.status).toBe('done');
    expect(done.completedAt).not.toBeNull();
    // an assignee can only report In progress, Blocked or Done, and must say something
    await expect(svc.addTaskUpdate(company, ids.coord, t.id, { status: 'todo' })).rejects.toThrow(/In progress, Blocked or Done/);
    await expect(svc.addTaskUpdate(company, ids.coord, t.id, { message: '   ' })).rejects.toThrow(/Write an answer/);
    // the creator sends it back with a reply; the assignee is told
    notified.length = 0;
    const back = await svc.addTaskUpdate(company, ids.lead, t.id, { status: 'in_progress', message: 'Please add the level 3 sleeves too.' });
    expect(back.status).toBe('in_progress');
    expect(back.completedAt).toBeNull();
    expect(notified.map((n) => n.userId)).toEqual([ids.coord]);
    const { updates } = await svc.listTaskUpdates(company, ids.lead, 'engineering_manager', t.id);
    expect(updates.map((u) => [u.authorRole, u.statusFrom, u.statusTo, u.message])).toEqual([
      ['assignee', 'todo', 'blocked', 'Waiting for the MEP model Rev 04.'],
      ['assignee', null, null, 'Model received, checking now.'],
      ['assignee', 'blocked', 'done', 'All 42 sleeves confirmed, see markup.'],
      ['assigner', 'done', 'in_progress', 'Please add the level 3 sleeves too.'],
    ]);
    // a status change made with the list checkbox is in the history too
    await svc.updateTask(company, ids.coord, t.id, { status: 'done' }, 'bim_coordinator');
    const again = await svc.listTaskUpdates(company, ids.coord, 'bim_coordinator', t.id);
    expect(again.updates.at(-1)).toMatchObject({ authorRole: 'assignee', statusFrom: 'in_progress', statusTo: 'done', message: null });
    // somebody who is neither on the task nor an overseer cannot read or post
    await expect(svc.listTaskUpdates(company, ids.draftsman, 'civil_draftsman', t.id)).rejects.toThrow(/not found/i);
    await expect(svc.addTaskUpdate(company, ids.draftsman, t.id, { message: 'hi' })).rejects.toThrow(/not found/i);
  });

  it('the Technical Manager and Super Admin see every task on the project, read only; reminders stay private', async () => {
    const delegated = await svc.createTask(company, ids.lead, { title: 'Oversight: delegated', assigneeId: ids.draftsman, projectId: project }, 'engineering_manager');
    const ownOnProject = await svc.createTask(company, ids.coord, { title: 'Oversight: own task', projectId: project }, 'bim_coordinator');
    const reminder = await svc.createTask(company, ids.coord, { title: 'Oversight: reminder', projectId: project, kind: 'reminder', dueDate: '2099-01-01' }, 'bim_coordinator');
    const noProject = await svc.createTask(company, ids.coord, { title: 'Oversight: no project' }, 'bim_coordinator');
    for (const [who, role] of [[ids.tm, 'technical_manager'], [ids.sa, 'super_admin']] as const) {
      const rows = await svc.listProjectTasks(company, who, role, { projectId: project });
      const got = rows.map((r) => r.id);
      expect(got).toEqual(expect.arrayContaining([delegated.id, ownOnProject.id]));
      expect(got).not.toContain(reminder.id);
      expect(got).not.toContain(noProject.id);
      const across = await svc.listProjectTasks(company, who, role, {});
      expect(across.map((r) => r.id)).toEqual(expect.arrayContaining([delegated.id, ownOnProject.id]));
      // they can read the history but not change or answer the task
      await expect(svc.listTaskUpdates(company, who, role, delegated.id)).resolves.toMatchObject({ task: { id: delegated.id } });
      await expect(svc.updateTask(company, who, delegated.id, { title: 'x' }, role)).rejects.toThrow(/not found/i);
      await expect(svc.addTaskUpdate(company, who, delegated.id, { message: 'x' })).rejects.toThrow(/not found/i);
      await expect(svc.listTaskUpdates(company, who, role, reminder.id)).rejects.toThrow(/not found/i);
    }
    // a Technical Manager who is not on the project sees none of its tasks
    expect((await svc.listProjectTasks(company, ids.tmOff, 'technical_manager', {})).some((r) => r.projectId === project)).toBe(false);
    await expect(svc.listTaskUpdates(company, ids.tmOff, 'technical_manager', delegated.id)).rejects.toThrow(/not found/i);
    // every other position is refused by the server
    for (const [who, role] of [[ids.lead, 'engineering_manager'], [ids.coord, 'bim_coordinator'], [ids.draftsman, 'civil_draftsman']] as const) {
      await expect(svc.listProjectTasks(company, who, role, { projectId: project })).rejects.toMatchObject({ response: { code: 'TASK_OVERSIGHT_NOT_ALLOWED' } });
    }
    // another company's Super Admin sees nothing of this company
    expect(await svc.listProjectTasks(other, ids.foreign, 'super_admin', {})).toEqual([]);
  });

  it('the creator can reassign (still one record) and the new assignee is told', async () => {
    const t = await svc.createTask(company, ids.lead, { title: 'Reassign me', assigneeId: ids.coord }, 'engineering_manager');
    notified.length = 0;
    const moved = await svc.updateTask(company, ids.lead, t.id, { assigneeId: ids.draftsman }, 'engineering_manager');
    expect(moved.assigneeId).toBe(ids.draftsman);
    expect(moved.assignedById).toBe(ids.lead);
    expect((await svc.listTasks(company, ids.coord, {})).some((r) => r.id === t.id)).toBe(false);
    expect(notified.map((n) => n.userId)).toEqual([ids.draftsman]);
    const [{ n }] = await sql`SELECT COUNT(*)::int AS n FROM user_tasks WHERE company_id = ${company} AND title = 'Reassign me'`;
    expect(n).toBe(1);
  });

  it('a repeating delegated task keeps its assignee and creator when the next one is created', async () => {
    const t = await svc.createTask(company, ids.lead, { title: 'Weekly model audit', assigneeId: ids.coord, dueDate: '2099-01-02', repeatRule: 'weekly' }, 'engineering_manager');
    await svc.updateTask(company, ids.coord, t.id, { status: 'done' }, 'bim_coordinator');
    const rows = await sql`SELECT user_id, assigned_by, status FROM user_tasks WHERE company_id = ${company} AND title = 'Weekly model audit' ORDER BY created_at`;
    expect(rows).toHaveLength(2);
    expect(rows[1]).toMatchObject({ userId: ids.coord, assignedBy: ids.lead, status: 'todo' });
  });
});
