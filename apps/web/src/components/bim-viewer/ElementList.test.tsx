import { beforeEach, describe, expect, it, vi } from 'vitest';
import { screen, waitFor } from '@testing-library/react';
import userEvent from '@testing-library/user-event';
import { renderWithProviders } from '../../test/render';
import { ElementList } from './ElementList';
import { listElements } from '../../lib/api/bim.api';

vi.mock('../../lib/api/bim.api', () => ({ listElements: vi.fn() }));

const els = [
  { id: 'e1', ifcGuid: 'g1', ifcName: 'Basic Wall 200', ifcType: 'IFCWALL' },
  { id: 'e2', ifcGuid: 'g2', ifcName: null, ifcType: 'IFCDOOR' },
];

beforeEach(() => vi.clearAllMocks());

describe('ElementList', () => {
  it('lists elements, highlights the selected one and reports clicks', async () => {
    vi.mocked(listElements).mockResolvedValue({ data: els, meta: { total: 2, totalPages: 1 } } as never);
    const onSelect = vi.fn();
    const user = userEvent.setup();
    renderWithProviders(<ElementList projectId="p1" modelId="m1" selectedGuid="g1" onSelect={onSelect} />);
    const wall = await screen.findByRole('button', { name: /Basic Wall 200/ });
    expect(wall).toHaveClass('text-blueprint');
    expect(screen.getAllByText('DOOR')).toHaveLength(2);
    expect(listElements).toHaveBeenCalledWith('p1', { modelId: 'm1', search: undefined, page: 1, perPage: 50 });
    await user.click(screen.getByRole('button', { name: /DOOR/ }));
    expect(onSelect).toHaveBeenCalledWith(els[1]);
  });

  it('searches and shows no matches', async () => {
    vi.mocked(listElements).mockResolvedValueOnce({ data: els, meta: { total: 2, totalPages: 1 } } as never).mockResolvedValue({ data: [], meta: { total: 0, totalPages: 1 } } as never);
    const user = userEvent.setup();
    renderWithProviders(<ElementList projectId="p1" modelId="m1" selectedGuid={null} onSelect={vi.fn()} />);
    await screen.findByRole('button', { name: /Basic Wall/ });
    await user.type(screen.getByPlaceholderText('Search all elements…'), 'duct');
    expect(await screen.findByText('No elements match.')).toBeInTheDocument();
    expect(listElements).toHaveBeenLastCalledWith('p1', { modelId: 'm1', search: 'duct', page: 1, perPage: 50 });
  });

  it('pages through large models', async () => {
    vi.mocked(listElements).mockResolvedValue({ data: els, meta: { total: 120, totalPages: 3 } } as never);
    const user = userEvent.setup();
    renderWithProviders(<ElementList projectId="p1" modelId="m1" selectedGuid={null} onSelect={vi.fn()} />);
    expect(await screen.findByText('Page 1 of 3 (120)')).toBeInTheDocument();
    expect(screen.getByRole('button', { name: 'Prev' })).toBeDisabled();
    await user.click(screen.getByRole('button', { name: 'Next' }));
    await waitFor(() => expect(listElements).toHaveBeenLastCalledWith('p1', expect.objectContaining({ page: 2 })));
  });
});
