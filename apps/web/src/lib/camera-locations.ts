import type { CameraLocation } from '@engineeringos/types';

/** "Tower A · Level 3 · Lobby"; a pin on a plan with no floor shows the plan instead. */
export function cameraLocationLabel(l: CameraLocation): string {
  const place = l.levelName ? [l.buildingName, l.levelName] : [l.drawingTitle];
  return [...place, l.name || 'Unnamed location'].filter(Boolean).join(' · ');
}

/** Why a capture has no place yet, in the words shown to the user. */
export function unassignedReason(c: { origin?: string }): string {
  return c.origin && c.origin !== 'site'
    ? 'Added as evidence on a record; no camera location was chosen.'
    : 'Uploaded without choosing a camera location.';
}
