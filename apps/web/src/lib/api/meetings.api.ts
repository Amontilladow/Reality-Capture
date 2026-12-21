import { apiDelete, apiGet, apiPost } from './client';

export type MeetingStatus = 'scheduled' | 'live' | 'ended' | 'cancelled';

export interface Meeting {
  id: string; projectId: string; projectName: string | null; title: string; description: string | null;
  hostId: string | null; hostName: string | null; status: MeetingStatus; joinCode: string;
  scheduledFor: string | null; startedAt: string | null; endedAt: string | null; createdAt: string;
  isStanding?: boolean; durationSeconds: number | null; participantCount: number; liveCount: number;
}
export interface MeetingParticipant { id: string; kind: 'member' | 'guest'; displayName: string; isHost: boolean; joinedAt: string | null; leftAt: string | null; removedAt: string | null }
export interface MeetingInvitation { id: string; label: string | null; expiresAt: string; revokedAt: string | null; maxUses: number | null; useCount: number; createdAt: string }
export interface MeetingDetail extends Meeting { isHost: boolean; participants: MeetingParticipant[]; invitations: MeetingInvitation[] }
export interface JoinResult { serverUrl: string; token: string; roomName: string; meetingId: string; title: string; displayName: string; isHost: boolean }
export interface InvitationCreated { id: string; token: string; path: string; expiresAt: string; label: string | null }
export interface GuestInvitationInfo { title: string; status: string; scheduledFor: string | null; expiresAt: string; available: boolean }

export const getMeetingsStatus = () => apiGet<{ configured: boolean }>('/meetings/status');
export const listMeetings = (params: { projectId?: string; status?: MeetingStatus; limit?: number } = {}) => apiGet<Meeting[]>('/meetings', { params });
export const getMeeting = (id: string) => apiGet<MeetingDetail>(`/meetings/${id}`);
export const createMeeting = (body: { projectId: string; title: string; description?: string; scheduledFor?: string }) => apiPost<Meeting>('/meetings', body);
export const openProjectRoom = (projectId: string) => apiPost<Meeting>('/meetings/project-room', { projectId });
export const findMeetingByCode = (code: string) => apiPost<{ meetingId: string }>('/meetings/join-by-code', { code });
export const joinMeeting = (id: string) => apiPost<JoinResult>(`/meetings/${id}/join`);
export const endMeeting = (id: string) => apiPost<{ id: string; status: string }>(`/meetings/${id}/end`);
export const removeMeetingParticipant = (id: string, participantId: string) => apiDelete<{ id: string; removed: boolean }>(`/meetings/${id}/participants/${participantId}`);
export const createMeetingInvitation = (id: string, body: { expiresInHours: number; label?: string; maxUses?: number }) => apiPost<InvitationCreated>(`/meetings/${id}/invitations`, body);
export const inviteMeetingMembers = (id: string, userIds: string[]) => apiPost<{ invited: number; skippedUserIds: string[] }>(`/meetings/${id}/invite-members`, { userIds });
export const revokeMeetingInvitation = (id: string, invitationId: string) => apiDelete<{ id: string; revoked: boolean }>(`/meetings/${id}/invitations/${invitationId}`);

export const getGuestInvitation = (token: string) => apiGet<GuestInvitationInfo>(`/public/meetings/${token}`);
export const guestJoinMeeting = (token: string, displayName: string) => apiPost<JoinResult>(`/public/meetings/${token}/join`, { displayName });

// The address a guest opens, built from this site's own origin.
export const guestMeetingUrl = (token: string) => `${window.location.origin}/m/${token}`;

export function formatDuration(seconds: number | null): string {
  if (seconds === null) return '';
  const h = Math.floor(seconds / 3600);
  const m = Math.floor((seconds % 3600) / 60);
  if (h > 0) return `${h} h ${m} min`;
  return m > 0 ? `${m} min` : '< 1 min';
}
