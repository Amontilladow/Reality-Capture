import postgres from 'postgres';
import { randomUUID } from 'crypto';
import { BadRequestException, ConflictException, ForbiddenException } from '@nestjs/common';
import { PDFDocument } from 'pdf-lib';
import { inflateSync } from 'zlib';
import type { Actor } from '@engineeringos/types';
import { SiteDrawingsService } from '../site-drawings.service';
import { SiteDrawingDownloadsService } from '../site-drawing-downloads.service';
import { SiteDrawingOfflinePackagesService } from '../site-drawing-offline-packages.service';
import { QrLinksService } from '../../qr-links/qr-links.service';
import { EdarService } from './edar.service';
import { EdarSlaService } from './edar-sla.service';

// Engineering Drawing Assurance & Release against a real database (opt-in, DISPOSABLE only): DRAWING_DB_TEST_URL.
// Covers the brief's test list end to end: submission and SLA, A/B, drawing and package comments, applicability and
// closure, direct release, assignment and reassignment, evidence, independent verification, unauthorised release,
// construction download blocking on every route (single, ZIP, offline, share link / QR), SLA steps, new revision and
// supersession, consultant status changes, the backfill of existing drawings and its idempotency, identity rules.
const URL = process.env.DRAWING_DB_TEST_URL;
const d = URL ? describe : describe.skip;

const hex = (s: string) => Buffer.from(s, 'latin1').toString('hex').toUpperCase();
// Every content stream of a PDF, inflated, so a test can read the text the stamp drew.
const pdfText = (b: Buffer): string => {
  const raw = b.toString('latin1'); const out: string[] = [raw];
  const re = /stream\r?\n([\s\S]*?)\r?\nendstream/g;
  for (let m = re.exec(raw); m; m = re.exec(raw)) {
    try { out.push(inflateSync(Buffer.from(m[1], 'latin1')).toString('latin1')); } catch { /* not compressed */ }
  }
  return out.join('\n');
};

