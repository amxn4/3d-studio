/**
 * useWorldAudio — React binding for WorldAudio.
 *
 * Owns exactly one WorldAudio instance per component and keeps it in step with the
 * scene: the microphone pose comes from the listener prop, the emitter set from the
 * sources prop (world positions, not polar angles). The hook computes nothing about
 * the audio itself; it only moves data in and drives the frame loop.
 *
 * Browser rules honoured here:
 *  - the AudioContext is only created inside start(), which the UI must call from a
 *    click (autoplay policy);
 *  - no requestAnimationFrame runs while `enabled` is false or nothing has started;
 *  - unmount cancels the frame and disposes the engine.
 */
import { useCallback, useEffect, useMemo, useRef, useState } from 'react';
import { WorldAudio } from './worldAudio';

/**
 * Stable key for a source list diff.
 *
 * Only identity and sound-shaping metadata are encoded — never the position. The
 * position is read through a closure every frame, so a moving object must NOT
 * re-register its source (that would rebuild the voice and click).
 */
function sourcesKey(list) {
  if (!Array.isArray(list) || list.length === 0) return '';
  let key = '';
  for (const item of list) {
    if (!item || item.id === undefined || item.id === null) continue;
    key +=
      String(item.id) +
      '\u0001' +
      (item.timbre ?? '') +
      '\u0001' +
      (item.name ?? '') +
      '\u0001' +
      (item.color ?? '') +
      '\u0001' +
      (item.baseFreq ?? '') +
      '\u0001' +
      (item.gainDb ?? '') +
      '\u0002';
  }
  return key;
}

/**
 * @param {{
 *   enabled?: boolean,
 *   listener?: {x?:number,y?:number,z?:number,yawDeg?:number,pitchDeg?:number},
 *   sources?: Array<{id:string,name?:string,color?:string,timbre?:string,baseFreq?:number,gainDb?:number,position?:{x:number,y:number,z:number}}>,
 *   muted?: Record<string, boolean>
 * }} options
 * @returns {{ready:boolean, ku100:boolean, start:Function, stop:Function, error:Error|null}}
 */
