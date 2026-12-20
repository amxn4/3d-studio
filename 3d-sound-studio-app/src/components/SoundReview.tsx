/**
 * Review cards for generated sounds.
 *
 * The owner's rule: generate first, then decide per sound. Nothing is added to
 * the scene before it was heard, and nothing is faked with a synthesiser.
 */
import type { SoundCandidate } from '../agent/soundReview';
import { reviewPromptText, summariseReview } from '../agent/soundReview';

interface SoundReviewProps {
  candidates: SoundCandidate[];
  busy: boolean;
  onDecision: (id: string, accepted: boolean) => void;
  onAcceptAll: () => void;
  onDismiss: () => void;
}

export function SoundReview({ candidates, busy, onDecision, onAcceptAll, onDismiss }: SoundReviewProps) {
  if (candidates.length === 0) return null;
  const summary = summariseReview(candidates);

  return (
    <div className="pointer-events-auto w-full mb-2.5 rounded-[12px] border border-white/[0.09] bg-[#111923]/95 p-2.5">
      <div className="flex items-center gap-2 mb-2">
        <span className="text-[11px] font-semibold text-[#e8eef6]">Klang-Prüfung</span>
        <span className="text-[9.5px] text-[#6e8196]">{reviewPromptText(summary)}</span>
        <span className="flex-1" />
        {(summary.accepted > 0 || summary.ready > 0) && (
          <button
            type="button"
            onClick={onAcceptAll}
            disabled={busy}
            className="px-2 py-[3px] rounded-[5px] bg-emerald-400/20 text-[9px] uppercase tracking-[0.06em] text-emerald-200 hover:bg-emerald-400/30 disabled:opacity-40 cursor-pointer"
          >
            Alle behalten
          </button>
        )}
        <button
          type="button"
          onClick={onDismiss}
          className="w-[18px] h-[18px] grid place-items-center rounded-[4px] text-[#4f6072] hover:text-white cursor-pointer"
        >
          ✕
        </button>
      </div>

      <div className="flex flex-col gap-[6px] max-h-[260px] overflow-y-auto">
        {candidates.map((candidate) => (
          <div
            key={candidate.id}
            className={`rounded-[9px] border px-2 py-1.5 flex items-center gap-2 ${
              candidate.status === 'accepted'
                ? 'border-emerald-400/40 bg-emerald-400/[0.07]'
                : candidate.status === 'failed'
                  ? 'border-red-400/30 bg-red-400/[0.05]'
                  : 'border-white/[0.08] bg-white/[0.02]'
            }`}
          >
            <div className="flex flex-col min-w-0 flex-1">
              <span className="text-[10.5px] text-[#dde5ee] truncate">{candidate.name}</span>
              <span className="text-[8.5px] text-[#6e8196] truncate">
                {candidate.status === 'generating' && 'wird erzeugt …'}
                {candidate.status === 'ready' && `Versuch ${candidate.attempt + 1} · anhören und entscheiden`}
                {candidate.status === 'accepted' && 'übernommen'}
                {candidate.status === 'rejected' && 'abgelehnt'}
                {candidate.status === 'failed' && (candidate.error ?? 'fehlgeschlagen')}
              </span>
            </div>

            {candidate.audioUrl && (
              <audio
                src={candidate.audioUrl}
                controls
                preload="none"
                className="h-[26px] w-[150px] flex-none"
              />
            )}

            {candidate.status === 'ready' && (
              <>
                <button
                  type="button"
                  onClick={() => onDecision(candidate.id, true)}
                  disabled={busy}
                  title="Diesen Klang behalten"
                  className="w-[26px] h-[24px] rounded-[5px] bg-emerald-400/20 text-emerald-200 hover:bg-emerald-400/35 disabled:opacity-40 cursor-pointer text-[12px]"
                >
                  ✓
                </button>
                <button
                  type="button"
                  onClick={() => onDecision(candidate.id, false)}
                  disabled={busy}
                  title="Neu erzeugen"
                  className="w-[26px] h-[24px] rounded-[5px] bg-amber-400/20 text-amber-200 hover:bg-amber-400/35 disabled:opacity-40 cursor-pointer text-[12px]"
                >
                  ↻
                </button>
              </>
            )}
            {candidate.status === 'generating' && (
              <span className="w-2 h-2 rounded-full bg-sky-400 animate-pulse flex-none" />
            )}
          </div>
        ))}
      </div>
    </div>
  );
}
