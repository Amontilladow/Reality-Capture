import { useEffect, useMemo, useState } from 'react';
import { useMutation, useQuery, useQueryClient } from '@tanstack/react-query';
import { toPublicOwnerProfile, type OwnerProfileAdminView, type OwnerProfileContent, type OwnerProfileExperience } from '@engineeringos/types';
import { Alert } from '../../components/ui/Alert';
import { Button } from '../../components/ui/Button';
import { StatusBadge } from '../../components/ui/Badge';
import { AboutDeveloperView } from '../../components/owner-profile/AboutDeveloperView';
import { apiErrorMessage } from '../../lib/api/client';
import {
  getOwnerProfile, ownerProfileAudit, ownerProfileFileUrl, publishOwnerProfile, removeOwnerProfileFile, saveOwnerProfile,
  unpublishOwnerProfile, uploadOwnerProfileFile, type OwnerProfileFileKind,
} from '../../lib/api/owner-profile.api';

// About the Developer: the Platform Owner's profile editor, inside Future updates while the feature is in review.
// Everything is saved as a DRAFT; the public page only ever shows what was last published. The API answers 404 to
// anyone but the verified Platform Owner, so this screen grants nothing by itself.

const KEY = ['platform-owner-profile'];
const lines = (s: string) => s.split('\n').map((x) => x.trim()).filter(Boolean);
const newId = () => `exp-${Math.random().toString(36).slice(2, 10)}`;
const blankExperience = (): OwnerProfileExperience => ({
  id: newId(), employer: '', position: '', startDate: '', endDate: '', current: false, location: '', responsibilities: [], achievements: [],
});

function TextField({ label, value, onChange, hint, type = 'text', placeholder }: { label: string; value: string; onChange: (v: string) => void; hint?: string; type?: string; placeholder?: string }) {
  return (
    <label className="block space-y-2">
      <span className="field-label">{label}</span>
      <input className="field-input w-full" type={type} value={value} placeholder={placeholder} onChange={(e) => onChange(e.target.value)} />
      {hint && <span className="block text-xs text-ink-500">{hint}</span>}
    </label>
  );
}

function AreaField({ label, value, onChange, hint, rows = 4 }: { label: string; value: string; onChange: (v: string) => void; hint?: string; rows?: number }) {
  return (
    <label className="block space-y-2">
      <span className="field-label">{label}</span>
      <textarea className="field-input w-full" rows={rows} value={value} onChange={(e) => onChange(e.target.value)} />
      {hint && <span className="block text-xs text-ink-500">{hint}</span>}
    </label>
  );
}

function Panel({ title, children }: { title: string; children: React.ReactNode }) {
  return (
    <section className="panel p-4 sm:p-6 space-y-4" aria-label={title}>
      <h3 className="text-base font-semibold text-ink-100 font-display">{title}</h3>
      {children}
    </section>
  );
}

function ExperienceEditor({ value, onChange }: { value: OwnerProfileExperience[]; onChange: (v: OwnerProfileExperience[]) => void }) {
  const set = (i: number, patch: Partial<OwnerProfileExperience>) => onChange(value.map((e, j) => (j === i ? { ...e, ...patch } : e)));
  const move = (i: number, d: -1 | 1) => {
    const j = i + d;
    if (j < 0 || j >= value.length) return;
    const next = [...value];
    [next[i], next[j]] = [next[j], next[i]];
    onChange(next);
  };
  return (
    <div className="space-y-4">
      {value.length === 0 && <p className="text-sm text-ink-500">No roles yet. Add each role yourself; nothing is filled in for you.</p>}
      {value.map((e, i) => (
        <fieldset key={e.id} className="rounded-lg border border-ink-100/10 p-4 space-y-4" aria-label={`Role ${i + 1}`}>
          <div className="flex flex-wrap items-center gap-2">
            <legend className="flex-1 text-sm font-semibold text-ink-100">Role {i + 1}</legend>
            <Button type="button" variant="ghost" onClick={() => move(i, -1)} disabled={i === 0} aria-label={`Move role ${i + 1} up`}>Up</Button>
            <Button type="button" variant="ghost" onClick={() => move(i, 1)} disabled={i === value.length - 1} aria-label={`Move role ${i + 1} down`}>Down</Button>
            <Button type="button" variant="danger" onClick={() => onChange(value.filter((_, j) => j !== i))} aria-label={`Remove role ${i + 1}`}>Remove</Button>
          </div>
          <div className="grid gap-4 sm:grid-cols-2">
            <TextField label="Employer" value={e.employer} onChange={(v) => set(i, { employer: v })} />
            <TextField label="Position" value={e.position} onChange={(v) => set(i, { position: v })} />
            <TextField label="Start" value={e.startDate} onChange={(v) => set(i, { startDate: v })} placeholder="e.g. 2019" />
            <TextField label="End" value={e.current ? '' : e.endDate} onChange={(v) => set(i, { endDate: v })} placeholder={e.current ? 'Current role' : 'e.g. 2023'} />
            <TextField label="Location" value={e.location} onChange={(v) => set(i, { location: v })} />
            <label className="flex items-center gap-2 text-sm text-ink-300 self-end min-h-11">
              <input type="checkbox" checked={e.current} onChange={(ev) => set(i, { current: ev.target.checked, endDate: ev.target.checked ? '' : e.endDate })} />
              I work here now
            </label>
          </div>
          <AreaField label="Responsibilities" hint="One per line." value={e.responsibilities.join('\n')} onChange={(v) => set(i, { responsibilities: lines(v) })} />
          <AreaField label="Achievements in this role" hint="One per line." value={e.achievements.join('\n')} onChange={(v) => set(i, { achievements: lines(v) })} />
        </fieldset>
      ))}
      <Button type="button" variant="secondary" onClick={() => onChange([...value, blankExperience()])}>Add a role</Button>
    </div>
  );
}

