import { useEffect } from 'react';
import { useQuery } from '@tanstack/react-query';
import { MarketingLayout } from '../../marketing/MarketingLayout';
import { AboutDeveloperView } from '../../components/owner-profile/AboutDeveloperView';
import { getPublicOwnerProfile, publicOwnerProfileFileUrl } from '../../lib/api/owner-profile.api';

// The public About the Developer page (owner's spec, 27 Dec 2026). No sign-in: it reads /public/owner-profile, which
// returns only what the owner published. While the page is in review it is NOT routed in App.tsx; the release
// steps in docs/platform-owner-profile.md add the route and its render.yaml rewrite together.
export default function AboutDeveloperPage() {
  const q = useQuery({ queryKey: ['public-owner-profile'], queryFn: getPublicOwnerProfile, retry: false, staleTime: 60_000 });

  useEffect(() => {
    if (q.data) document.title = `${q.data.displayName}, ${q.data.position || 'Founder'} | M4OS`;
  }, [q.data]);

  return (
    <MarketingLayout>
      <div className="max-w-4xl mx-auto">
        {q.isLoading && <p className="text-sm text-ink-500">Loading…</p>}
        {q.isError && (
          <div className="panel p-6 sm:p-10 space-y-2">
            <h1 className="text-2xl font-bold text-ink-100">This page is not available</h1>
            <p className="text-sm text-ink-300">The About the Developer page has not been published yet.</p>
          </div>
        )}
        {q.data && (
          <AboutDeveloperView
            profile={q.data}
            mode="public"
            photoUrl={q.data.hasPhoto ? publicOwnerProfileFileUrl('photo') : null}
            cvUrl={q.data.hasCv ? publicOwnerProfileFileUrl('cv') : null}
          />
        )}
      </div>
    </MarketingLayout>
  );
}
