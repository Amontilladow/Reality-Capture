/**
 * Phone alerts to the platform owner through ntfy (https://ntfy.sh): one HTTP POST to a private topic, shown by the
 * free ntfy app on the owner's phone.
 *
 * Off until OWNER_ALERT_NTFY_URL is set (the full topic URL, e.g. https://ntfy.sh/<long random name>). On the public
 * ntfy.sh server anyone who knows the topic name can read it, so the name must be long and random, and alerts carry no
 * personal data, customer names or internal addresses: only what happened and where to look in M4OS or Render.
 * OWNER_ALERT_NTFY_TOKEN (optional) is sent as a Bearer token for a protected topic or a self-hosted server.
 *
 * Best effort by design: never throws, times out after 5 seconds, and never delays or fails the work that raised it.
 */
export type OwnerAlertPriority = 'min' | 'low' | 'default' | 'high' | 'urgent';

export interface OwnerAlert {
  title: string;
  message: string;
  priority?: OwnerAlertPriority;
  /** ntfy tags, shown as emoji on the phone, e.g. 'rotating_light', 'white_check_mark'. */
  tags?: string[];
}

const TIMEOUT_MS = 5_000;

export function ownerAlertUrl(env: NodeJS.ProcessEnv = process.env): string | null {
  const raw = env.OWNER_ALERT_NTFY_URL?.trim();
  if (!raw) return null;
  try {
    const url = new URL(raw);
    return url.protocol === 'https:' || url.protocol === 'http:' ? url.toString() : null;
  } catch {
    return null;
  }
}

/** Returns true when ntfy accepted the alert; false when alerts are off or the send failed. */
export async function sendOwnerAlert(alert: OwnerAlert, env: NodeJS.ProcessEnv = process.env): Promise<boolean> {
  const url = ownerAlertUrl(env);
  if (!url) return false;
  const headers: Record<string, string> = {
    // Header values must be ASCII; titles are written in plain English without symbols.
    Title: alert.title.replace(/[^\x20-\x7E]/g, ''),
    Priority: alert.priority ?? 'default',
    'Content-Type': 'text/plain; charset=utf-8',
  };
  if (alert.tags?.length) headers.Tags = alert.tags.join(',');
  const token = env.OWNER_ALERT_NTFY_TOKEN?.trim();
  if (token) headers.Authorization = `Bearer ${token}`;
  try {
    const res = await fetch(url, { method: 'POST', headers, body: alert.message, signal: AbortSignal.timeout(TIMEOUT_MS) });
    return res.ok;
  } catch {
    return false;
  }
}
