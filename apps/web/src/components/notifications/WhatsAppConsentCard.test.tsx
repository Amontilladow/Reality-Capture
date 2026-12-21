import { describe, expect, it, vi, beforeEach } from 'vitest';
import { render, screen, waitFor } from '@testing-library/react';
import userEvent from '@testing-library/user-event';
import { QueryClient, QueryClientProvider } from '@tanstack/react-query';
import { WhatsAppConsentCard } from './WhatsAppConsentCard';

const api = vi.hoisted(() => ({ getWhatsAppConsent: vi.fn(), setWhatsAppConsent: vi.fn() }));
vi.mock('../../lib/api/notifications.api', () => api);

const wrap = () => render(<QueryClientProvider client={new QueryClient({ defaultOptions: { queries: { retry: false } } })}><WhatsAppConsentCard /></QueryClientProvider>);
const state = (o = {}) => ({ optedIn: false, phone: null, consentedAt: null, consentSource: null, optedOutAt: null, consentTextVersion: null, ...o });

describe('WhatsAppConsentCard', () => {
  beforeEach(() => { api.getWhatsAppConsent.mockReset(); api.setWhatsAppConsent.mockReset(); });

  it('states that in-app notifications cannot be switched off and offers no control for them', async () => {
    api.getWhatsAppConsent.mockResolvedValue(state());
    wrap();
    expect(await screen.findByText(/always on for your projects/i)).toBeTruthy();
    expect(screen.queryByRole('checkbox')).toBeNull();
  });

  it('opts in only with an explicit number and submits it', async () => {
    api.getWhatsAppConsent.mockResolvedValue(state());
    api.setWhatsAppConsent.mockResolvedValue(state({ optedIn: true, phone: '971501234567' }));
    wrap();
    const button = await screen.findByRole('button', { name: /opt in/i });
    expect((button as HTMLButtonElement).disabled).toBe(true);
    await userEvent.type(screen.getByLabelText(/number with country code/i), '+971 50 123 4567');
    await userEvent.click(button);
    await waitFor(() => expect(api.setWhatsAppConsent).toHaveBeenCalled());
    expect(api.setWhatsAppConsent.mock.calls[0][0]).toEqual({ optIn: true, phone: '+971 50 123 4567' });
  });

  it('shows the opted-in number and lets the user stop', async () => {
    api.getWhatsAppConsent.mockResolvedValue(state({ optedIn: true, phone: '971501234567', consentedAt: '2026-12-01T00:00:00Z' }));
    api.setWhatsAppConsent.mockResolvedValue(state({ optedOutAt: '2026-12-05T00:00:00Z' }));
    wrap();
    await userEvent.click(await screen.findByRole('button', { name: /stop whatsapp/i }));
    await waitFor(() => expect(api.setWhatsAppConsent).toHaveBeenCalled());
    expect(api.setWhatsAppConsent.mock.calls[0][0]).toEqual({ optIn: false });
  });

  it('surfaces a validation error from the server', async () => {
    api.getWhatsAppConsent.mockResolvedValue(state());
    api.setWhatsAppConsent.mockRejectedValue(new Error('Enter the number with its country code'));
    wrap();
    await userEvent.type(await screen.findByLabelText(/number with country code/i), '0501234567');
    await userEvent.click(screen.getByRole('button', { name: /opt in/i }));
    expect((await screen.findByRole('alert')).textContent).toMatch(/country code/);
  });
});
