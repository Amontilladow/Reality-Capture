import { IsString, IsOptional, MinLength, MaxLength } from 'class-validator';

export class SubmitCorrectiveActionDto {
  @IsString() @MinLength(5) @MaxLength(5000) action: string;
  @IsOptional() @IsString() @MaxLength(5000) comment?: string;
}
