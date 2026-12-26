import { Transform } from 'class-transformer';
import {
  ArrayMaxSize, IsArray, IsEmail, IsIn, IsInt, IsOptional, IsString, Matches, MaxLength, Min, MinLength,
} from 'class-validator';

const trim = ({ value }: { value: unknown }) => (typeof value === 'string' ? value.trim() : value);
const blankToUndefined = ({ value }: { value: unknown }) => {
  if (typeof value !== 'string') return value;
  const v = value.trim();
  return v === '' ? undefined : v;
};
// Digits, spaces, +, -, (, ) and dots; 6 to 25 characters (same rule as the contact form).
const PHONE = /^[+()\d][\d\s().+-]{5,24}$/;

export const COMPANY_SIZES = ['1-10', '11-50', '51-200', '201-1000', '1000+'] as const;
export const DEMO_INTERESTS = [
  'site_drawings', 'documents', 'issues_rfis', 'qaqc', 'bim', 'reality_capture', 'progress_reports', 'api',
] as const;
export const DEMO_STATUSES = ['new', 'contacted', 'scheduled', 'completed', 'closed'] as const;
export type DemoStatus = typeof DEMO_STATUSES[number];

export class DemoRequestDto {
  @Transform(trim) @IsString() @MinLength(2) @MaxLength(120)
  name!: string;

  @Transform(trim) @IsEmail() @MaxLength(254)
  email!: string;

  @Transform(trim) @IsString() @MinLength(2) @MaxLength(160)
  company!: string;

  @IsOptional() @Transform(blankToUndefined) @IsString() @MaxLength(120)
  jobTitle?: string;

  @IsOptional() @Transform(blankToUndefined) @IsIn(COMPANY_SIZES)
  companySize?: string;

  @IsOptional() @Transform(blankToUndefined) @IsString() @MaxLength(80)
  country?: string;

  @IsOptional() @Transform(blankToUndefined) @Matches(PHONE, { message: 'phone must be a valid phone number' })
  phone?: string;

  @IsOptional() @IsArray() @ArrayMaxSize(DEMO_INTERESTS.length) @IsIn(DEMO_INTERESTS, { each: true })
  interests?: string[];

  @IsOptional() @Transform(blankToUndefined) @IsString() @MaxLength(200)
  preferredTime?: string;

  @IsOptional() @Transform(blankToUndefined) @IsString() @MaxLength(4000)
  message?: string;

  // Spam trap: a field real visitors never see. Anything in it means a bot.
  @IsOptional() @IsString() @MaxLength(200)
  website?: string;

  // Milliseconds between the form appearing and being sent.
  @IsInt() @Min(0)
  elapsedMs!: number;
}

export class UpdateDemoRequestDto {
  @IsOptional() @IsIn(DEMO_STATUSES)
  status?: DemoStatus;

  @IsOptional() @Transform(trim) @IsString() @MaxLength(4000)
  ownerNotes?: string;
}
