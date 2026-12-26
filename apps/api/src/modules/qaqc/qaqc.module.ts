import { Module } from '@nestjs/common';
import { QaqcService } from './qaqc.service';
import { QaqcController } from './qaqc.controller';
import { NotificationsModule } from '../notifications/notifications.module';
import { StorageModule } from '../storage/storage.module';
import { RiskModule } from '../risk/risk.module';

// Scope: formal QA/QC workflow at /projects/:projectId/qaqc: work inspection
// requests (WIRs), NCRs and their sign-off gates. Simple pass/fail inspection
// outcomes are the sibling qa-inspections module (qa_inspections).
@Module({
  imports: [NotificationsModule, StorageModule, RiskModule],
  controllers: [QaqcController],
  providers: [QaqcService],
  exports: [QaqcService],
})
export class QaqcModule {}
