import { Body, Controller, Get, Param, Patch, Post } from '@nestjs/common';
import { ApiTags, ApiBearerAuth, ApiOperation } from '@nestjs/swagger';
import { MessagingService } from './messaging.service';
import { ProjectAccessService } from '../../common/authorization/project-access.service';
import { CreateMessageDto } from './dto/create-message.dto';
import { ReplyMessageDto } from './dto/reply-message.dto';
import { CurrentUser } from '../../common/decorators/current-user.decorator';
import type { AuthenticatedUser, PaginationQuery } from '@engineeringos/types';
import { paginatedResponse } from '../../common/http/paginated-response';
import { ok } from '../../common/http/ok-response';
import { ListQuery } from '../../common/decorators/list-query.decorator';

@ApiTags('messages')
@ApiBearerAuth()
@Controller('messages')
export class MessagingController {
  constructor(private readonly svc: MessagingService, private readonly access: ProjectAccessService) {}

  // Literal-path GET routes declared before the `:id`-shaped routes below
  // so NestJS's declaration-order route matching doesn't let a generic
  // param route shadow them.
  @Get('inbox')
  @ApiOperation({ summary: 'List threads where the current user is a recipient (one row per thread)' })
  async inbox(@CurrentUser() u: AuthenticatedUser, @ListQuery() query: PaginationQuery) {
    const result = await this.svc.getInbox(u.companyId, u.id, query);
    return paginatedResponse(result);
  }

  @Get('sent')
  @ApiOperation({ summary: 'List threads the current user started (one row per thread)' })
  async sent(@CurrentUser() u: AuthenticatedUser, @ListQuery() query: PaginationQuery) {
    const result = await this.svc.getSent(u.companyId, u.id, query);
    return paginatedResponse(result);
  }

  @Get('unread-count')
  @ApiOperation({ summary: 'Get the count of unread messages for the current user' })
  async unreadCount(@CurrentUser() u: AuthenticatedUser) {
    return ok(await this.svc.getUnreadCount(u.companyId, u.id));
  }

  @Get('thread/:threadId')
  @ApiOperation({ summary: 'Get every message in a thread, in order' })
  async thread(@CurrentUser() u: AuthenticatedUser, @Param('threadId') threadId: string) {
    return ok(await this.svc.getThread(u.companyId, u.id, threadId));
  }

  @Post()
  @ApiOperation({ summary: 'Compose a new message (starts a new thread)' })
  async create(@CurrentUser() u: AuthenticatedUser, @Body() dto: CreateMessageDto) {
    await this.access.assertProjectAccess(u, dto.projectId, 'POST /messages');
    return ok(await this.svc.create(u.companyId, u.id, dto));
  }

  @Post(':id/reply')
  @ApiOperation({ summary: 'Reply within an existing thread' })
  async reply(@CurrentUser() u: AuthenticatedUser, @Param('id') id: string, @Body() dto: ReplyMessageDto) {
    return ok(await this.svc.reply(u.companyId, u.id, id, dto));
  }

  @Patch(':id/read')
  @ApiOperation({ summary: 'Mark a message as read for the current user' })
  async markRead(@CurrentUser() u: AuthenticatedUser, @Param('id') id: string) {
    return ok(await this.svc.markRead(u.companyId, u.id, id));
  }
}
