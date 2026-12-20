/* World Studio is CozyClay itself. The fork is built under /clay/ and mounted
   here full-bleed, so the app keeps one URL and one shell: the tab swaps to the
   real studio instead of a redrawn imitation of it. The frame relays the shell's
   mode so the parent can style its bar, and nothing else — the studio owns its
   own document, timeline, cameras and panels. */
import { useEffect, useRef, useState } from 'react';

const CLAY_URL = '/clay/app/';

export default function ClayStudioFrame() {
  const frameRef = useRef<HTMLIFrameElement | null>(null);
  const [ready, setReady] = useState(false);

  useEffect(() => {
    const frame = frameRef.current;
    if (!frame) return undefined;
    const onLoad = () => setReady(true);
    frame.addEventListener('load', onLoad);
    return () => frame.removeEventListener('load', onLoad);
  }, []);

  return (
    <div className="relative flex-1 min-h-0 w-full rounded-[10px] overflow-hidden border border-white/[0.07] bg-[#0b1118]">
      {!ready && (
        <div className="absolute inset-0 z-10 grid place-items-center bg-[#0b1118]">
          <span className="text-[10px] tracking-[0.18em] uppercase text-[#6c8198]">World Studio lädt…</span>
        </div>
      )}
      <iframe
        ref={frameRef}
        src={CLAY_URL}
        title="World Studio"
        className="absolute inset-0 w-full h-full border-0"
        allow="microphone; camera; gyroscope; accelerometer; fullscreen; xr-spatial-tracking"
      />
    </div>
  );
}
