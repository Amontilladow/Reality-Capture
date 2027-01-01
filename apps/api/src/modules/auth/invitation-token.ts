import { createHash } from 'crypto';

// An invitation link is a bearer credential for a new account, so only its digest is stored: a copy of the database
// cannot be used to accept anyone's invitation. The prefix tells a digest apart from a token stored before this.
const PREFIX = 'h1:';

export function hashInvitationToken(token: string): string {
  return PREFIX + createHash('sha256').update(token).digest('hex');
}

/** The stored values a presented token may match. Links sent before digests were stored last 7 days; after
 * 2027-01-09 the second value can be dropped. A stored digest presented as a token never matches itself. */
export function invitationTokenMatches(token: string): string[] {
  return token.startsWith(PREFIX) ? [hashInvitationToken(token)] : [hashInvitationToken(token), token];
}
