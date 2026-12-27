import { IsIn, IsInt, IsOptional, IsString, IsUUID, Max, MaxLength, Min } from 'class-validator';
import { QR_ACCESS_MODES, QR_ENTITY_TYPES, type QrAccessMode, type QrEntityType } from '@engineeringos/types';

// Defined in @engineeringos/types (shared with the web client); re-exported
// for this module's existing imports.
export { QR_ACCESS_MODES, QR_ENTITY_TYPES };
export type { QrAccessMode, QrEntityType };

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
