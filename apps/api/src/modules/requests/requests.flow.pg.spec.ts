/* eslint-disable @typescript-eslint/no-explicit-any -- loosely typed DB rows and service results */
import postgres from 'postgres';
import { int8AsNumber } from '../../database/database.module';
import { DatabaseService } from '../../database/database.service';
import { RequestsService } from './requests.service';
import type { CompanyRole } from '@engineeringos/types';

// Requests flow against a REAL Postgres (RLS as app_user): leave and IT chains, HR section, rejection,
// optional Projects Director, self-approval skipping, tenant isolation and who may act.
// SAFETY: runs only when REQ_PG_URL (app_user) and REQ_PG_ADMIN_URL (superuser, seeds fixtures) are set, both
// on localhost, database name containing "scratch" or "test".
const APP_URL = process.env.REQ_PG_URL;
const ADMIN_URL = process.env.REQ_PG_ADMIN_URL;
const d = APP_URL && ADMIN_URL ? describe : describe.skip;
const disposable = (url: string) => { const u = new URL(url); if (!['localhost', '127.0.0.1'].includes(u.hostname) || !/(scratch|test)/.test(u.pathname)) throw new Error('Refusing: database must be local and named *scratch* or *test*.'); };

const CO_A = '11111111-1111-4111-8111-111111111111';
const CO_B = '22222222-2222-4222-8222-222222222222';
const PROJ = 'c0000000-0000-4000-8000-000000000001';
const people: Record<string, { id: string; email: string; role: string }> = {
  rita: { id: 'a0000000-0000-4000-8000-000000000001', email: 'rita@m4.test', role: 'bim_manager' },
  dan: { id: 'a0000000-0000-4000-8000-000000000002', email: 'dan@m4.test', role: 'project_manager' },
  omar: { id: 'a0000000-0000-4000-8000-000000000003', email: 'omar@m4.test', role: 'project_manager' },
  hana: { id: 'a0000000-0000-4000-8000-000000000004', email: 'hana@m4.test', role: 'project_manager' },
  gus: { id: 'a0000000-0000-4000-8000-000000000005', email: 'gus@m4.test', role: 'project_manager' },
  pam: { id: 'a0000000-0000-4000-8000-000000000006', email: 'pam@m4.test', role: 'project_manager' },
  mia: { id: 'a0000000-0000-4000-8000-000000000007', email: 'mia@m4.test', role: 'project_manager' },
  admin: { id: 'a0000000-0000-4000-8000-000000000008', email: 'admin@m4.test', role: 'company_admin' },
  sam: { id: 'a0000000-0000-4000-8000-00000000000a', email: 'sam@m4.test', role: 'super_admin' },
  opal: { id: 'a0000000-0000-4000-8000-00000000000b', email: 'opal@m4.test', role: 'mep_operations_manager' },
  eve: { id: 'b0000000-0000-4000-8000-000000000001', email: 'eve@other.test', role: 'company_admin' },
};
const actor = (k: string, co = CO_A) => ({ id: people[k].id, email: people[k].email, companyId: co, companyRole: people[k].role as CompanyRole, firstName: k, lastName: 'T' });

