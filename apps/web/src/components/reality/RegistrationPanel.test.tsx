// The "Save anyway?" safeguard, through the real panel and the real dialog.
import { describe, it, expect, vi, beforeEach } from 'vitest';
import { act, screen, waitFor } from '@testing-library/react';
import userEvent from '@testing-library/user-event';
import { useState } from 'react';
import { renderWithProviders } from '../../test/render';

vi.mock('react-useanimations', () => ({ default: () => <span /> }));
vi.mock('../../lib/api/drawings.api', () => ({
  listDrawings: vi.fn(async () => [{ id: 'd1', title: 'Ground Floor' }]),
  getDrawing: vi.fn(async () => ({ id: 'd1', downloadUrl: 'https://s3/plan.pdf' })),
}));
vi.mock('../../lib/api/reality.api', () => ({ saveRegistration: vi.fn(async () => ({})), deleteRegistration: vi.fn() }));
vi.mock('../drawing/DrawingViewer', () => ({
  DrawingViewer: ({ onPageSize }: { onPageSize: (w: number, h: number) => void }) => {
    queueMicrotask(() => onPageSize(1000, 1000));
    return <div>plan</div>;
  },
}));

import { RegistrationPanel, type DraftPoint } from './RegistrationPanel';
import { ConfirmHost } from '../ui/ConfirmHost';
import { saveRegistration } from '../../lib/api/reality.api';

const at = (planX: number, planY: number, x: number, z: number): DraftPoint => ({ planX, planY, model: { x, y: 0, z, snapped: true } });
const two = [at(0.1, 0.9, 0, 0), at(0.9, 0.9, 16, 0)];
const good = [...two, at(0.1, 0.3, 0, -12)];
const bad = [at(0.1, 0.9, 0, 0), at(0.9, 0.9, 16, 0), at(0.1, 0.3, 0.6, -12)];

let change: (p: DraftPoint[]) => void;
let close: () => void;
let loadStoreys: (floors: { id: string; name: string; y: number }[]) => void;
function Harness({ initial }: { initial: DraftPoint[] }) {
  const [points, setPoints] = useState(initial);
  const [open, setOpen] = useState(true);
  const [floors, setFloors] = useState<{ id: string; name: string; y: number }[]>([]);
  loadStoreys = setFloors;
  change = setPoints;
  close = () => setOpen(false);
  return (
    <>
      {open && <RegistrationPanel projectId="p" modelId="m" registrations={[]} points={points} floors={floors} footprintM={20}
        onPointsChange={setPoints} snap onSnapChange={() => {}} onClose={() => {}} />}
      <ConfirmHost />
    </>
  );
}

async function open(points: DraftPoint[]) {
  const user = userEvent.setup();
  renderWithProviders(<Harness initial={[]} />);
  await user.click(await screen.findByLabelText('Floor plan'));
  await user.click(await screen.findByRole('option', { name: 'Ground Floor' }));
  act(() => change(points)); // choosing a plan clears earlier points
  const save = screen.getByRole('button', { name: 'Save registration' });
  if (!points.some((p) => p.model?.snapped === 'crowded')) await waitFor(() => expect(save).toBeEnabled());
  return { user, save };
}

const ask = async (user: ReturnType<typeof userEvent.setup>, save: HTMLElement) => {
  await user.click(save);
  await screen.findByRole('dialog');
  await waitFor(() => expect(screen.getByRole('button', { name: 'Cancel' })).toHaveFocus());
};

beforeEach(() => vi.clearAllMocks());

describe('saving a registration that has not passed its checks', () => {
  it('starts on Cancel, so Enter does not save', async () => {
    const { user, save } = await open(bad);
    await ask(user, save);
    expect(screen.getByRole('button', { name: 'Save anyway' })).not.toHaveFocus();
    await user.keyboard('{Enter}');
    await waitFor(() => expect(screen.queryByRole('dialog')).not.toBeInTheDocument());
    expect(saveRegistration).not.toHaveBeenCalled();
  });

  it('cancels on Escape', async () => {
    const { user, save } = await open(bad);
    await ask(user, save);
    await user.keyboard('{Escape}');
    await waitFor(() => expect(screen.queryByRole('dialog')).not.toBeInTheDocument());
    expect(saveRegistration).not.toHaveBeenCalled();
  });

  it('saves after a deliberate click on Save anyway', async () => {
    const { user, save } = await open(bad);
    await ask(user, save);
    await user.click(screen.getByRole('button', { name: 'Save anyway' }));
    await waitFor(() => expect(saveRegistration).toHaveBeenCalledTimes(1));
  });

  it('saves after tabbing to Save anyway and pressing Enter', async () => {
    const { user, save } = await open(bad);
    await ask(user, save);
    screen.getByRole('button', { name: 'Save anyway' }).focus();
    await user.keyboard('{Enter}');
    await waitFor(() => expect(saveRegistration).toHaveBeenCalledTimes(1));
  });

  it('cancels a pending question when the points change or the panel closes', async () => {
    const { user, save } = await open(bad);
    await ask(user, save);
    act(() => change(good));
    await waitFor(() => expect(screen.queryByRole('dialog')).not.toBeInTheDocument());
    act(() => change(bad));
    await ask(user, screen.getByRole('button', { name: 'Save registration' }));
    act(() => close());
    await waitFor(() => expect(screen.queryByRole('dialog')).not.toBeInTheDocument());
    expect(saveRegistration).not.toHaveBeenCalled();
  });

  it('cancels a pending question when late storey data moves the floor level', async () => {
    const { user, save } = await open(bad.map((p) => ({ ...p, model: { ...p.model!, baseY: -3 } })));
    await ask(user, save);
    act(() => loadStoreys([{ id: '1', name: 'Ground Floor', y: -3.2 }]));
    await waitFor(() => expect(screen.queryByRole('dialog')).not.toBeInTheDocument());
    expect(saveRegistration).not.toHaveBeenCalled();
  });

  it('asks about two points and says nothing checks them', async () => {
    const { user, save } = await open(two);
    expect(screen.getByRole('alert')).toHaveTextContent('Only two points');
    await ask(user, save);
    expect(screen.getByRole('dialog')).toHaveTextContent('Only two points');
  });

  it('saves points that agree without asking, and shows each error and the largest', async () => {
    const { user, save } = await open(good);
    expect(screen.getByText('Largest point error 0.00 m')).toBeInTheDocument();
    expect(screen.getAllByText(/0\.00 m out/)).toHaveLength(3);
    await user.click(save);
    await waitFor(() => expect(saveRegistration).toHaveBeenCalledTimes(1));
    expect(screen.queryByRole('dialog')).not.toBeInTheDocument();
  });

  it('will not save while a point is ambiguous', async () => {
    const crowded: DraftPoint = { planX: 0.5, planY: 0.5, model: { x: 8, y: 0, z: -6, snapped: 'crowded' } };
    const { save } = await open([...good, crowded]);
    expect(save).toBeDisabled();
    expect(screen.getByRole('status')).toHaveTextContent('Point 4 is not resolved');
  });

  it('will not save with an empty camera height, which would mean a camera on the floor', async () => {
    const { user, save } = await open(good);
    await user.clear(screen.getByLabelText('Camera height above floor (m)'));
    expect(save).toBeDisabled();
    expect(screen.getByText('Enter the camera height above the floor, from 0 to 10 m.')).toBeInTheDocument();
  });
});
