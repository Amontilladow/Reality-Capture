import { describe, it, expect, vi } from 'vitest';
import { render, screen, fireEvent } from '@testing-library/react';
import userEvent from '@testing-library/user-event';
import { DRAWING_UPDATE_STATUS_LABELS } from '@engineeringos/types';
import { InfoRow, ImpactSummary, ImpactEditor, StampPanel } from './RfiDetailFields';

describe('InfoRow', () => {
  it('shows label and value, monospaced when asked', () => {
    render(<InfoRow label="RFI number" value="P-RFI-007" mono />);
    expect(screen.getByText('RFI number')).toBeInTheDocument();
    expect(screen.getByText('P-RFI-007')).toHaveClass('font-mono');
  });
  it('is not monospaced by default', () => {
    render(<InfoRow label="Priority" value="High" />);
    expect(screen.getByText('High')).not.toHaveClass('font-mono');
  });
});

describe('ImpactSummary', () => {
  it('treats a missing level as "No" and hides the details', () => {
    render(<ImpactSummary title="Cost impact" amount={500} currency="AED" description="extra steel" />);
    expect(screen.getByText('No')).toHaveClass('bg-base-600');
    expect(screen.queryByText('AED 500')).toBeNull();
    expect(screen.queryByText('extra steel')).toBeNull();
  });

  it('shows amount with currency and description once there is an impact', () => {
    render(<ImpactSummary title="Cost impact" level="yes" amount={1200} currency="AED" description="rebar" />);
    expect(screen.getByText('Yes')).toHaveClass('bg-warn/15');
    expect(screen.getByText('AED 1200')).toBeInTheDocument();
    expect(screen.getByText('rebar')).toBeInTheDocument();
  });

  it('pluralises days and omits currency when absent', () => {
    const { rerender } = render(<ImpactSummary title="Time impact" level="potential" days={1} />);
    expect(screen.getByText('Potential')).toBeInTheDocument();
    expect(screen.getByText('1 day')).toBeInTheDocument();
    rerender(<ImpactSummary title="Time impact" level="tbd" days={3} amount={40} />);
    expect(screen.getByText('TBD')).toBeInTheDocument();
    expect(screen.getByText('3 days')).toBeInTheDocument();
    expect(screen.getByText('40')).toBeInTheDocument();
  });

  it('uses a custom label set', () => {
    render(<ImpactSummary title="Drawing" level="potential" labels={DRAWING_UPDATE_STATUS_LABELS} />);
    expect(screen.getByText('TBC (Awaiting Engineer Decision)')).toBeInTheDocument();
  });
});

describe('ImpactEditor', () => {
  it('shows only the level picker while the level is "no"', () => {
    render(<ImpactEditor title="Cost impact" level="no" onLevelChange={vi.fn()} description="" onDescriptionChange={vi.fn()} onAmountChange={vi.fn()} />);
    expect(screen.getByRole('combobox', { name: 'Level' })).toBeInTheDocument();
    expect(screen.queryByPlaceholderText('Description (optional)')).toBeNull();
    expect(screen.queryByPlaceholderText('Currency')).toBeNull();
  });

  it('reports level changes', async () => {
    const onLevelChange = vi.fn();
    render(<ImpactEditor title="Cost impact" level="no" onLevelChange={onLevelChange} description="" onDescriptionChange={vi.fn()} />);
    const user = userEvent.setup();
    await user.click(screen.getByRole('combobox', { name: 'Level' }));
    await user.click(screen.getByRole('option', { name: 'Potential' }));
    expect(onLevelChange).toHaveBeenCalledWith('potential');
  });

  it('shows cost fields and reports each edit', () => {
    const onAmountChange = vi.fn(); const onCurrencyChange = vi.fn(); const onDescriptionChange = vi.fn();
    render(<ImpactEditor title="Cost impact" level="yes" onLevelChange={vi.fn()} amount="10" currency="AED"
      onAmountChange={onAmountChange} onCurrencyChange={onCurrencyChange} description="d" onDescriptionChange={onDescriptionChange} />);
    expect(screen.getByPlaceholderText('Currency')).toHaveValue('AED');
    expect(screen.getByPlaceholderText('Estimated amount (optional)')).toHaveValue(10);
    expect(screen.queryByPlaceholderText('Estimated days (optional)')).toBeNull();
    fireEvent.change(screen.getByPlaceholderText('Currency'), { target: { value: 'USD' } });
    fireEvent.change(screen.getByPlaceholderText('Estimated amount (optional)'), { target: { value: '25' } });
    fireEvent.change(screen.getByPlaceholderText('Description (optional)'), { target: { value: 'more' } });
    expect(onCurrencyChange).toHaveBeenCalledWith('USD');
    expect(onAmountChange).toHaveBeenCalledWith('25');
    expect(onDescriptionChange).toHaveBeenCalledWith('more');
  });

  it('shows the days field for time impact', () => {
    const onDaysChange = vi.fn();
    render(<ImpactEditor title="Time impact" level="tbd" onLevelChange={vi.fn()} days="4" onDaysChange={onDaysChange} description="" onDescriptionChange={vi.fn()} />);
    expect(screen.getByPlaceholderText('Estimated days (optional)')).toHaveValue(4);
    expect(screen.queryByPlaceholderText('Currency')).toBeNull();
    fireEvent.change(screen.getByPlaceholderText('Estimated days (optional)'), { target: { value: '7' } });
    expect(onDaysChange).toHaveBeenCalledWith('7');
  });
});

describe('StampPanel', () => {
  it('shows uploader, stamp and dashes for missing values', () => {
    render(<StampPanel title="Query stamp" stamp="ABC-123" />);
    expect(screen.getByText('Query stamp')).toBeInTheDocument();
    expect(screen.getByText('ABC-123')).toBeInTheDocument();
    expect(screen.getAllByText('—')).toHaveLength(2);
  });
  it('shows a given uploader', () => {
    render(<StampPanel title="Response stamp" stamp="S" uploadedBy="Omar" dateTime="2026-12-01T10:00:00Z" />);
    expect(screen.getByText('Omar')).toBeInTheDocument();
    expect(screen.queryByText('—')).toBeNull();
  });
});
