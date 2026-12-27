import postgres from 'postgres';
import { randomUUID } from 'crypto';
import { NotificationsService } from './notifications.service';
import { NotificationEscalationService } from './notification-escalation.service';
import { IssueScheduledRemindersService } from '../issues/issue-scheduled-reminders.service';
import { mobilePushOff, webPushOff } from '../../test-utils/push-stubs';

// Owner's rule (19 Dec 2026), raised on YBV-STR-0001 (Yamm Beach Villas,
// sleeve for conduits): an issue that is verified and closed must never
// come back. Proves, against a real database, that the escalation cron
// closes every open escalation and pending notification about a finished
// issue (including ones that were already stale before the rule existed),
// never escalates them further, leaves open issues alone, and that a
// reminder scheduled before closure is cancelled rather than fired.
//
// Opt-in on a DISPOSABLE database: DRAWING_DB_TEST_URL=postgres://... (migrations <= 126).
// Seeding uses that URL. Set DRAWING_DB_TEST_APP_URL as well (the same
// database as the RLS-subject app_user) to run the services under
// row-level security exactly as production does.
const URL = process.env.DRAWING_DB_TEST_URL;
const APP_URL = process.env.DRAWING_DB_TEST_APP_URL ?? URL;
const d = URL ? describe : describe.skip;

