// Optional bridge from canonical scene audio sources to the owner's existing
// SpatialAudioEngine. Engine project imports no React/UI modules. The UI host
// supplies the SpatialAudioEngine instance, verified decoded-buffer resolver,
// listener state, acoustics state and track modifiers.

export const DEFAULT_OWNER_ACOUSTICS = Object.freeze({
  doppler: 0.3, roomSize: 0.71, reverbTime: 0.58, width: 0.66,
  elevScatter: 0.38, lfeSend: 0.44, hrtfModel: 'SOFA / KU100', absorption: 'Rigid',
  headYawDeg: 0, headPitchDeg: 0, reverbSize: 58, airAbsorption: 28,
  dopplerAmount: 30, masterGainDb: -1.5,
});

const SYNTH_RECIPES = Object.freeze({
  sub: 'sub', pad: 'pad', arp: 'arp', texture: 'pad', pulse: 'arp',
  choir: 'choir', birds: 'birds', water: 'water', rain: 'rain', wind: 'wind', fire: 'fire', thunder: 'thunder',
});
const PALETTE = ['#38bdf8', '#c084fc', '#f59e0b', '#f472b6', '#34d399', '#f87171'];
const clamp = (v, a, b) => Math.min(b, Math.max(a, v));
const finite = Number.isFinite;
function tintFor(id) { let h=2166136261;for(const c of String(id))h=Math.imul(h^c.charCodeAt(0),16777619);return PALETTE[(h>>>0)%PALETTE.length]; }
function worldPose(source, scene) {
  if(source.spatial?.nodeId){const node=scene.nodes.find(n=>n.id===source.spatial.nodeId&&n.enabled!==false);if(!node)return null;return node.worldTransform?.position??node.transform.position;}
  return source.spatial?.position??{x:0,y:0,z:0};
}
function sphericalFromWorld(p, listener) {
  const x=p.x-listener.x,y=p.y-listener.y,z=p.z-listener.z,d=Math.hypot(x,y,z);
  if(d<1e-8)return{azimuth:0,elevation:0,distance:0.5};
  return {azimuth:clamp(Math.atan2(x,-z)*180/Math.PI,-180,180),elevation:clamp(Math.asin(clamp(y/d,-1,1))*180/Math.PI,-90,90),distance:d};
}
function ownerGroup(source, scene, trackToGroup) {
  const ownerGroups=new Set(['grp-ambience','grp-characters','grp-fx','grp-dynamic']);
  if(ownerGroups.has(source.groupId))return source.groupId;
  const matchingTracks=(scene.timeline?.tracks??[]).filter(track=>track.sourceIds?.includes(source.id));
  for(const track of matchingTracks){if(trackToGroup[track.id])return trackToGroup[track.id];if(track.name){const n=track.name.toLowerCase();if(n.includes('ambience')||n.includes('ambient'))return'grp-ambience';if(n.includes('character')||n.includes('voice'))return'grp-characters';if(n.includes('fx')||n.includes('effect'))return'grp-fx';}}
  for(const track of source.trackIds??[])if(trackToGroup[track])return trackToGroup[track];
  return trackToGroup[source.trackId]??source.extensions?.ownerUi?.groupId??'grp-dynamic';
}

/**
 * Convert a sampled canonical scene to owner `SpatialEmitter[]` DTOs.
 * `verifyDecodedBuffer` MUST confirm the key is in the injected owner's private
 * decoded buffer map; asset catalogue availability alone is insufficient and
 * must never silently fall back to a synth voice.
 */
