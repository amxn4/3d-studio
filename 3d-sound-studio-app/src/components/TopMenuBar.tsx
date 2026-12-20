import { useEffect, useRef, useState } from 'react';
import type {
  AcousticAbsorption,
  CameraPreset,
  HrtfModel,
  SceneEnvironmentId,
} from '../types/studio';

export interface TopMenuBarProps {
  isPlaying: boolean;
  loopEnabled: boolean;
  canUndo: boolean;
  canRedo: boolean;
  hrtfModel: HrtfModel;
  absorption: AcousticAbsorption;
  sceneEnvironment: SceneEnvironmentId;
  onNewProject: () => void;
  onImportAudioFile: () => void;
  onExportProjectJson: () => void;
  /** Opens a file picker and loads a saved project. */
  onImportProjectJson: () => void;
  /** Opens a file picker and imports a GLB model. */
  onImportModel: () => void;
  /** Halo ring around the listener head. */
  ringVisible: boolean;
  onToggleRing: () => void;
  /** Live playback uses the measured KU100 HRIRs instead of the browser HRTF. */
  ku100Live: boolean;
  onToggleKu100: () => void;
  onExportMasterWav: () => void;
  isRendering: boolean;
  renderNotice: string | null;
  onDismissRenderNotice: () => void;
  /** Unused legacy path kept so existing callers do not break. */
  legacyExportMasterWav?: () => void;
  onUndo: () => void;
  onRedo: () => void;
  onDuplicateSelected: () => void;
  /** Split the selected source's path at the playhead. */
  onSplitSelected: () => void;
  onDeleteSelected: () => void;
  onTogglePlay: () => void;
  onToggleLoop: () => void;
  onOpenSettings: () => void;
  /** Loads the 360° orbit comparison scene. */
  onLoadOrbitTest: () => void;
  onSetHrtfModel: (m: HrtfModel) => void;
  onSetAbsorption: (a: AcousticAbsorption) => void;
  onResetHead: () => void;
  onSelectCamera: (cam: CameraPreset) => void;
  onOpenLibrary: () => void;
  onOpenPrompt: () => void;
  onLoadScene: (scene: SceneEnvironmentId) => void;
  onTogglePanel: (panel: 'left' | 'right' | 'stage' | 'bottom') => void;
  onResetLayout: () => void;
  onOpenHelp: () => void;
}

type MenuKey =
  | 'file'
  | 'edit'
  | 'engine'
  | 'spatializer'
  | 'synthetics'
  | 'window';

