import { IsBoolean, IsOptional, IsString, MaxLength } from 'class-validator';

export class SetWhatsAppConsentDto {
  // true = the person explicitly agrees to receive project drawing updates on WhatsApp at `phone`.
  @IsBoolean()
  optIn!: boolean;

  // Required with optIn=true unless a number is already on file. Must include the country code.
  @IsOptional() @IsString() @MaxLength(32)
  phone?: string;
}
