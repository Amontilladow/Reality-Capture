import { LiveKitRoom, RoomAudioRenderer, VideoConference } from '@livekit/components-react';
import '@livekit/components-styles';
import './meetings.css';

// The video room itself. This file is only ever loaded through React.lazy, so the LiveKit client (a large bundle)
// is fetched when someone actually joins a meeting and never weighs on the rest of the app.
// Camera, microphone, screen sharing, the participant list and chat all come from LiveKit's own VideoConference
// component; M4OS adds the token, the page around it and the colours.
export default function MeetingRoom({ serverUrl, token, audio, video, onDisconnected, onError }: {
  serverUrl: string; token: string; audio: boolean; video: boolean; onDisconnected: () => void; onError: (message: string) => void;
}) {
  return (
    <LiveKitRoom
      className="m4os-room"
      data-lk-theme="default"
      serverUrl={serverUrl}
      token={token}
      connect
      audio={audio}
      video={video}
      onDisconnected={onDisconnected}
      onError={(e) => onError(e.message)}
      onMediaDeviceFailure={(failure) => onError(failure === undefined ? 'The camera or microphone could not be started.' : `The ${String(failure).toLowerCase().includes('video') ? 'camera' : 'microphone'} could not be started. Check the browser permission.`)}
    >
      <VideoConference />
      <RoomAudioRenderer />
    </LiveKitRoom>
  );
}
