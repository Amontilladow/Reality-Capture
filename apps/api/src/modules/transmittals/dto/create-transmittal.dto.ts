import { IsString, IsOptional, MinLength, MaxLength, IsIn, IsDateString } from 'class-validator';
import type { CreateTransmittalInput, TransmittalPurpose } from '@engineeringos/types';

export class CreateTransmittalDto implements CreateTransmittalInput {
  @IsString() @MinLength(3) @MaxLength(500)
  subject: string;

  @IsString() @MinLength(1) @MaxLength(255)
  recipientName: string;

  @IsOptional() @IsString() recipientCompany?: string;
  @IsOptional() @IsIn(['for_review', 'for_approval', 'for_record', 'for_construction', 'as_requested']) purpose?: TransmittalPurpose;

  @IsString() @MinLength(1)
  items: string;

  @IsOptional() @IsString() notes?: string;
  @IsOptional() @IsDateString() dueDate?: string;
}
