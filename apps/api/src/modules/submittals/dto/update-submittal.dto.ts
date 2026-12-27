import { IsString, IsOptional, MaxLength, IsIn } from 'class-validator';
import { OmitType } from '@nestjs/swagger';
import type { SubmittalStatus, UpdateSubmittalInput } from '@engineeringos/types';
import { CreateSubmittalDto } from './create-submittal.dto';

// Every field CreateSubmittalDto already marks optional is inherited with its
// validators unchanged. title is re-declared: create also requires
// @MinLength(3), update does not.
export class UpdateSubmittalDto extends OmitType(CreateSubmittalDto, ['title'] as const) implements UpdateSubmittalInput {
  @IsOptional() @IsString() @MaxLength(500) title?: string;
  @IsOptional() @IsIn(['submitted', 'under_review', 'approved', 'approved_as_noted', 'revise_and_resubmit', 'rejected', 'void']) status?: SubmittalStatus;
  @IsOptional() @IsString() reviewComments?: string;
}