export async function projectSceneToOwnerEmitters(scene,{
  listenerPosition={x:0,y:1.45,z:0},assetResolver=async()=>null,verifyDecodedBuffer=async()=>false,
  trackToGroup={'track-ambience':'grp-ambience','track-characters':'grp-characters','track-fx':'grp-fx','track-main':'grp-dynamic'},
  strict=true,
}={}){
  if(!scene||!Array.isArray(scene.audioSources)||!Array.isArray(scene.nodes))throw new TypeError('A canonical scene document is required.');
  const unresolved=[],emitters=[];
  for(const source of scene.audioSources){
    const spec=source.source??{},world=worldPose(source,scene);
    const pose=world?sphericalFromWorld(world,listenerPosition):null;
    const explicitTimbre=spec.parameters?.timbre??spec.timbre??source.extensions?.ownerUi?.timbre;
    const recipe=spec.kind==='generated'?SYNTH_RECIPES[spec.generator]??SYNTH_RECIPES[explicitTimbre]:undefined;
    let available=Boolean(recipe&&world),customAudioKey;
    if(!world)unresolved.push({sourceId:source.id,status:'missing-anchor',reason:'Audio source anchor is missing or disabled; no origin fallback will be played.'});
    if(spec.kind==='generated'&&!recipe)unresolved.push({sourceId:source.id,status:'unsupported-synth-recipe',reason:'This owner synth backend has no registered mapping for the requested generator/timbre.'});
    if(['asset','url','buffer'].includes(spec.kind)){
      const ref=spec.assetRef??spec.uri??spec.bufferId;
      try{
        const resolved=ref?await assetResolver(ref,{sourceId:source.id,mediaType:'audio'}):null;
        const key=resolved?.customAudioKey;
        const decoded=resolved?.available===true&&typeof key==='string'&&await verifyDecodedBuffer(key,{sourceId:source.id,assetRef:ref});
        if(decoded&&world){customAudioKey=key;available=true;}
        else unresolved.push({sourceId:source.id,assetRef:ref??null,status:resolved?.status??'unresolved',reason:'A verified asset AND owner-decoded customAudioKey are both required.'});
      }catch(e){unresolved.push({sourceId:source.id,assetRef:ref??null,status:'resolver-error',reason:String(e?.message??e)});}
    }else if(!recipe&&spec.kind!=='generated')unresolved.push({sourceId:source.id,status:'unresolved',reason:`Source kind ${spec.kind??'missing'} is not renderable by the owner audio engine adapter.`});
    if(strict&&!available)continue;
    const em=source.extensions?.ownerUi??{};
    const poseValues=pose??{azimuth:0,elevation:0,distance:0.5};
    emitters.push({
      id:source.id,groupId:ownerGroup(source,scene,trackToGroup),kind:source.kind==='character'?'character':'sound',
      name:source.name??source.id,role:source.role??(source.kind==='character'?'Character':undefined),
      badge:em.badge??'BNR/HRTF',color:em.color??tintFor(source.id),
      azimuth:poseValues.azimuth,elevation:poseValues.elevation,distance:poseValues.distance,
      gainDb:source.muted?-48:20*Math.log10(Math.max(source.gain??1,1e-6)),
      spread:clamp(source.spatial?.spread??em.spread??0,0,100),motion:'static',motionSpeed:0,
      muted:Boolean(source.muted)||!available,solo:Boolean(source.solo),
      timbre:recipe??'pad',baseFreq:clamp(Number(spec.parameters?.baseFreq??em.baseFreq??220),20,12000),
      seed:Number.isInteger(spec.parameters?.seed)?spec.parameters.seed:hashSeed(source.id),
      ...(customAudioKey?{customAudioKey}:{}),
    });
  }
  return {emitters,unresolved};
}

/** UI calls start only from a user gesture; the adapter never auto-starts audio. */
export function createOwnerAudioAdapter(ownerEngine,{
  listenerPosition=()=>({x:0,y:1.45,z:0}),acoustics=()=>DEFAULT_OWNER_ACOUSTICS,bpm=()=>120,
  assetResolver=async()=>null,verifyDecodedBuffer=async()=>false,
  trackToGroup={'track-1':'grp-ambience','track-2':'grp-fx','track-3':'grp-dynamic'},trackModifiers=()=>undefined,
  strictAssets=true,onStatus=()=>{},
}={}){
  for(const method of ['start','stop','syncEmitters'])if(typeof ownerEngine?.[method]!=='function')throw new TypeError(`ownerEngine.${method}() is required.`);
  let active=false,disposed=false,lastSceneId=null,lastRevision=null;
  const resolvedAcoustics=()=>acoustics()??DEFAULT_OWNER_ACOUSTICS;
  async function project(scene,elapsedSeconds){
    const evaluated=elapsedSeconds>0&&typeof scene.evaluateAt==='function'?scene.evaluateAt(elapsedSeconds):scene;
    const p=await projectSceneToOwnerEmitters(evaluated,{listenerPosition:listenerPosition(),assetResolver,verifyDecodedBuffer,trackToGroup,strict:strictAssets});
    const sources=new Map(evaluated.audioSources.map(s=>[s.id,s]));
    const emitters=p.emitters.filter(e=>{const s=sources.get(e.id),start=s?.timeline?.start??0,end=s?.timeline?.end??evaluated.duration;return elapsedSeconds>=start&&elapsedSeconds<end;});
    const mods=trackModifiers(evaluated,elapsedSeconds)??{};
    onStatus({sceneId:scene.sceneId,revision:scene.revision,unresolved:p.unresolved,muted:p.emitters.filter(e=>e.muted).map(e=>e.id)});
    return {emitters,allEmitters:p.emitters,unresolved:p.unresolved,modifiers:mods};
  }
  return Object.freeze({
    async start(scene,{elapsedSeconds=0}={}){if(disposed)throw new Error('OwnerAudioAdapter is disposed.');const state=await project(scene,elapsedSeconds);await ownerEngine.start(state.emitters,resolvedAcoustics(),bpm());active=true;lastSceneId=scene.sceneId;lastRevision=scene.revision;return state;},
    async sync(scene,{elapsedSeconds=0,modifiers}={}){if(disposed)throw new Error('OwnerAudioAdapter is disposed.');if(!active)return{active:false,reason:'not-started'};const state=await project(scene,elapsedSeconds);ownerEngine.syncEmitters(state.emitters,resolvedAcoustics(),elapsedSeconds,modifiers??state.modifiers);lastSceneId=scene.sceneId;lastRevision=scene.revision;return{active:true,...state};},
    stop(){if(!active)return false;ownerEngine.stop();active=false;return true;},
    dispose(){if(disposed)return;if(active)ownerEngine.stop();active=false;disposed=true;},
    status(){return{active,disposed,sceneId:lastSceneId,revision:lastRevision,backend:'owner-SpatialAudioEngine',ownsAudioContext:false};},
  });
}
function hashSeed(id){let h=2166136261;for(const c of id)h=Math.imul(h^c.charCodeAt(0),16777619);return h>>>0;}
