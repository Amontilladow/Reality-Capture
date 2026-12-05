import { lookup as dnsLookup } from 'node:dns';
import type { LookupAddress } from 'node:dns';
import { request as httpsRequest } from 'node:https';
import { isIP } from 'node:net';

/**
 * SSRF guard for outbound requests to user-supplied URLs.
 *
 * Rules: https only, no URL credentials, allow-listed ports, every resolved
 * address checked against private/loopback/link-local/reserved ranges at
 * connect time (so DNS rebinding cannot swap in an internal address between
 * check and use), redirects revalidated hop by hop, hard timeout, size cap.
 */

export class SsrfBlockedError extends Error {
  constructor(message: string) {
    super(message);
    this.name = 'SsrfBlockedError';
  }
}

export interface SafeRequestOptions {
  method?: string;
  headers?: Record<string, string>;
  body?: string | Buffer;
  timeoutMs?: number;
  maxBytes?: number;
  maxRedirects?: number;
  allowedPorts?: number[];
  /** Test seam: replaces DNS resolution. */
  resolver?: (host: string) => Promise<LookupAddress[]>;
}

export interface SafeResponse {
  status: number;
  headers: Record<string, string | string[] | undefined>;
  body: Buffer;
  finalUrl: string;
}

const DEFAULTS = {
  timeoutMs: 10_000,
  maxBytes: 5 * 1024 * 1024,
  maxRedirects: 3,
  allowedPorts: [443],
};

// ---------- address classification ----------

function ipv4ToInt(ip: string): number {
  const p = ip.split('.').map(Number);
  return ((p[0] << 24) | (p[1] << 16) | (p[2] << 8) | p[3]) >>> 0;
}

function inV4(ip: number, base: string, bits: number): boolean {
  const mask = bits === 0 ? 0 : (~0 << (32 - bits)) >>> 0;
  return (ip & mask) >>> 0 === (ipv4ToInt(base) & mask) >>> 0;
}

const BLOCKED_V4: Array<[string, number]> = [
  ['0.0.0.0', 8],
  ['10.0.0.0', 8],
  ['100.64.0.0', 10],
  ['127.0.0.0', 8],
  ['169.254.0.0', 16],
  ['172.16.0.0', 12],
  ['192.0.0.0', 24],
  ['192.0.2.0', 24],
  ['192.168.0.0', 16],
  ['198.18.0.0', 15],
  ['198.51.100.0', 24],
  ['203.0.113.0', 24],
  ['224.0.0.0', 4],
  ['240.0.0.0', 4],
];

function isBlockedV4(ip: string): boolean {
  const n = ipv4ToInt(ip);
  return BLOCKED_V4.some(([base, bits]) => inV4(n, base, bits));
}

/** Expand an IPv6 literal to eight 16-bit groups, or null if malformed. */
function expandV6(ip: string): number[] | null {
  let s = ip.split('%')[0].toLowerCase();
  const dotted = s.match(/(\d+\.\d+\.\d+\.\d+)$/);
  if (dotted) {
    if (isIP(dotted[1]) !== 4) return null;
    const n = ipv4ToInt(dotted[1]);
    s = s.slice(0, -dotted[1].length) + ((n >>> 16) & 0xffff).toString(16) + ':' + (n & 0xffff).toString(16);
  }
  const halves = s.split('::');
  if (halves.length > 2) return null;
  const head = halves[0] ? halves[0].split(':') : [];
  const tail = halves.length === 2 && halves[1] ? halves[1].split(':') : [];
  const missing = 8 - head.length - tail.length;
  if (halves.length === 1 ? head.length !== 8 : missing < 0) return null;
  const groups = [...head, ...Array(halves.length === 2 ? missing : 0).fill('0'), ...tail];
  if (groups.length !== 8) return null;
  const out = groups.map((g) => parseInt(g, 16));
  return out.some((g) => Number.isNaN(g) || g < 0 || g > 0xffff) ? null : out;
}

function v4FromGroups(hi: number, lo: number): string {
  return `${hi >> 8}.${hi & 255}.${lo >> 8}.${lo & 255}`;
}

/** True when the address must never be contacted from the API host. */
export function isBlockedAddress(address: string): boolean {
  const kind = isIP(address);
  if (kind === 4) return isBlockedV4(address);
  if (kind !== 6) return true; // not an IP literal: refuse

  const g = expandV6(address);
  if (!g) return true;
  const allZeroTo = (n: number) => g.slice(0, n).every((x) => x === 0);

  if (allZeroTo(7) && (g[7] === 0 || g[7] === 1)) return true; // :: and ::1
  if (allZeroTo(5) && g[5] === 0xffff) return isBlockedV4(v4FromGroups(g[6], g[7])); // v4-mapped
  if (allZeroTo(6)) return true; // deprecated v4-compatible
  if (g[0] === 0x64 && g[1] === 0xff9b && g.slice(2, 6).every((x) => x === 0)) {
    return isBlockedV4(v4FromGroups(g[6], g[7])); // NAT64
  }
  if (g[0] === 0x2002) return isBlockedV4(v4FromGroups(g[1], g[2])); // 6to4
  if ((g[0] & 0xfe00) === 0xfc00) return true; // fc00::/7 unique local
  if ((g[0] & 0xffc0) === 0xfe80) return true; // fe80::/10 link local
  if ((g[0] & 0xffc0) === 0xfec0) return true; // fec0::/10 site local
  if ((g[0] & 0xff00) === 0xff00) return true; // multicast
  if (g[0] === 0x2001 && g[1] === 0x0db8) return true; // documentation
  return false;
}

