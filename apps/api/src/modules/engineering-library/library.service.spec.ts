/* eslint-disable @typescript-eslint/no-explicit-any -- test doubles stand in for DatabaseService/StorageService/ExecutionContext */
import { BadRequestException, ForbiddenException, NotFoundException } from '@nestjs/common';
import { PATH_METADATA, METHOD_METADATA } from '@nestjs/common/constants';
import { RequestMethod } from '@nestjs/common';
import { LibraryService } from './library.service';
import { LibraryController } from './library.controller';
import { UpdateLibraryDocumentDto } from './dto/library.dto';
import { PLATFORM_OWNER_ONLY_KEY } from '../../common/platform-owner/platform-owner.guard';
import { makeFakeDb, FakeRule } from '../../test-utils/fake-db';

const CO = '11111111-1111-4111-8111-111111111111';
const ME = '22222222-2222-4222-8222-222222222222';
const DOC = '33333333-3333-4333-8333-333333333333';
const U = { id: ME, email: 'eng@example.test', companyId: CO, companyRole: 'project_manager', firstName: 'Eng', lastName: 'One' } as any;
const INCOMING = `${CO}/library-incoming/${ME}/44444444-4444-4444-8444-444444444444.pdf`;

function build(opts: { member?: boolean; allProjects?: boolean; size?: number | null; extraRules?: FakeRule[] } = {}) {
  const rules: FakeRule[] = [
    ...(opts.extraRules ?? []),
    { match: /FROM project_members/, result: [{ member: opts.member ?? true }] },
    { match: /INSERT INTO library_documents/, result: [{ id: DOC, title: 'T', currentVersion: 1 }] },
    { match: /SELECT \* FROM library_documents/, result: [{ id: DOC, title: 'Old', storageKey: `${CO}/library/x.pdf`, originalFilename: 'a.pdf', currentVersion: 1, deletedAt: null }] },
  ];
  const { db, calls } = makeFakeDb(rules);
  const storage = {
    getUploadUrl: jest.fn().mockResolvedValue({ uploadUrl: 'https://r2/put', storageKey: 'k' }),
    getObjectSize: jest.fn().mockResolvedValue(opts.size === undefined ? 1000 : opts.size),
    copy: jest.fn().mockResolvedValue(undefined), deleteIfExists: jest.fn().mockResolvedValue(undefined), delete: jest.fn().mockResolvedValue(undefined),
    getDownloadUrl: jest.fn().mockResolvedValue('https://r2/get'),
  };
  const access = { hasAllProjectsAccess: () => opts.allProjects ?? false };
  const svc = new LibraryService(db, storage as any, { get: () => undefined } as any, access as any);
  return { svc, calls, storage };
}
const auditActions = (calls: any[]) => calls.filter((c) => /INSERT INTO audit_log/.test(c.text)).map((c) => c.values[4]);

