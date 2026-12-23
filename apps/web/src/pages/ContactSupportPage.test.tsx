import { describe, expect, it, vi } from 'vitest';
import { render, screen } from '@testing-library/react';
import { MemoryRouter } from 'react-router-dom';
import { useAuthStore } from '../store/auth.store';
import ContactSupportPage from './ContactSupportPage';

vi.mock('../components/contact/ContactForm', () => ({
  ContactSupportBody: ({ prefill }: { prefill?: { name?: string; email?: string } }) => <div>Prefill: {prefill?.name ?? 'none'} / {prefill?.email ?? 'none'}</div>,
}));

describe('ContactSupportPage', () => {
  it('prefills the form from the signed-in user', () => {
    useAuthStore.setState({ user: { firstName: 'Muhamed', lastName: 'Alkhateeb', email: 'm@m4.test' } as never });
    render(<MemoryRouter><ContactSupportPage /></MemoryRouter>);
    expect(screen.getByRole('heading', { name: 'Contact & support' })).toBeInTheDocument();
    expect(screen.getByText('Prefill: Muhamed Alkhateeb / m@m4.test')).toBeInTheDocument();
  });

  it('leaves the name empty when the user has none', () => {
    useAuthStore.setState({ user: { firstName: '', lastName: '', email: 'x@m4.test' } as never });
    render(<MemoryRouter><ContactSupportPage /></MemoryRouter>);
    expect(screen.getByText('Prefill: none / x@m4.test')).toBeInTheDocument();
  });
});
