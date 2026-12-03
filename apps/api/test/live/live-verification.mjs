// End-to-end verification of the Engineering Library and Private Vault against the REAL API process, real
// PostgreSQL (app_user, RLS enforced), real Redis and a fake S3. See README in the delivery report for setup.
import { createHmac } from 'node:crypto';
// Minimal HS256 signer (the API's JwtStrategy only verifies signature + expiry; no extra dependency needed).
const b64 = (o) => Buffer.from(JSON.stringify(o)).toString('base64url');
const jwt = { sign: (payload, secret, { expiresIn }) => { const now = Math.floor(Date.now() / 1000); const h = b64({ alg: 'HS256', typ: 'JWT' }); const p = b64({ ...payload, iat: now, exp: now + (expiresIn === '10m' ? 600 : 60) }); return `${h}.${p}.${createHmac('sha256', secret).update(`${h}.${p}`).digest('base64url')}`; } };
const API = process.env.API ?? 'http://127.0.0.1:3300/api/v1';
const SECRET = process.env.JWT_ACCESS_SECRET ?? 'live-test-access-secret-0123456789abcdef';
const A = 'aaaaaaaa-aaaa-4aaa-8aaa-aaaaaaaaaaaa', B = 'bbbbbbbb-bbbb-4bbb-8bbb-bbbbbbbbbbbb';
const P1 = 'c0000000-0000-4000-8000-000000000001';
const people = {
  owner: ['a0000000-0000-4000-8000-000000000001', 'owner@m4.test', A, 'engineering_manager'],
  admin: ['a0000000-0000-4000-8000-000000000002', 'admin@m4.test', A, 'company_admin'],
  eng: ['a0000000-0000-4000-8000-000000000003', 'eng@m4.test', A, 'bim_manager'],
  sub: ['a0000000-0000-4000-8000-000000000004', 'sub@m4.test', A, 'client_representative'],
  nobody: ['a0000000-0000-4000-8000-000000000005', 'nobody@m4.test', A, 'client_representative'],
  pm: ['a0000000-0000-4000-8000-000000000006', 'pm@m4.test', A, 'project_manager'],
  mallory: ['b0000000-0000-4000-8000-000000000001', 'owner@m4.test', B, 'company_admin'], // SAME email as the owner, other company
  bob: ['b0000000-0000-4000-8000-000000000002', 'bob@outsider.test', B, 'project_manager'],
};
const tok = Object.fromEntries(Object.entries(people).map(([k, [sub, email, companyId, companyRole]]) =>
  [k, jwt.sign({ sub, email, companyId, companyRole, firstName: k, lastName: 'T' }, SECRET, { expiresIn: '10m' })]));

let pass = 0, fail = 0; const failures = [];
const check = (name, ok, extra = '') => { if (ok) { pass++; console.log(`PASS  ${name}`); } else { fail++; failures.push(name); console.log(`FAIL  ${name} ${extra}`); } };
async function call(who, method, path, body, headers = {}) {
  const res = await fetch(API + path, { method, headers: { ...(who ? { authorization: `Bearer ${tok[who]}` } : {}), ...(body ? { 'content-type': 'application/json' } : {}), ...headers }, body: body ? JSON.stringify(body) : undefined });
  let json = null; try { json = await res.json(); } catch { /* empty */ }
  return { status: res.status, json, data: json?.data };
}
const bytes = (s) => Buffer.from(s);
async function putTo(url, contentType, body) { return fetch(url, { method: 'PUT', headers: { 'content-type': contentType }, body }); }

async function libraryUpload(who, filename, title, content) {
  const u = await call(who, 'POST', '/library/upload-url', { filename, contentType: 'application/pdf', declaredSizeBytes: content.length });
  if (u.status !== 201 && u.status !== 200) return { u };
  const put = await putTo(u.data.uploadUrl, u.data.contentType, content);
  const reg = await call(who, 'POST', '/library/documents', { storageKey: u.data.storageKey, originalFilename: filename, contentType: u.data.contentType, title, tags: ['Concrete', 'eurocode'], description: 'EN 1992-1-1' });
  return { u, put, reg, key: u.data.storageKey };
}

