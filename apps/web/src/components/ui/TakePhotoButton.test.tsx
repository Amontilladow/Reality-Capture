import { describe, it, expect, vi, afterEach } from 'vitest';
import { render, screen, fireEvent } from '@testing-library/react';
import userEvent from '@testing-library/user-event';
import { TakePhotoButton } from './TakePhotoButton';

function mockPointer(coarse: boolean) {
  vi.stubGlobal('matchMedia', (q: string) => ({ matches: q === '(pointer: coarse)' ? coarse : false, addEventListener: vi.fn(), removeEventListener: vi.fn() }));
}

afterEach(() => vi.unstubAllGlobals());

describe('TakePhotoButton', () => {
  it('on a phone, opens the camera input and passes the photo on', async () => {
    mockPointer(true);
    const onPhoto = vi.fn();
    const { container } = render(<TakePhotoButton onPhoto={onPhoto} />);
    const input = container.querySelector('input[type="file"]') as HTMLInputElement;
    expect(input).toHaveAttribute('capture', 'environment');
    const click = vi.spyOn(input, 'click');
    await userEvent.setup().click(screen.getByRole('button', { name: 'Take photo' }));
    expect(click).toHaveBeenCalled();
    const file = new File(['x'], 'shot.jpg', { type: 'image/jpeg' });
    fireEvent.change(input, { target: { files: [file] } });
    expect(onPhoto).toHaveBeenCalledWith(file);
    expect(screen.queryByRole('dialog')).toBeNull();
  });

  it('on a computer, opens the webcam window and explains when no camera API exists', async () => {
    mockPointer(false);
    vi.stubGlobal('navigator', { ...navigator, mediaDevices: undefined });
    render(<TakePhotoButton onPhoto={vi.fn()} />);
    await userEvent.setup().click(screen.getByRole('button', { name: 'Take photo' }));
    expect(screen.getByRole('dialog')).toBeInTheDocument();
    expect(screen.getByText(/cannot open a camera/)).toBeInTheDocument();
  });
});
