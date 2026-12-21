import { useEffect, useRef, useState } from 'react';
import { Button } from '../ui/Button';
import { Alert } from '../ui/Alert';
import { FileRow } from './FileRow';
import { deriveKeys, type Bytes, type ShareKeys } from '../../lib/share/crypto';
import { formatBytes } from '../../lib/format';
import { LiveReceiver, type ManifestEntry } from '../../lib/share/live';
import { canStreamToDisk, createSink } from '../../lib/share/sink';
import { downloadStoredFile, lookupStored, readStoredManifest, type StoredLookup } from '../../lib/share/stored';

type Mode = 'checking' | 'stored' | 'live';
type LiveStatus = 'waiting' | 'no-sender' | 'connected' | 'sender-left' | 'failed';
interface Row { state: 'idle' | 'queued' | 'receiving' | 'saved' | 'error'; received: number; error?: string }

const RECHECK_MS = 15_000;

export function ReceivePanel({ id, rawKey }: { id: string; rawKey: Bytes }) {
  const [mode, setMode] = useState<Mode>('checking');
  const [files, setFiles] = useState<ManifestEntry[] | null>(null);
  const [rows, setRows] = useState<Row[]>([]);
  const [live, setLive] = useState<LiveStatus>('waiting');
  const [uploading, setUploading] = useState(false);
  const [expiresAt, setExpiresAt] = useState<string | null>(null);
  const [error, setError] = useState<string | null>(null);
  const keys = useRef<ShareKeys | null>(null);
  const stored = useRef<Extract<StoredLookup, { status: 'ready' }> | null>(null);
  const receiver = useRef<LiveReceiver | null>(null);

  const patch = (i: number, p: Partial<Row>) => setRows((rs) => rs.map((r, k) => (k === i ? { ...r, ...p } : r)));

  useEffect(() => {
    let cancelled = false;
    let recheck: ReturnType<typeof setInterval> | undefined;

    const switchToStored = async (s: Extract<StoredLookup, { status: 'ready' }>) => {
      const list = await readStoredManifest(keys.current!, s.manifestUrl);
      if (cancelled) return;
      stored.current = s;
      receiver.current?.close();
      receiver.current = null;
      clearInterval(recheck);
      setExpiresAt(s.expiresAt);
      setFiles(list);
      setRows(list.map(() => ({ state: 'idle', received: 0 })));
      setMode('stored');
    };

    (async () => {
      try {
        keys.current = await deriveKeys(rawKey);
        const s = await lookupStored(id).catch(() => ({ status: 'missing' as const }));
        if (cancelled) return;
        if (s.status === 'ready') return void (await switchToStored(s));

        // Not stored (or still uploading): connect to the sender live.
        setUploading(s.status === 'uploading');
        setMode('live');
        receiver.current = new LiveReceiver(id, keys.current.signal, {
          status: (st) => { if (!cancelled) setLive(st); },
          manifest: (list) => {
            if (cancelled) return;
            setFiles(list);
            setRows(list.map(() => ({ state: 'idle', received: 0 })));
          },
          progress: (i, received) => patch(i, { state: 'receiving', received }),
          fileDone: (i, ok) => patch(i, ok ? { state: 'saved' } : { state: 'error', error: 'Transfer was interrupted' }),
        });
        // While the sender's upload is still running, check again so a
        // recipient who opened the link early gets the stored copy.
        if (s.status === 'uploading') {
          recheck = setInterval(async () => {
            const again = await lookupStored(id).catch(() => null);
            if (again?.status === 'ready' && !receiver.current?.connected) await switchToStored(again);
          }, RECHECK_MS);
        }
      } catch (err) {
        if (!cancelled) setError(err instanceof Error ? err.message : 'Could not open this link.');
      }
    })();

    return () => { cancelled = true; clearInterval(recheck); receiver.current?.close(); };
  }, [id, rawKey]);

  async function download(i: number, stream: boolean) {
    const f = files![i];
    if (rows[i].state !== 'idle' && rows[i].state !== 'error') return;
    const sink = await createSink(f.name, f.type, { stream });
    if (!sink) return; // save dialog cancelled
    patch(i, { state: 'queued', received: 0, error: undefined });
    try {
      if (mode === 'stored') {
        patch(i, { state: 'receiving' });
        await downloadStoredFile(keys.current!, i, stored.current!.files[i].url, sink, (received) => patch(i, { received }));
        patch(i, { state: 'saved' });
      } else {
        receiver.current!.request(i, sink);
      }
    } catch (err) {
      patch(i, { state: 'error', error: err instanceof Error ? err.message : 'Download failed' });
    }
  }

  async function downloadAll() {
    // One save dialog per file would be tedious; "all" saves through the browser's downloads.
    for (let i = 0; i < (files?.length ?? 0); i++) {
      if (mode === 'stored') await download(i, false);
      else void download(i, false);
    }
  }

  if (error) return <Alert tone="danger" title="This link can't be opened">{error}</Alert>;
  if (mode === 'checking') return <p className="text-sm text-ink-500">Opening the share…</p>;

  const total = files?.reduce((s, f) => s + f.size, 0) ?? 0;
  const allSaved = rows.length > 0 && rows.every((r) => r.state === 'saved');
  const busy = rows.some((r) => r.state === 'queued' || r.state === 'receiving');

  return (
    <div className="flex flex-col gap-4">
      {mode === 'stored' && files && (
        <p className="text-sm text-ink-300">
          {files.length} file{files.length === 1 ? '' : 's'} · {formatBytes(total)}
          {expiresAt && <span className="text-ink-500"> · available until {new Date(expiresAt).toLocaleDateString()}</span>}
        </p>
      )}
      {mode === 'live' && <LiveStatusLine status={live} uploading={uploading} hasFiles={Boolean(files)} total={total} count={files?.length ?? 0} />}

      {files && (
        <ul className="flex flex-col gap-2">
          {files.map((f, i) => {
            const r = rows[i];
            const progress = r.state === 'receiving' || r.state === 'saved' ? (f.size ? r.received / f.size : 1) : undefined;
            const detail = r.state === 'receiving' ? `${formatBytes(r.received)} / ${formatBytes(f.size)}`
              : r.state === 'error' ? r.error : undefined;
            const canStart = r.state === 'idle' || r.state === 'error';
            return (
              <FileRow key={i} name={f.name} size={f.size} detail={detail} progress={r.state === 'saved' ? 1 : progress} done={r.state === 'saved'}
                action={
                  <Button variant="secondary" disabled={!canStart || (mode === 'live' && live !== 'connected')} onClick={() => void download(i, canStreamToDisk())}>
                    {r.state === 'saved' ? 'Saved' : r.state === 'queued' ? 'Queued' : r.state === 'receiving' ? 'Receiving' : r.state === 'error' ? 'Retry' : 'Download'}
                  </Button>
                } />
            );
          })}
        </ul>
      )}

      {files && files.length > 1 && !allSaved && (
        <div><Button onClick={() => void downloadAll()} disabled={busy || (mode === 'live' && live !== 'connected')}>Download all</Button></div>
      )}
      {allSaved && <Alert tone="success" title="All files received" />}
    </div>
  );
}

function LiveStatusLine({ status, uploading, hasFiles, total, count }: { status: LiveStatus; uploading: boolean; hasFiles: boolean; total: number; count: number }) {
  if (status === 'connected' && hasFiles) {
    return <p className="text-sm text-ink-300">{count} file{count === 1 ? '' : 's'} · {formatBytes(total)} · connected directly to the sender</p>;
  }
  if (status === 'failed') return <Alert tone="warning" title="Couldn't connect directly">A firewall on your network or the sender's is blocking direct transfers. Try another network, or ask the sender to keep the link working after closing their tab.</Alert>;
  if (status === 'sender-left') return <Alert tone="warning" title="The sender closed their tab">Ask them to share the files again.</Alert>;
  if (status === 'no-sender') {
    return uploading
      ? <Alert tone="info" title="Almost ready">The sender is still uploading these files. This page checks again automatically.</Alert>
      : <Alert tone="warning" title="The sender isn't online">This link only works while the sender's tab is open, unless they chose to keep it working. Ask them to share again.</Alert>;
  }
  return <p className="text-sm text-ink-500">Connecting to the sender…</p>;
}