const original = bytes('%PDF-1.7 original bytes');
console.log('--- Engineering Library: project team member');
const cats = await call('eng', 'GET', '/library/categories');
check('team member lists the 10 default categories', cats.status === 200 && cats.data.length === 10 && cats.data.some((c) => c.name === 'BIM & Digital Construction'), JSON.stringify(cats.json)?.slice(0, 200));
const up = await libraryUpload('eng', 'Eurocode 2.pdf', 'Eurocode 2', original);
check('team member can upload (upload-url, PUT, register)', up.reg?.status === 201 || up.reg?.status === 200, JSON.stringify(up.reg?.json)?.slice(0, 300));
const docId = up.reg?.data?.id;
const list = await call('eng', 'GET', '/library/documents?search=eurocode');
check('search finds the document; tags are normalised', list.status === 200 && list.data.length === 1 && list.data[0].tags.join() === 'concrete,eurocode', JSON.stringify(list.json)?.slice(0, 300));
check('filter by tag works', (await call('eng', 'GET', '/library/documents?tag=concrete')).data?.length === 1);
check('filter by unknown tag returns none', (await call('eng', 'GET', '/library/documents?tag=nothing')).data?.length === 0);
const detail = await call('eng', 'GET', `/library/documents/${docId}`);
check('detail shows version 1 and never exposes the storage key', detail.status === 200 && detail.data.versions.length === 1 && !JSON.stringify(detail.json).includes('storageKey') && !JSON.stringify(detail.json).includes('/library/'));
const dl = await call('eng', 'GET', `/library/documents/${docId}/download-url`);
const dlRes = dl.data ? await fetch(dl.data.url) : null;
check('team member can download: signed URL serves the exact bytes', dlRes?.status === 200 && Buffer.from(await dlRes.arrayBuffer()).equals(original));
check('download is an attachment with a neutral content type (never rendered inline)', /^attachment/.test(dlRes?.headers.get('content-disposition') ?? '') && dlRes?.headers.get('content-type') === 'application/octet-stream');
check('download URL is short-lived (<= 120 s)', dl.data?.expiresInSeconds === 120 && /X-Amz-Expires=120/.test(dl.data.url));
const ren = await call('eng', 'PATCH', `/library/documents/${docId}`, { title: 'Eurocode 2 (EN 1992-1-1)' });
const after = await call('eng', 'GET', `/library/documents/${docId}`);
check('team member can rename; original file name and size untouched', ren.status === 200 && after.data.title === 'Eurocode 2 (EN 1992-1-1)' && after.data.originalFilename === 'Eurocode 2.pdf' && Number(after.data.sizeBytes) === original.length);
for (const field of [{ storageKey: 'x' }, { sizeBytes: 1 }, { uploadedBy: 'a0000000-0000-4000-8000-000000000003' }, { companyId: B }, { deletedAt: null }, { currentVersion: 9 }]) {
  const r = await call('eng', 'PATCH', `/library/documents/${docId}`, { title: 'x', ...field });
  check(`PATCH cannot smuggle ${Object.keys(field)[0]} (rejected 400)`, r.status === 400, `got ${r.status}`);
}
const noPut = await call('eng', 'PUT', `/library/documents/${docId}`, { title: 'x' });
check('there is no PUT/overwrite route', noPut.status === 404);
const reuse = await putTo(up.u.data.uploadUrl, 'application/pdf', bytes('EVIL REPLACEMENT'));
const dl2 = await call('eng', 'GET', `/library/documents/${docId}/download-url`);
const body2 = Buffer.from(await (await fetch(dl2.data.url)).arrayBuffer());
check('re-using the original signed upload URL cannot overwrite the registered file', body2.equals(original), `served: ${body2.toString()}`);
const reReg = await call('eng', 'POST', '/library/documents', { storageKey: up.u.data.storageKey, originalFilename: 'Eurocode 2.pdf', title: 'dup' });
// The temporary key is consumed at registration; the bytes pushed through the stale URL above are re-validated as a brand-new upload.
check('the original file is still intact after a second registration attempt on the same temporary key', await (async () => { const d = await call('eng', 'GET', `/library/documents/${docId}/download-url`); return Buffer.from(await (await fetch(d.data.url)).arrayBuffer()).equals(original); })(), `second registration status ${reReg.status}`);
check('executable file types are refused', (await call('eng', 'POST', '/library/upload-url', { filename: 'setup.exe' })).status === 400 && (await call('eng', 'POST', '/library/upload-url', { filename: 'x.sh' })).status === 400);
check('oversize declared upload refused', (await call('eng', 'POST', '/library/upload-url', { filename: 'a.pdf', declaredSizeBytes: 999999999999 })).status === 400);

