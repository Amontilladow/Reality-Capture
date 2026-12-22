import { describe, it, expect } from 'vitest';
import { render, screen, within } from '@testing-library/react';
import userEvent from '@testing-library/user-event';
import ExcelJS from 'exceljs';
import SheetPreview from './SheetPreview';

const enc = (s: string) => new TextEncoder().encode(s).buffer as ArrayBuffer;

describe('SheetPreview', () => {
  it('renders a CSV as a lettered grid with row numbers', async () => {
    render(<SheetPreview bytes={enc('Item,Qty\nPipe,12\n')} format="csv" />);
    expect(screen.getByText('Reading spreadsheet…')).toBeInTheDocument();
    const table = await screen.findByRole('table');
    expect(within(table).getByText('A')).toBeInTheDocument();
    expect(within(table).getByText('B')).toBeInTheDocument();
    expect(within(table).getByText('Pipe')).toBeInTheDocument();
    expect(within(table).getByText('12')).toBeInTheDocument();
    expect(screen.queryByRole('tablist')).not.toBeInTheDocument();
    expect(screen.getByLabelText('Sheet Sheet 1')).toBeInTheDocument();
  });

  it('says an empty CSV sheet is empty', async () => {
    render(<SheetPreview bytes={enc('')} format="csv" />);
    expect(await screen.findByText('This sheet is empty.')).toBeInTheDocument();
  });

  it('labels columns past Z as AA and warns when columns are truncated', async () => {
    const row = Array.from({ length: 61 }, (_, i) => `c${i}`).join(',');
    render(<SheetPreview bytes={enc(row)} format="csv" />);
    expect(await screen.findByText('AA')).toBeInTheDocument();
    expect(screen.getByText(/Showing the first 2,000 rows and 60 columns/)).toBeInTheDocument();
    expect(screen.queryByText('c60')).not.toBeInTheDocument();
    expect(screen.getByText('c59')).toBeInTheDocument();
  });

  it('reads xlsx workbooks with one tab per sheet', async () => {
    const wb = new ExcelJS.Workbook();
    wb.addWorksheet('Summary').addRow(['Total', 42]);
    wb.addWorksheet('Detail').addRow(['Line', 'Duct']);
    const buf = await wb.xlsx.writeBuffer();
    const bytes = (buf as unknown as Uint8Array).buffer.slice(0) as ArrayBuffer;
    render(<SheetPreview bytes={bytes} format="xlsx" />);
    const tabs = await screen.findAllByRole('tab', {}, { timeout: 5000 });
    expect(tabs.map((t) => t.textContent)).toEqual(['Summary', 'Detail']);
    expect(screen.getByText('Total')).toBeInTheDocument();
    expect(screen.getByText('42')).toBeInTheDocument();
    await userEvent.click(tabs[1]);
    expect(screen.getByText('Duct')).toBeInTheDocument();
    expect(screen.getByRole('tab', { name: 'Detail' })).toHaveAttribute('aria-selected', 'true');
  });

  it('shows a friendly error for an unreadable workbook', async () => {
    render(<SheetPreview bytes={enc('not a zip')} format="xlsx" />);
    expect(await screen.findByText('This spreadsheet could not be read. Download it to open it in Excel.', {}, { timeout: 5000 })).toBeInTheDocument();
  });
});
