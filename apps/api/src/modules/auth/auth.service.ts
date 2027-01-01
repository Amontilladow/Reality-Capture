import {
  Injectable, Optional, UnauthorizedException, BadRequestException, ConflictException, Logger,
} from '@nestjs/common';
import { JwtService } from '@nestjs/jwt';
import { ConfigService } from '@nestjs/config';
import * as argon2 from 'argon2';
import { randomBytes, createHash } from 'crypto';
import { DatabaseService } from '../../database/database.service';
import { EmailService } from '../email/email.service';
import type { LoginDto } from './dto/login.dto';
import type { AcceptInvitationDto } from './dto/accept-invitation.dto';
import type { SelfSignupDto } from './dto/self-signup.dto';
import type { ResetPasswordDto } from './dto/reset-password.dto';
import type { AuthTokens, JwtPayload, AuthenticatedUser, CompanyRole } from '@engineeringos/types';
import { invitationTokenMatches } from './invitation-token';
import { LoginAttemptsService } from './login-attempts.service';
import { errorMessage } from '../../common/exceptions/error-message';

/** The users columns the sign-in paths read back (`SELECT u.*` / `RETURNING *`); the rest pass through. */
type UserIdentityRow = Record<string, unknown> & {
  id: string;
  email: string;
  companyId: string;
  companyRole: CompanyRole;
  firstName: string;
  lastName: string;
  requestedCompanyRole: CompanyRole | null;
};

/** login(): the user row plus its company's active flag. */
type SignInUserRow = UserIdentityRow & {
  isActive: boolean;
  emailVerified: boolean;
  passwordHash: string | null;
  preferences: Record<string, unknown> | null;
  companyActive: boolean;
};

@Injectable()
export class AuthService {
  private readonly logger = new Logger(AuthService.name);

  constructor(
    private readonly db: DatabaseService,
    private readonly jwt: JwtService,
    private readonly config: ConfigService,
    private readonly email: EmailService,
    // Always provided by Nest; optional so tests of other things need not supply it.
    @Optional() private readonly attempts?: LoginAttemptsService,
  ) {}

  // ── Login ─────────────────────────────────────────────────────────────────
  async login(dto: LoginDto, ipAddress?: string, userAgent?: string): Promise<{ tokens: AuthTokens; user: AuthenticatedUser }> {
    // Counted per address, whether or not it has an account, before any password work.
    await this.attempts?.recordAttempt(dto.email);

    // Find user: email is globally unique across the platform (unique per company, but
    // we search globally so users with the same email at different companies get a clear error).
    // withSystemBypass required; there's no companyId to withTenant() by here, that's the
    // whole point of a global lookup. See DatabaseService.withSystemBypass() and migration 052.
    // An address is unique within a company only (users UNIQUE(company_id, email)), so it can have an account in
    // more than one. The password says which one is meant: taking the first row would let an account created under
    // the same address elsewhere lock its owner out.
    const accounts = await this.db.withSystemBypass(sql => sql<SignInUserRow[]>`
      SELECT u.*, c.is_active AS company_active
      FROM users u
      JOIN companies c ON c.id = u.company_id
      WHERE LOWER(u.email) = LOWER(${dto.email})
      ORDER BY u.last_login_at DESC NULLS LAST, u.created_at
      LIMIT ${MAX_ACCOUNTS_PER_EMAIL}
    `);

    // Sign-in failures are logged (reason only, never the password) so a refused sign-in can be traced.
    if (accounts.length === 0) {
      // Same work as a wrong password, so the response time does not tell which addresses have accounts.
      await argon2.verify(await decoyHash(), dto.password);
      this.logger.warn(`Sign-in refused: no account for this email (${maskEmail(dto.email)})`);
      throw new UnauthorizedException('Invalid email or password.');
    }

    let user: SignInUserRow | undefined;
    for (const account of accounts) {
      if (!account.passwordHash || !(await argon2.verify(account.passwordHash, dto.password))) continue;
      user = account;
      if (account.isActive && account.companyActive) break;
    }

    if (!user) {
      const [only] = accounts;
      // No password to check against: say what to do instead.
      if (accounts.length === 1 && !only.passwordHash) {
        if (!only.isActive && !only.emailVerified) {
          throw new UnauthorizedException('Your invitation was cancelled. Ask your administrator to invite you again.');
        }
        if (only.isActive) throw new UnauthorizedException('This account uses social login. Use the SSO option.');
      }
      this.logger.warn(`Sign-in refused: wrong password for user ${only.id}`);
      throw new UnauthorizedException('Invalid email or password.');
    }
    // An account's state is only told to someone who knows its password.
    if (!user.isActive) throw new UnauthorizedException('Your account has been deactivated. Contact your administrator.');
    if (!user.companyActive) throw new UnauthorizedException('Your company account is inactive. Contact support.');

    await this.attempts?.clear(dto.email);

    // Update last login timestamp (fire-and-forget; don't block the response).
    this.db.withTenant(user.companyId, sql => sql`UPDATE users SET last_login_at = NOW() WHERE id = ${user.id} AND company_id = ${user.companyId}`).catch(e =>
      this.logger.error('Failed to update last_login_at', e),
    );

    const tokens = await this.issueTokens(user, ipAddress, userAgent);

    return {
      tokens,
      user: {
        id: user.id,
        email: user.email,
        companyId: user.companyId,
        companyRole: user.companyRole,
        firstName: user.firstName,
        lastName: user.lastName,
        pendingApproval: Boolean(user.requestedCompanyRole),
        onboardingCompleted: Boolean(user.preferences?.onboardingCompleted),
      },
    };
  }

