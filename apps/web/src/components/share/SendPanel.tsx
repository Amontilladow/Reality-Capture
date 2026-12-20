import { useEffect, useRef, useState } from 'react';
import { Link } from 'react-router-dom';
import { Button } from '../ui/Button';
import { Alert } from '../ui/Alert';
import { FileRow, ProgressBar } from './FileRow';
import { buildShareLink, deriveKeys, randomId } from '../../lib/share/crypto';
import { formatBytes } from '../../lib/format';
import { LiveSender, type ReceiverView } from '../../lib/share/live';
import { STORED_MAX_BYTES, STORED_TTL_DAYS, deleteMyShare, uploadStored } from '../../lib/share/stored';
import { apiErrorMessage } from '../../lib/api/client';
import { savedLinks } from '../../lib/share/saved-links';
import { shareHandoff } from '../../lib/share/handoff';
import { qrToCanvas } from '../../lib/qr-image';

type Upload =
  | { state: 'off'; reason?: string }
  | { state: 'uploading'; done: number; total: number }
  | { state: 'ready'; expiresAt: string }
  | { state: 'failed'; message: string };

export function SendPanel({ signedIn, onStoredChange }: { signedIn: boolean; onStoredChange?: () => void }) {
  const [files, setFiles] = useState<File[] | null>(null);
  const [keep, setKeep] = useState(true);
  const [link, setLink] = useState('');
  const [copied, setCopied] = useState(false);
  const [receivers, setReceivers] = useState<ReceiverView[]>([]);
  const [upload, setUpload] = useState<Upload>({ state: 'off' });
  const [dragOver, setDragOver] = useState(false);
  const sender = useRef<LiveSender | null>(null);
  const abort = useRef<AbortController | null>(null);
  const shareId = useRef('');

  useEffect(() => () => { sender.current?.stop(); abort.current?.abort(); }, []);

  // A PDF handed over by Scan & Share starts at once (user test 19 Dec
  // 2026: Scan & Share had no share step).
  useEffect(() => {
    const handed = shareHandoff.take();
    if (handed?.length) void start(handed);
    // eslint-disable-next-line react-hooks/exhaustive-deps
  }, []);

  // The link as a QR code, so someone on site can scan it from this screen.
  const [qr, setQr] = useState('');
  useEffect(() => {
    if (!link) { setQr(''); return; }
    let live = true;
    qrToCanvas(link, 512).then((c) => { if (live) setQr(c.toDataURL('image/png')); }).catch(() => undefined);
    return () => { live = false; };
  }, [link]);

  // Warn before leaving while a live transfer or an upload is in progress.
  useEffect(() => {
    const warn = (e: BeforeUnloadEvent) => {
      if (sender.current?.busy || upload.state === 'uploading' || (files && upload.state !== 'ready')) { e.preventDefault(); e.returnValue = ''; }
    };
    window.addEventListener('beforeunload', warn);
    return () => window.removeEventListener('beforeunload', warn);
  }, [upload.state, files]);

  async function start(picked: File[]) {
    if (!picked.length) return;
    const id = randomId(16);
    const rawKey = crypto.getRandomValues(new Uint8Array(16));
    const keys = await deriveKeys(rawKey);
    const url = buildShareLink(id, rawKey);
    shareId.current = id;
    setFiles(picked);
    setLink(url);
    sender.current = new LiveSender(id, keys.signal, picked, setReceivers);

    const total = picked.reduce((s, f) => s + f.size, 0);
    if (!signedIn || !keep) { setUpload({ state: 'off' }); return; }
    if (total > STORED_MAX_BYTES) {
      setUpload({ state: 'off', reason: `These files total ${formatBytes(total)}, over the 3 GB limit for links that keep working. They will be sent live only, so keep this tab open.` });
      return;
    }
    abort.current = new AbortController();
    setUpload({ state: 'uploading', done: 0, total: 1 });
    try {
      const r = await uploadStored(id, keys, picked, (done, t) => setUpload({ state: 'uploading', done, total: t }), abort.current.signal);
      savedLinks.set(id, url);
      setUpload({ state: 'ready', expiresAt: r.expiresAt });
    } catch (err) {
      if ((err as Error).name === 'AbortError') return;
      setUpload({ state: 'failed', message: apiErrorMessage(err) });
    } finally {
      onStoredChange?.();
    }
  }

  function reset() {
    sender.current?.stop();
    sender.current = null;
    abort.current?.abort();
    // A half-finished upload would count toward the quota until the daily
    // cleanup; remove it now.
    if (upload.state === 'uploading') void deleteMyShare(shareId.current).catch(() => undefined).finally(() => onStoredChange?.());
    setFiles(null);
    setReceivers([]);
    setUpload({ state: 'off' });
    setLink('');
  }

  async function copy() {
    try { await navigator.clipboard.writeText(link); } catch { /* clipboard blocked: the field is selectable */ }
    setCopied(true);
    setTimeout(() => setCopied(false), 1500);
  }

  if (!files) {
    return (
      <div className="flex flex-col gap-4">
        <label
          className={`flex flex-col items-center gap-2 text-center rounded-card border-2 border-dashed px-4 py-10 cursor-pointer transition-colors bg-base-900 ${dragOver ? 'border-blueprint' : 'border-base-600 hover:border-blueprint'}`}
          onDragOver={(e) => { e.preventDefault(); setDragOver(true); }}
          onDragLeave={() => setDragOver(false)}
          onDrop={(e) => { e.preventDefault(); setDragOver(false); void start([...e.dataTransfer.files]); }}
        >
          <input type="file" multiple className="sr-only" onChange={(e) => void start([...(e.target.files ?? [])])} />
          <svg aria-hidden="true" viewBox="0 0 24 24" className="w-8 h-8 text-blueprint" fill="none" stroke="currentColor" strokeWidth="1.8" strokeLinecap="round" strokeLinejoin="round">
            <path d="M12 16V4m0 0-4 4m4-4 4 4M4 16v2a2 2 0 0 0 2 2h12a2 2 0 0 0 2-2v-2" />
          </svg>
          <span className="text-sm font-medium text-ink-100">Drop files here or click to choose</span>
          <span className="text-xs text-ink-500">Sent directly and encrypted. No size limit while this tab stays open.</span>
        </label>
        {signedIn ? (
          <label className="flex items-start gap-2 text-sm text-ink-300 cursor-pointer">
            <input type="checkbox" className="mt-2" checked={keep} onChange={(e) => setKeep(e.target.checked)} />
            <span>
              <span className="text-ink-100">Keep the link working after I close this tab</span>
              <span className="block text-xs text-ink-500">Up to 3 GB per share, for {STORED_TTL_DAYS} days. Files are encrypted before upload; only people with the link can open them.</span>
            </span>
          </label>
        ) : (
          <p className="text-xs text-ink-500">
            <Link to="/login" className="text-blueprint hover:underline">Sign in</Link> to keep links working after you close this tab.
          </p>
        )}
      </div>
    );
  }

  const tabFree = upload.state === 'ready';
  return (
    <div className="flex flex-col gap-4">
      <ul className="flex flex-col gap-2">
        {files.map((f, i) => <FileRow key={i} name={f.name} size={f.size} />)}
      </ul>

      <div className="flex flex-wrap gap-2">
        <input readOnly value={link} aria-label="Share link" onFocus={(e) => e.target.select()}
          className="flex-1 min-w-0 rounded-md border border-base-600 bg-base-900 px-4 py-2 font-mono text-xs text-ink-100" />
        <Button onClick={() => void copy()}>{copied ? 'Copied' : 'Copy link'}</Button>
      </div>
      {qr && <img src={qr} alt="QR code for the share link" className="w-40 h-40 bg-white self-center" />}

      {upload.state === 'uploading' && (
        <div className="flex flex-col gap-2">
          <p className="text-xs text-ink-300">Encrypting and uploading so the link keeps working… {Math.round((upload.done / upload.total) * 100)}%. Keep this tab open until this finishes.</p>
          <ProgressBar value={upload.done / upload.total} label="Upload progress" />
        </div>
      )}
      {upload.state === 'ready' && (
        <Alert tone="success" title="You can close this tab">
          The link works until {new Date(upload.expiresAt).toLocaleDateString()}. Anyone with it can download the files.
        </Alert>
      )}
      {upload.state === 'failed' && (
        <Alert tone="warning" title="Upload didn't finish">
          {upload.message} The files can still be sent live while this tab stays open.
        </Alert>
      )}
      {upload.state === 'off' && upload.reason && <Alert tone="info">{upload.reason}</Alert>}
      {upload.state === 'off' && !upload.reason && (
        <p className="text-xs text-ink-500">Keep this tab open: the link stops working when you close it.</p>
      )}

      {receivers.length > 0 && (
        <ul className="flex flex-col gap-2" aria-label="Recipients">
          {receivers.map((r) => (
            <FileRow key={r.id} name={r.label} size={0} detail={r.detail}
              progress={r.state === 'sending' || r.state === 'done' ? r.progress : undefined} done={r.state === 'done'} />
          ))}
        </ul>
      )}

      <div>
        <Button variant="ghost" onClick={reset}>{tabFree ? 'Share more files' : 'Stop sharing'}</Button>
      </div>
    </div>
  );
}
