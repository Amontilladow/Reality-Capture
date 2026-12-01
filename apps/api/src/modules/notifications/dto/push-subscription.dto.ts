import { IsString, IsUrl, MaxLength, ValidateNested, IsNotEmpty } from 'class-validator';
import { Type } from 'class-transformer';

class PushSubscriptionKeysDto {
  @IsString() @IsNotEmpty() @MaxLength(200) p256dh: string;
  @IsString() @IsNotEmpty() @MaxLength(100) auth: string;
}

// The browser's PushSubscription, as PushSubscription.toJSON() produces it.
// The endpoint must be an https URL: the server POSTs to it, so anything
// else is refused outright.
export class PushSubscriptionDto {
  @IsUrl({ protocols: ['https'], require_protocol: true }) @MaxLength(1000) endpoint: string;
  @ValidateNested() @Type(() => PushSubscriptionKeysDto) keys: PushSubscriptionKeysDto;
}

export class PushUnsubscribeDto {
  @IsUrl({ protocols: ['https'], require_protocol: true }) @MaxLength(1000) endpoint: string;
}