console.log('--- Engineering Library: nobody but the owner can delete, erase or version');
for (const who of ['eng', 'admin', 'pm', 'mallory']) {
  const r1 = await call(who, 'DELETE', `/library/documents/${docId}`);
  const r2 = await call(who, 'DELETE', `/library/documents/${docId}/permanent`);
  const r3 = await call(who, 'POST', `/library/documents/${docId}/restore`);
  const r4 = await call(who, 'POST', `/library/documents/${docId}/versions`, { storageKey: 'x', originalFilename: 'a.pdf' });
  const r5 = await call(who, 'POST', '/library/categories', { name: 'Sneaky' });
  check(`${who} (${people[who][3]}${who === 'mallory' ? ', owner email in another company' : ''}) cannot delete/erase/restore/version/add category`, [r1, r2, r3, r4, r5].every((r) => r.status === 403), [r1, r2, r3, r4, r5].map((r) => r.status).join());
}
const stillThere = await call('eng', 'GET', `/library/documents/${docId}`);
check('document survived every attempt', stillThere.status === 200 && !stillThere.data.deletedAt);

console.log('--- Engineering Library: who is outside the team');
for (const who of ['nobody', 'sub']) check(`${who} (no project / subcontractor only) cannot browse, download or upload`, (await call(who, 'GET', '/library/documents')).status === 403 && (await call(who, 'GET', `/library/documents/${docId}/download-url`)).status === 403 && (await call(who, 'POST', '/library/upload-url', { filename: 'a.pdf' })).status === 403);
check('unauthenticated request is 401', (await call(null, 'GET', '/library/documents')).status === 401);
const bobList = await call('bob', 'GET', '/library/documents');
check("another company's user sees an empty library, not ours", bobList.status === 200 && bobList.data.length === 0);
check("another company's user cannot read, download or rename our document by id (IDOR)", (await call('bob', 'GET', `/library/documents/${docId}`)).status === 404 && (await call('bob', 'GET', `/library/documents/${docId}/download-url`)).status === 404 && (await call('bob', 'PATCH', `/library/documents/${docId}`, { title: 'pwn' })).status === 404);
const stolen = await call('bob', 'POST', '/library/documents', { storageKey: up.u.data.storageKey, originalFilename: 'a.pdf', title: 'steal' });
check("another user's/company's temporary key cannot be registered (403)", stolen.status === 403);
const engStolen = await libraryUpload('eng', 'b.pdf', 'Eng upload', bytes('mine'));
const pmSteal = await call('pm', 'POST', '/library/documents', { storageKey: engStolen.key, originalFilename: 'b.pdf', title: 'steal' });
check("a colleague cannot register someone else's temporary key (403)", pmSteal.status === 403);

console.log('--- Engineering Library: Platform Owner');
const me = await Promise.all(Object.keys(people).map(async (k) => [k, (await call(k, 'GET', '/platform-owner/me')).data?.isOwner]));
check('only the verified owner identity is reported as owner (admin, pm and same-email-other-company are not)', me.filter(([, v]) => v).map(([k]) => k).join() === 'owner', JSON.stringify(me));
const v2 = await call('owner', 'POST', '/library/upload-url', { filename: 'Eurocode 2 rev2.pdf', contentType: 'application/pdf' });
await putTo(v2.data.uploadUrl, v2.data.contentType, bytes('%PDF revision two'));
const addV = await call('owner', 'POST', `/library/documents/${docId}/versions`, { storageKey: v2.data.storageKey, originalFilename: 'Eurocode 2 rev2.pdf' });
const det2 = await call('owner', 'GET', `/library/documents/${docId}`);
const oldDl = await call('owner', 'GET', `/library/documents/${docId}/download-url?version=1`);
check('owner can add a version; v1 remains downloadable byte-for-byte', addV.status === 201 || addV.status === 200 ? det2.data.versions.length === 2 && Buffer.from(await (await fetch(oldDl.data.url)).arrayBuffer()).equals(original) : false, JSON.stringify(addV.json)?.slice(0, 200));
check('owner can add a category', (await call('owner', 'POST', '/library/categories', { name: 'Geotechnical' })).status < 300);
const del = await call('owner', 'DELETE', `/library/documents/${docId}`);
check('owner can delete (soft); it disappears from the team list', del.status === 200 && (await call('eng', 'GET', '/library/documents')).data.every((d) => d.id !== docId) && (await call('eng', 'GET', `/library/documents/${docId}`)).status === 404);
check('team members cannot see deleted documents even with includeDeleted', (await call('eng', 'GET', '/library/documents?includeDeleted=true')).data.every((d) => d.id !== docId));
check('owner can list deleted documents', (await call('owner', 'GET', '/library/documents?includeDeleted=true')).data.some((d) => d.id === docId));
check('owner can restore', (await call('owner', 'POST', `/library/documents/${docId}/restore`)).status < 300 && (await call('eng', 'GET', `/library/documents/${docId}`)).status === 200);
check('permanent erase refused until deleted', (await call('owner', 'DELETE', `/library/documents/${docId}/permanent`)).status === 400);
await call('owner', 'DELETE', `/library/documents/${docId}`);
const erase = await call('owner', 'DELETE', `/library/documents/${docId}/permanent`);
check('owner can permanently erase after deleting', erase.status === 200 && (await call('owner', 'GET', `/library/documents/${docId}`)).status === 404);
check('erased file is no longer downloadable from storage', (await fetch(dl2.data.url)).status === 404);
const hist = await call('owner', 'GET', `/library/documents/${engStolen.reg.data.id}/history`);
check('history endpoint returns the audit trail', hist.status === 200 && hist.data.some((h) => h.action === 'library.uploaded'));
const usage = await call('eng', 'GET', '/library/usage');
check('usage endpoint reports documents and bytes', usage.status === 200 && usage.data.documents >= 1 && usage.data.bytesUsed > 0);

