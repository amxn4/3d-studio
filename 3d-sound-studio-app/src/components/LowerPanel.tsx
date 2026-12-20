import {
  ArrowLeftToLine,
  ArrowRightToLine,
  ArrowUp,
  ChevronDown,
  Download,
  Gauge,
  Globe,
  Grid3X3,
  Layers,
  Lightbulb,
  Magnet,
  Mic,
  MousePointer2,
  Paperclip,
  Pause,
  Play,
  Repeat,
  Scissors,
  Spline,
  DiamondPlus,
  Star,
  X,
  ZoomOut,
} from 'lucide-react';
import { useEffect, useRef, useState } from 'react';
import { TIMELINE_DURATION, TIMELINE_MARKS } from '../data/presets';
import { detectSceneFromPrompt, generatePromptVariants, SCENE_META } from '../data/soundLibrary';
import { analyseAudioBlob } from '../audio/audioAnalysis';
import type {
  AutomationKeyframe,
  SpatialEmitter,
  SpatialKeyframe,
  LowerViewMode,
  PromptVariant,
  TimelineRegion,
  TimelineTrack,
} from '../types/studio';

interface LowerPanelProps {
  /** Keyframe editing is a mode, so its state has to be visible in the toolbar. */
  keyframeMode?: boolean;
  onToggleKeyframeMode?: () => void;
  /** Writes a keyframe for the selected object at the playhead. */
  onAddKeyframeAtPlayhead?: () => void;
  mode: LowerViewMode;
  collapsed: boolean;
  tracks: TimelineTrack[];
  /** Live emitters, so each track can show the sources it actually plays. */
  emitters?: SpatialEmitter[];
  isPlaying: boolean;
  loopEnabled: boolean;
  automationActive: boolean;
  playheadSeconds: number;
  onSetMode: (mode: LowerViewMode) => void;
  onToggleCollapse: () => void;
  onToggleLoop: () => void;
  onToggleAutomationActive: () => void;
  onToggleTrackFlag: (trackId: string, flag: 'muted' | 'solo' | 'bypass') => void;
  onUpdateTrackLevel: (trackId: string, level: number) => void;
  onUpdateTrackAutomation: (trackId: string, automation: AutomationKeyframe[]) => void;
  onUpdateTrackRegions: (trackId: string, regions: TimelineRegion[]) => void;
  /** Remove the object that owns this lane (deletes the emitter entirely). */
  onDeleteTrackSource?: (trackId: string) => void;
  /** Write the spatial position path of the lane's object. */
  onUpdateSpatialPath?: (trackId: string, path: SpatialKeyframe[]) => void;
  onScrubPlayhead: (seconds: number) => void;
  onTogglePlay: () => void;
  onSubmitPrompt?: (payload: { text: string; modes: string[]; hasImage: boolean }) => void;
  /** Chat with the Sound Director, rendered above the prompt box. */
  agentSlot?: React.ReactNode;
  onAuditionVariant?: (variant: PromptVariant) => void;
  onAddVariantToTrack?: (variant: PromptVariant, trackId: string) => void;
  onDownloadVariant?: (variant: PromptVariant, title: string) => void;
}

function generateWaveBars(seed: number, count = 46): number[] {
  let x = seed * 7919 + 13;
  const bars: number[] = [];
  for (let i = 0; i < count; i++) {
    x = (x * 1103515245 + 12345) & 0x7fffffff;
    const r = (x % 1000) / 1000;
    const env = Math.pow(Math.sin((i / count) * Math.PI), 0.55);
    bars.push(Math.max(4, Math.round(r * env * 100)));
  }
  return bars;
}

function hexToRgba(hex: string, alpha: number): string {
  const h = hex.replace('#', '');
  const full = h.length === 3 ? h.split('').map((c) => c + c).join('') : h;
  const n = parseInt(full, 16) || 0x38bdf8;
  return `rgba(${(n >> 16) & 255}, ${(n >> 8) & 255}, ${n & 255}, ${alpha})`;
}

function drawRoundedRect(
  ctx: CanvasRenderingContext2D,
  x: number,
  y: number,
  w: number,
  h: number,
  r: number,
) {
  const rad = Math.min(r, w / 2, h / 2);
  ctx.beginPath();
  ctx.moveTo(x + rad, y);
  ctx.lineTo(x + w - rad, y);
  ctx.quadraticCurveTo(x + w, y, x + w, y + rad);
  ctx.lineTo(x + w, y + h - rad);
  ctx.quadraticCurveTo(x + w, y + h, x + w - rad, y + h);
  ctx.lineTo(x + rad, y + h);
  ctx.quadraticCurveTo(x, y + h, x, y + h - rad);
  ctx.lineTo(x, y + rad);
  ctx.quadraticCurveTo(x, y, x + rad, y);
  ctx.closePath();
}

