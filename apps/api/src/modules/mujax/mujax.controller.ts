import { Body, Controller, Get, HttpCode, Post } from '@nestjs/common';
import { ApiBearerAuth, ApiOperation, ApiTags } from '@nestjs/swagger';
import { Throttle } from '@nestjs/throttler';
import type { AuthenticatedUser } from '@engineeringos/types';
import { CurrentUser } from '../../common/decorators/current-user.decorator';
import { RequireExactRoles } from '../../common/decorators/require-exact-roles.decorator';
import { ok } from '../../common/http/ok-response';
import { AskMujaxDto } from './dto/ask-mujax.dto';
import { MujaxService } from './mujax.service';

// Not project-scoped: Mujax answers about M4OS itself and never reads project records.
@ApiTags('mujax')
@ApiBearerAuth()
@Controller('mujax')
export class MujaxController {
  constructor(private readonly mujax: MujaxService) {}

  @Post('ask')
  @HttpCode(200)
  @ApiOperation({ summary: 'Ask Mujax a question its built-in answers do not cover (answer is null when no AI could answer)' })
  @Throttle({ default: { limit: 10, ttl: 60_000 } })
  async ask(@CurrentUser() u: AuthenticatedUser, @Body() dto: AskMujaxDto) {
    return ok(await this.mujax.ask(u, dto));
  }

  @Get('status')
  @RequireExactRoles('super_admin')
  @ApiOperation({ summary: "Mujax's AI providers and today's Cloudflare Neuron use" })
  async status() {
    return ok(await this.mujax.status());
  }
}
