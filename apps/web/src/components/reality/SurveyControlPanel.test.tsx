import { describe, expect, it } from 'vitest';
import { render, screen } from '@testing-library/react';
import { QueryClient, QueryClientProvider } from '@tanstack/react-query';
import { SurveyControlPanel, type SurveyRow } from './SurveyControlPanel';

const done: SurveyRow[] = [
  { easting: '0', northing: '0', elevation: '', model: { x: 0, y: 0, z: 0 } },
  { easting: '10', northing: '0', elevation: '', model: { x: 10, y: 0, z: 0 } },
];
const show = (rows: SurveyRow[]) => render(
  <QueryClientProvider client={new QueryClient()}>
    <SurveyControlPanel projectId="p" modelId="m" existing={null} rows={rows} active={0} onActive={() => {}} onRows={() => {}} onClose={() => {}} />
  </QueryClientProvider>,
);

describe('SurveyControlPanel', () => {
  it('saves finished rows and ignores an empty one', () => {
    show([...done, { easting: '', northing: '', elevation: '' }]);
    expect(screen.getByRole('button', { name: 'Save survey control' })).toBeEnabled();
  });

  it('does not silently drop a half-filled row', () => {
    show([...done, { easting: '20', northing: '5', elevation: '' }]);
    expect(screen.getByRole('button', { name: 'Save survey control' })).toBeDisabled();
    expect(screen.getByText(/finish or clear point 3/)).toBeInTheDocument();
  });
});
