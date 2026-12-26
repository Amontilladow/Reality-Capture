import { registerAs } from '@nestjs/config';

// OpenInbox (sums001/OpenInbox, a self-hosted Cloudflare mail server) support:
//   * mail intake: OpenInbox new-mail webhooks file mail into RFIs, the Documents Hub review queue and snags;
//   * a third Mail page account type that reads and sends through OpenInbox's Inbox API.
// Feature flag, off by default: every /mail-intake route answers 404 and the Mail page offers no OpenInbox
// account until OPENINBOX_ENABLED is exactly 'true'. Nothing here deploys or configures OpenInbox itself.
export default registerAs('openinbox', () => ({
  enabled: process.env.OPENINBOX_ENABLED === 'true',
}));