  // ── Refresh ───────────────────────────────────────────────────────────────
  // Takes the raw token rather than RefreshTokenDto; the controller resolves
  // it from either the web SPA's httpOnly cookie or (mobile) the request body
  // before calling this, so by the time it gets here it's always a real string.
  async refresh(refreshToken: string, ipAddress?: string, userAgent?: string): Promise<AuthTokens> {
    const tokenHash = this.hashToken(refreshToken);

    // Select rt.id under its own alias; `rt.*` here would otherwise collide
    // with u.id below (both output as `id`), and the *last* one selected
    // silently wins when the row is built. That previously left `stored.id`
    // holding the refresh token's own row id instead of the user's id, which
    // issueTokens() then used as the new token's `user_id`, violating the
    // refresh_tokens.user_id -> users.id foreign key on every refresh.
    // requested_company_role must be selected here too; issueTokens() below
    // uses it to set the JWT's pendingApproval claim, and this is an explicit
    // column list (unlike login()'s SELECT u.*), so it's easy to silently
    // lose. Missing it here would mean a still-pending user's access token
    // stops carrying pendingApproval the moment they refresh it, bypassing
    // PendingApprovalGuard after as little as 15 minutes.
    // withSystemBypass required; the token hash is the only identifier here, no
    // companyId yet. See DatabaseService.withSystemBypass() and migration 052.
    const [stored] = await this.db.withSystemBypass(sql => sql`
      SELECT rt.id AS refresh_token_id, u.id, u.company_id, u.company_role, u.email,
             u.first_name, u.last_name, u.is_active, u.requested_company_role,
             c.is_active AS company_active
      FROM refresh_tokens rt
      JOIN users u ON u.id = rt.user_id
      JOIN companies c ON c.id = u.company_id
      WHERE rt.token_hash = ${tokenHash}
        AND rt.revoked_at IS NULL
        AND rt.expires_at > NOW()
    `);

    if (!stored) {
      await this.endSessionsIfReplayed(tokenHash);
      this.logger.warn('Session refresh refused: refresh token unknown, expired or already rotated');
      throw new UnauthorizedException('Invalid or expired refresh token.');
    }
    if (!stored.isActive || !stored.companyActive) throw new UnauthorizedException('Account deactivated.');

    // Rotate the token: revoke old, issue new (prevents token reuse). The marker on the stored digest records that it
    // was spent by renewing, not by signing out, so that a later replay of it can be recognised.
    await this.db.withTenant(stored.companyId as string, sql => sql`
      UPDATE refresh_tokens SET revoked_at = NOW(), token_hash = ${ROTATED + tokenHash} WHERE id = ${stored.refreshTokenId} AND company_id = ${stored.companyId}
    `);

    return this.issueTokens(stored, ipAddress, userAgent);
  }

