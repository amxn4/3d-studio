/**
 * Conversation display for the Sound Director.
 *
 * Display only: the prompt box below is the input. Destructive or paid actions
 * arrive as a confirmation card — they run only when the user clicks Agree.
 */
import type { AgentChatMessage } from '../agent/soundDirector';

export type { AgentChatMessage };

export interface PendingConfirmation {
  id: string;
  title: string;
  detail: string;
  call: { id?: string; function?: { name?: string; arguments?: string } };
}

interface AgentChatProps {
  messages: AgentChatMessage[];
  busy: boolean;
  error: string | null;
  pending: PendingConfirmation | null;
  onResolvePending: (accepted: boolean) => void;
}

export function AgentChat({ messages, busy, error, pending, onResolvePending }: AgentChatProps) {
  if (messages.length === 0 && !busy && !error && !pending) return null;

  return (
    <div className="pointer-events-auto w-full mb-2.5 flex flex-col gap-[6px] px-1">
      {messages.map((message, index) => {
        if (message.role === 'tool') return null;
        if (!message.content) {
          if (message.tool_calls?.length) {
            return (
              <div key={index} className="flex justify-start">
                <span className="text-[9px] text-sky-300/80">
                  ⚙ {message.tool_calls.map((c) => c.function?.name).join(', ')}
                </span>
              </div>
            );
          }
          return null;
        }
        const isUser = message.role === 'user';
        return (
          <div key={index} className={`flex ${isUser ? 'justify-end' : 'justify-start'}`}>
            <span
              className={`max-w-[88%] rounded-[10px] px-2.5 py-[6px] text-[11px] leading-relaxed whitespace-pre-wrap ${
                isUser ? 'bg-sky-400/[0.16] text-[#dceaf8]' : 'bg-white/[0.05] text-[#cad6e2]'
              }`}
            >
              {message.content}
            </span>
          </div>
        );
      })}

      {pending && (
        <div className="rounded-[10px] border border-amber-400/40 bg-amber-400/[0.08] px-2.5 py-2">
          <div className="text-[11px] font-semibold text-amber-100">{pending.title}</div>
          <p className="mt-[3px] text-[10px] leading-relaxed text-amber-200/90">{pending.detail}</p>
          <div className="mt-2 flex gap-1.5">
            <button
              type="button"
              onClick={() => onResolvePending(true)}
              className="px-2.5 py-[5px] rounded-[6px] bg-amber-400/25 text-[9.5px] font-semibold uppercase tracking-[0.06em] text-amber-100 hover:bg-amber-400/40 cursor-pointer"
            >
              Ja, ausführen
            </button>
            <button
              type="button"
              onClick={() => onResolvePending(false)}
              className="px-2.5 py-[5px] rounded-[6px] text-[9.5px] uppercase tracking-[0.06em] text-[#9aa9b8] hover:bg-white/[0.06] hover:text-white cursor-pointer"
            >
              Abbrechen
            </button>
          </div>
        </div>
      )}

      {busy && (
        <div className="flex justify-start">
          <span className="text-[10px] text-[#6e8196]">Sound Director denkt …</span>
        </div>
      )}
      {error && (
        <div className="rounded-[8px] border border-red-400/30 bg-red-400/[0.07] px-2 py-[6px] text-[9.5px] text-red-200">
          {error}
        </div>
      )}
    </div>
  );
}
