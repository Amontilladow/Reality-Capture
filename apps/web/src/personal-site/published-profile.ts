import type { PersonalSiteData } from '../components/personal-site/personal-site-data';
import type { PersonalMessage } from '../components/personal-site/PersonalContactForm';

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

/** Sends a Contact page message; the server emails the owner. Throws with the server's own wording when it refuses. */
export async function sendOwnerMessage(m: PersonalMessage, fetchImpl: typeof fetch = fetch): Promise<void> {
  let res: Response;
  try {
    res = await fetchImpl(`${API_BASE}/public/owner-profile/message`, {
      method: 'POST', credentials: 'omit', headers: { 'Content-Type': 'application/json', Accept: 'application/json' }, body: JSON.stringify(m),
    });
  } catch {
    throw new Error('Your message could not be sent. Please check your connection and try again.');
  }
  if (res.ok) return;
  if (res.status === 429) throw new Error('Too many messages from here in a short time. Please try again in a few minutes.');
  if (res.status === 400) throw new Error('Please check your name, email and message, then try again.');
  let text = '';
  try { text = ((await res.json()) as { message?: string })?.message ?? ''; } catch { /* no body */ }
  throw new Error(typeof text === 'string' && text ? text : 'Your message could not be sent right now. Please try again later, or message me on LinkedIn.');
}
