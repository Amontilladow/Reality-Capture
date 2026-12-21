import { IsIn, IsInt, IsOptional, IsString, IsUUID, Max, MaxLength, Min } from 'class-validator';

export const QR_ENTITY_TYPES = ['site_drawing', 'library_document'] as const;
export type QrEntityType = (typeof QR_ENTITY_TYPES)[number];
export const QR_ACCESS_MODES = ['members', 'public'] as const;
export type QrAccessMode = (typeof QR_ACCESS_MODES)[number];

export class CreateQrLinkDto {
  @IsIn(QR_ENTITY_TYPES as unknown as string[]) entityType!: QrEntityType;
  @IsUUID() entityId!: string;
  // Required for a drawing (drawings live inside a project); ignored for library documents.
  @IsOptional() @IsUUID() projectId?: string;
  @IsIn(QR_ACCESS_MODES as unknown as string[]) accessMode!: QrAccessMode;
  // Days until the link stops working. Omitted = no expiry (allowed for "members" links only).
  @IsOptional() @IsInt() @Min(1) @Max(365) expiresInDays?: number;
  @IsOptional() @IsString() @MaxLength(200) label?: string;
}
