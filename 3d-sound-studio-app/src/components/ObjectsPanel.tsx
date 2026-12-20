import { ChevronDown, ChevronRight, Folder, Plus, Sparkles, UserRound } from 'lucide-react';
import { useState } from 'react';
import type { EmitterGroup, EmitterKind, SpatialEmitter } from '../types/studio';
import { OrbCanvas } from './OrbCanvas';

interface ObjectsPanelProps {
  groups: EmitterGroup[];
  emitters: SpatialEmitter[];
  selectedId: string;
  collapsed: boolean;
  orbLevels: Record<string, number>;
  onToggleCollapse: () => void;
  onToggleGroup: (groupId: string) => void;
  onSelectEmitter: (id: string) => void;
  onAddEmitter: (kind: EmitterKind) => void;
  onUpdateEmitter: (id: string, patch: Partial<SpatialEmitter>) => void;
}

export function ObjectsPanel({
  groups,
  emitters,
  selectedId,
  collapsed,
  orbLevels,
  onToggleCollapse,
  onToggleGroup,
  onSelectEmitter,
  onAddEmitter,
  onUpdateEmitter,
}: ObjectsPanelProps) {
  const [addMenuOpen, setAddMenuOpen] = useState(false);

  return (
    <section
      id="left"
      className={`studio-panel ${collapsed ? 'collapsed' : ''}`}
      aria-label="Spatial Objects"
    >
      {/* Header */}
      <div
        className={`relative z-[12] flex-none flex items-center gap-2 select-none ${
          collapsed
            ? 'h-full flex-col justify-center gap-2 p-0 border-b-0'
            : 'h-[38px] px-2.5 pl-3 border-b border-white/[0.065] bg-gradient-to-b from-white/[0.022] to-transparent'
        }`}
      >
        {!collapsed && (
          <>
            <span className="text-[10.5px] font-semibold tracking-[0.20em] uppercase text-[#7c8fa3] whitespace-nowrap">
              Objects
            </span>
            <span className="flex-1" />
            <div className="relative">
              <button
                type="button"
                onClick={() => setAddMenuOpen((o) => !o)}
                title="Quelle oder Character hinzufügen"
                aria-label="Quelle oder Character hinzufügen"
                className={`w-[22px] h-[22px] grid place-items-center rounded-[6px] border transition-colors cursor-pointer ${
                  addMenuOpen
                    ? 'bg-white/[0.1] border-white/[0.16] text-white'
                    : 'border-transparent text-[#4f6072] hover:text-[#dde5ee] hover:bg-white/[0.045] hover:border-white/[0.1]'
                }`}
              >
                <Plus className="w-3 h-3" />
              </button>

              {addMenuOpen && (
                <div
                  onMouseLeave={() => setAddMenuOpen(false)}
                  className="absolute right-0 top-[26px] z-30 w-[148px] rounded-[9px] border border-white/[0.1] bg-[#131923] shadow-[0_14px_30px_rgba(0,0,0,0.7)] p-1 flex flex-col gap-0.5"
                >
                  <button
                    type="button"
                    onClick={() => {
                      onAddEmitter('sound');
                      setAddMenuOpen(false);
                    }}
                    className="flex items-center gap-2 px-2 py-1.5 rounded-[6px] text-[10px] font-medium text-[#d3dfeb] hover:bg-white/[0.08] cursor-pointer text-left"
                  >
                    <Sparkles className="w-3 h-3 text-[#38bdf8]" />
                    <span>Sound (Orb)</span>
                  </button>
                  <button
                    type="button"
                    onClick={() => {
                      onAddEmitter('character');
                      setAddMenuOpen(false);
                    }}
                    className="flex items-center gap-2 px-2 py-1.5 rounded-[6px] text-[10px] font-medium text-[#d3dfeb] hover:bg-white/[0.08] cursor-pointer text-left"
                  >
                    <UserRound className="w-3 h-3 text-[#f472b6]" />
                    <span>Character (Bild)</span>
                  </button>
                </div>
              )}
            </div>
          </>
        )}

        <button
          type="button"
          onClick={onToggleCollapse}
          title="Ein-/Ausklappen"
          aria-label="Ein-/Ausklappen"
          className="w-[22px] h-[22px] grid place-items-center rounded-[6px] border border-transparent text-[#4f6072] hover:text-[#dde5ee] hover:bg-white/[0.045] hover:border-white/[0.1] transition-transform duration-200 cursor-pointer"
          style={{
            transform: collapsed ? 'rotate(0deg)' : 'rotate(180deg)',
          }}
        >
          {collapsed ? (
            <ChevronRight className="w-[11px] h-[11px]" />
          ) : (
            <ChevronDown className="w-[11px] h-[11px]" />
          )}
        </button>

        {collapsed && (
          <span
            className="text-[8.5px] tracking-[0.22em] uppercase text-[#4f6072] whitespace-nowrap"
            style={{ writingMode: 'vertical-rl', transform: 'rotate(180deg)' }}
          >
            Objects
          </span>
        )}
      </div>

      {/* Body */}
      {!collapsed && (
        <div className="relative flex-1 min-h-0 overflow-hidden">
          <div className="studio-scroll absolute inset-0 overflow-y-auto overflow-x-hidden px-[9px] pt-[10px] pb-[12px] flex flex-col gap-2">
            <div className="text-[9.5px] tracking-[0.18em] uppercase text-[#4f6072] px-[3px] pb-[2px] flex items-center gap-1.5">
              <b className="text-[#7c8fa3] font-semibold">Quellen</b>
              <span aria-hidden="true">·</span>
              <span>{emitters.length} aktiv</span>
            </div>

            {groups
              .filter((grp) => emitters.some((e) => e.groupId === grp.id))
              .map((grp) => {
              const items = emitters.filter((e) => e.groupId === grp.id);
              return (
                <div
                  key={grp.id}
                  className="border border-white/[0.06] rounded-[12px] bg-white/[0.014] overflow-hidden flex-none"
                >
                  <button
                    type="button"
                    onClick={() => onToggleGroup(grp.id)}
                    className="w-full flex items-center gap-2 px-[9px] py-[8px] text-left hover:bg-white/[0.035] transition-colors cursor-pointer select-none"
                  >
                    <span
                      className="w-[11px] h-[11px] flex-none grid place-items-center text-[#6f8296] transition-transform duration-150"
                      style={{ transform: grp.open ? 'rotate(90deg)' : 'rotate(0deg)' }}
                    >
                      <ChevronRight className="w-[9px] h-[9px]" />
                    </span>
                    <span className="flex-none text-[#7f93a6] grid place-items-center">
                      <Folder className="w-3 h-3" />
                    </span>
                    <span className="flex-1 min-w-0 text-[10px] font-semibold tracking-[0.05em] uppercase text-[#c8d5e2] truncate">
                      {grp.name}
                    </span>
                    <span className="font-mono-tabular text-[8.5px] text-[#54687c] px-[5px] py-[2px] rounded-[4px] bg-white/[0.05] shrink-0">
                      {items.length}
                    </span>
                  </button>

                  {grp.open && (
                    <div className="px-[7px] pb-[7px] flex flex-col gap-[6px]">
                      {items.map((src) => {
                        const isSelected = src.id === selectedId;
                        const lvl = orbLevels[src.id] ?? 0.25;
                        const azPct = Math.max(4, Math.min(100, ((src.azimuth + 180) / 360) * 100));
                        const elPct = Math.max(4, Math.min(100, ((src.elevation + 90) / 180) * 100));
                        const dPct = Math.max(4, Math.min(100, (src.distance / 20) * 100));
                        const isChar = src.kind === 'character';

                        const startFaderDrag = (
                          field: 'azimuth' | 'elevation' | 'distance',
                          e: React.PointerEvent<HTMLDivElement>,
                        ) => {
                          e.stopPropagation();
                          const el = e.currentTarget;
                          el.setPointerCapture(e.pointerId);
                          const update = (cx: number) => {
                            const rect = el.getBoundingClientRect();
                            const norm = Math.max(0, Math.min(1, (cx - rect.left) / Math.max(1, rect.width)));
                            if (field === 'azimuth') {
                              onUpdateEmitter(src.id, { azimuth: Math.round(norm * 360 - 180) });
                            } else if (field === 'elevation') {
                              onUpdateEmitter(src.id, { elevation: Math.round(norm * 180 - 90) });
                            } else {
                              onUpdateEmitter(src.id, {
                                distance: Number((0.5 + norm * 19.5).toFixed(1)),
                              });
                            }
                          };
                          update(e.clientX);
                          const onMove = (ev: PointerEvent) => update(ev.clientX);
                          const onUp = () => {
                            window.removeEventListener('pointermove', onMove);
                            window.removeEventListener('pointerup', onUp);
                          };
                          window.addEventListener('pointermove', onMove);
                          window.addEventListener('pointerup', onUp);
                        };

                        return (
                          <div
                            key={src.id}
                            role="button"
                            tabIndex={0}
                            onClick={() => onSelectEmitter(src.id)}
                            onKeyDown={(e) => {
                              if (e.key === 'Enter' || e.key === ' ') {
                                e.preventDefault();
                                onSelectEmitter(src.id);
                              }
                            }}
                            style={{
                              borderColor: isSelected
                                ? `${src.color}73`
                                : 'rgba(255,255,255,0.055)',
                              background: isSelected
                                ? `radial-gradient(120% 100% at 0% 0%, ${src.color}2b, transparent 58%), linear-gradient(180deg, rgba(255,255,255,0.035), rgba(255,255,255,0.012))`
                                : `radial-gradient(120% 100% at 0% 0%, ${src.color}17, transparent 55%), linear-gradient(180deg, rgba(255,255,255,0.022), rgba(255,255,255,0.008))`,
                              boxShadow: isSelected ? `0 8px 26px -16px ${src.color}bf` : undefined,
                            }}
                            className={`group relative flex items-center gap-[10px] p-[8px_10px_9px_8px] border rounded-[12px] cursor-pointer transition-all duration-150 overflow-hidden hover:border-white/[0.15] focus-visible:outline-2 focus-visible:outline-sky-400 ${
                              src.muted ? 'opacity-55' : ''
                            }`}
                          >
                            {/* Active left vertical glow bar */}
                            {isSelected && (
                              <span
                                aria-hidden="true"
                                className="absolute left-0 top-[9px] bottom-[9px] w-[2px] rounded-r"
                                style={{
                                  backgroundColor: src.color,
                                  boxShadow: `0 0 10px 0 ${src.color}`,
                                }}
                              />
                            )}

                            {/* Visual: Character Portrait Image OR Bloop Sound Orb */}
                            {isChar && src.avatarUrl ? (
                              <div
                                className="relative flex-none w-[44px] h-[44px] rounded-full p-[2px]"
                                style={{
                                  background: `linear-gradient(135deg, ${src.color}, rgba(255,255,255,0.28))`,
                                  boxShadow: `0 0 12px ${src.color}55`,
                                }}
                              >
                                <img
                                  src={src.avatarUrl}
                                  alt={src.name}
                                  className="w-full h-full rounded-full object-cover bg-[#0b1016]"
                                />
                                <span
                                  className="absolute bottom-0 right-0 w-2.5 h-2.5 rounded-full border-2 border-[#0e141d]"
                                  style={{ backgroundColor: src.muted ? '#4f6072' : '#34d399' }}
                                />
                              </div>
                            ) : (
                              <div
                                className="relative flex-none w-[44px] h-[44px] grid place-items-center"
                                style={{
                                  filter: `drop-shadow(0 0 10px ${src.color}44)`,
                                }}
                              >
                                <OrbCanvas
                                  color={src.color}
                                  size={112}
                                  seed={src.seed}
                                  water={0.55}
                                  level={src.muted ? 0.04 : lvl}
                                />
                              </div>
                            )}

                            {/* Right Content Stack */}
                            <div className="flex-1 min-w-0 flex flex-col gap-[6px]">
                              {/* Top Row: Name (+ optional role) + M/S + Badge */}
                              <div className="flex items-center justify-between gap-1.5 min-w-0">
                                <div className="flex items-baseline gap-1 min-w-0">
                                  <span className="text-[10.5px] font-semibold tracking-[0.05em] uppercase text-[#dce7f3] truncate">
                                    {src.name}
                                  </span>
                                  {src.role && (
                                    <span className="text-[8.5px] text-[#6e8196] truncate hidden sm:inline">
                                      {src.role}
                                    </span>
                                  )}
                                </div>

                                <div className="flex items-center gap-1 flex-none">
                                  <button
                                    type="button"
                                    title="Mute"
                                    onClick={(e) => {
                                      e.stopPropagation();
                                      onUpdateEmitter(src.id, { muted: !src.muted });
                                    }}
                                    className={`w-[14px] h-[14px] rounded-[3px] text-[7.5px] font-bold grid place-items-center cursor-pointer transition-opacity ${
                                      src.muted
                                        ? 'bg-rose-500/30 text-rose-200 opacity-100'
                                        : 'bg-white/[0.06] text-[#7c8fa3] opacity-0 group-hover:opacity-100 hover:text-white'
                                    }`}
                                  >
                                    M
                                  </button>
                                  <button
                                    type="button"
                                    title="Solo"
                                    onClick={(e) => {
                                      e.stopPropagation();
                                      onUpdateEmitter(src.id, { solo: !src.solo });
                                    }}
                                    className={`w-[14px] h-[14px] rounded-[3px] text-[7.5px] font-bold grid place-items-center cursor-pointer transition-opacity ${
                                      src.solo
                                        ? 'bg-amber-400/30 text-amber-200 opacity-100'
                                        : 'bg-white/[0.06] text-[#7c8fa3] opacity-0 group-hover:opacity-100 hover:text-white'
                                    }`}
                                  >
                                    S
                                  </button>
                                  <span
                                    className="text-[7px] font-semibold tracking-[0.10em] uppercase px-[5px] py-[2px] rounded-[3px] border whitespace-nowrap"
                                    style={{
                                      borderColor: `${src.color}59`,
                                      color: src.color,
                                      backgroundColor: `${src.color}1a`,
                                    }}
                                  >
                                    {src.badge}
                                  </span>
                                </div>
                              </div>

                              {/* Interactive Mini Faders (AZ / EL / D) */}
                              <div className="flex flex-col gap-[3.5px] min-w-0">
                                {(
                                  [
                                    {
                                      field: 'azimuth',
                                      lbl: 'AZ',
                                      pct: azPct,
                                      val: `${src.azimuth >= 0 ? '+' : ''}${Math.round(src.azimuth)}°`,
                                    },
                                    {
                                      field: 'elevation',
                                      lbl: 'EL',
                                      pct: elPct,
                                      val: `${src.elevation >= 0 ? '+' : ''}${Math.round(src.elevation)}°`,
                                    },
                                    {
                                      field: 'distance',
                                      lbl: 'D',
                                      pct: dPct,
                                      val: `${src.distance.toFixed(1)}m`,
                                    },
                                  ] as const
                                ).map((row) => (
                                  <div
                                    key={row.lbl}
                                    onClick={(e) => e.stopPropagation()}
                                    onPointerDown={(e) => startFaderDrag(row.field, e)}
                                    title={`${row.lbl}: ziehen zum Anpassen`}
                                    className="flex items-center gap-[5px] min-w-0 cursor-ew-resize py-[1px]"
                                  >
                                    <em className="not-italic text-[8px] font-medium tracking-[0.12em] uppercase text-[#7c8fa3]/65 w-[16px] flex-none">
                                      {row.lbl}
                                    </em>
                                    <div className="relative flex-1 min-w-[20px] h-[2px] rounded-[1px] bg-white/[0.07]">
                                      <div
                                        className="absolute left-0 top-0 bottom-0 rounded-[1px]"
                                        style={{
                                          width: `${row.pct}%`,
                                          background: `linear-gradient(90deg, ${src.color}73, ${src.color})`,
                                        }}
                                      >
                                        <span
                                          className="absolute -right-[2px] top-1/2 -translate-y-1/2 w-[4px] h-[4px] rounded-full"
                                          style={{
                                            backgroundColor: src.color,
                                            boxShadow: `0 0 6px 1px ${src.color}cc`,
                                          }}
                                        />
                                      </div>
                                    </div>
                                    <i className="not-italic font-mono-tabular text-[8.5px] text-[#96a8ba]/90 w-[30px] flex-none text-right">
                                      {row.val}
                                    </i>
                                  </div>
                                ))}
                              </div>
                            </div>
                          </div>
                        );
                      })}
                    </div>
                  )}
                </div>
              );
            })}
            {emitters.length === 0 && (
              <div className="rounded-[12px] border border-dashed border-white/[0.09] px-3 py-4 text-[10px] leading-relaxed text-[#5d7085]">
                Noch keine Objekte. Über <span className="text-[#dde5ee]">+</span> oben rechts eine
                Quelle hinzufügen — oder einen Sound prompten.
              </div>
            )}
          </div>
        </div>
      )}
    </section>
  );
}
