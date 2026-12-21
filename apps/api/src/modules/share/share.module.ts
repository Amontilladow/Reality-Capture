import { Module } from '@nestjs/common';
import { SharePublicController, ShareStoredController } from './share.controller';
import { ShareSignalingService } from './share-signaling.service';
import { ShareStoredService } from './share-stored.service';

@Module({
  controllers: [SharePublicController, ShareStoredController],
  providers: [ShareSignalingService, ShareStoredService],
})
export class ShareModule {}
