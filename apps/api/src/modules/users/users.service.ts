import {
  Injectable, NotFoundException, ConflictException, ForbiddenException, Logger, Optional,
} from '@nestjs/common';
import { randomBytes } from 'crypto';
import { DatabaseService } from '../../database/database.service';
import { SubscriptionService } from '../subscription/subscription.service';
import { AuthService } from '../auth/auth.service';
import { SessionRevocationService } from '../auth/session-revocation.service';
import { SessionInvalidationService } from '../auth/session-invalidation.service';
import { EmailService } from '../email/email.service';
import { PaymentRequiredException } from '../../common/exceptions/payment-required.exception';
import type { InviteUserDto } from './dto/invite-user.dto';
import type { UpdateUserDto } from './dto/update-user.dto';
import { COMPANY_ROLE_WEIGHT, getOrgCategory, type CompanyRole, type PaginationQuery } from '@engineeringos/types';
import { joinLinkColumnsReady } from '../projects/join-link';
import { errorMessage } from '../../common/exceptions/error-message';

@Injectable()
export class UsersService {
  private readonly logger = new Logger(UsersService.name);

  constructor(
    private readonly db: DatabaseService,
    private readonly subscription: SubscriptionService,
    private readonly auth: AuthService,
    private readonly sessionRevocation: SessionRevocationService,
    // Optional only so older unit tests can construct the service with four arguments;
    // always injected at runtime (AuthModule exports it).
    @Optional() private readonly invalidation?: SessionInvalidationService,
    @Optional() private readonly email?: EmailService,
  ) {}

  async findAll(companyId: string, query: PaginationQuery) {
    const page    = query.page ?? 1;
    const perPage = Math.min(query.perPage ?? 20, 100);
    const offset  = (page - 1) * perPage;
    const search  = query.search ? `%${query.search}%` : null;

    const rows = await this.db.withTenant(companyId, sql => sql`
      SELECT
        id, email, first_name, last_name, company_role, requested_company_role,
        organization_name, phone, avatar_url, is_active, last_login_at, created_at,
        COUNT(*) OVER() AS full_count
      FROM users
      WHERE company_id = ${companyId}
        AND is_active = true
        AND (
          ${search}::text IS NULL
          OR LOWER(first_name || ' ' || last_name) LIKE LOWER(${search})
          OR LOWER(email) LIKE LOWER(${search})
        )
      ORDER BY first_name, last_name
      LIMIT ${perPage} OFFSET ${offset}
    `);

    return this.db.paginate(rows, page, perPage);
  }

  async findOne(companyId: string, userId: string) {
    const [user] = await this.db.withTenant(companyId, sql => sql`
      SELECT id, email, first_name, last_name, company_role,
             phone, avatar_url, is_active, last_login_at, created_at, preferences
      FROM users
      WHERE id = ${userId} AND company_id = ${companyId}
    `);

    if (!user) throw new NotFoundException(`User ${userId} not found.`);
    return user;
  }

