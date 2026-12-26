import { Type } from 'class-transformer';
import { ArrayMaxSize, ArrayMinSize, IsArray, IsInt, IsNumber, IsOptional, IsUUID, Max, Min, ValidateNested } from 'class-validator';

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
