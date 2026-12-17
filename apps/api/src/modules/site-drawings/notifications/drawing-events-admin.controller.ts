import { Controller, Get, NotFoundException, Param } from '@nestjs/common';
import { ApiTags, ApiBearerAuth, ApiOperation } from '@nestjs/swagger';
import type { AuthenticatedUser } from '@engineeringos/types';
import { CurrentUser } from '../../../common/decorators/current-user.decorator';
import { Roles } from '../../../common/decorators/roles.decorator';
import { DrawingChangeNotificationService } from './drawing-change-notification.service';
import { ok } from '../../../common/http/ok-response';

// Kept under /notifications so the admin URL is unchanged; owned here because
// the outbox and its delivery fan-out belong to site-drawings.
@ApiTags('notifications')
@ApiBearerAuth()
@Controller('notifications/admin/drawing-events')
export class DrawingEventsAdminController {
  constructor(private readonly drawingEvents: DrawingChangeNotificationService) {}

  // Admin diagnosis: why did / didn't each project member get a given drawing change?
  @Get(':eventId')
  @Roles('company_admin')
  @ApiOperation({ summary: 'Admin: one drawing change event with every project member\u2019s in-app and WhatsApp outcome' })
  async explainDrawingEvent(@CurrentUser() u: AuthenticatedUser, @Param('eventId') eventId: string) {
    const result = await this.drawingEvents.explainEvent(u.companyId, eventId);
    if (!result) throw new NotFoundException(`Drawing change event ${eventId} not found.`);
    return ok(result);
  }
}
