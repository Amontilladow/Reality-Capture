import { Module } from '@nestjs/common';
import { DatabaseModule } from '../../database/database.module';
import { BriefingsModule } from '../ai-platform/briefings/briefings.module';
import { AiUsageModule } from '../ai-platform/usage/ai-usage.module';
import { RiskGraphService } from './risk-graph.service';
import { RelationshipExtractionService } from './relationship-extraction.service';
import { SignalsService } from './signals.service';
import { ScoringService } from './scoring.service';
import { RiskService } from './risk.service';
import { RiskAnalyticsService } from './risk-analytics.service';
import { RiskReportsService } from './risk-reports.service';
import { RiskController } from './risk.controller';
import { RiskEntitySync } from './risk-side-effects';

@Module({
  imports: [DatabaseModule, BriefingsModule, AiUsageModule],
  controllers: [RiskController],
  providers: [RiskGraphService, RelationshipExtractionService, SignalsService, ScoringService, RiskService, RiskAnalyticsService, RiskReportsService, RiskEntitySync],
  exports: [RiskGraphService, RiskService, RiskAnalyticsService, RiskEntitySync],
})
export class RiskModule {}
