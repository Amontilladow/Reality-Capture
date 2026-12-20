import { useEffect, useRef, useState } from 'react';
import { useMutation, useQuery, useQueryClient } from '@tanstack/react-query';
import { Modal } from '../ui/Modal';
import { Listbox } from '../ui/Listbox';
import { apiErrorMessage } from '../../lib/api/client';
import { showToast } from '../../store/toast.store';
import { createQrLink, listQrLinks, qrLinkUrl, revokeQrLink, type QrAccessMode, type QrEntityType, type QrLinkCreated } from '../../lib/api/qr-links.api';
import { qrToCanvas, qrToSvg } from '../../lib/qr-image';

// "Share with QR": makes a link to one drawing or document, shows it as a QR code with the M4OS mark in the
// middle, and lists/turns off the links that already exist. The code is shown once, when it is made (only a hash of
// the link is kept on the server), so a new share is a new link.

const EXPIRY: { value: string; label: string }[] = [
  { value: '7', label: '7 days' }, { value: '30', label: '30 days' }, { value: '90', label: '90 days' }, { value: '365', label: '1 year' },
];

function save(blob: Blob, name: string) {
  const url = URL.createObjectURL(blob);
  const a = document.createElement('a');
  a.href = url; a.download = name;
  document.body.appendChild(a); a.click(); a.remove();
  window.setTimeout(() => URL.revokeObjectURL(url), 10_000);
}

