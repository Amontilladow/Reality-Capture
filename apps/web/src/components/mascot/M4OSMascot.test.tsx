import { render, screen, waitFor } from '@testing-library/react';
import userEvent from '@testing-library/user-event';
import { MemoryRouter } from 'react-router-dom';
import { readFileSync } from 'node:fs';
import { resolve } from 'node:path';
import { afterEach, beforeEach, describe, expect, it, vi } from 'vitest';
import { M4OSMascot } from './M4OSMascot';

vi.mock('../../lib/api/client', () => ({ http: { get: vi.fn(async () => ({ data: { data: { total: 0 } } })) } }));
vi.mock('../../store/auth.store', () => ({
  useAuthStore: (sel: (s: unknown) => unknown) => sel({ user: { firstName: 'Moe', companyRole: 'project_manager' } }),
}));

const knowledge = readFileSync(resolve(__dirname, '../../../public/mascot/knowledge.json'), 'utf8');

describe('M4OSMascot', () => {
  beforeEach(() => {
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
});
