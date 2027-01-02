import { Module } from '@nestjs/common';
import { NotificationsModule } from '../notifications/notifications.module';
import { AmnexController, AmnexSummaryController } from './amnex.controller';
import { AmnexCommonService } from './amnex-common.service';
import { AmnexHazardsService } from './amnex-hazards.service';
import { AmnexAssessmentsService } from './amnex-assessments.service';
import { AmnexInspectionsService } from './amnex-inspections.service';
import { AmnexIncidentsService } from './amnex-incidents.service';
import { AmnexActionsService } from './amnex-actions.service';
import { AmnexSetupService } from './amnex-setup.service';
import { AmnexFilesService } from './amnex-files.service';
import { AmnexRemindersService } from './amnex-reminders.service';

@Module({
  imports: [NotificationsModule],
  controllers: [AmnexController, AmnexSummaryController],
  providers: [
    AmnexCommonService, AmnexHazardsService, AmnexAssessmentsService, AmnexInspectionsService, AmnexIncidentsService,
    AmnexActionsService, AmnexSetupService, AmnexFilesService, AmnexRemindersService,
  ],
})
export class AmnexModule {}
