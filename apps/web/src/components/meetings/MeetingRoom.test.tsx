import { describe, expect, it, vi } from 'vitest';
import { render, screen } from '@testing-library/react';
import type { ReactNode } from 'react';
import MeetingRoom from './MeetingRoom';

const captured = vi.hoisted(() => ({ props: {} as Record<string, unknown> }));
vi.mock('@livekit/components-react', () => ({
  LiveKitRoom: (props: Record<string, unknown> & { children: ReactNode }) => { captured.props = props; return <div data-testid="room">{props.children}</div>; },
  VideoConference: () => <div>Video conference</div>,
  RoomAudioRenderer: () => <div>Audio renderer</div>,
}));
vi.mock('@livekit/components-styles', () => ({}));
vi.mock('./meetings.css', () => ({}));

describe('MeetingRoom', () => {
  it('connects LiveKit with the token and chosen devices', () => {
    const onDisconnected = vi.fn();
    render(<MeetingRoom serverUrl="wss://lk.test" token="tok" audio video={false} onDisconnected={onDisconnected} onError={vi.fn()} />);
    expect(screen.getByText('Video conference')).toBeInTheDocument();
    expect(screen.getByText('Audio renderer')).toBeInTheDocument();
    expect(captured.props).toMatchObject({ serverUrl: 'wss://lk.test', token: 'tok', connect: true, audio: true, video: false, onDisconnected });
  });

  it('turns room and device failures into plain messages', () => {
    const onError = vi.fn();
    render(<MeetingRoom serverUrl="s" token="t" audio video onDisconnected={vi.fn()} onError={onError} />);
    (captured.props.onError as (e: Error) => void)(new Error('Token expired'));
    expect(onError).toHaveBeenLastCalledWith('Token expired');
    const onMediaDeviceFailure = captured.props.onMediaDeviceFailure as (f?: string) => void;
    onMediaDeviceFailure('VideoCapture');
    expect(onError).toHaveBeenLastCalledWith('The camera could not be started. Check the browser permission.');
    onMediaDeviceFailure('PermissionDenied');
    expect(onError).toHaveBeenLastCalledWith('The microphone could not be started. Check the browser permission.');
    onMediaDeviceFailure(undefined);
    expect(onError).toHaveBeenLastCalledWith('The camera or microphone could not be started.');
  });
});
