import { ChevronDown, ChevronLeft, ImagePlus, RotateCcw } from 'lucide-react';
import { useRef, useState } from 'react';
import type {
  AcousticAbsorption,
  ChoreoPreset,
  MaterialMode,
  RoomPreset,
  HrtfModel,
  OrbStateMode,
  RoomAcoustics,
  SpatialEmitter,
} from '../types/studio';
import { generateCharacterPortraitUrl } from '../utils/characterAvatars';
import { HeadSoundstage3D } from './HeadSoundstage3D';
import { buildChoreoPath, CHOREO_LABELS } from '../audio/choreography';
import { OrbCanvas } from './OrbCanvas';

interface ParametersPanelProps {
  emitters: SpatialEmitter[];
  selected: SpatialEmitter;
  acoustics: RoomAcoustics;
  orbState: OrbStateMode;
  heroLevel: number;
  stereoLevels: [number, number];
  collapsed: boolean;
  onToggleCollapse: () => void;
  onResetSelected: () => void;
  onChangeOrbState: (state: OrbStateMode) => void;
  onUpdateEmitter: (id: string, patch: Partial<SpatialEmitter>) => void;
  onUpdateAcoustics: (patch: Partial<RoomAcoustics>) => void;
}

const STATE_NAMES: Record<OrbStateMode, string> = {
  0: 'idle',
  1: 'listen',
  2: 'think',
  3: 'speak',
};

interface InteractiveKnobProps {
  label: string;
  value: number;
  color?: string;
  displayText: string;
  onChange: (nextNorm: number) => void;
  onReset?: () => void;
}

function InteractiveKnob({
  label,
  value,
  color = '#f2f5f8',
  displayText,
  onChange,
  onReset,
}: InteractiveKnobProps) {
  const [dragging, setDragging] = useState(false);
  const startYRef = useRef(0);
  const startValRef = useRef(value);

  const frac = Math.max(0.001, Math.min(0.999, value));
  const R = 14.5;
  const C = 19;
  const a0 = -220;
  const a1 = 40;
  const ang = a0 + (a1 - a0) * frac;
  const rad = (ang * Math.PI) / 180;
  const x = C + R * Math.cos(rad);
  const y = C + R * Math.sin(rad);
  const large = (a1 - a0) * frac > 180 ? 1 : 0;
  const sx = C + R * Math.cos((a0 * Math.PI) / 180);
  const sy = C + R * Math.sin((a0 * Math.PI) / 180);
  const ex = C + R * Math.cos((a1 * Math.PI) / 180);
  const ey = C + R * Math.sin((a1 * Math.PI) / 180);
  const ix = C + 8.5 * Math.cos(rad);
  const iy = C + 8.5 * Math.sin(rad);

  return (
    <div
      role="slider"
      tabIndex={0}
      aria-label={label}
      aria-valuemin={0}
      aria-valuemax={100}
      aria-valuenow={Math.round(frac * 100)}
      title={`${label}: ${displayText} (Doppelklick = Zurücksetzen)`}
      onPointerDown={(e) => {
        e.preventDefault();
        (e.currentTarget as HTMLElement).setPointerCapture(e.pointerId);
        setDragging(true);
        startYRef.current = e.clientY;
        startValRef.current = frac;
      }}
      onPointerMove={(e) => {
        if (!dragging) return;
        const dy = startYRef.current - e.clientY;
        const next = Math.max(0, Math.min(1, startValRef.current + dy / 130));
        onChange(next);
      }}
      onPointerUp={(e) => {
        if (dragging) {
          (e.currentTarget as HTMLElement).releasePointerCapture(e.pointerId);
          setDragging(false);
        }
      }}
      onWheel={(e) => {
        e.preventDefault();
        const delta = e.deltaY < 0 ? 0.03 : -0.03;
        onChange(Math.max(0, Math.min(1, frac + delta)));
      }}
      onDoubleClick={onReset}
      className="group relative flex flex-col items-center gap-[5px] min-w-0 cursor-ns-resize select-none focus-visible:outline-2 focus-visible:outline-sky-400 rounded"
    >
      <svg width="38" height="38" viewBox="0 0 38 38" className="overflow-visible">
        <path
          d={`M${sx.toFixed(2)} ${sy.toFixed(2)} A${R} ${R} 0 1 1 ${ex.toFixed(2)} ${ey.toFixed(2)}`}
          fill="none"
          stroke="rgba(255,255,255,0.085)"
          strokeWidth="3.2"
          strokeLinecap="round"
        />
        <path
          d={`M${sx.toFixed(2)} ${sy.toFixed(2)} A${R} ${R} 0 ${large} 1 ${x.toFixed(2)} ${y.toFixed(2)}`}
          fill="none"
          stroke={color}
          strokeWidth="3.2"
          strokeLinecap="round"
        />
        <circle
          cx="19"
          cy="19"
          r="8.5"
          fill="rgba(255,255,255,0.045)"
          stroke={dragging ? color : 'rgba(255,255,255,0.09)'}
          strokeWidth="1"
        />
        <line
          x1="19"
          y1="19"
          x2={ix.toFixed(2)}
          y2={iy.toFixed(2)}
          stroke={color}
          strokeWidth="1.6"
          strokeLinecap="round"
        />
      </svg>
      <div className="w-full text-[7.5px] tracking-[0.07em] uppercase text-[#7c8fa3]/90 text-center leading-[1.2] truncate px-0.5">
        {dragging ? <span className="font-mono-tabular text-[#dde5ee]">{displayText}</span> : label}
      </div>
    </div>
  );
}

