/**
 * Review flow for generated sounds.
 *
 * The owner's rule: after a scene request, EVERY missing sound is generated
 * first and then shown for a decision — keep it, or generate it again. Nothing
 * lands in the scene as a synthesiser stand-in.
 *
 * This module holds that state machine so it can be tested without a browser:
 *   pending → generating → ready → (accepted | rejected → generating …)
 */

export type ReviewStatus = 'pending' | 'generating' | 'ready' | 'failed' | 'accepted' | 'rejected';

export interface SoundCandidate {
  /** Stable key: the blueprint layer role, or a slug of the name. */
  id: string;
  name: string;
  /** English prompt used for generation. */
  prompt: string;
  /** Where this sound belongs, taken from the blueprint. */
  azimuth: number;
  elevation: number;
  distance: number;
  gainDb: number;
  spread: number;
  status: ReviewStatus;
  /** Object URL of the generated clip once ready. */
  audioUrl?: string;
  /** Attempt counter, so a second rejection asks for a different take. */
  attempt: number;
  /** Error text when generation failed. */
  error?: string;
}

/** Variation hints appended on a retry so the second take really differs. */
const RETRY_HINTS = [
  '',
  ', alternative take, darker and less bright',
  ', alternative take, closer perspective and more texture',
  ', alternative take, wider and more ambient',
];

export function promptForAttempt(prompt: string, attempt: number): string {
  const hint = RETRY_HINTS[Math.min(attempt, RETRY_HINTS.length - 1)];
  return `${prompt}${hint}`.slice(0, 440);
}

export interface ReviewSummary {
  total: number;
  ready: number;
  accepted: number;
  rejected: number;
  failed: number;
  /** True when every candidate is decided and at least one is accepted. */
  complete: boolean;
  acceptedIds: string[];
}

export function summariseReview(candidates: SoundCandidate[]): ReviewSummary {
  const acceptedIds = candidates.filter((c) => c.status === 'accepted').map((c) => c.id);
  const summary = {
    total: candidates.length,
    ready: candidates.filter((c) => c.status === 'ready').length,
    accepted: acceptedIds.length,
    rejected: candidates.filter((c) => c.status === 'rejected').length,
    failed: candidates.filter((c) => c.status === 'failed').length,
    complete: false,
    acceptedIds,
  };
  summary.complete =
    candidates.length > 0 &&
    acceptedIds.length > 0 &&
    candidates.every((c) => c.status === 'accepted' || c.status === 'failed');
  return summary;
}

/** One line for the chat: what is still open. */
export function reviewPromptText(summary: ReviewSummary): string {
  if (summary.total === 0) return 'Keine Klänge zu prüfen.';
  if (summary.complete) return `${summary.accepted} Klang/Klänge übernommen.`;
  const open = summary.total - summary.accepted - summary.failed;
  return `${summary.ready} von ${summary.total} bereit • ${open} offen • ${summary.failed} fehlgeschlagen`;
}
