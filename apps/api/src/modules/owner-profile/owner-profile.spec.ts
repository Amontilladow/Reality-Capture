/* eslint-disable @typescript-eslint/no-explicit-any -- test doubles stand in for DatabaseService/StorageService/ConfigService */
import { existsSync, readFileSync, readdirSync } from 'fs';
import { join } from 'path';
import { ForbiddenException, NotFoundException, BadRequestException, ServiceUnavailableException } from '@nestjs/common';
import { GUARDS_METADATA } from '@nestjs/common/constants';
import { normaliseOwnerProfile, toPublicOwnerProfile, emptyOwnerProfile, ownerProfileImageIds } from '@engineeringos/types';
import { IS_PUBLIC_KEY } from '../../common/decorators/public.decorator';
import { PlatformOwnerGuard, PLATFORM_OWNER_ONLY_KEY, PlatformOwnerOnly } from '../../common/platform-owner/platform-owner.guard';
import { APPROVED_MIGRATION_CEILING, HELD_MIGRATION_NUMBERS, selectMigrations } from '../../database/migration-selection';
import { deriveAction } from '../../common/interceptors/audit.interceptor';
import { makeFakeDb, type FakeRule } from '../../test-utils/fake-db';
import { OwnerProfileAdminController, PublicOwnerProfileController } from './owner-profile.controllers';
import { OwnerProfileService, ownerProfileIncomingKey, sniffImageType, sniffOwnerProfileFile } from './owner-profile.service';

const OWNER = { id: '11111111-1111-4111-8111-111111111111', email: 'owner@example.test', companyId: 'c-1', companyRole: 'super_admin' } as any;
const cfg = (env: Record<string, string>) => ({ get: (k: string) => env[k] }) as any;
const access = { hasAllProjectsAccess: (r: string) => r === 'super_admin' } as any;

function storageDouble(bytes: Buffer = Buffer.from('%PDF-1.7 test'), size: number | null = 1000) {
  return {
    getUploadUrl: jest.fn(async (key: string) => ({ uploadUrl: `https://upload.test/${key}`, storageKey: key })),
    getObjectSize: jest.fn(async () => size),
    download: jest.fn(async () => bytes),
    upload: jest.fn(async () => undefined),
    deleteIfExists: jest.fn(async () => undefined),
    getDownloadUrl: jest.fn(async (key: string, name: string) => `https://signed.test/${key}?name=${name}`),
    getReadUrl: jest.fn(async (key: string) => `https://signed.test/${key}`),
  };
}

function make(env: Record<string, string> = {}, rules: FakeRule[] = [], storage = storageDouble()) {
  const { db, calls } = makeFakeDb(rules);
  return { svc: new OwnerProfileService(db, storage as any, cfg(env), access), calls, storage, db };
}

const PUBLISHED_ROW = {
  published: { ...emptyOwnerProfile(), headline: 'Published headline', secretField: 'must not leak', experience: [{ id: 'e1', employer: 'Acme', position: 'Lead' }] },
  publishedPhotoKey: 'owner-profile/photo/p', publishedCvKey: 'owner-profile/cv/c', publishedAt: '2026-12-27T08:00:00Z',
};

