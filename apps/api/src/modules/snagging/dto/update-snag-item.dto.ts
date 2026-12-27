import { IsString, IsOptional, MaxLength, IsIn } from 'class-validator';
import { OmitType } from '@nestjs/swagger';
import type { SnagStatus, UpdateSnagItemInput } from '@engineeringos/types';
import { CreateSnagItemDto } from './create-snag-item.dto';

// Every field CreateSnagItemDto already marks optional is inherited with its
// validators unchanged. title is re-declared: create also requires
// @MinLength(3), update does not.
export class UpdateSnagItemDto extends OmitType(CreateSnagItemDto, ['title'] as const) implements UpdateSnagItemInput {
  @IsOptional() @IsString() @MaxLength(500) title?: string;
  @IsOptional() @IsIn(['open', 'fixed', 'verified', 'void']) status?: SnagStatus;
}
