import { useEffect, useState } from 'react';
import { Link, useLocation, useParams } from 'react-router-dom';
import { useQuery } from '@tanstack/react-query';
import { useAuthStore } from '../../store/auth.store';
import { apiErrorMessage } from '../../lib/api/client';
import { fetchQrFileBlob, openQrLink, publicQrFileUrl } from '../../lib/api/qr-links.api';
import { useDocumentTitle } from '../../lib/hooks/use-document-title';
import { LogoMark, Wordmark } from '../../components/ui/LogoMark';
import { ThemeToggle } from '../../components/ui/ThemeToggle';

// Where a share link / QR code lands. Outside ProtectedRoute on purpose: a link made as "anyone with the link"
// must open without an account. A members-only link tells a signed-out visitor to sign in and shows nothing else.
export default function QrLinkPage() {
  const { token } = useParams<{ token: string }>();
  const location = useLocation();
  const accessToken = useAuthStore((s) => s.accessToken);
  const isHydrated = useAuthStore((s) => s.isHydrated);
  const signedIn = Boolean(accessToken);
  const [busy, setBusy] = useState(false);
  const [fileError, setFileError] = useState('');

  const query = useQuery({ queryKey: ['qr-open', token, signedIn], queryFn: () => openQrLink(token!, signedIn), enabled: isHydrated && Boolean(token), retry: false });
  const result = query.data;
  const info = result && !result.requiresLogin ? result.info : null;
  useDocumentTitle(info ? info.title : 'Shared file');

  // A link is a private address, not something for a search engine to list.
  useEffect(() => {
    const meta = document.createElement('meta');
    meta.name = 'robots'; meta.content = 'noindex, nofollow';
    document.head.appendChild(meta);
    return () => { meta.remove(); };
  }, []);

  const download = async () => {
    setBusy(true); setFileError('');
    try {
      const { blob, fileName } = await fetchQrFileBlob(token!);
      if (blob.type.includes('json')) {
        const parsed = JSON.parse(await blob.text()) as { data?: { url?: string } };
        if (!parsed.data?.url) throw new Error('No file address was returned');
        window.location.assign(parsed.data.url);
      } else {
        const url = URL.createObjectURL(blob);
        const a = document.createElement('a');
        a.href = url; a.download = fileName;
        document.body.appendChild(a); a.click(); a.remove();
        window.setTimeout(() => URL.revokeObjectURL(url), 10_000);
      }
    } catch (err) {
      setFileError(apiErrorMessage(err));
    } finally {
      setBusy(false);
    }
  };

  return (
    <main className="min-h-screen bg-base-950 flex flex-col items-center px-4 py-10">
      <div className="fixed top-4 right-4 z-10"><ThemeToggle /></div>
      <div className="w-full max-w-lg space-y-4">
        <div className="flex items-center gap-2 justify-center">
          <LogoMark className="w-9 h-9" />
          <div className="leading-tight"><div className="text-base font-semibold text-ink-100">Shared file</div><div className="text-xs text-ink-500">by <Wordmark /></div></div>
        </div>

        {(!isHydrated || query.isLoading) && <p className="text-sm text-ink-500 text-center">Opening…</p>}
        {query.isError && <><h1 className="sr-only">This link does not work</h1><div className="panel p-4 text-sm text-danger" role="alert">{apiErrorMessage(query.error)}</div></>}

        {result?.requiresLogin && (
          <div className="panel p-4 space-y-4 text-center">
            <p className="text-sm text-ink-100">This file is shared with M4OS users only.</p>
            <Link to="/login" state={{ from: location }} className="btn-primary inline-flex">Sign in to open it</Link>
          </div>
        )}

        {info && (() => {
          // Projects Documents Hub: a material, calculation or method statement is shared through the same link type.
          const isHubDocument = info.kind === 'site_drawing' && Boolean(info.documentCategory && info.documentCategory !== 'SITE_DRAWING');
          return (
          <div className="panel p-4 space-y-4">
            <div>
              <div className="text-xs text-ink-500">{info.kind === 'site_drawing' ? (isHubDocument ? info.categoryLabel : 'Drawing') : 'Document'}</div>
              <h1 className="text-xl text-ink-100 break-words">{info.title}</h1>
            </div>
            {info.kind === 'site_drawing' && (
              <dl className="grid grid-cols-2 gap-2 text-xs">
                <div><dt className="text-ink-500">{isHubDocument ? 'Document number' : 'Drawing number'}</dt><dd className="text-ink-100">{info.drawingNumber}</dd></div>
                <div><dt className="text-ink-500">Current revision</dt><dd className="text-ink-100">{info.revision}</dd></div>
                <div><dt className="text-ink-500">{isHubDocument ? 'Status' : 'Consultant status'}</dt><dd className="text-ink-100">{info.statusLabel}</dd></div>
                {!isHubDocument && info.m4ReleaseLabel && (
                  <div><dt className="text-ink-500">M4 engineering</dt><dd className={info.releasedForConstruction ? 'text-ok font-semibold' : 'text-warn font-semibold'}>{info.m4ReleaseLabel}</dd></div>
                )}
                {isHubDocument && info.contractorName && <div><dt className="text-ink-500">Contractor</dt><dd className="text-ink-100 break-words">{info.contractorName}</dd></div>}
                {info.issueDate && <div><dt className="text-ink-500">Issue date</dt><dd className="text-ink-100">{new Date(info.issueDate).toLocaleDateString()}</dd></div>}
              </dl>
            )}
            {info.kind === 'library_document' && info.version && <p className="text-xs text-ink-500">Version {info.version}</p>}
            {info.outOfDate && (
              <p className="text-xs text-warn" role="status">
                This link was made when the {isHubDocument ? 'document' : 'drawing'} was at revision {info.scannedRevision}. Revision {info.revision} is now current, and that is the file below.
              </p>
            )}
            {info.kind === 'site_drawing' && !isHubDocument && info.m4ReleaseLabel && !info.releasedForConstruction && (
              <p role="status" className="text-xs font-semibold text-warn">Not released for construction. The file carries the M4 Engineering PENDING REVIEW stamp until M4 Engineering releases it.</p>
            )}
            {info.kind === 'site_drawing' && <p className="text-xs text-ink-500">The download carries the status stamp shown above.</p>}
            <div className="flex flex-wrap gap-2">
              {signedIn ? (
                <button type="button" className="btn-primary" disabled={busy} onClick={() => void download()}>{busy ? 'Preparing…' : 'Download'}</button>
              ) : (
                <>
                  <a className="btn-primary" href={publicQrFileUrl(token!, true)} target="_blank" rel="noopener noreferrer">Open</a>
                  <a className="btn-secondary" href={publicQrFileUrl(token!, false)}>Download</a>
                </>
              )}
            </div>
            {fileError && <p className="text-xs text-danger" role="alert">{fileError}</p>}
            {info.expiresAt && <p className="text-xs text-ink-500">This link works until {new Date(info.expiresAt).toLocaleDateString()}.</p>}
          </div>
          );
        })()}
      </div>
    </main>
  );
}