d('EDAR: engineering review and release of Site Drawings (real database)', () => {
  let sql: postgres.Sql;
  const companyId = randomUUID(); const projectId = randomUUID(); const otherProjectId = randomUUID();
  const ids = { dc: randomUUID(), tm: randomUUID(), arch: randomUUID(), eng: randomUUID(), site: randomUUID(), admin: randomUUID() };
  const actor = (id: string, role: string): Actor => ({ id, companyId, companyRole: role as Actor['companyRole'] });
  const DC = actor(ids.dc, 'project_document_controller');
  const TM = actor(ids.tm, 'technical_manager');
  const ARCH = actor(ids.arch, 'architect');
  const ENG = actor(ids.eng, 'civil_engineer');
  const SITE = actor(ids.site, 'project_engineer'); // Construction Team
  const ADMIN = actor(ids.admin, 'company_admin');

  const begin = <T>(company: string | null, fn: (s: postgres.TransactionSql) => Promise<T>) =>
    sql.begin(async (tx) => {
      if (company) await tx`SELECT set_config('app.current_company_id', ${company}, true)`;
      else await tx`SELECT set_config('app.system_bypass', 'true', true)`;
      return fn(tx as unknown as postgres.TransactionSql);
    }) as Promise<T>;
  const db = {
    withTenant: <T>(company: string, fn: (s: postgres.TransactionSql) => Promise<T>) => begin(company, fn),
    withSystemBypass: <T>(fn: (s: postgres.TransactionSql) => Promise<T>) => begin(null, fn),
  } as never;
  const objects = new Map<string, Buffer>();
  const storage = {
    getObjectSize: async (k: string) => objects.get(k)?.length ?? null, download: async (k: string) => objects.get(k) ?? Buffer.from(''),
    upload: async (k: string, b: Buffer) => { objects.set(k, b); }, getReadUrl: async (k: string) => `https://signed.test/${k}`,
    deleteIfExists: async () => undefined, generateKey: (c: string, p: string, t: string, f: string) => `${c}/${t}/${p}/${randomUUID()}.${f.split('.').pop()}`,
    getUploadUrl: async (k: string) => ({ uploadUrl: `https://put.test/${k}`, storageKey: k }),
  } as never;
  const sent: { userId: string; type: string; title: string; resourceId?: string | null }[] = [];
  const notifications = { create: async (_c: string, n: { userId: string; type: string; title: string; resourceId?: string | null }) => { sent.push(n); } } as never;
  const access = { hasAllProjectsAccess: () => true, canAccessProject: async () => true } as never;
  const drawings = new SiteDrawingsService(db, storage, {} as never, {} as never);
  const downloads = new SiteDrawingDownloadsService(db, storage, {} as never);
  const offline = new SiteDrawingOfflinePackagesService(db);
  const edar = new EdarService(db, access, notifications, storage, drawings);
  const sla = new EdarSlaService(db, edar);
  const qr = new QrLinksService(db, access, storage, drawings, downloads);

  let pdf: Buffer;
  const realFetch = global.fetch;
  beforeAll(async () => {
    // A signed URL of the fake store resolves to the stored bytes (the ZIP and package routes fetch their own URLs).
    global.fetch = (async (u: string) => {
      const k = String(u).replace('https://signed.test/', '');
      const b = objects.get(k);
      return { ok: Boolean(b), status: b ? 200 : 404, arrayBuffer: async () => b!.buffer.slice(b!.byteOffset, b!.byteOffset + b!.length) } as unknown as Response;
    }) as typeof fetch;
    sql = postgres(URL!, { transform: postgres.camel, max: 5, onnotice: () => undefined });
    const doc = await PDFDocument.create(); doc.addPage([842, 595]); doc.addPage([595, 842]);
    pdf = Buffer.from(await doc.save({ useObjectStreams: false }));
    await sql`INSERT INTO companies (id, name, slug) VALUES (${companyId}, ${'e-' + companyId}, ${'e-' + companyId})`;
    const people: [string, string, string, string][] = [
      [ids.dc, 'Dana', 'Controller', 'project_document_controller'], [ids.tm, 'Tariq', 'Manager', 'technical_manager'],
      [ids.arch, 'Aya', 'Architect', 'architect'], [ids.eng, 'Eli', 'Engineer', 'civil_engineer'],
      [ids.site, 'Sami', 'Site', 'project_engineer'], [ids.admin, 'Adam', 'Admin', 'company_admin'],
    ];
    for (const [id, f, l, role] of people) {
      await sql`INSERT INTO users (id, company_id, email, first_name, last_name, company_role) VALUES (${id}, ${companyId}, ${id + '@e.co'}, ${f}, ${l}, ${role}::company_role_enum)`;
    }
    await sql`INSERT INTO projects (id, company_id, name, created_by) VALUES (${projectId}, ${companyId}, 'YBV', ${ids.admin}), (${otherProjectId}, ${companyId}, 'Dive', ${ids.admin})`;
  });
  afterAll(async () => {
    global.fetch = realFetch;
    try {
      await sql`SET session_replication_role = replica`;
      for (const t of ['drawing_review_events', 'drawing_review_evidence', 'drawing_comment_applicability', 'drawing_comments', 'drawing_release_records', 'drawing_review_cycles', 'edar_counters', 'edar_project_settings', 'qr_share_links', 'audit_log']) {
        await sql.unsafe(`DELETE FROM ${t} WHERE company_id = $1`, [companyId]);
      }
      await sql`UPDATE site_drawings SET current_revision_id = NULL WHERE company_id = ${companyId}`;
      await sql`DELETE FROM site_drawing_revisions WHERE company_id = ${companyId}`;
      await sql`DELETE FROM site_drawings WHERE company_id = ${companyId}`;
      await sql`DELETE FROM projects WHERE company_id = ${companyId}`;
      await sql`DELETE FROM users WHERE company_id = ${companyId}`;
      await sql`DELETE FROM companies WHERE id = ${companyId}`;
      await sql`SET session_replication_role = origin`;
    } finally { await sql.end({ timeout: 2 }); }
  });

  // Each upload is a distinct file (same pages, a unique trailing comment), like a real new revision.
  const storeFile = () => { const key = `${companyId}/documents/${projectId}/${randomUUID()}.pdf`; objects.set(key, Buffer.concat([pdf, Buffer.from(`\n%${randomUUID()}\n`)])); return key; };
  const register = async (number: string, status = 'APPROVED_WITH_COMMENTS', project = projectId) => {
    const out = await drawings.registerDrawing(companyId, project, ids.dc, {
      drawingNumber: number, drawingTitle: `Drawing ${number}`, revisionNumber: '00', workflowStatus: status, storageKey: storeFile(),
    } as never);
    return out.id;
  };
  const rev = async (drawingId: string) => (await sql`SELECT r.* FROM site_drawings d JOIN site_drawing_revisions r ON r.id = d.current_revision_id WHERE d.id = ${drawingId}`)[0];
  const cycleOf = async (revisionId: string) => (await sql`SELECT * FROM drawing_review_cycles WHERE revision_id = ${revisionId} ORDER BY created_at DESC LIMIT 1`)[0];
  const actionsOf = async (drawingId: string) => sql`SELECT * FROM drawing_comment_applicability WHERE drawing_id = ${drawingId} ORDER BY created_at`;
  const download = (who: Actor, revisionId: string, purpose: 'view' | 'download' = 'download') =>
    downloads.getAuthorizedDownloadUrl(companyId, projectId, who.id, revisionId, purpose, who.companyRole);

  describe('1-2. Upload, consultant A/B, submission and the SLA', () => {
    it('a new drawing enters Pending Engineering Review automatically; consultant status stays separate', async () => {
      const id = await register('YBV-SD-ST-0001');
      const r = await rev(id);
      expect(r.workflowStatus).toBe('APPROVED_WITH_COMMENTS');
      expect(r.m4ReleaseStatus).toBe('PENDING_REVIEW');
      expect((await cycleOf(r.id)).origin).toBe('upload');
    });

    it('a drawing the consultant has not approved is On Hold until the DC submits it as Code A', async () => {
      const id = await register('YBV-SD-ST-0002', 'UNDER_REVIEW');
      expect((await rev(id)).m4ReleaseStatus).toBe('ON_HOLD');
      sent.length = 0;
      const out = await edar.submit(DC, projectId, { drawingIds: [id], consultantCode: 'A', comments: [{ scope: 'drawing', text: 'Add top bars T16@150 at grid C.', discipline: 'Structural', pageRef: '1' }] });
      expect(out.commentRefs).toEqual(['CC-0001']);
      const r = await rev(id);
      expect(r.workflowStatus).toBe('APPROVED');
      expect(r.m4ReleaseStatus).toBe('PENDING_REVIEW');
      const c = await cycleOf(r.id);
      expect(c.submittedBy).toBe(ids.dc);
      const hours = (new Date(c.slaDueAt).getTime() - new Date(c.submittedAt).getTime()) / 3_600_000;
      expect(hours).toBeCloseTo(24, 5);
      expect((new Date(c.reminderDueAt).getTime() - new Date(c.submittedAt).getTime()) / 3_600_000).toBeCloseTo(12, 5);
      expect((new Date(c.escalationDueAt).getTime() - new Date(c.submittedAt).getTime()) / 3_600_000).toBeCloseTo(20, 5);
      // Reviewers notified at once, linked to the drawing; the DC is not notified of her own submission.
      expect(sent.filter((n) => n.type === 'edar_review_requested').map((n) => n.userId).sort()).toEqual([ids.arch, ids.tm].sort());
      expect(sent.every((n) => n.resourceId === id)).toBe(true);
    });

    it('Code B is recorded as approved with comments and never releases anything by itself', async () => {
      const id = await register('YBV-SD-ST-0003', 'UNDER_REVIEW');
      await edar.submit(DC, projectId, { drawingIds: [id], consultantCode: 'B' });
      const r = await rev(id);
      expect(r.workflowStatus).toBe('APPROVED_WITH_COMMENTS');
      expect(r.m4ReleaseStatus).toBe('PENDING_REVIEW');
      await expect(download(SITE, r.id)).rejects.toBeInstanceOf(ForbiddenException);
    });

    it('the A/B meanings are configurable per project', async () => {
      const s = await edar.updateSettings(TM, projectId, { codeALabel: 'A: No exceptions taken', codeBDescription: 'Proceed, incorporate comments' });
      expect(s).toMatchObject({ codeALabel: 'A: No exceptions taken', codeBDescription: 'Proceed, incorporate comments', slaHours: 24 });
      await expect(edar.updateSettings(DC, projectId, { slaHours: 48 })).rejects.toBeInstanceOf(ForbiddenException);
      await expect(edar.updateSettings(TM, projectId, { reminderHours: 30 })).rejects.toBeInstanceOf(BadRequestException);
    });
  });

  describe('3-6. Comments, package applicability, direct release', () => {
    let a: string; let b: string; let c: string;
    beforeAll(async () => {
      a = await register('YBV-SD-AR-0101'); b = await register('YBV-SD-AR-0102'); c = await register('YBV-SD-AR-0103');
    });

    it('a package comment is registered once and linked to every affected drawing', async () => {
      const out = await edar.submit(DC, projectId, {
        drawingIds: [a, b, c], consultantCode: 'B', packageLabel: 'AR partitions package',
        comments: [{ scope: 'package', text: 'Relocate partitions per consultant sketch SK-07.', discipline: 'Architectural' },
          { scope: 'drawing', drawingId: b, text: 'Door D12 swing reversed.' }],
      });
      expect(out.commentRefs).toHaveLength(2);
      const [pkg] = await sql`SELECT * FROM drawing_comments WHERE project_id = ${projectId} AND scope = 'package'`;
      expect(pkg).toMatchObject({ packageLabel: 'AR partitions package', appliesToEntirePackage: true });
      expect((await sql`SELECT count(*)::int AS n FROM drawing_comment_applicability WHERE comment_id = ${pkg.id}`)[0].n).toBe(3);
      expect((await actionsOf(b)).length).toBe(2);
    });

    it('a package comment is not resolved while any affected drawing is open, and blocks that drawing\'s release', async () => {
      const [pkg] = await sql`SELECT id FROM drawing_comments WHERE project_id = ${projectId} AND scope = 'package'`;
      const rows = await sql`SELECT id, drawing_id FROM drawing_comment_applicability WHERE comment_id = ${pkg.id}`;
      for (const r of rows.filter((x) => x.drawingId !== c)) await edar.closeNoChange(TM, projectId, r.id, 'Partition shown is already per SK-07.');
      const review = await edar.getDrawingReview(TM, projectId, a);
      const pc = review.comments.find((x) => x.scope === 'package')!;
      expect(pc).toMatchObject({ affectedCount: 3, closedCount: 2, resolved: false });
      await expect(edar.release(TM, projectId, c)).rejects.toBeInstanceOf(BadRequestException);
      // Drawing a has nothing else open: it can be released.
      await edar.release(TM, projectId, a);
      expect((await rev(a)).m4ReleaseStatus).toBe('RELEASED');
    });

    it('direct acceptance and release of a drawing with no actions; the record is immutable', async () => {
      const id = await register('YBV-SD-AR-0199');
      await edar.submit(DC, projectId, { drawingIds: [id], consultantCode: 'A' });
      const out = await edar.release(ARCH, projectId, id, 'Reviewed, no engineering action.');
      expect(out.m4ReleaseStatus).toBe('RELEASED');
      expect(out.activeRelease).toMatchObject({ releaseMode: 'direct', consultantStatus: 'APPROVED', reviewerName: 'Aya Architect', revisionNumber: '00' });
      expect(out.activeRelease!.releaseRef).toMatch(/^M4-ER-\d{5}$/);
      // The reviewer is whoever released it, even where the cycle never stored a name (releases made before it did).
      expect(out.cycle).toMatchObject({ responsibleReviewerId: ids.arch, responsibleReviewerName: 'Aya Architect' });
      await sql`UPDATE drawing_review_cycles SET responsible_reviewer_id = NULL, first_disposition_by = NULL, first_disposition_at = NULL WHERE drawing_id = ${id}`;
      expect((await edar.getDrawingReview(DC, projectId, id)).cycle).toMatchObject({ responsibleReviewerName: 'Aya Architect' });
      const r = await rev(id);
      await expect(sql`UPDATE drawing_release_records SET reviewer_name = 'X' WHERE revision_id = ${r.id}`).rejects.toThrow(/immutable/);
      await expect(sql`DELETE FROM drawing_release_records WHERE revision_id = ${r.id}`).rejects.toThrow(/cannot be deleted/);
      // Released drawings are downloadable by the Construction Team, with the GREEN stamp.
      const dl = await download(SITE, r.id);
      expect(dl.edarStamp).toBe('released');
      const bytes = objects.get(dl.url.replace('https://signed.test/', ''))!;
      const raw = pdfText(bytes);
      expect(raw).toContain(hex('REVIEWED & RELEASED'));
      expect(raw).toContain(hex(out.activeRelease!.releaseRef).slice(0, 10));
      expect(raw).not.toContain(hex('NOT RELEASED FOR CONSTRUCTION'));
      // The original consultant-approved PDF is untouched.
      expect(objects.get(r.storageKey)!.subarray(0, pdf.length).equals(pdf)).toBe(true);
    });
  });

  describe('Assigning a cover reviewer', () => {
    it('only the Technical Manager or super admin can; whoever then releases is the reviewer', async () => {
      const id = await register('YBV-SD-AR-0977');
      await edar.submit(DC, projectId, { drawingIds: [id], consultantCode: 'A' });
      await expect(edar.assignReviewer(ARCH, projectId, id, ids.arch)).rejects.toBeInstanceOf(ForbiddenException);
      await expect(edar.assignReviewer(TM, projectId, id, ids.site)).rejects.toBeInstanceOf(BadRequestException);
      const named = await edar.assignReviewer(TM, projectId, id, ids.arch);
      expect(named.cycle).toMatchObject({ responsibleReviewerName: 'Aya Architect' });
      const out = await edar.release(TM, projectId, id);
      expect(out.cycle!.responsibleReviewerId).not.toBe(ids.arch);
      await expect(edar.assignReviewer(TM, projectId, id, ids.arch)).rejects.toBeInstanceOf(ConflictException);
    });
  });

  describe('Bulk engineering decisions from the register', () => {
    it('releases many drawings at once, each checked on its own; one that cannot move never blocks the rest', async () => {
      const a = await register('YBV-SD-ST-0951');
      const b = await register('YBV-SD-ST-0952');
      const c = await register('YBV-SD-ST-0953', 'UNDER_REVIEW'); // consultant has not approved it
      await expect(edar.bulk(DC, projectId, [a, b], 'release')).rejects.toThrow();
      await expect(edar.bulk(TM, projectId, [a], 'hold')).rejects.toThrow(/reason/);
      const out = await edar.bulk(TM, projectId, [a, b, c], 'release');
      expect(out.done).toBe(2);
      expect(out.results.find((r) => r.drawingId === c)).toMatchObject({ ok: false });
      expect((await rev(a)).m4ReleaseStatus).toBe('RELEASED');
      expect((await rev(b)).m4ReleaseStatus).toBe('RELEASED');
      expect((await rev(c)).m4ReleaseStatus).not.toBe('RELEASED');
      const held = await edar.bulk(TM, projectId, [c], 'hold', 'Awaiting consultant');
      expect(held.done).toBe(1);
    });
  });

  describe('7-10. Assignment, evidence, independent verification, unauthorised release', () => {
    let id: string; let actionId: string;
    beforeAll(async () => {
      id = await register('YBV-SD-ME-0301');
      await edar.submit(DC, projectId, { drawingIds: [id], consultantCode: 'B', comments: [{ scope: 'drawing', text: 'Shift sleeve S-14 by 150 mm.', discipline: 'Mechanical' }] });
      actionId = (await actionsOf(id))[0].id;
    });

    it('assignment and reassignment never reset the SLA clock', async () => {
      const before = await cycleOf((await rev(id)).id);
      await edar.assign(TM, projectId, { applicabilityIds: [actionId], assignedTo: ids.eng, instructions: 'Coordinate with structure.', dueDate: '2026-12-28', requiresDrawingChange: true });
      await edar.assign(TM, projectId, { applicabilityIds: [actionId], assignedTo: ids.arch });
      await edar.assign(TM, projectId, { applicabilityIds: [actionId], assignedTo: ids.eng });
      const after = await cycleOf((await rev(id)).id);
      expect(new Date(after.slaDueAt).getTime()).toBe(new Date(before.slaDueAt).getTime());
      expect(after.firstDispositionAt).not.toBeNull();
      expect((await rev(id)).m4ReleaseStatus).toBe('UNDER_RECTIFICATION');
      const ev = await sql`SELECT action FROM drawing_review_events WHERE applicability_id = ${actionId} ORDER BY id`;
      expect(ev.map((e) => e.action)).toEqual(['action.assigned', 'action.reassigned', 'action.reassigned']);
      await expect(edar.assign(TM, projectId, { applicabilityIds: [actionId], assignedTo: ids.site })).rejects.toBeInstanceOf(BadRequestException);
    });

    it('a drawing change needs the revised drawing as evidence before verification', async () => {
      await expect(edar.respond(ENG, projectId, actionId, 'Sleeve moved.', true)).rejects.toBeInstanceOf(BadRequestException);
      const { storageKey } = await edar.getEvidenceUploadUrl(ENG, projectId, actionId, 'ME-0301-rev.pdf');
      objects.set(storageKey, pdf);
      const a = await edar.attachEvidence(ENG, projectId, actionId, { storageKey, filename: 'ME-0301-rev.pdf', kind: 'revised_drawing' });
      expect(a.evidence).toHaveLength(1);
      await expect(edar.attachEvidence(ENG, projectId, actionId, { storageKey: `${companyId}/documents/${otherProjectId}/x.pdf`, filename: 'x.pdf', kind: 'supporting' })).rejects.toBeInstanceOf(ForbiddenException);
      await expect(edar.respond(SITE, projectId, actionId, 'x', true)).rejects.toBeInstanceOf(ForbiddenException);
      const done = await edar.respond(ENG, projectId, actionId, 'Sleeve moved 150 mm, see revised sheet.', true);
      expect(done.status).toBe('PENDING_VERIFICATION');
      expect((await rev(id)).m4ReleaseStatus).toBe('PENDING_VERIFICATION');
    });

    it('the person who rectified cannot verify; an independent reviewer can; returns go back to the engineer', async () => {
      const ret = await edar.verify(TM, projectId, actionId, 'return', 'Show the new dimension on the section too.');
      expect(ret.status).toBe('ASSIGNED');
      await edar.respond(ENG, projectId, actionId, 'Dimension added to section B-B.', true);
      // A reviewer who rectified an action themselves can't verify it.
      await sql`UPDATE drawing_comment_applicability SET rectified_by = ${ids.tm} WHERE id = ${actionId}`;
      await expect(edar.verify(TM, projectId, actionId, 'accept')).rejects.toBeInstanceOf(ForbiddenException);
      await expect(sql`UPDATE drawing_comment_applicability SET verified_by = ${ids.tm}, status = 'VERIFIED' WHERE id = ${actionId}`).rejects.toThrow(/independent/);
      await sql`UPDATE drawing_comment_applicability SET rectified_by = ${ids.eng} WHERE id = ${actionId}`;
      const ok = await edar.verify(TM, projectId, actionId, 'accept', 'Checked against structure.');
      expect(ok).toMatchObject({ status: 'VERIFIED', verifiedByName: 'Tariq Manager' });
    });

    it('nobody but a responsible reviewer can release, and the database refuses a release written past the service', async () => {
      await expect(edar.release(DC, projectId, id)).rejects.toBeInstanceOf(ForbiddenException);
      await expect(edar.release(ENG, projectId, id)).rejects.toBeInstanceOf(ForbiddenException);
      await expect(edar.release(SITE, projectId, id)).rejects.toBeInstanceOf(ForbiddenException);
      await expect(edar.release(ADMIN, projectId, id)).rejects.toBeInstanceOf(ForbiddenException);
      const r = await rev(id);
      await expect(sql`UPDATE site_drawing_revisions SET m4_release_status = 'RELEASED' WHERE id = ${r.id}`).rejects.toThrow(/release record/);
      const out = await edar.release(TM, projectId, id);
      expect(out.activeRelease).toMatchObject({ releaseMode: 'after_actions' });
      expect(out.activeRelease!.verificationSummary).toEqual([expect.objectContaining({ status: 'VERIFIED', verifiedBy: 'Tariq Manager' })]);
    });

    it('a change that needs consultant/designer approval cannot be verified until that approval is recorded', async () => {
      const x = await register('YBV-SD-EL-0401');
      await edar.submit(DC, projectId, { drawingIds: [x], consultantCode: 'B', comments: [{ scope: 'drawing', text: 'Relocate DB-3; designer to confirm.' }] });
      const act = (await actionsOf(x))[0].id;
      await edar.assign(TM, projectId, { applicabilityIds: [act], assignedTo: ids.eng, requiresExternalApproval: true });
      await edar.respond(ENG, projectId, act, 'Relocated; RFI-112 raised to designer.', true);
      await expect(edar.verify(ARCH, projectId, act, 'accept')).rejects.toBeInstanceOf(BadRequestException);
      await expect(edar.setExternalApproval(ENG, projectId, act, 'OBTAINED')).rejects.toBeInstanceOf(BadRequestException);
      await edar.setExternalApproval(ENG, projectId, act, 'OBTAINED', 'RFI-112 response 26 Dec');
      expect((await edar.verify(ARCH, projectId, act, 'accept')).status).toBe('VERIFIED');
    });
  });

  describe('11-13. Distribution control on every route', () => {
    let id: string; let revisionId: string;
    beforeAll(async () => {
      id = await register('YBV-SD-ST-0501', 'APPROVED');
      revisionId = (await rev(id)).id;
    });

    it('the Construction Team cannot download an unreleased drawing; its view is only the AMBER copy, never the original', async () => {
      await expect(download(SITE, revisionId)).rejects.toThrow(/not been released for construction/);
      const view = await download(SITE, revisionId, 'view');
      expect(view.edarStamp).toBe('pending');
      const key = view.url.replace('https://signed.test/', '');
      expect(key).not.toBe((await rev(id)).storageKey);
      const raw = pdfText(objects.get(key)!);
      expect(raw).toContain(hex('NOT RELEASED FOR CONSTRUCTION'));
      expect(raw).not.toContain(hex('REVIEWED & RELEASED'));
      expect(raw).not.toContain(hex('APPROVED'));
    });

    it('engineering and document control keep their access: they view the original; only the existing download roles download, AMBER', async () => {
      expect((await download(ENG, revisionId, 'view')).url).toContain('/documents/'); // the original, for review
      expect((await download(DC, revisionId, 'view')).url).toContain('/documents/');
      expect((await download(TM, revisionId)).edarStamp).toBe('pending');
      expect((await download(ADMIN, revisionId)).edarStamp).toBe('pending');
      // Nobody gains a download right: the Engineering Team and Document Control could not download before, and still cannot.
      await expect(download(ENG, revisionId)).rejects.toBeInstanceOf(ForbiddenException);
      await expect(download(DC, revisionId)).rejects.toBeInstanceOf(ForbiddenException);
      // The server now refuses roles the web never offered a download to (previously only hidden in the web).
      await expect(download(actor(randomUUID(), 'pmc_project_manager'), revisionId)).rejects.toBeInstanceOf(ForbiddenException);
      expect((await download(actor(randomUUID(), 'pmc_project_manager'), revisionId, 'view')).edarStamp).toBe('pending');
    });

    it('bulk ZIP, offline packages and share links apply the same gate', async () => {
      await expect(downloads.bulkDownloadCurrent(companyId, projectId, ids.site, [id], 'project_engineer')).rejects.toThrow(/Nothing could be downloaded/);
      await expect(offline.startOfflinePackage(companyId, ids.site, projectId, revisionId, 'project_engineer')).rejects.toBeInstanceOf(ForbiddenException);
      await expect(qr.create(SITE, { entityType: 'site_drawing', entityId: id, projectId, accessMode: 'members' } as never)).rejects.toBeInstanceOf(ForbiddenException);
      // A link made by a manager (or before EDAR) still serves only the AMBER copy while unreleased.
      const link = await qr.create(ADMIN, { entityType: 'site_drawing', entityId: id, projectId, accessMode: 'public', expiresInDays: 7 } as never);
      const info = await qr.open(link.token, null);
      expect(info).toMatchObject({ requiresLogin: false, info: expect.objectContaining({ releasedForConstruction: false, m4ReleaseStatus: 'PENDING_REVIEW' }) });
      const f1 = await qr.file(link.token, null);
      expect(pdfText(f1.bytes!)).toContain(hex('NOT RELEASED FOR CONSTRUCTION'));
      await edar.submit(DC, projectId, { drawingIds: [id], consultantCode: 'A' });
      await edar.release(TM, projectId, id);
      const f2 = await qr.file(link.token, SITE);
      const raw = pdfText(f2.bytes!);
      expect(raw).toContain(hex('REVIEWED & RELEASED'));
      expect(raw).not.toContain(hex('NOT RELEASED FOR CONSTRUCTION'));
      const zip = await downloads.bulkDownloadCurrent(companyId, projectId, ids.site, [id], 'project_engineer');
      expect(zip.included).toBe(1);
    });
  });

  describe('14. SLA reminders and escalations', () => {
    it('sends reminder, escalation and overdue once each, and stops after the first disposition', async () => {
      const id = await register('YBV-SD-ST-0601');
      await edar.submit(DC, projectId, { drawingIds: [id], consultantCode: 'A' });
      const r = await rev(id);
      const c = await cycleOf(r.id);
      const at = (h: number) => new Date(new Date(c.submittedAt).getTime() + h * 3_600_000 + 60_000);
      sent.length = 0;
      expect(await sla.runOnce(at(1))).toBe(0);
      const mine = (type: string) => sent.filter((n) => n.type === type && n.resourceId === id);
      await sla.runOnce(at(12));
      expect(mine('edar_review_reminder').length).toBeGreaterThan(0);
      await sla.runOnce(at(12));
      expect(mine('edar_review_reminder').map((n) => n.userId).sort()).toEqual([ids.arch, ids.tm].sort()); // once each
      expect(mine('edar_review_escalation')).toHaveLength(0);
      await sla.runOnce(at(20));
      expect(mine('edar_review_escalation').some((n) => n.userId === ids.tm)).toBe(true);
      await sla.runOnce(at(24));
      expect(mine('edar_review_overdue').map((n) => n.userId)).toContain(ids.dc);
      const n = sent.filter((x) => x.resourceId === id).length;
      await sla.runOnce(at(30));
      expect(sent.filter((x) => x.resourceId === id).length).toBe(n);
      // A second drawing gets no reminder once a reviewer has acted.
      const id2 = await register('YBV-SD-ST-0602');
      await edar.submit(DC, projectId, { drawingIds: [id2], consultantCode: 'A' });
      await edar.hold(TM, projectId, id2, 'Waiting for the consultant to clarify note 4.', 'Is note 4 a typo?');
      const c2 = await cycleOf((await rev(id2)).id);
      sent.length = 0;
      await sla.runOnce(new Date(new Date(c2.submittedAt).getTime() + 25 * 3_600_000));
      expect(sent.filter((x) => x.resourceId === id2)).toHaveLength(0);
      expect((await rev(id2)).m4ReleaseStatus).toBe('ON_HOLD');
      await edar.resume(TM, projectId, id2);
      expect((await rev(id2)).m4ReleaseStatus).toBe('UNDER_REVIEW');
    });
  });

  describe('15-16. New revisions, supersession, consultant status changes', () => {
    it('a new revision invalidates the previous release and starts a new cycle; other drawings are untouched', async () => {
      const id = await register('YBV-SD-ST-0701', 'APPROVED');
      const other = await register('YBV-SD-ST-0702', 'APPROVED');
      await edar.release(TM, projectId, id);
      await edar.release(TM, projectId, other);
      const oldRev = await rev(id);
      await drawings.addRevision(companyId, projectId, id, ids.dc, { revisionNumber: '01', workflowStatus: 'APPROVED', storageKey: storeFile() } as never);
      const newRev = await rev(id);
      expect(newRev.id).not.toBe(oldRev.id);
      expect(newRev.m4ReleaseStatus).toBe('REVIEW_REQUIRED');
      const [old] = await sql`SELECT * FROM drawing_release_records WHERE revision_id = ${oldRev.id}`;
      expect(old.invalidatedAt).not.toBeNull();
      expect(old.invalidatedByRevisionId).toBe(newRev.id);
      const [oldNow] = await sql`SELECT is_superseded, m4_release_status FROM site_drawing_revisions WHERE id = ${oldRev.id}`;
      expect(oldNow).toMatchObject({ isSuperseded: true, m4ReleaseStatus: null });
      await expect(download(SITE, oldRev.id)).rejects.toBeInstanceOf(ForbiddenException);
      await expect(download(SITE, newRev.id)).rejects.toBeInstanceOf(ForbiddenException);
      expect((await rev(other)).m4ReleaseStatus).toBe('RELEASED');
    });

    it('a consultant status change on a released drawing withdraws the release (On Hold when no longer A/B)', async () => {
      const id = await register('YBV-SD-ST-0801', 'APPROVED');
      await edar.release(TM, projectId, id);
      const r = await rev(id);
      await drawings.setWorkflowStatus(companyId, projectId, id, r.id, 'REVISE_RESUBMIT', ids.dc);
      expect((await rev(id)).m4ReleaseStatus).toBe('ON_HOLD');
      expect((await sql`SELECT invalidated_at FROM drawing_release_records WHERE revision_id = ${r.id}`)[0].invalidatedAt).not.toBeNull();
      await drawings.setWorkflowStatus(companyId, projectId, id, r.id, 'APPROVED', ids.dc);
      expect((await rev(id)).m4ReleaseStatus).toBe('PENDING_REVIEW');
      await expect(download(SITE, r.id)).rejects.toBeInstanceOf(ForbiddenException);
    });

    it('a released drawing can be reopened; the release stays on record, invalidated', async () => {
      const id = await register('YBV-SD-ST-0901', 'APPROVED');
      await edar.release(TM, projectId, id);
      await expect(edar.registerComments(DC, projectId, [{ scope: 'drawing', drawingId: id, text: 'Late comment.' }])).rejects.toBeInstanceOf(ConflictException);
      const out = await edar.reopen(TM, projectId, id, 'Late consultant comment received.');
      expect(out.m4ReleaseStatus).toBe('PENDING_REVIEW');
      expect(out.releases[0].invalidatedReason).toMatch(/withdrawn/);
      const reg = await edar.registerComments(DC, projectId, [{ scope: 'drawing', drawingId: id, text: 'Late comment.' }]);
      expect(reg.commentRefs).toHaveLength(1);
    });
  });

  describe('17-19. Backfill of existing drawings, idempotency, identity', () => {
    it('every existing current Site Drawing gets a release state; consultant Approved never becomes Released', async () => {
      // Drawings that existed before migration 137: inserted with the EDAR triggers off.
      await sql`SET session_replication_role = replica`;
      const mk = async (num: string, status: string, project: string) => {
        const [dw] = await sql`INSERT INTO site_drawings (company_id, project_id, drawing_number, drawing_title, source_file_id, current_workflow_status)
          VALUES (${companyId}, ${project}, ${num}, ${num}, ${randomUUID()}, ${status}::site_drawing_workflow_status_enum) RETURNING id`;
        const [rv] = await sql`INSERT INTO site_drawing_revisions (company_id, project_id, drawing_id, revision_number, workflow_status, storage_key)
          VALUES (${companyId}, ${project}, ${dw.id}, '00', ${status}::site_drawing_workflow_status_enum, ${storeFile()}) RETURNING id`;
        await sql`UPDATE site_drawings SET current_revision_id = ${rv.id} WHERE id = ${dw.id}`;
        return rv.id as string;
      };
      const legacyA = await mk('DIVE-SD-CW-0001', 'APPROVED', otherProjectId);
      const legacyB = await mk('DIVE-SD-CW-0002', 'APPROVED_WITH_COMMENTS', otherProjectId);
      const legacyC = await mk('DIVE-SD-CW-0003', 'REVISE_RESUBMIT', otherProjectId);
      const legacyAfc = await mk('DIVE-SD-CW-0004', 'APPROVED_FOR_CONSTRUCTION', otherProjectId);
      await sql`SET session_replication_role = origin`;
      expect((await sql`SELECT count(*)::int AS n FROM site_drawing_revisions WHERE id = ANY(${[legacyA, legacyB, legacyC, legacyAfc]}::uuid[]) AND m4_release_status IS NULL`)[0].n).toBe(4);

      const [{ report }] = await sql`SELECT edar_backfill() AS report`;
      const dive = (report.projects as { projectName: string; pendingEngineeringReview: number; onHoldAwaitingConsultant: number; released: number }[]).find((p) => p.projectName === 'Dive')!;
      expect(dive).toMatchObject({ pendingEngineeringReview: 3, onHoldAwaitingConsultant: 1, released: 0 });
      expect(report.historicReleasesRetained).toBe(0);
      const st = await sql`SELECT id, m4_release_status FROM site_drawing_revisions WHERE id = ANY(${[legacyA, legacyB, legacyC, legacyAfc]}::uuid[])`;
      expect(Object.fromEntries(st.map((x) => [x.id, x.m4ReleaseStatus]))).toEqual({ [legacyA]: 'PENDING_REVIEW', [legacyB]: 'PENDING_REVIEW', [legacyC]: 'ON_HOLD', [legacyAfc]: 'PENDING_REVIEW' });
      const cyc = await sql`SELECT origin, sla_due_at FROM drawing_review_cycles WHERE revision_id = ${legacyA}`;
      expect(cyc).toEqual([{ origin: 'backfill', slaDueAt: null }]); // no SLA clock: never chased
      // Legacy Code A ("approved for construction") is NOT downloadable by the Construction Team.
      await expect(downloads.getAuthorizedDownloadUrl(companyId, otherProjectId, ids.site, legacyAfc, 'download', 'project_engineer')).rejects.toBeInstanceOf(ForbiddenException);
      // Existing drawings take comments without any re-upload.
      const dw = (await sql`SELECT drawing_id FROM site_drawing_revisions WHERE id = ${legacyB}`)[0].drawingId;
      expect((await edar.registerComments(DC, otherProjectId, [{ scope: 'drawing', drawingId: dw, text: 'Existing comment from the consultant stamp.' }])).commentRefs).toHaveLength(1);
    });

    it('is idempotent: running it again creates nothing new and never touches a released drawing', async () => {
      const before = (await sql`SELECT count(*)::int AS n FROM drawing_review_cycles WHERE company_id = ${companyId}`)[0].n;
      const released = (await sql`SELECT count(*)::int AS n FROM site_drawing_revisions WHERE company_id = ${companyId} AND m4_release_status = 'RELEASED'`)[0].n;
      expect(released).toBeGreaterThan(0);
      await sql`SELECT edar_backfill()`;
      await sql`SELECT edar_backfill()`;
      expect((await sql`SELECT count(*)::int AS n FROM drawing_review_cycles WHERE company_id = ${companyId}`)[0].n).toBe(before);
      expect((await sql`SELECT count(*)::int AS n FROM site_drawing_revisions WHERE company_id = ${companyId} AND m4_release_status = 'RELEASED'`)[0].n).toBe(released);
    });

    it('keeps the document identity rule: Project + Number, case- and space-insensitive', async () => {
      const id = await register('YBV-SD-ID-0001', 'APPROVED');
      const again = await drawings.registerDrawing(companyId, projectId, ids.dc, {
        drawingNumber: '  ybv-sd-id-0001 ', drawingTitle: 'x', revisionNumber: '01', workflowStatus: 'APPROVED', storageKey: storeFile(),
      } as never);
      expect(again.id).toBe(id);
      expect((await sql`SELECT count(*)::int AS n FROM site_drawings WHERE project_id = ${projectId} AND site_drawing_number_key(drawing_number) = site_drawing_number_key('YBV-SD-ID-0001')`)[0].n).toBe(1);
    });

    it('other document categories are unaffected by EDAR', async () => {
      const [{ n }] = await sql`SELECT count(*)::int AS n FROM site_drawing_revisions r JOIN site_drawings d ON d.id = r.drawing_id WHERE d.document_category <> 'SITE_DRAWING' AND r.m4_release_status IS NOT NULL`;
      expect(n).toBe(0);
    });
  });

  describe('Dashboard and register', () => {
    it('counts pending, overdue, open actions, verification, on hold, released and by discipline; the register filters', async () => {
      const dash = await edar.dashboard(TM, projectId);
      expect(dash.released).toBeGreaterThan(0);
      expect(dash.pendingReview).toBeGreaterThan(0);
      expect(dash.byDiscipline.length).toBeGreaterThan(0);
      const list = await drawings.listDrawings(companyId, projectId, { edar: 'released', perPage: 200 });
      expect(list.data.length).toBe(dash.released);
      expect(list.data.every((x) => x.edar?.m4ReleaseStatus === 'RELEASED' && x.edar.releaseRef)).toBe(true);
      const pending = await drawings.listDrawings(companyId, projectId, { edar: 'pending', perPage: 200 });
      expect(pending.data.every((x) => ['PENDING_REVIEW', 'REVIEW_REQUIRED', 'UNDER_REVIEW'].includes(x.edar!.m4ReleaseStatus!))).toBe(true);
      const rec = await edar.reconciliation(ADMIN);
      expect(rec.projects.every((p) => p.releasesWithoutRecord === 0 && p.withoutStatus === 0)).toBe(true);
    });
  });
});