  // A token that was already exchanged for a new one, presented again, means two holders have it: one of them is not
  // its owner, and there is no telling which, so every session of that account ends. A replay within a minute of the
  // exchange is let pass with the plain refusal: that is two tabs or a retry racing each other.
  private async endSessionsIfReplayed(tokenHash: string): Promise<void> {
    const [spent] = await this.db.withSystemBypass(sql => sql`
      SELECT id, user_id, company_id FROM refresh_tokens
      WHERE token_hash = ${ROTATED + tokenHash}
        AND revoked_at < NOW() - INTERVAL '60 seconds'
        AND expires_at > NOW()
    `);
    if (!spent) return;
    await this.db.withTenant(spent.companyId as string, async (sql) => {
      await sql`UPDATE refresh_tokens SET revoked_at = NOW() WHERE user_id = ${spent.userId} AND company_id = ${spent.companyId} AND revoked_at IS NULL`;
      // Acted on once: whoever holds this old token cannot keep signing the owner out with it.
      await sql`UPDATE refresh_tokens SET token_hash = ${tokenHash} WHERE id = ${spent.id} AND company_id = ${spent.companyId}`;
    });
    this.logger.warn(`SECURITY: a used refresh token was presented again; all sessions of user ${spent.userId as string} ended`);
  }

  // ── Logout ────────────────────────────────────────────────────────────────
  // Unlike login()/refresh(), this route is authenticated (not @Public()), so companyId
  // is already known from the caller's JWT; withTenant applies here, no bootstrap issue.
  async logout(refreshToken: string, companyId: string): Promise<void> {
    const tokenHash = this.hashToken(refreshToken);
    await this.db.withTenant(companyId, sql => sql`
      UPDATE refresh_tokens SET revoked_at = NOW()
      WHERE token_hash = ${tokenHash} AND revoked_at IS NULL AND company_id = ${companyId}
    `);
  }

  // What the accept screen needs to know before it asks for anything: whose invitation this is and whether the inviter
  // already assigned a position (then the screen shows it locked). The token is the secret; nothing else is returned.
  async getInvitation(token: string): Promise<{ email: string; position: CompanyRole | null }> {
    const [inv] = await this.db.withSystemBypass(sql => sql`
      SELECT email, requested_company_role, company_role FROM users
      WHERE invitation_token = ANY(${invitationTokenMatches(token)}) AND email_verified = false AND invitation_expires_at > NOW() AND is_active = true
    `);
    if (!inv) throw new BadRequestException('This invitation is invalid, expired or already used. Ask your administrator to invite you again.');
    return { email: inv.email as string, position: (inv.requestedCompanyRole as CompanyRole | null) ?? null };
  }

  // ── Accept invitation ─────────────────────────────────────────────────────
  async acceptInvitation(dto: AcceptInvitationDto): Promise<{ tokens: AuthTokens; user: AuthenticatedUser }> {
    const passwordHash = await argon2.hash(dto.password, { type: argon2.argon2id });

    // Atomic check-and-consume: the old code did a separate SELECT to
    // validate the token, then a separate UPDATE to consume it. Two
    // concurrent accept requests on the same fresh token could both pass
    // that SELECT before either UPDATE committed; confirmed by hand,
    // firing two concurrent requests at the same token: both
    // returned 200 with a valid session for the same user row, and
    // whichever UPDATE committed last silently won the name/password,
    // with no error to either caller. A single UPDATE ... WHERE ...
    // RETURNING is one indivisible operation per row; Postgres itself
    // guarantees only one concurrent request can ever match this WHERE
    // clause, so this closes the race at the database level rather than
    // trying to catch it in application code.
    //
    // Deliberately does NOT null out invitation_token on success (unlike
    // before): keeping it lets the lookup below, on the failure path,
    // tell "already used" apart from "never existed"/"expired" instead of
    // collapsing all three into one generic message. It's permanently
    // inert either way once email_verified flips to true, since that's
    // what the WHERE clause actually guards on.
    //
    // Deliberately global: the invitation token itself is the globally-unique secret;
    // the caller doesn't know (and shouldn't need to know) which company they're in yet.
    // withSystemBypass required; no companyId exists to scope by here. See
    // DatabaseService.withSystemBypass() and migration 052.
    const [user] = await this.db.withSystemBypass(sql => sql<UserIdentityRow[]>`
      UPDATE users SET
        first_name = ${dto.firstName},
        last_name  = ${dto.lastName},
        password_hash = ${passwordHash},
        email_verified = true,
        invitation_expires_at = NULL,
        -- A position the inviter assigned is locked: the invitee's own choice is ignored. A super admin's assignment
        -- (company_role already equals it) is final; anyone else's stays pending for approval. Invitations with no
        -- assigned position (older ones) still take the invitee's choice, pending approval.
        requested_company_role = CASE
          WHEN requested_company_role IS NOT NULL AND requested_company_role::text = company_role::text THEN NULL
          ELSE COALESCE(requested_company_role, ${dto.requestedRole ?? null}::company_role_enum)
        END,
        updated_at = NOW()
      WHERE invitation_token = ANY(${invitationTokenMatches(dto.token)})
        AND invitation_expires_at > NOW()
        AND email_verified = false
        AND is_active = true
        AND (requested_company_role IS NOT NULL OR ${dto.requestedRole ?? null}::company_role_enum IS NOT NULL)
      RETURNING *
    `);

    if (user) {
      const tokens = await this.issueTokens(user);
      return {
        tokens,
        user: {
          id: user.id,
          email: user.email,
          companyId: user.companyId,
          companyRole: user.companyRole,
          firstName: dto.firstName,
          lastName: dto.lastName,
          // Always true right after accepting: every self-registration is
          // pending until a company_admin/super_admin approves it.
          pendingApproval: Boolean(user.requestedCompanyRole),
          onboardingCompleted: false,
        },
      };
    }

    // The UPDATE above matched nothing: work out why, for a clearer
    // message than one generic catch-all.
    const [existing] = await this.db.withSystemBypass(sql => sql`
      SELECT email_verified, invitation_expires_at, is_active FROM users WHERE invitation_token = ANY(${invitationTokenMatches(dto.token)})
    `);
    if (existing?.emailVerified) {
      throw new BadRequestException('This invitation has already been used.');
    }
    if (existing && new Date(existing.invitationExpiresAt as string) <= new Date()) {
      throw new BadRequestException('This invitation has expired.');
    }
    if (existing?.isActive === false) throw new BadRequestException('Invitation token is invalid.');
    if (existing) throw new BadRequestException('Choose your position to accept this invitation.');
    throw new BadRequestException('Invitation token is invalid.');
  }

