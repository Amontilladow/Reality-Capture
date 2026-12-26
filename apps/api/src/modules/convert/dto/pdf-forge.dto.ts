import { Type } from 'class-transformer';
import {
  ArrayMaxSize, ArrayMinSize, IsIn, IsInt, IsNotEmpty, IsObject, IsOptional, IsPositive, IsString, MaxLength, ValidateNested,
} from 'class-validator';
import { PDF_FORGE_MAX_EXTRA_FILES, PDF_FORGE_OPERATIONS, type PdfForgeOperation } from '@engineeringos/types';

export class GetPdfForgeUploadUrlDto {
  @IsString() @IsNotEmpty() @MaxLength(255)
  filename!: string;

  // The browser's File.size: client-reported, so only an early refusal; run() checks the stored objects.
  @IsOptional() @IsInt() @IsPositive()
  declaredSizeBytes?: number;
}

export class PdfForgeInputDto {
  @IsString() @IsNotEmpty() @MaxLength(400)
  storageKey!: string;

  @IsString() @IsNotEmpty() @MaxLength(255)
  filename!: string;
}

export class RunPdfForgeDto {
  @IsIn(PDF_FORGE_OPERATIONS as unknown as string[])
  op!: PdfForgeOperation;

  // The tool's settings. Each one is checked by the AI service's router (routers/pdf_tools.py), which alone turns
  // them into Paperbat's arguments; here only their overall shape and size are bounded.
  @IsOptional() @IsObject()
  options?: Record<string, unknown>;

  // The first file is the PDF being worked on (or the first picture, for pictures to PDF); the rest are what the
  // tool adds: PDFs to join, a signature picture, a revision to compare with.
  @ValidateNested({ each: true }) @Type(() => PdfForgeInputDto)
  @ArrayMinSize(1) @ArrayMaxSize(PDF_FORGE_MAX_EXTRA_FILES + 1)
  inputs!: PdfForgeInputDto[];
}
