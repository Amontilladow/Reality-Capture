import { Module } from '@nestjs/common';
import { OwnerProfileAdminController, PublicOwnerProfileController } from './owner-profile.controllers';
import { OwnerProfileService } from './owner-profile.service';

// Platform Owner profile and the public About the Developer page. PlatformOwnerGuard, StorageService and
// ProjectAccessService come from global modules.
@Module({ controllers: [OwnerProfileAdminController, PublicOwnerProfileController], providers: [OwnerProfileService] })
export class OwnerProfileModule {}
