/* eslint-disable @typescript-eslint/no-explicit-any -- test doubles stand in for the database client and services */
import type { Actor } from '@engineeringos/types';
import { BadRequestException, ForbiddenException, GoneException, NotFoundException } from '@nestjs/common';
import { PDFDocument } from 'pdf-lib';
import { QrLinksService } from './qr-links.service';
import { buildEdarStampedCopy } from '../site-drawings/edar/edar-stamp';
import { edarStamp } from '@engineeringos/types';
import { generateToken, hashToken } from './qr-link-token';

const COMPANY = 'c0000000-0000-0000-0000-000000000001';
const OTHER_COMPANY = 'c0000000-0000-0000-0000-000000000002';
const USER: Actor = { id: 'u0000000-0000-0000-0000-000000000001', companyId: COMPANY, companyRole: 'engineer' as Actor['companyRole'] };
const MANAGER: Actor = { ...USER, companyRole: 'company_admin' };

function make(link?: Record<string, unknown>, opts: { drawing?: unknown; revisionFile?: Buffer } = {}) {
  const calls: string[] = [];
  // A tagged-template stand-in for the postgres client that records which statement ran.
  const sql: any = (strings: TemplateStringsArray) => { calls.push(strings.join('?').replace(/\s+/g, ' ').trim()); return Promise.resolve([]); };
  sql.json = (v: unknown) => v;
  const db: any = {
    withSystemBypass: jest.fn(async () => (link ? [link] : [])),
    withTenant: jest.fn(async (_c: string, fn: (s: unknown) => unknown) => fn(sql)),
  };
  const access: any = { hasAllProjectsAccess: (r: string) => r === 'company_admin', canAccessProject: jest.fn(async () => true) };
  const storage: any = { download: jest.fn(async () => opts.revisionFile), getDownloadUrl: jest.fn(async () => 'https://signed.example/x') };
  // EDAR copies of a Site Drawing come from the drawings service; here it stamps the stored bytes for real (amber unless released).
  const drawings: any = {
    getDrawing: jest.fn(async () => opts.drawing ?? null), getAuthorizedDownloadUrl: jest.fn(),
    buildEdarCopy: jest.fn(async (_c: string, _p: string, rev: { revisionNumber: string; m4ReleaseStatus?: string }) => ({
      key: 'derived/x.pdf', kind: rev.m4ReleaseStatus === 'RELEASED' ? 'released' : 'pending',
      bytes: await buildEdarStampedCopy(opts.revisionFile as Buffer, edarStamp(null, rev.revisionNumber)),
    })),
  };
  // The same double stands in for SiteDrawingsService (getDrawing) and SiteDrawingDownloadsService (buildEdarCopy, getAuthorizedDownloadUrl).
  return { svc: new QrLinksService(db, access, storage, drawings, drawings), db, access, storage, drawings, calls };
}

const base = (over: Record<string, unknown> = {}) => ({
  id: 'l0000000-0000-0000-0000-000000000001', companyId: COMPANY, entityType: 'library_document', entityId: 'd0000000-0000-0000-0000-000000000001',
  projectId: null, revisionId: null, accessMode: 'public', label: null, expiresAt: null, revokedAt: null, createdBy: USER.id, ...over,
});

describe('QrLinksService access rules', () => {
  it('404s a token of the wrong shape without touching the database', async () => {
    const { svc, db } = make();
    await expect(svc.open('nope', null)).rejects.toBeInstanceOf(NotFoundException);
    expect(db.withSystemBypass).not.toHaveBeenCalled();
  });

  it('404s an unknown token and looks links up by hash only', async () => {
    const { svc, db } = make(undefined);
    const token = generateToken();
    await expect(svc.open(token, null)).rejects.toBeInstanceOf(NotFoundException);
    expect(db.withSystemBypass).toHaveBeenCalledTimes(1);
  });

  it('returns 410 for a revoked or expired link, even for a signed-in viewer', async () => {
    const token = generateToken();
    await expect(make(base({ revokedAt: new Date() })).svc.open(token, USER)).rejects.toBeInstanceOf(GoneException);
    await expect(make(base({ expiresAt: new Date(Date.now() - 1000) })).svc.open(token, null)).rejects.toBeInstanceOf(GoneException);
  });

  it('tells an anonymous visitor only that a members-only link needs a sign-in', async () => {
    const { svc, drawings } = make(base({ accessMode: 'members' }));
    expect(await svc.open(generateToken(), null)).toEqual({ requiresLogin: true });
    expect(drawings.getDrawing).not.toHaveBeenCalled();
    await expect(svc.file(generateToken(), null)).rejects.toBeInstanceOf(ForbiddenException);
  });

  it('does not let a signed-in user of another company open the link', async () => {
    const { svc } = make(base({ accessMode: 'members' }));
    await expect(svc.open(generateToken(), { ...USER, companyId: OTHER_COMPANY })).rejects.toBeInstanceOf(NotFoundException);
  });
});