function FileRow({ kind, label, present, hint, onChanged, disabled }: { kind: OwnerProfileFileKind; label: string; present: boolean; hint: string; onChanged: (v: OwnerProfileAdminView) => void; disabled?: boolean }) {
  const [error, setError] = useState<string | null>(null);
  const upload = useMutation({ mutationFn: (f: File) => uploadOwnerProfileFile(kind, f), onSuccess: (v) => { setError(null); onChanged(v); }, onError: (e) => setError(e instanceof Error && !('response' in e) ? e.message : apiErrorMessage(e)) });
  const remove = useMutation({ mutationFn: () => removeOwnerProfileFile(kind), onSuccess: onChanged, onError: (e) => setError(apiErrorMessage(e)) });
  const open = async () => { try { window.open((await ownerProfileFileUrl(kind)).url, '_blank', 'noopener'); } catch (e) { setError(apiErrorMessage(e)); } };
  return (
    <div className="space-y-2">
      <div className="flex flex-wrap items-center gap-2">
        <span className="flex-1 text-sm font-semibold text-ink-100">{label}</span>
        <StatusBadge tone={present ? 'success' : 'warning'} label={present ? 'Uploaded' : 'Placeholder'} dot />
      </div>
      <p className="text-xs text-ink-500">{hint}</p>
      <div className="flex flex-wrap gap-2">
        <label className={`btn-secondary ${disabled ? 'opacity-60 pointer-events-none' : 'cursor-pointer'}`}>
          {present ? 'Replace' : 'Upload'}
          <input type="file" className="sr-only" disabled={disabled} accept={kind === 'cv' ? 'application/pdf' : 'image/jpeg,image/png,image/webp'} aria-label={`${present ? 'Replace' : 'Upload'} ${label}`}
            onChange={(e) => { const f = e.target.files?.[0]; if (f) upload.mutate(f); e.target.value = ''; }} />
        </label>
        {present && <Button type="button" variant="ghost" onClick={open}>Open</Button>}
        {present && <Button type="button" variant="ghost" loading={remove.isPending} onClick={() => remove.mutate()}>Remove</Button>}
        {upload.isPending && <span className="text-sm text-ink-500 self-center">Uploading…</span>}
      </div>
      {error && <Alert tone="danger">{error}</Alert>}
    </div>
  );
}

