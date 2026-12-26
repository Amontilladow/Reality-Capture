import { Module } from '@nestjs/common';
import { IssuesService } from './issues.service';
import { IssueRemindersService } from './issue-reminders.service';
import { IssueDashboardService } from './issue-dashboard.service';
import { IssueExportService } from './issue-export.service';
import { IssueWarningService } from './issue-warning.service';
import { IssueScheduledRemindersService } from './issue-scheduled-reminders.service';
import { IssuesController, ElementIssuesController, IssueLookupController } from './issues.controller';
import { AiClientModule } from '../ai-platform/ai-service-client/ai-client.module';
import { NotificationsModule } from '../notifications/notifications.module';
import { StorageModule } from '../storage/storage.module';
import { RiskModule } from '../risk/risk.module';
import { WebhooksModule } from '../webhooks/webhooks.module';

@Module({
  imports: [AiClientModule, NotificationsModule, StorageModule, RiskModule, WebhooksModule],
  controllers: [IssuesController, ElementIssuesController, IssueLookupController],
  // IssueWarningService / IssueScheduledRemindersService: server-side
  // @Cron jobs (auto-warning, and firing due scheduleReminder() rows).
  // Registered here, not exported; nothing outside this module needs to
  // call them directly, they just need to exist as providers so Nest
  // instantiates them (and their @Cron handlers) at boot. Relies on
  // ScheduleModule.forRoot() being registered globally in app.module.ts,
  // same place Bull/Throttler's forRoot() calls live.
  providers: [IssuesService, IssueRemindersService, IssueDashboardService, IssueExportService, IssueWarningService, IssueScheduledRemindersService],
  // IssueDashboardService: the Reports page and the AI assistant read the same counts.
  exports: [IssuesService, IssueDashboardService],
})
export class IssuesModule {}