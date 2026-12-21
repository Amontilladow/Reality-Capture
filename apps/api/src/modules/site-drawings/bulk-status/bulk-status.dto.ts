import { ArrayMaxSize, IsArray, IsIn, IsOptional, IsString, IsUUID, MaxLength } from 'class-validator';
import { SITE_DRAWING_WORKFLOW_STATUSES, type SiteDrawingBulkStatusMode, type SiteDrawingWorkflowStatus } from '@engineeringos/types';

export const BULK_STATUS_MAX_DRAWINGS = 500;

export class SafeBulkStatusDto {
  // Drawings picked individually, and/or whole packages (a package key is a batch UUID or "ungrouped").
  @IsOptional() @IsArray() @ArrayMaxSize(BULK_STATUS_MAX_DRAWINGS) @IsUUID('all', { each: true })
  drawingIds?: string[];

  @IsOptional() @IsArray() @ArrayMaxSize(50) @IsString({ each: true }) @MaxLength(40, { each: true })
  packageKeys?: string[];

  @IsIn(SITE_DRAWING_WORKFLOW_STATUSES)
  workflowStatus!: SiteDrawingWorkflowStatus;

  // ALL_OR_NOTHING (default): if any selected drawing is excluded, nothing is changed.
  // ELIGIBLE_ONLY: change the eligible drawings and report every excluded one with its reason.
  @IsOptional() @IsIn(['ALL_OR_NOTHING', 'ELIGIBLE_ONLY'])
  mode?: SiteDrawingBulkStatusMode;

  @IsOptional() @IsString() @MaxLength(500)
  reason?: string;
}