describe('Engineering Library: team member capabilities', () => {
  it('can obtain an upload URL for an allowed type; key is in a temporary, company+user-scoped namespace', async () => {
    const { svc, storage } = build();
    const r = await svc.getUploadUrl(U, { filename: 'Eurocode 2.pdf', contentType: 'application/pdf' });
    expect(r.uploadUrl).toBe('https://r2/put');
    expect(storage.getUploadUrl.mock.calls[0][0]).toMatch(new RegExp(`^${CO}/library-incoming/${ME}/[0-9a-f-]{36}\\.pdf$`));
  });
  it.each(['setup.exe', 'run.sh', 'x.bat', 'page.html', 'a.js', 'noext'])('refuses executable/script/unknown type %s', async (f) => {
    await expect(build().svc.getUploadUrl(U, { filename: f })).rejects.toThrow(BadRequestException);
  });
  it('refuses an oversize declared upload', async () => {
    await expect(build().svc.getUploadUrl(U, { filename: 'a.pdf', declaredSizeBytes: 10 * 1024 ** 3 })).rejects.toThrow(/limit/);
  });

  it('can register an upload: verifies size, promotes to a final key, removes the temp object, writes v1 and an audit row', async () => {
    const { svc, storage, calls } = build();
    await svc.register(U, { storageKey: INCOMING, originalFilename: 'Eurocode 2.pdf', title: 'Eurocode 2', tags: ['Concrete', 'concrete'] });
    expect(storage.copy).toHaveBeenCalledTimes(1);
    const finalKey = storage.copy.mock.calls[0][1] as string;
    expect(finalKey).toMatch(new RegExp(`^${CO}/library/[0-9a-f-]{36}\\.pdf$`));
    expect(storage.deleteIfExists).toHaveBeenCalledWith(INCOMING); // the browser's upload URL no longer points at anything live
    expect(calls.some((c) => /INSERT INTO library_document_versions/.test(c.text))).toBe(true);
    expect(auditActions(calls)).toContain('library.uploaded');
    const ins = calls.find((c) => /INSERT INTO library_documents/.test(c.text))!;
    expect(ins.values).toContainEqual(['concrete']); // tags de-duplicated and lower-cased
  });
  it("rejects another user's or another company's temporary key (IDOR)", async () => {
    const { svc, storage } = build();
    const other = `${CO}/library-incoming/99999999-9999-4999-8999-999999999999/44444444-4444-4444-8444-444444444444.pdf`;
    const foreign = `55555555-5555-4555-8555-555555555555/library-incoming/${ME}/44444444-4444-4444-8444-444444444444.pdf`;
    for (const k of [other, foreign, `${CO}/library/44444444-4444-4444-8444-444444444444.pdf`, '../x.pdf', INCOMING.replace('.pdf', '.pdf/../..')]) {
      await expect(svc.register(U, { storageKey: k, originalFilename: 'a.pdf', title: 't' })).rejects.toThrow(ForbiddenException);
    }
    expect(storage.copy).not.toHaveBeenCalled();
    expect(storage.deleteIfExists).not.toHaveBeenCalled(); // a failed ownership check never touches storage
  });
  it('rejects and removes an upload whose real size exceeds the limit; rejects a missing object', async () => {
    const big = build({ size: 10 * 1024 ** 3 });
    await expect(big.svc.register(U, { storageKey: INCOMING, originalFilename: 'a.pdf', title: 't' })).rejects.toThrow(/exceeds/);
    expect(big.storage.deleteIfExists).toHaveBeenCalledWith(INCOMING);
    await expect(build({ size: null }).svc.register(U, { storageKey: INCOMING, originalFilename: 'a.pdf', title: 't' })).rejects.toThrow(/not found/);
  });
  it('cleans up its own promoted copy if the database insert fails', async () => {
    const { svc, storage } = build({ extraRules: [{ match: /INSERT INTO library_documents/, result: () => { throw new Error('db'); } }] });
    await expect(svc.register(U, { storageKey: INCOMING, originalFilename: 'a.pdf', title: 't' })).rejects.toThrow('db');
    expect(storage.deleteIfExists).toHaveBeenCalledWith(storage.copy.mock.calls[0][1]);
  });

  it('can download: short-lived attachment URL, audited', async () => {
    const { svc, storage, calls } = build();
    const r = await svc.downloadUrl(U, DOC);
    expect(r).toMatchObject({ url: 'https://r2/get', expiresInSeconds: 120, filename: 'a.pdf' });
    expect(storage.getDownloadUrl).toHaveBeenCalledWith(`${CO}/library/x.pdf`, 'a.pdf', 120);
    expect(auditActions(calls)).toContain('library.downloaded');
  });
  it('detail response never exposes the storage key', async () => {
    const { svc } = build();
    expect(await svc.get(U, DOC)).not.toHaveProperty('storageKey');
  });

  it('can rename: metadata-only UPDATE that cannot touch file columns; audited as library.renamed with before/after', async () => {
    const { svc, calls, storage } = build();
    await svc.updateMetadata(U, DOC, { title: 'New name' });
    const upd = calls.find((c) => /UPDATE library_documents SET/.test(c.text))!;
    for (const forbidden of ['storage_key', 'size_bytes', 'original_filename', 'uploaded_by', 'current_version', 'company_id =  ']) {
      expect(upd.text.split('WHERE')[0]).not.toContain(forbidden);
    }
    expect(storage.copy).not.toHaveBeenCalled(); expect(storage.delete).not.toHaveBeenCalled();
    expect(auditActions(calls)).toContain('library.renamed');
    expect(JSON.stringify(calls.find((c) => /INSERT INTO audit_log/.test(c.text))!.values)).toContain('Old');
  });
});

describe('Engineering Library: who is in the team', () => {
  it('allows an all-projects management role without a membership query', async () => {
    const { svc, calls } = build({ allProjects: true, member: false });
    await expect(svc.assertTeamMember(U)).resolves.toBeUndefined();
    expect(calls).toHaveLength(0);
  });
  it('denies a user who is on no project or only an external subcontractor (query excludes role subcontractor)', async () => {
    const { svc, calls } = build({ member: false });
    await expect(svc.list(U, {}, false)).rejects.toThrow(ForbiddenException);
    expect(calls[0].text).toContain("role <> 'subcontractor'");
  });
  it('every read/write path checks team membership first', async () => {
    const { svc } = build({ member: false });
    const calls = [() => svc.get(U, DOC), () => svc.downloadUrl(U, DOC), () => svc.updateMetadata(U, DOC, { title: 'x' }),
      () => svc.register(U, { storageKey: INCOMING, originalFilename: 'a.pdf', title: 't' }), () => svc.getUploadUrl(U, { filename: 'a.pdf' }),
      () => svc.usage(U), () => svc.history(U, DOC)];
    for (const call of calls) await expect(call()).rejects.toThrow(ForbiddenException);
  });
  it('queries are always constrained to the caller company (and RLS applies on top)', async () => {
    const { svc, calls } = build();
    await svc.list(U, { search: 'beam' }, false);
    const q = calls.find((c) => /FROM library_documents d/.test(c.text))!;
    expect(q.scope).toBe('tenant'); expect(q.values).toContain(CO);
    await expect(build({ extraRules: [{ match: /SELECT \* FROM library_documents/, result: [] }] }).svc.get(U, DOC)).rejects.toThrow(NotFoundException);
  });
});