d('Closed issues never escalate again (real database)', () => {
  let admin: postgres.Sql;
  let app: postgres.Sql;
  const company = randomUUID();
  const creator = randomUUID(); const assignee = randomUUID(); const manager = randomUUID(); const director = randomUUID();
  const project = randomUUID();
  const closedIssue = randomUUID(); const openIssue = randomUUID();

  const db = {
    withTenant: <T>(c: string, fn: (s: postgres.TransactionSql) => Promise<T>) =>
      app.begin(async (tx) => { await tx`SELECT set_config('app.current_company_id', ${c}, true)`; return fn(tx as unknown as postgres.TransactionSql); }),
    withSystemBypass: <T>(fn: (s: postgres.TransactionSql) => Promise<T>) =>
      app.begin(async (tx) => { await tx`SELECT set_config('app.system_bypass', 'true', true)`; return fn(tx as unknown as postgres.TransactionSql); }),
  } as never;
  const queue = { add: async () => undefined } as never;
  let notifications: NotificationsService;
  let escalation: NotificationEscalationService;

  const hoursAgo = (h: number) => new Date(Date.now() - h * 60 * 60 * 1000);
  const notify = async (userId: string, issueId: string, type: string, opts: { acknowledged?: boolean } = {}) => {
    await admin`
      INSERT INTO notifications (company_id, user_id, type, title, resource_type, resource_id, project_id, created_by,
                                 category, priority, action_required, acknowledged_at, created_at)
      VALUES (${company}, ${userId}, ${type}, 'YBV-STR-0001: Sleeve for conduits', 'issue', ${issueId}, ${project}, ${creator},
              'issue', 'critical', true, ${opts.acknowledged ? hoursAgo(1) : null}, ${hoursAgo(3)})
    `;
  };
  const aboutIssue = (issueId: string) => admin`
    SELECT user_id, type, action_required, read_at, acknowledged_at, escalated_at FROM notifications
    WHERE company_id = ${company} AND resource_id = ${issueId} ORDER BY created_at
  `;

  beforeAll(async () => {
    admin = postgres(URL!, { transform: postgres.camel, max: 4, onnotice: () => undefined });
    app = postgres(APP_URL!, { transform: postgres.camel, max: 4, onnotice: () => undefined });
    notifications = new NotificationsService(db, { emitToUser: () => undefined } as never, { isConfigured: () => false } as never, queue, queue, webPushOff, mobilePushOff);
    escalation = new NotificationEscalationService(db, notifications);

    await admin`INSERT INTO companies (id, name, slug) VALUES (${company}, ${'ybv-' + company}, ${'ybv-' + company})`;
    for (const [id, first] of [[creator, 'Rahul'], [assignee, 'Site'], [manager, 'Mohamed'], [director, 'Director']]) {
      await admin`INSERT INTO users (id, company_id, email, first_name, last_name, company_role) VALUES (${id}, ${company}, ${id + '@t.co'}, ${first}, 'T', 'civil_engineer')`;
    }
    await admin`INSERT INTO workforce_reporting_lines (company_id, user_id, manager_id) VALUES (${company}, ${assignee}, ${manager})`;
    await admin`INSERT INTO workforce_reporting_lines (company_id, user_id, manager_id) VALUES (${company}, ${manager}, ${director})`;
    await admin`INSERT INTO projects (id, company_id, name, created_by) VALUES (${project}, ${company}, 'Yamm Beach Villas', ${creator})`;
    await admin`
      INSERT INTO issues (id, company_id, project_id, issue_number, issue_type, title, status, created_by, assigned_to)
      VALUES (${closedIssue}, ${company}, ${project}, 'YBV-STR-0001', 'general', 'Sleeve for conduits', 'in_progress', ${creator}, ${assignee}),
             (${openIssue},   ${company}, ${project}, 'YBV-STR-0002', 'general', 'Still open',          'in_progress', ${creator}, ${assignee})
    `;
  });

  afterAll(async () => {
    try {
      await admin`DELETE FROM notifications WHERE company_id = ${company}`;
      await admin`DELETE FROM issue_reminders WHERE company_id = ${company}`;
      await admin`DELETE FROM issue_activities WHERE company_id = ${company}`;
      await admin`DELETE FROM issues WHERE company_id = ${company}`;
      await admin`DELETE FROM workforce_reporting_lines WHERE company_id = ${company}`;
      await admin`DELETE FROM projects WHERE company_id = ${company}`;
      await admin`DELETE FROM users WHERE company_id = ${company}`;
      await admin`DELETE FROM companies WHERE id = ${company}`;
    } finally {
      await app.end({ timeout: 2 });
      await admin.end({ timeout: 2 });
    }
  });

  it('reproduces YBV-STR-0001 and closes it out: open escalations close, nothing climbs further, open issues are untouched', async () => {
    // Three critical notifications to the assignee about the issue, ignored
    // past the threshold, escalate to the manager (as they did live).
    for (const type of ['issue_assigned', 'issue_forwarded', 'issue_updated']) await notify(assignee, closedIssue, type);
    await escalation.escalateOverdue();
    const toManager = (await aboutIssue(closedIssue)).filter(n => n.userId === manager);
    expect(toManager).toHaveLength(3);
    expect(toManager.every(n => n.actionRequired && !n.acknowledgedAt)).toBe(true);

    // The creator verifies and closes it. Writing the status directly
    // reproduces the live state: escalations open on an already-closed issue.
    await admin`UPDATE issues SET status = 'resolved', closed_at = NOW(), closed_by = ${creator} WHERE id = ${closedIssue}`;
    await admin`UPDATE notifications SET created_at = ${hoursAgo(3)} WHERE company_id = ${company} AND user_id = ${manager}`;
    // Control: an overdue notification about a still-open issue, and an
    // already-acknowledged one about the closed issue.
    await notify(assignee, openIssue, 'issue_assigned');
    await notify(creator, closedIssue, 'issue_corrective_action', { acknowledged: true });

    await escalation.escalateOverdue();

    const after = await aboutIssue(closedIssue);
    const pending = after.filter(n => !n.acknowledgedAt);
    expect(pending).toHaveLength(6); // three originals + three escalations
    expect(pending.every(n => n.actionRequired === false && n.readAt instanceof Date)).toBe(true);
    // The acknowledged one keeps its real acknowledgement and is otherwise untouched.
    const acked = after.find(n => n.acknowledgedAt)!;
    expect(acked.actionRequired).toBe(true);
    // The manager's overdue escalations did not climb to the director.
    const [{ count: toDirector }] = await admin`SELECT COUNT(*)::int AS count FROM notifications WHERE user_id = ${director} AND resource_id = ${closedIssue}`;
    expect(toDirector).toBe(0);
    // The open issue still escalates normally.
    const openRows = await aboutIssue(openIssue);
    expect(openRows.some(n => n.userId === manager && n.type === 'issue_assigned_escalated')).toBe(true);

    // Later ticks change nothing about the closed issue.
    await escalation.escalateOverdue();
    expect(await aboutIssue(closedIssue)).toEqual(after);
  });

  it('cancels, rather than fires, a reminder scheduled before the issue was closed', async () => {
    await admin`
      INSERT INTO issue_reminders (company_id, project_id, issue_id, sent_by, sent_to, message, scheduled_for)
      VALUES (${company}, ${project}, ${closedIssue}, ${creator}, ${assignee}, 'Chase the sleeve', ${hoursAgo(1)})
    `;
    const reminders = new IssueScheduledRemindersService(db, notifications);
    const before = await admin`SELECT COUNT(*)::int AS count FROM notifications WHERE company_id = ${company} AND type = 'issue_reminder'`;

    const result = await reminders.fireDueReminders();

    expect(result.cancelled).toBeGreaterThanOrEqual(1);
    const left = await admin`SELECT id FROM issue_reminders WHERE company_id = ${company} AND issue_id = ${closedIssue}`;
    expect(left).toHaveLength(0);
    const afterCount = await admin`SELECT COUNT(*)::int AS count FROM notifications WHERE company_id = ${company} AND type = 'issue_reminder'`;
    expect(afterCount[0].count).toBe(before[0].count);
  });
});
