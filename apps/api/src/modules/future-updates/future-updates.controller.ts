import { Controller, Get, UseGuards } from '@nestjs/common';
import { ApiBearerAuth, ApiOperation, ApiTags } from '@nestjs/swagger';
import { ConfigService } from '@nestjs/config';
import { PlatformOwnerGuard, PlatformOwnerOnly } from '../../common/platform-owner/platform-owner.guard';
import { ok } from '../../common/http/ok-response';
import { futureUpdatesView } from './future-updates.registry';

// Platform Owner only; everyone else gets a 404 so the list is not revealed. Read-only: nothing here switches a
// feature on, and the live check returns booleans, never a setting's value.
@ApiTags('platform-future-updates')
@ApiBearerAuth()
@UseGuards(PlatformOwnerGuard)
@PlatformOwnerOnly('hidden')
@Controller('platform/future-updates')
export class FutureUpdatesController {
  constructor(private readonly config: ConfigService) {}

  @Get()
  @ApiOperation({ summary: 'Features that are built or scoped but switched off, and what turning each on needs' })
  list() {
    return ok(futureUpdatesView((key) => this.config.get<string>(key) ?? process.env[key]));
  }
}