describe('Owner profile: who can reach what', () => {
  it('the editor is Platform Owner only and hidden (404) from everyone else', () => {
    expect(Reflect.getMetadata(PLATFORM_OWNER_ONLY_KEY, OwnerProfileAdminController)).toBe('hidden');
    expect(Reflect.getMetadata(GUARDS_METADATA, OwnerProfileAdminController)).toContain(PlatformOwnerGuard);
    for (const m of Object.getOwnPropertyNames(OwnerProfileAdminController.prototype).filter((x) => x !== 'constructor')) {
      expect(Reflect.getMetadata(IS_PUBLIC_KEY, (OwnerProfileAdminController.prototype as any)[m])).toBeUndefined();
    }
  });

  it('only the public read routes skip sign-in, and they are not owner-gated', () => {
    expect(Reflect.getMetadata(IS_PUBLIC_KEY, PublicOwnerProfileController.prototype.get)).toBe(true);
    expect(Reflect.getMetadata(IS_PUBLIC_KEY, PublicOwnerProfileController.prototype.file)).toBe(true);
    expect(Reflect.getMetadata(IS_PUBLIC_KEY, PublicOwnerProfileController.prototype.image)).toBe(true);
    expect(Reflect.getMetadata(IS_PUBLIC_KEY, PublicOwnerProfileController.prototype.message)).toBe(true);
    expect(Reflect.getMetadata(PLATFORM_OWNER_ONLY_KEY, PublicOwnerProfileController)).toBeUndefined();
  });

  it('keeps a project link only when it is a plain https address', () => {
    const c = normaliseOwnerProfile({ personalSite: { portfolio: [
      { title: 'A', url: 'https://example.com/project' },
      { title: 'B', url: 'javascript:alert(1)' },
      { title: 'C', url: 'http://example.com' },
    ] } });
    expect(c.personalSite.portfolio.map((p) => p.url)).toEqual(['https://example.com/project', '', '']);
  });

  it('the published photo and CV can be shown on another site (moe.m4os.com)', () => {
    const headers: Array<{ name: string; value: string }> = Reflect.getMetadata('__headers__', PublicOwnerProfileController.prototype.file);
    expect(headers).toEqual(expect.arrayContaining([{ name: 'Cross-Origin-Resource-Policy', value: 'cross-origin' }]));
  });

  it('PlatformOwnerGuard answers 404 to an ordinary user and to a company admin or super admin who is not the owner', async () => {
    class Area {}
    PlatformOwnerOnly('hidden')(Area);
    const guard = new PlatformOwnerGuard({ isPlatformOwner: async () => false } as any);
    for (const companyRole of ['viewer', 'company_admin', 'super_admin']) {
      const req = { user: { id: 'u2', email: 'admin@example.test', companyId: 'c-1', companyRole } };
      const ctx = { switchToHttp: () => ({ getRequest: () => req }), getHandler: () => () => 1, getClass: () => Area } as any;
      await expect(guard.canActivate(ctx)).rejects.toBeInstanceOf(NotFoundException);
    }
  });

  it('every owner write is labelled in audit_log', () => {
    expect(deriveAction('PUT', '/api/v1/platform/owner-profile').action).toBe('owner_profile.draft_saved');
    expect(deriveAction('POST', '/api/v1/platform/owner-profile/publish').action).toBe('owner_profile.published');
    expect(deriveAction('POST', '/api/v1/platform/owner-profile/unpublish').action).toBe('owner_profile.unpublished');
    expect(deriveAction('POST', '/api/v1/platform/owner-profile/files').action).toBe('owner_profile.file_updated');
  });
});

