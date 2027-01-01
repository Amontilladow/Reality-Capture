import { fireEvent, screen } from '@testing-library/react';
import { describe, expect, it, vi } from 'vitest';
import { renderWithProviders } from '../../../test/render';
import FormaStudio from './FormaStudio';
import ScaffoldStudio from './ScaffoldStudio';
import WallStudio from './WallStudio';

vi.mock('../../../lib/api/client', () => ({ apiGet: () => Promise.resolve({ name: 'Example Contracting' }), apiPost: vi.fn(), apiPut: vi.fn() }));
vi.mock('../../../lib/api/projects.api', () => ({ listProjects: () => Promise.resolve({ data: [{ id: 'p1', name: 'Tower A', code: 'TA-01' }] }) }));

const go = (label: string) => fireEvent.click(screen.getByRole('button', { name: label }));

describe.each([
  ['slab', FormaStudio, ['Project', 'Geometry', 'Loads', 'Components'], 'Design name'],
  ['wall', WallStudio, ['Project', 'Element', 'Pressure', 'Components'], 'Element name'],
  ['scaffold', ScaffoldStudio, ['Project', 'Geometry', 'Loads', 'Components'], 'Scaffold name'],
] as const)('%s workspace', (_, Studio, inputs, nameLabel) => {
  it('walks the six stages to the checks and the report', () => {
    renderWithProviders(<Studio />);
    expect(screen.getByLabelText(nameLabel)).toBeInTheDocument();
    expect(screen.getByRole('complementary', { name: 'Live result' })).toBeInTheDocument();
    for (const label of inputs.slice(1)) {
      go(`Next: ${label}`);
      expect(screen.getByRole('region', { name: label }).querySelector('input, select')).toBeTruthy();
    }
    go('Next: Verification');
    expect(screen.getByText('Overall design status')).toBeInTheDocument();
    expect(screen.getByText(/Missing items \(\d+\)/)).toBeInTheDocument();
    expect(screen.getByText(/Full calculation breakdown/)).toBeInTheDocument();
    go('Next: Results and report');
    expect(screen.getByRole('button', { name: 'Export DXF' })).toBeInTheDocument();
    go('Drawing and report');
    expect(screen.getByRole('dialog', { name: 'Drawing and calculation report' })).toBeInTheDocument();
  });
});

describe('chosen project', () => {
  it('is filled into a design', async () => {
    localStorage.setItem('forma.projectId', 'p1');
    renderWithProviders(<WallStudio />);
    await screen.findByRole('option', { name: 'Tower A' });
    await vi.waitFor(() => expect(screen.getByLabelText('Project number')).toHaveValue('TA-01'));
    expect(screen.getByLabelText('Project name')).toHaveValue('Tower A');
    localStorage.clear();
  });
});
