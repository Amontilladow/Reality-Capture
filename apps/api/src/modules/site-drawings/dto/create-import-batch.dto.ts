import { IsIn, IsNotEmpty, IsOptional, IsString, IsUUID, MaxLength } from 'class-validator';
import { CONTRACTOR_PARTY_TYPES, DOC_SOURCES, DOCUMENT_CATEGORIES, type ContractorPartyType, type DocSource, type DocumentCategory } from '@engineeringos/types';

export class GetImportBatchUploadUrlDto {
  @IsString() @IsNotEmpty()
  filename!: string;
}

// The uploader identifies where the package actually came from (brief
// section 2: "identify its source, such as Aconex, Procore or another
// source"): this app has no live API access to Aconex/Procore (section
// 2: "initial ingestion uses files downloaded by authorized users"), so
// the resulting drawings' sourceProvider is set from this field, not
// inferred.
export class CreateImportBatchDto {
  @IsString() @IsNotEmpty()
  storageKey!: string;

  @IsString() @IsNotEmpty()
  originalFilename!: string;

  @IsIn(DOC_SOURCES)
  sourceSystem!: DocSource;

  // Projects Documents Hub: the category the package fills (Site Drawings when absent) and, outside Site Drawings,
  // the contractor, submission type and discipline tab every document in it is filed under. Checked by
  // resolveDocumentScope and stored on the batch, so a retried job imports into the same place.
  @IsOptional() @IsIn(DOCUMENT_CATEGORIES)
  documentCategory?: DocumentCategory;

  @IsOptional() @IsUUID()
  contractorId?: string;

  @IsOptional() @IsIn(CONTRACTOR_PARTY_TYPES)
  submissionType?: ContractorPartyType;

  @IsOptional() @IsString() @MaxLength(100)
  discipline?: string;
}
