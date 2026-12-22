import { IsIn, IsOptional, IsUUID } from 'class-validator';
import { CONTRACTOR_PARTY_TYPES, type ContractorPartyType } from '@engineeringos/types';

// Projects Documents Hub: move a material, calculation or method statement to another contractor. The document keeps
// its id, so its revisions, share links and QR codes stay with it.
export class ChangeDocumentContractorDto {
  @IsUUID()
  contractorId!: string;

  // Method Statements only: the new contractor may be the other party (Main Contractor or Subcontractor).
  @IsOptional() @IsIn(CONTRACTOR_PARTY_TYPES)
  submissionType?: ContractorPartyType;
}
