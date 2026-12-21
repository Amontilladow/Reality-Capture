import { describe, it, expect, vi, beforeEach } from 'vitest';
import { render, screen, fireEvent, within } from '@testing-library/react';
import { useState } from 'react';
import { DataGrid, type DataGridColumn } from './DataGrid';
import { compareValues, csvCell, toCsv } from '../../lib/data-grid';

interface Doc { id: string; number: string; title: string; rev: number | null; owner?: string }

const DOCS: Doc[] = [
  { id: 'a', number: 'DR-10', title: 'Ground floor plan', rev: 2, owner: 'Sara' },
  { id: 'b', number: 'DR-2', title: 'Roof plan', rev: null, owner: 'Ali' },
  { id: 'c', number: 'DR-1', title: 'Basement plan', rev: 5 },
];

const COLUMNS: DataGridColumn<Doc>[] = [
  { id: 'number', header: 'Number', hideable: false, value: (d) => d.number },
  { id: 'title', header: 'Title', value: (d) => d.title },
  { id: 'rev', header: 'Rev', value: (d) => d.rev, align: 'right' },
  { id: 'owner', header: 'Owner', value: (d) => d.owner, defaultHidden: true },
  { id: 'action', header: 'Action', interactive: true, cell: (d) => <button type="button">Remind {d.number}</button> },
];

function numbersInTable() {
  const table = screen.getByRole('table', { name: 'Documents' });
  return within(table).getAllByRole('row').slice(1).map((r) => within(r).getAllByRole('cell')[0].textContent);
}

function Harness(props: Partial<React.ComponentProps<typeof DataGrid<Doc>>> & { withSelection?: boolean }) {
  const [selected, setSelected] = useState<Set<string>>(new Set());
  return (
    <DataGrid<Doc>
      id="test-grid"
      label="Documents"
      rows={DOCS}
      columns={COLUMNS}
      getRowId={(d) => d.id}
      selection={props.withSelection ? { selectedIds: selected, onChange: setSelected } : undefined}
      {...props}
    />
  );
}

beforeEach(() => localStorage.clear());

describe('data grid helpers', () => {
  it('sorts numbers as numbers and text in natural order, empty last', () => {
    expect(['DR-10', 'DR-2', 'DR-1'].sort(compareValues)).toEqual(['DR-1', 'DR-2', 'DR-10']);
    expect([10, 2, 33].sort(compareValues)).toEqual([2, 10, 33]);
    expect(['b', '', 'a', null].sort(compareValues)).toEqual(['a', 'b', '', null]);
  });

  it('quotes CSV cells and defuses spreadsheet formulas', () => {
    expect(csvCell('plain')).toBe('plain');
    expect(csvCell('a, b')).toBe('"a, b"');
    expect(csvCell('say "hi"')).toBe('"say ""hi"""');
    expect(csvCell('=SUM(A1)')).toBe("'=SUM(A1)");
    expect(csvCell('-2')).toBe("'-2");
    expect(csvCell(null)).toBe('');
    expect(csvCell(3)).toBe('3');
    expect(toCsv(['No', 'Title'], [['DR-1', 'Plan, level 1']])).toBe('No,Title\r\nDR-1,"Plan, level 1"');
  });
});

