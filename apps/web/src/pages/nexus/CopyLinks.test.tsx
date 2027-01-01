import { QueryClient, QueryClientProvider } from '@tanstack/react-query';
import { act, fireEvent, render, screen } from '@testing-library/react';
import { describe, expect, it, vi } from 'vitest';
import CopyLinks from './CopyLinks';
import { nexus } from '../../lib/api/nexus.api';

const source = { id: 'a', name: 'Villa 01', label: 'Villa 01' } as never;
const counts = { activityLinks: 3, boqLinks: 2, unmatchedElements: 0, mixedTypes: 0, missing: [], applied: false };

describe('CopyLinks', () => {
  it('drops a preview that arrives after the form has changed', async () => {
    let answer!: (r: typeof counts) => void;
    vi.spyOn(nexus, 'copyLinks').mockReturnValue(new Promise((resolve) => { answer = resolve; }));
    render(<QueryClientProvider client={new QueryClient()}><CopyLinks projectId="p" modelId="m" sources={[source]} /></QueryClientProvider>);
    fireEvent.change(screen.getByLabelText('Copy from'), { target: { value: 'a' } });
    fireEvent.click(screen.getByRole('button', { name: 'Preview' }));
    await act(async () => {});
    fireEvent.change(screen.getByPlaceholderText('B01'), { target: { value: 'B01' } });
    await act(async () => { answer(counts); });
    expect(screen.queryByRole('button', { name: 'Copy links' })).toBeNull();
  });
});
