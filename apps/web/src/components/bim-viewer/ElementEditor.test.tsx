import { beforeEach, describe, expect, it, vi } from 'vitest';
import { screen } from '@testing-library/react';
import userEvent from '@testing-library/user-event';
import { renderWithProviders } from '../../test/render';
import { ElementEditor } from './ElementEditor';
import * as bim from '../../lib/api/bim.api';
import { confirmDialog } from '../../store/confirm.store';
import type { PendingEdit } from './model-edits';

vi.mock('../../lib/api/bim.api', async (orig) => ({ ...(await orig<typeof import('../../lib/api/bim.api')>()), getModelTypes: vi.fn() }));
vi.mock('../../store/confirm.store', () => ({ confirmDialog: vi.fn(async () => true) }));

const G = '3g46_woBL6sugXeY5_WP6n';
const element = {
  id: 'e1', ifcGuid: G, ifcType: 'IFCWALLSTANDARDCASE', ifcName: 'South wall', ifcDescription: null,
  constructionStatus: null, completionPct: null, quantities: [], materials: [], classifications: [], linkedPin: null,
  properties: {
    name: 'South wall', objectType: null,
    'Pset_WallCommon.FireRating': '60', 'Pset_WallCommon.IsExternal': true,
    'Pset_WallTypeData.ThermalTransmittance': 0.35,
    'M4_Data.المقاول': 'M4',
    __type: { guid: 'T'.repeat(22), name: 'Block 200' }, __typePsets: ['Pset_WallTypeData'],
  },
} as never;

function setup(edits: PendingEdit[] = []) {
  const onAdd = vi.fn();
  const onRemoveWhere = vi.fn();
  renderWithProviders(<ElementEditor element={element} projectId="p1" modelId="m1" edits={edits} onAdd={onAdd} onRemoveWhere={onRemoveWhere} />);
  return { onAdd, onRemoveWhere };
}

beforeEach(() => {
  vi.clearAllMocks();
  vi.mocked(bim.getModelTypes).mockResolvedValue([{ guid: 'T'.repeat(22), name: 'Block 200', elementCount: 3 }, { guid: 'U'.repeat(22), name: 'Block 150', elementCount: 1 }]);
});

describe('ElementEditor', () => {
  it('edits a property value inline, keeping its type for the server', async () => {
    const user = userEvent.setup();
    const { onAdd } = setup();
    const input = screen.getByLabelText('FireRating');
    await user.clear(input);
    await user.type(input, '120{Enter}');
    expect(onAdd).toHaveBeenCalledWith(expect.objectContaining({ op: 'setProperty', guid: G, key: 'Pset_WallCommon.FireRating', value: '120', valueType: 'auto' }));
  });

  it('flags property sets that live on the type', () => {
    setup();
    expect(screen.getByText('From type: Block 200')).toBeInTheDocument();
    expect(screen.getByText('A change here applies to every element of this type.')).toBeInTheDocument();
    expect(screen.getByLabelText('المقاول')).toHaveValue('M4');
  });

  it('renames the element and adds a new property', async () => {
    const user = userEvent.setup();
    const { onAdd } = setup();
    const name = screen.getByLabelText('Name');
    await user.clear(name);
    await user.type(name, 'جدار جنوبي{Enter}');
    expect(onAdd).toHaveBeenCalledWith(expect.objectContaining({ op: 'setAttribute', attribute: 'Name', value: 'جدار جنوبي' }));
    await user.type(screen.getByLabelText('Property set'), 'M4 QA');
    await user.type(screen.getByLabelText('Property name'), 'Inspected by');
    await user.type(screen.getByLabelText('Value'), 'Ali');
    await user.click(screen.getByRole('button', { name: 'Add property' }));
    expect(onAdd).toHaveBeenCalledWith(expect.objectContaining({ op: 'setProperty', pset: 'M4 QA', name: 'Inspected by', value: 'Ali', valueType: 'text', isNew: true }));
  });

  it('moves in millimetres, sent as metres', async () => {
    const user = userEvent.setup();
    const { onAdd } = setup();
    await user.type(screen.getByLabelText('X mm'), '500');
    await user.type(screen.getByLabelText('Z mm'), '-25');
    await user.click(screen.getByRole('button', { name: 'Add move' }));
    expect(onAdd).toHaveBeenCalledWith(expect.objectContaining({ op: 'move', dx: 0.5, dy: 0, dz: -0.025 }));
  });

  it('deletes after confirming, and shows an undo for a deleted element', async () => {
    const user = userEvent.setup();
    const { onAdd } = setup();
    await user.click(screen.getByRole('button', { name: 'Delete element' }));
    expect(confirmDialog).toHaveBeenCalled();
    expect(onAdd).toHaveBeenCalledWith(expect.objectContaining({ op: 'deleteElement', guid: G }));
  });

  it('shows a deleted element with an undo', async () => {
    const user = userEvent.setup();
    const { onRemoveWhere } = setup([{ op: 'deleteElement', guid: G }]);
    expect(screen.getByText('South wall will be deleted when you save.')).toBeInTheDocument();
    await user.click(screen.getByRole('button', { name: 'Undo delete' }));
    expect(onRemoveWhere).toHaveBeenCalled();
  });

  it('lists types of the same kind for a type change', async () => {
    setup();
    expect(await screen.findByRole('combobox', { name: 'Change type' })).toHaveTextContent('Block 200 (3)');
    expect(bim.getModelTypes).toHaveBeenCalledWith('p1', 'm1', 'IFCWALLSTANDARDCASE');
  });
});
