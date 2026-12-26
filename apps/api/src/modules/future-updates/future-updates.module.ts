import { Module } from '@nestjs/common';
import { FutureUpdatesController } from './future-updates.controller';

// The Platform Owner's "Future updates" list. PlatformOwnerGuard comes from the global PlatformOwnerModule.
@Module({ controllers: [FutureUpdatesController] })
export class FutureUpdatesModule {}
