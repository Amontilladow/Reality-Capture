import { Injectable, Logger } from '@nestjs/common';
import { ConfigService } from '@nestjs/config';
import { DatabaseService } from '../../database/database.service';
import { errorMessage } from '../exceptions/error-message';

export interface OwnerCandidate { id: string; email?: string; companyId: string }

/**
 * Platform Owner identity.
 *
 * The owner is NOT a role. Company Admin, Super Admin, Project Manager, BIM Manager etc. never qualify by
 * title. A caller is the Platform Owner only when ALL of these hold, re-checked against the database on every
 * owner-only request (never trusted from the JWT alone):
 *   1. PLATFORM_OWNER_EMAILS (comma-separated, configuration) is set and contains the caller's email;
 *   2. PLATFORM_OWNER_COMPANY_IDS is set and contains the caller's company (users are unique per
 *      (company, email), so an email alone could be reproduced inside another company);
 *   3. the users row for this exact user id exists, is active, has a verified email, still carries that
 *      email and belongs to that company.
 * Anything missing means nobody is the owner (fail closed). No identity is hard-coded or invented here.
 */
@Injectable()
export class PlatformOwnerService {
  private readonly logger = new Logger(PlatformOwnerService.name);

  constructor(private readonly config: ConfigService, private readonly db: DatabaseService) {}

  private list(key: string, lower: boolean): string[] {
    return (this.config.get<string>(key) ?? '')
      .split(',')
      .map((v) => (lower ? v.trim().toLowerCase() : v.trim()))
      .filter(Boolean);
  }

  get ownerEmails(): string[] { return this.list('PLATFORM_OWNER_EMAILS', true); }
  get ownerCompanyIds(): string[] { return this.list('PLATFORM_OWNER_COMPANY_IDS', false); }

  /** Cheap, DB-free pre-check on the token claims; never sufficient on its own. */
  claimsLookLikeOwner(user: OwnerCandidate | undefined | null): boolean {
    if (!user?.id || !user.email || !user.companyId) return false;
    const emails = this.ownerEmails;
    const companies = this.ownerCompanyIds;
    if (emails.length === 0 || companies.length === 0) return false;
    return emails.includes(user.email.trim().toLowerCase()) && companies.includes(user.companyId);
  }

  /** Authoritative check. Returns false on any doubt, including DB errors. */
  async isPlatformOwner(user: OwnerCandidate | undefined | null): Promise<boolean> {
    if (!this.claimsLookLikeOwner(user)) return false;
    try {
      const rows = await this.db.withTenant(user!.companyId, (sql) => sql`
        SELECT lower(email) AS email, is_active, email_verified
        FROM users WHERE id = ${user!.id} AND company_id = ${user!.companyId}
      `);
      const row = rows[0] as { email: string; isActive: boolean; emailVerified: boolean } | undefined;
      if (!row || !row.isActive || !row.emailVerified) return false;
      return this.ownerEmails.includes(row.email);
    } catch (err) {
      this.logger.error(`Platform owner verification failed closed: ${errorMessage(err)}`);
      return false;
    }
  }

  /** True when the Reality Capture module is opened to every project user. Default: owner only. */
  get realityCapturePublic(): boolean {
    return (this.config.get<string>('REALITY_CAPTURE_PUBLIC') ?? '').trim().toLowerCase() === 'true';
  }

  /** True when engineering tools (GIS prep) are opened to ordinary project users again. Default: owner only. */
  get engineeringToolsPublic(): boolean {
    return (this.config.get<string>('ENGINEERING_TOOLS_PUBLIC') ?? '').trim().toLowerCase() === 'true';
  }
}
