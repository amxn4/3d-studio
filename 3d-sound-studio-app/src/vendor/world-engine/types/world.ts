export type TerrainType =
  | 'dunes'
  | 'alpine_peaks'
  | 'canyon'
  | 'rolling_hills'
  | 'flat_plaza'
  | 'water_basin'
  | 'island_archipelago'
  | 'coastal_bay'
  | 'cratered'
  | 'terraced';

export type TerrainSurfaceStyle =
  | 'sand'
  | 'rock'
  | 'grass_earth'
  | 'snow'
  | 'urban_asphalt'
  | 'cobblestone';

export type WaterStyle = 'calm_oasis' | 'ocean' | 'river' | 'lava' | 'ice';

export type TimeOfDay = 'dawn' | 'day' | 'golden_hour' | 'dusk' | 'night';

export type ParticleType =
  | 'none'
  | 'snow'
  | 'rain'
  | 'sandstorm'
  | 'embers'
  | 'fireflies'
  | 'bubbles'
  | 'leaves';

export type StructureArchetype =
  | 'pyramid'
  | 'sphinx_monolith'
  | 'obelisk'
  | 'temple_colonnade'
  | 'palm_tree'
  | 'desert_tent'
  | 'snowy_peak'
  | 'pine_tree'
  | 'deciduous_tree'
  | 'alpine_cabin'
  | 'rock_outcrop'
  | 'wooden_bridge'
  | 'torii_gate'
  | 'pagoda'
  | 'sky_tower'
  | 'domed_pavilion'
  | 'archway_ruin'
  | 'crystal_cluster'
  | 'campfire'
  | 'lantern_post'
  | 'boat'
  | 'statue_pillar'
  | 'skyscraper_glass'
  | 'skyscraper_artdeco'
  | 'haussmann_building'
  | 'lattice_tower'
  | 'triumph_arch'
  | 'suspension_bridge'
  | 'liberty_monument'
  | 'cafe_terrace'
  | 'city_street_lamp'
  | 'road_avenue'
  | 'custom_assembly';

export type CustomPartShape =
  | 'box'
  | 'beveled_box'
  | 'cylinder'
  | 'tapered_cylinder'
  | 'cone'
  | 'sphere'
  | 'dome'
  | 'onion_dome'
  | 'lathe_spire'
  | 'gable_roof'
  | 'curved_tube'
  | 'organic_rock'
  | 'octagonal_prism'
  | 'staircase'
  | 'ring_arcade'
  | 'torus'
  | 'arch'
  | 'wedge'
  | 'capsule'
  | 'custom_lathe'
  | 'custom_extrude'
  | 'custom_tube'
  | 'custom_mesh';

export type CustomPartMaterial =
  | 'stone_masonry'
  | 'granite_cliff'
  | 'timber_log'
  | 'tree_bark'
  | 'foliage_organic'
  | 'woven_fabric'
  | 'weathered_bronze'
  | 'skyscraper_glass'
  | 'urban_facade'
  | 'slate_roof'
  | 'urban_asphalt'
  | 'cobblestone'
  | 'iron_lattice'
  | 'sand_ripples'
  | 'snow_drift'
  | 'emissive_glow'
  | 'water_glass';

export type CustomTexturePattern =
  | 'stripes'
  | 'checker'
  | 'grid'
  | 'circuit'
  | 'runes'
  | 'stained_glass'
  | 'marble'
  | 'wood_inlay'
  | 'sign_text';

export interface CustomTextureConfig {
  pattern: CustomTexturePattern;
  primaryColor: string;
  secondaryColor?: string;
  text?: string;
  repeat?: [number, number];
  emissive?: boolean;
}

export interface PartLightConfig {
  color: string;
  intensity?: number;
  distance?: number;
}

export type AnimationMotionType =
  | 'spin'
  | 'bob'
  | 'orbit'
  | 'sway'
  | 'pendulum'
  | 'pulse_glow'
  | 'patrol_circle'
  | 'wing_flap'
  | 'spline_path'
  | 'keyframes';

export type AnimationAxis = 'x' | 'y' | 'z';

export interface AnimationKeyframe {
  t: number;
  x?: number;
  y?: number;
  z?: number;
  rx?: number;
  ry?: number;
  rz?: number;
  scale?: number;
}

export interface ModelAnimationConfig {
  type: AnimationMotionType;
  axis?: AnimationAxis;
  speed?: number;
  amplitude?: number;
  phase?: number;
  radius?: number;
  altitudeOffset?: number;
  duration?: number;
  easing?: 'linear' | 'smooth' | 'bounce';
  pathPoints?: Array<[number, number, number]>;
  closed?: boolean;
  faceTangent?: boolean;
  terrainFollow?: boolean;
  keyframes?: AnimationKeyframe[];
}

