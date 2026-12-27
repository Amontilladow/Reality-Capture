import { ForbiddenException, NotFoundException } from '@nestjs/common';
import { UsersService } from './users.service';
import type { DatabaseService } from '../../database/database.service';
import type { SubscriptionService } from '../subscription/subscription.service';
import type { AuthService } from '../auth/auth.service';
import type { SessionRevocationService } from '../auth/session-revocation.service';
import type { EmailService } from '../email/email.service';
import { sessionInvalidationOff } from '../../test-utils/session-invalidation-stub';
import { emailNotAccepted } from '../../test-utils/email-stub';

describe('UsersService.adminResetPassword', () => {
  function makeService(opts: { targetRow?: Record<string, unknown> | null } = {}) {
    const targetRow = opts.targetRow === undefined ? { id: 'user-2', email: 'target@aecom.com', isActive: true } : opts.targetRow;
    const withTenant = jest.fn().mockResolvedValue(targetRow ? [targetRow] : []);
    const db = { withTenant };

    const subscription = {} as unknown as SubscriptionService;

    const generatePasswordResetToken = jest.fn().mockResolvedValue({
      token: 'a'.repeat(64),
      expiresAt: new Date('2026-01-01T13:00:00.000Z'),
    });
    const buildPasswordResetLink = jest.fn((token: string) => `https://app.example.com/reset-password?token=${token}`);
    const auth = { generatePasswordResetToken, buildPasswordResetLink };

    const sessionRevocation = { denyFutureAccess: jest.fn() };
    const sendPasswordResetEmail = jest.fn().mockResolvedValue({ messageId: 'm1', accepted: ['target@aecom.com'], rejected: [] });
    const svc = new UsersService(
      db as unknown as DatabaseService,
      subscription,
      auth as unknown as AuthService,
      sessionRevocation as unknown as SessionRevocationService,
      sessionInvalidationOff(),
      { sendPasswordResetEmail } as unknown as EmailService,
    );
    return { svc, generatePasswordResetToken, buildPasswordResetLink, sendPasswordResetEmail };
  }

  it("generates a link via AuthService's shared token helper (same mechanism forgotPassword() uses) and returns it directly", async () => {
    const { svc, generatePasswordResetToken, buildPasswordResetLink } = makeService();

    const result = await svc.adminResetPassword('company-1', 'user-2');

    expect(generatePasswordResetToken).toHaveBeenCalledWith('company-1', 'user-2');
    expect(buildPasswordResetLink).toHaveBeenCalledWith('a'.repeat(64));
    expect(result).toEqual({
      resetLink: 'https://app.example.com/reset-password?token=' + 'a'.repeat(64),
      expiresAt: '2026-01-01T13:00:00.000Z',
      emailStatus: 'sent',
    });
  });

  it('emails the link to the target and still returns it when the email fails', async () => {
    const { svc, sendPasswordResetEmail } = makeService();
    sendPasswordResetEmail.mockRejectedValueOnce(new Error('smtp down'));
    const result = await svc.adminResetPassword('company-1', 'user-2');
    expect(sendPasswordResetEmail).toHaveBeenCalledWith('target@aecom.com', expect.stringContaining('reset-password?token='));
    expect(result.emailStatus).toBe('failed');
    expect(result.resetLink).toContain('reset-password?token=');
  });

  it('reports failed when the mail server accepts no recipient', async () => {
    const { svc, sendPasswordResetEmail } = makeService();
    sendPasswordResetEmail.mockResolvedValueOnce({ messageId: 'm2', accepted: [], rejected: ['target@aecom.com'] });
    expect((await svc.adminResetPassword('company-1', 'user-2')).emailStatus).toBe('failed');
  });

  it('throws NotFoundException for a user that does not exist in this company', async () => {
    const { svc, generatePasswordResetToken } = makeService({ targetRow: null });
    await expect(svc.adminResetPassword('company-1', 'nonexistent')).rejects.toThrow(NotFoundException);
    expect(generatePasswordResetToken).not.toHaveBeenCalled();
  });

  it('refuses to reset the password of a deactivated account', async () => {
    const { svc, generatePasswordResetToken } = makeService({ targetRow: { id: 'user-2', email: 'target@aecom.com', isActive: false } });
    await expect(svc.adminResetPassword('company-1', 'user-2')).rejects.toThrow(ForbiddenException);
    expect(generatePasswordResetToken).not.toHaveBeenCalled();
  });
});

