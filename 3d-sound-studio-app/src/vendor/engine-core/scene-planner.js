import { stableHash } from './schema.js';

export const SCENE_PLAN_PROTOCOL = 'scene.plan-stream/v1';
const MAX_PROMPT_LENGTH = 1200;
const MAX_OPERATIONS = 50;
const SAFE_ID = /^[a-z0-9][a-z0-9._:-]{0,127}$/;
const clone = (value) => structuredClone(value);

/** Deterministic allowlisted recipe planner (not an LLM or arbitrary prompt parser). */
export function planScenePrompt(prompt, { sceneId, baseRevision, seed = 1, requestId } = {}) {
  if (typeof prompt !== 'string' || !prompt.trim()) throw Object.assign(new Error('Prompt text is required.'), { code: 'INVALID_PROMPT' });
  if (prompt.length > MAX_PROMPT_LENGTH) throw Object.assign(new Error(`Prompt exceeds ${MAX_PROMPT_LENGTH} characters.`), { code: 'PROMPT_TOO_LONG' });
  if (typeof sceneId !== 'string' || !sceneId) throw Object.assign(new Error('sceneId is required.'), { code: 'INVALID_SCENE' });
  if (!Number.isInteger(baseRevision) || baseRevision < 1) throw Object.assign(new Error('baseRevision is invalid.'), { code: 'INVALID_REVISION' });
  if (!/(baustelle|construction|presslufthammer|jackhammer)/i.test(prompt)) throw Object.assign(new Error('No registered deterministic scene recipe matches this request.'), { code: 'UNSUPPORTED_PROMPT' });
  const ns = `construction-${slug(requestId ?? `${sceneId}-${seed}`)}`;
  const add = (id, name, primitive, position, dimensions, color, collider = false) => ({
    op_id: `${ns}-add-${id}`,
    type: 'object.add',
    params: {
      object_id: `${ns}-${id}`, name, kind: `primitive.${primitive}`,
      transform: { position_m: position, rotation_rad: [0, 0, 0], scale: [1, 1, 1] },
      dimensions_m: dimensions, color,
      ...(collider ? { collider: { shape: 'box', dimensions_m: dimensions, solid: true, acoustic: true, material: { name: 'concrete', absorptionCoefficient: 0.35, provenance: 'unmeasured-assumption' } } } : {}),
    },
  });
  const ops = [
    add('ground', 'Concrete work surface', 'plane', [0, -0.125, 0], [40, 0.25, 30], '#59636a'),
    add('slab', 'Broken concrete slab', 'box', [0, 0.16, 0], [5, 0.32, 4], '#85817a'),
    add('compressor', 'Air compressor', 'box', [-7, 0.8, 2], [1.4, 1.6, 2], '#d58b36'),
    add('barrier-north', 'Concrete safety barrier', 'box', [0, 1.1, -7], [14, 2.2, 0.28], '#b9a777', true),
    add('barrier-west', 'Concrete safety barrier west', 'box', [-10, 1.1, -1], [0.28, 2.2, 12], '#b9a777', true),
    add('barrier-cross', 'Concrete divider west of work area', 'box', [-4.5, 1.2, -1], [0.25, 2.4, 5], '#b9a777', true),
    add('worker-root', 'Worker proxy', 'box', [-2, 0, 1], [0.001, 0.001, 0.001], '#e8a83e'),
    add('worker-body', 'Worker torso', 'box', [-2, 1.05, 1], [0.52, 0.84, 0.28], '#f2c14e'),
    add('worker-head', 'Worker helmet/head proxy', 'sphere', [-2, 1.72, 1], [0.28, 0.3, 0.28], '#d8ad8a'),
    add('worker-arm-left', 'Worker left arm', 'box', [-2.34, 1.0, 1.12], [0.15, 0.62, 0.16], '#f2c14e'),
    add('worker-arm-right', 'Worker right arm', 'box', [-1.66, 1.0, 1.12], [0.15, 0.62, 0.16], '#f2c14e'),
    add('worker-leg-left', 'Worker left leg', 'box', [-2.14, 0.42, 1], [0.16, 0.78, 0.18], '#31495e'),
    add('worker-leg-right', 'Worker right leg', 'box', [-1.86, 0.42, 1], [0.16, 0.78, 0.18], '#31495e'),
    add('jackhammer-body', 'Pneumatic drill body proxy', 'cylinder', [-1.64, 2.0, 1.18], [0.12, 0.65, 0.12], '#24282c'),
    add('jackhammer-bit', 'Pneumatic drill steel bit proxy', 'cylinder', [-1.64, 1.52, 1.18], [0.035, 0.42, 0.035], '#aeb9c0'),
    add('jackhammer-source', 'Jackhammer sound emitter marker', 'sphere', [-1.64, 2.0, 1.18], [0.08, 0.08, 0.08], '#e5ad63'),
    add('site-boundary', 'Construction work-zone fence', 'box', [0, 1, -12], [30, 2, 0.16], '#e77b35'),
  ];
  const animate = (objectId, suffix, points) => ({
    op_id: `${ns}-${suffix}`, type: 'path.animate',
    params: { object_id: `${ns}-${objectId}`, interpolation: 'linear', waypoints: points.map(([t, x, y, z]) => ({ t_s: t, position_m: [x, y, z] })) },
  });
  ops.push(
    animate('worker-root', 'worker-path', [[0,-2,0,1],[2,-1.8,0,0.9],[4,-1.8,0,0.9],[7,-0.9,0,0.1],[10,-0.9,0,0.1],[12,-0.6,0,-0.1]]),
    animate('jackhammer-body', 'drill-body-vibration', [[0,-1.64,2.0,1.18],[0.5,-1.64,2.04,1.18],[1,-1.64,1.98,1.18],[1.5,-1.64,2.04,1.18],[2,-1.64,2.0,1.18],[2.5,-1.64,2.04,1.18],[3,-1.64,1.98,1.18]]),
    animate('jackhammer-bit', 'drill-bit-vibration', [[0,-1.64,1.52,1.18],[0.25,-1.64,1.42,1.18],[0.5,-1.64,1.56,1.18],[0.75,-1.64,1.42,1.18],[1,-1.64,1.52,1.18],[1.25,-1.64,1.42,1.18],[1.5,-1.64,1.56,1.18]]),
  );
  // No sound.add: current engine rejects unapproved generation and no verified tool recording is bundled.
  if (ops.length > MAX_OPERATIONS) throw Object.assign(new Error('Construction recipe exceeds operation cap.'), { code: 'PLAN_LIMIT' });
  for (const operation of ops) if (!SAFE_ID.test(operation.op_id) || !SAFE_ID.test(operation.params.object_id ?? operation.op_id)) throw new Error('Recipe generated unsafe object IDs.');
  return {
    contract: 'studio.ops/v1', plan_id: `plan-${ns}`, scene_id: sceneId, base_revision: baseRevision, seed: seed >>> 0, mode: 'preview', operations: ops,
    run_id: `run-${stableHash([sceneId, baseRevision, prompt, seed]).slice(0,24)}`,
    request_prompt: prompt.slice(0, MAX_PROMPT_LENGTH),
    unresolved: [{ id: `${ns}-jackhammer-audio`, kind: 'audio', prompt: 'Pneumatic jackhammer drilling into concrete, close-up, construction ambience; source missing, requires explicit quote/approval and verified asset.' }],
    steps: [
      { step_id: 'work-area', label: 'Create ground, slab and compressor', op_ids: ops.slice(0,3).map(x=>x.op_id) },
      { step_id: 'safety-barriers', label: 'Place acoustic barriers', op_ids: ops.slice(3,6).map(x=>x.op_id) },
      { step_id: 'worker-proxy', label: 'Build worker proxy geometry', op_ids: ops.slice(6,13).map(x=>x.op_id) },
      { step_id: 'tool-proxy', label: 'Add jackhammer proxy and sound marker', op_ids: ops.slice(13,17).map(x=>x.op_id) },
      { step_id: 'motion', label: 'Add worker path and tool vibration tracks', op_ids: ops.slice(17).map(x=>x.op_id) },
      { step_id: 'audio-unresolved', label: 'Audio awaits a real approved/verified jackhammer recording', op_ids: [], status: 'unresolved' },
    ],
    warnings: ['Registered stylized proxy recipe only; no arbitrary high-quality world builder/model asset catalogue is installed.', 'Worker/tool are parametric proxies, not photoreal/rigged assets.', 'No audio file is bundled or generated.'],
  };
}