d('Requests flow (real Postgres)', () => {
  let admin: postgres.Sql; let sqlApp: postgres.Sql; let svc: RequestsService; let notify: jest.Mock;
  const it4 = { employeeNo: 'M4-100', email: 'rita@m4.test' };
  const leave = { leaveType: 'annual', from: '2026-12-28', to: '2027-01-10', replacementRequired: false };

  beforeAll(async () => {
    disposable(APP_URL!); disposable(ADMIN_URL!);
    admin = postgres(ADMIN_URL!, { max: 2 });
    sqlApp = postgres(APP_URL!, { max: 6, transform: postgres.camel, types: { bigint: int8AsNumber } });
    notify = jest.fn().mockResolvedValue({});
    const files = new Map<string, Buffer>();
    const storage = { upload: async (k: string, b: Buffer) => { files.set(k, b); }, download: async (k: string) => files.get(k)! };
    svc = new RequestsService(new DatabaseService(sqlApp as any), { create: notify } as any, storage as any);
    await admin`DELETE FROM companies WHERE id IN (${CO_A}, ${CO_B})`;
    await admin`INSERT INTO companies (id, name, slug) VALUES (${CO_A}, 'A Co', 'req-a'), (${CO_B}, 'B Co', 'req-b')`;
    for (const [k, p] of Object.entries(people)) {
      await admin`INSERT INTO users (id, company_id, email, email_verified, first_name, last_name, company_role, is_active)
                  VALUES (${p.id}, ${k === 'eve' ? CO_B : CO_A}, ${p.email}, true, ${k}, 'T', ${p.role}, true)`;
    }
    await admin`INSERT INTO projects (id, company_id, name, created_by) VALUES (${PROJ}, ${CO_A}, 'Tower A', ${people.admin.id})`;
    await admin`INSERT INTO workforce_reporting_lines (company_id, user_id, manager_id) VALUES (${CO_A}, ${people.rita.id}, ${people.mia.id})`;
    const a = actor('admin');
    await svc.setRoleHolders(a, 'department_head', [people.dan.email]);
    await svc.setRoleHolders(a, 'operations_manager', [people.omar.email]);
    await svc.setRoleHolders(a, 'hr_admin_manager', [people.hana.email]);
    await svc.setRoleHolders(a, 'hr_manager', [people.hana.email]);
    await svc.setRoleHolders(a, 'general_manager', [people.gus.email]);
    await svc.setRoleHolders(a, 'it_manager', ['ivy.not.yet@m4mep.test']); // named before the account exists
  });
  afterAll(async () => { await admin`DELETE FROM companies WHERE id IN (${CO_A}, ${CO_B})`; await admin.end(); await sqlApp.end(); });
  beforeEach(() => notify.mockClear());

  it('leave: runs the full chain in order, with HR filling its section, then ends approved', async () => {
    const r: any = await svc.create(actor('rita'), { typeSlug: 'leave', projectId: PROJ, data: leave });
    expect(r.data.totalDays).toBe(14);
    expect(r.steps.map((s: any) => s.roleKey)).toEqual(['direct_manager', 'operations_manager', 'hr_admin_manager', 'general_manager']);
    expect(notify).toHaveBeenCalledWith(CO_A, expect.objectContaining({ userId: people.mia.id, actionRequired: true }));

    // The wrong person cannot act; the requester cannot act on their own request.
    await expect(svc.decide(actor('omar'), r.id, r.steps[0].id, 'approve', {})).rejects.toThrow(/not assigned/);
    await expect(svc.decide(actor('rita'), r.id, r.steps[0].id, 'approve', {})).rejects.toThrow(/own request/);

    let cur: any = await svc.decide(actor('mia'), r.id, r.steps[0].id, 'approve', {});
    expect(cur.canAct).toBeNull(); // Mia has no further step
    await expect(svc.decide(actor('gus'), r.id, r.steps[3].id, 'approve', {})).rejects.toThrow(/no longer waiting/); // cannot jump ahead
    cur = await svc.decide(actor('omar'), r.id, r.steps[1].id, 'approve', {});
    await expect(svc.updateHrData(actor('dan'), r.id, { entitledDays: 30 })).rejects.toThrow(/HR/);
    cur = await svc.updateHrData(actor('hana'), r.id, { entitledDays: 30, newBalance: 16, ticketEligible: true, passportExpiry: '2028-05-01' });
    expect(cur.hrData).toMatchObject({ entitledDays: 30, ticketEligible: true });
    cur = await svc.decide(actor('hana'), r.id, r.steps[2].id, 'approve', {});
    cur = await svc.decide(actor('gus'), r.id, r.steps[3].id, 'approve', {});
    expect(cur.status).toBe('approved');
    expect(cur.events.map((e: any) => e.action)).toEqual(expect.arrayContaining(['submitted', 'approved', 'hr_updated']));
  });

  it('leave: a Projects Director set on the project becomes an extra step and only they can act on it', async () => {
    await svc.setProjectDirectors(actor('admin'), PROJ, [people.pam.id]);
    const r: any = await svc.create(actor('rita'), { typeSlug: 'leave', projectId: PROJ, data: leave });
    expect(r.steps.map((s: any) => s.roleKey)).toEqual(['direct_manager', 'projects_director', 'operations_manager', 'hr_admin_manager', 'general_manager']);
    await svc.decide(actor('mia'), r.id, r.steps[0].id, 'approve', {});
    await expect(svc.decide(actor('omar'), r.id, r.steps[1].id, 'approve', {})).rejects.toThrow(/not assigned/);
    const inbox: any[] = await svc.inbox(actor('pam'));
    expect(inbox.map((i) => i.id)).toContain(r.id);
    await svc.decide(actor('pam'), r.id, r.steps[1].id, 'approve', {});
    await svc.setProjectDirectors(actor('admin'), PROJ, []);
  });

  it('rejection needs a reason, ends the request and skips the rest', async () => {
    const r: any = await svc.create(actor('rita'), { typeSlug: 'leave', projectId: PROJ, data: leave });
    await expect(svc.decide(actor('mia'), r.id, r.steps[0].id, 'reject', {})).rejects.toThrow(/reason/);
    const cur: any = await svc.decide(actor('mia'), r.id, r.steps[0].id, 'reject', { comment: 'Peak period' });
    expect(cur.status).toBe('rejected');
    expect(cur.steps.filter((s: any) => s.status === 'skipped')).toHaveLength(3);
    expect(notify).toHaveBeenCalledWith(CO_A, expect.objectContaining({ userId: people.rita.id, type: 'request_update' }));
  });

  it('leave with no reporting line goes to the Engineering Manager / Super Admin, and their own leave skips that step', async () => {
    const r: any = await svc.create(actor('dan'), { typeSlug: 'leave', projectId: PROJ, data: leave });
    expect(r.steps[0]).toMatchObject({ roleKey: 'engineering_manager', status: 'active' });
    expect(((await svc.inbox(actor('sam'))) as any[]).map((i) => i.id)).toContain(r.id);
    const own: any = await svc.create(actor('sam'), { typeSlug: 'leave', projectId: PROJ, data: leave });
    expect(own.steps[0].status).toBe('skipped');
    expect(own.steps.find((s: any) => s.status === 'active').roleKey).toBe('operations_manager');
  });

  it('IT: the Super Admin approves, then the Operations Manager, and nobody else', async () => {
    const r: any = await svc.create(actor('rita'), { typeSlug: 'it-service', data: { ...it4, items: ['email_id', 'laptop'], team: 'mep', reason: 'New Joiner' } });
    expect(r.steps.map((s: any) => s.roleKey)).toEqual(['engineering_manager', 'operations_manager']);
    expect(r.data.employee).toMatchObject({ employeeNo: 'M4-100', email: 'rita@m4.test' });
    expect(notify).toHaveBeenCalledWith(CO_A, expect.objectContaining({ userId: people.sam.id, actionRequired: true }));
    notify.mockClear();
    await svc.decide(actor('sam'), r.id, r.steps[0].id, 'approve', {});
    // The named holder and anyone whose company role is Operations Manager are both told.
    for (const id of [people.omar.id, people.opal.id]) expect(notify).toHaveBeenCalledWith(CO_A, expect.objectContaining({ userId: id }));
    expect(((await svc.inbox(actor('opal'))) as any[]).map((i) => i.id)).toContain(r.id);
    const done: any = await svc.decide(actor('opal'), r.id, r.steps[1].id, 'approve', {});
    expect(done.status).toBe('approved');
  });

  it('administrators can list every request; others cannot', async () => {
    expect(((await svc.listAll(actor('sam'))) as any[]).length).toBeGreaterThan(0);
    await expect(svc.listAll(actor('dan'))).rejects.toThrow(/administrator/);
  });

  it('can be edited only before anyone approves, and cancelled only while pending', async () => {
    const r: any = await svc.create(actor('rita'), { typeSlug: 'leave', projectId: PROJ, data: leave });
    const e: any = await svc.editData(actor('rita'), r.id, { ...leave, to: '2027-01-12' });
    expect(e.data.totalDays).toBe(16);
    await expect(svc.editData(actor('dan'), r.id, leave)).rejects.toThrow(/not found/i);
    await svc.decide(actor('mia'), r.id, r.steps[0].id, 'approve', {});
    await expect(svc.editData(actor('rita'), r.id, leave)).rejects.toThrow(/before anyone/);
    const c: any = await svc.cancel(actor('rita'), r.id);
    expect(c.status).toBe('cancelled');
  });

  it('people outside the chain, and other companies, cannot see a request', async () => {
    const r: any = await svc.create(actor('rita'), { typeSlug: 'leave', projectId: PROJ, data: leave });
    await expect(svc.get(actor('pam'), r.id)).rejects.toThrow(/not found/i);
    await expect(svc.get(actor('eve', CO_B), r.id)).rejects.toThrow(/not found/i);
    expect(((await svc.listMine(actor('eve', CO_B))) as any[])).toHaveLength(0);
    expect((await svc.get(actor('admin'), r.id) as any).id).toBe(r.id);
  });

  it('only administrators manage roles and types; a new type works end to end', async () => {
    await expect(svc.setRoleHolders(actor('dan'), 'general_manager', ['x@y.com'])).rejects.toThrow(/administrator/);
    const t: any = await svc.createType(actor('admin'), {
      name: 'Visa letter', fields: [{ key: 'country', label: 'Country', type: 'text', required: true }],
      chain: [{ role: 'department_head', action: 'approve', label: 'Department head' }, { role: 'hr_manager', action: 'fulfil', label: 'HR' }],
    });
    expect(t.slug).toBe('visa-letter');
    await expect(svc.create(actor('rita'), { typeSlug: 'visa-letter', data: {} })).rejects.toThrow(/required/);
    const r: any = await svc.create(actor('rita'), { typeSlug: 'visa-letter', data: { country: 'UK', junk: 'x' } });
    expect(r.data).toMatchObject({ country: 'UK' });
    expect(r.data.junk).toBeUndefined();
  });

  it('keeps the signature image a person had when they signed, even after they replace it', async () => {
    const png = (n: number) => 'data:image/png;base64,' + Buffer.concat([Buffer.from([0x89, 0x50, 0x4e, 0x47, 0x0d, 0x0a, 0x1a, 0x0a]), Buffer.alloc(n, 1)]).toString('base64');
    await expect(svc.setSignature(actor('dan'), 'data:image/png;base64,AAAA')).rejects.toThrow(/valid image/);
    await expect(svc.setSignature(actor('dan'), png(80 * 1024))).rejects.toThrow(/under 70 KB/);
    await expect(svc.setSignature(actor('dan'), 'data:text/html;base64,AAAA')).rejects.toThrow(/PNG or JPEG/);
    await svc.setSignature(actor('mia'), png(100));
    const r: any = await svc.create(actor('rita'), { typeSlug: 'leave', projectId: PROJ, data: leave });
    const signed: any = await svc.decide(actor('mia'), r.id, r.steps[0].id, 'approve', {});
    const first = signed.steps[0].signatureKey;
    expect(first).toContain(people.mia.id);
    await svc.setSignature(actor('mia'), png(200));
    const again: any = await svc.get(actor('admin'), r.id);
    expect(again.steps[0].signatureKey).toBe(first);
    expect((await svc.getSignature(actor('mia')))!.dataUrl).toMatch(/^data:image\/png;base64,/);
    expect(await svc.getSignature(actor('rita'))).toBeNull();
  });
  it('prints the PDF for people who may see the request, at any stage, and for nobody else', async () => {
    const r: any = await svc.create(actor('rita'), { typeSlug: 'leave', projectId: PROJ, data: leave });
    for (const who of ['rita', 'mia', 'admin']) {
      const out = await svc.pdf(actor(who), r.id);
      expect(out.buffer.subarray(0, 5).toString()).toBe('%PDF-');
      expect(out.filename).toMatch(/^LV-\d{4}\.pdf$/);
    }
    await expect(svc.pdf(actor('pam'), r.id)).rejects.toThrow(/not found/i);
    await expect(svc.pdf(actor('eve', CO_B), r.id)).rejects.toThrow(/not found/i);
  });
  it('IT: saves the team and equipment, filters lists by team, and shows who requested', async () => {
    const civil: any = await svc.create(actor('rita'), { typeSlug: 'it-service', data: { ...it4, items: ['desktop_pc'], team: 'civil', reason: 'Replacement' } });
    const mep: any = await svc.create(actor('rita'), { typeSlug: 'it-service', data: { ...it4, items: ['laptop'], team: 'mep', reason: 'New Joiner' } });
    const back: any = await svc.get(actor('rita'), civil.id);
    expect(back.data.items).toEqual(['desktop_pc']);
    expect(back.data.team).toBe('civil');
    expect(back.requesterFirstName).toBe('rita');
    const onlyCivil = (await svc.listMine(actor('rita'), 'civil')) as any[];
    expect(onlyCivil.map((x) => x.id)).toContain(civil.id);
    expect(onlyCivil.map((x) => x.id)).not.toContain(mep.id);
    expect(onlyCivil[0].requesterFirstName).toBe('rita');
    const all = (await svc.listMine(actor('rita'))) as any[];
    expect(all.map((x) => x.id)).toEqual(expect.arrayContaining([civil.id, mep.id]));
    expect(((await svc.inbox(actor('sam'), 'civil')) as any[]).map((x) => x.id)).toContain(civil.id);
    expect(((await svc.inbox(actor('sam'), 'civil')) as any[]).map((x) => x.id)).not.toContain(mep.id);
    await expect(svc.create(actor('rita'), { typeSlug: 'it-service', data: { ...it4, items: ['laptop'], reason: 'x' } })).rejects.toThrow(/responsible team/i);
  });

  it('the requester on the form is always the signed-in user, and a profile with no name is refused clearly', async () => {
    const r: any = await svc.create(actor('rita'), { typeSlug: 'leave', projectId: PROJ, data: { ...leave, employee: { name: 'Someone Else' } } });
    expect(r.data.employee.name).toBe('rita T');
    await admin`UPDATE users SET first_name = '', last_name = '' WHERE id = ${people.pam.id}`;
    await expect(svc.create(actor('pam'), { typeSlug: 'leave', projectId: PROJ, data: leave })).rejects.toThrow(/profile has no name/i);
    await admin`UPDATE users SET first_name = 'pam', last_name = 'T' WHERE id = ${people.pam.id}`;
  });
});
