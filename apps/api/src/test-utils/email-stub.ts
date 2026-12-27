import type { EmailService } from '../modules/email/email.service';

/**
 * An EmailService whose messages the mail server never accepts: the
 * invitation and reset paths report "not sent", so callers fall back to
 * handing the link to the admin. For specs that don't exercise email.
 */
export function emailNotAccepted(): EmailService {
  const notAccepted = async () => ({ messageId: '', accepted: [], rejected: [] });
  return { sendInvitationEmail: notAccepted, sendPasswordResetEmail: notAccepted } as unknown as EmailService;
}
