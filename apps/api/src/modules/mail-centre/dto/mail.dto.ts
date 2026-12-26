import {
  ArrayMaxSize, IsArray, IsBoolean, IsEmail, IsIn, IsInt, IsOptional, IsString, Matches, MaxLength, Min, Max, MinLength, ValidateNested, IsUUID,
} from 'class-validator';
import { Type, Transform } from 'class-transformer';

export class AddImapAccountDto {
  @IsEmail() @MaxLength(320) email: string;
  @IsOptional() @IsString() @MaxLength(120) label?: string;
  // An app password or the mailbox password. Never logged, never returned.
  @IsString() @MinLength(1) @MaxLength(256) password: string;
  @IsOptional() @IsString() @MaxLength(320) username?: string;
  @IsString() @MaxLength(253) imapHost: string;
  @IsInt() @IsIn([993, 143]) imapPort: number;
  @IsString() @MaxLength(253) smtpHost: string;
  @IsInt() @IsIn([465, 587]) smtpPort: number;
}

export class AddOpenInboxAccountDto {
  // The OpenInbox instance address, e.g. https://mail.m4os.com.
  @IsString() @MinLength(8) @MaxLength(255) baseUrl: string;
  // An Inbox API key (oik_...). Never logged, never returned.
  @IsString() @MinLength(8) @MaxLength(512) @Matches(/^\S+$/, { message: 'The API key cannot contain spaces.' }) apiKey: string;
  // Optional: the address to send from; defaults to the key's own user.
  @IsOptional() @IsEmail() @MaxLength(320) email?: string;
  @IsOptional() @IsString() @MaxLength(120) label?: string;
}

export class ListMessagesQueryDto {
  @IsString() @MinLength(1) @MaxLength(512) folderId: string;
  @IsOptional() @IsString() @MaxLength(200) search?: string;
  @IsOptional() @Transform(({ obj }) => obj.unread === 'true' || obj.unread === true) @IsBoolean() unread?: boolean;
  @IsOptional() @Transform(({ obj }) => obj.starred === 'true' || obj.starred === true) @IsBoolean() starred?: boolean;
  @IsOptional() @IsString() @MaxLength(2048) cursor?: string;
  @IsOptional() @Type(() => Number) @IsInt() @Min(1) @Max(50) limit?: number;
}

export class UpdateMessageDto {
  @IsOptional() @IsBoolean() isRead?: boolean;
  @IsOptional() @IsBoolean() isStarred?: boolean;
}

export class ReplyRefDto {
  @IsString() @MinLength(1) @MaxLength(1024) messageId: string;
  @IsIn(['reply', 'replyAll', 'forward']) mode: 'reply' | 'replyAll' | 'forward';
}

export class ComposeDto {
  @IsArray() @ArrayMaxSize(50) @IsEmail({}, { each: true }) to: string[];
  @IsOptional() @IsArray() @ArrayMaxSize(50) @IsEmail({}, { each: true }) cc?: string[];
  @IsOptional() @IsArray() @ArrayMaxSize(50) @IsEmail({}, { each: true }) bcc?: string[];
  // No CR/LF: the subject ends up in raw mail headers.
  @IsString() @MaxLength(255) @Matches(/^[^\r\n]*$/, { message: 'Subject cannot contain line breaks.' }) subject: string;
  @IsString() @MaxLength(500_000) bodyText: string;
  @IsOptional() @IsString() @MaxLength(1_000_000) bodyHtml?: string;
  @IsOptional() @ValidateNested() @Type(() => ReplyRefDto) inReplyTo?: ReplyRefDto;
}

export class AccountParam { @IsUUID() accountId: string; }