console.log('--- Private Vault: Platform Owner');
const folder = await call('owner', 'POST', '/vault/folders', { name: 'GIS data' });
check('owner can create a folder', folder.status < 300 && folder.data?.id);
const dup = await call('owner', 'POST', '/vault/folders', { name: 'gis DATA' });
check('duplicate folder name (case-insensitive) is a 409', dup.status === 409);
const installer = bytes('MZ-fake-installer-bytes-never-executed'.repeat(100));
const vu = await call('owner', 'POST', '/vault/upload-url', { filename: 'ArcGIS Pro Setup.exe', declaredSizeBytes: installer.length });
const vput = await putTo(vu.data.uploadUrl, vu.data.contentType, installer);
const vreg = await call('owner', 'POST', '/vault/files', { storageKey: vu.data.storageKey, originalFilename: 'ArcGIS Pro Setup.exe', folderId: folder.data.id, notes: 'licence in 1Password' });
check('owner can upload an installer into a folder', vput.status === 200 && vreg.status < 300 && vreg.data?.id, JSON.stringify(vreg.json)?.slice(0, 200));
const fileId = vreg.data?.id;
const browse = await call('owner', 'GET', `/vault/browse?folderId=${folder.data.id}`);
check('browse lists the file, breadcrumbs, and never exposes storage keys', browse.data?.files.length === 1 && browse.data.breadcrumbs[0].name === 'GIS data' && !JSON.stringify(browse.json).includes('platform-vault'));
const vdl = await call('owner', 'GET', `/vault/files/${fileId}/download-url`);
const vres = await fetch(vdl.data.url);
check('owner can download: exact bytes, as an attachment, octet-stream', Buffer.from(await vres.arrayBuffer()).equals(installer) && /^attachment/.test(vres.headers.get('content-disposition') ?? '') && vres.headers.get('content-type') === 'application/octet-stream');
check('owner can rename', (await call('owner', 'PATCH', `/vault/files/${fileId}`, { name: 'ArcGIS Pro 3.4 Setup.exe' })).data?.name === 'ArcGIS Pro 3.4 Setup.exe');
const f2 = await call('owner', 'POST', '/vault/folders', { name: 'Archive', parentId: folder.data.id });
check('owner can create a nested folder and move a file', f2.status < 300 && (await call('owner', 'PATCH', `/vault/files/${fileId}`, { folderId: f2.data.id })).data?.folderId === f2.data.id);
check('folder cannot be moved into its own sub-folder', (await call('owner', 'PATCH', `/vault/folders/${folder.data.id}`, { parentId: f2.data.id })).status === 400);
check('non-empty folder cannot be deleted', (await call('owner', 'DELETE', `/vault/folders/${f2.data.id}`)).status === 409);
const vus = await call('owner', 'GET', '/vault/usage');
check('storage consumption is tracked', vus.data?.bytesUsed === installer.length && vus.data.files === 1 && vus.data.folders === 2, JSON.stringify(vus.data));
check('flat folder list for the move picker', (await call('owner', 'GET', '/vault/folders')).data?.some((f) => f.path === 'GIS data / Archive'));

