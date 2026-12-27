import type { PersonalSiteData } from '../components/personal-site/personal-site-data';

// Reads ONLY the published snapshot, with plain fetch and no cookies (see PersonalSiteApp.tsx).
export const API_BASE = (import.meta.env.VITE_API_BASE as string | undefined) ?? '/api/v1';
export async function fetchPublishedProfile(fetchImpl: typeof fetch = fetch): Promise<PersonalSiteData | null> {
  try {
    const res = await fetchImpl(`${API_BASE}/public/owner-profile`, { credentials: 'omit', headers: { Accept: 'application/json' } });
    if (!res.ok) return null;
    const body = (await res.json()) as { data?: PersonalSiteData };
    return body?.data && body.data.personalSite ? body.data : null;
  } catch {
    return null;
  }
}