  async invite(companyId: string, invitedBy: string, invitedByRole: CompanyRole, dto: InviteUserDto) {
    // RolesGuard only checks that the CALLER's weight
    // clears the @Roles() minimum on this route (project_manager, weight 60);
    // it says nothing about the weight of the companyRole the caller is
    // handing to the DTO. Without this check, any project_manager/
    // bim_manager/technical_director/engineering_manager/company_admin could
    // invite a brand-new user with companyRole: 'super_admin' and the
    // service would insert it verbatim (confirmed live during the Phase 6
    // audit: a project_manager-level account successfully minted a
    // super_admin row this way). Cap the requested role to the inviter's
    // own weight; an inviter can never grant a starting role more
    // senior than themselves.
    if (dto.companyRole && COMPANY_ROLE_WEIGHT[dto.companyRole] > COMPANY_ROLE_WEIGHT[invitedByRole]) {
      throw new ForbiddenException(
        `You cannot invite a user with the role "${dto.companyRole}" -- it outranks your own role. Ask a more senior admin to send this invitation.`,
      );
    }

    // withTenant is required on every statement here; users has the same
    // tenant_isolation RLS policy as project_members (see addMember/removeMember
    // in projects.service.ts). A plain this.db.query() never sets
    // app.current_company_id, so under any DB role that isn't the table
    // owner/a superuser this SELECT would see no rows, the reactivate UPDATE
    // would silently touch 0 rows, and the INSERT would be rejected outright.
    const [existing] = await this.db.withTenant(companyId, sql => sql`
      SELECT id, is_active FROM users
      WHERE LOWER(email) = LOWER(${dto.email}) AND company_id = ${companyId}
    `);

    if (existing) {
      if (existing.isActive) throw new ConflictException('A user with this email already exists in your company.');
      // Someone who was removed (deactivated, or whose invitation was cancelled) can only be brought back by a
      // super admin, the same authority that removed them.
      if (invitedByRole !== 'super_admin') {
        throw new ForbiddenException('This person was removed. Only a super admin can invite them again.');
      }
      const limit = await this.subscription.checkLimit(companyId, 'users');
      if (!limit.allowed) throw new PaymentRequiredException('users', limit.reason);
      // Bring them back through a fresh invitation: a new 7-day link, and the old password is discarded so they
      // choose a new one (a cancelled placeholder never had one). Name and company role are kept.
      const reToken = randomBytes(32).toString('hex');
      const reExpires = new Date(Date.now() + 7 * 24 * 3600 * 1000);
      await this.db.withTenant(companyId, sql => sql`
        UPDATE users SET is_active = true, email_verified = false, password_hash = NULL,
          invitation_token = ${reToken}, invitation_expires_at = ${reExpires.toISOString()},
          company_role = COALESCE(${dto.companyRole ?? null}::company_role_enum, company_role),
          requested_company_role = ${dto.companyRole ?? null}::company_role_enum, updated_at = NOW()
        WHERE id = ${existing.id} AND company_id = ${companyId}
      `);
      await this.sessionRevocation.allowFutureAccess(existing.id as string);
      const reSent = await this.deliverInvitation(existing.id as string, dto.email.toLowerCase(), reToken, dto.message);
      this.logger.log(`Invitation re-issued for ${dto.email} (emailed: ${reSent})`);
      return { id: existing.id as string, email: dto.email.toLowerCase(), invitationSent: reSent, ...(reSent ? {} : { invitationToken: reToken }) };
    }

    // The position the inviter assigned. It is stored as the invitation's requested role, which locks it: the person
    // accepting cannot change it. A super admin's choice is final; anyone else's still waits for an admin's approval.
    const assignedRole = dto.companyRole ?? null;
    const limitCheck = await this.subscription.checkLimit(companyId, 'users');
    if (!limitCheck.allowed) {
      throw new PaymentRequiredException('users', limitCheck.reason);
    }

    const token = randomBytes(32).toString('hex');
    const expiresAt = new Date(Date.now() + 7 * 24 * 3600 * 1000); // 7 days

    const [newUser] = await this.db.withTenant(companyId, sql => sql`
      INSERT INTO users (
        company_id, email, company_role,
        first_name, last_name,
        invitation_token, invitation_expires_at,
        email_verified, requested_company_role
      ) VALUES (
        ${companyId}, ${dto.email.toLowerCase()}, ${assignedRole && invitedByRole === 'super_admin' ? assignedRole : 'client_representative'},
        '', '',
        ${token}, ${expiresAt.toISOString()},
        false, ${assignedRole}::company_role_enum
      )
      RETURNING id, email
    `);

    // The token is a bearer credential: when the email goes out it travels only
    // to the invited mailbox and is not returned to the inviting admin or
    // logged. If email is unconfigured or the send fails, the admin gets the
    // token back to share the link by hand, and invitationSent says so.
    const sent = await this.deliverInvitation(newUser.id as string, newUser.email as string, token, dto.message);
    this.logger.log(`Invitation created for ${dto.email} (emailed: ${sent})`);
    return { id: newUser.id, email: newUser.email, invitationSent: sent, ...(sent ? {} : { invitationToken: token }) };
  }

  // Emails the accept-invitation link. True only when the mail server accepted
  // the message; any failure (SMTP not configured, unreachable, rejected) is
  // logged (user id only, no token or address) and returns false so the caller falls back to
  // handing the link to the inviting admin.
  private async deliverInvitation(userId: string, to: string, token: string, message?: string): Promise<boolean> {
    if (!this.email) return false;
    try {
      const receipt = await this.email.sendInvitationEmail(to, this.auth.buildInvitationLink(token), message);
      return receipt.accepted.length > 0;
    } catch (err) {
      this.logger.error(`Failed to send invitation email to user ${userId}: ${errorMessage(err)}`);
      return false;
    }
  }

