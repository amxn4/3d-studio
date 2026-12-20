import type { RoomDimensions } from './RoomAcousticsPanel';

/**
 * Room size + acoustics settings, shown as a tab next to the object list.
 * The 3D room itself lives in the main stage; this panel only edits numbers.
 */
export interface RoomSettingsPanelProps {
  dimensions: RoomDimensions;
  /** Optional second room behind a doorway. */
  annex?: { enabled: boolean; widthM: number; depthM: number; heightM: number; doorWidthM: number };
  onChangeAnnex?: (next: NonNullable<RoomSettingsPanelProps['annex']>) => void;
  onChangeDimensions: (next: RoomDimensions) => void;
  /** Replays the wall-rise animation in the stage. */
  onRebuild: () => void;
  mutedGroups: number;
  /** Live values from the ported acoustic engine. */
  acousticSummary?: { rt60: number; occluded: number; total: number } | null;
  /** Imported 3D models and their placement. */
  models?: Array<{ assetId: string; name: string; x: number; z: number; scale: number }>;
  onChangeModel?: (assetId: string, patch: { x?: number; z?: number; scale?: number }) => void;
  onRemoveModel?: (assetId: string) => void;
}

const LIMITS = {
  widthM: { min: 3, max: 60 },
  depthM: { min: 3, max: 60 },
  heightM: { min: 2, max: 20 },
};

const PRESETS: Array<{ name: string; dimensions: RoomDimensions }> = [
  { name: 'Konzerthalle', dimensions: { widthM: 32.4, depthM: 22.1, heightM: 14.8 } },
  { name: 'Studio A', dimensions: { widthM: 8.2, depthM: 6.4, heightM: 3.2 } },
  { name: 'Kathedrale', dimensions: { widthM: 26, depthM: 48, heightM: 18 } },
  { name: 'Kammer', dimensions: { widthM: 5.4, depthM: 4.2, heightM: 2.6 } },
];

const volumeOf = (d: RoomDimensions) => d.widthM * d.depthM * d.heightM;

/** Sabine estimate with an assumed mean absorption — display only. */
function estimateRt60(d: RoomDimensions): number {
  const volume = volumeOf(d);
  const surface =
    2 * (d.widthM * d.depthM + d.widthM * d.heightM + d.depthM * d.heightM);
  return Math.max(0.1, (0.161 * volume) / Math.max(1, surface * 0.22));
}

