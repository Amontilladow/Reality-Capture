import { IsISO8601, IsOptional, IsString, Matches, MaxLength } from 'class-validator';

const DATE = /^\d{4}-\d{2}-\d{2}$/;

export class CreateTodayDeferralDto {
  /** The agenda item's key, e.g. "event:caldav:uid#time" or "task:<uuid>". */
  @IsString() @MaxLength(300)
  itemKey!: string;

  @IsString() @MaxLength(30)
  source!: string;

  @IsString() @MaxLength(200)
  itemId!: string;

  /** The day being deferred from (YYYY-MM-DD, the caller's local day). */
  @Matches(DATE)
  date!: string;

  @IsOptional() @IsString() @MaxLength(500)
  reason?: string;

  /** Personal tasks only: move the due date here. */
  @IsOptional() @Matches(DATE) @IsISO8601({ strict: true })
  newDate?: string;
}
