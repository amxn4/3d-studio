import { useEffect, useRef, useState } from "react";
import { useStudioShell } from "./studio-shell-context.js";
import { ko } from "../locale.js";

/* The Prompt face of the dock. One box, two faces: the cut lives in Animation,
   the words that direct it live here. Submitting a prompt hands it to the same
   studio action the menu bar's prompt entry uses, so nothing is duplicated. */
export default function PromptDockFace({ hidden = false }) {
	const { runStudioAction, composerOpen, setComposerOpen } = useStudioShell() ?? {};
	const [text, setText] = useState("");
	const [busy, setBusy] = useState(false);
	const inputRef = useRef(null);

	useEffect(() => {
		if (!hidden) inputRef.current?.focus();
	}, [hidden]);

	async function submit() {
		const prompt = text.trim();
		if (!prompt || busy || !runStudioAction) return;
		setBusy(true);
		try {
			await runStudioAction("studio.prompt", { prompt });
			setText("");
		} finally {
			setBusy(false);
		}
	}

	return (
		<div className="bottom-prompt" hidden={hidden}>
			<div className="bottom-prompt-row">
				<svg className="bottom-prompt-icon" viewBox="0 0 16 16" aria-hidden="true">
					<path d="M2.5 3.5h11M2.5 8h7M2.5 12.5h9" fill="none" stroke="currentColor" strokeWidth="1.4" strokeLinecap="round" />
				</svg>
				<textarea
					ref={inputRef}
					className="bottom-prompt-input"
					value={text}
					rows={2}
					placeholder={ko(
						"Describe the scene, the sound or the shot… e.g. \"A pirate island at sunset, fire crackling on the left.\"",
						"장면, 사운드, 샷을 설명하세요… 예: \"석양의 해적 섬, 왼쪽에서 모닥불이 타닥거린다\"",
					)}
					onChange={(event) => setText(event.target.value)}
					onKeyDown={(event) => {
						if (event.key === "Enter" && !event.shiftKey) {
							event.preventDefault();
							void submit();
						}
					}}
				/>
				<button type="button" className="bottom-prompt-send" disabled={busy || !text.trim()} onClick={() => void submit()}>
					{busy ? ko("Working…", "작업 중…") : ko("Send", "보내기")}
				</button>
			</div>
			<div className="bottom-prompt-hint">
				<span>{ko("Enter sends · Shift+Enter adds a line", "Enter 전송 · Shift+Enter 줄바꿈")}</span>
				{setComposerOpen && (
					<button type="button" className="bottom-prompt-more" onClick={() => setComposerOpen(true)}>
						{ko("Full composer", "전체 작성기")}
					</button>
				)}
			</div>
		</div>
	);
}
