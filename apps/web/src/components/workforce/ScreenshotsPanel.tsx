import { useState } from 'react';
import { useQuery } from '@tanstack/react-query';
import { ImageZoom } from '../ui/ImageZoom';
import { getMyScreenshots } from '../../lib/api/workforce.api';
import { apiErrorMessage } from '../../lib/api/client';
import { workforceKeys } from '../../lib/query-keys';

// Chronological thumbnail strip for one user's screenshots in the same
// from/to range the rest of the page uses, click-to-enlarge. Renders an
// honest empty state (screenshots off, or none yet) instead of ever
// showing a broken image icon; `url` is only used once a row actually
// has one (a presigned URL that failed to resolve server-side is filtered
// out, not rendered broken).
// screenshotsEnabled is undefined until the company's setting has loaded:
// the panel then says it is loading instead of "not enabled", which read as
// a contradiction next to the admin's ticked box (user test 19 Dec 2026).
export function ScreenshotsPanel({ userId, from, to, screenshotsEnabled: enabledSetting }: { userId: string; from: string; to: string; screenshotsEnabled: boolean | undefined }) {
  const screenshotsEnabled = enabledSetting === true;
  const [enlarged, setEnlarged] = useState<string | null>(null);
  const screenshotsQuery = useQuery({
    queryKey: workforceKeys.screenshots(userId, from, to),
    queryFn: () => getMyScreenshots(userId, { from, to }),
    enabled: screenshotsEnabled,
  });

  return (
    <section className="space-y-2">
      <h2 className="font-display text-base font-bold tracking-tight text-ink-100">Screenshots</h2>

      {enabledSetting === undefined && <p className="text-sm text-ink-500">Loading screenshot settings…</p>}
      {enabledSetting === false && (
        <div className="panel tick-frame p-6 text-center text-sm text-ink-500">Screenshots are not enabled for this company.</div>
      )}

      {screenshotsEnabled && screenshotsQuery.isLoading && <p className="text-sm text-ink-500">Loading screenshots…</p>}
      {screenshotsEnabled && screenshotsQuery.isError && <p className="field-error">{apiErrorMessage(screenshotsQuery.error)}</p>}

      {screenshotsEnabled && !screenshotsQuery.isLoading && (screenshotsQuery.data ?? []).filter((s) => s.url).length === 0 && (
        <div className="panel tick-frame p-6 text-center text-sm text-ink-500">No screenshots captured in this range yet.</div>
      )}

      {screenshotsEnabled && (screenshotsQuery.data ?? []).filter((s) => s.url).length > 0 && (
        <div className="flex flex-wrap gap-2">
          {(screenshotsQuery.data ?? []).filter((s) => s.url).map((s) => (
            <button
              key={s.id}
              onClick={() => setEnlarged(s.url)}
              className="w-28 h-20 overflow-hidden rounded border border-base-600 hover:border-blueprint shrink-0"
              title={new Date(s.capturedAt).toLocaleString()}
            >
              <img src={s.url!} alt={`Screenshot captured ${new Date(s.capturedAt).toLocaleString()}`} loading="lazy" className="w-full h-full object-cover" />
            </button>
          ))}
        </div>
      )}

      <ImageZoom src={enlarged} alt="Enlarged screenshot" onClose={() => setEnlarged(null)} />
    </section>
  );
}
