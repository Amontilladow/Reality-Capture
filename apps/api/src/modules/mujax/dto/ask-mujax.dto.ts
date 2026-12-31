import { ArrayMaxSize, IsArray, IsOptional, IsString, MaxLength, MinLength, ValidateNested } from 'class-validator';
import { Type } from 'class-transformer';
import { ConversationMessageDto } from '../../ai/dto/ask-assistant.dto';

export class AskMujaxDto {
  @IsString() @MinLength(1) @MaxLength(500)
  question: string;

  // Ids of the knowledge entries Mujax's own search found. Ids only: the text always comes from the
  // server's copy, so a caller cannot put their own "knowledge" in the prompt.
  @IsArray() @ArrayMaxSize(6) @IsString({ each: true }) @MaxLength(120, { each: true })
  entryIds: string[];

  // The last few turns, so "and who approves it?" is understood.
  @IsOptional() @IsArray() @ArrayMaxSize(6) @ValidateNested({ each: true }) @Type(() => ConversationMessageDto)
  history?: ConversationMessageDto[];
}
