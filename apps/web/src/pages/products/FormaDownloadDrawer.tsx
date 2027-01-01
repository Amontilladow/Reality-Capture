import { useId, useRef, useState } from 'react';
import { createPortal } from 'react-dom';
import { useQuery } from '@tanstack/react-query';
import { fetchFormaPackage, getFormaRelease, type FormaRelease } from '../../lib/api/forma.api';
import { blobErrorMessage, saveBlob } from '../../lib/api/blob';
import { useDialog } from '../../lib/hooks/use-dialog';
import { FORMA_ART, FORMA_TAGLINE } from './brand';

type State =
  | { step: 'idle' }
  | { step: 'downloading'; percent: number }
  | { step: 'checking' }
  | { step: 'done'; verified: boolean }
  | { step: 'failed'; message: string };

const formatSize = (bytes: number) => (bytes < 1_000_000 ? `${Math.ceil(bytes / 1000)} kB` : `${(bytes / 1_000_000).toFixed(1)} MB`);

/** null when the browser cannot hash (no secure context); otherwise whether the file matches the published checksum. */
async function matchesChecksum(file: Blob, expected: string): Promise<boolean | null> {
  if (!globalThis.crypto?.subtle) return null;
  const digest = await globalThis.crypto.subtle.digest('SHA-256', await file.arrayBuffer());
  return Array.from(new Uint8Array(digest), (b) => b.toString(16).padStart(2, '0')).join('') === expected;
}

function DownloadModule({ release }: { release: FormaRelease }) {
  const [state, setState] = useState<State>({ step: 'idle' });
  const busy = state.step === 'downloading' || state.step === 'checking';

  async function download() {
    setState({ step: 'downloading', percent: 0 });
    try {
      const file = await fetchFormaPackage((received) =>
        setState({ step: 'downloading', percent: Math.min(100, Math.floor((received / release.sizeBytes) * 100)) }),
      );
      setState({ step: 'checking' });
      const match = await matchesChecksum(file, release.sha256);
      if (match === false) {
        setState({ step: 'failed', message: 'The file did not match its checksum, so it was not saved. Download it again.' });
        return;
      }
      saveBlob(file, release.fileName, 60_000);
      setState({ step: 'done', verified: match === true });
    } catch (error) {
      setState({ step: 'failed', message: await blobErrorMessage(error, 'The download timed out. Try again.', 'The download failed.') });
    }
  }

  return (
    <div className="flex flex-col gap-4">
      <dl className="fm-specs text-sm">
        <dt>Version</dt><dd><span className="fm-badge">{release.version}</span></dd>
        <dt>Released</dt><dd className="fm-mono">{release.releaseDate}</dd>
        <dt>File</dt><dd className="fm-mono">{release.fileName}</dd>
        <dt>Size</dt><dd className="fm-mono">{formatSize(release.sizeBytes)}</dd>
        <dt>SHA-256</dt><dd className="fm-mono">{release.sha256}</dd>
      </dl>
      <div>
        <h3 className="text-sm font-semibold mb-2">System requirements</h3>
        <ul className="text-sm fm-muted list-disc pl-4">{release.requirements.map((r) => <li key={r}>{r}</li>)}</ul>
      </div>
      <p className="fm-notice text-sm">{release.notice}</p>
      <button type="button" className="fm-btn fm-btn-primary w-full" onClick={download} disabled={busy}>
        {state.step === 'done' ? 'Download again' : 'Download FORMA'}
      </button>
      <div aria-live="polite" className="text-sm">
        {state.step === 'downloading' && (
          <>
            <div className="fm-progress mb-2" role="progressbar" aria-label="Download progress" aria-valuemin={0} aria-valuemax={100} aria-valuenow={state.percent}>
              <div style={{ width: `${state.percent}%` }} />
            </div>
            <span className="fm-mono">{state.percent}%</span> downloaded
          </>
        )}
        {state.step === 'checking' && <p>Checking the file…</p>}
        {state.step === 'done' && (
          <p>{release.fileName} was saved to your downloads. {state.verified ? 'Checksum verified.' : 'Check the SHA-256 above before you open it.'}</p>
        )}
        {state.step === 'failed' && <p role="alert" className="fm-notice">{state.message}</p>}
      </div>
    </div>
  );
}

export function FormaDownloadDrawer({ open, onClose }: { open: boolean; onClose: () => void }) {
  const panel = useRef<HTMLDivElement>(null);
  const titleId = useId();
  useDialog(open, onClose, panel);
  const release = useQuery({ queryKey: ['forma-release'], queryFn: getFormaRelease, enabled: open });
  if (!open) return null;
  return createPortal(
    <div className="fixed inset-0 z-[80]">
      <div className="fm-scrim" onClick={onClose} aria-hidden="true" />
      <div ref={panel} role="dialog" aria-modal="true" aria-labelledby={titleId} tabIndex={-1} className="fm fm-drawer">
        <div className="flex items-start gap-4 mb-6">
          <img src={FORMA_ART.appIcon} alt="" width={64} height={64} />
          <div className="min-w-0 flex-1">
            <h2 id={titleId} className="text-xl font-bold">FORMA by M4OS</h2>
            <p className="text-sm fm-muted">{FORMA_TAGLINE}</p>
          </div>
          <button type="button" className="fm-btn" onClick={onClose}>Close</button>
        </div>
        {release.isLoading && <p className="text-sm fm-muted">Loading release…</p>}
        {release.isError && (
          <div className="flex flex-col gap-4">
            <p role="alert" className="fm-notice text-sm">Could not load the release details.</p>
            <button type="button" className="fm-btn" onClick={() => release.refetch()}>Try again</button>
          </div>
        )}
        {release.data === null && <p className="fm-notice text-sm">FORMA has not been released yet.</p>}
        {release.data && <DownloadModule release={release.data} />}
      </div>
    </div>,
    document.body,
  );
}
