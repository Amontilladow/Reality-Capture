import { Transform } from 'class-transformer';
import { IsEmail, IsIn, IsInt, IsOptional, IsString, Matches, MaxLength, Min, MinLength } from 'class-validator';

const trim = ({ value }: { value: unknown }) => (typeof value === 'string' ? value.trim() : value);
// Digits, spaces, +, -, (, ) and dots; 6 to 25 characters.
const PHONE = /^[+()\d][\d\s().+-]{5,24}$/;

export class ContactRequestDto {
  @Transform(trim) @IsString() @MinLength(2) @MaxLength(120)
  name!: string;

  @Transform(trim) @IsString() @MinLength(2) @MaxLength(160)
  company!: string;

  @Transform(trim) @IsEmail() @MaxLength(254)
  email!: string;

  @Transform(trim) @Matches(PHONE, { message: 'phone must be a valid phone number' })
  phone!: string;

  @IsOptional() @Transform(trim) @Matches(PHONE, { message: 'whatsapp must be a valid phone number' })
  whatsapp?: string;

  @Transform(trim) @IsString() @MinLength(5) @MaxLength(4000)
  question!: string;

  @IsIn(['landing', 'app'])
  source!: 'landing' | 'app';

  // Spam trap: a field real visitors never see. Anything in it means a bot.
  @IsOptional() @IsString() @MaxLength(200)
  website?: string;

  // Milliseconds between the form appearing and being sent.
  @IsInt() @Min(0)
  elapsedMs!: number;
}
