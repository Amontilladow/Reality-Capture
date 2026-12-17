import { IsBoolean, IsIn, IsNotEmpty, IsOptional, IsString, MaxLength } from 'class-validator';

export const MOBILE_PUSH_PLATFORMS = ['android', 'ios'] as const;

export class RegisterMobileDeviceDto {
  // Random id the app creates once per install; lets a refreshed token replace the old row.
  @IsString() @IsNotEmpty() @MaxLength(100) installationId: string;
  @IsIn(MOBILE_PUSH_PLATFORMS) platform: 'android' | 'ios';
  // Native FCM registration token or APNs device token.
  @IsString() @IsNotEmpty() @MaxLength(4096) token: string;
  @IsOptional() @IsString() @MaxLength(255) deviceName?: string;
  @IsOptional() @IsString() @MaxLength(50) appVersion?: string;
  // true only when the person has just switched notifications on themselves: lets a phone they removed enrol again.
  @IsOptional() @IsBoolean() explicit?: boolean;
}

export class UnregisterMobileDeviceDto {
  @IsString() @IsNotEmpty() @MaxLength(100) installationId: string;
}

export class SetMobileDeviceEnabledDto {
  @IsBoolean() enabled: boolean;
}