export function ShareQrModal({ open, onClose, entityType, entityId, projectId, title }: {
  open: boolean; onClose: () => void; entityType: QrEntityType; entityId: string; projectId?: string; title: string;
}) {
  const qc = useQueryClient();
  const [mode, setMode] = useState<QrAccessMode>('members');
  const [days, setDays] = useState('30');
  const [understood, setUnderstood] = useState(false);
  const [created, setCreated] = useState<{ link: QrLinkCreated; url: string; png: string; started: number } | null>(null);
  const [error, setError] = useState('');

  // Bumped whenever the dialog opens, closes or moves to another item, so a link that finishes creating late is ignored.
  const session = useRef(0);
  useEffect(() => {
    session.current += 1;
    if (open) { setCreated(null); setError(''); setMode('members'); setDays('30'); setUnderstood(false); }
  }, [open, entityId]);

  const chooseMode = (next: QrAccessMode) => {
    setMode(next);
    if (next === 'public' && days === 'none') setDays('30'); // a public link always has an end date
  };
  const copy = async (text: string) => {
    try { await navigator.clipboard.writeText(text); showToast('Link copied', 'success'); } catch { showToast('Could not copy. Select the link and copy it by hand.', 'danger'); }
  };
  const download = async (make: () => Promise<Blob>, name: string) => {
    try { save(await make(), name); } catch { showToast('Could not make the file. Try again.', 'danger'); }
  };

  const links = useQuery({ queryKey: ['qr-links', entityType, entityId], queryFn: () => listQrLinks(entityType, entityId), enabled: open });

  const create = useMutation({
    mutationFn: async () => {
      const started = session.current;
      const link = await createQrLink({
        entityType, entityId, projectId, accessMode: mode,
        expiresInDays: mode === 'public' || days !== 'none' ? Number(days) : undefined,
      });
      const url = qrLinkUrl(link.token);
      // The link already exists on the server, so a picture that cannot be drawn must not hide it.
      const png = await qrToCanvas(url, 1024).then((c) => c.toDataURL('image/png')).catch(() => '');
      return { link, url, png, started };
    },
    onSuccess: (result) => {
      if (result.started !== session.current) return;
      setCreated(result); setError(''); void qc.invalidateQueries({ queryKey: ['qr-links', entityType, entityId] }); },
    onError: (err) => setError(apiErrorMessage(err)),
  });

  const revoke = useMutation({
    mutationFn: (id: string) => revokeQrLink(id),
    onSuccess: (_r, id) => {
      if (created?.link.id === id) setCreated(null); // do not leave a working-looking QR on screen for a link that is now off
      void qc.invalidateQueries({ queryKey: ['qr-links', entityType, entityId] }); showToast('Link turned off', 'success');
    },
    onError: (err) => showToast(apiErrorMessage(err), 'danger'),
  });

  const fileBase = `QR ${title}`.replace(/[^\p{L}\p{N} ._-]/gu, '').trim() || 'QR code';
  const needsConfirm = mode === 'public';

  return (
    <Modal open={open} onClose={onClose} title="Share with QR" wide>
      <div className="space-y-4">
        <p className="text-xs text-ink-500">
          Makes a link to <span className="text-ink-100">{title}</span> that you can send or print as a QR code. Anyone who opens it
          can view and download the current file{entityType === 'site_drawing' ? ' with its status stamp' : ''}.
        </p>

        {created ? (
          <div className="space-y-4">
            <div className="flex flex-col sm:flex-row gap-4 items-start">
              {created.png
                ? <img src={created.png} alt="QR code for the share link" className="w-48 h-48 bg-white shrink-0" />
                : <div className="w-48 h-48 shrink-0 border border-base-600 p-2 text-xs text-ink-500">The picture could not be drawn. The link below works.</div>}
              <div className="space-y-2 min-w-0 flex-1">
                <div className="text-xs text-ink-500">Link</div>
                <div className="field-input text-xs !py-2 break-all select-all">{created.url}</div>
                <div className="flex flex-wrap gap-2">
                  <button type="button" className="btn-primary !px-4 !py-2" onClick={() => void copy(created.url)}>Copy link</button>
                  {typeof navigator.share === 'function' && (
                    <button type="button" className="btn-secondary !px-4 !py-2" onClick={() => void navigator.share({ title, url: created.url }).catch(() => undefined)}>Share…</button>
                  )}
                  <button type="button" className="btn-secondary !px-4 !py-2" disabled={!created.png} onClick={() => void download(() => fetch(created.png).then((r) => r.blob()), `${fileBase}.png`)}>Download PNG</button>
                  <button type="button" className="btn-secondary !px-4 !py-2" onClick={() => void download(() => qrToSvg(created.url).then((svg) => new Blob([svg], { type: 'image/svg+xml' })), `${fileBase}.svg`)}>Download SVG</button>
                </div>
                <p className="text-xs text-ink-500">
                  {created.link.accessMode === 'public' ? 'Anyone with this link can open it' : 'Only signed-in M4OS users of your company can open it'}
                  {created.link.expiresAt ? `, until ${new Date(created.link.expiresAt).toLocaleDateString()}` : ', with no end date'}.
                  The QR code is shown only now; to share again, make a new link.
                </p>
              </div>
            </div>
            <button type="button" className="btn-ghost !px-2 !py-2 text-xs" onClick={() => setCreated(null)}>Make another link</button>
          </div>
        ) : (
          <div className="space-y-4">
            <fieldset className="space-y-2">
              <legend className="text-sm font-medium text-ink-100">Who can open it</legend>
              <label className="flex items-start gap-2 text-xs text-ink-300">
                <input type="radio" name="qr-mode" checked={mode === 'members'} onChange={() => chooseMode('members')} className="mt-2" />
                <span><span className="font-medium text-ink-100">M4OS users only</span><br />They must sign in to your company's M4OS. Recommended.</span>
              </label>
              <label className="flex items-start gap-2 text-xs text-ink-300">
                <input type="radio" name="qr-mode" checked={mode === 'public'} onChange={() => chooseMode('public')} className="mt-2" />
                <span><span className="font-medium text-ink-100">Anyone with the link</span><br />For people without an M4OS account. Managers only, and it always has an end date.</span>
              </label>
            </fieldset>
            <label className="block text-xs text-ink-500 space-y-2">
              Link works for
              <Listbox aria-label="Link works for" className="field-input text-xs !py-2" value={days} onChange={(e) => setDays(e.target.value)}>
                {mode === 'members' && <option value="none">No end date</option>}
                {EXPIRY.map((o) => <option key={o.value} value={o.value}>{o.label}</option>)}
              </Listbox>
            </label>
            {needsConfirm && (
              <label className="flex items-start gap-2 text-xs text-warn">
                <input type="checkbox" checked={understood} onChange={(e) => setUnderstood(e.target.checked)} className="mt-2" />
                <span>I understand that anyone who gets this link, or sees this QR code, can open and download the file until it ends or I turn it off.</span>
              </label>
            )}
            {error && <p className="text-xs text-danger" role="alert">{error}</p>}
            <button type="button" className="btn-primary" disabled={create.isPending || (needsConfirm && !understood)} onClick={() => create.mutate()}>
              {create.isPending ? 'Making link…' : 'Make link and QR code'}
            </button>
          </div>
        )}

        <div className="space-y-2">
          <div className="font-display text-sm font-bold text-ink-100">Links already made</div>
          {links.isLoading && <p className="text-xs text-ink-500">Loading…</p>}
          {links.data && links.data.length === 0 && <p className="text-xs text-ink-500">None yet.</p>}
          {links.data?.map((l) => (
            <div key={l.id} className="flex items-center justify-between gap-2 border border-base-600 p-2 text-xs">
              <div className="min-w-0">
                <div className="text-ink-100">
                  {l.accessMode === 'public' ? 'Anyone with the link' : 'M4OS users only'}
                  <span className={`ml-2 ${l.state === 'active' ? 'text-success' : 'text-ink-500'}`}>{l.state === 'active' ? 'On' : l.state === 'expired' ? 'Expired' : 'Turned off'}</span>
                </div>
                <div className="text-ink-500">
                  {new Date(l.createdAt).toLocaleDateString()}{l.createdByName ? ` by ${l.createdByName}` : ''}
                  {l.expiresAt ? `, ends ${new Date(l.expiresAt).toLocaleDateString()}` : ''}. {l.viewCount} views, {l.downloadCount} downloads.
                </div>
              </div>
              {l.state === 'active' && l.canRevoke && (
                <button type="button" className="btn-danger !px-2 !py-2 shrink-0" disabled={revoke.isPending} onClick={() => revoke.mutate(l.id)}>Turn off</button>
              )}
            </div>
          ))}
        </div>
      </div>
    </Modal>
  );
}
