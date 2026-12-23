import { describe, expect, it } from 'vitest';
import { render, screen } from '@testing-library/react';
import { SettingsLayout, SettingsSection, SettingsStatus } from './Settings';

describe('Settings layout', () => {
  it('renders an intro and sections with description, aside and footer', () => {
    render(
      <SettingsLayout intro="Manage your company.">
        <SettingsSection title="Webhooks" description="Signed POSTs." aside={<span>Beta</span>} footer={<button>Save</button>}>
          <input aria-label="URL" />
        </SettingsSection>
        <SettingsSection title="Plain">content</SettingsSection>
      </SettingsLayout>,
    );
    expect(screen.getByText('Manage your company.')).toBeInTheDocument();
    const section = screen.getByRole('heading', { name: 'Webhooks' }).closest('section')!;
    expect(section).toHaveTextContent('Signed POSTs.');
    expect(section).toHaveTextContent('Beta');
    expect(screen.getByRole('button', { name: 'Save' })).toBeInTheDocument();
    expect(screen.getByLabelText('URL')).toBeInTheDocument();
    expect(screen.getByRole('heading', { name: 'Plain' }).closest('section')!.querySelector('.border-t')).toBeNull();
  });

  it('renders a status row with label, value, detail and badge', () => {
    render(<SettingsStatus label="Tenant" value="m4.onmicrosoft.com" detail="Last sync today" badge={<span>OK</span>} />);
    expect(screen.getByText('Tenant')).toBeInTheDocument();
    expect(screen.getByText('m4.onmicrosoft.com')).toBeInTheDocument();
    expect(screen.getByText('Last sync today')).toBeInTheDocument();
    expect(screen.getByText('OK')).toBeInTheDocument();
  });
});