  async update(companyId: string, requestingUserId: string, requestingUserRole: string, targetUserId: string, dto: UpdateUserDto) {
    const target = await this.findOne(companyId, targetUserId);

    // Only super_admin can change roles or deactivate users; company_admin
    // has no authority here by default under the permission model (its only
    // inherent authority is creating projects; anything else needs a
    // super_admin-granted per-project permission, which doesn't apply to
    // company-wide user management like this).
    if ((dto.companyRole || dto.isActive !== undefined) && requestingUserRole !== 'super_admin') {
      throw new ForbiddenException('Only a super_admin can change roles or account status.');
    }

    // Users can only edit their own basic profile unless they are admin
    if (requestingUserId !== targetUserId && !['company_admin', 'super_admin'].includes(requestingUserRole)) {
      throw new ForbiddenException('You can only edit your own profile.');
    }

    const hasUpdates = dto.firstName !== undefined || dto.lastName !== undefined
      || dto.phone !== undefined || dto.companyRole !== undefined || dto.isActive !== undefined
      || dto.onboardingCompleted !== undefined;
    if (!hasUpdates) return target;

    // An admin explicitly setting companyRole here *is* the approval action
    // for a pending self-selected-role request, whether they approve it
    // as-requested or override it with something else; either way clears
    // requested_company_role so PendingApprovalGuard stops blocking them on
    // their next token refresh/login.
    const [updated] = await this.db.withTenant(companyId, sql => sql`
      UPDATE users SET
        first_name   = COALESCE(${dto.firstName ?? null}, first_name),
        last_name    = COALESCE(${dto.lastName ?? null}, last_name),
        phone        = COALESCE(${dto.phone ?? null}, phone),
        company_role = COALESCE(${dto.companyRole ?? null}, company_role),
        requested_company_role = CASE WHEN ${dto.companyRole ?? null}::company_role_enum IS NOT NULL THEN NULL ELSE requested_company_role END,
        is_active    = COALESCE(${dto.isActive ?? null}, is_active),
        -- (Phase 2 verification: the ::boolean cast above is required. Without it PostgreSQL cannot infer
        -- the type of a NULL parameter and rejects every update that omits onboardingCompleted.)
        -- Reuses the existing preferences JSONB column -- no new migration,
        -- no new table. Only ever merges the single onboardingCompleted key,
        -- never the whole dto, so nothing else a caller might add here could
        -- accidentally be written into it.
        preferences  = CASE WHEN ${dto.onboardingCompleted ?? null}::boolean IS NOT NULL
                         THEN jsonb_set(preferences, '{onboardingCompleted}', to_jsonb(${dto.onboardingCompleted ?? null}::boolean))
                         ELSE preferences END,
        updated_at   = NOW()
      WHERE id = ${targetUserId} AND company_id = ${companyId}
      RETURNING id, email, first_name, last_name, company_role, is_active, requested_company_role, preferences
    `);

    // Approving an account that signed up through a project's join link also puts the person on that project, as a
    // plain viewer (subcontractor staff as 'subcontractor', the same rule as adding a member by hand). The request is
    // consumed either way, so approving never leaves a stale request behind.
    if (dto.companyRole && await joinLinkColumnsReady(this.db)) {
      const subcontractor = getOrgCategory(dto.companyRole as CompanyRole) === 'subcontractor';
      await this.db.withTenant(companyId, async (sql) => {
        const [request] = await sql`SELECT requested_project_id FROM users WHERE id = ${targetUserId} AND company_id = ${companyId}`;
        const projectId = request?.requestedProjectId as string | null | undefined;
        if (!projectId) return;
        await sql`
          INSERT INTO project_members (project_id, user_id, company_id, role, invited_by)
          SELECT p.id, ${targetUserId}, ${companyId}, ${subcontractor ? 'subcontractor' : 'viewer'}, ${requestingUserId}
          FROM projects p WHERE p.id = ${projectId} AND p.company_id = ${companyId}
          ON CONFLICT (project_id, user_id) DO NOTHING
        `;
        await sql`UPDATE users SET requested_project_id = NULL WHERE id = ${targetUserId} AND company_id = ${companyId}`;
      });
    }

    // Take effect immediately instead of at the next 15-minute token refresh.
    // Setting a role explicitly (change or approval) and deactivation both invalidate the user's
    // already-issued access tokens; the next request gets 401 TOKEN_STALE, the client refreshes,
    // and the new token carries the current role. Done after the database change so a refresh that
    // races with it can only ever read the new role.
    if (dto.isActive === true) await this.sessionRevocation.allowFutureAccess(targetUserId);
    if (dto.isActive === false) {
      await this.db.withTenant(companyId, sql => sql`UPDATE refresh_tokens SET revoked_at = NOW() WHERE user_id = ${targetUserId} AND company_id = ${companyId} AND revoked_at IS NULL`);
      // Invalidate first: it never throws and also drops live chat sockets in-process, so it must run
      // even if the Redis deny-list write below fails.
      await this.invalidation?.invalidateUserSessions(targetUserId, 'deactivated');
      await this.sessionRevocation.denyFutureAccess(targetUserId);
    } else if (dto.companyRole !== undefined) {
      await this.invalidation?.invalidateUserSessions(targetUserId, 'role_changed');
    }
    return { ...updated, onboardingCompleted: Boolean((updated.preferences as Record<string, unknown> | null)?.onboardingCompleted) };
  }

