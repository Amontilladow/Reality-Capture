import { IsIn, IsNotEmpty, IsString, MaxLength } from 'class-validator';
import { CONTRACTOR_PARTY_TYPES, type ContractorPartyType } from '@engineeringos/types';

export class CreateProjectContractorDto {
  @IsIn(CONTRACTOR_PARTY_TYPES)
  partyType!: ContractorPartyType;

  @IsString() @IsNotEmpty() @MaxLength(255)
  name!: string;
}

export class RenameProjectContractorDto {
  @IsString() @IsNotEmpty() @MaxLength(255)
  name!: string;
}