export interface CustomStructurePart {
  name?: string;
  shape: CustomPartShape;
  material: CustomPartMaterial;
  color: string;
  x: number;
  y: number;
  z: number;
  w: number;
  h: number;
  d: number;
  rx: number;
  ry: number;
  rz: number;
  radialCount?: number;
  radialRadius?: number;
  arrayCount?: number;
  arrayStep?: [number, number, number];
  twistDeg?: number;
  scaleStep?: number;
  mirrorX?: boolean;
  mirrorZ?: boolean;
  taperTop?: number;
  lathePoints?: Array<[number, number]>;
  shapePoints?: Array<[number, number]>;
  curvePoints?: Array<[number, number, number]>;
  tubeRadius?: number;
  vertices?: Array<[number, number, number]>;
  faces?: Array<number[]>;
  smoothNormals?: boolean;
  customTexture?: CustomTextureConfig;
  light?: PartLightConfig;
  roughness?: number;
  metalness?: number;
  emissiveIntensity?: number;
  opacity?: number;
  pivotOffset?: [number, number, number];
  animate?: ModelAnimationConfig;
  children?: CustomStructurePart[];
}

export type ScatterType =
  | 'none'
  | 'rocks'
  | 'grass_tufts'
  | 'cacti'
  | 'ice_shards'
  | 'flowers'
  | 'ruin_stones'
  | 'mushrooms';

export type SoundSynthesisType =
  | 'wind_bed'
  | 'harmonic_drone'
  | 'water_stream'
  | 'fire_crackle'
  | 'chimes_crystal'
  | 'deep_horn_echo'
  | 'percussion_pulse'
  | 'bird_song'
  | 'ocean_surf'
  | 'cyber_hum';

export type AmbientBedType =
  | 'desert_wind'
  | 'alpine_gale'
  | 'forest_breeze'
  | 'ocean_air'
  | 'cavern_rumble'
  | 'night_crickets'
  | 'urban_hum';

export type TerrainFeatureType = 'crater' | 'peak' | 'plateau' | 'basin' | 'ridge';

export interface TerrainFeatureConfig {
  type: TerrainFeatureType;
  x: number;
  z: number;
  radius: number;
  height: number;
}

export interface TerrainConfig {
  type: TerrainType;
  surfaceStyle?: TerrainSurfaceStyle;
  baseColor: string;
  secondaryColor: string;
  peakColor: string;
  roughness: number;
  metalness: number;
  heightAmplitude: number;
  frequency: number;
  snowLineY: number;
  seed: number;
  features?: TerrainFeatureConfig[];
}

export interface WaterConfig {
  enabled: boolean;
  levelY: number;
  color: string;
  opacity: number;
  roughness: number;
  waveSpeed: number;
  style: WaterStyle;
}

export interface AtmosphereConfig {
  skyTopColor: string;
  skyHorizonColor: string;
  fogColor: string;
  fogDensity: number;
  sunColor: string;
  sunIntensity: number;
  sunElevationDeg: number;
  sunAzimuthDeg: number;
  hemiSkyColor: string;
  hemiGroundColor: string;
  hemiIntensity: number;
  exposure: number;
  starsOpacity: number;
  timeOfDay: TimeOfDay;
}

export interface ParticleConfig {
  type: ParticleType;
  color: string;
  density: number;
  speed: number;
  size: number;
}

export interface ScatterConfig {
  type: ScatterType;
  count: number;
  color: string;
  scale: number;
}

export type WildlifeType =
  | 'none'
  | 'birds'
  | 'butterflies'
  | 'lanterns_floating'
  | 'drones';

export interface WildlifeConfig {
  type: WildlifeType;
  count: number;
  color: string;
  speed: number;
}

export interface WorldStructure {
  id: string;
  archetype: StructureArchetype;
  label: string;
  x: number;
  z: number;
  scale: number;
  rotationYDeg: number;
  primaryColor: string;
  secondaryColor: string;
  accentColor: string;
  parts?: CustomStructurePart[];
  animate?: ModelAnimationConfig;
}

export interface SoundOrbConfig {
  id: string;
  name: string;
  synthesisType: SoundSynthesisType;
  color: string;
  x: number;
  yOffset: number;
  z: number;
  gain: number;
  baseFreq: number;
  filterCutoff: number;
  orbitSpeed: number;
  orbitRadius: number;
  muted: boolean;
}

export interface WorldAcousticsConfig {
  reverbDecay: number;
  reverbMix: number;
  ambientBedType: AmbientBedType;
  ambientBedGain: number;
}

export interface CameraStartConfig {
  x: number;
  y: number;
  z: number;
  targetX: number;
  targetY: number;
  targetZ: number;
}

export interface CameraMotionConfig {
  type: 'none' | 'slow_orbit' | 'tour';
  speed?: number;
  points?: CameraStartConfig[];
}

export interface WorldBlueprint {
  title: string;
  summary: string;
  prompt: string;
  cameraStart: CameraStartConfig;
  cameraMotion?: CameraMotionConfig;
  terrain: TerrainConfig;
  water: WaterConfig;
  atmosphere: AtmosphereConfig;
  particles: ParticleConfig;
  scatter: ScatterConfig;
  wildlife?: WildlifeConfig;
  structures: WorldStructure[];
  soundOrbs: SoundOrbConfig[];
  acoustics: WorldAcousticsConfig;
}

export interface SavedScenario {
  id: string;
  name: string;
  createdAt: string;
  updatedAt: string;
  blueprint: WorldBlueprint;
}
