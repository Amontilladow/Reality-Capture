import { IsBoolean, IsEnum, IsOptional, IsString, MaxLength, MinLength } from 'class-validator';
import { PROJECT_ROLES, type ProjectRole } from '@engineeringos/types';

export class RequestToJoinDto {
  @IsString() @MinLength(4) @MaxLength(32) code: string;
}

export class JoinRequestDecisionDto {
  @IsBoolean() approve: boolean;
  // The project role the approver gives. Defaults to viewer; subcontractor staff always join as 'subcontractor'.
  @IsOptional() @IsEnum(PROJECT_ROLES) role?: ProjectRole;
}