describe('Owner profile: public route', () => {
  it('is 404 while the server switch is off, even when published', async () => {
    const { svc, calls } = make({}, [{ match: /FROM owner_profile/, result: [PUBLISHED_ROW] }]);
    await expect(svc.publicProfile()).rejects.toBeInstanceOf(NotFoundException);
    expect(calls).toHaveLength(0);
  });

  it('is 404 when nothing is published', async () => {
    const { svc } = make({ OWNER_PROFILE_PUBLIC: 'true' }, [{ match: /FROM owner_profile/, result: [] }]);
    await expect(svc.publicProfile()).rejects.toBeInstanceOf(NotFoundException);
  });

  it('is 404, not 500, while migration 141 is held (table missing)', async () => {
    const svc = new OwnerProfileService({ withSystemBypass: () => Promise.reject(new Error('relation "owner_profile" does not exist')) } as any, storageDouble() as any, cfg({ OWNER_PROFILE_PUBLIC: 'true' }), access);
    await expect(svc.publicProfile()).rejects.toBeInstanceOf(NotFoundException);
  });

  it('reads only the published columns, through the system scope, and returns only the whitelist', async () => {
    const { svc, calls } = make({ OWNER_PROFILE_PUBLIC: 'true' }, [{ match: /FROM owner_profile/, result: [PUBLISHED_ROW] }]);
    const view = await svc.publicProfile();
    expect(calls[0].scope).toBe('system');
    expect(calls[0].text).toMatch(/SELECT published, published_photo_key, published_cv_key, published_at FROM owner_profile/);
    expect(calls[0].text).not.toMatch(/draft|(?<!published_)(photo|cv)_key/);
    const json = JSON.stringify(view);
    expect(json).not.toContain('must not leak');
    expect(json).not.toContain('owner-profile/');
    expect(json).not.toContain('"id"');
    expect(view.headline).toBe('Published headline');
    expect(Object.keys(view).sort()).toEqual([
      'achievements', 'contactEmail', 'contactLinkLabel', 'contactLinkUrl', 'displayName', 'experience', 'expertise', 'hasCv', 'hasPhoto',
      'headline', 'introduction', 'linkedinUrl', 'personalSite', 'position', 'productMotivation', 'productUrl', 'productVision', 'profile', 'publishedAt',
    ]);
  });

  it('the CV link is a short-lived signed link to the PUBLISHED file only, downloaded under the published file name', async () => {
    const { svc, storage } = make({ OWNER_PROFILE_PUBLIC: 'true' }, [{ match: /FROM owner_profile/, result: [{ ...PUBLISHED_ROW, published: { ...PUBLISHED_ROW.published, cvFilename: 'Moe CV' } }] }]);
    const url = await svc.publicFileUrl('cv');
    expect(storage.getDownloadUrl).toHaveBeenCalledWith('owner-profile/cv/c', 'Moe CV.pdf');
    expect(url).toContain('owner-profile/cv/c');
  });

  it('no published CV means 404', async () => {
    const { svc } = make({ OWNER_PROFILE_PUBLIC: 'true' }, [{ match: /FROM owner_profile/, result: [{ ...PUBLISHED_ROW, publishedCvKey: null }] }]);
    await expect(svc.publicFileUrl('cv')).rejects.toBeInstanceOf(NotFoundException);
  });

  it('the public controller rejects any other file name with 404', async () => {
    const ctrl = new PublicOwnerProfileController({ publicFileUrl: jest.fn() } as any);
    await expect(ctrl.file('../draft')).rejects.toBeInstanceOf(NotFoundException);
  });

  it('serves the PUBLISHED photo bytes with their real type (cacheable, not a changing signed link)', async () => {
    const webp = Buffer.concat([Buffer.from('RIFF'), Buffer.alloc(4), Buffer.from('WEBPVP8 ')]);
    const { svc, storage } = make({ OWNER_PROFILE_PUBLIC: 'true' }, [{ match: /FROM owner_profile/, result: [PUBLISHED_ROW] }], storageDouble(webp));
    const r = await svc.publicPhotoBytes();
    expect(storage.download).toHaveBeenCalledWith('owner-profile/photo/p');
    expect(r.contentType).toBe('image/webp');
  });

  it('serves no picture the published page does not show', async () => {
    const { svc, storage } = make({ OWNER_PROFILE_PUBLIC: 'true' }, [{ match: /FROM owner_profile/, result: [PUBLISHED_ROW] }]);
    await expect(svc.publicImageBytes('aaaaaaaa-aaaa-4aaa-8aaa-aaaaaaaaaaaa')).rejects.toBeInstanceOf(NotFoundException);
    expect(storage.download).not.toHaveBeenCalled();
  });

  it('names image types from their bytes', () => {
    expect(sniffImageType(Buffer.from([0xff, 0xd8, 0xff, 0xe0]))).toBe('image/jpeg');
    expect(sniffImageType(Buffer.from([0x89, 0x50, 0x4e, 0x47, 0x0d, 0x0a, 0x1a, 0x0a]))).toBe('image/png');
    expect(sniffImageType(Buffer.from('<svg>'))).toBe('application/octet-stream');
  });
});

