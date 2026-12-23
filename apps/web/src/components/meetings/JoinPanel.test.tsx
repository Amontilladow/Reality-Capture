import { beforeEach, describe, expect, it, vi } from 'vitest';
import { render, screen } from '@testing-library/react';
import userEvent from '@testing-library/user-event';
import { JoinPanel } from './JoinPanel';
import type { JoinResult } from '../../lib/api/meetings.api';

vi.mock('./MeetingRoom', () => ({
  default: ({ serverUrl, token, audio, video, onError, onDisconnected }: {
    serverUrl: string; token: string; audio: boolean; video: boolean; onError: (m: string) => void; onDisconnected: () => void;
  }) => (
    <div>
      Room {serverUrl} {token} audio={String(audio)} video={String(video)}
      <button onClick={() => onError('Camera failed')}>Fail camera</button>
      <button onClick={onDisconnected}>Leave room</button>
    </div>
  ),
}));

const join = { serverUrl: 'wss://lk.test', token: 'tok', displayName: 'Moe' } as JoinResult;

beforeEach(() => vi.clearAllMocks());

describe('JoinPanel', () => {
  it('joins with the chosen devices and shows the room header', async () => {
    const onJoin = vi.fn().mockResolvedValue(join);
    const user = userEvent.setup();
    render(<JoinPanel title="YBV weekly" onJoin={onJoin} headerExtra={(j) => <span>Extra for {j.displayName}</span>}><p>Lobby text</p></JoinPanel>);
    expect(screen.getByText('Lobby text')).toBeInTheDocument();
    expect(screen.getByLabelText('Microphone on')).toBeChecked();
    expect(screen.getByLabelText('Camera on')).not.toBeChecked();
    await user.click(screen.getByLabelText('Camera on'));
    await user.click(screen.getByLabelText('Microphone on'));
    await user.click(screen.getByRole('button', { name: 'Join meeting' }));
    expect(await screen.findByText(/Room wss:\/\/lk.test tok audio=false video=true/)).toBeInTheDocument();
    expect(screen.getByText('Joined as Moe')).toBeInTheDocument();
    expect(screen.getByText('Extra for Moe')).toBeInTheDocument();
  });

  it('shows room errors and returns to the lobby when the room disconnects', async () => {
    const onLeft = vi.fn();
    const user = userEvent.setup();
    render(<JoinPanel title="YBV weekly" onJoin={vi.fn().mockResolvedValue(join)} onLeft={onLeft} joinLabel="Join as guest" />);
    await user.click(screen.getByRole('button', { name: 'Join as guest' }));
    await user.click(await screen.findByRole('button', { name: 'Fail camera' }));
    expect(screen.getByRole('alert')).toHaveTextContent('Camera failed');
    await user.click(screen.getByRole('button', { name: 'Leave room' }));
    expect(onLeft).toHaveBeenCalled();
    expect(screen.getByRole('button', { name: 'Join as guest' })).toBeInTheDocument();
  });

  it('shows join failures and disables joining while the parent is joining', async () => {
    const user = userEvent.setup();
    const { rerender } = render(<JoinPanel title="T" onJoin={vi.fn().mockRejectedValue(new Error('Meeting has ended'))} />);
    await user.click(screen.getByRole('button', { name: 'Join meeting' }));
    expect(await screen.findByRole('alert')).toHaveTextContent('Meeting has ended');
    rerender(<JoinPanel title="T" onJoin={vi.fn()} joining error="Link expired" />);
    expect(screen.getByRole('button', { name: 'Join meeting' })).toBeDisabled();
  });
});
