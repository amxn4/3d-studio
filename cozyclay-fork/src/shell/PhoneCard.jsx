import "../panels/feature-panels.css";

// The shot-camera box hands the phone camera a link. This card only shows the
// state of that link — the QR is a picture the caller produced, the peer id is
// a string, and both restart and tracking are the caller's to perform.
const PEER_CHARS = 8;

function shortenPeer(peerId) {
	if (!peerId) return "";
	return peerId.length > PEER_CHARS ? `${peerId.slice(0, PEER_CHARS)}…` : peerId;
}

function PhoneGlyph() {
	return (
		<svg viewBox="0 0 16 16" width="16" height="16" fill="none" stroke="currentColor" strokeWidth="1.5" strokeLinecap="round" strokeLinejoin="round" aria-hidden="true">
			<path d="M5.25 2.25h5.5a1 1 0 0 1 1 1v9.5a1 1 0 0 1-1 1h-5.5a1 1 0 0 1-1-1v-9.5a1 1 0 0 1 1-1z M7 12.25h2" />
		</svg>
	);
}

function MoveGlyph() {
	return (
		<svg viewBox="0 0 16 16" width="16" height="16" fill="none" stroke="currentColor" strokeWidth="1.5" strokeLinecap="round" strokeLinejoin="round" aria-hidden="true">
			<path d="M2.75 8h10.5 M10.75 5.5 13.25 8l-2.5 2.5" />
		</svg>
	);
}

export default function PhoneCard({ status, qrDataUrl, peerId, onRestart, tracking, onToggleTracking }) {
	const connected = Boolean(status?.connected);
	const message = status?.message ?? "";
	const peerShort = shortenPeer(peerId);

	return (
		<section className="fpanel-phone fpanel">
			<div className="fpanel-head">
				<span className="fpanel-head-icon">
					<PhoneGlyph />
				</span>
				<span className="fpanel-title">Handy-Kamera</span>
				<span className="fpanel-phone-status" data-on={connected ? "true" : "false"}>
					<span className="fpanel-dot" aria-hidden="true" />
					{connected ? "VERBUNDEN" : "WARTET"}
				</span>
			</div>

			{connected ? (
				<div className="fpanel-phone-live">
					<MoveGlyph />
					<span>Verbunden · Handy bewegen → Kamera folgt</span>
				</div>
			) : qrDataUrl ? (
				<div className="fpanel-qr">
					<img src={qrDataUrl} alt="QR-Code zum Verbinden des Handys" width="96" height="96" />
				</div>
			) : (
				<div className="fpanel-qr-empty">Verbinde…</div>
			)}

			{!connected && message ? <div className="fpanel-phone-row"><span>{message}</span></div> : null}

			<div className="fpanel-peer">
				<span>ID</span>
				<code title={peerId ?? ""}>{peerShort || "—"}</code>
			</div>

			<div className="fpanel-phone-row">
				<span>Tracking</span>
				<span className="fpanel-row-side" data-on={tracking ? "true" : "false"}>
					{tracking ? "AN" : "AUS"}
					<button
						type="button"
						className="fpanel-switch"
						aria-pressed={tracking ? "true" : "false"}
						aria-label="Tracking umschalten"
						title={tracking ? "Tracking ausschalten" : "Tracking einschalten"}
						onClick={() => onToggleTracking?.()}
					>
						<span aria-hidden="true" />
					</button>
				</span>
			</div>

			<button type="button" className="fpanel-btn" onClick={() => onRestart?.()}>
				Neu verbinden
			</button>
		</section>
	);
}