interface VerticalRailSliderProps {
  label: string;
  value: number;
  onChange: (next: number) => void;
}

function VerticalRailSlider({ label, value, onChange }: VerticalRailSliderProps) {
  const railRef = useRef<HTMLDivElement | null>(null);
  const [dragging, setDragging] = useState(false);

  const updateFromClientY = (clientY: number) => {
    const el = railRef.current;
    if (!el) return;
    const rect = el.getBoundingClientRect();
    const norm = 1 - (clientY - rect.top) / Math.max(1, rect.height);
    onChange(Math.max(0, Math.min(1, Number(norm.toFixed(2)))));
  };

  const pct = Math.round(Math.max(0, Math.min(1, value)) * 100);

  return (
    <div className="flex flex-col items-center gap-[6px] min-w-0 select-none">
      <div
        ref={railRef}
        role="slider"
        tabIndex={0}
        aria-label={label}
        aria-valuemin={0}
        aria-valuemax={100}
        aria-valuenow={pct}
        onPointerDown={(e) => {
          e.preventDefault();
          (e.currentTarget as HTMLElement).setPointerCapture(e.pointerId);
          setDragging(true);
          updateFromClientY(e.clientY);
        }}
        onPointerMove={(e) => {
          if (dragging) updateFromClientY(e.clientY);
        }}
        onPointerUp={(e) => {
          if (dragging) {
            (e.currentTarget as HTMLElement).releasePointerCapture(e.pointerId);
            setDragging(false);
          }
        }}
        className="relative w-[4px] h-[58px] rounded-[2px] bg-white/[0.09] cursor-ns-resize touch-none"
      >
        <div
          className="absolute left-0 right-0 bottom-0 rounded-[2px]"
          style={{
            height: `${pct}%`,
            background: 'linear-gradient(180deg, rgba(255,255,255,0.85), rgba(255,255,255,0.35))',
          }}
        />
        <div
          className="absolute left-1/2 -translate-x-1/2 translate-y-1/2 w-[12px] h-[5px] rounded-[2.5px] bg-[#e9eff6] shadow-[0_1px_3px_rgba(0,0,0,0.6)]"
          style={{ bottom: `${pct}%` }}
        />
      </div>
      <div className="w-full text-[7.5px] tracking-[0.07em] uppercase text-[#7c8fa3]/90 text-center leading-tight truncate px-0.5">
        {label}
      </div>
    </div>
  );
}

function SegmentedMeter({ label, level }: { label: string; level: number }) {
  const segments = 28;
  return (
    <div className="flex items-center gap-2 pb-1.5">
      <span className="font-mono-tabular text-[8.5px] font-medium tracking-[0.06em] text-[#7c8fa3]/90 whitespace-nowrap flex-none">
        {label}
      </span>
      <div className="flex-1 flex gap-[1.5px] items-end h-[13px] min-w-0">
        {Array.from({ length: segments }).map((_, i) => {
          const t = i / (segments - 1);
          const on = level > t * 0.92;
          const col = t < 0.55 ? '#4ade80' : t < 0.82 ? '#fbbf24' : '#ef4444';
          return (
            <i
              key={i}
              className="flex-1 h-full rounded-[1px] transition-colors duration-75"
              style={{ backgroundColor: on ? col : 'rgba(255,255,255,0.10)' }}
            />
          );
        })}
      </div>
      <span className="font-mono-tabular text-[8px] text-[#7c8fa3]/85 whitespace-nowrap">+6</span>
      <span className="font-mono-tabular text-[8px] text-[#7c8fa3]/85 whitespace-nowrap">-48</span>
    </div>
  );
}

