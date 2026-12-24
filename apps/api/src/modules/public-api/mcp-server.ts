import { HttpException } from '@nestjs/common';
import type { ApiKeyContext } from '../../common/decorators/current-api-key.decorator';
import { parseListQuery } from '../../common/decorators/list-query.decorator';
import { paginatedResponse } from '../../common/http/paginated-response';
import type { PublicApiService } from './public-api.service';
import type { ApiKeyScopeService } from './api-key-scope.service';
import type { PaginationQuery } from '@engineeringos/types';

// A small, read-only MCP server (Streamable HTTP transport, JSON responses,
// no SSE stream and no sessions) over the existing Public API.
//
// It adds no new data access. Every tool calls the same PublicApiService
// method, with the same ApiKeyScopeService checks, as the matching
// GET /public-api route in public-api.controller.ts; the controller in
// mcp.controller.ts runs the same ApiKeyAuthGuard first. So an MCP client
// sees exactly what that API key could already read over REST, no more.

export const MCP_SERVER_NAME = 'com.m4os/public-api';
export const MCP_SERVER_VERSION = '1.0.0';
export const MCP_SUPPORTED_VERSIONS = ['2025-11-25', '2025-06-18', '2025-03-26'] as const;

type Json = Record<string, unknown>;

export interface JsonRpcRequest {
  jsonrpc: '2.0';
  id?: string | number | null;
  method: string;
  params?: Json;
}

export interface JsonRpcResponse {
  jsonrpc: '2.0';
  id: string | number | null;
  result?: unknown;
  error?: { code: number; message: string; data?: unknown };
}

const UUID = /^[0-9a-f]{8}-[0-9a-f]{4}-[0-9a-f]{4}-[0-9a-f]{4}-[0-9a-f]{12}$/i;
const READ_ONLY = { readOnlyHint: true, destructiveHint: false, idempotentHint: true, openWorldHint: false };

const pageProps = {
  page: { type: 'integer', minimum: 1, description: 'Page number, from 1.' },
  perPage: { type: 'integer', minimum: 1, maximum: 100, description: 'Rows per page (at most 100, default 20).' },
};
const projectIdProp = { projectId: { type: 'string', format: 'uuid', description: 'Project id, from list_projects.' } };

export const MCP_TOOLS = [
  {
    name: 'list_projects',
    title: 'List projects',
    description: 'Lists the construction projects this API key can read.',
    inputSchema: { type: 'object', properties: { ...pageProps, search: { type: 'string', description: 'Filter by project name or code.' } }, additionalProperties: false },
    annotations: READ_ONLY,
  },
  {
    name: 'list_captures',
    title: 'List captures',
    description: 'Lists reality captures (photos, 360° photos, video) for a project.',
    inputSchema: { type: 'object', properties: { ...projectIdProp, ...pageProps }, required: ['projectId'], additionalProperties: false },
    annotations: READ_ONLY,
  },
  {
    name: 'list_issues',
    title: 'List issues',
    description: 'Lists issues for a project.',
    inputSchema: {
      type: 'object',
      properties: {
        ...projectIdProp,
        ...pageProps,
        openOnly: { type: 'boolean', description: 'Only issues that are still open.' },
        overdue: { type: 'boolean', description: 'Only issues past their due date.' },
      },
      required: ['projectId'],
      additionalProperties: false,
    },
    annotations: READ_ONLY,
  },
  {
    name: 'get_progress_report',
    title: 'Get progress report',
    description: 'Gets the live progress report for a project (default: the last 30 days).',
    inputSchema: {
      type: 'object',
      properties: {
        ...projectIdProp,
        dateFrom: { type: 'string', format: 'date-time', description: 'Start of the window (ISO 8601).' },
        dateTo: { type: 'string', format: 'date-time', description: 'End of the window (ISO 8601). Defaults to now.' },
      },
      required: ['projectId'],
      additionalProperties: false,
    },
    annotations: READ_ONLY,
  },
] as const;

export function buildServerCard(mcpUrl: string): Json {
  return {
    $schema: 'https://static.modelcontextprotocol.io/schemas/v1/server-card.schema.json',
    name: MCP_SERVER_NAME,
    title: 'M4OS Public API',
    version: MCP_SERVER_VERSION,
    description: 'Read-only M4OS construction data: projects, captures, issues, progress reports.',
    websiteUrl: 'https://www.m4os.com',
    remotes: [
      {
        type: 'streamable-http',
        url: mcpUrl,
        headers: [
          {
            name: 'X-API-Key',
            description: 'Company API key, created by a super admin in M4OS under Company settings > Public API keys.',
            isRequired: true,
            isSecret: true,
          },
        ],
      },
    ],
  };
}

class ToolInputError extends Error {}

function str(args: Json, key: string, required = false): string | undefined {
  const v = args[key];
  if (v === undefined || v === null || v === '') {
    if (required) throw new ToolInputError(`${key} is required.`);
    return undefined;
  }
  if (typeof v !== 'string') throw new ToolInputError(`${key} must be a string.`);
  return v;
}

function projectId(args: Json): string {
  const id = str(args, 'projectId', true)!;
  if (!UUID.test(id)) throw new ToolInputError('projectId must be a UUID.');
  return id;
}

