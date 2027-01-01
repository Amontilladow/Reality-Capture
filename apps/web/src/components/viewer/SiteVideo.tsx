import { useState } from 'react';
import { ThreeJsViewer } from './ThreeJsViewer';

/**
 * A site video. A 2:1 picture is taken to be a stitched 360° video and shown as a sphere; the person can
 * switch back, because a few flat videos have the same shape.
 */
export function SiteVideo({ src, className = 'max-w-full max-h-full' }: { src: string; className?: string }) {
  const [equirect, setEquirect] = useState(false);
  const [sphere, setSphere] = useState(true);
  if (equirect && sphere) {
    return (
      <div className="relative w-full h-full min-h-[18rem]">
        <ThreeJsViewer imageUrl={src} video hotspots={[]} />
        <button type="button" className="absolute top-2 right-2 btn-secondary !py-2 !px-4" onClick={() => setSphere(false)}>Flat view</button>
      </div>
    );
  }
  return (
    <div className="relative flex items-center justify-center w-full h-full">
      <video src={src} controls preload="metadata" className={className}
        onLoadedMetadata={(e) => {
          const { videoWidth, videoHeight } = e.currentTarget;
          setEquirect(videoHeight > 0 && Math.abs(videoWidth / videoHeight - 2) < 0.02);
        }} />
      {equirect && <button type="button" className="absolute top-2 right-2 btn-secondary !py-2 !px-4" onClick={() => setSphere(true)}>360° view</button>}
    </div>
  );
}