export function RoomSettingsPanel({
  dimensions,
  annex,
  onChangeAnnex,
  onChangeDimensions,
  onRebuild,
  mutedGroups,
  acousticSummary,
  models = [],
  onChangeModel,
  onRemoveModel,
}: RoomSettingsPanelProps) {
  const volume = volumeOf(dimensions);
  const surface =
    2 *
    (dimensions.widthM * dimensions.depthM +
      dimensions.widthM * dimensions.heightM +
      dimensions.depthM * dimensions.heightM);
  const rt60 = estimateRt60(dimensions);

  const slider = (key: keyof RoomDimensions, label: string) => (
    <div className="flex flex-col gap-[3px]">
      <div className="flex items-baseline justify-between">
        <span className="text-[9px] tracking-[0.14em] uppercase text-[#6b7d90]">{label}</span>
        <span className="font-mono-tabular text-[10px] text-[#d7e4f1]">
          {dimensions[key].toFixed(1)} m
        </span>
      </div>
      <input
        type="range"
        min={LIMITS[key].min}
        max={LIMITS[key].max}
        step={0.1}
        value={dimensions[key]}
        onChange={(e) =>
          onChangeDimensions({ ...dimensions, [key]: Number(e.target.value) })
        }
        className="w-full accent-sky-400 cursor-pointer"
      />
    </div>
  );

  return (
    <section className="studio-panel flex-1 min-h-0 flex flex-col" aria-label="Raum">
      <div className="studio-scroll flex-1 min-h-0 overflow-y-auto px-[9px] pt-[10px] pb-[12px] flex flex-col gap-3">
        <div className="text-[9.5px] tracking-[0.18em] uppercase text-[#4f6072] flex items-center gap-1.5">
          <b className="text-[#7c8fa3] font-semibold">Raumgrösse</b>
          <span aria-hidden="true">·</span>
          <span>{Math.round(volume).toLocaleString('de-CH')} m³</span>
        </div>

        {slider('widthM', 'Breite X')}
        {slider('depthM', 'Tiefe Z')}
        {slider('heightM', 'Höhe Y')}

        <button
          type="button"
          onClick={onRebuild}
          className="mt-1 h-[26px] rounded-[7px] border border-sky-400/30 bg-sky-400/[0.08] text-[9.5px] font-semibold tracking-[0.08em] uppercase text-sky-200 hover:bg-sky-400/[0.16] transition-colors cursor-pointer"
        >
          Wände neu aufbauen
        </button>

        {/* Nebenraum mit offener Tür: erst dadurch wird der Portal-Pfad hörbar */}
        <div className="text-[9.5px] tracking-[0.18em] uppercase text-[#4f6072] pt-1">
          <b className="text-[#7c8fa3] font-semibold">Nebenraum</b>
        </div>
        <label className="flex items-center gap-2 text-[9.5px] text-[#9fb2c6]">
          <input
            type="checkbox"
            checked={annex?.enabled === true}
            onChange={(e) =>
              onChangeAnnex?.({
                enabled: e.target.checked,
                widthM: annex?.widthM ?? 8,
                depthM: annex?.depthM ?? 6,
                heightM: annex?.heightM ?? dimensions.heightM,
                doorWidthM: annex?.doorWidthM ?? 1.4,
              })
            }
            className="accent-sky-400"
          />
          Zweiter Raum mit offener Tür
        </label>
        {annex?.enabled && (
          <div className="grid grid-cols-2 gap-1.5">
            {(
              [
                { key: 'doorWidthM' as const, label: 'Türbreite', min: 0.6, max: 4, step: 0.1 },
                { key: 'depthM' as const, label: 'Tiefe', min: 2, max: 20, step: 0.5 },
                { key: 'widthM' as const, label: 'Breite', min: 2, max: 30, step: 0.5 },
                { key: 'heightM' as const, label: 'Höhe', min: 2, max: 12, step: 0.1 },
              ]
            ).map((field) => (
              <label key={field.key} className="flex flex-col gap-[2px]">
                <span className="text-[8px] uppercase tracking-[0.1em] text-[#6b7d90]">
                  {field.label}
                </span>
                <input
                  type="number"
                  min={field.min}
                  max={field.max}
                  step={field.step}
                  value={Number((annex[field.key] ?? field.min).toFixed(1))}
                  onChange={(e) => {
                    const next = Number(e.target.value);
                    if (!Number.isFinite(next)) return;
                    onChangeAnnex?.({
                      ...annex,
                      [field.key]: Math.max(field.min, Math.min(field.max, next)),
                    });
                  }}
                  className="w-full rounded-[5px] border border-white/[0.09] bg-white/[0.03] px-1.5 py-[3px] font-mono-tabular text-[10px] text-[#dbe5ef] outline-none focus:border-sky-400/40"
                />
              </label>
            ))}
          </div>
        )}

        {models.length > 0 && (
          <>
            <div className="text-[9.5px] tracking-[0.18em] uppercase text-[#4f6072] pt-1">
              <b className="text-[#7c8fa3] font-semibold">3D-Modelle</b>
              <span className="ml-1.5 text-[#54687c]">{models.length}</span>
            </div>
            <div className="flex flex-col gap-2">
              {models.map((model) => (
                <div
                  key={model.assetId}
                  className="rounded-[8px] border border-white/[0.07] px-2 py-1.5 flex flex-col gap-1"
                >
                  <div className="flex items-center gap-1.5">
                    <span className="flex-1 truncate text-[9px] text-[#cad6e2]">{model.name}</span>
                    <button
                      type="button"
                      onClick={() => onRemoveModel?.(model.assetId)}
                      title="Modell entfernen"
                      className="text-[#6b7d90] hover:text-red-300 cursor-pointer text-[10px]"
                    >
                      ✕
                    </button>
                  </div>
                  <div className="grid grid-cols-3 gap-1">
                    {(
                      [
                        { key: 'x' as const, label: 'X', min: -40, max: 40, step: 0.1 },
                        { key: 'z' as const, label: 'Z', min: -40, max: 40, step: 0.1 },
                        { key: 'scale' as const, label: 'Grösse', min: 0.1, max: 10, step: 0.1 },
                      ]
                    ).map((field) => (
                      <label key={field.key} className="flex flex-col gap-[1px]">
                        <span className="text-[7.5px] uppercase tracking-[0.08em] text-[#6b7d90]">
                          {field.label}
                        </span>
                        <input
                          type="number"
                          min={field.min}
                          max={field.max}
                          step={field.step}
                          value={Number(model[field.key].toFixed(2))}
                          onChange={(e) => {
                            const next = Number(e.target.value);
                            if (!Number.isFinite(next)) return;
                            onChangeModel?.(model.assetId, {
                              [field.key]: Math.max(field.min, Math.min(field.max, next)),
                            });
                          }}
                          className="w-full rounded-[4px] border border-white/[0.09] bg-white/[0.03] px-1 py-[2px] font-mono-tabular text-[9px] text-[#dbe5ef] outline-none focus:border-sky-400/40"
                        />
                      </label>
                    ))}
                  </div>
                </div>
              ))}
            </div>
            <p className="text-[8px] text-[#4f6072]">
              Modelle lassen sich auch direkt in der Bühne mit der Maus verschieben.
            </p>
          </>
        )}

        <div className="text-[9.5px] tracking-[0.18em] uppercase text-[#4f6072] pt-1">
          <b className="text-[#7c8fa3] font-semibold">Akustik</b>
        </div>

        <div className="grid grid-cols-2 gap-1.5">
          <div className="rounded-[8px] border border-white/[0.07] px-2 py-1.5">
            <div className="text-[8px] uppercase tracking-[0.1em] text-[#6b7d90]">
              RT60 {acousticSummary ? '· Engine' : '· Schätzung'}
            </div>
            <div className="font-mono-tabular text-[13px] text-[#8fd8ff]">
              {(acousticSummary?.rt60 ?? rt60).toFixed(2)} s
            </div>
          </div>
          <div className="rounded-[8px] border border-white/[0.07] px-2 py-1.5">
            <div className="text-[8px] uppercase tracking-[0.1em] text-[#6b7d90]">Fläche</div>
            <div className="font-mono-tabular text-[11px] text-[#b8c8d8]">
              {Math.round(surface).toLocaleString('de-CH')} m²
            </div>
          </div>
        </div>

        <div className="text-[9.5px] tracking-[0.18em] uppercase text-[#4f6072] pt-1">
          <b className="text-[#7c8fa3] font-semibold">Presets</b>
        </div>
        <div className="flex flex-col gap-1">
          {PRESETS.map((preset) => {
            const active =
              Math.abs(preset.dimensions.widthM - dimensions.widthM) < 0.05 &&
              Math.abs(preset.dimensions.depthM - dimensions.depthM) < 0.05 &&
              Math.abs(preset.dimensions.heightM - dimensions.heightM) < 0.05;
            return (
              <button
                key={preset.name}
                type="button"
                onClick={() => onChangeDimensions(preset.dimensions)}
                className={`text-left px-2 py-[6px] rounded-[7px] border text-[9.5px] transition-colors cursor-pointer ${
                  active
                    ? 'border-sky-400/40 bg-sky-400/[0.1] text-sky-100'
                    : 'border-white/[0.07] text-[#b8c8d8] hover:bg-white/[0.06] hover:text-white'
                }`}
              >
                {preset.name}
                <span className="ml-1.5 text-[8px] text-[#54687c]">
                  {preset.dimensions.widthM}×{preset.dimensions.depthM}×{preset.dimensions.heightM} m
                </span>
              </button>
            );
          })}
        </div>

        {acousticSummary && (
          <div className="rounded-[8px] border border-emerald-400/25 bg-emerald-400/[0.06] px-2 py-1.5">
            <div className="text-[8px] uppercase tracking-[0.1em] text-emerald-300/80">
              Geometrie aktiv
            </div>
            <div className="text-[9.5px] text-emerald-100/90">
              {acousticSummary.occluded} von {acousticSummary.total} Quellen verdeckt
            </div>
          </div>
        )}

        <p className="text-[8.5px] leading-relaxed text-[#4f6072] pt-1">
          RT60 kommt aus der portierten 3D Sound Studio-Akustik (Sabine pro Frequenzband).
          Verdeckung, Kantenbeugung, Reflexionen und Kopfschatten werden live
          gerechnet — geometrisch, nicht als Wellensimulation.
        </p>
        {mutedGroups > 0 && (
          <p className="text-[8.5px] text-[#6b7d90]">
            {mutedGroups} Quelle{mutedGroups === 1 ? '' : 'n'} stummgeschaltet.
          </p>
        )}
      </div>
    </section>
  );
}