function TrackLaneCanvas({
  track,
  activeTool,
  snapMagnet,
  showCurve,
  snapGrid,
  onScrubPlayhead,
  onUpdateAutomation,
  onUpdateRegions,
  spatialPath,
  onUpdateSpatialPath,
}: {
  track: TimelineTrack;
  activeTool: 'select' | 'cut' | 'trimL' | 'trimR';
  snapMagnet: boolean;
  showCurve: boolean;
  snapGrid: boolean;
  onScrubPlayhead: (seconds: number) => void;
  onUpdateAutomation: (automation: AutomationKeyframe[]) => void;
  onUpdateRegions: (regions: TimelineRegion[]) => void;
  spatialPath: SpatialKeyframe[];
  onUpdateSpatialPath: (path: SpatialKeyframe[]) => void;
}) {
  const canvasRef = useRef<HTMLCanvasElement | null>(null);
  const dragIdxRef = useRef<number | null>(null);
  const dragSpatialRef = useRef<number | null>(null);
  const hoverIdxRef = useRef<number | null>(null);

  const snapTime = (t: number) => (snapMagnet ? Math.round(t * 2) / 2 : Number(t.toFixed(2)));

  useEffect(() => {
    const cv = canvasRef.current;
    if (!cv) return;
    const parent = cv.parentElement;
    if (!parent) return;

    const draw = () => {
      const rect = parent.getBoundingClientRect();
      if (rect.width < 10 || rect.height < 10) return;
      const dpr = Math.min(window.devicePixelRatio || 1, 2);
      const w = Math.round(rect.width);
      const h = Math.round(rect.height);
      cv.width = Math.round(w * dpr);
      cv.height = Math.round(h * dpr);
      const c = cv.getContext('2d');
      if (!c) return;
      c.setTransform(dpr, 0, 0, dpr, 0, 0);
      c.clearRect(0, 0, w, h);

      if (snapGrid) {
        for (let s = 1; s < TIMELINE_DURATION; s++) {
          const gx = Math.round((s / TIMELINE_DURATION) * w) + 0.5;
          const isMajor = s % 5 === 0;
          c.strokeStyle = isMajor ? 'rgba(255,255,255,0.055)' : 'rgba(255,255,255,0.02)';
          c.lineWidth = 1;
          c.beginPath();
          c.moveTo(gx, 0);
          c.lineTo(gx, h);
          c.stroke();
        }
      }

      const clipPadY = 5;
      const clipH = Math.max(16, h - clipPadY * 2);
      const midY = h / 2;

      const hasSources = (track.sourceIds?.length ?? 0) > 0;
      if (!hasSources) {
        track.regions.forEach((rg) => {
          const x0 = (rg.from / TIMELINE_DURATION) * w;
          const x1 = (rg.to / TIMELINE_DURATION) * w;
          const cw = Math.max(8, x1 - x0);
          c.save();
          drawRoundedRect(c, x0 + 0.5, clipPadY + 0.5, cw - 1, clipH - 1, 7);
          c.fillStyle = 'rgba(255,255,255,0.014)';
          c.fill();
          c.setLineDash([3, 3]);
          c.strokeStyle = 'rgba(255,255,255,0.07)';
          c.lineWidth = 1;
          c.stroke();
          c.setLineDash([]);
          if (cw > 84) {
            c.font = '600 9px "Plus Jakarta Sans", system-ui, sans-serif';
            c.fillStyle = 'rgba(140, 158, 176, 0.75)';
            c.textBaseline = 'top';
            c.fillText('leer · keine Quelle', x0 + 7, clipPadY + 4);
          }
          c.restore();
        });
        return;
      }

      track.regions.forEach((rg, rIdx) => {
        const x0 = (rg.from / TIMELINE_DURATION) * w;
        const x1 = (rg.to / TIMELINE_DURATION) * w;
        const cw = Math.max(8, x1 - x0);

        c.save();
        drawRoundedRect(c, x0 + 0.5, clipPadY + 0.5, cw - 1, clipH - 1, 7);
        const bgGrad = c.createLinearGradient(0, clipPadY, 0, clipPadY + clipH);
        bgGrad.addColorStop(0, hexToRgba(track.color, track.muted ? 0.05 : 0.14));
        bgGrad.addColorStop(0.5, hexToRgba(track.color, track.muted ? 0.03 : 0.09));
        bgGrad.addColorStop(1, hexToRgba(track.color, track.muted ? 0.05 : 0.12));
        c.fillStyle = bgGrad;
        c.fill();

        c.strokeStyle = hexToRgba(track.color, track.muted ? 0.18 : 0.36);
        c.lineWidth = 1;
        c.stroke();
        c.clip();

        c.strokeStyle = hexToRgba(track.color, 0.16);
        c.beginPath();
        c.moveTo(x0, midY + 0.5);
        c.lineTo(x1, midY + 0.5);
        c.stroke();

        const step = 2.6;
        const barW = 1.4;
        const maxAmp = clipH * 0.41;
        // The waveform is a deterministic render of the sources bound to this
        // track, so it changes when sources change instead of showing noise for
        // an empty track.
        let rng = (track.waveSeed ?? track.seed) * 7919 + rIdx * 131 + 19;
        for (let bx = x0 + 4; bx < x1 - 4; bx += step) {
          rng = (rng * 1103515245 + 12345) & 0x7fffffff;
          const rnd = (rng % 1000) / 1000;
          const u = (bx - x0) / Math.max(1, cw);
          const burst =
            0.35 +
            0.65 *
              Math.abs(
                Math.sin(u * Math.PI * (3.2 + track.seed * 0.7)) *
                  Math.cos(u * Math.PI * 11.4 + rIdx),
              );
          const fadeEdge = Math.min(1, u * 18) * Math.min(1, (1 - u) * 18);
          const amp = Math.max(1.5, (0.12 + rnd * 0.88) * burst * fadeEdge * maxAmp);
          c.fillStyle = hexToRgba(
            track.color,
            track.muted ? 0.22 : 0.28 + rnd * 0.32,
          );
          c.fillRect(bx, midY - amp, barW, amp * 2);
        }

        if (rg.label && cw > 48) {
          c.font = '600 9px "Plus Jakarta Sans", system-ui, sans-serif';
          c.fillStyle = 'rgba(235, 244, 255, 0.86)';
          c.textBaseline = 'top';
          c.fillText(rg.label.slice(0, 22), x0 + 7, clipPadY + 4);
        }
        c.restore();
      });

      // ---- Spatial position keyframes: azimuth over time, drawn as diamonds ----
      if (spatialPath.length > 0) {
        const sortedPath = [...spatialPath].sort((a, b) => a.t - b.t);
        const pointAt = (kf: SpatialKeyframe) => ({
          x: (kf.t / TIMELINE_DURATION) * w,
          // azimuth -180..180 mapped to bottom..top of the lane
          y: clipPadY + 4 + (1 - (kf.azimuth + 180) / 360) * (clipH - 8),
        });

        c.save();
        c.strokeStyle = 'rgba(56,189,248,0.55)';
        c.lineWidth = 1.4;
        c.setLineDash([4, 3]);
        c.beginPath();
        sortedPath.forEach((kf, i) => {
          const pt = pointAt(kf);
          if (i === 0) c.moveTo(pt.x, pt.y);
          else c.lineTo(pt.x, pt.y);
        });
        c.stroke();
        c.setLineDash([]);

        sortedPath.forEach((kf) => {
          const pt = pointAt(kf);
          c.save();
          c.translate(pt.x, pt.y);
          c.rotate(Math.PI / 4);
          c.fillStyle = '#38bdf8';
          c.strokeStyle = '#0b1016';
          c.lineWidth = 1.2;
          c.beginPath();
          c.rect(-3.6, -3.6, 7.2, 7.2);
          c.fill();
          c.stroke();
          c.restore();
        });
        c.restore();
      }

      if (showCurve && track.automation.length >= 2) {
        const pts = [...track.automation]
          .sort((a, b) => a.t - b.t)
          .map((kf) => ({
            x: (kf.t / TIMELINE_DURATION) * w,
            y: clipPadY + 4 + (1 - kf.v) * (clipH - 8),
          }));

        c.save();
        c.strokeStyle = hexToRgba(track.color, track.muted || track.bypass ? 0.32 : 0.92);
        c.lineWidth = 1.6;
        c.shadowColor = hexToRgba(track.color, 0.55);
        c.shadowBlur = track.bypass ? 0 : 7;

        c.beginPath();
        c.moveTo(pts[0].x, pts[0].y);
        for (let i = 0; i < pts.length - 1; i++) {
          const p0 = pts[i];
          const p1 = pts[i + 1];
          const dx = (p1.x - p0.x) * 0.45;
          c.bezierCurveTo(p0.x + dx, p0.y, p1.x - dx, p1.y, p1.x, p1.y);
        }
        c.stroke();
        c.restore();

        pts.forEach((pt, idx) => {
          if (idx === 0 || idx === pts.length - 1) return;
          const active = dragIdxRef.current === idx || hoverIdxRef.current === idx;
          const r = active ? 4.4 : 3.4;
          c.save();
          c.translate(pt.x, pt.y);
          c.rotate(Math.PI / 4);
          c.fillStyle = active ? '#ffffff' : track.color;
          c.strokeStyle = '#0b1016';
          c.lineWidth = 1.2;
          c.beginPath();
          c.rect(-r, -r, r * 2, r * 2);
          c.fill();
          c.stroke();
          c.restore();
        });
      }
    };

    draw();
    const ro = new ResizeObserver(draw);
    ro.observe(parent);
    return () => ro.disconnect();
    // spatialPath must be a dependency: without it a freshly set keyframe was
    // never drawn, so the timeline looked unchanged and the button seemed dead.
  }, [track, showCurve, snapGrid, spatialPath]);

  /** Index of the spatial position key under the pointer, if any. */
  const findSpatialKeyNear = (clientX: number, clientY: number): number | null => {
    const cv = canvasRef.current;
    if (!cv || spatialPath.length === 0) return null;
    const rect = cv.getBoundingClientRect();
    const px = clientX - rect.left;
    const py = clientY - rect.top;
    const clipPadY = 5;
    const clipH = Math.max(16, rect.height - clipPadY * 2);
    const sorted = [...spatialPath].sort((a, b) => a.t - b.t);
    for (let i = 0; i < sorted.length; i += 1) {
      const kx = (sorted[i].t / TIMELINE_DURATION) * rect.width;
      const ky = clipPadY + 4 + (1 - (sorted[i].azimuth + 180) / 360) * (clipH - 8);
      if (Math.hypot(px - kx, py - ky) <= 10) return i;
    }
    return null;
  };

  const findKeyframeNear = (clientX: number, clientY: number): number | null => {
    const cv = canvasRef.current;
    if (!cv || !showCurve) return null;
    const rect = cv.getBoundingClientRect();
    const px = clientX - rect.left;
    const py = clientY - rect.top;
    const clipPadY = 5;
    const clipH = Math.max(16, rect.height - clipPadY * 2);
    for (let i = 1; i < track.automation.length - 1; i++) {
      const kf = track.automation[i];
      const kx = (kf.t / TIMELINE_DURATION) * rect.width;
      const ky = clipPadY + 4 + (1 - kf.v) * (clipH - 8);
      if (Math.hypot(px - kx, py - ky) <= 10) return i;
    }
    return null;
  };

  return (
    <canvas
      ref={canvasRef}
      onDoubleClick={(e) => {
        // Doppelklick auf einen Positions-Key entfernt ihn.
        const spatialHit = findSpatialKeyNear(e.clientX, e.clientY);
        if (spatialHit !== null && !e.shiftKey) {
          const sorted = [...spatialPath].sort((a, b) => a.t - b.t);
          onUpdateSpatialPath(sorted.filter((_, i) => i !== spatialHit));
          return;
        }
        if (!showCurve) return;
        if (e.shiftKey) {
          // Shift+Doppelklick = Positions-Keyframe an dieser Stelle setzen.
          const rect = e.currentTarget.getBoundingClientRect();
          const clipPadY = 5;
          const clipH = Math.max(16, rect.height - clipPadY * 2);
          const t = snapTime(
            Math.max(0, Math.min(TIMELINE_DURATION, ((e.clientX - rect.left) / rect.width) * TIMELINE_DURATION)),
          );
          const v = Math.max(
            0,
            Math.min(1, 1 - (e.clientY - rect.top - (clipPadY + 4)) / Math.max(1, clipH - 8)),
          );
          const next = [
            ...spatialPath.filter((kf) => Math.abs(kf.t - t) > 0.01),
            { t, azimuth: Math.round(v * 360 - 180), elevation: 0, distance: 4 },
          ].sort((a, b) => a.t - b.t);
          onUpdateSpatialPath(next);
          return;
        }
        const rect = e.currentTarget.getBoundingClientRect();
        const t = snapTime(
          Math.max(0.5, Math.min(TIMELINE_DURATION - 0.5, ((e.clientX - rect.left) / rect.width) * TIMELINE_DURATION)),
        );
        const clipPadY = 5;
        const clipH = Math.max(16, rect.height - clipPadY * 2);
        const v = Math.max(
          0.1,
          Math.min(0.9, Number((1 - (e.clientY - rect.top - (clipPadY + 4)) / Math.max(1, clipH - 8)).toFixed(2))),
        );
        const next = [...track.automation, { t, v }].sort((a, b) => a.t - b.t);
        onUpdateAutomation(next);
      }}
      onPointerDown={(e) => {
        const rect = e.currentTarget.getBoundingClientRect();
        const pct = Math.max(0, Math.min(1, (e.clientX - rect.left) / Math.max(1, rect.width)));
        const clickTime = snapTime(pct * TIMELINE_DURATION);

        if (activeTool === 'cut') {
          const idx = track.regions.findIndex((r) => clickTime > r.from + 0.6 && clickTime < r.to - 0.6);
          if (idx >= 0) {
            const target = track.regions[idx];
            const nextRegions = [
              ...track.regions.slice(0, idx),
              { from: target.from, to: clickTime, label: target.label },
              { from: clickTime + 0.15, to: target.to, label: target.label },
              ...track.regions.slice(idx + 1),
            ];
            onUpdateRegions(nextRegions);
            return;
          }
        }

        if (activeTool === 'trimL') {
          const idx = track.regions.findIndex((r) => clickTime >= r.from && clickTime < r.to - 0.6);
          if (idx >= 0) {
            const nextRegions = track.regions.map((r, i) =>
              i === idx ? { ...r, from: clickTime } : r,
            );
            onUpdateRegions(nextRegions);
            return;
          }
        }

        if (activeTool === 'trimR') {
          const idx = track.regions.findIndex((r) => clickTime > r.from + 0.6 && clickTime <= r.to);
          if (idx >= 0) {
            const nextRegions = track.regions.map((r, i) =>
              i === idx ? { ...r, to: clickTime } : r,
            );
            onUpdateRegions(nextRegions);
            return;
          }
        }

        const spatialHit = findSpatialKeyNear(e.clientX, e.clientY);
        if (spatialHit !== null) {
          e.stopPropagation();
          (e.currentTarget as HTMLElement).setPointerCapture(e.pointerId);
          dragSpatialRef.current = spatialHit;
          return;
        }

        const hitIdx = findKeyframeNear(e.clientX, e.clientY);
        if (hitIdx !== null) {
          e.stopPropagation();
          (e.currentTarget as HTMLElement).setPointerCapture(e.pointerId);
          dragIdxRef.current = hitIdx;
          return;
        }
        onScrubPlayhead(clickTime);
      }}
      onPointerMove={(e) => {
        const cv = canvasRef.current;
        if (!cv) return;
        const rect = cv.getBoundingClientRect();
        const px = e.clientX - rect.left;
        const py = e.clientY - rect.top;
        if (dragSpatialRef.current !== null) {
          const idx = dragSpatialRef.current;
          const sorted = [...spatialPath].sort((a, b) => a.t - b.t);
          if (!sorted[idx]) return;
          const clipPadY = 5;
          const clipH = Math.max(16, rect.height - clipPadY * 2);
          const tRaw = snapTime(
            Math.max(0, Math.min(TIMELINE_DURATION, (px / Math.max(1, rect.width)) * TIMELINE_DURATION)),
          );
          const azRaw = Math.round(
            (1 - (py - clipPadY - 4) / Math.max(1, clipH - 8)) * 360 - 180,
          );
          sorted[idx] = {
            ...sorted[idx],
            t: Math.max(0, Math.min(TIMELINE_DURATION, Number(tRaw.toFixed(2)))),
            azimuth: Math.max(-180, Math.min(180, azRaw)),
          };
          onUpdateSpatialPath([...sorted].sort((a, b) => a.t - b.t));
          return;
        }
        if (dragIdxRef.current !== null) {
          const idx = dragIdxRef.current;
          const sorted = [...track.automation];
          const prevT = idx > 0 ? sorted[idx - 1].t + 0.4 : 0;
          const nextT = idx < sorted.length - 1 ? sorted[idx + 1].t - 0.4 : TIMELINE_DURATION;
          const tRaw = snapTime(((e.clientX - rect.left) / Math.max(1, rect.width)) * TIMELINE_DURATION);
          const clipPadY = 5;
          const clipH = Math.max(16, rect.height - clipPadY * 2);
          const vRaw = 1 - (e.clientY - rect.top - (clipPadY + 4)) / Math.max(1, clipH - 8);
          sorted[idx] = {
            t: Math.max(prevT, Math.min(nextT, Number(tRaw.toFixed(2)))),
            v: Math.max(0.08, Math.min(0.92, Number(vRaw.toFixed(2)))),
          };
          onUpdateAutomation(sorted);
          return;
        }
        if (activeTool === 'cut') {
          cv.style.cursor = 'crosshair';
        } else if (activeTool === 'trimL' || activeTool === 'trimR') {
          cv.style.cursor = 'col-resize';
        } else {
          const spatialHover = findSpatialKeyNear(e.clientX, e.clientY);
          if (spatialHover !== null) {
            cv.style.cursor = 'grab';
            return;
          }
          const hover = findKeyframeNear(e.clientX, e.clientY);
          hoverIdxRef.current = hover;
          cv.style.cursor = hover !== null ? 'grab' : 'pointer';
        }
      }}
      onPointerUp={(e) => {
        if (dragSpatialRef.current !== null) {
          (e.currentTarget as HTMLElement).releasePointerCapture(e.pointerId);
          dragSpatialRef.current = null;
        }
        if (dragIdxRef.current !== null) {
          (e.currentTarget as HTMLElement).releasePointerCapture(e.pointerId);
          dragIdxRef.current = null;
        }
      }}
      className="absolute inset-0 w-full h-full block"
    />
  );
}

