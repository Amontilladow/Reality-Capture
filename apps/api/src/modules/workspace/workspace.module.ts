import { Module } from '@nestjs/common';
import { WorkforceModule } from '../workforce/workforce.module';
import { WorkspaceController, CommandCenterController, CalendarConnectionsController } from './workspace.controller';
import { WorkspaceService } from './workspace.service';
import { CommandCenterService } from './command-center.service';
import { TodayDeferralsService } from './today-deferrals.service';
import { NoteRemindersService } from './note-reminders.service';
import { NotificationsModule } from '../notifications/notifications.module';

@Module({
  imports: [WorkforceModule, NotificationsModule],
  controllers: [WorkspaceController, CommandCenterController, CalendarConnectionsController],
  providers: [WorkspaceService, CommandCenterService, TodayDeferralsService, NoteRemindersService],
})
export class WorkspaceModule {}
