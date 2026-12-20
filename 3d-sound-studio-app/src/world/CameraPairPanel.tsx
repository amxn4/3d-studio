import {useEffect, useRef, useState} from 'react';
// qrcode ships no TypeScript declarations of its own.
// @ts-ignore -- module resolves through qrcode's browser entry at build time.
import QRCode from 'qrcode';
import Peer from 'peerjs';
import type {DataConnection} from 'peerjs';

export interface CameraPose {
  x: number;
  y: number;
  z: number;
  yawDeg: number;
  pitchDeg: number;
  rollDeg: number;
  source: string;
  t: number;
}

interface Props {
  onPose: (pose: {x: number; y: number; z: number; yawDeg: number; pitchDeg: number; rollDeg: number; source: string; t: number}) => void;
  onStatus?: (s: {connected: boolean; peerId?: string; message?: string}) => void;
  className?: string;
}

const UI = {
  bg: '#0b1118',
  panel: 'rgba(255,255,255,.04)',
  line: 'rgba(255,255,255,.08)',
  text: '#dbe7f2',
  dim: 'rgba(219,231,242,.62)',
  faint: 'rgba(219,231,242,.4)',
  accent: '#38bdf8',
  copper: '#ffb27a',
  ok: '#4ade80',
  warn: '#fbbf24',
  err: '#f87171',
};

function isFiniteNumber(value: unknown): value is number {
  return typeof value === 'number' && Number.isFinite(value);
}

function friendlyPeerError(type: string): string {
  switch (type) {
    case 'browser-incompatible':
      return 'Dieser Browser unterstützt WebRTC nicht.';
    case 'network':
      return 'Netzwerkfehler – bitte Internetverbindung prüfen.';
    case 'server-error':
    case 'socket-error':
    case 'socket-closed':
      return 'PeerJS-Broker nicht erreichbar.';
    case 'ssl-unavailable':
      return 'Sichere Verbindung (HTTPS) erforderlich.';
    case 'peer-unavailable':
      return 'Gegenstelle nicht erreichbar.';
    case 'unavailable-id':
      return 'Peer-ID bereits belegt – Verbindung neu starten.';
    default:
      return `PeerJS-Fehler: ${type}`;
  }
}

/**
 * Desktop side of the phone-camera link.
 *
 * Creates one PeerJS peer on the public broker, shows the pairing URL as a QR
 * code and accepts any number of incoming data connections from phones. Every
 * `{type:'pose'}` message is forwarded to `onPose` (the 3D world uses it to
 * drive the scene camera).
 */
