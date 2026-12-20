/**
 * Decode a generated clip and derive its real properties: duration, peak
 * waveform for the preview bars, and a rough spectral centre so the spatial
 * emitter gets a sensible base frequency instead of an invented one.
 *
 * Everything returned here comes from the audio itself — no local synth values.
 */
export interface DecodedAudioFacts {
  durationSec: number;
  bars: number[];
  baseFreq: number;
  peak: number;
}

const BAR_COUNT = 46;

export async function analyseAudioBlob(blob: Blob): Promise<DecodedAudioFacts> {
  const AudioCtx =
    window.AudioContext ||
    (window as unknown as { webkitAudioContext: typeof AudioContext }).webkitAudioContext;
  const ctx = new AudioCtx();
  try {
    const buffer = await ctx.decodeAudioData(await blob.arrayBuffer());
    const channel = buffer.getChannelData(0);
    const sampleRate = buffer.sampleRate;
    const total = channel.length;

    // Peak per bar segment = honest waveform of the real clip.
    const bars: number[] = [];
    const segment = Math.max(1, Math.floor(total / BAR_COUNT));
    let globalPeak = 0;
    for (let bar = 0; bar < BAR_COUNT; bar += 1) {
      let peak = 0;
      const start = bar * segment;
      const end = Math.min(total, start + segment);
      for (let i = start; i < end; i += 1) {
        const value = Math.abs(channel[i]);
        if (value > peak) peak = value;
      }
      if (peak > globalPeak) globalPeak = peak;
      bars.push(peak);
    }
    const normalised = globalPeak > 0 ? bars.map((value) => value / globalPeak) : bars;

    // Zero-crossing rate gives a cheap, honest spectral hint for the timbre.
    let crossings = 0;
    for (let i = 1; i < total; i += 1) {
      if ((channel[i - 1] < 0 && channel[i] >= 0) || (channel[i - 1] >= 0 && channel[i] < 0)) {
        crossings += 1;
      }
    }
    const zcr = total > 1 ? crossings / total : 0;
    const baseFreq = Math.max(60, Math.min(8000, (zcr * sampleRate) / 2));

    return {
      durationSec: buffer.duration,
      bars: normalised,
      baseFreq,
      peak: globalPeak,
    };
  } finally {
    void ctx.close().catch(() => {});
  }
}