describe('Owner profile: editing', () => {
  it('saves the draft normalised, inside the owner scope, and audits it', async () => {
    const { svc, calls } = make();
    await svc.saveDraft(OWNER, { headline: '  Builds things  ', linkedinUrl: 'https://evil.test/x', injected: 'x' }, '10.0.0.1');
    const insert = calls.find((c) => /INSERT INTO owner_profile \(/.test(c.text))!;
    expect(insert.scope).toBe('owner');
    const saved = insert.values[0] as Record<string, unknown>;
    expect(saved.headline).toBe('Builds things');
    expect(saved.linkedinUrl).toBe('');
    expect(saved).not.toHaveProperty('injected');
    expect(calls.some((c) => /INSERT INTO owner_profile_audit/.test(c.text) && c.values.includes('owner_profile.draft_saved'))).toBe(true);
    expect(calls.every((c) => c.scope === 'owner')).toBe(true);
  });

  it('publish copies the normalised draft and files into the published snapshot', async () => {
    const draft = { ...emptyOwnerProfile(), headline: 'Draft headline' };
    const { svc, calls } = make({}, [{ match: /SELECT \* FROM owner_profile/, result: [{ draft, photoKey: 'owner-profile/photo/new', cvKey: null, publishedPhotoKey: 'owner-profile/photo/old', publishedCvKey: null }] }]);
    await svc.publish(OWNER);
    const upd = calls.find((c) => /UPDATE owner_profile SET published =/.test(c.text))!;
    expect((upd.values[0] as any).headline).toBe('Draft headline');
    expect(upd.text).toMatch(/published_photo_key = photo_key, published_cv_key = cv_key/);
  });

  it('publish deletes the file the public page no longer shows', async () => {
    const { svc, storage } = make({}, [{ match: /SELECT \* FROM owner_profile/, result: [{ draft: {}, photoKey: 'owner-profile/photo/new', cvKey: null, publishedPhotoKey: 'owner-profile/photo/old', publishedCvKey: null }] }]);
    await svc.publish(OWNER);
    expect(storage.deleteIfExists).toHaveBeenCalledWith('owner-profile/photo/old');
  });

  it('unpublish clears the snapshot', async () => {
    const { svc, calls } = make();
    await svc.unpublish(OWNER);
    expect(calls.some((c) => /UPDATE owner_profile SET published = NULL/.test(c.text))).toBe(true);
  });

  it('while migration 141 is held, the editor opens with the starting draft and saving answers a clear 409', async () => {
    const missing = Object.assign(new Error('relation "owner_profile" does not exist'), { code: '42P01' });
    const svc = new OwnerProfileService({ withPlatformOwner: () => Promise.reject(missing) } as any, storageDouble() as any, cfg({}), access);
    const v = await svc.get(OWNER);
    expect(v.storageReady).toBe(false);
    expect(v.draft.displayName).toBe('Moe');
    await expect(svc.saveDraft(OWNER, {})).rejects.toMatchObject({ status: 409 });
    await expect(svc.uploadUrl(OWNER, 'cv')).rejects.toMatchObject({ status: 409 });
    expect(await svc.auditTrail()).toEqual([]);
  });

  it('the editor shows the verified identity, assigned by server configuration', async () => {
    const { svc } = make();
    const v = await svc.get(OWNER);
    expect(v.identity).toEqual({ platform: 'M4OS', accessLevel: 'Platform Owner', companyRole: 'super_admin', allProjects: true, assignedBy: 'server_configuration' });
    expect(v.draft.displayName).toBe('Moe');
    expect(v.draft.headline).toBe(''); // nothing personal is invented
    expect(v.draft.experience).toEqual([]);
    expect(v.publicRouteOn).toBe(false);
  });
});

describe('Owner profile: file handling', () => {
  const key = ownerProfileIncomingKey('cv', OWNER.id, '22222222-2222-4222-8222-222222222222');

  it('refuses a storage key that is not this owner\'s fresh upload', async () => {
    const { svc } = make();
    await expect(svc.confirmUpload(OWNER, 'cv', 'owner-profile/cv/someone-else', undefined)).rejects.toBeInstanceOf(ForbiddenException);
    await expect(svc.confirmUpload(OWNER, 'cv', ownerProfileIncomingKey('photo', OWNER.id, '22222222-2222-4222-8222-222222222222'), undefined)).rejects.toBeInstanceOf(ForbiddenException);
  });

  it('accepts a real PDF as the CV, stores it as application/pdf and audits it', async () => {
    const { svc, storage, calls } = make();
    await svc.confirmUpload(OWNER, 'cv', key, undefined);
    expect(storage.upload).toHaveBeenCalledWith(expect.stringMatching(/^owner-profile\/cv\//), expect.any(Buffer), 'application/pdf');
    expect(storage.deleteIfExists).toHaveBeenCalledWith(key);
    expect(calls.some((c) => c.values.includes('owner_profile.cv_uploaded'))).toBe(true);
  });

  it('rejects and removes a CV that is not a PDF, whatever its name', async () => {
    const storage = storageDouble(Buffer.from('<html><script>alert(1)</script>'));
    const { svc } = make({}, [], storage);
    await expect(svc.confirmUpload(OWNER, 'cv', key, undefined)).rejects.toBeInstanceOf(BadRequestException);
    expect(storage.deleteIfExists).toHaveBeenCalledWith(key);
    expect(storage.upload).not.toHaveBeenCalled();
  });

  it('rejects and removes a file over the limit', async () => {
    const storage = storageDouble(undefined, 50 * 1024 * 1024);
    const { svc } = make({}, [], storage);
    await expect(svc.confirmUpload(OWNER, 'cv', key, undefined)).rejects.toBeInstanceOf(BadRequestException);
    expect(storage.deleteIfExists).toHaveBeenCalledWith(key);
  });

  it('recognises only PDF for the CV and JPEG, PNG or WebP for the photo', () => {
    expect(sniffOwnerProfileFile('cv', Buffer.from('%PDF-1.4'))).toBe('application/pdf');
    expect(sniffOwnerProfileFile('photo', Buffer.from([0xff, 0xd8, 0xff, 0xe0]))).toBe('image/jpeg');
    expect(sniffOwnerProfileFile('photo', Buffer.from([0x89, 0x50, 0x4e, 0x47, 0x0d, 0x0a, 0x1a, 0x0a]))).toBe('image/png');
    expect(sniffOwnerProfileFile('photo', Buffer.from('RIFF0000WEBP'))).toBe('image/webp');
    expect(sniffOwnerProfileFile('photo', Buffer.from('<svg onload=alert(1)>'))).toBeNull();
    expect(sniffOwnerProfileFile('photo', Buffer.from('%PDF-1.4'))).toBeNull();
  });
});

describe('Owner profile: content rules', () => {
  it('starts with the suggested identity and spec topics, and every personal field empty', () => {
    const d = emptyOwnerProfile();
    expect(d.displayName).toBe('Moe');
    expect(d.position).toBe('Founder & Platform Owner');
    expect(d.profile.every((p) => p.text === '')).toBe(true);
    expect([d.headline, d.introduction, d.contactEmail, d.linkedinUrl, d.productVision, d.productMotivation]).toEqual(['', '', '', '', '', '']);
    expect(d.experience).toEqual([]);
  });

  it('keeps only https links, LinkedIn only on linkedin.com, and valid emails', () => {
    const n = normaliseOwnerProfile({
      linkedinUrl: 'https://www.linkedin.com/in/example', contactLinkUrl: 'javascript:alert(1)', productUrl: 'http://m4os.com', contactEmail: 'not an email',
    });
    expect(n.linkedinUrl).toBe('https://www.linkedin.com/in/example');
    expect(n.contactLinkUrl).toBe('');
    expect(n.productUrl).toBe('');
    expect(n.contactEmail).toBe('');
    expect(normaliseOwnerProfile({ linkedinUrl: 'https://linkedin.com.evil.test/in/x' }).linkedinUrl).toBe('');
    expect(normaliseOwnerProfile({ contactLinkUrl: 'https://user:pass@example.test' }).contactLinkUrl).toBe('');
  });

  it('caps lengths and list sizes, and forces the CV name to a safe .pdf', () => {
    const n = normaliseOwnerProfile({ headline: 'x'.repeat(5000), achievements: Array.from({ length: 100 }, (_, i) => `a${i}`), cvFilename: '../../etc/passwd' });
    expect(n.headline.length).toBe(200);
    expect(n.achievements.length).toBe(30);
    expect(n.cvFilename).toBe('....etcpasswd.pdf');
  });

  it('a current role has no end date; the public view drops internal ids', () => {
    const n = normaliseOwnerProfile({ experience: [{ id: 'a b<c', employer: 'E', current: true, endDate: '2020' }] });
    expect(n.experience[0]).toMatchObject({ id: 'abc', current: true, endDate: '' });
    expect(toPublicOwnerProfile(n, { hasPhoto: false, hasCv: false, publishedAt: null }).experience[0]).not.toHaveProperty('id');
  });
});

describe('Owner profile: migration 141 is released', () => {
  it('lives in migrations, not in pending-migrations, and runs under the approved ceiling', () => {
    expect(existsSync(join(__dirname, '../../database/migrations/141_owner_profile.sql'))).toBe(true);
    expect(readdirSync(join(__dirname, '../../database/pending-migrations')).some((f) => f.startsWith('141_'))).toBe(false);
    expect(141 <= APPROVED_MIGRATION_CEILING && !HELD_MIGRATION_NUMBERS.has(141)).toBe(true);
    expect(selectMigrations(['141_owner_profile.sql'], new Set()).run).toEqual(['141_owner_profile.sql']);
  });

  it('is additive: creates its own tables with row-level security and touches no existing table', () => {
    const sql = readFileSync(join(__dirname, '../../database/migrations/141_owner_profile.sql'), 'utf8')
      .split('\n').filter((l) => !l.trim().startsWith('--')).join('\n');
    expect(sql).not.toMatch(/^\s*(UPDATE|DELETE FROM|DROP TABLE|TRUNCATE)\b/im);
    expect(sql).not.toMatch(/ALTER TABLE (?!owner_profile\b|owner_profile_audit\b)/i);
    expect(sql).toMatch(/ALTER TABLE owner_profile FORCE ROW LEVEL SECURITY/);
    expect(sql).toMatch(/ALTER TABLE owner_profile_audit FORCE ROW LEVEL SECURITY/);
  });
});

describe('Owner profile: site pictures (project images, second portrait)', () => {
  const A = 'aaaaaaaa-aaaa-4aaa-8aaa-aaaaaaaaaaaa';
  const B = 'bbbbbbbb-bbbb-4bbb-8bbb-bbbbbbbbbbbb';
  const C = 'cccccccc-cccc-4ccc-8ccc-cccccccccccc';
  const site = { secondPhotoId: C, portfolio: [{ title: 'Shown', imageId: A, authorised: true }, { title: 'Held', imageId: B, authorised: false }] };
  const published = { ...emptyOwnerProfile(), personalSite: site };
  const png = Buffer.from([0x89, 0x50, 0x4e, 0x47, 0x0d, 0x0a, 0x1a, 0x0a, 0, 0, 0, 0]);

  it('keeps a picture id only when it is a server-made UUID', () => {
    const c = normaliseOwnerProfile({ personalSite: { secondPhotoId: '../photo/x', portfolio: [{ title: 'A', imageId: A }, { title: 'B', imageId: 'owner-profile/cv/c' }] } });
    expect(c.personalSite.portfolio.map((p) => p.imageId)).toEqual([A, '']);
    expect(c.personalSite.secondPhotoId).toBe('');
    expect(ownerProfileImageIds(published).sort()).toEqual([A, B, C]);
    expect(ownerProfileImageIds(published, true).sort()).toEqual([A, C]);
  });

  it('confirms only this owner\'s fresh upload of a real image and returns a new id', async () => {
    const { svc, storage, calls } = make({}, [], storageDouble(png));
    await expect(svc.confirmImage(OWNER, ownerProfileIncomingKey('photo', OWNER.id, A))).rejects.toBeInstanceOf(ForbiddenException);
    const { imageId } = await svc.confirmImage(OWNER, ownerProfileIncomingKey('image', OWNER.id, A));
    expect(imageId).toMatch(/^[0-9a-f-]{36}$/);
    expect(storage.upload).toHaveBeenCalledWith(`owner-profile/image/${imageId}`, expect.any(Buffer), 'image/png');
    expect(calls.some((c) => c.values.includes('owner_profile.image_uploaded'))).toBe(true);
    const bad = make({}, [], storageDouble(Buffer.from('%PDF-1.7')));
    await expect(bad.svc.confirmImage(OWNER, ownerProfileIncomingKey('image', OWNER.id, A))).rejects.toBeInstanceOf(BadRequestException);
  });

  it('the public route opens only pictures the published page shows, never a held project\'s', async () => {
    const { svc, storage } = make({ OWNER_PROFILE_PUBLIC: 'true' }, [{ match: /FROM owner_profile/, result: [{ ...PUBLISHED_ROW, published }] }]);
    await expect(svc.publicImageUrl(A)).resolves.toContain(`owner-profile/image/${A}`);
    await expect(svc.publicImageUrl(C)).resolves.toContain(`owner-profile/image/${C}`);
    await expect(svc.publicImageUrl(B)).rejects.toBeInstanceOf(NotFoundException);
    await expect(svc.publicImageUrl('../cv/c')).rejects.toBeInstanceOf(NotFoundException);
    expect(storage.getReadUrl).toHaveBeenCalledTimes(2);
    const headers: Array<{ name: string; value: string }> = Reflect.getMetadata('__headers__', PublicOwnerProfileController.prototype.image);
    expect(headers).toEqual(expect.arrayContaining([{ name: 'Cross-Origin-Resource-Policy', value: 'cross-origin' }]));
  });

  it('a picture still on the public page is not deleted; publish deletes the ones it no longer shows', async () => {
    const { svc, storage } = make({}, [{ match: /SELECT \* FROM owner_profile/, result: [{ draft: { personalSite: { portfolio: [{ title: 'Shown', imageId: A, authorised: true }] } }, published }] }]);
    await expect(svc.removeImage(OWNER, A)).resolves.toEqual({ removed: false });
    expect(storage.deleteIfExists).not.toHaveBeenCalled();
    await svc.publish(OWNER);
    expect(storage.deleteIfExists).toHaveBeenCalledWith(`owner-profile/image/${B}`);
    expect(storage.deleteIfExists).toHaveBeenCalledWith(`owner-profile/image/${C}`);
    expect(storage.deleteIfExists).not.toHaveBeenCalledWith(`owner-profile/image/${A}`);
  });
});

describe('Owner profile: Contact page messages', () => {
  const dto = { name: 'Visitor One', email: 'visitor@example.com', company: 'Example Co', message: 'Hello, can we talk?', elapsedMs: 5000 };
  const setup = (to = 'one@example.com, two@example.com', published = true) => {
    const svc = { publicProfile: published ? jest.fn().mockResolvedValue({ displayName: 'Owner' }) : jest.fn().mockRejectedValue(new NotFoundException()) };
    const email = { send: jest.fn().mockResolvedValue({ messageId: 'm', accepted: [], rejected: [] }) };
    const config = { get: jest.fn().mockReturnValue(to) };
    return { ctrl: new PublicOwnerProfileController(svc as any, email as any, config as any), email };
  };

  it('emails both inboxes with Reply-To set to the visitor, and escapes what they typed', async () => {
    const { ctrl, email } = setup();
    await ctrl.message({ ...dto, message: '<b>hi</b>' } as any);
    const [to, subject, text, html, replyTo] = email.send.mock.calls[0];
    expect(to).toBe('one@example.com, two@example.com');
    expect(subject).toBe('Personal site message from Visitor One (Example Co)');
    expect(text).toContain('<b>hi</b>');
    expect(html).toContain('&lt;b&gt;hi&lt;/b&gt;');
    expect(replyTo).toBe('visitor@example.com');
  });

  it('drops the trap field and too-fast sends without emailing', async () => {
    const { ctrl, email } = setup();
    await ctrl.message({ ...dto, website: 'spam' } as any);
    await ctrl.message({ ...dto, elapsedMs: 100 } as any);
    expect(email.send).not.toHaveBeenCalled();
  });

  it('keeps a header out of the subject', async () => {
    const { ctrl, email } = setup();
    await ctrl.message({ ...dto, name: 'A\r\nBcc: x@example.com' } as any);
    expect(email.send.mock.calls[0][1]).not.toMatch(/[\r\n]/);
  });

  it('says it is unavailable when no inbox is set, and takes nothing while the site is unpublished', async () => {
    await expect(setup('').ctrl.message(dto as any)).rejects.toBeInstanceOf(ServiceUnavailableException);
    const off = setup('one@example.com', false);
    await expect(off.ctrl.message(dto as any)).rejects.toBeInstanceOf(NotFoundException);
    expect(off.email.send).not.toHaveBeenCalled();
  });

  it('is limited to a few messages per visitor', () => {
    const limits = Reflect.getMetadata('THROTTLER:LIMITdefault', PublicOwnerProfileController.prototype.message);
    expect(limits).toBe(3);
  });
});