export function ParametersPanel({
  emitters,
  selected,
  acoustics,
  orbState,
  heroLevel,
  stereoLevels,
  collapsed,
  onToggleCollapse,
  onResetSelected,
  onChangeOrbState,
  onUpdateEmitter,
  onUpdateAcoustics,
}: ParametersPanelProps) {
  const avatarInputRef = useRef<HTMLInputElement | null>(null);
  const dbText = `${(20 * Math.log10(Math.max(heroLevel, 1e-4))).toFixed(1)} dB`;

  const azNorm = (selected.azimuth + 180) / 360;
  const elNorm = (selected.elevation + 90) / 180;
  const distNorm = (selected.distance - 0.5) / 19.5;
  const isCharacter = selected.kind === 'character';

  return (
    <section
      id="right"
      className={`studio-panel ${collapsed ? 'collapsed' : ''}`}
      aria-label="Spatial Parameters"
    >
      {/* Header */}
      <div
        className={`relative z-[8] flex-none flex items-center gap-2 select-none ${
          collapsed
            ? 'h-full flex-col justify-center gap-2 p-0 border-b-0'
            : 'h-[38px] px-2.5 pl-3 border-b border-white/[0.065] bg-gradient-to-b from-white/[0.022] to-transparent'
        }`}
      >
        {!collapsed && (
          <>
            <span className="text-[10.5px] font-semibold tracking-[0.20em] uppercase text-[#7c8fa3] whitespace-nowrap">
              Parameters
            </span>
            <span className="flex-1" />
            <button
              type="button"
              onClick={onResetSelected}
              title="Zurücksetzen"
              aria-label="Zurücksetzen"
              className="w-[22px] h-[22px] grid place-items-center rounded-[6px] border border-transparent text-[#4f6072] hover:text-[#dde5ee] hover:bg-white/[0.045] hover:border-white/[0.1] transition-colors cursor-pointer"
            >
              <RotateCcw className="w-3 h-3" />
            </button>
          </>
        )}

        <button
          type="button"
          onClick={onToggleCollapse}
          title="Ein-/Ausklappen"
          aria-label="Ein-/Ausklappen"
          className="w-[22px] h-[22px] grid place-items-center rounded-[6px] border border-transparent text-[#4f6072] hover:text-[#dde5ee] hover:bg-white/[0.045] hover:border-white/[0.1] transition-transform duration-200 cursor-pointer"
          style={{
            transform: collapsed ? 'rotate(180deg)' : 'rotate(0deg)',
          }}
        >
          {collapsed ? (
            <ChevronLeft className="w-[11px] h-[11px]" />
          ) : (
            <ChevronDown className="w-[11px] h-[11px]" />
          )}
        </button>

        {collapsed && (
          <span
            className="text-[8.5px] tracking-[0.22em] uppercase text-[#4f6072] whitespace-nowrap"
            style={{ writingMode: 'vertical-rl', transform: 'rotate(180deg)' }}
          >
            Parameters
          </span>
        )}
      </div>

      {/* Body */}
      {!collapsed && (
        <div className="relative flex-1 min-h-0 overflow-hidden">
          <div className="studio-scroll absolute inset-0 overflow-y-auto overflow-x-hidden px-3 pt-2.5 pb-4">
            {/* Section: Spatial Orb OR Character Portrait */}
            <div className="flex items-center justify-between pb-1.5">
              <span className="text-[9.5px] tracking-[0.18em] uppercase text-[#4f6072]">
                {isCharacter ? 'Character' : 'Spatial Orb'}
              </span>
              <div className="inline-flex p-[2px] rounded-[6px] bg-white/[0.035] border border-white/[0.06]">
                {(['sound', 'character'] as const).map((k) => {
                  const on = selected.kind === k;
                  return (
                    <button
                      key={k}
                      type="button"
                      onClick={() => {
                        if (k === 'character' && !selected.avatarUrl) {
                          onUpdateEmitter(selected.id, {
                            kind: 'character',
                            avatarUrl: generateCharacterPortraitUrl(selected.seed, selected.color),
                          });
                        } else {
                          onUpdateEmitter(selected.id, { kind: k });
                        }
                      }}
                      className={`px-1.5 py-[2px] rounded-[4px] text-[7.5px] font-semibold uppercase tracking-[0.06em] cursor-pointer ${
                        on ? 'bg-white/[0.14] text-white' : 'text-[#6e8196] hover:text-[#dde5ee]'
                      }`}
                    >
                      {k === 'sound' ? 'Orb' : 'Bild'}
                    </button>
                  );
                })}
              </div>
            </div>

            <div className="flex flex-col items-center gap-2.5 pb-1">
              {isCharacter && selected.avatarUrl ? (
                <div className="relative group w-[112px] h-[112px] my-1.5">
                  <div
                    className="w-full h-full rounded-full p-[3px]"
                    style={{
                      background: `linear-gradient(135deg, ${selected.color}, rgba(255,255,255,0.35))`,
                      boxShadow: `0 0 22px ${selected.color}4d`,
                    }}
                  >
                    <img
                      src={selected.avatarUrl}
                      alt={selected.name}
                      className="w-full h-full rounded-full object-cover bg-[#0b1016]"
                    />
                  </div>
                  <button
                    type="button"
                    onClick={() => avatarInputRef.current?.click()}
                    title="Eigenes Charakter-Bild hochladen"
                    className="absolute bottom-0 right-0 w-7 h-7 rounded-full bg-[#141b26] border border-white/[0.18] text-[#dde5ee] hover:text-white hover:bg-[#1e293b] grid place-items-center shadow-lg cursor-pointer"
                  >
                    <ImagePlus className="w-3.5 h-3.5" />
                  </button>
                  <input
                    ref={avatarInputRef}
                    type="file"
                    accept="image/*"
                    hidden
                    onChange={(e) => {
                      const file = e.target.files?.[0];
                      if (!file) return;
                      const reader = new FileReader();
                      reader.onload = (ev) => {
                        if (typeof ev.target?.result === 'string') {
                          onUpdateEmitter(selected.id, {
                            kind: 'character',
                            avatarUrl: ev.target.result,
                          });
                        }
                      };
                      reader.readAsDataURL(file);
                      e.target.value = '';
                    }}
                  />
                </div>
              ) : (
                <div
                  className="relative w-[124px] h-[124px]"
                  style={{
                    filter: `drop-shadow(0 0 18px ${selected.color}44)`,
                  }}
                >
                  <OrbCanvas
                    color={selected.color}
                    size={280}
                    seed={selected.seed}
                    water={0.55}
                    level={heroLevel}
                    orbState={orbState}
                  />
                </div>
              )}

              <div className="w-full flex flex-col gap-[4px] px-2.5 py-2 border border-white/[0.055] rounded-[9px] bg-white/[0.018]">
                <div className="flex items-center justify-between text-[10px] gap-2">
                  <span className="text-[#4f6072] tracking-[0.08em] uppercase text-[8.5px]">
                    Quelle
                  </span>
                  <b className="font-mono-tabular text-[10px] font-medium text-[#dfe8f2] truncate">
                    {selected.name}
                    {selected.role ? ` (${selected.role})` : ''}
                  </b>
                </div>
                <div className="flex items-center justify-between text-[10px]">
                  <span className="text-[#4f6072] tracking-[0.08em] uppercase text-[8.5px]">
                    Pegel
                  </span>
                  <b className="font-mono-tabular text-[10px] font-medium text-[#dfe8f2]">
                    {dbText}
                  </b>
                </div>
                <div className="flex items-center justify-between text-[10px]">
                  <span className="text-[#4f6072] tracking-[0.08em] uppercase text-[8.5px]">
                    Zustand
                  </span>
                  <b className="font-mono-tabular text-[10px] font-medium text-[#dfe8f2]">
                    {STATE_NAMES[orbState]}
                  </b>
                </div>
              </div>

              {/* Orb State Switcher */}
              <div className="flex gap-[2px] w-full p-[3px] rounded-[8px] bg-white/[0.035] border border-white/[0.06]">
                {([0, 1, 2, 3] as OrbStateMode[]).map((st) => {
                  const labels = ['Idle', 'Listen', 'Think', 'Speak'];
                  const active = orbState === st;
                  return (
                    <button
                      key={st}
                      type="button"
                      onClick={() => onChangeOrbState(st)}
                      className={`flex-1 py-[5px] px-[2px] rounded-[5px] text-[9px] font-medium tracking-[0.05em] transition-colors cursor-pointer ${
                        active
                          ? 'bg-white/[0.13] text-white'
                          : 'text-[#7c8fa3] hover:text-[#e6eef7]'
                      }`}
                    >
                      {labels[st]}
                    </button>
                  );
                })}
              </div>
            </div>

            {/* Section: Bühne */}
            <div className="text-[9.5px] tracking-[0.18em] uppercase text-[#4f6072] pt-3 pb-2 mt-2.5 border-t border-white/[0.055]">
              Bühne
            </div>
            <div className="grid grid-cols-3 gap-2 pb-1">
              <InteractiveKnob
                label="Azimut"
                value={azNorm}
                color={selected.color}
                displayText={`${selected.azimuth >= 0 ? '+' : ''}${Math.round(selected.azimuth)}°`}
                onChange={(n) =>
                  onUpdateEmitter(selected.id, { azimuth: Math.round(n * 360 - 180) })
                }
                onReset={() => onUpdateEmitter(selected.id, { azimuth: 0 })}
              />
              <InteractiveKnob
                label="Elevation"
                value={elNorm}
                color={selected.color}
                displayText={`${selected.elevation >= 0 ? '+' : ''}${Math.round(selected.elevation)}°`}
                onChange={(n) =>
                  onUpdateEmitter(selected.id, { elevation: Math.round(n * 180 - 90) })
                }
                onReset={() => onUpdateEmitter(selected.id, { elevation: 10 })}
              />
              <InteractiveKnob
                label="Radius"
                value={distNorm}
                color={selected.color}
                displayText={`${selected.distance.toFixed(1)}m`}
                onChange={(n) =>
                  onUpdateEmitter(selected.id, {
                    distance: Number((0.5 + n * 19.5).toFixed(1)),
                  })
                }
                onReset={() => onUpdateEmitter(selected.id, { distance: 4.0 })}
              />
            </div>

            {/* Section: Raum */}
            <div className="text-[9.5px] tracking-[0.18em] uppercase text-[#4f6072] pt-3 pb-2 mt-2 border-t border-white/[0.055]">
              Raum
            </div>
            <div className="grid grid-cols-3 gap-2 pb-1">
              <InteractiveKnob
                label="Doppler"
                value={acoustics.doppler}
                displayText={`${Math.round(acoustics.doppler * 100)}%`}
                onChange={(v) =>
                  onUpdateAcoustics({ doppler: v, dopplerAmount: Math.round(v * 100) })
                }
                onReset={() => onUpdateAcoustics({ doppler: 0.3, dopplerAmount: 30 })}
              />
              <InteractiveKnob
                label="Raumgrösse"
                value={acoustics.roomSize}
                displayText={`${Math.round(acoustics.roomSize * 100)}%`}
                onChange={(v) =>
                  onUpdateAcoustics({ roomSize: v, reverbSize: Math.round(v * 100) })
                }
                onReset={() => onUpdateAcoustics({ roomSize: 0.71, reverbSize: 71 })}
              />
              <InteractiveKnob
                label="Hallzeit"
                value={acoustics.reverbTime}
                displayText={`${(acoustics.reverbTime * 4.2).toFixed(1)}s`}
                onChange={(v) => onUpdateAcoustics({ reverbTime: v })}
                onReset={() => onUpdateAcoustics({ reverbTime: 0.58 })}
              />
            </div>

            {/* Section: Ausbreitung */}
            <div className="text-[9.5px] tracking-[0.18em] uppercase text-[#4f6072] pt-3 pb-2 mt-2 border-t border-white/[0.055]">
              Ausbreitung
            </div>
            <div className="grid grid-cols-3 gap-2 py-1 pb-1.5">
              <VerticalRailSlider
                label="Breite"
                value={acoustics.width}
                onChange={(v) => {
                  onUpdateAcoustics({ width: v });
                  onUpdateEmitter(selected.id, { spread: Math.round(v * 100) });
                }}
              />
              <VerticalRailSlider
                label="Streuung"
                value={acoustics.elevScatter}
                onChange={(v) => onUpdateAcoustics({ elevScatter: v })}
              />
              <VerticalRailSlider
                label="LFE-Send"
                value={acoustics.lfeSend}
                onChange={(v) => onUpdateAcoustics({ lfeSend: v })}
              />
            </div>

            {/* Ausrichtung: Orb auf eine feste Richtung setzen (3D Sound Studio align) */}
            <div className="text-[9.5px] tracking-[0.18em] uppercase text-[#4f6072] pt-3 pb-2 mt-2 border-t border-white/[0.055]">
              Ausrichtung
            </div>
            <div className="grid grid-cols-4 gap-[2px]">
              {(
                [
                  { azi: 0, label: 'Vorne' },
                  { azi: 90, label: 'Rechts' },
                  { azi: 180, label: 'Hinten' },
                  { azi: -90, label: 'Links' },
                ] as const
              ).map((option) => (
                <button
                  key={option.label}
                  type="button"
                  onClick={() =>
                    onUpdateEmitter(selected.id, { azimuth: option.azi })
                  }
                  className="py-[4px] rounded-[5px] border border-white/[0.08] text-[8px] font-medium uppercase tracking-[0.03em] text-[#8ea4bd] hover:bg-white/[0.06] hover:text-white transition-colors cursor-pointer"
                >
                  {option.label}
                </button>
              ))}
            </div>
            <div className="flex items-center gap-1.5 pt-1">
              <span className="w-[52px] text-[8px] uppercase tracking-[0.1em] text-[#6b7d90]">
                Winkel
              </span>
              <input
                type="number"
                min={-180}
                max={180}
                step={1}
                value={Math.round(selected.azimuth)}
                onChange={(e) => {
                  const next = Number(e.target.value);
                  if (!Number.isFinite(next)) return;
                  onUpdateEmitter(selected.id, {
                    azimuth: Math.max(-180, Math.min(180, next)),
                  });
                }}
                className="w-[64px] rounded-[5px] border border-white/[0.09] bg-white/[0.03] px-1.5 py-[3px] font-mono-tabular text-[10px] text-[#dbe5ef] outline-none focus:border-sky-400/40"
              />
              <button
                type="button"
                onClick={() => onUpdateEmitter(selected.id, { elevation: 0 })}
                className="flex-1 py-[4px] rounded-[5px] border border-white/[0.08] text-[8px] font-medium uppercase tracking-[0.03em] text-[#8ea4bd] hover:bg-white/[0.06] hover:text-white transition-colors cursor-pointer"
              >
                Auf Ohrhöhe
              </button>
            </div>
            <label className="flex items-center gap-2 pt-1 text-[9.5px] text-[#9fb2c6]">
              <input
                type="checkbox"
                checked={selected.loop !== false}
                onChange={(e) => onUpdateEmitter(selected.id, { loop: e.target.checked })}
                className="accent-sky-400"
              />
              Audio wiederholen (Loop)
            </label>

            {/* Section: Zeit & Schnitt (3D Sound Studio: offset, trim, fade, motion gate) */}
            <div className="text-[9.5px] tracking-[0.18em] uppercase text-[#4f6072] pt-3 pb-2 mt-2 border-t border-white/[0.055]">
              Zeit &amp; Schnitt
            </div>
            <div className="grid grid-cols-2 gap-2">
              {(
                [
                  { key: 'startOffsetSec' as const, label: 'Start', max: 30, step: 0.1, fallback: 0 },
                  { key: 'endSec' as const, label: 'Ende', max: 30, step: 0.1, fallback: 30 },
                  { key: 'trimInSec' as const, label: 'Trim In', max: 10, step: 0.05, fallback: 0 },
                  { key: 'fadeOutSec' as const, label: 'Fade Out', max: 3, step: 0.05, fallback: 0.03 },
                ]
              ).map((field) => {
                const raw = selected[field.key];
                const value = typeof raw === 'number' ? raw : field.fallback;
                return (
                  <label key={field.key} className="flex flex-col gap-[2px]">
                    <span className="text-[8px] uppercase tracking-[0.1em] text-[#6b7d90]">
                      {field.label}
                    </span>
                    <input
                      type="number"
                      min={0}
                      max={field.max}
                      step={field.step}
                      value={Number(value.toFixed(2))}
                      onChange={(e) => {
                        const next = Number(e.target.value);
                        onUpdateEmitter(selected.id, {
                          [field.key]: Number.isFinite(next)
                            ? Math.max(0, Math.min(field.max, next))
                            : field.fallback,
                        } as Partial<SpatialEmitter>);
                      }}
                      className="w-full rounded-[5px] border border-white/[0.09] bg-white/[0.03] px-1.5 py-[3px] font-mono-tabular text-[10px] text-[#dbe5ef] outline-none focus:border-sky-400/40"
                    />
                  </label>
                );
              })}
            </div>
            <label className="flex items-center gap-2 pt-1 text-[9.5px] text-[#9fb2c6]">
              <input
                type="checkbox"
                checked={selected.motionOnly === true}
                onChange={(e) => onUpdateEmitter(selected.id, { motionOnly: e.target.checked })}
                className="accent-sky-400"
              />
              Audio nur bei Bewegung (Motion-Gate)
            </label>

            {/* Kopplung: dieses Objekt folgt einem anderen */}
            <div className="flex items-center gap-1.5 pt-1">
              <span className="w-[62px] text-[8.5px] uppercase tracking-[0.1em] text-[#6b7d90]">
                Folgt
              </span>
              <select
                value={selected.follow?.parentId ?? ''}
                onChange={(e) => {
                  const parentId = e.target.value;
                  onUpdateEmitter(selected.id, {
                    follow: parentId
                      ? {
                          parentId,
                          offset: selected.follow?.offset ?? { x: 0, y: 0, z: 0 },
                        }
                      : null,
                  });
                }}
                className="flex-1 rounded-[5px] border border-white/[0.09] bg-white/[0.03] px-1.5 py-[3px] text-[9.5px] text-[#dbe5ef] outline-none focus:border-sky-400/40"
              >
                <option value="">— kein —</option>
                {emitters
                  .filter((item) => item.id !== selected.id)
                  .map((item) => (
                    <option key={item.id} value={item.id}>
                      {item.name}
                    </option>
                  ))}
              </select>
            </div>

            {selected.follow && (
              <div className="grid grid-cols-3 gap-2">
                {(['x', 'y', 'z'] as const).map((axis) => (
                  <label key={axis} className="flex flex-col gap-[2px]">
                    <span className="text-[8px] uppercase tracking-[0.1em] text-[#6b7d90]">
                      Offset {axis.toUpperCase()}
                    </span>
                    <input
                      type="number"
                      step={0.1}
                      value={Number((selected.follow?.offset?.[axis] ?? 0).toFixed(2))}
                      onChange={(e) => {
                        const next = Number(e.target.value);
                        if (!Number.isFinite(next) || !selected.follow) return;
                        onUpdateEmitter(selected.id, {
                          follow: {
                            parentId: selected.follow.parentId,
                            offset: { ...selected.follow.offset, [axis]: next },
                          },
                        });
                      }}
                      className="w-full rounded-[5px] border border-white/[0.09] bg-white/[0.03] px-1.5 py-[3px] font-mono-tabular text-[10px] text-[#dbe5ef] outline-none focus:border-sky-400/40"
                    />
                  </label>
                ))}
              </div>
            )}

            {/* Bewegungsachse: 3D oder nur am Boden */}
            <div className="flex items-center gap-1.5">
              <span className="w-[62px] text-[8.5px] uppercase tracking-[0.1em] text-[#6b7d90]">
                Achse
              </span>
              <div className="flex flex-1 gap-[2px] p-[2px] rounded-[6px] bg-white/[0.035] border border-white/[0.06]">
                {(
                  [
                    { id: '3d' as const, label: '3D' },
                    { id: 'ground' as const, label: 'Boden' },
                  ]
                ).map((option) => {
                  const active = (selected.motionAxis ?? '3d') === option.id;
                  return (
                    <button
                      key={option.id}
                      type="button"
                      onClick={() => onUpdateEmitter(selected.id, { motionAxis: option.id })}
                      className={`flex-1 py-[3px] rounded-[4px] text-[8.5px] font-medium uppercase tracking-[0.04em] transition-colors cursor-pointer ${
                        active ? 'bg-white/[0.13] text-white' : 'text-[#7c8fa3] hover:text-[#e6eef7]'
                      }`}
                    >
                      {option.label}
                    </button>
                  );
                })}
              </div>
            </div>

            {/* Section: Choreografie (3D Sound Studio orch presets) */}
            <div className="text-[9.5px] tracking-[0.18em] uppercase text-[#4f6072] pt-3 pb-2 mt-2 border-t border-white/[0.055]">
              Choreografie
            </div>
            <div className="grid grid-cols-5 gap-[2px] p-[3px] rounded-[8px] bg-white/[0.035] border border-white/[0.06]">
              {(['orbit', 'pendel', 'spin', 'kreis', 'statisch'] as ChoreoPreset[]).map((preset) => {
                const active = selected.orch?.preset === preset;
                return (
                  <button
                    key={preset}
                    type="button"
                    onClick={() => {
                      const choreo = {
                        preset,
                        speed: selected.orch?.speed ?? 1,
                        radius: selected.orch?.radius ?? selected.distance,
                        amp: selected.orch?.amp ?? 1,
                        dip: selected.orch?.dip ?? 1,
                      };
                      const path = buildChoreoPath(choreo, {
                        azimuth: selected.azimuth,
                        elevation: selected.elevation,
                        distance: selected.distance,
                      });
                      onUpdateEmitter(selected.id, {
                        orch: choreo,
                        spatialPath: preset === 'statisch' ? undefined : path,
                      });
                    }}
                    className={`py-[4px] px-[1px] rounded-[5px] text-[8px] font-medium uppercase tracking-[0.02em] transition-colors cursor-pointer ${
                      active ? 'bg-white/[0.13] text-white' : 'text-[#7c8fa3] hover:text-[#e6eef7]'
                    }`}
                  >
                    {CHOREO_LABELS[preset]}
                  </button>
                );
              })}
            </div>
            {selected.orch && selected.orch.preset !== 'statisch' && (
              <div className="grid grid-cols-3 gap-2 pt-1">
                {(['speed', 'radius', 'amp'] as const).map((key) => (
                  <label key={key} className="flex flex-col gap-[2px]">
                    <span className="text-[8px] uppercase tracking-[0.1em] text-[#6b7d90]">
                      {key === 'speed' ? 'Tempo' : key === 'radius' ? 'Radius' : 'Amp'}
                    </span>
                    <input
                      type="number"
                      min={key === 'radius' ? 0.5 : 0}
                      max={key === 'radius' ? 20 : 3}
                      step={key === 'radius' ? 0.1 : 0.05}
                      value={Number((selected.orch?.[key] ?? 1).toFixed(2))}
                      onChange={(e) => {
                        const next = Number(e.target.value);
                        if (!Number.isFinite(next)) return;
                        const choreo = {
                          ...(selected.orch as NonNullable<typeof selected.orch>),
                          [key]: Math.max(key === 'radius' ? 0.5 : 0, next),
                        };
                        onUpdateEmitter(selected.id, {
                          orch: choreo,
                          spatialPath: buildChoreoPath(choreo, {
                            azimuth: selected.azimuth,
                            elevation: selected.elevation,
                            distance: selected.distance,
                          }),
                        });
                      }}
                      className="w-full rounded-[5px] border border-white/[0.09] bg-white/[0.03] px-1.5 py-[3px] font-mono-tabular text-[10px] text-[#dbe5ef] outline-none focus:border-sky-400/40"
                    />
                  </label>
                ))}
              </div>
            )}

            {/* Section: Effekte (3D Sound Studio orb.fx) */}
            <div className="text-[9.5px] tracking-[0.18em] uppercase text-[#4f6072] pt-3 pb-2 mt-2 border-t border-white/[0.055]">
              Effekte
            </div>

            <div className="flex flex-col gap-1.5">
              <span className="text-[8px] uppercase tracking-[0.1em] text-[#6b7d90]">Hall-Raum</span>
              <div className="flex gap-[2px] p-[3px] rounded-[8px] bg-white/[0.035] border border-white/[0.06]">
                {(['kein', 'dom', 'hall', 'kino', 'tunnel', 'small', 'wood'] as const).map((preset) => {
                  const active =
                    preset === 'kein'
                      ? !selected.fx?.reverb
                      : selected.fx?.reverb?.room === preset;
                  return (
                    <button
                      key={preset}
                      type="button"
                      onClick={() =>
                        onUpdateEmitter(selected.id, {
                          fx: {
                            ...(selected.fx ?? {}),
                            reverb:
                              preset === 'kein'
                                ? undefined
                                : {
                                    room: preset as RoomPreset,
                                    wet: selected.fx?.reverb?.wet ?? 0.4,
                                  },
                          },
                        })
                      }
                      className={`flex-1 min-w-0 py-[4px] px-[1px] rounded-[5px] text-[8px] font-medium uppercase tracking-[0.02em] truncate transition-colors cursor-pointer ${
                        active ? 'bg-white/[0.13] text-white' : 'text-[#7c8fa3] hover:text-[#e6eef7]'
                      }`}
                    >
                      {preset}
                    </button>
                  );
                })}
              </div>
            </div>

            <div className="flex flex-col gap-1.5 pt-1">
              <span className="text-[8px] uppercase tracking-[0.1em] text-[#6b7d90]">Material</span>
              <div className="flex gap-[2px] p-[3px] rounded-[8px] bg-white/[0.035] border border-white/[0.06]">
                {(['kein', 'telephone', 'door', 'cloth'] as const).map((mode) => {
                  const active =
                    mode === 'kein' ? !selected.fx?.material : selected.fx?.material?.mode === mode;
                  return (
                    <button
                      key={mode}
                      type="button"
                      onClick={() =>
                        onUpdateEmitter(selected.id, {
                          fx: {
                            ...(selected.fx ?? {}),
                            material:
                              mode === 'kein'
                                ? undefined
                                : { mode: mode as MaterialMode },
                          },
                        })
                      }
                      className={`flex-1 min-w-0 py-[4px] px-[1px] rounded-[5px] text-[8px] font-medium uppercase tracking-[0.02em] truncate transition-colors cursor-pointer ${
                        active ? 'bg-white/[0.13] text-white' : 'text-[#7c8fa3] hover:text-[#e6eef7]'
                      }`}
                    >
                      {mode}
                    </button>
                  );
                })}
              </div>
            </div>

            {(
              [
                { key: 'thought' as const, label: 'Innere Stimme', amountKey: 'amount' as const },
                { key: 'underwater' as const, label: 'Unterwasser', amountKey: 'depth' as const },
              ]
            ).map((effect) => {
              const current = selected.fx?.[effect.key] as Record<string, number> | undefined;
              const value = typeof current?.[effect.amountKey] === 'number'
                ? (current[effect.amountKey] as number)
                : 0;
              return (
                <div key={effect.key} className="flex items-center gap-2 pt-1">
                  <span className="w-[86px] text-[8.5px] text-[#7c8fa3]">{effect.label}</span>
                  <input
                    type="range"
                    min={0}
                    max={1}
                    step={0.05}
                    value={value}
                    onChange={(e) => {
                      const next = Number(e.target.value);
                      onUpdateEmitter(selected.id, {
                        fx: {
                          ...(selected.fx ?? {}),
                          [effect.key]:
                            next === 0
                              ? undefined
                              : effect.key === 'thought'
                                ? { amount: next }
                                : { t0: 0, t1: 30, depth: next },
                        },
                      });
                    }}
                    className="flex-1 accent-sky-400 cursor-pointer"
                  />
                  <span className="w-[26px] text-right font-mono-tabular text-[9px] text-[#9fb2c6]">
                    {Math.round(value * 100)}
                  </span>
                </div>
              );
            })}

            {/* Section: Ausgangspegel */}
            <div className="text-[9.5px] tracking-[0.18em] uppercase text-[#4f6072] pt-3 pb-2 mt-2 border-t border-white/[0.055]">
              Ausgangspegel
            </div>
            <SegmentedMeter label="L" level={stereoLevels[0]} />
            <SegmentedMeter label="R" level={stereoLevels[1]} />

            {/* Section: HRTF-Modell */}
            <div className="text-[9.5px] tracking-[0.18em] uppercase text-[#4f6072] pt-3 pb-2 mt-2 border-t border-white/[0.055]">
              HRTF-Modell
            </div>
            <div className="flex gap-[2px] p-[3px] rounded-[8px] bg-white/[0.035] border border-white/[0.06]">
              {(['SOFA / KU100', 'KEMAR', 'Objekt'] as HrtfModel[]).map((model) => {
                const active = acoustics.hrtfModel === model;
                return (
                  <button
                    key={model}
                    type="button"
                    onClick={() => onUpdateAcoustics({ hrtfModel: model })}
                    className={`flex-1 min-w-0 py-[5px] px-1 rounded-[6px] text-[8.5px] font-medium tracking-[0.02em] truncate transition-colors cursor-pointer ${
                      active
                        ? 'bg-white/[0.13] text-white shadow-[0_1px_0_rgba(255,255,255,0.12)_inset]'
                        : 'text-[#7c8fa3] hover:text-[#e6eef7]'
                    }`}
                  >
                    {model}
                  </button>
                );
              })}
            </div>

            {/* Section: Akustische Absorption */}
            <div className="text-[9.5px] tracking-[0.18em] uppercase text-[#4f6072] pt-3 pb-2 mt-2 border-t border-white/[0.055]">
              Akustische Absorption
            </div>
            <div className="flex gap-[2px] p-[3px] rounded-[8px] bg-white/[0.035] border border-white/[0.06]">
              {(['Rigid', 'Weich', 'Offen'] as AcousticAbsorption[]).map((mode) => {
                const active = acoustics.absorption === mode;
                return (
                  <button
                    key={mode}
                    type="button"
                    onClick={() =>
                      onUpdateAcoustics({
                        absorption: mode,
                        airAbsorption: mode === 'Rigid' ? 18 : mode === 'Weich' ? 46 : 72,
                      })
                    }
                    className={`flex-1 min-w-0 py-[5px] px-1 rounded-[6px] text-[8.5px] font-medium tracking-[0.02em] truncate transition-colors cursor-pointer ${
                      active
                        ? 'bg-white/[0.13] text-white shadow-[0_1px_0_rgba(255,255,255,0.12)_inset]'
                        : 'text-[#7c8fa3] hover:text-[#e6eef7]'
                    }`}
                  >
                    {mode}
                  </button>
                );
              })}
            </div>

            {/* Bottom-Right 3D Head Binaural Soundstage Widget */}
            <HeadSoundstage3D
              emitters={emitters}
              selected={selected}
              acoustics={acoustics}
              onChangeHeadOrientation={(yaw, pitch) =>
                onUpdateAcoustics({ headYawDeg: yaw, headPitchDeg: pitch })
              }
              onToggleFreqMode={() =>
                onUpdateAcoustics({
                  hrtfModel: acoustics.hrtfModel === 'Objekt' ? 'SOFA / KU100' : 'Objekt',
                })
              }
            />
          </div>
        </div>
      )}
    </section>
  );
}
