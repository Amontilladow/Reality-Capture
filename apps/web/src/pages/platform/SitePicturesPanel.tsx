import { useState } from 'react';
import { useMutation, useQueryClient } from '@tanstack/react-query';
import type { OwnerProfileAdminView, OwnerProfileContent } from '@engineeringos/types';
import { Alert } from '../../components/ui/Alert';
import { apiErrorMessage } from '../../lib/api/client';
import { removeOwnerProfileImage, saveOwnerProfile, uploadOwnerProfileImage } from '../../lib/api/owner-profile.api';

// Future updates > Personal website: the pictures of moe.m4os.com other than the main photo. One picture per project
// card (a line drawing of the building type shows where there is none) and a second portrait beside How I work.
// Each upload is checked on its bytes like the main photo and saved into the draft at once; like every other change,
// it reaches the public site only when the owner publishes, and a project's picture only when that project is
// authorised.

type Slot = { key: string; label: string; imageId: string };

const errorText = (e: unknown) => (e instanceof Error && !('response' in e) ? e.message : apiErrorMessage(e));

export function SitePicturesPanel({ view, urls }: { view: OwnerProfileAdminView; urls: Record<string, string> }) {
  const qc = useQueryClient();
  const [error, setError] = useState<string | null>(null);
  const [busy, setBusy] = useState<string | null>(null);
  const draft = view.draft;
  const slots: Slot[] = [
    { key: 'second', label: 'Second photo (beside How I work)', imageId: draft.personalSite.secondPhotoId },
    ...draft.personalSite.portfolio.map((p) => ({ key: p.id, label: p.authorised ? p.title : `${p.title} (hidden on the public site)`, imageId: p.imageId })),
  ];

  const withImage = (content: OwnerProfileContent, key: string, imageId: string): OwnerProfileContent => ({
    ...content,
    personalSite: key === 'second'
      ? { ...content.personalSite, secondPhotoId: imageId }
      : { ...content.personalSite, portfolio: content.personalSite.portfolio.map((p) => (p.id === key ? { ...p, imageId } : p)) },
  });

  const change = useMutation({
    mutationFn: async ({ slot, file }: { slot: Slot; file: File | null }) => {
      const imageId = file ? await uploadOwnerProfileImage(file) : '';
      const saved = await saveOwnerProfile(withImage(draft, slot.key, imageId));
      // The replaced picture goes now unless the public page still shows it (then it goes on the next publish).
      if (slot.imageId) await removeOwnerProfileImage(slot.imageId).catch(() => undefined);
      return saved;
    },
    onMutate: ({ slot }) => { setBusy(slot.key); setError(null); },
    onSuccess: (v) => { qc.setQueryData(['owner-profile'], v); qc.invalidateQueries({ queryKey: ['owner-profile', 'images'] }); },
    onError: (e) => setError(errorText(e)),
    onSettled: () => setBusy(null),
  });

  if (!view.storageReady) return null;
  return (
    <div className="panel p-4 sm:p-6 space-y-4">
      <h2 className="text-base font-semibold text-ink-100 font-display">Site pictures</h2>
      <p className="text-sm text-ink-300">
        A picture for each project card, and a second photo of you lower on the home page. JPEG, PNG or WebP up to 5 MB.
        Each change is saved to your draft straight away and goes live when you publish.
      </p>
      {error && <Alert tone="danger">{error}</Alert>}
      <ul className="grid gap-4 sm:grid-cols-2 lg:grid-cols-3">
        {slots.map((slot) => {
          const url = slot.imageId ? urls[slot.imageId] : undefined;
          const pending = busy === slot.key;
          return (
            <li key={slot.key} className="flex gap-4 rounded-lg border border-ink-100/10 bg-base-800 p-4">
              <div className="h-16 w-24 shrink-0 overflow-hidden rounded-md bg-base-900">
                {url ? <img src={url} alt="" className="h-full w-full object-cover" /> : <span className="flex h-full items-center justify-center text-xs text-ink-500">{slot.imageId ? '…' : 'Drawing'}</span>}
              </div>
              <div className="min-w-0 flex-1 space-y-2">
                <p className="text-sm font-semibold text-ink-100">{slot.label}</p>
                <div className="flex flex-wrap gap-2">
                  <label className={`btn-secondary ${busy ? 'opacity-60 pointer-events-none' : 'cursor-pointer'}`}>
                    {pending ? 'Saving…' : slot.imageId ? 'Replace' : 'Add picture'}
                    <input type="file" className="sr-only" disabled={!!busy} accept="image/jpeg,image/png,image/webp"
                      aria-label={`${slot.imageId ? 'Replace' : 'Add'} picture: ${slot.label}`}
                      onChange={(e) => { const f = e.target.files?.[0]; if (f) change.mutate({ slot, file: f }); e.target.value = ''; }} />
                  </label>
                  {slot.imageId && (
                    <button type="button" className="btn-ghost" disabled={!!busy} onClick={() => change.mutate({ slot, file: null })}>Remove</button>
                  )}
                </div>
              </div>
            </li>
          );
        })}
      </ul>
    </div>
  );
}
