import { lookup } from 'node:dns/promises';
import { isIP } from 'node:net';
import { BadRequestException } from '@nestjs/common';
import { isBlockedAddress } from '../../common/net/ssrf-guard';

// User-supplied IMAP/SMTP hosts are fetched from the API host, so they get the
// same SSRF protection as CalDAV: only public addresses, only mail ports, and
// the connection is made to the address we validated (not re-resolved), with
// the original hostname kept for TLS verification.
export const ALLOWED_IMAP_PORTS = [993, 143];
export const ALLOWED_SMTP_PORTS = [465, 587];

export interface SafeTarget { address: string; servername: string }

export async function resolveSafeHost(
  host: string,
  port: number,
  allowedPorts: number[],
  resolver: (h: string) => Promise<{ address: string }[]> = (h) => lookup(h, { all: true }),
): Promise<SafeTarget> {
  const clean = host.trim().toLowerCase();
  if (!/^[a-z0-9]([a-z0-9.-]{0,251}[a-z0-9])?$/.test(clean) || !clean.includes('.')) {
    throw new BadRequestException('Mail server host name is not valid.');
  }
  if (!allowedPorts.includes(port)) {
    throw new BadRequestException(`Port ${port} is not allowed. Use ${allowedPorts.join(' or ')}.`);
  }
  if (isIP(clean)) throw new BadRequestException('Use a host name, not an IP address.');

  let addrs: { address: string }[];
  try { addrs = await resolver(clean); } catch { throw new BadRequestException('Mail server host name could not be resolved.'); }
  if (!addrs.length || addrs.some((a) => isBlockedAddress(a.address))) {
    throw new BadRequestException('Mail server address is not allowed.');
  }
  return { address: addrs[0].address, servername: clean };
}