console.log('--- Private Vault: everyone else gets nothing');
const probes = [
  ['GET', '/vault/usage'], ['GET', '/vault/browse'], ['GET', '/vault/folders'], ['GET', '/vault/audit'], ['POST', '/vault/folders', { name: 'x' }],
  ['POST', '/vault/upload-url', { filename: 'a.exe' }], ['POST', '/vault/files', { storageKey: vu.data.storageKey, originalFilename: 'a.exe' }],
  ['GET', `/vault/files/${fileId}/download-url`], ['PATCH', `/vault/files/${fileId}`, { name: 'x' }], ['DELETE', `/vault/files/${fileId}`], ['DELETE', `/vault/folders/${folder.data.id}`],
];
for (const who of ['eng', 'admin', 'pm', 'nobody', 'sub', 'bob', 'mallory']) {
  const statuses = [];
  for (const [m, p, b] of probes) statuses.push((await call(who, m, p, b)).status);
  check(`${who} (${people[who][3]}${who === 'mallory' ? ', owner email in another company' : ''}): all ${probes.length} vault routes answer 404`, statuses.every((s) => s === 404), statuses.join());
}
check('unauthenticated vault request is 401', (await call(null, 'GET', '/vault/usage')).status === 401);
const probeBody = await call('admin', 'GET', '/vault/usage');
check('the 404 reveals nothing about the vault', !JSON.stringify(probeBody.json).toLowerCase().includes('vault') && !JSON.stringify(probeBody.json).toLowerCase().includes('owner'), JSON.stringify(probeBody.json));
check('company admin audit endpoint does not leak vault activity', !JSON.stringify((await call('admin', 'GET', '/audit?perPage=200')).json ?? {}).includes('ArcGIS'));
check('vault file untouched after all non-owner attempts', (await call('owner', 'GET', '/vault/browse?folderId=' + f2.data.id)).data?.files.length === 1);
check('the owner-activity log recorded the owner actions only', (await call('owner', 'GET', '/vault/audit')).data?.some((a) => a.action === 'vault.uploaded') && (await call('owner', 'GET', '/vault/audit')).data?.every((a) => a.userEmail === 'owner@m4.test'));
const vdel = await call('owner', 'DELETE', `/vault/files/${fileId}`);
check('owner can delete a vault file; the object is removed from storage', vdel.status === 200 && (await fetch(vdl.data.url)).status === 404);
check('usage drops back to zero', (await call('owner', 'GET', '/vault/usage')).data?.bytesUsed === 0);

console.log('--- Engineering tools / GIS preserved but owner-only');
check('GIS preparation is hidden from a team member and from a Company Admin (404)', (await call('eng', 'GET', `/projects/${P1}/gis-prep/jobs`)).status === 404 && (await call('admin', 'GET', `/projects/${P1}/gis-prep/jobs`)).status === 404);
const gisOwner = await call('owner', 'GET', `/projects/${P1}/gis-prep/jobs`);
check('the owner still reaches GIS preparation (route intact, returns a job list)', gisOwner.status === 200 && Array.isArray(gisOwner.data), `${gisOwner.status} ${JSON.stringify(gisOwner.json)?.slice(0, 120)}`);

console.log('--- Regression: existing features');
check('health endpoint', (await fetch(API + '/health')).status === 200);
check('existing project documents list still works for a project member', (await call('eng', 'GET', `/projects/${P1}/documents`)).status === 200);
const legacyUp = await call('eng', 'POST', `/projects/${P1}/documents/upload-url`, { filename: 'a.pdf', contentType: 'application/pdf' });
check('existing project-document upload-url unchanged: a plain site engineer without manage_project_records is still refused (403)', legacyUp.status === 403, String(legacyUp.status));
const legacyUpPm = await call('pm', 'POST', `/projects/${P1}/documents/upload-url`, { filename: 'a.pdf', contentType: 'application/pdf' });
check('existing project-document upload-url still works for the project lead (200/201)', legacyUpPm.status === 200 || legacyUpPm.status === 201, String(legacyUpPm.status));
check('project list still works', (await call('eng', 'GET', '/projects')).status === 200);
check('project access enforcement still blocks a non-member from a project (enforce mode)', (await call('nobody', 'GET', `/projects/${P1}/documents`)).status === 403);
check('cross-company project access still blocked', (await call('bob', 'GET', `/projects/${P1}/documents`)).status >= 403);

console.log(`\n${pass} passed, ${fail} failed`);
if (fail) { console.log('FAILED:', failures.join(' | ')); process.exit(1); }