// ---------- URL validation ----------

export function validateUrlShape(raw: string, allowedPorts: number[] = DEFAULTS.allowedPorts): URL {
  let url: URL;
  try {
    url = new URL(raw);
  } catch {
    throw new SsrfBlockedError('Invalid URL');
  }
  if (url.protocol !== 'https:') throw new SsrfBlockedError('Only https URLs are allowed');
  if (url.username || url.password) throw new SsrfBlockedError('Credentials in the URL are not allowed');
  const port = url.port ? Number(url.port) : 443;
  if (!allowedPorts.includes(port)) throw new SsrfBlockedError(`Port ${port} is not allowed`);
  const host = url.hostname.replace(/^\[|\]$/g, '').toLowerCase();
  if (!host || host === 'localhost' || host.endsWith('.localhost') || host.endsWith('.internal')) {
    throw new SsrfBlockedError('Host is not allowed');
  }
  if (isIP(host) && isBlockedAddress(host)) throw new SsrfBlockedError('Address is not allowed');
  return url;
}

// ---------- guarded request ----------

type LookupCb = (err: NodeJS.ErrnoException | null, address: string | LookupAddress[], family?: number) => void;

function guardedLookup(resolver?: SafeRequestOptions['resolver']) {
  return (hostname: string, options: { all?: boolean } | number, cb: LookupCb) => {
    const wantAll = typeof options === 'object' && options?.all === true;
    const finish = (addrs: LookupAddress[]) => {
      if (!addrs.length) return cb(new SsrfBlockedError('Host did not resolve'), '', 4);
      const bad = addrs.find((a) => isBlockedAddress(a.address));
      if (bad) return cb(new SsrfBlockedError('Host resolves to a blocked address'), '', 4);
      return wantAll ? cb(null, addrs) : cb(null, addrs[0].address, addrs[0].family);
    };
    if (resolver) {
      resolver(hostname).then(finish, (e) => cb(e, '', 4));
    } else {
      dnsLookup(hostname, { all: true }, (err, addrs) => (err ? cb(err, '', 4) : finish(addrs)));
    }
  };
}

function once(url: URL, opts: Required<Pick<SafeRequestOptions, 'timeoutMs' | 'maxBytes'>> & SafeRequestOptions): Promise<SafeResponse> {
  return new Promise((resolve, reject) => {
    const req = httpsRequest(
      url,
      {
        method: opts.method ?? 'GET',
        headers: opts.headers,
        lookup: guardedLookup(opts.resolver) as never,
        timeout: opts.timeoutMs,
      },
      (res) => {
        const chunks: Buffer[] = [];
        let size = 0;
        res.on('data', (c: Buffer) => {
          size += c.length;
          if (size > opts.maxBytes) {
            req.destroy(new SsrfBlockedError('Response too large'));
            return;
          }
          chunks.push(c);
        });
        res.on('end', () =>
          resolve({ status: res.statusCode ?? 0, headers: res.headers, body: Buffer.concat(chunks), finalUrl: url.toString() }),
        );
        res.on('error', reject);
      },
    );
    const hardStop = setTimeout(() => req.destroy(new SsrfBlockedError('Request timed out')), opts.timeoutMs);
    req.on('timeout', () => req.destroy(new SsrfBlockedError('Request timed out')));
    req.on('error', (e) => {
      clearTimeout(hardStop);
      reject(e);
    });
    req.on('close', () => clearTimeout(hardStop));
    if (opts.body) req.write(opts.body);
    req.end();
  });
}

/**
 * Perform an HTTPS request to an untrusted URL. Redirects are followed
 * manually and every hop is revalidated.
 */
export async function safeRequest(rawUrl: string, options: SafeRequestOptions = {}): Promise<SafeResponse> {
  const merged = {
    ...options,
    timeoutMs: options.timeoutMs ?? DEFAULTS.timeoutMs,
    maxBytes: options.maxBytes ?? DEFAULTS.maxBytes,
  };
  const maxRedirects = options.maxRedirects ?? DEFAULTS.maxRedirects;
  const ports = options.allowedPorts ?? DEFAULTS.allowedPorts;

  let url = validateUrlShape(rawUrl, ports);
  for (let hop = 0; ; hop++) {
    const res = await once(url, merged);
    const loc = res.headers.location;
    if (res.status >= 300 && res.status < 400 && typeof loc === 'string') {
      if (hop >= maxRedirects) throw new SsrfBlockedError('Too many redirects');
      url = validateUrlShape(new URL(loc, url).toString(), ports);
      continue;
    }
    return res;
  }
}