// Phase 4F: onboardingCompleted is stored in the existing preferences
// JSONB column, written through the same self-profile-edit path as
// firstName/lastName/phone; these tests cover that it's wired into
// update()'s hasUpdates gate and authorization the same way those are,
// and that the service flattens preferences.onboardingCompleted onto the
// returned object for the caller's convenience.
describe('UsersService.update -- onboardingCompleted', () => {
  function makeService(findOneRow: Record<string, unknown>, updateRow: Record<string, unknown>) {
    const withTenant = jest.fn()
      .mockResolvedValueOnce([findOneRow])
      .mockResolvedValueOnce([updateRow]);
    const db = { withTenant };
    const svc = new UsersService(
      db as unknown as DatabaseService,
      {} as unknown as SubscriptionService,
      {} as unknown as AuthService,
      {} as unknown as SessionRevocationService,
      sessionInvalidationOff(),
      emailNotAccepted(),
    );
    return { svc, withTenant };
  }

  it('lets a user mark their own onboarding complete without any admin role', async () => {
    const { svc, withTenant } = makeService(
      { id: 'user-2', companyRole: 'project_engineer', isActive: true, preferences: {} },
      { id: 'user-2', email: 'target@aecom.com', preferences: { onboardingCompleted: true } },
    );

    const result = await svc.update('company-1', 'user-2', 'project_engineer', 'user-2', { onboardingCompleted: true });

    expect(withTenant).toHaveBeenCalledTimes(2);
    expect(result).toEqual(expect.objectContaining({ onboardingCompleted: true }));
  });

  it('lets a user restart (uncomplete) their own onboarding', async () => {
    const { svc } = makeService(
      { id: 'user-2', companyRole: 'consultant', isActive: true, preferences: { onboardingCompleted: true } },
      { id: 'user-2', email: 'target@aecom.com', preferences: { onboardingCompleted: false } },
    );

    const result = await svc.update('company-1', 'user-2', 'consultant', 'user-2', { onboardingCompleted: false });

    expect(result).toEqual(expect.objectContaining({ onboardingCompleted: false }));
  });

  it('does not touch the database when onboardingCompleted is the only field and already unset', async () => {
    const { svc, withTenant } = makeService(
      { id: 'user-2', companyRole: 'consultant', isActive: true, preferences: {} },
      {},
    );

    const result = await svc.update('company-1', 'user-2', 'consultant', 'user-2', {});

    // hasUpdates is false for an empty dto; findOne() still runs (1 call),
    // the UPDATE never does.
    expect(withTenant).toHaveBeenCalledTimes(1);
    expect(result).toEqual({ id: 'user-2', companyRole: 'consultant', isActive: true, preferences: {} });
  });

  it('still blocks one user from completing onboarding on someone else\'s behalf unless they are an admin', async () => {
    const { svc } = makeService(
      { id: 'user-2', companyRole: 'consultant', isActive: true, preferences: {} },
      {},
    );

    await expect(
      svc.update('company-1', 'user-3', 'consultant', 'user-2', { onboardingCompleted: true }),
    ).rejects.toThrow(ForbiddenException);
  });
});