export function LowerPanel({
  keyframeMode = false,
  onToggleKeyframeMode,
  onAddKeyframeAtPlayhead,
  mode,
  collapsed,
  tracks,
  emitters,
  isPlaying,
  loopEnabled,
  automationActive,
  playheadSeconds,
  onSetMode,
  onToggleCollapse,
  onToggleLoop,
  onToggleAutomationActive,
  onToggleTrackFlag,
  onUpdateTrackLevel,
  onUpdateTrackAutomation,
  onUpdateTrackRegions,
  onDeleteTrackSource,
  onUpdateSpatialPath,
  onScrubPlayhead,
  onTogglePlay,
  onSubmitPrompt,
  agentSlot,
  onAuditionVariant,
  onAddVariantToTrack,
  onDownloadVariant,
}: LowerPanelProps) {
  const [activeTool, setActiveTool] = useState<'select' | 'cut' | 'trimL' | 'trimR'>('select');
  const [snapMagnet, setSnapMagnet] = useState(true);
  const [showCurve, setShowCurve] = useState(true);
  const [snapGrid, setSnapGrid] = useState(true);
  const [zoomPct, setZoomPct] = useState(0); // 0% = fit 100%, up to 100% = 220% width

  // Prompt state
  const [promptText, setPromptText] = useState('');
  const [promptModes, setPromptModes] = useState<string[]>([]);
  const [attachedImage, setAttachedImage] = useState<{ name: string; url: string } | null>(null);
  const [lightboxUrl, setLightboxUrl] = useState<string | null>(null);
  const [recording, setRecording] = useState(false);
  const [recSec, setRecSec] = useState(0);
  const [variantsOpen, setVariantsOpen] = useState(false);
  const [sfxBusy, setSfxBusy] = useState(false);
  const [sfxError, setSfxError] = useState<string | null>(null);
  const [sfxAudio, setSfxAudio] = useState<Record<number, string>>({});
  const realAudioRef = useRef<HTMLAudioElement | null>(null);
  const [variantTitle, setVariantTitle] = useState('Vogelgezwitscher im Wald');
  const [sceneStatusMsg, setSceneStatusMsg] = useState<string | null>(null);
  const [targetTrackId, setTargetTrackId] = useState<string>(tracks[0]?.id ?? 'tl-1');
  const [playingVariant, setPlayingVariant] = useState<number | null>(null);
  const [addedVariants, setAddedVariants] = useState<number[]>([]);
  const [starredVariants, setStarredVariants] = useState<number[]>([]);

  const textareaRef = useRef<HTMLTextAreaElement | null>(null);
  const fileInputRef = useRef<HTMLInputElement | null>(null);

  const [variants, setVariants] = useState<PromptVariant[]>(() =>
    generatePromptVariants('Vogelgezwitscher'),
  );

  useEffect(() => {
    if (!recording) return;
    const id = window.setInterval(() => setRecSec((s) => s + 1), 1000);
    return () => window.clearInterval(id);
  }, [recording]);

  const isPromptMode = mode === 'prompt';
  const playheadPct = Math.max(
    0,
    Math.min(100, ((playheadSeconds % TIMELINE_DURATION) / TIMELINE_DURATION) * 100),
  );
  const laneScalePct = 100 + zoomPct * 1.2;

  const togglePromptMode = (m: string) => {
    setPromptModes((prev) => (prev.includes(m) ? prev.filter((x) => x !== m) : [...prev, m]));
  };

  const handleFile = (file: File | undefined) => {
    if (!file || !file.type.startsWith('image/')) return;
    const reader = new FileReader();
    reader.onload = (ev) => {
      if (typeof ev.target?.result === 'string') {
        setAttachedImage({ name: file.name, url: ev.target.result });
      }
    };
    reader.readAsDataURL(file);
  };

  // Never leave a generated clip running after the panel is left or unmounted.
  useEffect(() => () => {
    realAudioRef.current?.pause();
    realAudioRef.current = null;
  }, []);

  useEffect(() => {
    if (!variantsOpen) {
      realAudioRef.current?.pause();
      realAudioRef.current = null;
      setPlayingVariant(null);
    }
  }, [variantsOpen]);

  const handleSend = () => {
    if (recording) {
      setRecording(false);
      setVariants(generatePromptVariants('Stimme Aufnahme'));
      setVariantsOpen(true);
      setAddedVariants([]);
      setSceneStatusMsg(null);
      setVariantTitle(`Sprachaufnahme (${recSec}s)`);
      setRecSec(0);
      return;
    }
    if (!promptText.trim() && !attachedImage) {
      setRecSec(0);
      setRecording(true);
      return;
    }
    const raw = promptText.trim() || attachedImage?.name || 'Spatial Prompt';
    // One entry point: the text goes to the Sound Director. The old automatic
    // four-variant ElevenLabs run was removed here because talking to the agent
    // must never silently spend credits — paid generation now happens only as an
    // explicit agent action.
    onSubmitPrompt?.({ text: raw, modes: promptModes, hasImage: Boolean(attachedImage) });
    setPromptText('');
    setAttachedImage(null);
    if (textareaRef.current) textareaRef.current.style.height = 'auto';
  };

  const formatTick = (t: number) => {
    const m = Math.floor(t / 60);
    const sec = Math.floor(t % 60);
    const cs = Math.round((t - Math.floor(t)) * 100);
    return `${String(m).padStart(2, '0')}:${String(sec).padStart(2, '0')}:${String(cs).padStart(2, '0')}`;
  };

  const placeholderByMode =
    promptModes[promptModes.length - 1] === 'search'
      ? 'Durchsuche Klangbibliotheken …'
      : promptModes[promptModes.length - 1] === 'think'
        ? 'Denke gründlich über das Raumdesign nach …'
        : promptModes[promptModes.length - 1] === 'canvas'
          ? 'Baue 3D-Szenerie … z. B. „Bau mir eine Wald-Szenerie mit Fluss & Vögeln“'
          : 'Sound oder 3D-Szene prompten … z. B. „Mach ein Vogelgezwitscher“ oder „Bau eine Wald-Szenerie“';

  return (
    <>
      <section
        id="bottom"
        aria-label={isPromptMode ? 'Prompt Overlay' : 'Timeline'}
        className={
          isPromptMode
            ? 'absolute left-1/2 bottom-[14px] -translate-x-1/2 w-[min(760px,calc(100%-28px))] z-30 pointer-events-none'
            : `studio-panel ${collapsed ? 'collapsed' : ''}`
        }
      >
        {/* Integrated Timeline Header & DAW Toolbar (hidden in floating Prompt Mode) */}
        {!isPromptMode && (
          <div
            className={`relative z-[8] flex-none flex items-center gap-2 select-none ${
              collapsed
                ? 'h-full justify-center p-0 border-b-0'
                : 'h-[38px] px-2.5 border-b border-white/[0.07] bg-gradient-to-b from-white/[0.028] to-transparent'
            }`}
          >
            {!collapsed && (
              <>
                <div
                  className="inline-flex p-[2px] gap-[2px] bg-[#0b1017] border border-white/[0.08] rounded-[7px]"
                  role="tablist"
                  aria-label="Unterer Bereich"
                >
                  <button
                    type="button"
                    role="tab"
                    aria-selected={mode === 'timeline'}
                    onClick={() => onSetMode('timeline')}
                    className="px-3 py-[4px] rounded-[5px] text-[9.5px] font-semibold tracking-[0.13em] uppercase text-[#e6eef7] bg-[#242f3e] shadow-[0_1px_0_rgba(255,255,255,0.08)_inset] cursor-pointer whitespace-nowrap"
                  >
                    Timeline
                  </button>
                  <button
                    type="button"
                    role="tab"
                    aria-selected={false}
                    onClick={() => onSetMode('prompt')}
                    className="px-3 py-[4px] rounded-[5px] text-[9.5px] font-semibold tracking-[0.13em] uppercase text-[#6e8196] hover:text-[#dde5ee] cursor-pointer whitespace-nowrap transition-colors"
                  >
                    Prompt
                  </button>
                  <button
                    type="button"
                    role="tab"
                    aria-selected={false}
                    onClick={() => onSetMode('film')}
                    className="px-3 py-[4px] rounded-[5px] text-[9.5px] font-semibold tracking-[0.13em] uppercase text-[#6e8196] hover:text-[#dde5ee] cursor-pointer whitespace-nowrap transition-colors"
                  >
                    Film
                  </button>
                </div>

                <span className="flex-1" />

                <div className="flex items-center gap-[2px]">
                  <button
                    type="button"
                    onClick={onTogglePlay}
                    title={isPlaying ? 'Stop' : 'Play'}
                    className={`w-[24px] h-[24px] rounded-[5px] grid place-items-center cursor-pointer transition-colors mr-0.5 ${
                      isPlaying
                        ? 'bg-sky-400/20 text-sky-300'
                        : 'text-[#8497ab] hover:bg-white/[0.07] hover:text-white'
                    }`}
                  >
                    {isPlaying ? <Pause className="w-3 h-3" /> : <Play className="w-3 h-3" />}
                  </button>

                  {(
                    [
                      { id: 'select', icon: MousePointer2, title: 'Auswählen & Keyframes ziehen' },
                      { id: 'cut', icon: Scissors, title: 'Clip teilen (Klick in Clip)' },
                      { id: 'trimL', icon: ArrowLeftToLine, title: 'Links trimmen (Klick in Clip)' },
                      { id: 'trimR', icon: ArrowRightToLine, title: 'Rechts trimmen (Klick in Clip)' },
                    ] as const
                  ).map((tool) => {
                    const Icon = tool.icon;
                    const on = activeTool === tool.id;
                    return (
                      <button
                        key={tool.id}
                        type="button"
                        title={tool.title}
                        onClick={() => setActiveTool(tool.id)}
                        className={`w-[24px] h-[24px] rounded-[5px] grid place-items-center cursor-pointer transition-colors ${
                          on
                            ? 'bg-white/[0.11] text-[#e6eef7]'
                            : 'text-[#6e8196] hover:bg-white/[0.06] hover:text-[#dbe5ef]'
                        }`}
                      >
                        <Icon className="w-3.5 h-3.5" />
                      </button>
                    );
                  })}

                  <span className="w-px h-[14px] bg-white/[0.09] mx-1" />

                  <button
                    type="button"
                    title="Magnet-Raster (0.5s Einrasten)"
                    onClick={() => setSnapMagnet((m) => !m)}
                    className={`w-[24px] h-[24px] rounded-[5px] grid place-items-center cursor-pointer transition-colors ${
                      snapMagnet
                        ? 'bg-white/[0.11] text-[#e6eef7]'
                        : 'text-[#6e8196] hover:bg-white/[0.06] hover:text-[#dbe5ef]'
                    }`}
                  >
                    <Magnet className="w-3.5 h-3.5" />
                  </button>

                  <button
                    type="button"
                    title="Keyframe-Modus: einschalten, dann Objekt an die gewünschte Stelle ziehen — jeder Zug schreibt einen Positions-Keyframe am Abspielkopf"
                    aria-pressed={keyframeMode}
                    onClick={() => onToggleKeyframeMode?.()}
                    className={`w-[24px] h-[24px] rounded-[5px] grid place-items-center cursor-pointer transition-colors ${
                      keyframeMode
                        ? 'bg-sky-400/[0.18] text-[#7dd3fc] ring-1 ring-inset ring-sky-400/50'
                        : 'text-[#6e8196] hover:bg-white/[0.06] hover:text-[#dbe5ef]'
                    }`}
                  >
                    <DiamondPlus className="w-3.5 h-3.5" />
                  </button>
                  {keyframeMode && (
                    <>
                      <button
                        type="button"
                        title="Aktuelle Position des gewählten Objekts als Keyframe speichern"
                        onClick={() => onAddKeyframeAtPlayhead?.()}
                        className="px-2 h-[24px] rounded-[5px] text-[8.5px] uppercase tracking-[0.06em] bg-sky-400/[0.15] text-sky-200 hover:bg-sky-400/[0.25] cursor-pointer"
                      >
                        Key setzen
                      </button>
                    </>
                  )}

                  <button
                    type="button"
                    title="Automationskurven ein/aus (Doppelklick = Keyframe)"
                    onClick={() => setShowCurve((c) => !c)}
                    className={`w-[24px] h-[24px] rounded-[5px] grid place-items-center cursor-pointer transition-colors ${
                      showCurve
                        ? 'bg-white/[0.08] text-[#dbe5ef]'
                        : 'text-[#6e8196] hover:bg-white/[0.06] hover:text-[#dbe5ef]'
                    }`}
                  >
                    <Spline className="w-3.5 h-3.5" />
                  </button>

                  <button
                    type="button"
                    title="Automations-Pegelmodulation aktivieren"
                    onClick={onToggleAutomationActive}
                    className={`hidden sm:grid w-[24px] h-[24px] rounded-[5px] place-items-center cursor-pointer transition-colors ${
                      automationActive
                        ? 'bg-white/[0.11] text-[#38bdf8]'
                        : 'text-[#6e8196] hover:bg-white/[0.06] hover:text-[#dbe5ef]'
                    }`}
                  >
                    <Gauge className="w-3.5 h-3.5" />
                  </button>

                  <button
                    type="button"
                    title="Schleife (Loop)"
                    onClick={onToggleLoop}
                    className={`hidden sm:grid w-[24px] h-[24px] rounded-[5px] place-items-center cursor-pointer transition-colors ${
                      loopEnabled
                        ? 'bg-white/[0.11] text-[#38bdf8]'
                        : 'text-[#6e8196] hover:bg-white/[0.06] hover:text-[#dbe5ef]'
                    }`}
                  >
                    <Repeat className="w-3.5 h-3.5" />
                  </button>

                  <span className="hidden md:block w-px h-[14px] bg-white/[0.09] mx-1" />

                  <button
                    type="button"
                    title="Zoom zurücksetzen"
                    onClick={() => setZoomPct(0)}
                    className="hidden md:grid w-[22px] h-[22px] rounded-[4px] place-items-center text-[#6e8196] hover:bg-white/[0.06] hover:text-[#dbe5ef] cursor-pointer"
                  >
                    <ZoomOut className="w-3.5 h-3.5" />
                  </button>
                  <div
                    role="slider"
                    aria-label="Timeline Zoom"
                    aria-valuemin={0}
                    aria-valuemax={100}
                    aria-valuenow={zoomPct}
                    onPointerDown={(e) => {
                      const el = e.currentTarget;
                      el.setPointerCapture(e.pointerId);
                      const update = (cx: number) => {
                        const r = el.getBoundingClientRect();
                        setZoomPct(Math.round(Math.max(0, Math.min(1, (cx - r.left) / Math.max(1, r.width))) * 100));
                      };
                      update(e.clientX);
                      const onMove = (ev: PointerEvent) => update(ev.clientX);
                      const onUp = () => {
                        window.removeEventListener('pointermove', onMove);
                        window.removeEventListener('pointerup', onUp);
                      };
                      window.addEventListener('pointermove', onMove);
                      window.addEventListener('pointerup', onUp);
                    }}
                    className="hidden md:flex items-center px-1 cursor-ew-resize h-[16px]"
                  >
                    <div className="relative w-[48px] h-[2px] rounded bg-white/[0.14]">
                      <div
                        className="absolute left-0 top-0 bottom-0 rounded bg-white/40"
                        style={{ width: `${zoomPct}%` }}
                      />
                      <div
                        className="absolute top-1/2 -translate-y-1/2 -translate-x-1/2 w-[7px] h-[7px] rounded-full bg-[#cbd5e1]"
                        style={{ left: `${zoomPct}%` }}
                      />
                    </div>
                  </div>
                  <button
                    type="button"
                    title="Rasterlinien"
                    onClick={() => setSnapGrid((g) => !g)}
                    className={`w-[24px] h-[24px] rounded-[5px] grid place-items-center cursor-pointer transition-colors ${
                      snapGrid ? 'text-[#dbe5ef]' : 'text-[#4f6072] hover:text-[#dbe5ef]'
                    }`}
                  >
                    <Grid3X3 className="w-3.5 h-3.5" />
                  </button>
                </div>
              </>
            )}

            <button
              type="button"
              onClick={onToggleCollapse}
              title="Ein-/Ausklappen"
              aria-label="Ein-/Ausklappen"
              className="w-[22px] h-[22px] grid place-items-center rounded-[6px] border border-transparent text-[#4f6072] hover:text-[#dde5ee] hover:bg-white/[0.045] hover:border-white/[0.1] transition-transform duration-200 cursor-pointer"
              style={{ transform: collapsed ? 'rotate(180deg)' : 'rotate(0deg)' }}
            >
              <ChevronDown className="w-[11px] h-[11px]" />
            </button>
          </div>
        )}

        {/* Body */}
        {(!collapsed || isPromptMode) && (
          <div className={isPromptMode ? 'pointer-events-none' : 'relative flex-1 min-h-0 overflow-hidden'}>
            {!isPromptMode ? (
              /* ============ TIMELINE VIEW ============ */
              <div className="absolute inset-0 flex flex-col bg-[#0a0f15] overflow-hidden">
                {/* Ruler + Scrollable Lanes Container */}
                <div className="studio-scroll flex-1 min-h-0 overflow-y-auto overflow-x-auto flex flex-col">
                  {/* Ruler */}
                  <div className="sticky top-0 z-10 flex-none flex items-stretch h-[24px] bg-[#0a0f15] border-b border-white/[0.06]">
                    <div className="sticky left-0 z-20 w-[152px] lg:w-[178px] flex-none bg-[#0a0f15] border-r border-white/[0.06] flex items-center justify-between px-2.5 font-mono-tabular text-[8.5px] tracking-[0.06em] text-[#54687c]">
                      <span className="text-[#7c8fa3]">{formatTick(playheadSeconds % TIMELINE_DURATION)}</span>
                    </div>
                    <div
                      className="relative flex-1 min-w-0 cursor-ew-resize select-none touch-none"
                      style={{ minWidth: `${laneScalePct}%` }}
                      onPointerDown={(e) => {
                        e.preventDefault();
                        const el = e.currentTarget;
                        el.setPointerCapture(e.pointerId);
                        const scrub = (clientX: number) => {
                          const rect = el.getBoundingClientRect();
                          const pct = Math.max(0, Math.min(1, (clientX - rect.left) / rect.width));
                          const raw = pct * TIMELINE_DURATION;
                          onScrubPlayhead(snapMagnet ? Math.round(raw * 2) / 2 : raw);
                        };
                        scrub(e.clientX);
                        const onMove = (ev: PointerEvent) => scrub(ev.clientX);
                        const onUp = () => {
                          window.removeEventListener('pointermove', onMove);
                          window.removeEventListener('pointerup', onUp);
                        };
                        window.addEventListener('pointermove', onMove);
                        window.addEventListener('pointerup', onUp);
                      }}
                    >
                      {Array.from({ length: TIMELINE_DURATION }).map((_, sec) => {
                        if (sec === 0 || sec % 5 === 0) return null;
                        return (
                          <div
                            key={sec}
                            className="absolute bottom-0 w-px h-[4px] bg-white/[0.07]"
                            style={{ left: `${(sec / TIMELINE_DURATION) * 100}%` }}
                          />
                        );
                      })}

                      {TIMELINE_MARKS.map((t, idx) => {
                        const pct = (t / TIMELINE_DURATION) * 100;
                        const isLast = idx === TIMELINE_MARKS.length - 1;
                        return (
                          <div key={t} className={idx % 2 === 1 && !isLast && zoomPct < 20 ? 'hidden md:block' : ''}>
                            <div
                              className="absolute top-0 bottom-0 w-px bg-white/[0.07]"
                              style={{ left: `${pct}%` }}
                            />
                            <div
                              className={`absolute top-[4px] font-mono-tabular text-[8.5px] text-[#6d8094] whitespace-nowrap ${
                                isLast ? '-translate-x-full pr-1.5' : 'translate-x-1.5'
                              }`}
                              style={{ left: `${pct}%` }}
                            >
                              {formatTick(t)}
                            </div>
                          </div>
                        );
                      })}

                      <div
                        className="absolute top-0 bottom-0 -translate-x-1/2 pointer-events-none flex flex-col items-center z-10"
                        style={{ left: `${playheadPct}%` }}
                      >
                        <div className="mt-[13px] w-[9px] h-[10px] bg-[#38bdf8] rounded-t-[2px] [clip-path:polygon(0%_0%,100%_0%,100%_60%,50%_100%,0%_60%)] shadow-[0_0_8px_rgba(56,189,248,0.7)]" />
                      </div>
                    </div>
                  </div>

                  {/* Tracks */}
                  {tracks.map((tr, ti) => (
                    <div
                      key={tr.id}
                      className="flex items-stretch h-[56px] border-b border-white/[0.05] last:border-b-0 flex-none"
                    >
                      <div className="sticky left-0 z-10 w-[152px] lg:w-[178px] flex-none border-r border-white/[0.06] px-2.5 py-2 flex flex-col justify-between bg-[#0c1118]">
                        <div className="flex flex-col gap-[1px] min-w-0">
                          <div className="flex items-center gap-1.5 text-[10px] font-medium tracking-[0.01em] text-[#cad6e2] truncate">
                            <span className="truncate">
                              Track {ti + 1} - {tr.name}
                            </span>
                          </div>
                          <span className="text-[8.5px] text-[#5d7085] truncate">
                            {(() => {
                              const bound = (tr.sourceIds ?? [])
                                .map((id) => emitters?.find((e) => e.id === id))
                                .filter((e): e is SpatialEmitter => Boolean(e));
                              if (bound.length === 0) return 'keine Quelle';
                              const names = bound.map((e) => e.name).join(', ');
                              return `${bound.length} Quelle${bound.length === 1 ? '' : 'n'} · ${names}`;
                            })()}
                          </span>
                        </div>
                        <div className="flex items-center gap-[4px]">
                          {onDeleteTrackSource && (
                            <button
                              type="button"
                              onClick={() => onDeleteTrackSource(tr.id)}
                              title="Objekt löschen (entfernt es links aus der Liste)"
                              aria-label="Objekt löschen"
                              className="w-[15px] h-[15px] grid place-items-center rounded-[3px] border border-transparent text-[#6b7d90] hover:text-[#ff8f8f] hover:bg-red-400/10 hover:border-red-400/30 transition-colors cursor-pointer"
                            >
                              <X className="w-[9px] h-[9px] pointer-events-none" />
                            </button>
                          )}
                          {(
                            [
                              { key: 'muted', label: 'M', title: 'Spur stummschalten' },
                              { key: 'solo', label: 'S', title: 'Spur solo' },
                            ] as const
                          ).map((btn) => {
                            const on = tr[btn.key];
                            return (
                              <button
                                key={btn.key}
                                type="button"
                                title={btn.title}
                                onClick={() => onToggleTrackFlag(tr.id, btn.key)}
                                className={`w-[18px] h-[18px] rounded-[4px] border grid place-items-center text-[8.5px] font-semibold cursor-pointer transition-colors ${
                                  on
                                    ? 'bg-white/[0.18] border-white/[0.25] text-white'
                                    : 'bg-white/[0.03] border-white/[0.07] text-[#7f93a6] hover:bg-white/[0.09] hover:text-white'
                                }`}
                              >
                                {btn.label}
                              </button>
                            );
                          })}

                          <div
                            role="slider"
                            aria-label={`${tr.name} Pegel`}
                            aria-valuemin={0}
                            aria-valuemax={100}
                            aria-valuenow={Math.round(tr.level * 100)}
                            onPointerDown={(e) => {
                              const el = e.currentTarget;
                              el.setPointerCapture(e.pointerId);
                              const update = (cx: number) => {
                                const r = el.getBoundingClientRect();
                                const v = Math.max(0, Math.min(1, (cx - r.left) / Math.max(1, r.width)));
                                onUpdateTrackLevel(tr.id, Number(v.toFixed(2)));
                              };
                              update(e.clientX);
                              const onMove = (ev: PointerEvent) => update(ev.clientX);
                              const onUp = () => {
                                window.removeEventListener('pointermove', onMove);
                                window.removeEventListener('pointerup', onUp);
                              };
                              window.addEventListener('pointermove', onMove);
                              window.addEventListener('pointerup', onUp);
                            }}
                            className="flex-1 h-[12px] flex items-center mx-1.5 cursor-pointer relative"
                          >
                            <div className="w-full h-[2.5px] rounded-full bg-white/[0.11] relative">
                              <div
                                className="absolute left-0 top-0 bottom-0 rounded-full bg-[#94a3b8]/70"
                                style={{ width: `${Math.round(tr.level * 100)}%` }}
                              />
                              <span
                                className="absolute top-1/2 -translate-y-1/2 -translate-x-1/2 w-[7px] h-[7px] rounded-full bg-[#cbd5e1] shadow-[0_0_4px_rgba(0,0,0,0.6)]"
                                style={{ left: `${Math.round(tr.level * 100)}%` }}
                              />
                            </div>
                          </div>

                          <button
                            type="button"
                            title="Automation Bypass"
                            onClick={() => onToggleTrackFlag(tr.id, 'bypass')}
                            className={`w-[16px] h-[16px] grid place-items-center cursor-pointer transition-colors ${
                              tr.bypass ? 'text-[#4f6072]' : 'text-[#8497ab] hover:text-white'
                            }`}
                          >
                            <Gauge className="w-3 h-3" />
                          </button>
                        </div>
                      </div>

                      <div
                        className="flex-1 relative min-w-0 overflow-hidden"
                        style={{ minWidth: `${laneScalePct}%` }}
                      >
                        <TrackLaneCanvas
                          track={tr}
                          activeTool={activeTool}
                          snapMagnet={snapMagnet}
                          showCurve={showCurve}
                          snapGrid={snapGrid}
                          onScrubPlayhead={onScrubPlayhead}
                          onUpdateAutomation={(nextAuto) =>
                            onUpdateTrackAutomation(tr.id, nextAuto)
                          }
                          onUpdateRegions={(nextRegions) =>
                            onUpdateTrackRegions(tr.id, nextRegions)
                          }
                          spatialPath={
                            emitters?.find((e) => e.id === tr.sourceIds?.[0])?.spatialPath ?? []
                          }
                          onUpdateSpatialPath={(path) =>
                            onUpdateSpatialPath?.(tr.id, path)
                          }
                        />
                        <div
                          className="absolute top-0 bottom-0 w-[1.5px] bg-[#38bdf8]/80 shadow-[0_0_6px_rgba(56,189,248,0.65)] pointer-events-none"
                          style={{ left: `${playheadPct}%` }}
                        />
                      </div>
                    </div>
                  ))}
                </div>
              </div>
            ) : (
              /* ============ FLOATING PROMPT VIEW ============ */
              <div className="flex flex-col items-center pointer-events-none">
                {variantsOpen && (
                  <div className="pointer-events-auto w-full mb-2.5 bg-gradient-to-b from-[#141a23] to-[#101620] border border-white/[0.085] rounded-[14px] shadow-[0_22px_50px_-30px_rgba(0,0,0,0.95)] overflow-hidden">
                    <div className="flex flex-wrap items-center gap-2 px-[13px] pt-[10px] pb-[8px] border-b border-white/[0.05]">
                      <div className="flex flex-col min-w-0 max-w-[52%]">
                        <span className="text-[12.5px] font-semibold text-[#e8eef6] truncate">
                          {variantTitle}
                        </span>
                        {sceneStatusMsg && (
                          <span className="text-[10px] text-emerald-300 truncate">
                            {sceneStatusMsg}
                          </span>
                        )}
                      </div>
                      <div className="ml-auto flex items-center gap-2">
                        <label className="text-[9.5px] text-[#6e8196] hidden sm:inline">Ziel-Spur:</label>
                        <select
                          value={targetTrackId}
                          onChange={(e) => setTargetTrackId(e.target.value)}
                          className="h-[24px] px-2 rounded-[6px] bg-[#0b1017] border border-white/[0.1] text-[10px] text-[#dde5ee] outline-none cursor-pointer"
                        >
                          {tracks.map((tr, i) => (
                            <option key={tr.id} value={tr.id}>
                              Track {i + 1} · {tr.name}
                            </option>
                          ))}
                        </select>
                        <button
                          type="button"
                          onClick={() => onSetMode('timeline')}
                          className="px-2 py-1 rounded-[5px] bg-white/[0.06] hover:bg-white/[0.12] text-[9.5px] text-[#cbd5e1] cursor-pointer whitespace-nowrap"
                        >
                          Zur Timeline
                        </button>
                        <button
                          type="button"
                          onClick={() => {
                            realAudioRef.current?.pause();
                            realAudioRef.current = null;
                            setPlayingVariant(null);
                            setVariantsOpen(false);
                          }}
                          aria-label="Schliessen"
                          className="w-[22px] h-[22px] grid place-items-center text-[#4f6072] hover:text-white hover:bg-white/[0.07] rounded-[6px] cursor-pointer"
                        >
                          <X className="w-3 h-3" />
                        </button>
                      </div>
                    </div>
                    <div className="px-2 py-1.5 flex flex-col gap-[5px]">
                      {(sfxBusy || sfxError) && (
                        <div
                          className={`mx-[9px] mb-[6px] flex items-center gap-2 rounded-[8px] border px-2 py-[6px] text-[9.5px] ${
                            sfxError
                              ? 'border-red-400/30 bg-red-400/[0.07] text-red-200'
                              : 'border-sky-400/25 bg-sky-400/[0.06] text-sky-200'
                          }`}
                        >
                          {sfxBusy && (
                            <span className="w-2 h-2 rounded-full bg-sky-400 animate-pulse" />
                          )}
                          <span className="flex-1">
                            {sfxError
                              ? sfxError
                              : 'ElevenLabs erzeugt den Klang … (kostet Guthaben)'}
                          </span>
                        </div>
                      )}

                      {variants.map((v) => {
                        const playing = playingVariant === v.n;
                        const starred = starredVariants.includes(v.n);
                        const added = addedVariants.includes(v.n);
                        return (
                          <div
                            key={v.n}
                            className={`flex items-center gap-[10px] px-[9px] py-[7px] border rounded-[10px] transition-colors ${
                              added
                                ? 'border-emerald-400/40 bg-emerald-400/[0.06]'
                                : 'border-white/[0.07] bg-white/[0.018] hover:bg-white/[0.045] hover:border-white/[0.13]'
                            }`}
                          >
                            <button
                              type="button"
                              onClick={() => {
                                const next = playing ? null : v.n;
                                setPlayingVariant(next);
                                if (next !== null) {
                                  const clipUrl = sfxAudio[v.n - 1] ?? sfxAudio[0];
                                  if (clipUrl) {
                                    realAudioRef.current?.pause();
                                    const el = new Audio(clipUrl);
                                    el.play().catch(() => onAuditionVariant?.(v));
                                    realAudioRef.current = el;
                                  } else {
                                    onAuditionVariant?.(v);
                                  }
                                  window.setTimeout(() => {
                                    setPlayingVariant((cur) => (cur === v.n ? null : cur));
                                  }, 2600);
                                }
                              }}
                              title="Variante anhören"
                              className={`w-7 h-7 rounded-full grid place-items-center flex-none cursor-pointer transition-colors ${
                                playing
                                  ? 'bg-white text-[#0a0d11]'
                                  : 'bg-white/[0.09] text-[#dfe7f0] hover:bg-white/[0.18] hover:text-white'
                              }`}
                            >
                              {playing ? <Pause className="w-3 h-3" /> : <Play className="w-3 h-3 ml-0.5" />}
                            </button>
                            <span className="font-mono-tabular text-[11.5px] font-semibold text-[#94a3b8] min-w-[16px]">
                              {v.n}
                            </span>
                            <div className="min-w-[130px] max-w-[180px] flex flex-col">
                              <span className="text-[11px] font-medium text-[#e6eef7] truncate">
                                {v.name}
                              </span>
                              <span className="text-[9px] text-[#6e8196] truncate">
                                {v.description}
                              </span>
                            </div>
                            <div className="flex-1 min-w-[56px] h-[22px] hidden sm:flex items-center gap-[1.5px] opacity-80">
                              {v.audioState === 'pending' && (
                                <span className="text-[9px] text-[#54687c] italic">
                                  wird generiert …
                                </span>
                              )}
                              {v.audioState === 'error' && (
                                <span className="text-[9px] text-red-300/80 italic">
                                  fehlgeschlagen
                                </span>
                              )}
                              {(v.audioBars ?? []).map((h, i) => (
                                <i
                                  key={i}
                                  className="block w-[2px] rounded-[1px] flex-none"
                                  style={{
                                    height: `${Math.max(4, h * 100)}%`,
                                    backgroundColor: playing ? v.color : 'rgba(255,255,255,0.42)',
                                  }}
                                />
                              ))}
                            </div>
                            <span className="font-mono-tabular text-[11px] font-medium text-[#aebbc9] min-w-[32px] text-right">
                              {v.dur}
                            </span>
                            <button
                              type="button"
                              onClick={() => {
                                onAddVariantToTrack?.(v, targetTrackId);
                                setAddedVariants((prev) =>
                                  prev.includes(v.n) ? prev : [...prev, v.n],
                                );
                              }}
                              className={`px-2.5 py-1 rounded-[6px] text-[10px] font-semibold border transition-colors cursor-pointer whitespace-nowrap ${
                                added
                                  ? 'bg-emerald-500/25 border-emerald-400/50 text-emerald-200'
                                  : 'bg-sky-400/15 border-sky-400/35 text-sky-200 hover:bg-sky-400/25'
                              }`}
                            >
                              {added ? 'Im Track ✓' : '+ Zum Track'}
                            </button>
                            <button
                              type="button"
                              title="Als WAV herunterladen"
                              onClick={() => onDownloadVariant?.(v, v.name)}
                              className="w-6 h-6 grid place-items-center text-[#4f6072] hover:text-white hover:bg-white/[0.07] rounded-[5px] cursor-pointer"
                            >
                              <Download className="w-3.5 h-3.5" />
                            </button>
                            <button
                              type="button"
                              title="Merken"
                              onClick={() =>
                                setStarredVariants((prev) =>
                                  prev.includes(v.n)
                                    ? prev.filter((x) => x !== v.n)
                                    : [...prev, v.n],
                                )
                              }
                              className={`w-6 h-6 grid place-items-center hover:bg-white/[0.07] rounded-[5px] cursor-pointer ${
                                starred ? 'text-white' : 'text-[#4f6072] hover:text-white'
                              }`}
                            >
                              <Star className={`w-3.5 h-3.5 ${starred ? 'fill-current' : ''}`} />
                            </button>
                          </div>
                        );
                      })}
                    </div>
                  </div>
                )}

                {agentSlot}

                <div
                  onDragOver={(e) => e.preventDefault()}
                  onDrop={(e) => {
                    e.preventDefault();
                    const file = e.dataTransfer.files?.[0];
                    handleFile(file);
                  }}
                  className={`pointer-events-auto w-full flex flex-col bg-gradient-to-b from-[#161d27] via-[#121821] to-[#101620] border rounded-[16px] p-[6px] shadow-[0_1px_0_rgba(255,255,255,0.05)_inset,0_22px_50px_-30px_rgba(0,0,0,0.95)] transition-all ${
                    recording
                      ? 'border-rose-400/55'
                      : 'border-white/[0.085] focus-within:border-white/[0.28]'
                  }`}
                >
                  <div className="flex items-center gap-2.5 px-1 pt-0.5 pb-1.5">
                    <div
                      className="inline-flex p-[2px] gap-[2px] bg-[#0b1017] border border-white/[0.08] rounded-[7px]"
                      role="tablist"
                    >
                      <button
                        type="button"
                        onClick={() => onSetMode('timeline')}
                        className="px-3 py-[4px] rounded-[5px] text-[9.5px] font-semibold tracking-[0.13em] uppercase text-[#6e8196] hover:text-[#dde5ee] cursor-pointer"
                      >
                        Timeline
                      </button>
                      <button
                        type="button"
                        className="px-3 py-[4px] rounded-[5px] text-[9.5px] font-semibold tracking-[0.13em] uppercase text-[#e6eef7] bg-[#242f3e] shadow-[0_1px_0_rgba(255,255,255,0.08)_inset] cursor-pointer"
                      >
                        Prompt
                      </button>
                    </div>
                    <span className="flex-1" />
                    <button
                      type="button"
                      onClick={() => onSetMode('timeline')}
                      title="Zurück zur Timeline"
                      aria-label="Zurück zur Timeline"
                      className="w-6 h-6 grid place-items-center rounded-[6px] text-[#4f6072] hover:text-[#dde5ee] hover:bg-white/[0.06] cursor-pointer"
                    >
                      <ChevronDown className="w-3 h-3" />
                    </button>
                  </div>

                  {attachedImage && (
                    <div className="flex flex-wrap gap-2 px-1.5 pt-1 pb-0.5">
                      <div className="relative w-14 h-14 rounded-[10px] overflow-hidden border border-white/[0.1] bg-[#0b1016] cursor-pointer">
                        <img
                          src={attachedImage.url}
                          alt={attachedImage.name}
                          onClick={() => setLightboxUrl(attachedImage.url)}
                          className="w-full h-full object-cover"
                        />
                        <button
                          type="button"
                          onClick={() => setAttachedImage(null)}
                          aria-label="Entfernen"
                          className="absolute top-[3px] right-[3px] w-4 h-4 rounded-full bg-black/75 text-white grid place-items-center cursor-pointer"
                        >
                          <X className="w-2.5 h-2.5" />
                        </button>
                      </div>
                    </div>
                  )}

                  {!recording ? (
                    <textarea
                      ref={textareaRef}
                      rows={1}
                      value={promptText}
                      placeholder={placeholderByMode}
                      onChange={(e) => {
                        setPromptText(e.target.value);
                        e.target.style.height = 'auto';
                        e.target.style.height = `${Math.min(e.target.scrollHeight, 140)}px`;
                      }}
                      onKeyDown={(e) => {
                        if (e.key === 'Enter' && !e.shiftKey) {
                          e.preventDefault();
                          handleSend();
                        }
                      }}
                      className="w-full border-0 outline-none resize-none bg-transparent text-[#e6eef7] placeholder:text-[#61748a] text-[13.5px] leading-[1.5] px-2.5 pt-2 pb-1.5 min-h-[38px] max-h-[140px]"
                    />
                  ) : (
                    <div className="flex flex-col items-center justify-center pt-2.5 pb-1 px-1">
                      <div className="flex items-center gap-2 mb-2">
                        <span className="w-[7px] h-[7px] rounded-full bg-rose-400" />
                        <span className="font-mono-tabular text-xs text-white/85">
                          {String(Math.floor(recSec / 60)).padStart(2, '0')}:
                          {String(recSec % 60).padStart(2, '0')}
                        </span>
                      </div>
                      <div className="flex items-center justify-center gap-[2px] h-[34px] w-full px-1.5">
                        {Array.from({ length: 34 }).map((_, i) => (
                          <i
                            key={i}
                            className="block w-[2px] rounded-[2px] bg-white/55 rec-bar-anim"
                            style={{
                              height: `${24 + ((i * 29) % 72)}%`,
                              animationDelay: `${i * 0.045}s`,
                              animationDuration: `${0.6 + (i % 5) * 0.1}s`,
                            }}
                          />
                        ))}
                      </div>
                    </div>
                  )}

                  <div className="flex items-center justify-between gap-2 px-1 pt-0.5">
                    <div
                      className={`flex items-center gap-0.5 ${
                        recording ? 'opacity-0 pointer-events-none' : ''
                      }`}
                    >
                      <button
                        type="button"
                        onClick={() => fileInputRef.current?.click()}
                        title="Bild anhängen"
                        className="w-[30px] h-[30px] rounded-full grid place-items-center text-[#8497ab] hover:bg-white/[0.06] hover:text-[#d3dfeb] cursor-pointer"
                      >
                        <Paperclip className="w-4 h-4" />
                      </button>

                      {[
                        { id: 'search', label: 'Suche', icon: Globe },
                        { id: 'think', label: 'Denken', icon: Lightbulb },
                        { id: 'canvas', label: 'Welt', icon: Layers },
                      ].map((m) => {
                        const Icon = m.icon;
                        const on = promptModes.includes(m.id);
                        return (
                          <button
                            key={m.id}
                            type="button"
                            onClick={() => togglePromptMode(m.id)}
                            className={`h-[30px] rounded-full inline-flex items-center gap-1.5 px-2 text-[11px] font-semibold border transition-all cursor-pointer ${
                              on
                                ? 'bg-white/[0.10] border-white/[0.55] text-[#f2f5f8]'
                                : 'border-transparent text-[#8497ab] hover:text-[#d3dfeb]'
                            }`}
                          >
                            <Icon className="w-[15px] h-[15px]" />
                            {on && <span>{m.label}</span>}
                          </button>
                        );
                      })}
                    </div>

                    <button
                      type="button"
                      onClick={handleSend}
                      title={
                        recording
                          ? 'Aufnahme stoppen'
                          : promptText.trim() || attachedImage
                            ? 'Senden (Enter)'
                            : 'Sprachnachricht'
                      }
                      className={`w-[30px] h-[30px] rounded-full grid place-items-center cursor-pointer transition-all ${
                        recording
                          ? 'text-rose-400 hover:bg-rose-500/15'
                          : promptText.trim() || attachedImage
                            ? 'bg-gradient-to-b from-white to-[#dbe3ec] text-[#0a0d11] shadow-[0_0_18px_-5px_rgba(255,255,255,0.6)]'
                            : 'text-[#8497ab] hover:bg-white/[0.06] hover:text-[#d3dfeb]'
                      }`}
                    >
                      {recording ? (
                        <span className="w-3 h-3 rounded-[2px] bg-current" />
                      ) : promptText.trim() || attachedImage ? (
                        <ArrowUp className="w-4 h-4" />
                      ) : (
                        <Mic className="w-4 h-4" />
                      )}
                    </button>
                  </div>
                </div>

                <div className="pointer-events-none flex items-center justify-center gap-1.5 pt-1.5 text-[10px] font-medium tracking-[0.11em] uppercase text-[#4f6072]">
                  <kbd className="font-mono-tabular text-[9.5px] px-1.5 py-0.5 rounded bg-white/[0.055] border border-white/[0.065] text-[#7c8fa3]">
                    Enter
                  </kbd>
                  <span>senden</span>
                  <span aria-hidden="true">·</span>
                  <kbd className="font-mono-tabular text-[9.5px] px-1.5 py-0.5 rounded bg-white/[0.055] border border-white/[0.065] text-[#7c8fa3]">
                    Shift
                  </kbd>
                  <span>+</span>
                  <kbd className="font-mono-tabular text-[9.5px] px-1.5 py-0.5 rounded bg-white/[0.055] border border-white/[0.065] text-[#7c8fa3]">
                    Enter
                  </kbd>
                  <span>neue Zeile</span>
                </div>
              </div>
            )}
          </div>
        )}

        <input
          ref={fileInputRef}
          type="file"
          accept="image/*"
          hidden
          onChange={(e) => {
            handleFile(e.target.files?.[0]);
            e.target.value = '';
          }}
        />
      </section>

      {lightboxUrl && (
        <div
          className="fixed inset-0 z-50 grid place-items-center bg-black/75 p-6"
          onClick={() => setLightboxUrl(null)}
        >
          <button
            type="button"
            onClick={() => setLightboxUrl(null)}
            aria-label="Schliessen"
            className="absolute top-4 right-4 w-8 h-8 rounded-full border border-white/[0.16] bg-[#1f2023] text-[#e6eef7] grid place-items-center cursor-pointer"
          >
            <X className="w-4 h-4" />
          </button>
          <img
            src={lightboxUrl}
            alt="Vorschau"
            className="max-w-[90vw] max-h-[80vh] rounded-[14px] shadow-2xl"
          />
        </div>
      )}
    </>
  );
}