  // ── Self-signup ───────────────────────────────────────────────────────────
  // Distinct from acceptInvitation() above: there is no pre-created
  // placeholder row and no per-email token here; the company-wide
  // signup_code is the only credential, and this INSERTs a brand new user
  // row directly rather than UPDATEing an existing one. Same end state as
  // accepting an invitation, though: requested_company_role is set
  // (pendingApproval: true), company_role stays at the generic default
  // until a company_admin/super_admin actually approves it.
  async selfSignup(dto: SelfSignupDto): Promise<{ tokens: AuthTokens; user: AuthenticatedUser }> {
    // Deliberately global/pre-tenant lookup: the caller doesn't have a
    // companyId yet, that's the whole point of the code. withSystemBypass
    // required; see DatabaseService.withSystemBypass() and migration 052.
    const [company] = await this.db.withSystemBypass(sql => sql`
      SELECT id, is_active, name, settings FROM companies WHERE signup_code = ${dto.signupCode}
    `);
    if (!company || !company.isActive) {
      throw new BadRequestException('Invalid signup code. Check the code with your company administrator.');
    }
    const companyId = company.id as string;
    // A company created from the platform owner's console has a locked code: the company name is its own and the
    // person does not choose a position (an administrator sets it on approval). Older companies behave as before.
    const locked = (company.settings as { signupLocked?: boolean } | null)?.signupLocked === true;
    const organizationName = locked ? (company.name as string) : dto.organizationName;
    const requestedRole = locked ? 'client_representative' : dto.requestedRole;
    if (!organizationName || !requestedRole) {
      throw new BadRequestException('Enter your organization name and choose your position.');
    }

    const passwordHash = await argon2.hash(dto.password, { type: argon2.argon2id });

    const [user] = await this.db.withTenant(companyId, async (sql) => {
      const [existing] = await sql`
        SELECT id, is_active FROM users WHERE LOWER(email) = LOWER(${dto.email}) AND company_id = ${companyId}
      `;
      if (existing && !existing.isActive) {
        throw new ConflictException('This email belongs to an account that was removed. Ask your administrator to invite you again.');
      }
      if (existing) {
        throw new ConflictException('An account with this email already exists for this company.');
      }

      return sql`
        INSERT INTO users (
          company_id, email, password_hash, first_name, last_name,
          organization_name, company_role, requested_company_role,
          email_verified, is_active
        ) VALUES (
          ${companyId}, ${dto.email.toLowerCase()}, ${passwordHash}, ${dto.firstName}, ${dto.lastName},
          ${organizationName}, 'client_representative', ${requestedRole},
          true, true
        )
        RETURNING *
      `;
    });

    const tokens = await this.issueTokens(user);
    return {
      tokens,
      user: {
        id: user.id as string,
        email: user.email as string,
        companyId: user.companyId as string,
        companyRole: user.companyRole as CompanyRole,
        firstName: dto.firstName,
        lastName: dto.lastName,
        // Always true right after self-signup: same as acceptInvitation().
        pendingApproval: true,
        onboardingCompleted: false,
      },
    };
  }

