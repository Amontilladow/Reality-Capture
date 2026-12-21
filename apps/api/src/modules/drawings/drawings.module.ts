import { Module } from '@nestjs/common';
import { DrawingsService } from './drawings.service';
import { DrawingsController } from './drawings.controller';
import { IssuesModule } from '../issues/issues.module';
import { RiskModule } from '../risk/risk.module';

// Scope: viewer drawings at /projects/:projectId/drawings: the PDF plans that
// captures, issues and pins are placed on (drawings table). The revisioned
// drawing register with SharePoint sync and bulk import is the sibling
// site-drawings module.
@Module({ imports: [IssuesModule, RiskModule], controllers: [DrawingsController], providers: [DrawingsService], exports: [DrawingsService] })
export class DrawingsModule {}
