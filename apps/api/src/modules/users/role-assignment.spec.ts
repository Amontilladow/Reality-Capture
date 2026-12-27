import { ForbiddenException } from '@nestjs/common';
import { plainToInstance } from 'class-transformer';
import { validate } from 'class-validator';
import { UsersService } from './users.service';
import { SelfSignupDto } from '../auth/dto/self-signup.dto';
import { AcceptInvitationDto } from '../auth/dto/accept-invitation.dto';
import { RegisterCompanyDto } from '../tenancy/dto/register-company.dto';
import type { DatabaseService } from '../../database/database.service';
import type { SubscriptionService } from '../subscription/subscription.service';
import type { AuthService } from '../auth/auth.service';
import type { SessionRevocationService } from '../auth/session-revocation.service';
import { sessionInvalidationOff } from '../../test-utils/session-invalidation-stub';
import { emailNotAccepted } from '../../test-utils/email-stub';

// Privilege-escalation regression suite (finding F-04 / Phase 3): every path that can set a
// company role. Synthetic ids only.
describe('role assignment paths', () => {
  function makeUsers() {
    const withTenant = jest.fn().mockResolvedValue([{ id: 'target', companyRole: 'client_representative' }]);
    const svc = new UsersService(
      { withTenant } as unknown as DatabaseService,
      {} as unknown as SubscriptionService,
      {} as unknown as AuthService,
      { denyFutureAccess: jest.fn() } as unknown as SessionRevocationService,
      sessionInvalidationOff(),
      emailNotAccepted(),
    );
    return { svc, withTenant };
  }

  describe('UsersService.update (role / status change)', () => {
    it.each(['company_admin', 'project_manager', 'engineering_manager', 'general_manager', 'chairman', 'client_representative'])(
      '%s cannot change anyone\'s company role, including their own',
      async (role) => {
        const { svc } = makeUsers();
        await expect(svc.update('company-1', 'user-1', role, 'user-1', { companyRole: 'super_admin' } as never)).rejects.toThrow(ForbiddenException);
        await expect(svc.update('company-1', 'user-1', role, 'user-2', { companyRole: 'chairman' } as never)).rejects.toThrow(ForbiddenException);
      },
    );

    it.each(['company_admin', 'project_manager', 'chairman'])('%s cannot deactivate or reactivate accounts', async (role) => {
      const { svc } = makeUsers();
      await expect(svc.update('company-1', 'user-1', role, 'user-2', { isActive: false } as never)).rejects.toThrow(ForbiddenException);
    });

    it('an ordinary employee cannot edit another user\'s profile', async () => {
      const { svc } = makeUsers();
      await expect(svc.update('company-1', 'user-1', 'client_representative', 'user-2', { firstName: 'X' } as never)).rejects.toThrow(ForbiddenException);
    });

    it('a super_admin can change roles (legitimate admin onboarding is preserved)', async () => {
      const { svc, withTenant } = makeUsers();
      await expect(svc.update('company-1', 'admin-1', 'super_admin', 'user-2', { companyRole: 'project_manager' } as never)).resolves.toBeDefined();
      expect(withTenant).toHaveBeenCalled();
    });
  });

  describe('self-requested roles can never be super_admin', () => {
    const base = { firstName: 'Ann', lastName: 'Lee', password: 'a-long-password', token: 't'.repeat(40), signupCode: 'ABCD2345', email: 'a@example.com', organizationName: 'Acme' };

    it.each([[SelfSignupDto], [AcceptInvitationDto]])('%p rejects requestedRole=super_admin', async (Dto) => {
      const errors = await validate(plainToInstance(Dto as never, { ...base, requestedRole: 'super_admin' }) as object);
      expect(errors.some((e) => e.property === 'requestedRole')).toBe(true);
    });

    it.each([[SelfSignupDto], [AcceptInvitationDto]])('%p accepts an ordinary requested role (which only takes effect after approval)', async (Dto) => {
      const errors = await validate(plainToInstance(Dto as never, { ...base, requestedRole: 'client_representative' }) as object);
      expect(errors.some((e) => e.property === 'requestedRole')).toBe(false);
    });
  });

  describe('company registration payload', () => {
    const base = { companyName: 'Acme', slug: 'acme', adminEmail: 'a@example.com', adminFirstName: 'Ann', adminLastName: 'Lee', adminPassword: 'a-long-password' };

    it('is invalid without an invitation token (no anonymous tenant creation)', async () => {
      const errors = await validate(plainToInstance(RegisterCompanyDto, base));
      expect(errors.some((e) => e.property === 'inviteToken')).toBe(true);
    });

    it('is invalid with a short/guessable token', async () => {
      const errors = await validate(plainToInstance(RegisterCompanyDto, { ...base, inviteToken: 'letmein' }));
      expect(errors.some((e) => e.property === 'inviteToken')).toBe(true);
    });

    it('is valid with a 64-char token', async () => {
      const errors = await validate(plainToInstance(RegisterCompanyDto, { ...base, inviteToken: 'f'.repeat(64) }));
      expect(errors).toHaveLength(0);
    });
  });
});
