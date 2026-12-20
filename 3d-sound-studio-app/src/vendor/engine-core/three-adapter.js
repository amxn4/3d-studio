// Three.js r160 host adapter for the canonical scene document.
// This module is UI/DOM independent: caller supplies the THREE namespace, scene
// root and camera. Input controls remain owned by the UI; Three objects never
// enter the serialized scene document.

const DEFAULT_PALETTE = ['#c9a66b', '#8c9a8d', '#607d8b', '#a98068', '#7a748b', '#98a477'];
const finite = Number.isFinite;
const isObj = (v) => v !== null && typeof v === 'object' && !Array.isArray(v);
const descriptor = (node) => JSON.stringify([node.assetRef ?? null, node.kind, node.geometry?.primitive ?? null, node.procedural?.generator ?? null]);

export class ThreeSceneAdapter {
  #THREE; #root; #registry = new Map(); #assetResolver; #onEvent; #warn; #maxNodes; #disposed = false;
  constructor({ THREE, root, assetResolver = null, onEvent = () => {}, warn = () => {}, maxNodes = 500 } = {}) {
    if (!THREE?.Group || !THREE?.Mesh) throw new TypeError('ThreeSceneAdapter requires a compatible THREE namespace.');
    if (!root?.add || !root?.remove) throw new TypeError('ThreeSceneAdapter requires a host-owned Scene/Group root.');
    if (!Number.isInteger(maxNodes) || maxNodes < 1 || maxNodes > 2000) throw new RangeError('maxNodes must be 1..2000.');
    this.#THREE = THREE; this.#root = root; this.#assetResolver = assetResolver; this.#onEvent = onEvent; this.#warn = warn; this.#maxNodes = maxNodes;
  }
  get size() { return this.#registry.size; }
  has(entityId) { return this.#registry.has(entityId); }
  getObject3D(entityId) { return this.#registry.get(entityId)?.object ?? null; }
  getDiagnostics() { return { nodes: this.#registry.size, disposed: this.#disposed, rendererOwnsScene: false, missing: [...this.#registry.values()].filter(x => x.status !== 'ready').map(x => ({ id: x.id, status: x.status })) }; }

  /** Reconcile render objects to domain nodes. Missing assets produce visible placeholders. */
  async sync(document) {
    this.#assertLive();
    if (!isObj(document) || !Array.isArray(document.nodes)) throw new TypeError('sync expects a canonical scene document with nodes[].');
    if (document.nodes.length > this.#maxNodes) throw new RangeError(`Scene has ${document.nodes.length} nodes; adapter cap is ${this.#maxNodes}.`);
    const byId = new Map();
    for (const sourceNode of document.nodes) { const node = { ...sourceNode }; this.#assertNode(node); if (byId.has(node.id)) throw new Error(`Duplicate renderer entity id ${node.id}.`); byId.set(node.id, node); }
    // Missing-parent soft deletion in the domain is rendered as a root node; never mutate input.
    for (const node of byId.values()) if (node.parentId && !byId.has(node.parentId)) {
      this.#warn({ type: 'hierarchy.parent-missing', nodeId: node.id, parentId: node.parentId, message: 'Missing parent rendered as root.' });
      node.parentId = undefined;
    }
    // Validate parent graph before mutating the host scene; sync must be atomic on bad hierarchy.
    for (const node of byId.values()) {
      if (node.parentId && node.parentId === node.id) throw new Error(`Invalid parentId for ${node.id}.`);
      const seen = new Set([node.id]); let current = node;
      while (current?.parentId) { if (seen.has(current.parentId)) throw new Error(`Parent cycle detected at ${node.id}.`); seen.add(current.parentId); current = byId.get(current.parentId); }
    }
    const desired = new Set(byId.keys());
    // Parent removals turn surviving children into roots, matching ops.js soft-delete semantics.
    for (const node of byId.values()) if (node.parentId && !byId.has(node.parentId)) node.parentId = undefined;
    // Children of a removed parent are reattached to host root, preserving local pose,
    // before parent resources are detached/disposed.
    for (const id of this.#registry.keys()) if (!desired.has(id)) {
      const entry = this.#registry.get(id);
      for (const child of [...(entry?.object.children ?? [])]) this.#root.add(child);
    }
    for (const id of this.#registry.keys()) if (!desired.has(id)) this.#remove(id);
    const results = [];
    for (const node of document.nodes) {
      let entry = this.#registry.get(node.id);
      const assetKey = descriptor(node);
      const assetRevision = document.assets?.find(a => a.id === node.assetRef)?.contentHash?.value ?? null;
      if (!entry || entry.assetKey !== assetKey || entry.assetRevision !== assetRevision) {
        if (entry) {
          const existingChildren = [...(entry.object.children ?? [])];
          const priorParent = entry.object.parent;
          this.#remove(node.id);
          entry = await this.#create(node); entry.assetKey = assetKey; entry.assetRevision = assetRevision;
          this.#registry.set(node.id, entry);
          (priorParent ?? this.#root).add(entry.object);
          for (const child of existingChildren) entry.object.add(child);
        } else {
          entry = await this.#create(node); entry.assetKey = assetKey; entry.assetRevision = assetRevision;
          this.#registry.set(node.id, entry);
        }
      }
      this.#applyNode(entry.object, node);
      results.push({ id: node.id, status: entry.status });
    }
    // Reconcile hierarchy only after every desired render object exists; document order is irrelevant.
    for (const node of document.nodes) {
      const entry = this.#registry.get(node.id);
      const parent = node.parentId ? this.#registry.get(node.parentId)?.object : null;
      const target = parent ?? this.#root;
      if (entry.object.parent !== target) target.add(entry.object);
    }
    this.#onEvent({ type: 'renderer.scene-synced', sceneId: document.sceneId, revision: document.revision, count: results.length });
    return results;
  }

  async #create(node) {
    const T = this.#THREE;
    if (node.assetRef) {
      let resolved = null;
      try { resolved = await this.#assetResolver?.(node.assetRef, { node, mediaType: 'model' }); }
      catch (error) { this.#warn({ type: 'asset.resolve-failed', nodeId: node.id, assetRef: node.assetRef, message: String(error?.message ?? error) }); }
      if (!resolved?.object3D?.isObject3D) {
        const placeholder = this.#buildPrimitive({ ...node, kind: 'marker', geometry: { primitive: 'box', parameters: {} } });
        placeholder.name = `Missing asset · ${node.name}`;
        placeholder.userData.assetRef = node.assetRef; placeholder.userData.missingAsset = true;
        const status = resolved?.status === 'missing' || resolved?.available === false ? 'missing' : 'unresolved';
        this.#warn({ type: 'asset.placeholder', nodeId: node.id, assetRef: node.assetRef, status, message: 'Asset could not be resolved; placeholder preserves the entity.' });
        return { id: node.id, object: placeholder, status, ownsResources: true };
      }
      return { id: node.id, object: resolved.object3D.clone(true), status: 'ready', ownsResources: Boolean(resolved.ownsResources) };
    }
    return { id: node.id, object: this.#buildPrimitive(node), status: 'ready', ownsResources: true };
  }

  #buildPrimitive(node) {
    const T = this.#THREE;
    if (node.kind === 'group') { const group = new T.Group(); group.name = node.name; group.userData.entityId = node.id; return group; }
    const primitive = node.geometry?.primitive ?? (node.kind === 'procedural' ? 'box' : node.kind === 'marker' ? 'sphere' : 'box');
    const params = node.geometry?.parameters ?? {};
    const dimensions = params.dimensions_m ? [params.dimensions_m.x ?? params.dimensions_m[0] ?? 1, params.dimensions_m.y ?? params.dimensions_m[1] ?? 1, params.dimensions_m.z ?? params.dimensions_m[2] ?? 1] : [1, 1, 1];
    let geometry;
    switch (primitive) {
      case 'sphere': geometry = new T.SphereGeometry(0.5, 24, 16); break;
      case 'plane': geometry = new T.PlaneGeometry(1, 1); break;
      case 'cylinder': geometry = new T.CylinderGeometry(0.5, 0.5, 1, 24); break;
      case 'cone': geometry = new T.ConeGeometry(0.5, 1, 24); break;
      case 'pyramid': geometry = this.#pyramidGeometry(); break;
      case 'box': case 'cube': geometry = new T.BoxGeometry(1, 1, 1); break;
      default:
        this.#warn({ type: 'geometry.unsupported', nodeId: node.id, primitive, message: 'Unsupported primitive rendered as a box placeholder.' });
        geometry = new T.BoxGeometry(1, 1, 1);
    }
    const color = node.components?.appearance?.color ?? node.extensions?.color ?? DEFAULT_PALETTE[this.#registry.size % DEFAULT_PALETTE.length];
    const material = new T.MeshStandardMaterial({ color, roughness: 0.78, metalness: 0.02, side: T.DoubleSide });
    const mesh = new T.Mesh(geometry, material);
    mesh.name = node.name; mesh.userData.entityId = node.id; mesh.userData.primitive = primitive;
    if (dimensions) mesh.userData.dimensions_m = [...dimensions];
    mesh.castShadow = true; mesh.receiveShadow = true;
    return mesh;
  }

  #pyramidGeometry() {
    const T = this.#THREE, g = new T.BufferGeometry();
    g.setAttribute('position', new T.Float32BufferAttribute([
      -0.5,0,-0.5, 0.5,0,-0.5, 0.5,0,0.5, -0.5,0,-0.5, 0.5,0,0.5, -0.5,0,0.5,
      -0.5,0,-0.5, 0,1,0, 0.5,0,-0.5, 0.5,0,-0.5, 0,1,0, 0.5,0,0.5,
      0.5,0,0.5, 0,1,0, -0.5,0,0.5, -0.5,0,0.5, 0,1,0, -0.5,0,-0.5,
    ], 3));
    g.computeVertexNormals();
    return g;
  }

  #applyNode(object, node) {
    const t = node.transform;
    object.position.set(t.position.x, t.position.y, t.position.z);
    const dimensions = object.userData.dimensions_m;
    const dim = dimensions ? new this.#THREE.Vector3(dimensions[0], dimensions[1], dimensions[2]) : new this.#THREE.Vector3(1, 1, 1);
    object.scale.set(t.scale.x * dim.x, t.scale.y * dim.y, t.scale.z * dim.z);
    // PlaneGeometry is authored in XY; rotate it horizontal so its canonical dimensions are X/Z.
    if (object.userData.primitive === 'plane' && object.userData.baseRotationX === undefined) object.userData.baseRotationX = -Math.PI / 2;
    const baseRx = object.userData.baseRotationX ?? 0;
    object.rotation.set(t.rotation.x + baseRx, t.rotation.y, t.rotation.z, t.rotation.order ?? 'XYZ');
    object.visible = node.enabled !== false;
    object.userData.entityId = node.id;
    object.userData.nodeKind = node.kind;
    object.updateMatrix?.();
  }

  getWorldPosition(entityId) {
    const entry = this.#registry.get(entityId);
    if (!entry) return null;
    entry.object.updateWorldMatrix?.(true, false);
    const p = new this.#THREE.Vector3(); entry.object.getWorldPosition(p);
    return { x: p.x, y: p.y, z: p.z };
  }
  setParent(entityId, parentId = null) {
    this.#assertLive();
    const entry = this.#registry.get(entityId), parent = parentId ? this.#registry.get(parentId) : null;
    if (!entry) throw new Error(`Unknown render entity ${entityId}.`);
    if (parentId && !parent) throw new Error(`Unknown render parent ${parentId}.`);
    let cursor = parent?.object ?? null;
    while (cursor) { if (cursor === entry.object) throw new Error('Renderer reparent would create a cycle.'); cursor = cursor.parent; }
    (parent?.object ?? this.#root).add(entry.object);
  }
  dispose() {
    if (this.#disposed) return;
    for (const id of [...this.#registry.keys()]) this.#remove(id);
    this.#disposed = true;
  }
  #remove(id) {
    const entry = this.#registry.get(id); if (!entry) return;
    entry.object.parent?.remove(entry.object);
    // Always detach descendants first. Disposed/replaced parents must not strand
    // still-registered children below an unreachable renderer node.
    for (const child of [...(entry.object.children ?? [])]) this.#root.add(child);
    if (entry.ownsResources) entry.object.traverse?.(child => {
      child.geometry?.dispose?.();
      const mats = Array.isArray(child.material) ? child.material : [child.material];
      for (const material of mats) material?.dispose?.();
    });
    this.#registry.delete(id);
  }
  #assertNode(node) {
    if (!node || typeof node.id !== 'string' || !node.transform || !node.transform.position || !node.transform.rotation || !node.transform.scale) throw new TypeError('Renderer received malformed scene node.');
    for (const part of [node.transform.position, node.transform.rotation, node.transform.scale]) for (const key of ['x', 'y', 'z']) if (!finite(part[key])) throw new TypeError(`Renderer received non-finite transform for ${node.id}.`);
  }
  #assertLive() { if (this.#disposed) throw new Error('ThreeSceneAdapter is disposed.'); }
}
