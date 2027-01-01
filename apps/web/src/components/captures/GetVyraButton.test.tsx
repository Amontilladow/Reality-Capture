import { existsSync, readFileSync } from 'node:fs';
import { describe, expect, it, vi } from 'vitest';
import { render, screen, fireEvent } from '@testing-library/react';
import { GetVyraButton } from './GetVyraButton';
import { VYRA_APP } from '../../lib/vyra-app';

describe('GetVyraButton', () => {
  it('offers the APK that the site actually serves', () => {
    render(<GetVyraButton />);
    fireEvent.click(screen.getByRole('button', { name: 'Get VYRA 360° app' }));
    expect(screen.getByRole('link', { name: 'Download for Android' })).toHaveAttribute('href', VYRA_APP.url);
    expect(existsSync(`public${VYRA_APP.url}`)).toBe(true);
    expect(readFileSync('../../mobile/vyra/app/build.gradle.kts', 'utf8')).toContain(`?: "${VYRA_APP.version}"`);
  });

  it('tells a non-Android visitor that it does not run on iPhone', () => {
    vi.spyOn(navigator, 'userAgent', 'get').mockReturnValue('Mozilla/5.0 (iPhone; CPU iPhone OS 18_0 like Mac OS X)');
    render(<GetVyraButton />);
    fireEvent.click(screen.getByRole('button', { name: 'Get VYRA 360° app' }));
    expect(screen.getByText(/does not run on iPhone/)).toBeInTheDocument();
    vi.restoreAllMocks();
  });
});
