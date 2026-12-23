import { IsEmail, IsIn, IsISO8601, IsOptional, IsString, Matches, MaxLength, MinLength } from 'class-validator';

export const PLATFORM_PLAN_TIERS = ['trial', 'starter', 'professional', 'business', 'enterprise'] as const;

export class CreatePlatformCompanyDto {
  @IsString() @MinLength(2) @MaxLength(255)
  companyName: string;

  // Optional: derived from the name when left out. Lower-case letters, digits and hyphens.
  @IsOptional() @IsString() @Matches(/^[a-z0-9][a-z0-9-]{1,58}[a-z0-9]$/, { message: 'Use 3-60 lower-case letters, digits or hyphens.' })
  slug?: string;

  // The company's first super admin. They receive an invitation; nobody else can take that position.
  @IsEmail() @MaxLength(255)
  superAdminEmail: string;

  // Foundations for billing. Recorded only; nothing is charged or limited by them yet.
  @IsOptional() @IsIn(PLATFORM_PLAN_TIERS)
  planTier?: (typeof PLATFORM_PLAN_TIERS)[number];

  @IsOptional() @IsISO8601()
  renewalDate?: string;
}
