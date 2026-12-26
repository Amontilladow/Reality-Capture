import { useRef, useState } from 'react';
import { useMutation, useQuery, useQueryClient } from '@tanstack/react-query';
import { apiErrorMessage } from '../../lib/api/client';
import { showToast } from '../../store/toast.store';
import { getSignature, removeSignature, saveSignature } from '../../lib/api/requests.api';
import { requestKeys } from '../../lib/query-keys';

// The signature is shrunk in the browser so it stays small; it is placed on a form only when its owner approves.
async function toSignatureDataUrl(file: File): Promise<string> {
  const bmp = await createImageBitmap(file);
  for (const [w, h] of [[500, 180], [380, 140], [280, 100]]) {
    const scale = Math.min(w / bmp.width, h / bmp.height, 1);
    const c = document.createElement('canvas');
    c.width = Math.max(1, Math.round(bmp.width * scale)); c.height = Math.max(1, Math.round(bmp.height * scale));
    c.getContext('2d')!.drawImage(bmp, 0, 0, c.width, c.height);
    const url = c.toDataURL('image/png');
    if ((url.length * 3) / 4 < 68 * 1024) return url;
  }
  throw new Error('The image is too detailed. Use a signature on a plain white or transparent background.');
}

export function SignatureCard({ compact = false }: { compact?: boolean }) {
  const qc = useQueryClient();
  const input = useRef<HTMLInputElement>(null);
  const [error, setError] = useState('');
  const sig = useQuery({ queryKey: requestKeys.signature(), queryFn: getSignature });
  const save = useMutation({
    mutationFn: async (f: File) => saveSignature(await toSignatureDataUrl(f)),
    onSuccess: () => { void qc.invalidateQueries({ queryKey: requestKeys.signature() }); showToast('Signature saved', 'success'); setError(''); },
    onError: (e) => setError(e instanceof Error && !('response' in e) ? e.message : apiErrorMessage(e)),
  });
  const remove = useMutation({ mutationFn: removeSignature, onSuccess: () => { void qc.invalidateQueries({ queryKey: requestKeys.signature() }); showToast('Signature removed', 'success'); } });
  return (
    <section className="space-y-4" data-testid="signature-card">
      {compact ? <h3 className="field-label">Your signature</h3> : <h2 className="text-lg font-medium text-ink-100">My signature</h2>}
      <p className="text-sm text-ink-500">Upload a picture of your signature (PNG or JPG, ideally on a plain background). It prints on both the leave and the IT forms when you submit or approve a request. No one else can use it.</p>
      {sig.data && <img src={sig.data.dataUrl} alt="Your saved signature" className="h-20 bg-white rounded border border-base-600 p-2" />}
      <div className="flex gap-2">
        <input ref={input} type="file" accept="image/png,image/jpeg" className="hidden" onChange={(e) => { const f = e.target.files?.[0]; if (f) save.mutate(f); e.target.value = ''; }} />
        <button className="btn-secondary" disabled={save.isPending} onClick={() => input.current?.click()}>{sig.data ? 'Replace signature' : 'Upload signature'}</button>
        {sig.data && <button className="btn-ghost text-danger" onClick={() => remove.mutate()}>Remove</button>}
      </div>
      {error && <p role="alert" className="field-error">{error}</p>}
    </section>
  );
}

