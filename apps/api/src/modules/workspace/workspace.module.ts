import { Module } from '@nestjs/common';
import { WorkforceModule } from '../workforce/workforce.module';
import { WorkspaceController, CommandCenterController } from './workspace.controller';
import { WorkspaceService } from './workspace.service';
import { CommandCenterService } from './command-center.service';
import { TodayDeferralsService } from './today-deferrals.service';
import { TaskReminderService } from './task-reminder.service';
import { NotificationsModule } from '../notifications/notifications.module';

@Module({
  imports: [WorkforceModule, NotificationsModule],
  controllers: [WorkspaceController, CommandCenterController],
  providers: [WorkspaceService, CommandCenterService, TodayDeferralsService, TaskReminderService],
})
export class WorkspaceModule {}