describe('Engineering Library: destructive and overwrite capabilities are owner-only at the route level', () => {
  const proto = LibraryController.prototype as any;
  const routes = Object.getOwnPropertyNames(proto).filter((n) => n !== 'constructor').map((name) => ({
    name, method: Reflect.getMetadata(METHOD_METADATA, proto[name]) as number, path: Reflect.getMetadata(PATH_METADATA, proto[name]) as string,
    owner: Reflect.getMetadata(PLATFORM_OWNER_ONLY_KEY, proto[name]),
  }));
  it('delete, restore, permanent erase, new version and category creation require the Platform Owner (403 for everyone else)', () => {
    for (const n of ['remove', 'restore', 'erase', 'addVersion', 'createCategory']) expect(routes.find((r) => r.name === n)!.owner).toBe('forbidden');
  });
  it('team routes are not owner-gated; there is no PUT and no DELETE reachable without the owner decorator', () => {
    for (const n of ['categories', 'uploadUrl', 'register', 'list', 'get', 'download', 'update', 'usage']) expect(routes.find((r) => r.name === n)!.owner).toBeUndefined();
    expect(routes.filter((r) => r.method === RequestMethod.PUT)).toHaveLength(0);
    for (const r of routes.filter((r) => r.method === RequestMethod.DELETE)) expect(r.owner).toBe('forbidden');
  });
  it('the only route that can alter an existing document is PATCH, whose DTO has no content/key/ownership fields', () => {
    const fields = Object.keys(new UpdateLibraryDocumentDto());
    expect(fields.filter((f) => /storage|key|owner|uploaded|permission|size/i.test(f))).toEqual([]);
  });
});

describe('Engineering Library: owner actions', () => {
  it('soft delete, erase (only after delete; removes every version object) and restore are audited', async () => {
    const del = build();
    await del.svc.softDelete(U, DOC);
    expect(auditActions(del.calls)).toContain('library.deleted');

    const notDeleted = build();
    await expect(notDeleted.svc.erase(U, DOC)).rejects.toThrow(/Delete the document first/);
    expect(notDeleted.storage.delete).not.toHaveBeenCalled();

    const er = build({ extraRules: [
      { match: /SELECT \* FROM library_documents/, result: [{ id: DOC, title: 'Old', storageKey: `${CO}/library/v2.pdf`, deletedAt: new Date() }] },
      { match: /SELECT storage_key FROM library_document_versions/, result: [{ storageKey: `${CO}/library/v1.pdf` }, { storageKey: `${CO}/library/v2.pdf` }] },
    ] });
    await er.svc.erase(U, DOC);
    expect(er.storage.delete).toHaveBeenCalledTimes(2);
    expect(auditActions(er.calls)).toContain('library.erased');
  });
  it('a new version gets its own key and never replaces an earlier object', async () => {
    const { svc, storage, calls } = build();
    const r = await svc.addVersion(U, DOC, { storageKey: INCOMING, originalFilename: 'a-rev2.pdf' });
    expect(r.version).toBe(2);
    expect(storage.delete).not.toHaveBeenCalled();
    expect(storage.copy.mock.calls[0][1]).not.toBe(`${CO}/library/x.pdf`);
    expect(auditActions(calls)).toContain('library.version_added');
  });
  it('seeds the ten default categories in one idempotent statement for a company with none', async () => {
    const { svc, calls } = build();
    await svc.listCategories(U);
    const inserts = calls.filter((c) => /INSERT INTO library_categories/.test(c.text));
    expect(inserts).toHaveLength(1);
    expect(inserts[0].text).toContain('ON CONFLICT');
    expect(inserts[0].values[1]).toHaveLength(10); // the slugs
  });
  it('only reads once the company has categories', async () => {
    const { svc, calls } = build({ extraRules: [{ match: /SELECT EXISTS \(SELECT 1 FROM library_categories/, result: [{ seeded: true }] }] });
    await svc.listCategories(U);
    expect(calls.some((c) => /INSERT INTO library_categories/.test(c.text))).toBe(false);
  });
});
