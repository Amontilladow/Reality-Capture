import type { ProjectPhase } from '@engineeringos/types';

// Route parameter lists, kept apart from RootNavigator so screens can type
// their props without importing the navigator that imports them.
export type ProjectsStackParamList = {
  ProjectsList: undefined;
  ProjectDetail: { projectId: string; projectName: string };
  CaptureSession: { projectId: string; projectName: string; locationId?: string; locationLabel?: string };
  Camera: {
    projectId: string;
    captureType: 'photo_360' | 'photo_standard' | 'video';
    locationId?: string;
    phase?: ProjectPhase | null;
    title?: string | null;
    description?: string | null;
  };
  Viewer360: { projectId: string; locationId: string };
};

export type HistoryStackParamList = {
  History: undefined;
};

export type SyncStackParamList = {
  Sync: undefined;
};

export type NotificationsStackParamList = {
  Notifications: undefined;
  IssueDetail: { projectId: string; issueId: string };
  RecordWeb: { path: string };
};

export type ProfileStackParamList = {
  Profile: undefined;
};
