import type { CameraShot } from '../three/filmShots';
import { sequenceDuration, SHOT_LIMITS } from '../three/filmShots';

/**
 * Filmregie: a shot list captured from the live camera, playable as a move and
 * exportable as JSON. It does not render video — it produces the storyboard the
 * renderer would consume, which is the part that has to be right first.
 */
export interface FilmPanelProps {
  shots: CameraShot[];
  playing: boolean;
  playheadSec: number;
  onCapture: () => void;
  onPlay: () => void;
  onStop: () => void;
  onRemove: (id: string) => void;
  onDownload: () => void;
  /** Record the shot list to a video file in the browser. */
  onRecord: () => void;
  rendering: boolean;
  /** 0..1 progress while recording. */
  progress: number;
  onMoveShot: (id: string, direction: -1 | 1) => void;
  onChangeShot: (id: string, patch: Partial<Pick<CameraShot, 'durationSec' | 'fov'>>) => void;
  collapsed: boolean;
  onToggleCollapse: () => void;
}

export function FilmPanel({
  shots,
  playing,
  playheadSec,
  onCapture,
  onPlay,
  onStop,
  onRemove,
  onDownload,
  onRecord,
  rendering,
  progress,
  onMoveShot,
  onChangeShot,
  collapsed,
  onToggleCollapse,
}: FilmPanelProps) {
  const total = sequenceDuration(shots);
  const canPlay = shots.length >= 2;

  return (
    <section className="studio-panel flex flex-col min-h-0" aria-label="Filmregie">
      <div className="flex-none h-[30px] flex items-center gap-2 px-2.5 border-b border-white/[0.06]">
        <span className="text-[9.5px] font-semibold tracking-[0.18em] uppercase text-[#7c8fa3]">
          Filmregie · Kamerashots
        </span>
        <span className="text-[8.5px] text-[#54687c]">
          {shots.length}/{SHOT_LIMITS.maxShots} · {total.toFixed(1)} s
        </span>
        <span className="flex-1" />
        <button
          type="button"
          onClick={onToggleCollapse}
          className="w-[20px] h-[20px] grid place-items-center rounded-[5px] text-[#4f6072] hover:text-[#dde5ee] cursor-pointer"
        >
          {collapsed ? '▸' : '▾'}
        </button>
      </div>

      {!collapsed && (
        <div className="flex-1 min-h-0 flex flex-col">
          <div className="flex-none flex items-center gap-1 px-2 py-1.5 border-b border-white/[0.05]">
            <button
              type="button"
              onClick={onCapture}
              disabled={playing || shots.length >= SHOT_LIMITS.maxShots}
              className="px-2 py-[3px] rounded-[5px] border border-sky-400/40 bg-sky-400/10 text-[8.5px] uppercase tracking-[0.06em] text-sky-200 hover:bg-sky-400/20 disabled:opacity-40 disabled:cursor-not-allowed cursor-pointer"
            >
              Blick aufnehmen
            </button>
            <button
              type="button"
              onClick={playing ? onStop : onPlay}
              disabled={!canPlay && !playing}
              className="px-2 py-[3px] rounded-[5px] border border-emerald-400/40 bg-emerald-400/10 text-[8.5px] uppercase tracking-[0.06em] text-emerald-200 hover:bg-emerald-400/20 disabled:opacity-40 disabled:cursor-not-allowed cursor-pointer"
            >
              {playing ? 'Stopp' : 'Kamerafahrt'}
            </button>
            <button
              type="button"
              onClick={onRecord}
              disabled={!canPlay || rendering}
              title="Nimmt die Kamerafahrt als Videodatei auf (mit Ton)"
              className="px-2 py-[3px] rounded-[5px] border border-amber-400/40 bg-amber-400/10 text-[8.5px] uppercase tracking-[0.06em] text-amber-200 hover:bg-amber-400/20 disabled:opacity-40 disabled:cursor-not-allowed cursor-pointer"
            >
              {rendering ? `Aufnahme ${Math.round(progress * 100)}%` : 'Als Video'}
            </button>
            <span className="flex-1" />
            <button
              type="button"
              onClick={onDownload}
              disabled={shots.length === 0}
              className="px-2 py-[3px] rounded-[5px] border border-white/[0.1] text-[8.5px] uppercase tracking-[0.06em] text-[#9fb2c6] hover:text-white hover:bg-white/[0.06] disabled:opacity-40 cursor-pointer"
            >
              Storyboard JSON
            </button>
          </div>

          <div className="studio-scroll flex-1 min-h-0 overflow-y-auto p-1.5 flex flex-col gap-1">
            {shots.length === 0 && (
              <div className="rounded-[7px] border border-dashed border-white/[0.09] px-2 py-3 text-[9px] leading-relaxed text-[#5d7085]">
                Noch keine Shots. Stelle die Kamera ein und drücke „Blick aufnehmen".
              </div>
            )}
            {shots.map((shot, index) => (
              <div
                key={shot.id}
                className={`rounded-[7px] border px-2 py-1.5 flex items-center gap-1.5 ${
                  playing && playheadSec >= 0
                    ? 'border-white/[0.09] bg-white/[0.02]'
                    : 'border-white/[0.07] bg-white/[0.015]'
                }`}
              >
                <span className="w-[14px] text-[8.5px] text-[#54687c]">{index + 1}</span>
                <span className="flex-1 truncate text-[9px] text-[#cad6e2]">{shot.name}</span>
                <label className="flex items-center gap-0.5">
                  <span className="text-[7.5px] uppercase text-[#6b7d90]">s</span>
                  <input
                    type="number"
                    min={SHOT_LIMITS.minDurationSec}
                    max={SHOT_LIMITS.maxDurationSec}
                    step={0.5}
                    value={shot.durationSec}
                    onChange={(e) => onChangeShot(shot.id, { durationSec: Number(e.target.value) })}
                    className="w-[34px] rounded-[3px] border border-white/[0.09] bg-white/[0.03] px-1 text-[8.5px] text-[#dbe5ef] outline-none"
                  />
                </label>
                <label className="flex items-center gap-0.5">
                  <span className="text-[7.5px] uppercase text-[#6b7d90]">fov</span>
                  <input
                    type="number"
                    min={SHOT_LIMITS.minFov}
                    max={SHOT_LIMITS.maxFov}
                    step={1}
                    value={shot.fov}
                    onChange={(e) => onChangeShot(shot.id, { fov: Number(e.target.value) })}
                    className="w-[30px] rounded-[3px] border border-white/[0.09] bg-white/[0.03] px-1 text-[8.5px] text-[#dbe5ef] outline-none"
                  />
                </label>
                <button
                  type="button"
                  onClick={() => onMoveShot(shot.id, -1)}
                  disabled={index === 0}
                  className="text-[#6b7d90] hover:text-white disabled:opacity-30 cursor-pointer text-[9px]"
                >
                  ↑
                </button>
                <button
                  type="button"
                  onClick={() => onMoveShot(shot.id, 1)}
                  disabled={index === shots.length - 1}
                  className="text-[#6b7d90] hover:text-white disabled:opacity-30 cursor-pointer text-[9px]"
                >
                  ↓
                </button>
                <button
                  type="button"
                  onClick={() => onRemove(shot.id)}
                  className="text-[#6b7d90] hover:text-red-300 cursor-pointer text-[9px]"
                >
                  ✕
                </button>
              </div>
            ))}
          </div>
        </div>
      )}
    </section>
  );
}