export default function CameraPairPanel({onPose, onStatus, className}: Props) {
  const [peerId, setPeerId] = useState<string | null>(null);
  const [pairUrl, setPairUrl] = useState<string | null>(null);
  const [qrDataUrl, setQrDataUrl] = useState<string | null>(null);
  const [qrError, setQrError] = useState<string | null>(null);
  const [connected, setConnected] = useState(false);
  const [openCount, setOpenCount] = useState(0);
  const [error, setError] = useState<string | null>(null);
  const [restartKey, setRestartKey] = useState(0);
  const [copied, setCopied] = useState(false);

  const onPoseRef = useRef(onPose);
  const onStatusRef = useRef(onStatus);
  onPoseRef.current = onPose;
  onStatusRef.current = onStatus;

  const peerIdRef = useRef<string | null>(null);
  const connsRef = useRef<Set<DataConnection>>(new Set());
  const openConnsRef = useRef<Set<DataConnection>>(new Set());

  useEffect(() => {
    let cancelled = false;

    const conns = new Set<DataConnection>();
    const openConns = new Set<DataConnection>();
    connsRef.current = conns;
    openConnsRef.current = openConns;
    peerIdRef.current = null;

    setPeerId(null);
    setPairUrl(null);
    setQrDataUrl(null);
    setQrError(null);
    setError(null);
    setConnected(false);
    setOpenCount(0);
    setCopied(false);

    const report = (message: string, overrideConnected?: boolean) => {
      onStatusRef.current?.({
        connected: overrideConnected ?? openConns.size > 0,
        peerId: peerIdRef.current ?? undefined,
        message,
      });
    };

    let peer: Peer;
    try {
      // Public PeerJS cloud broker, random own id.
      peer = new Peer();
    } catch (err) {
      const message = 'PeerJS konnte nicht gestartet werden.';
      setError(message);
      report(message, false);
      return;
    }

    let opened = false;
    peer.on('open', (id: string) => {
      // A broker reconnect emits 'open' again – keep the existing id/QR.
      if (cancelled || opened) return;
      opened = true;
      peerIdRef.current = id;
      setPeerId(id);
      const url = `${window.location.origin}${window.location.pathname}?pair=${encodeURIComponent(id)}`;
      setPairUrl(url);
      report('Warte auf Handy – QR-Code scannen');

      QRCode.toDataURL(url, {
        margin: 1,
        width: 220,
        color: {dark: '#0b1118', light: '#dbe7f2'},
      })
        .then((dataUrl: string) => {
          if (!cancelled) {
            setQrDataUrl(dataUrl);
            setQrError(null);
          }
        })
        .catch(() => {
          if (!cancelled) {
            setQrError('QR-Code konnte nicht erzeugt werden – URL manuell auf dem Handy öffnen.');
          }
        });
    });

    const acceptConnection = (conn: DataConnection) => {
      if (cancelled) return;
      conns.add(conn);

      conn.on('open', () => {
        if (cancelled) return;
        openConns.add(conn);
        setOpenCount(openConns.size);
        setConnected(true);
        setError(null);
        report('Handy verbunden');
      });

      conn.on('data', (raw: unknown) => {
        if (cancelled) return;
        if (!raw || typeof raw !== 'object') return;
        const msg = raw as Record<string, unknown>;
        if (msg.type !== 'pose') return;
        if (
          !isFiniteNumber(msg.x) ||
          !isFiniteNumber(msg.y) ||
          !isFiniteNumber(msg.z) ||
          !isFiniteNumber(msg.yawDeg) ||
          !isFiniteNumber(msg.pitchDeg) ||
          !isFiniteNumber(msg.rollDeg) ||
          !isFiniteNumber(msg.t)
        ) {
          return;
        }
        onPoseRef.current({
          x: msg.x,
          y: msg.y,
          z: msg.z,
          yawDeg: msg.yawDeg,
          pitchDeg: msg.pitchDeg,
          rollDeg: msg.rollDeg,
          source: typeof msg.source === 'string' ? msg.source : 'gyro',
          t: msg.t,
        });
      });

      const dropConnection = () => {
        openConns.delete(conn);
        conns.delete(conn);
        if (cancelled) return;
        setOpenCount(openConns.size);
        const stillConnected = openConns.size > 0;
        setConnected(stillConnected);
        report(stillConnected ? 'Handy verbunden' : 'Handy getrennt – warte auf Verbindung');
      };

      conn.on('close', dropConnection);
      conn.on('error', () => {
        dropConnection();
        if (!cancelled) setError('Datenverbindung zum Handy gestört.');
      });
    };

    peer.on('connection', acceptConnection);

    peer.on('disconnected', () => {
      if (cancelled) return;
      report('Broker getrennt – versuche Reconnect…');
      // PeerJS only reconnects the signalling socket; live P2P links stay up.
      try {
        if (!peer.destroyed) peer.reconnect();
      } catch {
        // ignore – 'error' handler reports fatal failures
      }
    });

    peer.on('error', (err) => {
      if (cancelled) return;
      const type = (err as {type?: string} | null)?.type ?? 'error';
      const message = friendlyPeerError(type);
      setError(message);
      report(message);
    });

    return () => {
      cancelled = true;
      for (const conn of conns) {
        try {
          conn.close();
        } catch {
          // ignore
        }
      }
      conns.clear();
      openConns.clear();
      try {
        peer.destroy();
      } catch {
        // ignore
      }
      const lastPeerId = peerIdRef.current ?? undefined;
      peerIdRef.current = null;
      onStatusRef.current?.({
        connected: false,
        peerId: lastPeerId,
        message: 'Getrennt',
      });
    };
  }, [restartKey]);

  const copyUrl = async () => {
    if (!pairUrl) return;
    try {
      await navigator.clipboard.writeText(pairUrl);
      setCopied(true);
      window.setTimeout(() => setCopied(false), 1600);
    } catch {
      setCopied(false);
    }
  };

  const statusColor = connected ? UI.ok : error ? UI.err : UI.warn;
  const statusLabel = connected
    ? openCount > 1
      ? `Verbunden · ${openCount} Geräte`
      : 'Verbunden'
    : peerId
      ? 'Warte auf Handy'
      : error
        ? 'Fehler'
        : 'Starte…';

  return (
    <div
      className={className}
      style={{
        background: UI.bg,
        color: UI.text,
        border: `1px solid ${UI.line}`,
        borderRadius: 16,
        padding: 16,
        boxSizing: 'border-box',
        fontFamily: "'Plus Jakarta Sans', ui-sans-serif, system-ui, sans-serif",
        display: 'flex',
        flexDirection: 'column',
        gap: 12,
      }}
    >
      <div style={{display: 'flex', alignItems: 'center', justifyContent: 'space-between', gap: 8}}>
        <div>
          <div style={{fontSize: 10, letterSpacing: '.18em', textTransform: 'uppercase', color: UI.faint}}>
            Handy-Kamera
          </div>
          <div style={{fontSize: 15, fontWeight: 600}}>QR-Code koppeln</div>
        </div>
        <span
          style={{
            display: 'inline-flex',
            alignItems: 'center',
            gap: 6,
            padding: '4px 10px',
            borderRadius: 999,
            background: UI.panel,
            border: `1px solid ${UI.line}`,
            fontSize: 11,
            color: UI.dim,
            whiteSpace: 'nowrap',
          }}
        >
          <span style={{width: 8, height: 8, borderRadius: 999, background: statusColor, boxShadow: `0 0 8px ${statusColor}`}} />
          {statusLabel}
        </span>
      </div>

      <div
        style={{
          display: 'flex',
          justifyContent: 'center',
          alignItems: 'center',
          background: '#dbe7f2',
          borderRadius: 14,
          padding: 10,
          minHeight: 240,
        }}
      >
        {qrDataUrl ? (
          <img
            src={qrDataUrl}
            alt="QR-Code zur Handy-Kopplung"
            width={220}
            height={220}
            style={{display: 'block', width: 220, height: 220, borderRadius: 8}}
          />
        ) : qrError ? (
          <div style={{color: '#0b1118', fontSize: 12, textAlign: 'center', padding: 16, lineHeight: 1.5}}>
            {qrError}
          </div>
        ) : (
          <div style={{color: '#0b1118', fontSize: 12, textAlign: 'center', padding: 16}}>
            {peerId ? 'QR-Code wird erzeugt…' : 'Verbinde mit PeerJS-Broker…'}
          </div>
        )}
      </div>

      {peerId ? (
        <div style={{display: 'flex', flexDirection: 'column', gap: 6}}>
          <div style={{display: 'flex', alignItems: 'center', justifyContent: 'space-between', gap: 8}}>
            <span style={{fontSize: 11, color: UI.faint}}>Peer-ID</span>
            <button
              type="button"
              onClick={copyUrl}
              style={{
                background: 'transparent',
                border: `1px solid ${UI.line}`,
                color: copied ? UI.accent : UI.dim,
                borderRadius: 8,
                fontSize: 11,
                padding: '3px 8px',
                cursor: 'pointer',
              }}
            >
              {copied ? 'Kopiert ✓' : 'Link kopieren'}
            </button>
          </div>
          <code
            style={{
              fontFamily: 'ui-monospace, SFMono-Regular, Menlo, Consolas, monospace',
              fontSize: 12,
              color: UI.accent,
              background: UI.panel,
              borderRadius: 8,
              padding: '6px 8px',
              wordBreak: 'break-all',
              userSelect: 'text',
            }}
          >
            {peerId}
          </code>
          {pairUrl ? (
            <div style={{fontSize: 10, color: UI.faint, wordBreak: 'break-all', lineHeight: 1.4}}>{pairUrl}</div>
          ) : null}
        </div>
      ) : null}

      {error ? (
        <div
          style={{
            fontSize: 11,
            color: UI.err,
            background: 'rgba(248,113,113,.08)',
            border: '1px solid rgba(248,113,113,.25)',
            borderRadius: 10,
            padding: '7px 10px',
          }}
        >
          {error}
        </div>
      ) : (
        <div
          style={{
            fontSize: 12,
            color: UI.dim,
            background: UI.panel,
            border: `1px solid ${UI.line}`,
            borderRadius: 10,
            padding: '8px 10px',
            lineHeight: 1.45,
          }}
        >
          QR mit Handy scannen → Sensoren erlauben → Handy bewegen. Die Kamera der Szene folgt der Handy-Bewegung.
        </div>
      )}

      <div style={{display: 'flex', alignItems: 'center', justifyContent: 'space-between', gap: 8, fontSize: 11, color: UI.faint}}>
        <span>
          {connected
            ? `${openCount} aktive Datenverbindung${openCount === 1 ? '' : 'en'} · P2P via WebRTC`
            : 'PeerJS öffentlicher Broker · Direktverbindung per WebRTC'}
        </span>
        <button
          type="button"
          onClick={() => setRestartKey((k) => k + 1)}
          style={{
            background: 'transparent',
            border: `1px solid ${UI.line}`,
            color: UI.text,
            borderRadius: 8,
            fontSize: 11,
            padding: '4px 9px',
            cursor: 'pointer',
            whiteSpace: 'nowrap',
          }}
        >
          Verbindung neu starten
        </button>
      </div>
    </div>
  );
}
