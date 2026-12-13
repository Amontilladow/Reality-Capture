import { Module } from '@nestjs/common';
import { SiteDrawingsModule } from '../site-drawings/site-drawings.module';
import { QrLinksController, QrLinksPublicController } from './qr-links.controller';
import { QrLinksService } from './qr-links.service';

@Module({
  imports: [SiteDrawingsModule],
  controllers: [QrLinksController, QrLinksPublicController],
  providers: [QrLinksService],
})
export class QrLinksModule {}