// Phase 6 security fix regression tests: RolesGuard only checks that the
// CALLER's own weight clears @Roles('company_admin','engineering_manager',
// 'project_manager')'s minimum (project_manager, weight 60): it says
// nothing about the weight of the companyRole in the request body. Before
// this fix, invite() inserted dto.companyRole verbatim, so a project_manager
// (or bim_manager/technical_director/engineering_manager) could invite a
// brand-new user with companyRole: 'super_admin' and it would be granted
// immediately, no approval step. Confirmed live during the Phase 6 audit.
describe('UsersService.invite -- role escalation cap', () => {
  function makeService() {
    // invite() only reaches its first withTenant call (the existing-user
    // lookup) if the role-weight check passes; these tests assert the
    // escalation attempts throw before that, so the mock's resolved value
    // is irrelevant for the rejection cases and only exercised by the
    // "allowed" case.
    const withTenant = jest.fn().mockResolvedValue([]);
    const db = { withTenant };
    const subscription = { checkLimit: jest.fn().mockResolvedValue({ allowed: true }) };
    const svc = new UsersService(
      db as unknown as DatabaseService,
      subscription as unknown as SubscriptionService,
      {} as unknown as AuthService,
      {} as unknown as SessionRevocationService,
      sessionInvalidationOff(),
      emailNotAccepted(),
    );
    return { svc, withTenant };
  }

  it('refuses to let a project_manager invite a new user as super_admin', async () => {
    const { svc, withTenant } = makeService();

    await expect(
      svc.invite('company-1', 'inviter-1', 'project_manager', { email: 'escalated@evil.example', companyRole: 'super_admin' }),
    ).rejects.toThrow(ForbiddenException);
    expect(withTenant).not.toHaveBeenCalled();
  });

  it('refuses to let a consultant invite a new user as company_admin', async () => {
    const { svc, withTenant } = makeService();

    await expect(
      svc.invite('company-1', 'inviter-1', 'consultant', { email: 'escalated@evil.example', companyRole: 'company_admin' }),
    ).rejects.toThrow(ForbiddenException);
    expect(withTenant).not.toHaveBeenCalled();
  });

  it('allows inviting a role at or below the inviter\'s own weight', async () => {
    const { svc, withTenant } = makeService();
    withTenant
      .mockResolvedValueOnce([]) // existing-user lookup: none found
      .mockResolvedValueOnce([{ id: 'new-user-1', email: 'new.engineer@aecom.com' }]); // insert

    const result = await svc.invite('company-1', 'inviter-1', 'project_manager', { email: 'new.engineer@aecom.com', companyRole: 'consultant' });

    expect(result).toEqual(expect.objectContaining({ id: 'new-user-1', email: 'new.engineer@aecom.com' }));
  });

  it('allows a super_admin to invite another super_admin (equal weight is not an escalation)', async () => {
    const { svc, withTenant } = makeService();
    withTenant
      .mockResolvedValueOnce([])
      .mockResolvedValueOnce([{ id: 'new-user-2', email: 'new.admin@aecom.com' }]);

    const result = await svc.invite('company-1', 'inviter-1', 'super_admin', { email: 'new.admin@aecom.com', companyRole: 'super_admin' });

    expect(result).toEqual(expect.objectContaining({ id: 'new-user-2' }));
  });

  it('allows inviting with no companyRole at all (defers to the pending-approval flow), regardless of inviter weight', async () => {
    const { svc, withTenant } = makeService();
    withTenant
      .mockResolvedValueOnce([])
      .mockResolvedValueOnce([{ id: 'new-user-3', email: 'new.consultant@aecom.com' }]);

    const result = await svc.invite('company-1', 'inviter-1', 'project_manager', { email: 'new.consultant@aecom.com' });

    expect(result).toEqual(expect.objectContaining({ id: 'new-user-3' }));
  });
});

// M-1 fix (KNOWN_ISSUES_AND_REMEDIATION.md): deactivate() previously only
// revoked refresh tokens, leaving a pre-existing access token usable for
// its full remaining lifetime despite the response claiming otherwise.
// denyFutureAccess() (SessionRevocationService, checked by JwtStrategy on
// every request) closes that gap; these tests prove it's actually
// called, with the deactivated user's id, only when the user row was
// really found and updated.
describe('UsersService.deactivate', () => {
  function makeService(updateCount: number) {
    const withTenant = jest.fn()
      .mockResolvedValueOnce({ count: updateCount }) // UPDATE users SET is_active = false
      .mockResolvedValueOnce([]); // UPDATE refresh_tokens ... revoked_at
    const db = { withTenant };
    const sessionRevocation = { denyFutureAccess: jest.fn() };
    const svc = new UsersService(
      db as unknown as DatabaseService,
      {} as unknown as SubscriptionService,
      {} as unknown as AuthService,
      sessionRevocation as unknown as SessionRevocationService,
      sessionInvalidationOff(),
      emailNotAccepted(),
    );
    return { svc, sessionRevocation };
  }

  it('calls denyFutureAccess with the deactivated user\'s id after a successful deactivation', async () => {
    const { svc, sessionRevocation } = makeService(1);

    const result = await svc.deactivate('company-1', 'user-2');

    expect(sessionRevocation.denyFutureAccess).toHaveBeenCalledWith('user-2');
    expect(result).toEqual({ message: 'User deactivated and all sessions revoked.' });
  });

  it('throws NotFoundException and never calls denyFutureAccess for a user that does not exist in this company', async () => {
    const { svc, sessionRevocation } = makeService(0);

    await expect(svc.deactivate('company-1', 'missing')).rejects.toThrow(NotFoundException);
    expect(sessionRevocation.denyFutureAccess).not.toHaveBeenCalled();
  });
});

