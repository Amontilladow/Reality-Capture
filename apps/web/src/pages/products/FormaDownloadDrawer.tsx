import { useState } from 'react';
import { FormaLogo } from './brand';
import { useQuery } from '@tanstack/react-query';
import { fetchFormaPackage, getFormaRelease, type FormaRelease } from '../../lib/api/forma.api';
import { blobErrorMessage, saveBlob } from '../../lib/api/blob';
import { Modal } from '../../components/ui/Modal';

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
      <dl className="grid grid-cols-[max-content_1fr] gap-x-4 gap-y-2 text-sm [&_dt]:text-ink-500 [&_dd]:min-w-0 [&_dd]:break-words">
        <dt>Version</dt><dd><span className="badge bg-base-700 text-ink-300">{release.version}</span></dd>
        <dt>Released</dt><dd className="tabular-nums">{release.releaseDate}</dd>
        <dt>File</dt><dd className="tabular-nums">{release.fileName}</dd>
        <dt>Size</dt><dd className="tabular-nums">{formatSize(release.sizeBytes)}</dd>
        <dt>SHA-256</dt><dd className="tabular-nums">{release.sha256}</dd>
      </dl>
      <div>
        <h3 className="text-sm font-semibold mb-2">System requirements</h3>
        <ul className="text-sm text-ink-500 list-disc pl-4">{release.requirements.map((r) => <li key={r}>{r}</li>)}</ul>
      </div>
      <p className="text-sm text-warn">{release.notice}</p>
      <button type="button" className="btn-primary w-full" onClick={download} disabled={busy}>
        {state.step === 'done' ? 'Download again' : 'Download FORMA'}
      </button>
      <div aria-live="polite" className="text-sm">
        {state.step === 'downloading' && (
          <>
            <div className="mb-2 h-2 overflow-hidden rounded-full bg-base-700" role="progressbar" aria-label="Download progress" aria-valuemin={0} aria-valuemax={100} aria-valuenow={state.percent}>
              <div className="h-full bg-blueprint" style={{ width: `${state.percent}%` }} />
            </div>
            <span className="tabular-nums">{state.percent}%</span> downloaded
          </>
        )}
        {state.step === 'checking' && <p>Checking the file…</p>}
        {state.step === 'done' && (
          <p>{release.fileName} was saved to your downloads. {state.verified ? 'Checksum verified.' : 'Check the SHA-256 above before you open it.'}</p>
        )}
        {state.step === 'failed' && <p role="alert" className="text-danger">{state.message}</p>}
      </div>
    </div>
  );
}

export function FormaDownloadDrawer({ open, onClose }: { open: boolean; onClose: () => void }) {
  const release = useQuery({ queryKey: ['forma-release'], queryFn: getFormaRelease, enabled: open });
  return (
    <Modal open={open} onClose={onClose} title="Download FORMA" brand={<FormaLogo />} eyebrow="Download">
      <div className="overflow-y-auto p-4 sm:p-6">
        {release.isLoading && <p className="text-sm text-ink-500">Loading release…</p>}
        {release.isError && (
          <div className="flex flex-col gap-4">
            <p role="alert" className="text-sm text-danger">Could not load the release details.</p>
            <button type="button" className="btn-secondary" onClick={() => release.refetch()}>Try again</button>
          </div>
        )}
        {release.data === null && <p className="text-sm text-warn">FORMA has not been released yet.</p>}
        {release.data && <DownloadModule release={release.data} />}
      </div>
    </Modal>
  );
}