describe('QrLinksService create', () => {
  it('lets only managers make a public link, and requires an expiry', async () => {
    const dto = { entityType: 'library_document', entityId: base().entityId, accessMode: 'public', expiresInDays: 7 } as const;
    await expect(make().svc.create(USER, dto)).rejects.toBeInstanceOf(ForbiddenException);
    await expect(make().svc.create(MANAGER, { ...dto, expiresInDays: undefined })).rejects.toBeInstanceOf(BadRequestException);
  });

  it('needs a project for a drawing and checks project access', async () => {
    const dto = { entityType: 'site_drawing', entityId: base().entityId, accessMode: 'members' } as const;
    await expect(make().svc.create(USER, dto)).rejects.toBeInstanceOf(BadRequestException);
    const m = make();
    m.access.canAccessProject.mockResolvedValueOnce(false);
    await expect(m.svc.create(USER, { ...dto, projectId: 'p0000000-0000-0000-0000-000000000001' })).rejects.toBeInstanceOf(ForbiddenException);
  });

  it('stores only the hash of the token it returns, once', async () => {
    const m = make();
    // Make the library check and document lookup succeed, and capture the INSERT parameters.
    const inserts: unknown[][] = [];
    m.db.withTenant.mockImplementation(async (_c: string, fn: (s: unknown) => unknown) => {
      const sql: any = (strings: TemplateStringsArray, ...vals: unknown[]) => {
        const text = strings.join('?');
        if (/INSERT INTO qr_share_links/.test(text)) { inserts.push(vals); return Promise.resolve([{ id: 'new', createdAt: new Date() }]); }
        if (/FROM project_members/.test(text)) return Promise.resolve([{ member: true }]);
        if (/FROM library_documents/.test(text)) return Promise.resolve([{ title: 'Spec' }]);
        return Promise.resolve([]);
      };
      sql.json = (v: unknown) => v;
      return fn(sql);
    });
    const out = await m.svc.create(USER, { entityType: 'library_document', entityId: base().entityId, accessMode: 'members' });
    expect(out.token).toMatch(/^[A-Za-z0-9_-]{32}$/);
    expect(out.path).toBe(`/q/${out.token}`);
    expect(inserts).toHaveLength(1);
    expect(inserts[0]).toContain(hashToken(out.token));
    expect(inserts[0]).not.toContain(out.token);
  });
});

describe('QrLinksService drawing files', () => {
  const pdf = async () => { const d = await PDFDocument.create(); d.addPage([842, 595]); return Buffer.from(await d.save()); };
  const drawing = (rev: Record<string, unknown>) => ({
    drawingNumber: 'A-101', drawingTitle: 'Level 1 plan',
    currentRevision: { id: 'r2', revisionNumber: 'B', workflowStatus: 'APPROVED', documentClassification: 'CONSTRUCTION', storageKey: 'k/a.pdf', issueDate: '2026-12-01', ...rev },
  });
  const link = () => base({ entityType: 'site_drawing', projectId: 'p0000000-0000-0000-0000-000000000001', revisionId: 'r1', accessMode: 'members' });

  it('serves the controlled (EDAR) copy of the CURRENT revision, says it is not released, and flags an out-of-date link', async () => {
    const original = await pdf();
    const m = make(link(), { drawing: drawing({}), revisionFile: original });
    const info = await m.svc.open(generateToken(), USER);
    expect(info).toMatchObject({ requiresLogin: false, info: { revision: 'B', outOfDate: true, statusLabel: 'Code A: Approved', drawingNumber: 'A-101' } });
    const file = await m.svc.file(generateToken(), USER);
    expect(file.kind).toBe('bytes');
    expect(file.fileName).toBe('A-101_RevB.pdf');
    expect(file.bytes!.equals(original)).toBe(false);
    expect(m.drawings.buildEdarCopy).toHaveBeenCalled();
    expect((info as { info: { releasedForConstruction?: boolean } }).info.releasedForConstruction).toBe(false);
  });

  it('never falls back to the unstamped original when stamping fails', async () => {
    const m = make(link(), { drawing: drawing({}), revisionFile: Buffer.from('corrupt') });
    await expect(m.svc.file(generateToken(), USER)).rejects.toThrow(/stamped copy/);
  });

  it('404s when the drawing has no current revision', async () => {
    const m = make(link(), { drawing: { drawingNumber: 'A-1', drawingTitle: 't', currentRevision: null } });
    await expect(m.svc.open(generateToken(), USER)).rejects.toBeInstanceOf(NotFoundException);
  });
});