describe('UsersService.invite email delivery', () => {
  const accepted = { messageId: 'm-1', accepted: ['invitee@aecom.com'], rejected: [] };
  function makeService(sendInvitationEmail: jest.Mock | null, existing: Array<Record<string, unknown>> = []) {
    const withTenant = jest.fn()
      .mockResolvedValueOnce(existing) // existing-user lookup
      .mockResolvedValueOnce([{ id: 'new-user-9', email: 'invitee@aecom.com' }]); // insert, or the re-issue UPDATE
    const db = { withTenant };
    const subscription = { checkLimit: jest.fn().mockResolvedValue({ allowed: true }) };
    const auth = { buildInvitationLink: (token: string) => `https://app.example.com/accept-invitation?token=${token}` };
    const svc = new UsersService(
      db as unknown as DatabaseService,
      subscription as never,
      auth as unknown as AuthService,
      { denyFutureAccess: jest.fn(), allowFutureAccess: jest.fn() } as unknown as SessionRevocationService,
      sessionInvalidationOff(),
      sendInvitationEmail ? ({ sendInvitationEmail } as never) : emailNotAccepted(),
    );
    return svc;
  }

  it('emails the accept link and does NOT hand the token back to the inviting admin', async () => {
    const send = jest.fn().mockResolvedValue(accepted);
    const result = await makeService(send).invite('company-1', 'inviter-1', 'super_admin', { email: 'Invitee@aecom.com', message: 'Welcome aboard' });

    expect(send).toHaveBeenCalledTimes(1);
    const [to, link, message] = send.mock.calls[0] as [string, string, string];
    expect(to).toBe('invitee@aecom.com');
    expect(link).toMatch(/^https:\/\/app\.example\.com\/accept-invitation\?token=[0-9a-f]{64}$/);
    expect(message).toBe('Welcome aboard');
    expect(result.invitationSent).toBe(true);
    expect(result).not.toHaveProperty('invitationToken');
  });

  it('falls back to returning the token, with invitationSent false, when the send fails', async () => {
    const send = jest.fn().mockRejectedValue(new Error('SMTP is not configured'));
    const result = await makeService(send).invite('company-1', 'inviter-1', 'super_admin', { email: 'invitee@aecom.com' });

    expect(result.invitationSent).toBe(false);
    expect(result).toHaveProperty('invitationToken');
  });

  it('treats a message the mail server did not accept as not sent', async () => {
    const send = jest.fn().mockResolvedValue({ messageId: 'm-2', accepted: [], rejected: ['invitee@aecom.com'] });
    const result = await makeService(send).invite('company-1', 'inviter-1', 'super_admin', { email: 'invitee@aecom.com' });

    expect(result.invitationSent).toBe(false);
    expect(result).toHaveProperty('invitationToken');
  });

  it('reports not-sent with a manual-link fallback when no email service is wired in', async () => {
    const result = await makeService(null).invite('company-1', 'inviter-1', 'super_admin', { email: 'invitee@aecom.com' });
    expect(result.invitationSent).toBe(false);
    expect(result).toHaveProperty('invitationToken');
  });

  it('also emails a re-issued invitation for someone who was removed', async () => {
    const send = jest.fn().mockResolvedValue(accepted);
    const result = await makeService(send, [{ id: 'old-user-3', isActive: false }]).invite('company-1', 'inviter-1', 'super_admin', { email: 'invitee@aecom.com' });

    expect(send).toHaveBeenCalledTimes(1);
    expect(result.invitationSent).toBe(true);
    expect(result).not.toHaveProperty('invitationToken');
  });
});
