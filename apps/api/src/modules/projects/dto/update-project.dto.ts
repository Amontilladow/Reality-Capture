import { IsString, IsOptional, IsIn } from 'class-validator';
import { OmitType } from '@nestjs/swagger';
import { PROJECT_PHASES } from '@engineeringos/types';
import { CreateProjectDto } from './create-project.dto';

// Every field CreateProjectDto already marks optional (code, description,
// location, dates and the stakeholder directory) is inherited with its
// validators unchanged. name is re-declared: create also requires
// @MinLength(2) @MaxLength(255), update does not.
export class UpdateProjectDto extends OmitType(CreateProjectDto, ['name'] as const) {
  @IsOptional() @IsString() name?: string;
  @IsOptional() @IsIn(['active','on_hold','completed','archived']) status?: string;
  @IsOptional() @IsIn(PROJECT_PHASES) phase?: string;

  // Set via POST /projects/:id/branding/upload-url, then this PATCH with
  // the resulting storageKey; see projects.service.ts's getBrandingUploadUrl.
  @IsOptional() @IsString() logoStorageKey?: string;
  @IsOptional() @IsString() stampStorageKey?: string;
}
