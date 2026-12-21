import { IsString, IsOptional, IsUUID, IsDateString, IsNumber, IsArray, MinLength, MaxLength, IsIn } from 'class-validator';
import { PRIORITY_LEVELS, type PriorityLevel } from '@engineeringos/types';

export class CreateIssueDto {
  @IsIn(['defect','punch_item','rfi','coordination_clash','safety_observation','quality_hold','inspection_point','general'])
  issueType: string;

  @IsString() @MinLength(3) @MaxLength(500)
  title: string;

  @IsOptional() @IsString()  description?: string;
  @IsOptional() @IsIn(PRIORITY_LEVELS) priority?: PriorityLevel;

  @IsIn(['MEP','ARC','STR','CIV','ELE','INFRA','LANDSCAPE','OTHER'])
  discipline: string;

  @IsOptional()
  @IsIn(['design_issue','bim_modeling_issue','coordination_issue','clash_detection',
    'constructability_issue','shop_drawing_issue','site_issue','rfi',
    'client_comment','consultant_comment','other'])
  category?: string;

  @IsOptional() @IsString()  trade?: string;
  @IsOptional() @IsString()  specificationRef?: string;
  @IsOptional() @IsUUID()    buildingId?: string;
  @IsOptional() @IsUUID()    levelId?: string;
  @IsOptional() @IsUUID()    locationId?: string;
  @IsOptional() @IsUUID()    elementId?: string;
  @IsOptional() @IsUUID()    assignedTo?: string;
  @IsOptional() @IsString()  responsibleCompany?: string;

  // Required on create (API-level only; the DB column stays nullable
  // since existing rows may have no deadline).
  @IsDateString() deadline: string;
  @IsOptional() @IsUUID()    captureId?: string;
  @IsOptional() @IsUUID()    drawingId?: string;
  @IsOptional() @IsNumber()  posXNorm?: number;
  @IsOptional() @IsNumber()  posYNorm?: number;
  @IsOptional() @IsNumber()  hotspotYaw?: number;
  @IsOptional() @IsNumber()  hotspotPitch?: number;
  @IsOptional() @IsArray()   tags?: string[];

  // View state captured from the BIM viewer at the moment "Raise issue" was
  // clicked, so "view in 3D" can restore the exact vantage point instead of
  // only re-selecting the linked element. All optional; an issue raised
  // outside the viewer (or before this feature existed) simply has none of
  // these set.
  @IsOptional() @IsUUID()   modelId?: string;
  @IsOptional() @IsNumber() cameraPosX?: number;
  @IsOptional() @IsNumber() cameraPosY?: number;
  @IsOptional() @IsNumber() cameraPosZ?: number;
  @IsOptional() @IsNumber() cameraTargetX?: number;
  @IsOptional() @IsNumber() cameraTargetY?: number;
  @IsOptional() @IsNumber() cameraTargetZ?: number;
  @IsOptional() @IsString() screenshotStorageKey?: string;
}