import { IsString, IsOptional, MaxLength, IsIn } from 'class-validator';
import { OmitType } from '@nestjs/swagger';
import type { TransmittalStatus, UpdateTransmittalInput } from '@engineeringos/types';
import { CreateTransmittalDto } from './create-transmittal.dto';

// Every field CreateTransmittalDto already marks optional is inherited with
// its validators unchanged. subject, recipientName and items are re-declared:
// create also requires a @MinLength on each, update does not.
export class UpdateTransmittalDto extends OmitType(CreateTransmittalDto, ['subject', 'recipientName', 'items'] as const) implements UpdateTransmittalInput {
  @IsOptional() @IsString() @MaxLength(500) subject?: string;
  @IsOptional() @IsString() @MaxLength(255) recipientName?: string;
  @IsOptional() @IsString() items?: string;
  @IsOptional() @IsIn(['draft', 'sent', 'acknowledged', 'void']) status?: TransmittalStatus;
}
