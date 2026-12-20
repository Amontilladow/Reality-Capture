import { useCallback, useEffect, useState } from 'react';
import { Button } from '../ui/Button';
import { ProgressBar } from './FileRow';
import { formatBytes } from '../../lib/format';
import { deleteMyShare, listMyShares, type StoredShareRow, type StoredUsage } from '../../lib/share/stored';
import { apiErrorMessage } from '../../lib/api/client';
import { confirmDialog } from '../../store/confirm.store';
import { savedLinks } from '../../lib/share/saved-links';

export function MyShares({ refreshKey }: { refreshKey: number }) {
  const [shares, setShares] = useState<StoredShareRow[] | null>(null);
  const [usage, setUsage] = useState<StoredUsage | null>(null);
  const [error, setError] = useState<string | null>(null);
  const [copied, setCopied] = useState<string | null>(null);
  const [deleting, setDeleting] = useState<string | null>(null);

  const load = useCallback(async () => {
    try {
      const r = await listMyShares();
      setShares(r.shares);
      setUsage(r.usage);
      savedLinks.prune(r.shares.map((s) => s.id));
      setError(null);
    } catch (err) {
      setError(apiErrorMessage(err));
    }
  }, []);

  useEffect(() => { void load(); }, [load, refreshKey]);

  async function remove(id: string) {
    if (!(await confirmDialog({ message: 'Delete this share? Anyone with its link will no longer be able to download the files.' }))) return;
    setDeleting(id);
    try {
      await deleteMyShare(id);
      savedLinks.remove(id);
      await load();
    } catch (err) {
      setError(apiErrorMessage(err));
    } finally {
      setDeleting(null);
    }
  }

  async function copy(id: string, link: string) {
    try { await navigator.clipboard.writeText(link); } catch { /* ignore */ }
    setCopied(id);
    setTimeout(() => setCopied(null), 1500);
  }

  if (error) return <p className="text-xs text-danger">{error}</p>;
  if (!shares || !usage) return null;

  return (
    <section className="flex flex-col gap-4" aria-labelledby="my-shares-heading">
      <div className="flex items-baseline justify-between gap-4">
        <h2 id="my-shares-heading" className="text-sm font-semibold text-ink-100">Links that keep working</h2>
        <span className="text-xs text-ink-500 tabular-nums">{formatBytes(usage.usedBytes)} of {formatBytes(usage.quotaBytes)} used</span>
      </div>
      <ProgressBar value={usage.usedBytes / usage.quotaBytes} label="Stored share space used" />
      {shares.length === 0 ? (
        <p className="text-xs text-ink-500">None yet. Shares you keep are deleted automatically after {usage.ttlDays} days.</p>
      ) : (
        <ul className="flex flex-col gap-2">
          {shares.map((s) => {
            const link = savedLinks.get(s.id);
            return (
              <li key={s.id} className="rounded-md border border-base-600 bg-base-900 px-4 py-2 flex flex-wrap items-center gap-4">
                <span className="flex-1 min-w-0 text-sm text-ink-100">
                  {s.fileCount} file{s.fileCount === 1 ? '' : 's'} · {formatBytes(s.totalBytes)}
                  <span className="block text-xs text-ink-500">
                    {s.status === 'uploading' ? 'Upload not finished' : `Expires ${new Date(s.expiresAt).toLocaleDateString()}`}
                  </span>
                </span>
                {link && s.status === 'ready' && (
                  <Button variant="secondary" onClick={() => void copy(s.id, link)}>{copied === s.id ? 'Copied' : 'Copy link'}</Button>
                )}
                {/* The link carries the decryption key, which never leaves the
                    browser that made the share; say so instead of showing
                    nothing (user test 19 Dec 2026). */}
                {!link && s.status === 'ready' && (
                  <span className="text-xs text-ink-500">Link available only on the device that made this share</span>
                )}
                <Button variant="ghost" loading={deleting === s.id} onClick={() => void remove(s.id)}>Delete</Button>
              </li>
            );
          })}
        </ul>
      )}
    </section>
  );
}