function slug(input) { const value=String(input).toLowerCase().normalize('NFKD').replace(/[\u0300-\u036f]/g,'').replace(/[^a-z0-9]+/g,'-').replace(/^-|-$/g,'').slice(0,48);return value||'scene'; }
function stableEventId(runId, seq) { return `evt-${stableHash([runId, seq]).slice(0,20)}`; }

/** Stream progress while applying each validated operation only to an ephemeral candidate. */
export class ScenePlanRunner {
  #engine; #listeners=new Set(); #run=null; #generation=0; #seq=0;
  constructor(engine) { if(!engine||typeof engine.getScene!=='function'||typeof engine.previewPlan!=='function')throw new TypeError('ScenePlanRunner requires an OperationExecutor.');this.#engine=engine; }
  subscribe(fn){if(typeof fn!=='function')throw new TypeError('listener must be a function.');this.#listeners.add(fn);return()=>this.#listeners.delete(fn);}
  #emit(type,data={}){const event=Object.freeze({protocol:SCENE_PLAN_PROTOCOL,event_id:stableEventId(this.#run.run_id,++this.#seq),run_id:this.#run.run_id,seq:this.#seq,type,base_revision:this.#run.base_revision,data:clone(data)});for(const fn of [...this.#listeners])fn(event);return event;}
  async start(plan,{signal,previewLayer=null}={}){
    if(this.#run&&!this.#run.terminal)throw Object.assign(new Error('A scene plan is already running.'),{code:'RUN_ACTIVE'});
    if(plan.mode!=='preview')throw Object.assign(new Error('A plan runner accepts preview-mode plans only.'),{code:'INVALID_PLAN'});
    this.#seq=0;const token=this.#generation;this.#run={run_id:plan.run_id??`run-${stableHash([plan.plan_id,plan.operations]).slice(0,24)}`,plan:clone(plan),base_revision:this.#engine.revision,previewLayer,patch_id:null,terminal:false};
    this.#emit('run.accepted',{plan_id:plan.plan_id,steps:plan.steps??[]});
    const stepByOp=new Map();for(const step of plan.steps??[])for(const id of step.op_ids??[])stepByOp.set(id,step);
    const completed=new Map();
    try{
      for(let i=0;i<plan.operations.length;i++){
        if(signal?.aborted||token!==this.#generation)return this.#cancel('cancelled-before-step');
        const op=plan.operations[i],step=stepByOp.get(op.op_id)??{step_id:`step-${i+1}`,label:op.type};
        this.#emit('step.started',{step_id:step.step_id,label:step.label,op_id:op.op_id,index:i,total:plan.operations.length});
        const isolatedPlan={...plan,steps:undefined,operations:plan.operations.slice(0,i+1),mode:'preview'};
        const preview=this.#engine.previewPlan(isolatedPlan);
        this.#run.candidate=preview.candidate;
        if(signal?.aborted||token!==this.#generation)return this.#cancel('cancelled-after-validate');
        // Merge just this operation result into candidate to let the UI show incremental planning.
        // It remains ephemeral: only the final full plan receives an approval patch.
        const rendered=await this.#run.previewLayer?.showStep?.({step:clone(step),operation:clone(op),candidate:preview.candidate,transform:op.params?.transform??null});
        if(signal?.aborted||token!==this.#generation)return this.#cancel('cancelled-during-render');
        this.#emit('step.preview-ready',{step_id:step.step_id,op_id:op.op_id,index:i+1,total:plan.operations.length,render:rendered??null,candidateHash:preview.candidate_hash,candidate:preview.candidate,sceneRevision:this.#run.base_revision});
        completed.set(op.op_id,clone(op));
      }
      if(signal?.aborted||token!==this.#generation)return this.#cancel('cancelled-before-final-preview');
      const finalPreview=this.#engine.previewPlan({...plan,steps:undefined,mode:'preview'});
      this.#run.patch_id=finalPreview.patch_id;this.#run.candidate=finalPreview.candidate;
      this.#emit('plan.preview-ready',{patch_id:finalPreview.patch_id,candidate_hash:finalPreview.candidate_hash,candidate:finalPreview.candidate,awaitingApproval:true,operations:completed.size});
      return {ok:true,status:'preview-ready',run_id:this.#run.run_id,patch_id:finalPreview.patch_id,candidate_hash:finalPreview.candidate_hash,candidate:finalPreview.candidate};
    }catch(error){await this.#run.previewLayer?.discard?.();this.#run.terminal=true;this.#emit('run.failed',{code:error.code??'PLAN_FAILED',message:String(error.message??error),canonicalUnchanged:true});return {ok:false,status:'failed',run_id:this.#run.run_id,error:{code:error.code??'PLAN_FAILED',message:String(error.message??error)}};}
  }
  accept(){const r=this.#run;if(!r||r.terminal||!r.patch_id)throw Object.assign(new Error('No completed plan preview awaits approval.'),{code:'NO_PREVIEW'});try{const result=this.#engine.applyPlan({...r.plan,steps:undefined,mode:'apply'},{approvedPatchId:r.patch_id});if(!result.ok)throw Object.assign(new Error(result.error?.message??'Apply rejected.'),{code:result.error?.code??'APPLY_REJECTED'});r.terminal=true;Promise.resolve(r.previewLayer?.commit?.(result.scene)).catch(e=>this.#emit('renderer.sync-warning',{message:String(e?.message??e)}));this.#emit('run.completed',{committed_revision:result.revision,committed_hash:result.hash,scene:result.scene});return result;}catch(error){r.terminal=true;Promise.resolve(r.previewLayer?.discard?.()).catch(()=>{});this.#emit('run.failed',{code:error.code??'APPLY_FAILED',message:String(error.message??error),canonicalUnchanged:true});throw error;}}
  async cancel(reason='user-cancelled'){if(!this.#run||this.#run.terminal)return false;++this.#generation;return this.#cancel(reason);}
  async #cancel(reason){if(!this.#run||this.#run.terminal)return false;const r=this.#run;r.terminal=true;await r.previewLayer?.discard?.();this.#emit('run.cancelled',{reason,committed:false,canonicalUnchanged:true});return {ok:false,status:'cancelled',run_id:r.run_id,reason};}
  get status(){return this.#run?{run_id:this.#run.run_id,terminal:this.#run.terminal,awaitingApproval:Boolean(this.#run.patch_id)&&!this.#run.terminal}:null;}
}
