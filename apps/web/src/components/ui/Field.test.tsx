import { describe, it, expect, vi } from 'vitest';
import { createRef } from 'react';
import { render, screen } from '@testing-library/react';
import userEvent from '@testing-library/user-event';
import { FieldShell, Input, Textarea, SelectField } from './Field';

describe('Field', () => {
  it('FieldShell marks optional and system fields and shows nothing extra for required', () => {
    const { rerender } = render(<FieldShell id="a" label="Name"><input id="a" /></FieldShell>);
    expect(screen.getByText('Name').textContent).toBe('Name');
    rerender(<FieldShell id="a" label="Name" requirement="optional"><input id="a" /></FieldShell>);
    expect(screen.getByText('(optional)')).toBeInTheDocument();
    rerender(<FieldShell id="a" label="Name" requirement="system"><input id="a" /></FieldShell>);
    expect(screen.getByText('(auto-generated)')).toBeInTheDocument();
  });

  it('Input links its label, merges classes and shows a hint', () => {
    render(<Input label="Email" hint="Work email" className="font-mono" />);
    const input = screen.getByLabelText('Email');
    expect(input).toHaveClass('field-input', 'font-mono');
    expect(screen.getByText('Work email')).toBeInTheDocument();
    expect(input.getAttribute('aria-describedby')).toBe(`${input.id}-hint`);
    expect(input).not.toHaveAttribute('aria-invalid');
  });

  it('an error replaces the hint and wires aria-invalid', () => {
    render(<Input id="em" label="Email" hint="Work email" error="Required" />);
    const input = screen.getByLabelText('Email');
    expect(screen.getByRole('alert')).toHaveTextContent('Required');
    expect(screen.queryByText('Work email')).not.toBeInTheDocument();
    expect(input).toHaveAttribute('aria-invalid', 'true');
    expect(input).toHaveAttribute('aria-describedby', 'em-error');
  });

  it('forwards refs and props to the real input and textarea', async () => {
    const ref = createRef<HTMLInputElement>();
    const taRef = createRef<HTMLTextAreaElement>();
    const onChange = vi.fn();
    render(<><Input ref={ref} label="A" onChange={onChange} /><Textarea ref={taRef} label="Notes" error="Too short" /></>);
    expect(ref.current).toBeInstanceOf(HTMLInputElement);
    expect(taRef.current).toBeInstanceOf(HTMLTextAreaElement);
    await userEvent.type(screen.getByLabelText('A'), 'hi');
    expect(onChange).toHaveBeenCalledTimes(2);
    expect(screen.getByLabelText('Notes')).toHaveAttribute('aria-invalid', 'true');
  });

  it('SelectField renders a combobox with the label and error wiring', () => {
    const ref = createRef<HTMLButtonElement>();
    render(
      <SelectField ref={ref} id="sel" label="Type" value="b" onChange={() => {}} error="Pick one">
        <option value="a">Alpha</option>
        <option value="b">Beta</option>
      </SelectField>,
    );
    const combo = screen.getByRole('combobox');
    expect(combo).toBe(ref.current);
    expect(combo).toHaveTextContent('Beta');
    expect(combo).toHaveAttribute('aria-describedby', 'sel-error');
    expect(screen.getByRole('alert')).toHaveTextContent('Pick one');
  });
});
