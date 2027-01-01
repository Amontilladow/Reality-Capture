import { Type } from 'class-transformer';
import { ArrayMaxSize, ArrayMinSize, IsArray, IsInt, IsNumber, IsOptional, IsUUID, Max, Min, ValidateNested, IsString, MaxLength, MinLength, ValidateIf } from 'class-validator';

class ModelPointDto {
  @IsNumber() x: number;
  @IsNumber() y: number;
  @IsNumber() z: number;
}

class RegistrationPointDto {
  @IsNumber() @Min(0) @Max(1) planX: number;
  @IsNumber() @Min(0) @Max(1) planY: number;
  @ValidateNested() @Type(() => ModelPointDto) model: ModelPointDto;
}

export class SaveRegistrationDto {
  @IsUUID() modelId: string;
  @IsUUID() drawingId: string;
  @IsInt() @Min(1) pageNumber: number;
  @IsNumber() @Min(0.05) @Max(20) pageAspect: number;
  @IsNumber() @Min(0) @Max(10) cameraHeightM: number;
  /** Floor height of the storey in viewer metres. Without it the clicked points' mean height is used. */
  @IsOptional() @IsNumber() @Min(-100000) @Max(100000) floorY?: number;

  @IsArray() @ArrayMinSize(2) @ArrayMaxSize(12)
  @ValidateNested({ each: true }) @Type(() => RegistrationPointDto)
  points: RegistrationPointDto[];
}

export class SavePoseDto {
  @IsUUID() modelId: string;
  /** Model heading minus panorama longitude, degrees. */
  @IsNumber() @Min(-360) @Max(360) yawOffsetDeg: number;
}

class PlacedPointDto extends ModelPointDto {
  @IsUUID() modelId: string;
}

class SurveyCoordinatesDto {
  @IsNumber() @Min(-100000000) @Max(100000000) easting: number;
  @IsNumber() @Min(-100000000) @Max(100000000) northing: number;
  @IsOptional() @IsNumber() @Min(-1000) @Max(10000) elevation?: number | null;
}

/** Only the fields that are sent change; null clears one. */
export class SavePlacementDto {
  @IsOptional() @IsNumber() @Min(0) @Max(10) cameraHeightM?: number | null;
  @IsOptional() @ValidateNested() @Type(() => PlacedPointDto) modelPoint?: PlacedPointDto | null;
  @IsOptional() @ValidateNested() @Type(() => SurveyCoordinatesDto) survey?: SurveyCoordinatesDto | null;
}

export class CreateCameraPointDto {
  @IsUUID() levelId: string;
  @IsString() @MinLength(1) @MaxLength(200) name: string;
  @ValidateNested() @Type(() => PlacedPointDto) modelPoint: PlacedPointDto;
}

export class SavePlanHeadingDto {
  /** Clockwise from the top of the floor plan; null clears it. */
  @ValidateIf((o: SavePlanHeadingDto) => o.headingDeg !== null)
  @IsNumber() @Min(-360) @Max(360) headingDeg: number | null;
}

class SurveyPointDto extends SurveyCoordinatesDto {
  @ValidateNested() @Type(() => ModelPointDto) model: ModelPointDto;
}

export class SaveSurveyControlDto {
  @IsUUID() modelId: string;
  @IsArray() @ArrayMinSize(2) @ArrayMaxSize(12)
  @ValidateNested({ each: true }) @Type(() => SurveyPointDto)
  points: SurveyPointDto[];
}