  // What the sign-up page may show before the person has an account: the company the code belongs to and whether
  // its name and position are locked. One generic answer for an unknown or switched-off code.
  async signupInfo(code: string): Promise<{ companyName: string; locked: boolean }> {
    const [company] = await this.db.withSystemBypass(sql => sql`
      SELECT name, is_active, settings FROM companies WHERE signup_code = ${code}
    `);
    if (!company || !company.isActive) throw new BadRequestException('Invalid signup code. Check the code with your company administrator.');
    return { companyName: company.name as string, locked: (company.settings as { signupLocked?: boolean } | null)?.signupLocked === true };
  }

  // ── Forgot password ───────────────────────────────────────────────────────

  // Shared by forgotPassword() (below, emails the link) and
  // UsersService.adminResetPassword() (the admin-assisted fallback, returns
  // the link directly for an admin to deliver by hand): same secure,
  // opaque, 1-hour-expiring, single-use token either way. Only the delivery
  // mechanism differs between the two callers, never the token scheme. Only
  // its digest is stored, so a copy of the database cannot reset anyone.
  async generatePasswordResetToken(companyId: string, userId: string): Promise<{ token: string; expiresAt: Date }> {
    const token = randomBytes(32).toString('hex');
    const expiresAt = new Date(Date.now() + 3600 * 1000); // 1 hour

    await this.db.withTenant(companyId, sql => sql`
      UPDATE users SET
        password_reset_token = ${this.hashToken(token)},
        password_reset_expires_at = ${expiresAt.toISOString()},
        updated_at = NOW()
      WHERE id = ${userId} AND company_id = ${companyId}
    `);

    return { token, expiresAt };
  }

  // Same frontend-URL convention RfiExternalAccessService uses for its own
  // token-bearing links (app.frontendUrl + a path + the token).
  buildInvitationLink(token: string): string {
    const frontendUrl = this.config.get<string>('app.frontendUrl');
    return `${frontendUrl}/accept-invitation?token=${token}`;
  }

  buildPasswordResetLink(token: string): string {
    const frontendUrl = this.config.get<string>('app.frontendUrl');
    return `${frontendUrl}/reset-password?token=${token}`;
  }

  async forgotPassword(email: string): Promise<void> {
    // Deliberately global: email is unique platform-wide, and the caller doesn't know
    // (and shouldn't need to know) which company they're in yet. withSystemBypass required;
    //; see DatabaseService.withSystemBypass() and migration 052.
    const accounts = await this.db.withSystemBypass(sql => sql`
      SELECT id, company_id, email FROM users WHERE LOWER(email) = LOWER(${email}) AND is_active = true
      ORDER BY last_login_at DESC NULLS LAST, created_at
      LIMIT ${MAX_ACCOUNTS_PER_EMAIL}
    `);

    // Always return success: never reveal whether an email exists (enumeration attack prevention)
    for (const user of accounts) {
      const { token } = await this.generatePasswordResetToken(user.companyId as string, user.id as string);
      // Not awaited: waiting for the mail server would make the response slower for addresses that exist.
      // SMTP being unconfigured or refusing the send is logged only; an administrator can still reset the
      // password (UsersService.adminResetPassword).
      void Promise.resolve(this.email.sendPasswordResetEmail(user.email as string, this.buildPasswordResetLink(token)))
        .catch((err) => this.logger.error(`Failed to send password reset email to user ${user.id as string}: ${errorMessage(err)}`));
    }
  }

