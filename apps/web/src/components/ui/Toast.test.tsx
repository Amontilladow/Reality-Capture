import { beforeEach, describe, expect, it } from 'vitest';
import { act, fireEvent, render, screen, waitFor } from '@testing-library/react';
import { ToastViewport } from './Toast';
import { showToast, useToastStore } from '../../store/toast.store';

describe('ToastViewport', () => {
  beforeEach(() => useToastStore.setState({ items: [] }));

  it('shows a message and removes it on click, after its exit animation', async () => {
    render(<ToastViewport />);
    act(() => showToast('Saved', 'success'));
    expect(screen.getByRole('status')).toHaveTextContent('Saved');
    fireEvent.click(screen.getByRole('status'));
    await waitFor(() => expect(screen.queryByRole('status')).not.toBeInTheDocument());
  });
});
