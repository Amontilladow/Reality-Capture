import { Controller, Get, Post, Patch, Body } from '@nestjs/common';
import { ApiTags, ApiBearerAuth, ApiOperation } from '@nestjs/swagger';
import { Throttle } from '@nestjs/throttler';
import { TenancyService } from './tenancy.service';
import { RegisterCompanyDto } from './dto/register-company.dto';
import { CurrentUser } from '../../common/decorators/current-user.decorator';
import { Public } from '../../common/decorators/public.decorator';
import { Roles } from '../../common/decorators/roles.decorator';
import type { AuthenticatedUser } from '@engineeringos/types';
import { ok } from '../../common/http/ok-response';
import { PlatformOwnerService } from '../../common/platform-owner/platform-owner.service';

// Plan and usage columns of GET /company. Only the verified Platform Owner receives them (owner's decision,
// 23 Dec 2026); for everyone else they are removed from the response.
export const OWNER_ONLY_COMPANY_FIELDS = [
  'plan', 'planTier', 'planName', 'subscriptionStatus', 'storageUsedBytes', 'storageLimitBytes',
] as const;

@ApiTags('company')
@Controller('company')
export class TenancyController {
  constructor(private readonly tenancy: TenancyService, private readonly owner: PlatformOwnerService) {}

  @Public()
  // Unauthenticated tenant + admin-account creation: same 10/min bucket as
  // the auth routes' self-signup, not the generic 100/min default.
  @Throttle({ default: { limit: 10, ttl: 60_000 } })
  @Post('register')
  @ApiOperation({ summary: 'Register a new company by operator invitation only: creates its first user as super_admin on the full-access plan (no trial)' })
  async register(@Body() dto: RegisterCompanyDto) {
    // Invite-only: the invitation is validated (and the slug checked) inside the service's
    // transaction, AFTER the invite check, so an anonymous caller cannot probe which
    // slugs exist and a failed attempt does not burn the invitation.
    const result = await this.tenancy.register({
      companyName: dto.companyName,
      slug: dto.slug,
      adminEmail: dto.adminEmail,
      adminFirstName: dto.adminFirstName,
      adminLastName: dto.adminLastName,
      adminPassword: dto.adminPassword,
      inviteToken: dto.inviteToken,
    });

    return ok({ company: result.company, user: result.user });
  }

  @Get()
  @ApiBearerAuth()
  @ApiOperation({ summary: 'Get current company details (plan and usage fields for the Platform Owner only)' })
  async getCompany(@CurrentUser() u: AuthenticatedUser) {
    const company = (await this.tenancy.findById(u.companyId)) as Record<string, unknown>;
    if (await this.owner.isPlatformOwner(u)) return ok(company);
    const visible = { ...company };
    for (const f of OWNER_ONLY_COMPANY_FIELDS) delete visible[f];
    return ok(visible);
  }

  @Patch('settings')
  @ApiBearerAuth()
  @Roles('super_admin')
  @ApiOperation({ summary: 'Update company settings' })
  async updateSettings(@CurrentUser() u: AuthenticatedUser, @Body() settings: Record<string, unknown>) {
    return ok(await this.tenancy.updateSettings(u.companyId, settings));
  }

  // ── Self-signup code ──────────────────────────────────────────────────────
  // Both gated to super_admin, same as updateSettings() above; whoever
  // holds this code can create an account under this company, so viewing
  // and regenerating it get the same sensitivity level as any other
  // company-wide security setting.
  @Get('signup-code')
  @ApiBearerAuth()
  @Roles('super_admin')
  @ApiOperation({ summary: "Get this company's current self-signup code, if one has been generated" })
  async getSignupCode(@CurrentUser() u: AuthenticatedUser) {
    return ok(await this.tenancy.getSignupCode(u.companyId));
  }

  @Post('signup-code/regenerate')
  @ApiBearerAuth()
  @Roles('super_admin')
  @ApiOperation({ summary: 'Generate a new self-signup code, invalidating the previous one immediately' })
  async regenerateSignupCode(@CurrentUser() u: AuthenticatedUser) {
    return ok(await this.tenancy.regenerateSignupCode(u.companyId));
  }
}
