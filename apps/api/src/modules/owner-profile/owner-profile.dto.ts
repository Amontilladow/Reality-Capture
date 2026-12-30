import { Transform } from 'class-transformer';
import { IsEmail, IsIn, IsInt, IsObject, IsOptional, IsString, MaxLength, Min, MinLength } from 'class-validator';
import type { OwnerProfileFileKind, OwnerProfileUploadKind } from './owner-profile.service';

export const OWNER_PROFILE_FILE_KINDS: readonly OwnerProfileFileKind[] = ['photo', 'cv'];
export const OWNER_PROFILE_UPLOAD_KINDS: readonly OwnerProfileUploadKind[] = ['photo', 'cv', 'image'];

/**
 * The whole draft. Validated as an object here; every field inside is trimmed, capped and filtered by
 * normaliseOwnerProfile() (packages/types/src/owner-profile.types.ts), which also drops any key outside the shape.
 */
export class SaveOwnerProfileDto {
  @IsObject()
  content!: Record<string, unknown>;
}

export class OwnerProfileUploadUrlDto {
  @IsIn(OWNER_PROFILE_UPLOAD_KINDS)
  kind!: OwnerProfileUploadKind;
}

export class ConfirmOwnerProfileImageDto {
  @IsString() @MaxLength(200)
  storageKey!: string;
}

export class ConfirmOwnerProfileUploadDto {
  @IsIn(OWNER_PROFILE_FILE_KINDS)
  kind!: OwnerProfileFileKind;

  @IsString() @MaxLength(200)
  storageKey!: string;
}

const trimText = ({ value }: { value: unknown }) => (typeof value === 'string' ? value.trim() : value);

/** A visitor's message from the Contact page of the owner's personal site. */
export class OwnerMessageDto {
  @Transform(trimText) @IsString() @MinLength(2) @MaxLength(120)
  name!: string;

  @Transform(trimText) @IsEmail() @MaxLength(254)
  email!: string;

  @IsOptional() @Transform(trimText) @IsString() @MaxLength(160)
  company?: string;

  @Transform(trimText) @IsString() @MinLength(5) @MaxLength(4000)
  message!: string;

  // Spam trap: a field real visitors never see. Anything in it means a bot.
  @IsOptional() @IsString() @MaxLength(200)
  website?: string;

  // Milliseconds between the form appearing and being sent.
  @IsInt() @Min(0)
  elapsedMs!: number;
}
