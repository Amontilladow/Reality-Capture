import { describe, it, expect, vi } from 'vitest';
import { render, screen, fireEvent } from '@testing-library/react';
import { RegisterList, RegisterRow, middleEllipsis, registerDate, shortStatusCode } from './Register';

describe('register helpers', () => {
  it('keeps both ends of a long document number', () => {
    const n = 'YBV-M4C-ZZ-B01-DR-ME-000123';
    expect(middleEllipsis(n, 30)).toBe(n);
    const long = 'YBV-M4C-ZZ-B01-L03-DR-ME-SHOP-000123';
    const short = middleEllipsis(long, 20);
    expect(short).toHaveLength(20);
    expect(short.startsWith('YBV-M4C')).toBe(true);
    expect(short.endsWith('000123')).toBe(true);
  });

  it('turns status labels into short codes', () => {
    expect(shortStatusCode('Code B – Approved with comments')).toBe('B');
    expect(shortStatusCode('Open')).toBe('Open');
    expect(shortStatusCode('Closed')).toBe('Closed');
    expect(shortStatusCode('Answered')).toBe('ANS');
    expect(shortStatusCode('Submitted')).toBe('SUB');
    expect(shortStatusCode('Under review')).toBe('UR');
    expect(shortStatusCode('Revise and resubmit')).toBe('RR');
    expect(shortStatusCode('Pending confirmation')).toBe('PC');
  });

  it('gives a short date, with the year only when it is not this year', () => {
    const thisYear = new Date().getFullYear();
    expect(registerDate(`${thisYear}-03-04T10:00:00Z`)).not.toMatch(String(thisYear));
    expect(registerDate('2019-03-04T10:00:00Z')).toMatch('2019');
    expect(registerDate(null)).toBe('');
  });
});

describe('RegisterRow', () => {
  it('is one tappable row with the code, number, title and date, and a separate checkbox', () => {
    const onOpen = vi.fn();
    const onToggle = vi.fn();
    render(
      <RegisterList label="Drawings">
        <RegisterRow
          code="B" codeLabel="Code B – Approved with comments" tone="warning"
          number="YBV-DR-ME-0001" title="Ground floor drainage" meta={{ top: 'Rev 03', bottom: '19 Dec' }}
          onOpen={onOpen} selection={{ checked: false, label: 'Select YBV-DR-ME-0001', onToggle }}
        />
      </RegisterList>,
    );
    const row = screen.getByRole('button', { name: /Code B – Approved with comments/ });
    expect(row).toHaveTextContent('YBV-DR-ME-0001');
    expect(row).toHaveTextContent('Ground floor drainage');
    expect(row).toHaveTextContent('Rev 03');
    fireEvent.click(row);
    expect(onOpen).toHaveBeenCalled();
    fireEvent.click(screen.getByRole('checkbox', { name: 'Select YBV-DR-ME-0001' }));
    expect(onToggle).toHaveBeenCalled();
    expect(onOpen).toHaveBeenCalledTimes(1);
  });

  it('shows a long drawing number and title in full', () => {
    const number = 'SGR-ATK-ARC-DWG-B02-RF-0301-PART-A';
    const title = 'Roof plan and waterproofing details at the podium slab joint, sheet 2 of 3';
    render(
      <RegisterList label="Drawings">
        <RegisterRow code="A" codeLabel="Code A – Approved" number={number} title={title} onOpen={() => {}} />
      </RegisterList>,
    );
    expect(screen.getByText(number)).not.toHaveClass('truncate');
    expect(screen.getByText(title)).not.toHaveClass('truncate');
  });
});
