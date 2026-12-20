/**
 * GLB model import for the stage.
 *
 * Models are loaded from local files only — nothing is fetched from a catalogue,
 * so a scene never silently depends on a URL that may disappear. Each import is
 * validated against the same limits the reference Game mode uses (12 MB per
 * model, 8 models, 64 MB total) and kept in an in-memory registry that the Three
 * adapter can resolve by asset id.
 */
import * as THREE from 'three';
import { GLTFLoader } from 'three/addons/loaders/GLTFLoader.js';

export const MODEL_LIMITS = Object.freeze({
  maxPerFileBytes: 12 * 1024 * 1024,
  maxTotalBytes: 64 * 1024 * 1024,
  maxModels: 8,
});

export interface ImportedModel {
  id: string;
  name: string;
  bytes: number;
  /** Bounding box size in metres, so the caller can scale or place it. */
  sizeM: { x: number; y: number; z: number };
}

export interface ModelRegistry {
  list(): ImportedModel[];
  /** Resolve an asset id to a clonable Object3D, as the Three adapter expects. */
  resolve(assetId: string): Promise<{ object3D: THREE.Object3D; available: boolean; ownsResources: boolean } | null>;
  totalBytes(): number;
  remove(assetId: string): void;
  clear(): void;
}

/**
 * Load a GLB/GLTF file and register it. Returns metadata so the UI can show what
 * was imported and how big the model actually is.
 */
export async function importModelFile(
  registry: ModelRegistry,
  file: File,
): Promise<ImportedModel> {
  if (!/\.(glb|gltf)$/i.test(file.name)) {
    throw new Error('Nur .glb oder .gltf werden unterstützt.');
  }
  if (file.size > MODEL_LIMITS.maxPerFileBytes) {
    throw new Error(
      `Datei zu gross: ${(file.size / 1024 / 1024).toFixed(1)} MB (Limit ${MODEL_LIMITS.maxPerFileBytes / 1024 / 1024} MB).`,
    );
  }
  if (registry.list().length >= MODEL_LIMITS.maxModels) {
    throw new Error(`Maximal ${MODEL_LIMITS.maxModels} Modelle.`);
  }
  if (registry.totalBytes() + file.size > MODEL_LIMITS.maxTotalBytes) {
    throw new Error(`Gesamtgrösse überschritten (Limit ${MODEL_LIMITS.maxTotalBytes / 1024 / 1024} MB).`);
  }

  const buffer = await file.arrayBuffer();
  const loader = new GLTFLoader();
  const gltf = await new Promise<{ scene: THREE.Group }>((resolve, reject) => {
    loader.parse(buffer, '', (result) => resolve(result as { scene: THREE.Group }), reject);
  });

  const scene = gltf.scene;
  const box = new THREE.Box3().setFromObject(scene);
  const size = box.getSize(new THREE.Vector3());
  const id = `model-${Date.now()}-${file.name.replace(/\.[^.]+$/, '').slice(0, 24)}`;

  addToRegistry(registry, id, file.name, file.size, scene);

  return {
    id,
    name: file.name,
    bytes: file.size,
    sizeM: {
      x: Number(size.x.toFixed(2)),
      y: Number(size.y.toFixed(2)),
      z: Number(size.z.toFixed(2)),
    },
  };
}

/** Internal store, keyed by asset id. */
const store = new Map<string, { object: THREE.Object3D; bytes: number; name: string }>();

function addToRegistry(
  registry: ModelRegistry,
  id: string,
  name: string,
  bytes: number,
  object: THREE.Object3D,
): void {
  store.set(id, { object, bytes, name });
  const listMeta = { id, name, bytes, sizeM: { x: 0, y: 0, z: 0 } };
  registryList.set(registry, [...(registryList.get(registry) ?? []), listMeta]);
}

const registryList = new WeakMap<ModelRegistry, ImportedModel[]>();

/** Create a registry bound to one stage. */
export function createModelRegistry(): ModelRegistry {
  const registry: ModelRegistry = {
    list() {
      return [...(registryList.get(registry) ?? [])];
    },
    async resolve(assetId) {
      const entry = store.get(assetId);
      if (!entry) return null;
      return { object3D: entry.object.clone(true), available: true, ownsResources: true };
    },
    totalBytes() {
      return (registryList.get(registry) ?? []).reduce((sum, item) => sum + item.bytes, 0);
    },
    remove(assetId) {
      store.delete(assetId);
      registryList.set(
        registry,
        (registryList.get(registry) ?? []).filter((item) => item.id !== assetId),
      );
    },
    clear() {
      for (const item of registryList.get(registry) ?? []) store.delete(item.id);
      registryList.set(registry, []);
    },
  };
  registryList.set(registry, []);
  return registry;
}