  // ── Reset password ────────────────────────────────────────────────────────
  async resetPassword(dto: ResetPasswordDto): Promise<void> {
    // Deliberately global: the reset token itself is the globally-unique secret; the
    // caller doesn't know (and shouldn't need to know) which company they're in yet.
    // withSystemBypass required; see DatabaseService.withSystemBypass() and migration 052.
    const [user] = await this.db.withSystemBypass(sql => sql`
      SELECT id, company_id, email FROM users
      WHERE password_reset_token = ${this.hashToken(dto.token)}
        AND password_reset_expires_at > NOW()
        AND is_active = true
    `);

    if (!user) throw new BadRequestException('Reset token is invalid or has expired.');

    const passwordHash = await argon2.hash(dto.newPassword, { type: argon2.argon2id });

    await this.db.withTenant(user.companyId as string, async (sql) => {
      await sql`
        UPDATE users SET
          password_hash = ${passwordHash},
          password_reset_token = NULL,
          password_reset_expires_at = NULL,
          updated_at = NOW()
        WHERE id = ${user.id} AND company_id = ${user.companyId}
      `;

      // Revoke all existing refresh tokens: force re-login everywhere
      await sql`UPDATE refresh_tokens SET revoked_at = NOW() WHERE user_id = ${user.id} AND company_id = ${user.companyId} AND revoked_at IS NULL`;
    });
    // A new password lifts a sign-in lock.
    await this.attempts?.clear(user.email as string);
  }

  // ── Get current user ──────────────────────────────────────────────────────
  // @AllowPending() on the controller route; a pending user can reach this
  // (needed so the "Awaiting Approval" screen can show who they are and what
  // they requested) even though PendingApprovalGuard blocks everything else.
  async getMe(userId: string, companyId: string): Promise<AuthenticatedUser & { phone?: string; avatarUrl?: string; lastLoginAt?: string; requestedCompanyRole?: CompanyRole }> {
    const [user] = await this.db.withTenant(companyId, sql => sql`
      SELECT id, email, first_name, last_name, company_id, company_role,
             phone, avatar_url, last_login_at, requested_company_role, preferences
      FROM users WHERE id = ${userId}
    `);

    if (!user) throw new UnauthorizedException('User not found.');

    return {
      id: user.id as string,
      email: user.email as string,
      companyId: user.companyId as string,
      companyRole: user.companyRole as CompanyRole,
      firstName: user.firstName as string,
      lastName: user.lastName as string,
      phone: user.phone as string | undefined,
      avatarUrl: user.avatarUrl as string | undefined,
      lastLoginAt: user.lastLoginAt as string | undefined,
      pendingApproval: Boolean(user.requestedCompanyRole),
      requestedCompanyRole: user.requestedCompanyRole as CompanyRole | undefined,
      onboardingCompleted: Boolean((user.preferences as Record<string, unknown> | null)?.onboardingCompleted),
    };
  }

  // ── Private helpers ───────────────────────────────────────────────────────
  private async issueTokens(
    user: Record<string, unknown>,
    ipAddress?: string,
    userAgent?: string,
  ): Promise<AuthTokens> {
    const payload: JwtPayload = {
      sub: user.id as string,
      email: user.email as string,
      companyId: user.companyId as string,
      companyRole: user.companyRole as CompanyRole,
      firstName: user.firstName as string,
      lastName: user.lastName as string,
      pendingApproval: Boolean(user.requestedCompanyRole),
    };

    const accessToken = this.jwt.sign(payload, {
      secret: this.config.get<string>('jwt.accessSecret'),
      expiresIn: this.config.get<string>('jwt.accessExpiresIn'),
    });

    const rawRefreshToken = randomBytes(48).toString('hex');
    const tokenHash = this.hashToken(rawRefreshToken);
    const expiresAt = new Date();
    expiresAt.setDate(expiresAt.getDate() + 30);

    await this.db.withTenant(payload.companyId, sql => sql`
      INSERT INTO refresh_tokens (user_id, company_id, token_hash, expires_at, ip_address, user_agent)
      VALUES (${payload.sub}, ${payload.companyId}, ${tokenHash}, ${expiresAt.toISOString()},
              ${ipAddress ?? null}, ${userAgent ?? null})
    `);

    return {
      accessToken,
      refreshToken: rawRefreshToken,
      expiresIn: 15 * 60, // 15 minutes in seconds
    };
  }

  private hashToken(token: string): string {
    return createHash('sha256').update(token).digest('hex');
  }
}

const ROTATED = 'rotated:';

/** The most accounts (one per company) one address can sign in to or reset. */
const MAX_ACCOUNTS_PER_EMAIL = 5;

// A hash of a random password, made once, for sign-ins to addresses with no account.
let decoy: Promise<string> | undefined;
const decoyHash = () => (decoy ??= argon2.hash(randomBytes(24).toString('hex'), { type: argon2.argon2id }));

// Keeps sign-in logs useful without writing full email addresses: "mo***@proton.me".
function maskEmail(email: string): string {
  const [local = '', domain = ''] = String(email ?? '').toLowerCase().split('@');
  return `${local.slice(0, 2)}***@${domain}`;
}
