import { Module } from '@nestjs/common';
import { AiClientModule } from '../ai-service-client/ai-client.module';
import { ProvidersModule } from '../providers/providers.module';
import { AiUsageModule } from '../usage/ai-usage.module';
import { BriefingsService } from './briefings.service';

@Module({
  imports: [AiClientModule, ProvidersModule, AiUsageModule],
  providers: [BriefingsService],
  exports: [BriefingsService],
})
export class BriefingsModule {}
