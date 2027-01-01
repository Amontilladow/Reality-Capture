/** Phones and tablets: a finger, not a mouse, so a file input can open the camera. */
export function isTouchDevice(): boolean {
  try {
    return window.matchMedia('(pointer: coarse)').matches;
  } catch {
    return false;
  }
}
