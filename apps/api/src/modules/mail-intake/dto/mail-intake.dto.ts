import { ArrayMaxSize, IsArray, IsBoolean, IsEmail, IsIn, IsOptional, IsString, IsUUID, Matches, MaxLength, MinLength } from 'class-validator';
import { MAIL_INTAKE_TARGETS, MAIL_INTAKE_ITEM_STATUSES, type MailIntakeItemStatus, type MailIntakeTarget } from '../mail-intake.types';

export class ConnectOpenInboxDto {
  // The instance address, e.g. https://mail.m4os.com. Checked again by the SSRF guard.
  @IsString() @MinLength(8) @MaxLength(255) baseUrl: string;
  // An OpenInbox Inbox API key (oik_...) with the read permission. Encrypted at rest, never returned.
  @IsString() @MinLength(8) @MaxLength(512) @Matches(/^\S+$/, { message: 'The API key cannot contain spaces.' }) apiKey: string;
}

export class CreateIntakeAddressDto {
  @IsUUID() projectId: string;
  @IsEmail() @MaxLength(320) address: string;
  @IsIn(MAIL_INTAKE_TARGETS) target: MailIntakeTarget;
  @IsOptional() @IsString() @MaxLength(40) documentCategory?: string;
  @IsOptional() @IsString() @MaxLength(40) rfiDiscipline?: string;
  @IsUUID() fileAsUserId: string;
  @IsOptional() @IsString() @MaxLength(60) @Matches(/^[a-z_]+$/, { message: 'Choose a role from the list.' }) alertRole?: string;
  @IsOptional() @IsArray() @ArrayMaxSize(20) @IsString({ each: true }) @MaxLength(253, { each: true }) allowedSenderDomains?: string[];
}

export class SetIntakeAddressActiveDto { @IsBoolean() isActive: boolean; }

export class ListIntakeItemsQueryDto { @IsOptional() @IsIn(MAIL_INTAKE_ITEM_STATUSES) status?: MailIntakeItemStatus; }

export class RegisterIntakeFileDto {
  @IsString() @MinLength(1) @MaxLength(120) drawingNumber: string;
  @IsString() @MinLength(1) @MaxLength(255) drawingTitle: string;
  @IsString() @MinLength(1) @MaxLength(20) revisionNumber: string;
  @IsOptional() @IsUUID() contractorId?: string;
  @IsOptional() @IsIn(['main_contractor', 'subcontractor']) submissionType?: string;
  @IsOptional() @IsString() @MaxLength(60) discipline?: string;
}
