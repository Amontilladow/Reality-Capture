import { apiGet } from './client';

// Navigation hint only. The server re-checks the caller on every owner-only request, so a wrong answer here can
// never grant access; it only decides which menu entries are drawn.
export const getPlatformOwnerStatus = () => apiGet<{ isOwner: boolean; engineeringToolsPublic: boolean; realityCapture?: boolean }>('/platform-owner/me');
