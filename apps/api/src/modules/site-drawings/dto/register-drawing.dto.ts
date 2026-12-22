import { IsIn, IsISO8601, IsNotEmpty, IsOptional, IsString, IsUUID } from 'class-validator';
import {
  SITE_DRAWING_WORKFLOW_STATUSES, DOCUMENT_CATEGORIES, CONTRACTOR_PARTY_TYPES,
  type SiteDrawingWorkflowStatus, type DocumentCategory, type ContractorPartyType,
} from '@engineeringos/types';

// Registers a brand-new drawing (and its first revision) from the Local
// source; the uploader picks the canonical workflow status directly
// (section 5: never inferred from the filename/timestamp), since there is
// no external source status to map for an internal upload.
export class RegisterSiteDrawingDto {
  @IsString() @IsNotEmpty()
  drawingNumber!: string;

  @IsString() @IsNotEmpty()
  drawingTitle!: string;

  @IsOptional() @IsString()
  discipline?: string;

  @IsOptional() @IsString()
  buildingOrZone?: string;

  @IsOptional() @IsString()
  floorOrLevel?: string;

  // Both optional and human-settable; when left blank the service resolves
  // them from the project's own org-mapping table (master spec section 4),
  // matched against drawingNumber. An explicit value here always wins over
  // the mapping.
  @IsOptional() @IsString()
  originator?: string;

  @IsOptional() @IsString()
  responsibleSubcontractor?: string;

  @IsString() @IsNotEmpty()
  revisionNumber!: string;

  @IsIn(SITE_DRAWING_WORKFLOW_STATUSES)
  workflowStatus!: SiteDrawingWorkflowStatus;

  @IsOptional() @IsISO8601()
  issueDate?: string;

  @IsString() @IsNotEmpty()
  storageKey!: string;

  // Projects Documents Hub (migration 131). Omitted = SITE_DRAWING (every existing client).
  @IsOptional() @IsIn(DOCUMENT_CATEGORIES)
  documentCategory?: DocumentCategory;

  // Required for every category except Site Drawings: part of the document's identity.
  @IsOptional() @IsUUID()
  contractorId?: string;

  // Method Statements only: Main Contractor or Subcontractor (the other categories fix it).
  @IsOptional() @IsIn(CONTRACTOR_PARTY_TYPES)
  submissionType?: ContractorPartyType;
}