export default function OwnerProfileEditor() {
  const qc = useQueryClient();
  const q = useQuery({ queryKey: KEY, queryFn: getOwnerProfile, retry: false });
  const audit = useQuery({ queryKey: [...KEY, 'audit'], queryFn: ownerProfileAudit, retry: false, enabled: q.isSuccess });
  const [draft, setDraft] = useState<OwnerProfileContent | null>(null);
  const [dirty, setDirty] = useState(false);
  const [showPreview, setShowPreview] = useState(false);
  const [photoUrl, setPhotoUrl] = useState<string | null>(null);
  const [notice, setNotice] = useState<string | null>(null);

  useEffect(() => { if (q.data && !dirty) setDraft(q.data.draft); }, [q.data, dirty]);
  useEffect(() => {
    let live = true;
    if (q.data?.hasPhoto) ownerProfileFileUrl('photo').then((r) => live && setPhotoUrl(r.url)).catch(() => live && setPhotoUrl(null));
    else setPhotoUrl(null);
    return () => { live = false; };
  }, [q.data?.hasPhoto, q.data?.updatedAt]);

  const accept = (v: OwnerProfileAdminView, msg?: string) => {
    qc.setQueryData(KEY, v);
    void qc.invalidateQueries({ queryKey: [...KEY, 'audit'] });
    if (msg) setNotice(msg);
  };
  const save = useMutation({ mutationFn: (c: OwnerProfileContent) => saveOwnerProfile(c), onSuccess: (v) => { setDirty(false); setDraft(v.draft); accept(v, 'Draft saved. The public page has not changed.'); } });
  const publish = useMutation({ mutationFn: publishOwnerProfile, onSuccess: (v) => accept(v, 'Published. This draft is now the public version.') });
  const unpublish = useMutation({ mutationFn: unpublishOwnerProfile, onSuccess: (v) => accept(v, 'Unpublished. The public page is down.') });

  const previewProfile = useMemo(
    () => (draft && q.data ? toPublicOwnerProfile(draft, { hasPhoto: q.data.hasPhoto, hasCv: q.data.hasCv, publishedAt: null }) : null),
    [draft, q.data],
  );

  if (q.isLoading) return <p className="text-sm text-ink-500">Loading…</p>;
  if (q.isError) return <Alert tone="danger">{apiErrorMessage(q.error)}</Alert>;
  if (!q.data || !draft) return null;
  const v = q.data;
  const edit = (patch: Partial<OwnerProfileContent>) => { setDraft({ ...draft, ...patch }); setDirty(true); setNotice(null); };
  const err = save.error ?? publish.error ?? unpublish.error;

  return (
    <div className="space-y-6">
      <Alert tone="info">
        In review inside Future updates. Only you can open this tab. Nothing is public until migration 141 is released, the public
        address is added and the server switch is on (see the About the Developer item in the list).
      </Alert>

      {!v.storageReady && (
        <Alert tone="warning">
          Migration 141 is held, so nothing can be saved yet. You can fill in the fields and use Preview to see the page; your
          edits stay in this browser tab only.
        </Alert>
      )}

      <Panel title="Platform Owner identity">
        <dl className="grid gap-4 sm:grid-cols-2 text-sm">
          <div><dt className="text-ink-500">Display name</dt><dd className="text-ink-100">{draft.displayName}</dd></div>
          <div><dt className="text-ink-500">Position</dt><dd className="text-ink-100">{draft.position || '—'}</dd></div>
          <div><dt className="text-ink-500">Platform</dt><dd className="text-ink-100">{v.identity.platform}</dd></div>
          <div><dt className="text-ink-500">Access level</dt><dd className="text-ink-100">{v.identity.accessLevel}{v.identity.companyRole === 'super_admin' ? ' (Super Admin)' : ''}</dd></div>
          <div><dt className="text-ink-500">All projects</dt><dd className="text-ink-100">{v.identity.allProjects ? 'Yes, through your company role' : 'No'}</dd></div>
          <div><dt className="text-ink-500">How it is assigned</dt><dd className="text-ink-100">Server configuration, checked against your account on every request. It cannot be self-assigned.</dd></div>
        </dl>
      </Panel>

      <div className="panel p-4 sm:p-6 flex flex-wrap items-center gap-2">
        <div className="flex-1 min-w-[12rem] space-y-2">
          <StatusBadge tone={v.published ? 'success' : 'neutral'} label={v.published ? 'Published' : 'Not published'} dot />
          <p className="text-xs text-ink-500">
            {v.published && v.unpublishedChanges ? 'The draft has changes that are not public yet. ' : ''}
            Public route switch: {v.publicRouteOn ? 'on' : 'off'}.
          </p>
        </div>
        <Button type="button" variant="secondary" onClick={() => setShowPreview((x) => !x)}>{showPreview ? 'Back to editing' : 'Preview'}</Button>
        <Button type="button" loading={save.isPending} disabled={!dirty || !v.storageReady} onClick={() => save.mutate(draft)}>Save draft</Button>
        <Button type="button" variant="secondary" loading={publish.isPending} disabled={dirty || !v.storageReady} title={dirty ? 'Save the draft first' : undefined} onClick={() => publish.mutate()}>Publish</Button>
        {v.published && <Button type="button" variant="danger" loading={unpublish.isPending} onClick={() => unpublish.mutate()}>Unpublish</Button>}
      </div>
      {notice && <Alert tone="success">{notice}</Alert>}
      {err && <Alert tone="danger">{apiErrorMessage(err)}</Alert>}

      {showPreview && previewProfile ? (
        <div aria-label="Preview of the public page">
          <p className="text-xs text-ink-500 pb-2">Preview of your unsaved draft. Dashed boxes are placeholders; they never appear on the public page, where empty parts are left out.</p>
          <AboutDeveloperView profile={previewProfile} mode="preview" photoUrl={photoUrl} cvUrl={null} />
        </div>
      ) : (
        <>
          <Panel title="Hero">
            <div className="grid gap-4 sm:grid-cols-2">
              <TextField label="Display name" value={draft.displayName} onChange={(x) => edit({ displayName: x })} />
              <TextField label="Position" value={draft.position} onChange={(x) => edit({ position: x })} />
            </div>
            <TextField label="Professional headline" value={draft.headline} onChange={(x) => edit({ headline: x })} hint="One line under your name." />
            <AreaField label="Short executive introduction" value={draft.introduction} onChange={(x) => edit({ introduction: x })} />
            <FileRow kind="photo" label="Profile photograph" present={v.hasPhoto} hint="JPEG, PNG or WebP, up to 5 MB." disabled={!v.storageReady} onChanged={(nv) => accept(nv, 'Photo saved to the draft.')} />
            <FileRow kind="cv" label="CV (PDF)" present={v.hasCv} hint="PDF only, up to 10 MB. Only the CV you publish is downloadable by the public." disabled={!v.storageReady} onChanged={(nv) => accept(nv, 'CV saved to the draft.')} />
            <TextField label="CV download file name" value={draft.cvFilename} onChange={(x) => edit({ cvFilename: x })} hint="Saved with .pdf at the end." />
          </Panel>

          <Panel title="Professional profile">
            {draft.profile.map((p, i) => (
              <AreaField key={p.topic} label={p.topic} value={p.text} onChange={(x) => edit({ profile: draft.profile.map((b, j) => (j === i ? { ...b, text: x } : b)) })} />
            ))}
          </Panel>

          <Panel title="Professional experience">
            <ExperienceEditor value={draft.experience} onChange={(x) => edit({ experience: x })} />
          </Panel>

          <Panel title="Achievements and expertise">
            <AreaField label="Professional achievements" hint="One per line." value={draft.achievements.join('\n')} onChange={(x) => edit({ achievements: lines(x) })} />
            <AreaField label="Areas of expertise" hint="One per line." rows={8} value={draft.expertise.join('\n')} onChange={(x) => edit({ expertise: lines(x) })} />
          </Panel>

          <Panel title="M4OS: the product">
            <AreaField label="Vision" value={draft.productVision} onChange={(x) => edit({ productVision: x })} />
            <AreaField label="Why you built it" value={draft.productMotivation} onChange={(x) => edit({ productMotivation: x })} />
            <TextField label="Product website" type="url" value={draft.productUrl} onChange={(x) => edit({ productUrl: x })} hint="https only." />
          </Panel>

          <Panel title="Contact">
            <TextField label="Professional email" type="email" value={draft.contactEmail} onChange={(x) => edit({ contactEmail: x })} />
            <TextField label="LinkedIn profile" type="url" value={draft.linkedinUrl} onChange={(x) => edit({ linkedinUrl: x })} hint="Must be a linkedin.com link." />
            <div className="grid gap-4 sm:grid-cols-2">
              <TextField label="Optional contact link label" value={draft.contactLinkLabel} onChange={(x) => edit({ contactLinkLabel: x })} />
              <TextField label="Optional contact link" type="url" value={draft.contactLinkUrl} onChange={(x) => edit({ contactLinkUrl: x })} hint="https only." />
            </div>
          </Panel>
        </>
      )}

      <Panel title="Activity">
        {audit.data && audit.data.length > 0 ? (
          <ul className="space-y-2 text-sm text-ink-300">
            {audit.data.slice(0, 20).map((a, i) => (
              <li key={`${a.createdAt}-${i}`} className="tabular-nums">{new Date(a.createdAt).toLocaleString('en-GB')} · {a.action.replace('owner_profile.', '').replace(/_/g, ' ')}</li>
            ))}
          </ul>
        ) : <p className="text-sm text-ink-500">No changes yet.</p>}
      </Panel>
    </div>
  );
}