describe('DataGrid', () => {
  it('sorts by a column: A to Z, Z to A, then back to the original order', () => {
    render(<Harness />);
    expect(numbersInTable()).toEqual(['DR-10', 'DR-2', 'DR-1']);
    const sortButton = screen.getByRole('button', { name: /Number/ });
    fireEvent.click(sortButton);
    expect(numbersInTable()).toEqual(['DR-1', 'DR-2', 'DR-10']);
    expect(screen.getByRole('columnheader', { name: /Number/ })).toHaveAttribute('aria-sort', 'ascending');
    fireEvent.click(sortButton);
    expect(numbersInTable()).toEqual(['DR-10', 'DR-2', 'DR-1']);
    expect(screen.getByRole('columnheader', { name: /Number/ })).toHaveAttribute('aria-sort', 'descending');
    fireEvent.click(sortButton);
    expect(numbersInTable()).toEqual(['DR-10', 'DR-2', 'DR-1']);
    expect(screen.getByRole('columnheader', { name: /Number/ })).toHaveAttribute('aria-sort', 'none');
  });

  it('keeps empty values at the bottom whichever way a column sorts', () => {
    render(<Harness />);
    const rev = screen.getByRole('button', { name: /Rev/ });
    fireEvent.click(rev);
    expect(numbersInTable()).toEqual(['DR-10', 'DR-1', 'DR-2']);
    fireEvent.click(rev);
    expect(numbersInTable()).toEqual(['DR-1', 'DR-10', 'DR-2']);
  });

  it('searches the rows it was given', () => {
    render(<Harness />);
    fireEvent.change(screen.getByPlaceholderText('Search these rows…'), { target: { value: 'roof' } });
    expect(numbersInTable()).toEqual(['DR-2']);
    expect(screen.getByText('1 of 3 rows on this page match')).toBeInTheDocument();
    fireEvent.change(screen.getByPlaceholderText('Search these rows…'), { target: { value: 'nothing like this' } });
    expect(screen.getByText('No rows on this page match your search.')).toBeInTheDocument();
  });

  it('hands search to the page when the page searches the whole register', () => {
    const onChange = vi.fn();
    render(<Harness search={{ value: 'roof', onChange, placeholder: 'Search drawings' }} />);
    // The rows are not filtered on the page: the server already did that.
    expect(numbersInTable()).toHaveLength(3);
    fireEvent.change(screen.getByPlaceholderText('Search drawings'), { target: { value: 'basement' } });
    expect(onChange).toHaveBeenCalledWith('basement');
  });

  it('shows and hides columns, starting from the defaults, and remembers the choice', () => {
    const { unmount } = render(<Harness />);
    expect(screen.queryByRole('columnheader', { name: /Owner/ })).toBeNull();
    fireEvent.click(screen.getByRole('button', { name: /Columns/ }));
    const picker = screen.getByRole('group', { name: 'Show or hide columns' });
    // The number column can't be hidden, so it isn't offered.
    expect(within(picker).queryByLabelText('Number')).toBeNull();
    fireEvent.click(within(picker).getByLabelText('Owner'));
    fireEvent.click(within(picker).getByLabelText('Title'));
    expect(screen.getByRole('columnheader', { name: /Owner/ })).toBeInTheDocument();
    expect(screen.queryByRole('columnheader', { name: /Title/ })).toBeNull();
    unmount();

    render(<Harness />);
    expect(screen.getByRole('columnheader', { name: /Owner/ })).toBeInTheDocument();
    expect(screen.queryByRole('columnheader', { name: /Title/ })).toBeNull();
    fireEvent.click(screen.getByRole('button', { name: /Columns/ }));
    fireEvent.click(screen.getByRole('button', { name: 'Reset columns' }));
    expect(screen.queryByRole('columnheader', { name: /Owner/ })).toBeNull();
    expect(screen.getByRole('columnheader', { name: /Title/ })).toBeInTheDocument();
  });

  it('resizes a column from the keyboard', () => {
    render(<Harness />);
    const handle = screen.getByRole('separator', { name: 'Resize Title column' });
    const col = () => screen.getByRole('table', { name: 'Documents' }).querySelectorAll('col')[1] as HTMLElement;
    const before = parseInt(col().style.width, 10);
    fireEvent.keyDown(handle, { key: 'ArrowRight' });
    expect(parseInt(col().style.width, 10)).toBe(before + 16);
    fireEvent.keyDown(handle, { key: 'ArrowLeft' });
    fireEvent.keyDown(handle, { key: 'ArrowLeft' });
    expect(parseInt(col().style.width, 10)).toBe(before - 16);
  });

  it('opens a row on click or Enter, but not from a cell with its own controls', () => {
    const onRowClick = vi.fn();
    render(<Harness onRowClick={onRowClick} />);
    fireEvent.click(screen.getByText('Roof plan'));
    expect(onRowClick).toHaveBeenLastCalledWith(DOCS[1]);
    fireEvent.click(screen.getByRole('button', { name: 'Remind DR-1' }));
    expect(onRowClick).toHaveBeenCalledTimes(1);
    const row = screen.getByText('Basement plan').closest('tr')!;
    fireEvent.keyDown(row, { key: 'Enter' });
    expect(onRowClick).toHaveBeenLastCalledWith(DOCS[2]);
  });

  it('selects rows one by one or all at once, and counts them for export', () => {
    render(<Harness withSelection />);
    const all = screen.getByRole('checkbox', { name: 'Select all rows shown' });
    fireEvent.click(screen.getAllByRole('checkbox', { name: /Select row/ })[0]);
    expect((all as HTMLInputElement).indeterminate).toBe(true);
    expect(screen.getByRole('button', { name: 'Export 1 selected' })).toBeInTheDocument();
    fireEvent.click(all);
    expect(screen.getByRole('button', { name: 'Export 3 selected' })).toBeInTheDocument();
    fireEvent.click(all);
    expect(screen.getByRole('button', { name: 'Export CSV' })).toBeInTheDocument();
  });

  it('marks flagged rows', () => {
    render(<Harness rowFlagged={(d) => d.rev === null} />);
    expect(screen.getByText('Roof plan').closest('tr')).toHaveClass('is-flagged');
    expect(screen.getByText('Basement plan').closest('tr')).not.toHaveClass('is-flagged');
  });

  it('gives phones their register rows, sorted from the Sort picker', () => {
    render(
      <Harness
        mobileRow={(d) => <li data-testid="phone-row">{d.number}</li>}
      />,
    );
    const phoneNumbers = () => screen.getAllByTestId('phone-row').map((li) => li.textContent);
    expect(phoneNumbers()).toEqual(['DR-10', 'DR-2', 'DR-1']);
    fireEvent.click(screen.getByRole('combobox', { name: 'Sort by' }));
    fireEvent.click(screen.getByRole('option', { name: 'Sort: Number' }));
    expect(phoneNumbers()).toEqual(['DR-1', 'DR-2', 'DR-10']);
    fireEvent.click(screen.getByRole('button', { name: /switch to descending/ }));
    expect(phoneNumbers()).toEqual(['DR-10', 'DR-2', 'DR-1']);
  });

  it('exports the visible columns of the rows shown as CSV', () => {
    const createObjectURL = vi.fn<(blob: Blob) => string>(() => 'blob:x');
    const revokeObjectURL = vi.fn();
    Object.assign(URL, { createObjectURL, revokeObjectURL });
    const click = vi.spyOn(HTMLAnchorElement.prototype, 'click').mockImplementation(() => {});
    render(<Harness exportFileName="YBV rfis" />);
    fireEvent.click(screen.getByRole('button', { name: 'Export CSV' }));
    expect(click).toHaveBeenCalled();
    const blob = createObjectURL.mock.calls[0][0];
    return blob.text().then((text) => {
      // Owner starts hidden and Action has no plain value, so neither is exported.
      expect(text.replace('\uFEFF', '')).toBe('Number,Title,Rev\r\nDR-10,Ground floor plan,2\r\nDR-2,Roof plan,\r\nDR-1,Basement plan,5');
      click.mockRestore();
    });
  });
});