export function TopMenuBar(props: TopMenuBarProps) {
  const [openMenu, setOpenMenu] = useState<MenuKey | null>(null);
  const barRef = useRef<HTMLDivElement | null>(null);

  useEffect(() => {
    const onDocDown = (e: PointerEvent) => {
      if (barRef.current && !barRef.current.contains(e.target as Node)) {
        setOpenMenu(null);
      }
    };
    const onKey = (e: KeyboardEvent) => {
      if (e.key === 'Escape') setOpenMenu(null);
    };
    window.addEventListener('pointerdown', onDocDown);
    window.addEventListener('keydown', onKey);
    return () => {
      window.removeEventListener('pointerdown', onDocDown);
      window.removeEventListener('keydown', onKey);
    };
  }, []);

  const menuBtn = (key: MenuKey, label: string) => {
    const active = openMenu === key;
    return (
      <button
        type="button"
        onClick={() => setOpenMenu(active ? null : key)}
        onMouseEnter={() => {
          if (openMenu !== null) setOpenMenu(key);
        }}
        className={`px-2 py-[3px] rounded-[5px] text-[11px] font-medium transition-colors cursor-pointer whitespace-nowrap shrink-0 ${
          active
            ? 'bg-white/[0.11] text-white'
            : 'text-[#8ea0b4] hover:text-[#edf3fa] hover:bg-white/[0.06]'
        }`}
      >
        {label}
      </button>
    );
  };

  const itemBtn = (
    label: string,
    onClick: () => void,
    options?: { shortcut?: string; checked?: boolean; disabled?: boolean; danger?: boolean },
  ) => (
    <button
      type="button"
      disabled={options?.disabled}
      onClick={() => {
        if (options?.disabled) return;
        onClick();
        setOpenMenu(null);
      }}
      className={`w-full flex items-center justify-between gap-4 px-2.5 py-[5px] rounded-[6px] text-[11px] text-left transition-colors whitespace-nowrap ${
        options?.disabled
          ? 'text-[#445466] cursor-not-allowed'
          : options?.danger
            ? 'text-rose-300 hover:bg-rose-500/15 cursor-pointer'
            : 'text-[#cfdbe8] hover:bg-white/[0.08] hover:text-white cursor-pointer'
      }`}
    >
      <span className="flex items-center gap-2">
        <span className="w-3 text-center text-sky-400 text-[10px]">
          {options?.checked ? '✓' : ''}
        </span>
        <span>{label}</span>
      </span>
      {options?.shortcut && (
        <span className="font-mono-tabular text-[9.5px] text-[#5e7288]">{options.shortcut}</span>
      )}
    </button>
  );

  return (
    <nav
      ref={barRef}
      aria-label="Hauptmenü"
      className="relative z-40 flex items-center gap-0.5 text-[11px]"
    >
      {/* File */}
      <div className="relative">
        {menuBtn('file', 'File')}
        {openMenu === 'file' && (
          <div className="absolute left-0 top-[28px] w-[224px] rounded-[10px] border border-white/[0.1] bg-[#121822] shadow-[0_18px_40px_rgba(0,0,0,0.8)] p-1.5 flex flex-col gap-0.5">
            {itemBtn('Neue Session (Studio Reset)', props.onNewProject)}
            {itemBtn('Audio-Datei importieren …', props.onImportAudioFile)}
            {itemBtn('3D-Modell importieren (.glb) …', props.onImportModel)}
            <div className="my-1 h-px bg-white/[0.07]" />
            {itemBtn('Projekt laden (JSON) …', props.onImportProjectJson)}
            {itemBtn('Projekt als JSON speichern', props.onExportProjectJson)}
            {itemBtn(
              props.isRendering ? 'Mix wird gerendert …' : 'Mix als WAV rendern (lokal)',
              props.onExportMasterWav,
              { disabled: props.isRendering },
            )}
          </div>
        )}
      </div>

      {/* Edit */}
      <div className="relative">
        {menuBtn('edit', 'Edit')}
        {openMenu === 'edit' && (
          <div className="absolute left-0 top-[28px] w-[215px] rounded-[10px] border border-white/[0.1] bg-[#121822] shadow-[0_18px_40px_rgba(0,0,0,0.8)] p-1.5 flex flex-col gap-0.5">
            {itemBtn('Rückgängig', props.onUndo, {
              shortcut: '⌘Z',
              disabled: !props.canUndo,
            })}
            {itemBtn('Wiederherstellen', props.onRedo, {
              shortcut: '⌘⇧Z',
              disabled: !props.canRedo,
            })}
            <div className="my-1 h-px bg-white/[0.07]" />
            {itemBtn('Auswahl duplizieren', props.onDuplicateSelected)}
            {itemBtn('Auswahl am Abspielkopf teilen', props.onSplitSelected)}
            {itemBtn('Auswahl löschen', props.onDeleteSelected, { danger: true })}
          </div>
        )}
      </div>

      {/* Engine */}
      <div className="relative">
        {menuBtn('engine', 'Engine')}
        {openMenu === 'engine' && (
          <div className="absolute left-0 top-[28px] w-[215px] rounded-[10px] border border-white/[0.1] bg-[#121822] shadow-[0_18px_40px_rgba(0,0,0,0.8)] p-1.5 flex flex-col gap-0.5">
            {itemBtn(props.isPlaying ? 'Audio Engine stoppen' : 'Audio Engine starten', props.onTogglePlay, {
              shortcut: 'Space',
              checked: props.isPlaying,
            })}
            {itemBtn('Timeline Loop', props.onToggleLoop, { checked: props.loopEnabled })}
            <div className="my-1 h-px bg-white/[0.07]" />
            {itemBtn('Audio & Master Pegel…', props.onOpenSettings)}
            <div className="my-1 h-px bg-white/[0.07]" />
            {itemBtn('Orbit-Hörtest laden (3 m, 360°)', props.onLoadOrbitTest)}
          </div>
        )}
      </div>

      {/* Spatializer */}
      <div className="relative">
        {menuBtn('spatializer', 'Spatializer')}
        {openMenu === 'spatializer' && (
          <div className="absolute left-0 top-[28px] w-[225px] rounded-[10px] border border-white/[0.1] bg-[#121822] shadow-[0_18px_40px_rgba(0,0,0,0.8)] p-1.5 flex flex-col gap-0.5">
            {(['SOFA / KU100', 'KEMAR', 'Objekt'] as HrtfModel[]).map((m) =>
              itemBtn(`HRTF: ${m}`, () => props.onSetHrtfModel(m), {
                checked: props.hrtfModel === m,
              }),
            )}
            <div className="my-1 h-px bg-white/[0.07]" />
            {(['Rigid', 'Weich', 'Offen'] as AcousticAbsorption[]).map((a) =>
              itemBtn(`Absorption: ${a}`, () => props.onSetAbsorption(a), {
                checked: props.absorption === a,
              }),
            )}
            <div className="my-1 h-px bg-white/[0.07]" />
            {itemBtn('Hörer-Kopf zentrieren (0°)', props.onResetHead)}
            {itemBtn('Ring um den Kopf', props.onToggleRing, { checked: props.ringVisible })}
            {itemBtn(
              'KU100 (gemessene HRIRs) live',
              props.onToggleKu100,
              { checked: props.ku100Live },
            )}
            {itemBtn('Kamera: Orbit', () => props.onSelectCamera('perspective'))}
            {itemBtn('Kamera: Draufsicht', () => props.onSelectCamera('top'))}
          </div>
        )}
      </div>

      {/* Sound Library Direct Trigger */}
      <button
        type="button"
        onClick={() => {
          setOpenMenu(null);
          props.onOpenLibrary();
        }}
        className="px-2 py-[3px] rounded-[5px] text-[11px] font-medium text-[#8ea0b4] hover:text-[#edf3fa] hover:bg-white/[0.06] transition-colors cursor-pointer whitespace-nowrap shrink-0"
      >
        Sound Library
      </button>

      {/* AI Synthetics (3D Scenes + Prompt) */}
      <div className="relative">
        {menuBtn('synthetics', 'AI Synthetics')}
        {openMenu === 'synthetics' && (
          <div className="absolute left-0 top-[28px] w-[240px] rounded-[10px] border border-white/[0.1] bg-[#121822] shadow-[0_18px_40px_rgba(0,0,0,0.8)] p-1.5 flex flex-col gap-0.5">
            {itemBtn('Prompt Studio öffnen …', props.onOpenPrompt)}
          </div>
        )}
      </div>

      {/* Window */}
      <div className="relative hidden md:block">
        {menuBtn('window', 'Window')}
        {openMenu === 'window' && (
          <div className="absolute left-0 top-[28px] w-[215px] rounded-[10px] border border-white/[0.1] bg-[#121822] shadow-[0_18px_40px_rgba(0,0,0,0.8)] p-1.5 flex flex-col gap-0.5">
            {itemBtn('Quellen-Panel umschalten', () => props.onTogglePanel('left'))}
            {itemBtn('Parameter-Panel umschalten', () => props.onTogglePanel('right'))}
            {itemBtn('Timeline umschalten', () => props.onTogglePanel('bottom'))}
            <div className="my-1 h-px bg-white/[0.07]" />
            {itemBtn('Standard-Layout herstellen', props.onResetLayout)}
          </div>
        )}
      </div>

      {/* Help */}
      <button
        type="button"
        onClick={() => {
          setOpenMenu(null);
          props.onOpenHelp();
        }}
        className="hidden lg:inline-flex px-2 py-[3px] rounded-[5px] text-[11px] font-medium text-[#8ea0b4] hover:text-[#edf3fa] hover:bg-white/[0.06] transition-colors cursor-pointer whitespace-nowrap shrink-0"
      >
        Help
      </button>
    </nav>
  );
}
