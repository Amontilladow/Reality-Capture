import { All, Body, Controller, Get, HttpCode, Post, Res, UseGuards } from '@nestjs/common';
import { ConfigService } from '@nestjs/config';
import { ApiExcludeController } from '@nestjs/swagger';
import type { Response } from 'express';
import { Public } from '../../common/decorators/public.decorator';
import { CurrentApiKey, type ApiKeyContext } from '../../common/decorators/current-api-key.decorator';
import { ApiKeyAuthGuard } from '../../common/guards/api-key-auth.guard';
import { API_PREFIX } from '../../config/api-prefix';
import { PublicApiService } from './public-api.service';
import { ApiKeyScopeService } from './api-key-scope.service';
import { McpServer, buildServerCard } from './mcp-server';

// MCP endpoint for the Public API (Streamable HTTP, JSON responses only).
//
//   POST /api/v1/mcp              JSON-RPC; needs the same X-API-Key as /public-api
//   GET  /api/v1/mcp/server-card  public MCP Server Card (SEP-2127), for discovery
//   any other method on /mcp      405: this server opens no SSE stream and keeps no session
//
// @Public() for the same reason as PublicApiController: the global JWT/tenancy
// guard chain no-ops, and ApiKeyAuthGuard is the only auth on the POST route.
@ApiExcludeController()
@Public()
@Controller('mcp')
export class McpController {
  private readonly server: McpServer;
  private readonly mcpUrl: string;

  constructor(svc: PublicApiService, scope: ApiKeyScopeService, config: ConfigService) {
    this.server = new McpServer(svc, scope);
    const apiUrl = (config.get<string>('app.apiUrl') ?? 'http://localhost:3000').replace(/\/+$/, '');
    this.mcpUrl = `${apiUrl}/${API_PREFIX}/mcp`;
  }

  @Get('server-card')
  serverCard(@Res({ passthrough: true }) res: Response) {
    // Public discovery document: readable from any origin, no credentials.
    res.removeHeader('Access-Control-Allow-Credentials');
    res.setHeader('Access-Control-Allow-Origin', '*');
    res.setHeader('Cache-Control', 'public, max-age=3600');
    res.type('application/mcp-server-card+json');
    return buildServerCard(this.mcpUrl);
  }

  @Post()
  @HttpCode(200)
  @UseGuards(ApiKeyAuthGuard)
  async handle(@Body() body: unknown, @CurrentApiKey() key: ApiKeyContext, @Res({ passthrough: true }) res: Response) {
    const reply = await this.server.handle(body, key);
    if (reply === null) {
      res.status(202); // a notification: accepted, nothing to send back
      return undefined;
    }
    return reply;
  }

  @All()
  notAllowed(@Res() res: Response) {
    res.setHeader('Allow', 'POST');
    res.status(405).json({ jsonrpc: '2.0', id: null, error: { code: -32000, message: 'Method not allowed. Send JSON-RPC messages with POST.' } });
  }
}
