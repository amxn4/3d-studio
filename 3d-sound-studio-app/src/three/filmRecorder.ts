/**
 * Records the shot list to a WebM/MP4 file in the browser.
 *
 * The canvas stream is captured with MediaRecorder and the live master audio is
 * mixed in, so the exported clip carries the same binaural audio you hear. No
 * server is involved and nothing is uploaded.
 *
 * Honest limit: MediaRecorder writes whatever the browser supports — Chromium
 * gives WebM, Safari-only setups may not. The returned mime type says what was
 * produced instead of pretending it is always MP4.
 */
import type { CameraShot } from './filmShots';
import { sequenceDuration, SHOT_FPS } from './filmShots';

export interface RecordingResult {
  blob: Blob;
  mimeType: string;
  durationSec: number;
  frames: number;
}

export interface RecordOptions {
  canvas: HTMLCanvasElement;
  /**
   * Master audio as a MediaStream, produced by the engine's own AudioContext.
   * A node from another context cannot be connected here, so the caller must
   * pass a stream rather than a node.
   */
  audioStream?: MediaStream | null;
  shots: CameraShot[];
  /** Called per frame so the caller can move the camera. */
  onFrame: (timeSec: number, frameIndex: number) => void;
  /** Called when the recording is done. */
  onProgress?: (fraction: number) => void;
}

/** Pick a container the browser can actually write. */
export function pickRecorderMime(): string {
  // WebM first: Chromium advertises MP4 support but has produced zero-byte files
  // in testing, while VP8/VP9 recordings came out correctly.
  const candidates = [
    'video/webm;codecs=vp8,opus',
    'video/webm;codecs=vp9,opus',
    'video/webm',
    'video/mp4;codecs=avc1,mp4a.40.2',
    'video/mp4',
  ];
  if (typeof MediaRecorder === 'undefined') return '';
  for (const candidate of candidates) {
    if (MediaRecorder.isTypeSupported(candidate)) return candidate;
  }
  return '';
}

/**
 * Record the shot list. Resolves with the encoded clip; rejects when the browser
 * cannot record, so the caller can report a real reason instead of a silent
 * failure.
 */
export async function recordShotList(options: RecordOptions): Promise<RecordingResult> {
  const { canvas, audioStream, shots, onFrame, onProgress } = options;
  const mimeType = pickRecorderMime();
  if (!mimeType) {
    throw new Error('Dieser Browser kann keine Video-Aufnahme (MediaRecorder fehlt).');
  }

  const totalSec = sequenceDuration(shots);
  if (totalSec <= 0) throw new Error('Keine Shots zum Aufnehmen.');

  const videoStream = canvas.captureStream(SHOT_FPS);
  const tracks: MediaStreamTrack[] = [...videoStream.getVideoTracks()];

  // Mix the live master audio in, so the clip is not silent. The stream comes
  // from the engine's context; its tracks are borrowed, not owned here.
  const audioTracks = audioStream?.getAudioTracks() ?? [];
  tracks.push(...audioTracks);

  const stream = new MediaStream(tracks);
  const recorder = new MediaRecorder(stream, { mimeType, videoBitsPerSecond: 8_000_000 });
  const chunks: BlobPart[] = [];
  recorder.ondataavailable = (event) => {
    if (event.data.size > 0) chunks.push(event.data);
  };

  const finished = new Promise<Blob>((resolve) => {
    recorder.onstop = () => resolve(new Blob(chunks, { type: mimeType }));
  });

  recorder.start(200);

  const totalFrames = Math.max(1, Math.round(totalSec * SHOT_FPS));
  const startedAt = performance.now();
  for (let frame = 0; frame < totalFrames; frame += 1) {
    const timeSec = frame / SHOT_FPS;
    onFrame(timeSec, frame);
    onProgress?.(frame / totalFrames);
    // Pace the loop to real time so the recorder captures a smooth clip rather
    // than a burst of identical frames.
    const waitUntil = startedAt + (frame + 1) * (1000 / SHOT_FPS);
    const delay = waitUntil - performance.now();
    if (delay > 0) await new Promise((resolve) => setTimeout(resolve, delay));
  }

  recorder.stop();
  const blob = await finished;
  if (blob.size === 0) {
    for (const track of videoStream.getTracks()) track.stop();
    throw new Error('Der Browser hat eine leere Datei erzeugt — Aufnahme nicht möglich.');
  }

  // Only stop the video tracks: the audio tracks belong to the live engine and
  // must keep running after the recording ends.
  for (const track of videoStream.getTracks()) track.stop();

  return { blob, mimeType, durationSec: totalSec, frames: totalFrames };
}

/** Trigger a download for a recorded clip. */
export function downloadRecording(result: RecordingResult, baseName = '3d-sound-studio-film'): string {
  const extension = result.mimeType.includes('mp4') ? 'mp4' : 'webm';
  const url = URL.createObjectURL(result.blob);
  const a = document.createElement('a');
  a.href = url;
  a.download = `${baseName}.${extension}`;
  document.body.appendChild(a);
  a.click();
  document.body.removeChild(a);
  URL.revokeObjectURL(url);
  return extension;
}
