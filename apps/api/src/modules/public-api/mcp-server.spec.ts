/* eslint-disable @typescript-eslint/no-explicit-any -- test doubles */
import { ForbiddenException } from '@nestjs/common';
import { McpServer, MCP_TOOLS, buildServerCard } from './mcp-server';

const PROJ = 'a1a1a1a1-a1a1-4a1a-8a1a-a1a1a1a1a1a1';
const CO = '11111111-1111-4111-8111-111111111111';
const key = { apiKeyId: 'k1', companyId: CO, scopes: [], projectAccess: 'scoped' as const };
const page = (data: unknown[]) => ({ data, page: 1, perPage: 20, total: data.length, totalPages: 1 });

function make(allowedProject = PROJ) {
  const svc: any = {
    listProjects: jest.fn(async () => page([{ id: PROJ }])),
    listCaptures: jest.fn(async () => page([{ id: 'c1' }])),
    listIssues: jest.fn(async () => page([{ id: 'i1' }])),
    getProgress: jest.fn(async () => ({ projectName: 'Tower' })),
  };
  const scope: any = {
    allowedProjectIds: jest.fn(async () => [allowedProject]),
    assertProjectAllowed: jest.fn(async (_k: unknown, pid: string) => {
      if (pid !== allowedProject) throw new ForbiddenException({ code: 'API_KEY_PROJECT_NOT_ALLOWED', message: 'This API key is not authorised for this project.' });
    }),
  };
  return { server: new McpServer(svc, scope), svc, scope };
}
const call = (server: McpServer, name: string, args: Record<string, unknown> = {}) =>
  server.handle({ jsonrpc: '2.0', id: 7, method: 'tools/call', params: { name, arguments: args } }, key).then((r: any) => r.result);

describe('McpServer', () => {
  it('initialize answers a supported protocol version and the tools capability', async () => {
    const { server } = make();
    const r: any = await server.handle({ jsonrpc: '2.0', id: 1, method: 'initialize', params: { protocolVersion: '2025-06-18' } }, key);
    expect(r.result.protocolVersion).toBe('2025-06-18');
    expect(r.result.capabilities.tools).toBeDefined();
    const other: any = await server.handle({ jsonrpc: '2.0', id: 2, method: 'initialize', params: { protocolVersion: '1999-01-01' } }, key);
    expect(other.result.protocolVersion).toBe('2025-11-25');
  });

  it('notifications get no reply; unknown methods and bad messages get JSON-RPC errors', async () => {
    const { server } = make();
    expect(await server.handle({ jsonrpc: '2.0', method: 'notifications/initialized' }, key)).toBeNull();
    expect((await server.handle({ jsonrpc: '2.0', id: 3, method: 'resources/list' }, key))!.error!.code).toBe(-32601);
    expect((await server.handle([{ jsonrpc: '2.0', id: 1, method: 'ping' }], key))!.error!.code).toBe(-32600);
    expect((await server.handle({ id: 4, method: 'ping' }, key))!.error!.code).toBe(-32600);
  });

  it('lists only read-only tools', async () => {
    const { server } = make();
    const r: any = await server.handle({ jsonrpc: '2.0', id: 5, method: 'tools/list' }, key);
    expect(r.result.tools.map((t: any) => t.name)).toEqual(['list_projects', 'list_captures', 'list_issues', 'get_progress_report']);
    for (const t of MCP_TOOLS) expect(t.annotations.readOnlyHint).toBe(true);
  });

  it('list_projects uses the key\'s company and project scope, like GET /public-api/projects', async () => {
    const { server, svc, scope } = make();
    const r = await call(server, 'list_projects', { perPage: 5, search: 'tow', companyId: 'someone-else' });
    expect(r.isError).toBe(false);
    expect(scope.allowedProjectIds).toHaveBeenCalledWith(key, 'MCP list_projects');
    expect(svc.listProjects).toHaveBeenCalledWith(CO, { perPage: 5, search: 'tow' }, [PROJ]);
    expect(r.structuredContent.meta).toEqual({ page: 1, perPage: 20, total: 1, totalPages: 1 });
  });

  it('project tools check the project scope before reading', async () => {
    const { server, svc } = make();
    const denied = await call(server, 'list_issues', { projectId: 'b2b2b2b2-b2b2-4b2b-8b2b-b2b2b2b2b2b2' });
    expect(denied.isError).toBe(true);
    expect(denied.content[0].text).toMatch(/not authorised/);
    expect(svc.listIssues).not.toHaveBeenCalled();

    const ok = await call(server, 'list_issues', { projectId: PROJ, openOnly: true, overdue: 'false' });
    expect(ok.isError).toBe(false);
    expect(svc.listIssues).toHaveBeenCalledWith(CO, PROJ, { openOnly: true, overdue: false });
  });

  it('rejects bad arguments as tool errors', async () => {
    const { server, svc } = make();
    expect((await call(server, 'list_captures', { projectId: 'not-a-uuid' })).isError).toBe(true);
    expect((await call(server, 'list_captures', {})).isError).toBe(true);
    expect((await call(server, 'list_captures', { projectId: PROJ, perPage: 0 })).isError).toBe(true);
    expect((await call(server, 'get_progress_report', { projectId: PROJ, dateFrom: 'yesterday' })).isError).toBe(true);
    expect((await call(server, 'delete_everything', {})).isError).toBe(true);
    expect(svc.listCaptures).not.toHaveBeenCalled();
    expect(svc.getProgress).not.toHaveBeenCalled();
  });

  it('get_progress_report passes the window through', async () => {
    const { server, svc } = make();
    const r = await call(server, 'get_progress_report', { projectId: PROJ, dateFrom: '2026-12-01T00:00:00Z' });
    expect(r.structuredContent).toEqual({ data: { projectName: 'Tower' }, error: null });
    expect(svc.getProgress).toHaveBeenCalledWith(CO, PROJ, '2026-12-01T00:00:00Z', undefined);
  });

  it('server card has the required SEP-2127 fields', () => {
    const card: any = buildServerCard('https://api.m4os.com/api/v1/mcp');
    expect(card.$schema).toBe('https://static.modelcontextprotocol.io/schemas/v1/server-card.schema.json');
    expect(card.name).toMatch(/^[a-z0-9.-]+\/[a-z0-9.-]+$/);
    expect(card.description.length).toBeLessThanOrEqual(100);
    expect(card.remotes).toEqual([expect.objectContaining({ type: 'streamable-http', url: 'https://api.m4os.com/api/v1/mcp' })]);
  });
});
