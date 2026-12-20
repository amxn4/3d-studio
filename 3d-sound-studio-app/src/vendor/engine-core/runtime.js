import { cloneJson } from './schema.js';

/**
 * Deterministic, host-driven runtime clock. It owns no requestAnimationFrame,
 * timers, DOM, Three objects, WebAudio nodes, network calls, or hidden loops.
 * The UI/host calls advance(dtSeconds) from its own frame loop and adapts
 * emitted events to rendering/audio adapters.
 */
export class SceneRuntime {
  #engine; #mode = 'edit'; #time = 0; #playing = false; #listeners = new Set(); #sequence = 0; #startedSources = new Set(); #maxStep;
  constructor(engine, { maxStepSeconds = 0.1 } = {}) {
    if (!engine || typeof engine.getScene !== 'function' || typeof engine.evaluateAt !== 'function') throw new TypeError('SceneRuntime requires getScene() and evaluateAt(time).');
    if (!Number.isFinite(maxStepSeconds) || maxStepSeconds <= 0 || maxStepSeconds > 0.25) throw new RangeError('maxStepSeconds must be finite in (0, 0.25].');
    this.#engine = engine; this.#maxStep = maxStepSeconds;
  }
  get mode() { return this.#mode; } get time() { return this.#time; } get playing() { return this.#playing; }
  subscribe(listener) { if (typeof listener !== 'function') throw new TypeError('listener must be a function.'); this.#listeners.add(listener); return () => this.#listeners.delete(listener); }
  #emit(type, data = {}) { const e = Object.freeze({ eventId: `runtime-${++this.#sequence}`, type, time: this.#time, sceneId: this.#engine.getScene().sceneId, data: cloneJson(data) }); for (const listener of [...this.#listeners]) listener(e); return e; }
  setMode(mode) { if (!['edit','listen','walk'].includes(mode)) throw new TypeError(`Unknown runtime mode: ${mode}`); if (mode === 'walk') throw Object.assign(new Error('Walk/player adapter is not implemented.'),{code:'UNSUPPORTED_CAPABILITY'}); if (mode!==this.#mode){this.#playing=false;this.#startedSources.clear();this.#mode=mode;this.#emit('runtime.mode-changed',{mode});}return mode; }
  play() { if(this.#mode==='edit')throw Object.assign(new Error('Switch runtime to listen mode before playback.'),{code:'INVALID_RUNTIME_MODE'}); if(this.#playing)return false;this.#playing=true;this.#emit('playback.started');this.#scheduleActiveSources();return true; }
  pause() { if(!this.#playing)return false;this.#playing=false;this.#emit('playback.paused');return true; }
  seek(t) { const scene=this.#engine.getScene();if(!Number.isFinite(t)||t<0||t>scene.duration)throw new RangeError(`seek time must be within 0..${scene.duration} seconds.`);this.#time=t;this.#startedSources.clear();const evaluated=this.#engine.evaluateAt(t);this.#emit('playback.seeked',{evaluated});if(this.#playing)this.#scheduleActiveSources();return evaluated; }
  advance(deltaSeconds) {
    if(!this.#playing)return{advanced:0,time:this.#time,events:[]};if(!Number.isFinite(deltaSeconds)||deltaSeconds<0)throw new RangeError('deltaSeconds must be finite and non-negative.');
    const scene=this.#engine.getScene(),before=this.#time,step=Math.min(deltaSeconds,this.#maxStep);this.#time=Math.min(scene.duration,this.#time+step);const events=[],evaluated=this.#engine.evaluateAt(this.#time);
    for(const source of evaluated.audioSources){const start=source.timeline.start,end=source.timeline.end??scene.duration,active=this.#time>=start&&this.#time<end;
      if(active&&!this.#startedSources.has(source.id)){events.push(this.#emit('audio-source.start',{sourceId:source.id,pose:sourcePose(source,evaluated),source:source.source,gain:source.gain,loop:source.loop,resumed:before>=start}));this.#startedSources.add(source.id);}
      else if(!active&&this.#startedSources.has(source.id)){events.push(this.#emit('audio-source.stop',{sourceId:source.id}));this.#startedSources.delete(source.id);}
      else if(active&&source.spatial?.nodeId)events.push(this.#emit('audio-source.pose',{sourceId:source.id,pose:sourcePose(source,evaluated)}));
    }
    if(this.#time>=scene.duration){for(const sourceId of [...this.#startedSources]){events.push(this.#emit('audio-source.stop',{sourceId}));this.#startedSources.delete(sourceId);}this.#playing=false;this.#emit('playback.ended');}return{advanced:this.#time-before,time:this.#time,evaluated,events};
  }
  #scheduleActiveSources(){const scene=this.#engine.evaluateAt(this.#time);for(const source of scene.audioSources){const start=source.timeline.start,end=source.timeline.end??scene.duration;if(this.#time>=start&&this.#time<end&&!this.#startedSources.has(source.id)){this.#emit('audio-source.start',{sourceId:source.id,pose:sourcePose(source,scene),source:source.source,gain:source.gain,loop:source.loop,resumed:this.#time>start});this.#startedSources.add(source.id);}}}
  inspect() { return { mode: this.#mode, time: this.#time, playing: this.#playing, scheduledSources: [...this.#startedSources], sceneId: this.#engine.getScene().sceneId }; }
}
function sourcePose(source,scene){const id=source.spatial?.nodeId;if(id){const n=scene.nodes.find(x=>x.id===id&&x.enabled!==false);if(n)return cloneJson(n.worldTransform?.position ?? n.transform.position);}if(source.spatial?.position)return cloneJson(source.spatial.position);return{x:0,y:0,z:0};}