export default function useWorldAudio({ enabled = false, listener = null, sources = [], muted = null } = {}) {
  const audioRef = useRef(null);
  const frameRef = useRef(0);
  const startTimeRef = useRef(0);
  /** Live props, read by the frame loop without re-subscribing it. */
  const propsRef = useRef({ listener, sources, muted });
  /** Latest start() promise, so the effect can await the same call. */
  const startPromiseRef = useRef(null);

  const [ready, setReady] = useState(false);
  const [ku100, setKu100] = useState(false);
  const [error, setError] = useState(null);

  const getAudio = useCallback(() => {
    if (!audioRef.current) audioRef.current = new WorldAudio();
    return audioRef.current;
  }, []);

  // Keep the newest props visible to the frame loop and the source differs.
  useEffect(() => {
    propsRef.current = { listener, sources, muted };
    const audio = audioRef.current;
    if (!audio) return;
    if (listener) audio.setListener(listener);
    if (muted) {
      for (const id of Object.keys(muted)) audio.setMuted(id, Boolean(muted[id]));
    }
  }, [listener, sources, muted]);

  // Source list diff, keyed on the id list only, so parent re-renders with fresh
  // positions do not churn the engine voices.
  const sourceKey = useMemo(() => sourcesKey(sources), [sources]);
  useEffect(() => {
    const audio = getAudio();
    const wanted = new Map();
    for (const source of propsRef.current.sources || []) {
      if (source && source.id !== undefined && source.id !== null) wanted.set(String(source.id), source);
    }

    // Remove sources that vanished from the scene.
    for (const id of Array.from(audio.sources.keys())) {
      if (!wanted.has(id)) audio.removeSource(id);
    }

    // Add or refresh the rest. The position closure reads the mutable entry from the
    // ref-held list, so movement does not require re-registering sources.
    for (const [id, source] of wanted) {
      const getPosition = () => {
        const list = propsRef.current.sources;
        if (!Array.isArray(list)) return null;
        for (const candidate of list) {
          if (candidate && candidate.id !== undefined && candidate.id !== null && String(candidate.id) === id) {
            return candidate.position || null;
          }
        }
        return null;
      };
      if (!audio.sources.has(id)) {
        audio.addSource({
          id,
          name: source.name,
          color: source.color,
          timbre: source.timbre,
          baseFreq: source.baseFreq,
          gainDb: source.gainDb,
          spread: source.spread,
          getPosition,
        });
      } else {
        audio.updateSource(id, {
          name: source.name,
          color: source.color,
          timbre: source.timbre,
          baseFreq: source.baseFreq,
          gainDb: source.gainDb,
          spread: source.spread,
          getPosition,
        });
      }
    }

    if (propsRef.current.muted) {
      for (const id of Object.keys(propsRef.current.muted)) {
        audio.setMuted(id, Boolean(propsRef.current.muted[id]));
      }
    }
    // getAudio is stable; sourceKey encodes id + sound-shaping metadata.
  }, [sourceKey, getAudio]);

  /**
   * State-free teardown, safe to call from an effect.
   *
   * The effect must not call setState synchronously (that causes cascading
   * renders), so the effect path uses halt() and the public stop() adds the state
   * update on top. `ready` is additionally derived from `enabled`, so the UI still
   * reports "not running" the instant a scene is disabled.
   */
  const halt = useCallback(() => {
    if (frameRef.current) {
      cancelAnimationFrame(frameRef.current);
      frameRef.current = 0;
    }
    const audio = audioRef.current;
    if (audio) audio.stop();
  }, []);

  const stop = useCallback(() => {
    halt();
    setReady(false);
  }, [halt]);

  const start = useCallback(async () => {
    const audio = getAudio();
    if (audio.started) {
      setReady(true);
      setKu100(Boolean(audio.ku100));
      return audio.ku100;
    }
    if (startPromiseRef.current) return startPromiseRef.current;
    const run = (async () => {
      try {
        const listenerNow = propsRef.current.listener;
        if (listenerNow) audio.setListener(listenerNow);
        const active = await audio.start();
        startTimeRef.current = 0;
        setKu100(Boolean(active));
        setError(active ? null : new Error('KU100-Datensatz konnte nicht geladen werden.'));
        setReady(Boolean(audio.started));
        return active;
      } catch (cause) {
        setError(cause instanceof Error ? cause : new Error(String(cause)));
        setKu100(false);
        setReady(false);
        return false;
      } finally {
        startPromiseRef.current = null;
      }
    })();
    startPromiseRef.current = run;
    return run;
  }, [getAudio]);

  // enabled drives start/stop. Nothing is requested without it, so a muted scene
  // never opens an AudioContext.
  useEffect(() => {
    if (!enabled) {
      halt();
      return undefined;
    }
    const audio = getAudio();
    if (!audio.started) void start();
    return undefined;
  }, [enabled, start, halt, getAudio]);

  // Frame loop: only while enabled AND the engine actually runs.
  useEffect(() => {
    if (!enabled) return undefined;
    const tick = (now) => {
      frameRef.current = requestAnimationFrame(tick);
      const audio = audioRef.current;
      if (!audio || !audio.started) return;
      if (!startTimeRef.current) startTimeRef.current = now;
      const elapsed = Math.max(0, (now - startTimeRef.current) / 1000);
      const { listener: pose, muted: muteMap } = propsRef.current;
      if (pose) audio.setListener(pose);
      if (muteMap) {
        for (const id of Object.keys(muteMap)) audio.setMuted(id, Boolean(muteMap[id]));
      }
      audio.sync(elapsed);
    };
    frameRef.current = requestAnimationFrame(tick);
    return () => {
      if (frameRef.current) cancelAnimationFrame(frameRef.current);
      frameRef.current = 0;
    };
  }, [enabled]);

  // Unmount: stop the loop, silence the graph, close the context.
  useEffect(
    () => () => {
      if (frameRef.current) {
        cancelAnimationFrame(frameRef.current);
        frameRef.current = 0;
      }
      const audio = audioRef.current;
      audioRef.current = null;
      if (audio) audio.dispose();
    },
    [],
  );

  // `ready` is derived from enabled as well as the engine state, so disabling a
  // scene reports "not running" immediately without a setState inside an effect.
  return { ready: enabled && ready, ku100, start, stop, error };
}
