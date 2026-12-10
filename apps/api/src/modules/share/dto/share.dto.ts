import { ArrayMaxSize, ArrayMinSize, IsArray, IsInt, IsString, Matches, Max, MaxLength, Min } from 'class-validator';
import { SHARE_MAX_FILES, SHARE_MAX_MANIFEST_BYTES, SHARE_MAX_SHARE_BYTES } from '../share.constants';

export class ShareSignalDto {
  @IsString() @Matches(/^[0-9a-f]{16}$/) from: string;
  @IsString() @Matches(/^[0-9a-f]{32}$/) token: string;
  @IsString() @Matches(/^[0-9a-f]{16}$/) to: string;
  @IsString() @MaxLength(60_000) @Matches(/^[A-Za-z0-9_-]+$/) payload: string;
}

export class CreateStoredShareDto {
  @IsString() @Matches(/^[A-Za-z0-9_-]{16,64}$/) id: string;
  /** Plaintext size of each file, in order. Names stay client-side (inside the encrypted manifest). */
  @IsArray() @ArrayMinSize(1) @ArrayMaxSize(SHARE_MAX_FILES)
  @IsInt({ each: true }) @Min(0, { each: true }) @Max(SHARE_MAX_SHARE_BYTES, { each: true })
  fileSizes: number[];
  /** Exact byte length of the encrypted manifest object. */
  @IsInt() @Min(1) @Max(SHARE_MAX_MANIFEST_BYTES + 16) manifestBytes: number;
}

export class SharePartUrlsDto {
  @IsArray() @ArrayMinSize(1) @ArrayMaxSize(50) @IsInt({ each: true }) @Min(1, { each: true }) @Max(10_000, { each: true })
  partNumbers: number[];
}
