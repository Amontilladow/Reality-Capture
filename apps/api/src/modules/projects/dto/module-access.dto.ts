import { IsObject } from 'class-validator';

export class ModuleAccessDto {
  @IsObject() modules: Record<string, string>;
}
