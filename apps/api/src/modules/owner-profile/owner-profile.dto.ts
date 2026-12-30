import { IsIn, IsObject, IsString, MaxLength } from 'class-validator';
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
