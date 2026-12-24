// WebMCP (https://webmachinelearning.github.io/webmcp/): tools an AI agent in
// the visitor's browser can call on the public marketing pages.
//
// Only public information and plain navigation. No tool reads the signed-in
// user, a project or any other app data, and no tool is registered on an
// application (private) page: registerWebMcpTools() returns early there.
// Browsers without WebMCP have neither API, so this is a no-op for them.

import { SITE_URL, publishedPages } from '../marketing/page-registry';
import {
  AI_CATALOG_PATH,
  API_CATALOG_PATH,
  MCP_URL,
  OPENAPI_PATH,
  PUBLIC_API_BASE,
  PUBLIC_API_SKILL_PATH,
} from '../marketing/agent-discovery';

type Json = Record<string, unknown>;

export interface WebMcpTool {
  name: string;
  title: string;
  description: string;
  inputSchema: Json;
  outputSchema: Json;
  annotations: { readOnlyHint: boolean; destructiveHint?: boolean; idempotentHint?: boolean; openWorldHint?: boolean };
  execute: (input: Json) => Promise<unknown>;
}

interface ToolManager {
  registerTool(tool: Json, options?: { signal?: AbortSignal }): Promise<unknown> | unknown;
}

function pageList() {
  return publishedPages().map((p) => ({
    path: p.path,
    url: p.path === '/' ? `${SITE_URL}/` : `${SITE_URL}${p.path}`,
    title: p.title,
    description: p.description,
  }));
}

export function buildWebMcpTools(navigate: (path: string) => void): WebMcpTool[] {
  const paths = publishedPages().map((p) => p.path);
  return [
    {
      name: 'list_m4os_pages',
      title: 'List M4OS pages',
      description: 'Lists the public M4OS website pages (platform, modules, resources) with their titles and summaries.',
      inputSchema: { type: 'object', properties: {}, additionalProperties: false },
      outputSchema: {
        type: 'object',
        properties: {
          pages: {
            type: 'array',
            items: {
              type: 'object',
              properties: { path: { type: 'string' }, url: { type: 'string' }, title: { type: 'string' }, description: { type: 'string' } },
            },
          },
        },
      },
      annotations: { readOnlyHint: true, openWorldHint: false },
      execute: async () => ({ pages: pageList() }),
    },
    {
      name: 'open_m4os_page',
      title: 'Open an M4OS page',
      description: 'Opens one of the public M4OS website pages in this tab.',
      inputSchema: {
        type: 'object',
        properties: { path: { type: 'string', enum: paths, description: 'Path of the page, from list_m4os_pages.' } },
        required: ['path'],
        additionalProperties: false,
      },
      outputSchema: { type: 'object', properties: { opened: { type: 'string' } } },
      annotations: { readOnlyHint: false, destructiveHint: false, idempotentHint: true, openWorldHint: false },
      execute: async (input) => {
        const path = typeof input?.path === 'string' ? input.path : '';
        if (!paths.includes(path)) throw new Error(`Unknown page. Use one of: ${paths.join(', ')}`);
        navigate(path);
        return { opened: path };
      },
    },
    {
      name: 'get_m4os_developer_info',
      title: 'Get M4OS developer information',
      description: 'Returns where the read-only M4OS Public API, its MCP endpoint and their descriptions live, and how to get an API key.',
      inputSchema: { type: 'object', properties: {}, additionalProperties: false },
      outputSchema: { type: 'object', additionalProperties: true },
      annotations: { readOnlyHint: true, openWorldHint: false },
      execute: async () => ({
        publicApiBaseUrl: PUBLIC_API_BASE,
        mcpUrl: MCP_URL,
        openApi: `${SITE_URL}${OPENAPI_PATH}`,
        apiCatalog: `${SITE_URL}${API_CATALOG_PATH}`,
        aiCatalog: `${SITE_URL}${AI_CATALOG_PATH}`,
        agentSkill: `${SITE_URL}${PUBLIC_API_SKILL_PATH}`,
        access:
          'Read-only. Every call needs a company API key in the X-API-Key header; a super admin creates keys in M4OS under Company settings > Public API keys.',
      }),
    },
  ];
}

/** Path without a trailing slash ("/" stays "/"). */
const normalise = (p: string) => (p.length > 1 ? p.replace(/\/+$/, '') : p);

/**
 * Registers the tools when the page is a public marketing page and the
 * browser offers WebMCP. Returns an AbortController that unregisters them,
 * or null when nothing was registered.
 */
export function registerWebMcpTools(win: Window = window): AbortController | null {
  const path = normalise(win.location.pathname);
  if (!publishedPages().some((p) => p.path === path)) return null;

  const toolManager = (win as unknown as { toolManager?: ToolManager }).toolManager;
  const modelContext =
    (win.document as unknown as { modelContext?: ToolManager }).modelContext ??
    (win.navigator as unknown as { modelContext?: ToolManager }).modelContext;
  if (!toolManager?.registerTool && !modelContext?.registerTool) return null;

  const controller = new AbortController();
  const tools = buildWebMcpTools((p) => win.location.assign(p));
  for (const tool of tools) {
    const { name, title, description, inputSchema, outputSchema, annotations, execute } = tool;
    try {
      const result = toolManager?.registerTool
        ? // Spec shape: properties for the model under naturalLanguageProperties.
          toolManager.registerTool(
            { name, naturalLanguageProperties: { title, description, inputSchema, outputSchema, annotations }, execute },
            { signal: controller.signal },
          )
        : // Shape current Chrome releases expect: one flat object.
          modelContext!.registerTool({ name, title, description, inputSchema, annotations, execute }, { signal: controller.signal });
      Promise.resolve(result).catch(() => undefined);
    } catch {
      // A browser with an older or different WebMCP shape: the site works the same without it.
    }
  }
  return controller;
}
