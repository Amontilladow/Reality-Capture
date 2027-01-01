import { useState } from 'react';

export interface PanoView { lon: number; lat: number; fov?: number }

/** Turns and zooms two panoramas together: what one is moved to, the other follows, `offset` degrees apart. */
export function useSyncedViews(offset: number, on: boolean) {
  const [first, setFirst] = useState<PanoView | undefined>();
  const [second, setSecond] = useState<PanoView | undefined>();
  return {
    first: { view: on ? first : undefined, onViewChange: (v: PanoView) => { if (on) setSecond({ ...v, lon: v.lon + offset }); } },
    second: { view: on ? second : undefined, onViewChange: (v: PanoView) => { if (on) setFirst({ ...v, lon: v.lon - offset }); } },
  };
}
