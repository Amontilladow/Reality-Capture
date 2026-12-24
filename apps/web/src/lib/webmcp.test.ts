import { describe, expect, it, vi } from 'vitest';
import { buildWebMcpTools, registerWebMcpTools } from './webmcp';

function fakeWindow(pathname: string, api: 'toolManager' | 'modelContext' | 'none') {
  const registerTool = vi.fn(() => Promise.resolve());
  const assign = vi.fn();
  const win = {
    location: { pathname, assign },
    document: api === 'modelContext' ? { modelContext: { registerTool } } : {},
    navigator: {},
    ...(api === 'toolManager' ? { toolManager: { registerTool } } : {}),
  } as unknown as Window;
  return { win, registerTool, assign };
}

describe('WebMCP tools', () => {
  it('registers the tools on a public page through window.toolManager (spec shape)', () => {
    const { win, registerTool } = fakeWindow('/', 'toolManager');
    expect(registerWebMcpTools(win)).not.toBeNull();
    expect(registerTool).toHaveBeenCalledTimes(3);
    const [tool, options] = registerTool.mock.calls[0] as unknown as [Record<string, unknown>, { signal: AbortSignal }];
    expect(tool.naturalLanguageProperties).toBeDefined();
    expect(options.signal).toBeInstanceOf(AbortSignal);
  });

  it('falls back to document.modelContext with a flat object', () => {
    const { win, registerTool } = fakeWindow('/product/', 'modelContext');
    registerWebMcpTools(win);
    const [tool] = registerTool.mock.calls[0] as unknown as [Record<string, unknown>];
    expect(tool.description).toBeTypeOf('string');
    expect(tool.naturalLanguageProperties).toBeUndefined();
  });

  it('registers nothing on application pages or without WebMCP', () => {
    const app = fakeWindow('/projects/abc', 'toolManager');
    expect(registerWebMcpTools(app.win)).toBeNull();
    expect(app.registerTool).not.toHaveBeenCalled();
    expect(registerWebMcpTools(fakeWindow('/', 'none').win)).toBeNull();
  });

  it('opens only public pages', async () => {
    const navigate = vi.fn();
    const open = buildWebMcpTools(navigate).find((t) => t.name === 'open_m4os_page')!;
    await open.execute({ path: '/product' });
    expect(navigate).toHaveBeenCalledWith('/product');
    await expect(open.execute({ path: '/projects' })).rejects.toThrow();
    await expect(open.execute({ path: 'https://evil.example' })).rejects.toThrow();
  });

  it('lists public pages only', async () => {
    const list = buildWebMcpTools(vi.fn()).find((t) => t.name === 'list_m4os_pages')!;
    const { pages } = (await list.execute({})) as { pages: { path: string }[] };
    expect(pages.map((p) => p.path)).toContain('/');
    expect(pages.some((p) => p.path.startsWith('/projects'))).toBe(false);
  });
});