  // Cancels an invitation that was never accepted (super admin only, enforced on the route). Narrower than
  // deactivate(): it applies only to a placeholder account (email not verified, invitation still outstanding), never
  // to a real, accepted account. The placeholder is deactivated (seat freed), its invitation link stops working, and
  // its project membership and organization designation are removed with it.
  async cancelInvitation(companyId: string, userId: string) {
    return this.db.withTenant(companyId, async (sql) => {
      const [u] = await sql`SELECT id, email_verified, invitation_token FROM users WHERE id = ${userId} AND company_id = ${companyId}`;
      if (!u) throw new NotFoundException(`User ${userId} not found.`);
      if (u.emailVerified || !u.invitationToken) {
        throw new ConflictException('This person has already accepted their invitation, so it cannot be cancelled. Deactivating an active account needs a super admin.');
      }
      await sql`
        UPDATE users SET is_active = false, invitation_token = NULL, invitation_expires_at = NULL, updated_at = NOW()
        WHERE id = ${userId} AND company_id = ${companyId} AND email_verified = false
      `;
      await sql`DELETE FROM project_organization_members WHERE user_id = ${userId} AND company_id = ${companyId}`;
      await sql`DELETE FROM project_members WHERE user_id = ${userId} AND company_id = ${companyId}`;
      return { message: 'Invitation cancelled.' };
    });
  }

  async deactivate(companyId: string, userId: string) {
    const result = await this.db.withTenant(companyId, sql => sql`
      UPDATE users SET is_active = false, updated_at = NOW()
      WHERE id = ${userId} AND company_id = ${companyId}
    `);
    if (result.count === 0) {
      throw new NotFoundException(`User ${userId} not found.`);
    }
    // Revoke all sessions
    await this.db.withTenant(companyId, sql => sql`UPDATE refresh_tokens SET revoked_at = NOW() WHERE user_id = ${userId} AND company_id = ${companyId}`);
    // M-1 fix: this message previously claimed immediate revocation while
    // an already-issued access token actually stayed valid for its full
    // remaining lifetime (refresh tokens were the only thing really
    // revoked here). denyFutureAccess() closes that gap; see
    // SessionRevocationService's own comment; so the message is now
    // accurate rather than aspirational.
    await this.invalidation?.invalidateUserSessions(userId, 'deactivated'); // first: never throws, drops live sockets
    await this.sessionRevocation.denyFutureAccess(userId);
    return { message: 'User deactivated and all sessions revoked.' };
  }

  // Admin-assisted password reset: the fallback for people who can't
  // reliably rely on email (realistic for site-based engineers/draftsmen).
  // Reuses AuthService.forgotPassword()'s exact token scheme
  // (generatePasswordResetToken/buildPasswordResetLink) so a token
  // generated here and one emailed via forgotPassword() are
  // indistinguishable to resetPassword(): same expiry, same single-use
  // consumption. The only difference is delivery: this returns the raw
  // link in the response for the calling admin to copy and hand to the
  // person directly (WhatsApp, in person, printed on-site), the same
  // manual-delivery pattern invite() already uses for invitationToken.
  async adminResetPassword(companyId: string, targetUserId: string) {
    const target = await this.findOne(companyId, targetUserId); // throws NotFoundException if missing
    if (!target.isActive) {
      throw new ForbiddenException('Cannot reset the password of a deactivated account.');
    }

    const { token, expiresAt } = await this.auth.generatePasswordResetToken(companyId, targetUserId);
    const resetLink = this.auth.buildPasswordResetLink(token);

    // Also email the link to the person, and tell the admin whether the mail
    // server accepted it. The link is always returned so a message that a mail
    // filter holds back never leaves the person locked out.
    let emailStatus: 'sent' | 'failed' | 'unavailable' = 'unavailable';
    if (this.email) {
      try {
        const receipt = await this.email.sendPasswordResetEmail(target.email, resetLink);
        emailStatus = receipt.accepted.length > 0 ? 'sent' : 'failed';
      } catch (err) {
        emailStatus = 'failed';
        this.logger.error(`Failed to send reset email to user ${targetUserId}: ${errorMessage(err)}`);
      }
    }
    return { resetLink, expiresAt: expiresAt.toISOString(), emailStatus };
  }
}