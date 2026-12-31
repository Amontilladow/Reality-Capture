import { Module } from '@nestjs/common';
import { ProvidersModule } from '../ai-platform/providers/providers.module';
import { AiUsageModule } from '../ai-platform/usage/ai-usage.module';
import { MujaxController } from './mujax.controller';
import { MujaxService } from './mujax.service';

@Module({
  imports: [ProvidersModule, AiUsageModule],
  controllers: [MujaxController],
  providers: [MujaxService],
})
export class MujaxModule {}
