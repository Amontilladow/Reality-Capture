import { BadRequestException, ConflictException, Injectable, Logger, NotFoundException } from '@nestjs/common';
import { randomBytes } from 'crypto';
import { DatabaseService } from '../../database/database.service';
import { EmailService } from '../email/email.service';
import { AuthService } from '../auth/auth.service';
import { generateSignupCode } from '../tenancy/tenancy.service';
import { errorMessage } from '../../common/exceptions/error-message';
import type { CreatePlatformCompanyDto } from './dto/create-platform-company.dto';
import { hashInvitationToken } from '../auth/invitation-token';

export function slugFromName(name: string): string {
  return name.toLowerCase().normalize('NFKD').replace(/[^a-z0-9]+/g, '-').replace(/^-+|-+$/g, '').slice(0, 60);
}

// The platform owner's view of the companies on the platform. It deals with companies as customers: who they are,
// their plan and renewal, how many people and projects they have, and whether they are switched on. It never reads a
// company's drawings, issues, documents or messages.
@Injectable()
export class PlatformCompaniesService {
  private readonly logger = new Logger(PlatformCompaniesService.name);

  constructor(
    private readonly db: DatabaseService,
    private readonly auth: AuthService,
    private readonly email: EmailService,
  ) {}

  async list() {
    return this.db.withSystemBypass(sql => sql`
      SELECT c.id, c.name, c.slug, c.is_active, c.created_at, c.signup_code,
             sp.tier AS plan_tier, cs.status AS subscription_status, cs.trial_ends_at, cs.current_period_end,
             (SELECT COUNT(*)::int FROM users u WHERE u.company_id = c.id AND u.is_active) AS active_users,
             (SELECT COUNT(*)::int FROM projects p WHERE p.company_id = c.id AND p.status = 'active') AS active_projects,
             (SELECT COUNT(*)::int FROM users u WHERE u.company_id = c.id AND u.company_role = 'super_admin' AND u.is_active AND u.email_verified) AS super_admins
        FROM companies c
        LEFT JOIN company_subscriptions cs ON cs.company_id = c.id
        LEFT JOIN subscription_plans sp ON sp.id = cs.plan_id
       ORDER BY c.created_at DESC
    `);
  }

  // Creates the company, its unique code and an invitation for its first super admin, all in one transaction.
  async create(dto: CreatePlatformCompanyDto) {
    const slug = (dto.slug ?? slugFromName(dto.companyName));
    if (slug.length < 3) throw new BadRequestException('Give the company a name or slug of at least 3 letters or digits.');
    const email = dto.superAdminEmail.trim().toLowerCase();
    const tier = dto.planTier ?? 'enterprise';
    const token = randomBytes(32).toString('hex');
    const expiresAt = new Date(Date.now() + 7 * 24 * 3600 * 1000);
    const periodEnd = dto.renewalDate ? new Date(dto.renewalDate) : new Date('2099-12-31T23:59:59Z');

    const created = await this.db.withSystemBypass(async (sql) => {
      const [taken] = await sql`SELECT 1 AS taken FROM companies WHERE slug = ${slug} LIMIT 1`;
      if (taken) throw new ConflictException(`The slug "${slug}" is already taken.`);
      const [plan] = await sql`SELECT id FROM subscription_plans WHERE tier = ${tier}`;
      if (!plan) throw new BadRequestException(`Unknown plan "${tier}".`);
      // signupLocked: people who join with this company's code get the company name filled in and cannot choose
      // their own position. Companies created before this existed do not have the flag and behave as before.
      const [company] = await sql`
        INSERT INTO companies (name, slug, plan, signup_code, settings)
        VALUES (${dto.companyName.trim()}, ${slug}, ${tier}, ${generateSignupCode()}, ${sql.json({ signupLocked: true })})
        RETURNING id, name, slug, signup_code
      `;
      await sql`
        INSERT INTO company_subscriptions (company_id, plan_id, status, trial_ends_at, current_period_start, current_period_end)
        VALUES (${company.id as string}, ${plan.id as string}, 'active', NULL, NOW(), ${periodEnd.toISOString()})
      `;
      // The same shape UsersService.invite() creates for a super admin's own invitation: the position is assigned,
      // so accepting it is final and needs nobody's approval.
      await sql`
        INSERT INTO users (company_id, email, company_role, first_name, last_name, invitation_token, invitation_expires_at, email_verified, requested_company_role)
        VALUES (${company.id as string}, ${email}, 'super_admin', '', '', ${hashInvitationToken(token)}, ${expiresAt.toISOString()}, false, 'super_admin')
      `;
      return company;
    });

    let sent = false;
    try {
      const receipt = await this.email.sendInvitationEmail(email, this.auth.buildInvitationLink(token));
      sent = receipt.accepted.length > 0;
    } catch (err) {
      this.logger.error(`Failed to send the super admin invitation for company ${created.id as string}: ${errorMessage(err)}`);
    }
    this.logger.log(`Company ${created.id as string} created by the platform owner (invitation emailed: ${sent})`);
    return {
      id: created.id as string, name: created.name as string, slug: created.slug as string, signupCode: created.signupCode as string,
      superAdminEmail: email, invitationSent: sent,
      // Only when the email could not be sent, so the owner can pass the link on by hand. 7-day link.
      ...(sent ? {} : { invitationLink: this.auth.buildInvitationLink(token) }),
    };
  }

  // Switching a company off or on takes effect immediately: every request re-checks companies.is_active.
  async setActive(companyId: string, active: boolean, ownCompanyId: string) {
    if (!active && companyId === ownCompanyId) throw new BadRequestException('You cannot suspend the company you are signed in to.');
    const [row] = await this.db.withSystemBypass(sql => sql`
      UPDATE companies SET is_active = ${active}, updated_at = NOW() WHERE id = ${companyId} RETURNING id, is_active
    `);
    if (!row) throw new NotFoundException('Company not found.');
    return { id: row.id as string, isActive: row.isActive as boolean };
  }

  async regenerateCode(companyId: string) {
    const [row] = await this.db.withSystemBypass(sql => sql`
      UPDATE companies SET signup_code = ${generateSignupCode()}, updated_at = NOW() WHERE id = ${companyId} RETURNING signup_code
    `);
    if (!row) throw new NotFoundException('Company not found.');
    return { signupCode: row.signupCode as string };
  }

  // Re-issues the first super admin's invitation while nobody has accepted it yet.
  async reinviteSuperAdmin(companyId: string) {
    const token = randomBytes(32).toString('hex');
    const expiresAt = new Date(Date.now() + 7 * 24 * 3600 * 1000);
    const [row] = await this.db.withSystemBypass(sql => sql`
      UPDATE users SET invitation_token = ${hashInvitationToken(token)}, invitation_expires_at = ${expiresAt.toISOString()}, updated_at = NOW()
       WHERE company_id = ${companyId} AND company_role = 'super_admin' AND email_verified = false AND invitation_token IS NOT NULL
      RETURNING email
    `);
    if (!row) throw new NotFoundException('There is no waiting super admin invitation for this company.');
    let sent = false;
    try { sent = (await this.email.sendInvitationEmail(row.email as string, this.auth.buildInvitationLink(token))).accepted.length > 0; }
    catch (err) { this.logger.error(`Failed to re-send the super admin invitation: ${errorMessage(err)}`); }
    return { superAdminEmail: row.email as string, invitationSent: sent, ...(sent ? {} : { invitationLink: this.auth.buildInvitationLink(token) }) };
  }
}
