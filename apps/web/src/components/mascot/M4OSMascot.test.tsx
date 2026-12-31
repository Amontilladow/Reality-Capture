import { render, screen, waitFor } from '@testing-library/react';
import userEvent from '@testing-library/user-event';
import { MemoryRouter } from 'react-router-dom';
import { readFileSync } from 'node:fs';
import { resolve } from 'node:path';
import { afterEach, beforeEach, describe, expect, it, vi } from 'vitest';
import { M4OSMascot } from './M4OSMascot';

const post = vi.hoisted(() => vi.fn());
vi.mock('../../lib/api/client', () => ({ http: { get: vi.fn(async () => ({ data: { data: { total: 0 } } })), post } }));
vi.mock('../../store/auth.store', () => ({
  useAuthStore: (sel: (s: unknown) => unknown) => sel({ user: { firstName: 'Moe', companyRole: 'project_manager' } }),
}));

const knowledge = readFileSync(resolve(__dirname, '../../../public/mascot/knowledge.json'), 'utf8');

describe('M4OSMascot', () => {
  beforeEach(() => {
    post.mockReset();
    vi.stubGlobal('fetch', vi.fn(async () => ({ ok: true, json: async () => JSON.parse(knowledge) })));
  });
  afterEach(() => vi.unstubAllGlobals());

  it('opens, answers a question and shows steps; has no toy controls', async () => {
    const user = userEvent.setup();
    render(<MemoryRouter><M4OSMascot /></MemoryRouter>);
    await user.click(screen.getByRole('button', { name: /open mujax assistant/i }));
    const input = screen.getByLabelText('Ask Mujax');
    await waitFor(() => expect(input).not.toBeDisabled());
    await user.type(input, 'how do I raise an RFI');
    await user.click(screen.getByRole('button', { name: 'Ask' }));
    const answer = await screen.findByTestId('mujax-answer');
    expect(answer.textContent).toMatch(/RFI/i);
    expect(answer.querySelector('ol')).not.toBeNull();
    expect(screen.queryByText('Outfit')).toBeNull();
    expect(screen.queryByText('Animation')).toBeNull();
    expect(screen.queryByRole('button', { name: 'Celebrate' })).toBeNull();
  });

  it('stays disabled when the answers file cannot be loaded', async () => {
    vi.stubGlobal('fetch', vi.fn(async () => ({ ok: false })));
    const user = userEvent.setup();
    render(<MemoryRouter><M4OSMascot /></MemoryRouter>);
    await user.click(screen.getByRole('button', { name: /open mujax assistant/i }));
    expect(screen.getByLabelText('Ask Mujax')).toBeDisabled();
  });

  it('closes its panel when the phone menu closes (it lives in the menu)', async () => {
    vi.stubGlobal('matchMedia', vi.fn(() => ({ matches: false, addEventListener: vi.fn(), removeEventListener: vi.fn() })));
    const user = userEvent.setup();
    const { rerender } = render(<MemoryRouter><M4OSMascot navOpen /></MemoryRouter>);
    await user.click(screen.getByRole('button', { name: /open mujax assistant/i }));
    expect(screen.getByLabelText('Ask Mujax')).toBeInTheDocument();
    rerender(<MemoryRouter><M4OSMascot navOpen={false} /></MemoryRouter>);
    expect(screen.queryByLabelText('Ask Mujax')).toBeNull();
  });

  async function ask(question: string) {
    const user = userEvent.setup();
    const input = screen.getByLabelText('Ask Mujax');
    await waitFor(() => expect(input).not.toBeDisabled());
    await user.clear(input);
    await user.type(input, question);
    await user.click(screen.getByRole('button', { name: 'Ask' }));
    return screen.findByTestId('mujax-answer');
  }
  async function openPanel() {
    render(<MemoryRouter><M4OSMascot /></MemoryRouter>);
    await userEvent.setup().click(screen.getByRole('button', { name: /open mujax assistant/i }));
  }

  it('answers a published question without calling the server', async () => {
    await openPanel();
    await ask('how do I raise an RFI');
    expect(post).not.toHaveBeenCalled();
  });

  it('shows the AI answer, and sends the found entries and the earlier turn with a follow-up', async () => {
    post.mockResolvedValue({ data: { data: { answer: 'Only invited people see it. Open RFIs to check.', provider: 'cloudflare' } } });
    await openPanel();
    const answer = await ask('why is my subcontractor not seeing the rfi');
    expect(answer.textContent).toContain('Only invited people see it.');
    expect(answer.textContent).toContain('Written by AI');
    expect(post.mock.calls[0][1].entryIds).toContain('glossary-rfi');
    expect(post.mock.calls[0][1].history).toEqual([]);

    await ask('why not them though');
    const second = post.mock.calls[1][1];
    expect(second.history.map((t: { role: string }) => t.role)).toEqual(['user', 'assistant']);
    expect(second.entryIds).toContain('glossary-rfi');
    expect(second.entryIds.length).toBeLessThanOrEqual(6);
  });

  it.each([
    ['the server fails', () => post.mockRejectedValue(new Error('503'))],
    ['no AI could answer', () => post.mockResolvedValue({ data: { data: { answer: null, provider: null } } })],
  ])('keeps the built-in answer when %s', async (_name, arrange) => {
    arrange();
    await openPanel();
    const answer = await ask('tell me about shipping containers');
    expect(post).toHaveBeenCalledTimes(1);
    expect(answer.textContent).toContain("I'm not sure about that one yet");
  });
});
