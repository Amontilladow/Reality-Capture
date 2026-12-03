import { Global, Module } from '@nestjs/common';
import { PlatformOwnerService } from './platform-owner.service';
import { PlatformOwnerGuard } from './platform-owner.guard';
import { PlatformOwnerController } from './platform-owner.controller';

@Global()
@Module({ controllers: [PlatformOwnerController], providers: [PlatformOwnerService, PlatformOwnerGuard], exports: [PlatformOwnerService, PlatformOwnerGuard] })
export class PlatformOwnerModule {}