function isoDate(args: Json, key: string): string | undefined {
  const v = str(args, key);
  if (v !== undefined && Number.isNaN(Date.parse(v))) throw new ToolInputError(`${key} must be an ISO 8601 date.`);
  return v;
}

function listQuery(args: Json, allowed: string[], booleans: string[] = []): PaginationQuery {
  const raw: Json = {};
  for (const k of allowed) if (args[k] !== undefined) raw[k] = args[k];
  try {
    return parseListQuery(raw, booleans) as unknown as PaginationQuery;
  } catch (e) {
    throw new ToolInputError(e instanceof HttpException ? messageOf(e) : 'Invalid paging arguments.');
  }
}

function messageOf(e: HttpException): string {
  const r = e.getResponse();
  if (typeof r === 'string') return r;
  const m = (r as { message?: unknown }).message;
  return Array.isArray(m) ? m.join('; ') : String(m ?? e.message);
}

export class McpServer {
  constructor(
    private readonly svc: PublicApiService,
    private readonly scope: ApiKeyScopeService,
  ) {}

  /** Handles one JSON-RPC message. Returns null for a notification (no reply). */
  async handle(message: unknown, key: ApiKeyContext): Promise<JsonRpcResponse | null> {
    if (!message || typeof message !== 'object' || Array.isArray(message)) {
      return { jsonrpc: '2.0', id: null, error: { code: -32600, message: 'Invalid Request: send one JSON-RPC object.' } };
    }
    const req = message as Partial<JsonRpcRequest>;
    const id = req.id ?? null;
    if (req.jsonrpc !== '2.0' || typeof req.method !== 'string') {
      return { jsonrpc: '2.0', id, error: { code: -32600, message: 'Invalid Request.' } };
    }
    const isNotification = req.id === undefined;
    if (isNotification) return null; // notifications/initialized, notifications/cancelled, ...

    const params = (req.params && typeof req.params === 'object' ? req.params : {}) as Json;
    switch (req.method) {
      case 'initialize': {
        const asked = typeof params.protocolVersion === 'string' ? params.protocolVersion : '';
        const protocolVersion = (MCP_SUPPORTED_VERSIONS as readonly string[]).includes(asked) ? asked : MCP_SUPPORTED_VERSIONS[0];
        return {
          jsonrpc: '2.0',
          id,
          result: {
            protocolVersion,
            capabilities: { tools: { listChanged: false } },
            serverInfo: { name: MCP_SERVER_NAME, title: 'M4OS Public API', version: MCP_SERVER_VERSION },
            instructions: 'Read-only access to the projects this API key can read. Call list_projects first to get project ids.',
          },
        };
      }
      case 'ping':
        return { jsonrpc: '2.0', id, result: {} };
      case 'tools/list':
        return { jsonrpc: '2.0', id, result: { tools: MCP_TOOLS } };
      case 'tools/call':
        return { jsonrpc: '2.0', id, result: await this.callTool(params, key) };
      default:
        return { jsonrpc: '2.0', id, error: { code: -32601, message: `Method not found: ${req.method}` } };
    }
  }

  private async callTool(params: Json, key: ApiKeyContext) {
    const name = params.name;
    const args = (params.arguments && typeof params.arguments === 'object' ? params.arguments : {}) as Json;
    try {
      const data = await this.run(String(name), args, key);
      return { content: [{ type: 'text', text: JSON.stringify(data) }], structuredContent: data, isError: false };
    } catch (e) {
      // Tool errors go back to the model as a result, not a protocol error (MCP spec).
      const text =
        e instanceof ToolInputError ? e.message
          : e instanceof HttpException ? messageOf(e)
            : 'The tool failed. Try again later.';
      return { content: [{ type: 'text', text }], isError: true };
    }
  }

  private async run(name: string, args: Json, key: ApiKeyContext): Promise<Json> {
    switch (name) {
      case 'list_projects': {
        const query = listQuery(args, ['page', 'perPage', 'search']);
        const allowed = await this.scope.allowedProjectIds(key, 'MCP list_projects');
        return paginatedResponse(await this.svc.listProjects(key.companyId, query, allowed)) as unknown as Json;
      }
      case 'list_captures': {
        const pid = projectId(args);
        const query = listQuery(args, ['page', 'perPage']);
        await this.scope.assertProjectAllowed(key, pid, 'MCP list_captures');
        return paginatedResponse(await this.svc.listCaptures(key.companyId, pid, query)) as unknown as Json;
      }
      case 'list_issues': {
        const pid = projectId(args);
        const query = listQuery(args, ['page', 'perPage', 'openOnly', 'overdue'], ['overdue', 'openOnly']);
        await this.scope.assertProjectAllowed(key, pid, 'MCP list_issues');
        return paginatedResponse(await this.svc.listIssues(key.companyId, pid, query)) as unknown as Json;
      }
      case 'get_progress_report': {
        const pid = projectId(args);
        const dateFrom = isoDate(args, 'dateFrom');
        const dateTo = isoDate(args, 'dateTo');
        await this.scope.assertProjectAllowed(key, pid, 'MCP get_progress_report');
        return { data: await this.svc.getProgress(key.companyId, pid, dateFrom, dateTo), error: null };
      }
      default:
        throw new ToolInputError(`Unknown tool: ${name}. Use tools/list.`);
    }
  }
}
