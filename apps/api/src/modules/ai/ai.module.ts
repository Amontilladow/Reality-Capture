import { Module } from '@nestjs/common';
import { RfisModule } from '../rfis/rfis.module';
import { IssuesModule } from '../issues/issues.module';
import { SnaggingModule } from '../snagging/snagging.module';
import { RiskModule } from '../risk/risk.module';
import { ProgressReportsModule } from '../progress-reports/progress-reports.module';
import { DocumentsModule } from '../documents/documents.module';
import { ProjectsModule } from '../projects/projects.module';
import { DrawingsModule } from '../drawings/drawings.module';
import { SiteDrawingsModule } from '../site-drawings/site-drawings.module';
import { AiClientModule } from '../ai-platform/ai-service-client/ai-client.module';
import { AiController } from './ai.controller';
import { AiService } from './ai.service';
import { AiToolsService } from './ai-tools.service';
import { AiUsageModule } from '../ai-platform/usage/ai-usage.module';
import { DomainGuardService } from './domain-guard.service';
import { ProvidersModule } from '../ai-platform/providers/providers.module';
import { AiConnectionsModule } from '../ai-connections/ai-connections.module';
import { QaqcModule } from '../qaqc/qaqc.module';
import { SubmittalsModule } from '../submittals/submittals.module';
import { TransmittalsModule } from '../transmittals/transmittals.module';
import { QaInspectionsModule } from '../qa-inspections/qa-inspections.module';

// The AI Gateway (spec section 2/28): everything the rebuild brief asks for;
// (domain guard, project-scoped tools, usage tracking, rate limiting,
// provider abstraction) lives here, importing the EXISTING feature
// modules' services rather than re-implementing any of their query/
// authorization logic. AuthorizationModule/DatabaseModule are both
// @Global(), so they don't need to be listed here.
@Module({
  imports: [
    RfisModule, IssuesModule, SnaggingModule, RiskModule,
    ProgressReportsModule, DocumentsModule, ProjectsModule, DrawingsModule, SiteDrawingsModule, AiClientModule,
    ProvidersModule, AiConnectionsModule, QaqcModule, SubmittalsModule, TransmittalsModule, QaInspectionsModule,
    AiUsageModule,
  ],
  controllers: [AiController],
  providers: [AiService, AiToolsService, DomainGuardService],
})
export class AiModule {}
