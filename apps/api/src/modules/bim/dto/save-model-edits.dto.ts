import { IsArray, ArrayMinSize, ArrayMaxSize, IsOptional, IsString, MaxLength } from 'class-validator';
import type { IfcEditOperation } from '@engineeringos/types';

// Each operation's shape is checked by validateEditSet() (bim-edits.validation.ts):
// the operations are a tagged union, which class-validator can't express cleanly.
export class SaveModelEditsDto {
  @IsArray() @ArrayMinSize(1) @ArrayMaxSize(2000)
  edits: IfcEditOperation[];

  @IsOptional() @IsString() @MaxLength(500)
  note?: string;
}
