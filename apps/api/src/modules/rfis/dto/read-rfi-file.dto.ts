import { IsIn, IsString, MaxLength } from 'class-validator';

export class ReadRfiFileDto {
  @IsString() storageKey: string;
  @IsString() @MaxLength(255) filename: string;
  @IsIn(['query', 'reply']) kind: 'query' | 'reply';
}
