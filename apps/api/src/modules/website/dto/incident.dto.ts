import { Transform } from 'class-transformer';
import { ArrayMaxSize, ArrayMinSize, IsArray, IsIn, IsISO8601, IsOptional, IsString, MaxLength, MinLength } from 'class-validator';
import {
  ALL_INCIDENT_STATUSES, INCIDENT_IMPACTS, STATUS_COMPONENT_KEYS,
  type IncidentImpact, type IncidentStatus, type StatusComponentKey,
} from '../status.registry';

const trim = ({ value }: { value: unknown }) => (typeof value === 'string' ? value.trim() : value);

export class CreateIncidentDto {
  @Transform(trim) @IsString() @MinLength(3) @MaxLength(200)
  title!: string;

  @IsIn(INCIDENT_IMPACTS)
  impact!: IncidentImpact;

  @IsOptional() @IsIn(ALL_INCIDENT_STATUSES)
  status?: IncidentStatus;

  @IsArray() @ArrayMinSize(1) @ArrayMaxSize(STATUS_COMPONENT_KEYS.length) @IsIn(STATUS_COMPONENT_KEYS, { each: true })
  components!: StatusComponentKey[];

  @Transform(trim) @IsString() @MinLength(3) @MaxLength(4000)
  message!: string;

  /** When the incident began, or when planned maintenance starts. Defaults to now. */
  @IsOptional() @IsISO8601()
  startedAt?: string;
}

export class AddIncidentUpdateDto {
  @IsIn(ALL_INCIDENT_STATUSES)
  status!: IncidentStatus;

  @Transform(trim) @IsString() @MinLength(3) @MaxLength(4000)
  message!: string;
}

export class EditIncidentDto {
  @IsOptional() @Transform(trim) @IsString() @MinLength(3) @MaxLength(200)
  title?: string;

  @IsOptional() @IsIn(INCIDENT_IMPACTS)
  impact?: IncidentImpact;

  @IsOptional() @IsArray() @ArrayMinSize(1) @ArrayMaxSize(STATUS_COMPONENT_KEYS.length) @IsIn(STATUS_COMPONENT_KEYS, { each: true })
  components?: StatusComponentKey[];
}
