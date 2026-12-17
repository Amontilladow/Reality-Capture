import { describe, it, expect, vi, beforeEach } from 'vitest';
import { render, screen, fireEvent, waitFor } from '@testing-library/react';
import { ContactForm } from './ContactForm';
import * as api from '../../lib/api/client';

describe('ContactForm', () => {
  beforeEach(() => vi.restoreAllMocks());

  function fill() {
    fireEvent.change(screen.getByLabelText(/Full name/), { target: { value: 'Sara Ahmed' } });
    fireEvent.change(screen.getByLabelText(/Company name/), { target: { value: 'Gulf Builders' } });
    fireEvent.change(screen.getByLabelText(/^Email/), { target: { value: 'sara@example.com' } });
    fireEvent.change(screen.getByLabelText(/Contact number/), { target: { value: '+971 50 123 4567' } });
    fireEvent.change(screen.getByLabelText(/Your question/), { target: { value: 'Can we get a demo?' } });
  }

  it('posts the request with WhatsApp omitted when it matches the phone, then thanks the user', async () => {
    const post = vi.spyOn(api, 'apiPost').mockResolvedValue(undefined);
    render(<ContactForm source="landing" />);
    fill();
    fireEvent.submit(screen.getByRole('button', { name: 'Send message' }).closest('form')!);
    await waitFor(() => expect(screen.getByRole('status')).toHaveTextContent('Thank you'));
    const [url, body] = post.mock.calls[0] as [string, Record<string, unknown>];
    expect(url).toBe('/contact');
    expect(body).toMatchObject({ name: 'Sara Ahmed', company: 'Gulf Builders', email: 'sara@example.com', phone: '+971 50 123 4567', source: 'landing' });
    expect(body).not.toHaveProperty('whatsapp');
    expect(body).not.toHaveProperty('website');
    expect(typeof body.elapsedMs).toBe('number');
  });

  it('sends a separate WhatsApp number when the box is unticked', async () => {
    const post = vi.spyOn(api, 'apiPost').mockResolvedValue(undefined);
    render(<ContactForm source="app" />);
    fill();
    fireEvent.click(screen.getByLabelText('Same as contact number'));
    fireEvent.change(screen.getByLabelText('WhatsApp number'), { target: { value: '+971 55 000 1111' } });
    fireEvent.submit(screen.getByRole('button', { name: 'Send message' }).closest('form')!);
    await waitFor(() => expect(post).toHaveBeenCalled());
    expect(post.mock.calls[0][1]).toMatchObject({ whatsapp: '+971 55 000 1111', source: 'app' });
  });

  it('shows the error and keeps the form when sending fails', async () => {
    vi.spyOn(api, 'apiPost').mockRejectedValue(new Error('Please email mail@m4os.com directly.'));
    render(<ContactForm source="landing" prefill={{ name: 'Moe', email: 'moe@example.com' }} />);
    expect(screen.getByLabelText(/Full name/)).toHaveValue('Moe');
    fill();
    fireEvent.submit(screen.getByRole('button', { name: 'Send message' }).closest('form')!);
    await waitFor(() => expect(screen.getByRole('alert')).toHaveTextContent('mail@m4os.com'));
    expect(screen.getByRole('button', { name: 'Send message' })).toBeEnabled();
  });
});
