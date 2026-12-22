import { Body, Controller, Get, Param, Post, Query } from '@nestjs/common';
import { ApiBearerAuth, ApiOperation, ApiTags } from '@nestjs/swagger';
import { EmailComposerService } from './email-composer.service';
import { SendEmailDto } from './dto/send-email.dto';
import { EmailAttachmentUploadUrlDto } from './dto/email-attachment-upload-url.dto';
import { CurrentUser } from '../../common/decorators/current-user.decorator';
import type { AuthenticatedUser, PaginationQuery } from '@engineeringos/types';
import { paginatedResponse } from '../../common/http/paginated-response';
import { ok } from '../../common/http/ok-response';
import { ListQuery } from '../../common/decorators/list-query.decorator';

@ApiTags('email-messages')
@ApiBearerAuth()
@Controller('projects/:projectId/emails')
export class EmailComposerController {
  constructor(private readonly svc: EmailComposerService) {}

  @Post('attachments/upload-url')
  @ApiOperation({ summary: 'Get a presigned URL to upload an email attachment before sending' })
  async getAttachmentUploadUrl(@CurrentUser() u: AuthenticatedUser, @Param('projectId') pid: string, @Body() dto: EmailAttachmentUploadUrlDto) {
    return ok(await this.svc.getAttachmentUploadUrl(u.companyId, pid, u.id, u.companyRole, dto));
  }

  @Get()
  @ApiOperation({ summary: 'List this project\'s email history (audit trail), optionally filtered to one related record' })
  async list(
    @CurrentUser() u: AuthenticatedUser,
    @Param('projectId') pid: string,
    @ListQuery() query: PaginationQuery & { relatedRecordType?: string; relatedRecordId?: string },
  ) {
    const result = await this.svc.listMessages(u.companyId, u.id, u.companyRole, pid, query);
    return paginatedResponse(result);
  }

  @Get('automatic')
  @ApiOperation({ summary: 'List the automatic notification emails M4OS sent about this project, optionally for one record' })
  async listAutomatic(
    @CurrentUser() u: AuthenticatedUser,
    @Param('projectId') pid: string,
    @Query() query: { relatedRecordType?: string; relatedRecordId?: string },
  ) {
    return ok(await this.svc.listAutomaticEmails(u.companyId, u.id, u.companyRole, pid, query));
  }

  @Post()
  @ApiOperation({ summary: 'Send an email from the current user\'s connected mailbox, on behalf of this project' })
  async send(@CurrentUser() u: AuthenticatedUser, @Param('projectId') pid: string, @Body() dto: SendEmailDto) {
    return ok(await this.svc.send(u.companyId, u.id, u.companyRole, pid, dto));
  }
}
