import { IsString, MaxLength, MinLength } from 'class-validator';

export class ConnectCaldavDto {
  /** Full https address of one calendar. */
  @IsString() @MinLength(8) @MaxLength(2000)
  calendarUrl!: string;

  @IsString() @MinLength(1) @MaxLength(200)
  username!: string;

  /** An app password, never the account's main password. */
  @IsString() @MinLength(1) @MaxLength(500)
  password!: string;
}
