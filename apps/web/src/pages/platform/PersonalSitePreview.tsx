import { useState, type ChangeEvent, type ReactNode } from 'react';
import { useMutation, useQuery, useQueryClient } from '@tanstack/react-query';
import type { OwnerProfileContent } from '@engineeringos/types';
import { Alert } from '../../components/ui/Alert';
import { Tabs } from '../../components/ui/Tabs';
import { apiErrorMessage } from '../../lib/api/client';
import { getOwnerProfile, ownerProfileFileUrl, ownerProfileImageUrls, saveOwnerProfile } from '../../lib/api/owner-profile.api';
import { SitePicturesPanel } from './SitePicturesPanel';
import { PersonalSiteView } from '../../components/personal-site/PersonalSiteView';
import {
  isEmptyDraft, PERSONAL_SITE_PAGES, previewDataFromDraft, readStartingDraft, type PersonalSitePage,
} from '../../components/personal-site/personal-site-data';

// Future updates > Personal website (owner only; the page and the API answer 404 to anyone else).
// A working preview of moe.m4os.com before it has any public address (owner's spec, 27 Dec 2026). It renders the
// same component the public site uses, in preview mode, so placeholders and held-back portfolio items show here
// and nowhere else.
//
// The repository is public, so the owner's career facts are not in the code. He loads his starting draft (a JSON
// file kept privately) here; it is read in this browser only and goes nowhere unless he presses Save as draft,
// which is the normal owner-only save and is available once migration 141 is released. Nothing here publishes.

type Source = 'draft' | 'file';
type Width = 'desktop' | 'mobile';

export default function PersonalSitePreview() {
  const qc = useQueryClient();
  const admin = useQuery({ queryKey: ['owner-profile'], queryFn: getOwnerProfile, retry: false });
  const ready = !!admin.data?.storageReady;
  // Short-lived owner-only links, so the preview shows the real photo and pictures from the saved draft.
  const photo = useQuery({ queryKey: ['owner-profile', 'photo-url', admin.data?.updatedAt], queryFn: () => ownerProfileFileUrl('photo'), enabled: ready && !!admin.data?.hasPhoto, retry: false, staleTime: 240_000 });
  const images = useQuery({ queryKey: ['owner-profile', 'images', admin.data?.updatedAt], queryFn: ownerProfileImageUrls, enabled: ready, retry: false, staleTime: 240_000 });
  const [page, setPage] = useState<PersonalSitePage>('home');
  const [width, setWidth] = useState<Width>('desktop');
  const [loaded, setLoaded] = useState<{ name: string; content: OwnerProfileContent } | null>(null);
  const [fileError, setFileError] = useState<string | null>(null);
  const [choice, setChoice] = useState<Source | null>(null);
  const save = useMutation({
    mutationFn: (content: OwnerProfileContent) => saveOwnerProfile(content),
    onSuccess: (v) => { qc.setQueryData(['owner-profile'], v); setChoice('draft'); },
  });

  if (admin.isLoading) return <p className="text-sm text-ink-500">Loading…</p>;
  if (admin.isError || !admin.data) return <Alert tone="danger">{apiErrorMessage(admin.error)}</Alert>;

  const view = admin.data;
  const draftEmpty = isEmptyDraft(view.draft);
  const source: Source = choice ?? (loaded ? 'file' : 'draft');
  const content = source === 'file' && loaded ? loaded.content : view.draft;
  const data = previewDataFromDraft(content, { hasPhoto: view.hasPhoto, hasCv: view.hasCv });

  const onFile = async (e: ChangeEvent<HTMLInputElement>) => {
    const file = e.target.files?.[0];
    e.target.value = '';
    if (!file) return;
    try {
      setLoaded({ name: file.name, content: await readStartingDraft(file) });
      setFileError(null);
      setChoice('file');
    } catch (err) {
      setFileError(err instanceof Error ? err.message : 'That file could not be read.');
    }
  };

  const renderLink = (to: PersonalSitePage, children: ReactNode, className: string, current: boolean) => (
    <button type="button" className={className} aria-current={current ? 'page' : undefined} onClick={() => setPage(to)}>{children}</button>
  );

  return (
    <div className="space-y-4">
      <div className="panel p-4 sm:p-6 space-y-4">
        <h2 className="text-base font-semibold text-ink-100 font-display">moe.m4os.com preview</h2>
        <p className="text-sm text-ink-300">
          Your personal website as visitors would see it, with every missing detail shown as a dashed placeholder. It is
          separate from www.m4os.com/about and has no public address yet: nothing here is published.
        </p>
        <ul className="list-disc pl-6 text-sm text-ink-300 space-y-2">
          <li>Content comes from the same draft as About the Developer, so a fact is written once.</li>
          <li>Portfolio items stay hidden on the public site until you mark each one as authorised.</li>
          <li>The public site has no owner controls, only an Enter M4OS link to the normal sign-in page; editing stays here, behind your owner identity.</li>
        </ul>
        <div className="flex flex-wrap items-center gap-4">
          <label className="btn-secondary cursor-pointer">
            Load starting draft file
            <input type="file" accept="application/json,.json" className="sr-only" onChange={onFile} aria-label="Load starting draft file" />
          </label>
          {loaded && (
            <Tabs
              items={[{ key: 'file', label: 'Loaded file' }, { key: 'draft', label: 'Your saved draft' }]}
              active={source}
              onChange={(k) => setChoice(k as Source)}
            />
          )}
          <Tabs items={[{ key: 'desktop', label: 'Desktop' }, { key: 'mobile', label: 'Mobile' }]} active={width} onChange={(k) => setWidth(k as Width)} />
        </div>
        {fileError && <Alert tone="danger">{fileError}</Alert>}
        {source === 'file' && loaded && (
          <Alert tone="info">
            Showing {loaded.name}, read in this browser only. {view.storageReady
              ? 'Save it as your draft to edit it on the About the Developer tab.'
              : 'Saving opens once migration 141 is released.'}
          </Alert>
        )}
        {source === 'file' && loaded && view.storageReady && (
          <div>
            <button type="button" className="btn-primary" disabled={save.isPending} onClick={() => save.mutate(loaded.content)}>
              {save.isPending ? 'Saving…' : 'Save as draft'}
            </button>
            {save.isError && <p className="pt-2 text-sm text-danger">{apiErrorMessage(save.error)}</p>}
          </div>
        )}
        {source === 'draft' && draftEmpty && (
          <Alert tone="warning">
            Your saved draft is empty{view.storageReady ? '' : ' (saving opens once migration 141 is released)'}. Load your
            starting draft file to see the site with your details.
          </Alert>
        )}
      </div>

      {source === 'draft' && !draftEmpty && <SitePicturesPanel view={view} urls={images.data ?? {}} />}

      <nav aria-label="Preview pages" className="flex flex-wrap gap-2">
        {PERSONAL_SITE_PAGES.map((p) => (
          <button key={p.key} type="button" onClick={() => setPage(p.key)} aria-pressed={page === p.key}
            className={page === p.key ? 'btn-primary' : 'btn-secondary'}>{p.label}</button>
        ))}
      </nav>

      <div className={`mx-auto overflow-hidden rounded-xl border border-ink-100/10 ${width === 'mobile' ? 'max-w-[390px]' : 'w-full'}`} data-testid="personal-site-frame">
        <PersonalSiteView data={data} mode="preview" page={page} renderLink={renderLink}
          photoUrl={photo.data?.url ?? null} imageUrl={(id) => images.data?.[id] ?? null} />
      </div>
    </div>
  );
}
