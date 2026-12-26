import { IsBoolean } from 'class-validator';

export class SetCameraMapDto {
  @IsBoolean() cameraMap: boolean;
}
