import { IsBoolean, IsOptional, IsString, MaxLength, MinLength } from 'class-validator';
import { PickType } from '@nestjs/swagger';
import { CreateApplicationDto } from './create-application.dto';

// The optional registry fields are inherited from CreateApplicationDto with
// their validators unchanged. name is required on create, so it is declared
// here as optional with the same validators; matchPattern is create-only.
export class UpdateApplicationDto extends PickType(CreateApplicationDto, [
  'category', 'discipline', 'productivityClassification', 'engineeringRelevance',
] as const) {
  @IsOptional() @IsString() @MinLength(1) @MaxLength(255)
  name?: string;

  @IsOptional() @IsBoolean()
  isActive?: boolean;
}
