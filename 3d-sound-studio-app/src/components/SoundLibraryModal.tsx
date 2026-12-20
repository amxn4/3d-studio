import { Pause, Play, Plus, Search, Sparkles, Trees, UserRound, Waves, X } from 'lucide-react';
import { useState } from 'react';
import { SCENE_META, SOUND_LIBRARY_ITEMS } from '../data/soundLibrary';
import type { SceneEnvironmentId, SoundLibraryItem, TimelineTrack } from '../types/studio';

interface SoundLibraryModalProps {
  open: boolean;
  tracks: TimelineTrack[];
  activeScene: SceneEnvironmentId;
  onClose: () => void;
  onAudition: (item: SoundLibraryItem) => void;
  onAddToStageAndTrack: (item: SoundLibraryItem, trackId: string) => void;
  onLoadScene: (sceneId: SceneEnvironmentId) => void;
}

const CATEGORIES = ['Alle', 'Wald & Natur', 'Wetter & Wasser', 'Stadt & Raum', 'Charaktere'] as const;

export function SoundLibraryModal({
  open,
  tracks,
  activeScene,
  onClose,
  onAudition,
  onAddToStageAndTrack,
  onLoadScene,
}: SoundLibraryModalProps) {
  const [category, setCategory] = useState<(typeof CATEGORIES)[number]>('Alle');
  const [query, setQuery] = useState('');
  const [targetTrackId, setTargetTrackId] = useState<string>(tracks[0]?.id ?? 'tl-1');
  const [playingId, setPlayingId] = useState<string | null>(null);
  const [addedId, setAddedId] = useState<string | null>(null);

  if (!open) return null;

  const filtered = SOUND_LIBRARY_ITEMS.filter((item) => {
    const matchCat = category === 'Alle' || item.category === category;
    const matchQ =
      !query.trim() ||
      item.name.toLowerCase().includes(query.toLowerCase()) ||
      item.category.toLowerCase().includes(query.toLowerCase());
    return matchCat && matchQ;
  });

  return (
    <div
      className="fixed inset-0 z-50 grid place-items-center bg-black/70 p-4"
      onClick={onClose}
    >
      <div
        onClick={(e) => e.stopPropagation()}
        className="w-full max-w-[780px] max-h-[82vh] studio-panel flex flex-col overflow-hidden"
      >
        {/* Header */}
        <div className="flex items-center justify-between px-4 py-3 border-b border-white/[0.08] bg-white/[0.02]">
          <div className="flex items-center gap-2.5">
            <Sparkles className="w-4 h-4 text-sky-400" />
            <span className="text-[11px] font-semibold tracking-[0.18em] uppercase text-[#e6eef7]">
              Sound Library & 3D Szenerien
            </span>
          </div>
          <div className="flex items-center gap-2">
            <label className="text-[10px] text-[#7c8fa3] hidden sm:inline">Ziel-Spur:</label>
            <select
              value={targetTrackId}
              onChange={(e) => setTargetTrackId(e.target.value)}
              className="h-[26px] px-2 rounded-[6px] bg-[#0c1118] border border-white/[0.1] text-[10.5px] text-[#dde5ee] outline-none cursor-pointer"
            >
              {tracks.map((tr, idx) => (
                <option key={tr.id} value={tr.id}>
                  Track {idx + 1} · {tr.name}
                </option>
              ))}
            </select>
            <button
              type="button"
              onClick={onClose}
              aria-label="Schließen"
              className="w-7 h-7 grid place-items-center rounded-[6px] text-[#6e8196] hover:text-white hover:bg-white/[0.08] cursor-pointer"
            >
              <X className="w-4 h-4" />
            </button>
          </div>
        </div>

        {/* 3D Environments Strip */}
        <div className="px-4 py-3 border-b border-white/[0.06] bg-[#0b1017]">
          <div className="text-[9.5px] tracking-[0.16em] uppercase text-[#5e7288] mb-2">
            3D-Umgebungen mit passender Raumakustik & Sound-Platzierung
          </div>
          <div className="grid grid-cols-2 sm:grid-cols-5 gap-2">
            {(['forest', 'ocean', 'rain', 'cave', 'studio'] as SceneEnvironmentId[]).map((sid) => {
              const meta = SCENE_META[sid];
              const active = activeScene === sid;
              return (
                <button
                  key={sid}
                  type="button"
                  onClick={() => {
                    onLoadScene(sid);
                    onClose();
                  }}
                  className={`flex flex-col items-start gap-0.5 p-2.5 rounded-[8px] border text-left transition-colors cursor-pointer ${
                    active
                      ? 'bg-sky-400/15 border-sky-400/45 text-white'
                      : 'bg-white/[0.025] border-white/[0.07] text-[#cfdbe8] hover:bg-white/[0.06] hover:border-white/[0.15]'
                  }`}
                >
                  <span className="flex items-center gap-1.5 text-[11px] font-semibold">
                    {sid === 'forest' ? (
                      <Trees className="w-3.5 h-3.5 text-emerald-400" />
                    ) : (
                      <Waves className="w-3.5 h-3.5 text-sky-400" />
                    )}
                    {meta.label}
                  </span>
                  <span className="text-[9.5px] text-[#7c8fa3] line-clamp-1">{meta.hint}</span>
                </button>
              );
            })}
          </div>
        </div>

        {/* Filter & Search Bar */}
        <div className="flex flex-wrap items-center justify-between gap-2 px-4 py-2.5 border-b border-white/[0.06]">
          <div className="flex items-center gap-1 flex-wrap">
            {CATEGORIES.map((cat) => {
              const on = category === cat;
              return (
                <button
                  key={cat}
                  type="button"
                  onClick={() => setCategory(cat)}
                  className={`px-2.5 py-1 rounded-[6px] text-[10px] font-medium transition-colors cursor-pointer whitespace-nowrap ${
                    on
                      ? 'bg-white/[0.14] text-white'
                      : 'text-[#7c8fa3] hover:text-white hover:bg-white/[0.05]'
                  }`}
                >
                  {cat}
                </button>
              );
            })}
          </div>
          <div className="relative flex items-center">
            <Search className="w-3.5 h-3.5 text-[#5e7288] absolute left-2.5 pointer-events-none" />
            <input
              type="text"
              value={query}
              onChange={(e) => setQuery(e.target.value)}
              placeholder="Sound suchen …"
              className="h-[28px] w-[180px] pl-8 pr-2.5 rounded-[7px] bg-[#0b1017] border border-white/[0.08] text-[11px] text-[#e6eef7] placeholder:text-[#54687c] outline-none focus:border-sky-400/50"
            />
          </div>
        </div>

        {/* Library Items List */}
        <div className="studio-scroll flex-1 overflow-y-auto p-3 grid grid-cols-1 sm:grid-cols-2 gap-2">
          {filtered.map((item) => {
            const isPlaying = playingId === item.id;
            const justAdded = addedId === item.id;
            return (
              <div
                key={item.id}
                className="flex items-center gap-2.5 p-2.5 rounded-[10px] border border-white/[0.07] bg-white/[0.02] hover:bg-white/[0.045] hover:border-white/[0.14] transition-colors"
              >
                <button
                  type="button"
                  onClick={() => {
                    if (isPlaying) {
                      setPlayingId(null);
                    } else {
                      setPlayingId(item.id);
                      onAudition(item);
                      window.setTimeout(() => {
                        setPlayingId((cur) => (cur === item.id ? null : cur));
                      }, 2500);
                    }
                  }}
                  title="Vorhören"
                  className={`w-8 h-8 rounded-full grid place-items-center flex-none cursor-pointer transition-colors ${
                    isPlaying
                      ? 'bg-white text-[#0a0d11]'
                      : 'bg-white/[0.08] text-[#dde5ee] hover:bg-white/[0.16]'
                  }`}
                >
                  {isPlaying ? <Pause className="w-3.5 h-3.5" /> : <Play className="w-3.5 h-3.5 ml-0.5" />}
                </button>

                <div className="flex-1 min-w-0">
                  <div className="flex items-center gap-1.5">
                    {item.kind === 'character' && (
                      <UserRound className="w-3 h-3 text-pink-400 flex-none" />
                    )}
                    <span className="text-[11.5px] font-medium text-[#e6eef7] truncate">
                      {item.name}
                    </span>
                  </div>
                  <div className="flex items-center gap-1.5 text-[9.5px] text-[#6e8196]">
                    <span>{item.category}</span>
                    <span aria-hidden="true">·</span>
                    <span className="font-mono-tabular">{item.durationLabel}</span>
                  </div>
                </div>

                <button
                  type="button"
                  onClick={() => {
                    onAddToStageAndTrack(item, targetTrackId);
                    setAddedId(item.id);
                    window.setTimeout(() => setAddedId(null), 1200);
                  }}
                  className={`inline-flex items-center gap-1 px-2.5 py-1.5 rounded-[6px] text-[10px] font-semibold transition-colors cursor-pointer whitespace-nowrap ${
                    justAdded
                      ? 'bg-emerald-500/25 border border-emerald-400/50 text-emerald-200'
                      : 'bg-white/[0.08] border border-white/[0.1] text-[#e6eef7] hover:bg-sky-400/20 hover:border-sky-400/45'
                  }`}
                >
                  <Plus className="w-3 h-3" />
                  <span>{justAdded ? 'Hinzugefügt' : 'Zum Track'}</span>
                </button>
              </div>
            );
          })}
        </div>
      </div>
    </div>
  );
}
