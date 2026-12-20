# `src/acoustics` — ORBE geometric acoustics port

Framework-agnostic port of the ORBE geometry-based acoustic engine
(`/opt/data/orbengine/webroot/`). Plain ES modules, **no `three` dependency, no
Web Audio nodes, no gameplay globals**. Every function is pure: give it numbers
in metres, get numbers back.

> ## ⚠️ This is NOT full-wave simulation
>
> Every number produced here comes from **ray / image-source geometry plus
> hand-tuned empirical curves**. There is no wave equation, no boundary-element
> solve, no FDTD, no measured impulse response, no measured material data and no
> personal HRTF. The engine is a perceptual approximation that sounds plausible
> in a game; it is not an acoustic measurement tool. See
> [Approximations](#approximations-the-full-list) for each shortcut.

---

## Coordinate convention

| Item | Value |
|---|---|
| Handedness | Right-handed |
| Up axis | **+Y** |
| Forward axis | **−Z** (a yaw of `0` looks down −Z) |
| Right axis | **+X** |
| Length unit | **metres** |
| Time unit | **seconds** |
| Frequency unit | **Hz** |
| Gains | **linear amplitude** (not dB) unless the name ends in `Db` |
| Absorption | **energy** coefficient, 0 = perfect mirror, 1 = fully absorbing |

Positions are plain `[x, y, z]` arrays. `{x, y, z}` objects (e.g. a
`THREE.Vector3`) are accepted wherever a position is taken, via `toVec3()`.

---

## Quick start

```js
import { computeSpatialAcoustics, makeRoom } from './acoustics/index.js';

const room = makeRoom({
  id: 'main', width: 6, depth: 8, height: 3, type: 'room',
  entrance: { x: 0, z: 4, open: true },
});

const result = computeSpatialAcoustics({
  listener: { position: [0, 1.6, 0], yaw: 0 },        // or quaternion: [x,y,z,w]
  source:   { position: [1.5, 1.6, -2.5], voiceYaw: Math.PI },
  rooms:    { solids, blockers: solids, indoor: true,
              sourceRoom: room, listenerRoom: room },
  headShadow: { enabled: true },
});

result.occlusion.gain;        // 1        -> direct path fully open
result.diffraction.bands;     // [0,0,0]  -> no edge path needed
result.reflections.taps;      // [{delaySeconds:0.0161, gain:0.1278, pan:0.272, ...}, ...]
result.lateReverb.send;       // 0.0718   -> diffuse send (0 outdoors / without rooms)
result.ears.leftGain;         // 0.3244   -> independent ear gains
result.ears.rightGain;        // 0.3855
```

> `lateReverb.send` is `0` unless `indoor` is set or a `listenerRoom` is supplied —
> the original engine mutes the room tail outdoors.

Everything is also re-exported from `index.js`, so app code can import the
helpers (`makeRoom`, `solveReflections`, `solveDiffraction`, …) from one place.

---

## Entry point

### `computeSpatialAcoustics(args) → Result`

Runs the whole chain in one pass.

**Arguments**

| Field | Type | Meaning |
|---|---|---|
| `listener.position` | `[x,y,z]` | head centre, metres |
| `listener.quaternion` | `[x,y,z,w]` | optional; camera rotation used to derive the ear axis |
| `listener.yaw` | `number` | optional; radians, `0` = looking down −Z (used if no quaternion) |
| `listener.right` / `.forward` / `.up` | `[x,y,z]` | optional; explicit basis, highest priority |
| `source.position` | `[x,y,z]` | source, metres |
| `source.voiceYaw` | `number` | optional; radians, enables the voice-radiation result |
| `source.cabinGain` / `.cabinCutoff` | `number` | optional; per-source trim (default `1` / `20000`) |
| `rooms` | `array` \| `object` | see below |
| `headShadow.enabled` | `boolean` | default `true`; `false` disables ears + ear reflections |
| `headShadow.earSpacing` | `number` | half ear spacing, default `0.0875` m |
| `headShadow.includeEarlyReflections` | `boolean` | default `true` |
| `headShadow.compatibilityMode` | `boolean` | default `false`; adds the original `/√2` trim to the edge gain |
| `options.reflectionLimit` | `number` | default `4` taps |
| `options.maxPath` | `number` | default `90` m |
| `options.budgetRatio` | `number` | default `0.42` outdoors, `0.72` indoor |
| `options.lateReverb` | `boolean` | default `true` |

`rooms` accepts either a bare array of solids, or:

```js
{ solids, blockers, indoor, sourceRoom, listenerRoom, roomAt }
```

* `solids` — everything that can **reflect** (`reflective: true`).
* `blockers` — everything that can **occlude** (defaults to `solids`).
* `indoor` — raises the reflection energy budget to `0.72`.
* `sourceRoom` / `listenerRoom` — room descriptors from `makeRoom()`, used for
  portals and the late-reverb send.
* `roomAt` — optional `(p) => room|null` resolver, replacing the original
  `roomAt(game, p)` global lookup.

**Solid shape**

```js
// axis aligned
{ id: 'wall-1', min: [-2,0,-0.1], max: [2,3,0.1], reflective: true, material: 'masonry' }
// rotated about Y
{ id: 'wall-2', center: [0,0,0], localMin: [-2,0,-0.1], localMax: [2,3,0.1],
  rotationY: Math.PI/2, reflective: true, material: 'plaster' }
```

Optional `absorption: [a125,a250,a500,a1k,a2k,a4k]` overrides `material`.

**Result**

| Field | Contents |
|---|---|
| `distance` | source→listener, metres |
| `directDelaySeconds` | `min(1.95, distance/343)` |
| `occlusion` | `{ gain, occlusion, blockedProbes, blocked, cutoff, airGain, materialBiasedGain, materialBiasedCutoff, occluderMaterial }` |
| `diffraction` | `{ active, kind, bands[3], midGain, lowDb, highDb, delaySeconds, excessPath, cornerCount, totalPath, waypoints, arrivalPoint, gain, shadowAmount, materialGain, materialCutoff }` |
| `reflections` | `{ taps[], count, aggregateGain, budgetRatio }` |
| `lateReverb` | `{ send, coupling, rt60[3], portalPath }` |
| `ears` | `{ enabled, left, right, positions, early, leftGain, rightGain, interauralDb }` |
| `radiation` | `null` or `{ gain, cutoff, angleDegrees }` |
| `approximations` | array of strings, so a UI can state the limits honestly |

---

## Module reference

### `constants.js`

| Export | Meaning |
|---|---|
| `SPEED_OF_SOUND` | `343` m/s |
| `MATERIAL_BANDS` | 6-band energy absorption (125…4000 Hz) per material |
| `MATERIALS` | the same table collapsed to 3 bands |
| `SCATTERING` | specular fraction per material |
| `EDGE_MATERIALS` | `{hz, gain}` per material for the edge model |
| `ROOM_ABSORPTION` | wall/floor/ceiling absorption per room preset |
| `EAR_HALF_SPACING` | `0.0875` m (0.175 m ear spacing) |
| `LATE_SEND_MAX` | `0.18` |
| `PORTAL_COUPLING_MAX` | `0.6` |

### `vec.js`

`sub, add, scale, dot, cross, len, dist, clamp, lerp, normalize, toVec3,
freeField, rotateByQuaternion, listenerBasis, panFromDirection`

* `freeField(d)` — the original distance curve: `min(1, 1.6/(1.6+1.05·max(0,d−1.6)))`.
  Flat to 1.6 m, then a hyperbola. **Not** an inverse-square law.
* `listenerBasis(listener)` — `{right, forward, up}` from `right`/`quaternion`/`yaw`.
* `panFromDirection(dir, basis)` — equal-power pan in `[−1, 1]`.

### `geometry.js`

| Function | Purpose |
|---|---|
| `local(p, box)` / `world(p, box)` | box-local ↔ world for Y-rotated boxes |
| `segmentHitsBox(a, b, box)` | segment/AABB slab test |
| `segmentOccluded(a, b, solids)` | any-box occlusion |
| `openSegmentOccluded(a, b, solids, eps=0.02)` | occlusion on a segment shortened at **both** ends |
| `getBoxEdges(box)` | the 12 edges as `{p1, p2, box}` |
| `nudgeOutward(p, box)` | push a diffraction point off the box |
| `findEdgeDiffractionPoint(S, L, A, B)` | least-time point on edge A–B (24-step ternary search) |
| `boxBounds(box)` | normalised `{min,max,isLocal}` |

**Endpoint rule (deliberate, ported as-is):** `segmentHitsBox` keeps the
**near** endpoint and shortens the **far** end by up to 1 mm. A source embedded
in a wall therefore still counts as blocked, while a segment that merely ends
exactly on a face is treated as clear. This prevents a speaker standing inside
a wall from casting a fake reflection.

### `reflection.js`

#### `solveReflections(source, listener, solids, {limit=4, maxPath=90, budgetRatio=0.42})`

First-order image-source reflections off **finite** box facets.

Per tap:

```
image  = mirror(source, facet plane)
bounce = image + t·(listener − image)          // must land inside the facet
path   = |source−bounce| + |bounce−listener|
gain   = freeField(path) · R_mid · specular · edgeWeight · pressureScale
delay  = path / 343
lowDb  = 20·log10(R_low/R_mid)
highDb = 20·log10(R_high/R_mid)
```

* Six energy absorption coefficients `α` become six **pressure** coefficients
  `R = sqrt(1 − α)`, which are then averaged in pairs into three bands
  (`R_low = (R₁₂₅+R₂₅₀)/2`, `R_mid = (R₅₀₀+R₁₀₀₀)/2`, `R_high = (R₂ₖ+R₄ₖ)/2`).
  The averaging is on pressure coefficients, not on absorption.
* `specular = sqrt(1 − SCATTERING[material])`.
* `edgeWeight = min(1, sqrt(clearance / (0.13 + 0.035·path)))` — a small facet or
  a grazing bounce cannot act like an infinite mirror.
* **Aggregate budget:** after keeping the `limit` loudest taps, if
  `Σgain > freeField(direct)·budgetRatio` every tap is scaled by
  `budget/Σgain` and the factor is reported as `pressureScale`.

Returns `[{id, bounce, path, delay, gain, edgeWeight, specular, lowDb, highDb,
material, sixBandGains, pressureScale}]`.

#### `absorptionBands(wall)`

Resolves `wall.absorption` (6 bands used as-is; 3 bands duplicated to 6) or falls
back to `MATERIAL_BANDS[material]`, then `masonry`.

### `diffraction.js`

#### `solveDiffraction(source, listener, solids, {maxPaths=2, transmissionLossDb=22, enableTransmission=true})`

* Clear line of sight → `{occluded:false, effectiveGain:1, effectiveLowpassHz:20000, paths:[]}`.
* Blocked → collects edges of the first **two** boxes on the line of sight, finds
  the shortest **1-corner** paths, then **2-corner** paths between two distinct
  boxes, sorted by total path.
* No geometric detour at all → a synthetic fallback with a fixed **0.8 m** excess.

Returns `{occluded, directDistance, primaryPath, paths[], effectiveGain,
effectiveLowpassHz, delay}`.

#### `calculateDiffractionAcoustics(excessPath, directDist, {transmissionLossDb=25, enableTransmission=true})`

```
cutoffHz        = clamp(343 / (3.2·excess + 0.015), 150, 18500)
diffractionGain = clamp(1 / (1 + 2.2·√excess), 0.02, 0.95)
transmissionGain= 10^(−lossDb/20)          // 0 when disabled
combinedGain    = clamp(hypot(diffractionGain, transmissionGain), 0.01, 1)
```

### `hybrid.js`

| Function | Purpose |
|---|---|
| `shadowBands(excessPath, cornerCount=1)` | 3-band amplitude gains at 125/1000/4000 Hz |
| `edgePathBands(path)` | per-edge bands multiplied across two knife edges |
| `portalPoint(room)` | doorway point `[x, 1.65, z]` or `null` |
| `findPortalPath(source, listener, sourceRoom, listenerRoom, solids)` | path through open doorways |
| `findHybridPath(source, listener, solids, sourceRoom, listenerRoom)` | portal first, then edge |
| `sourceAndListenerRooms(roomAt, source, listener)` | replaces the old `roomAt(game, …)` global |

`shadowBands`:

```
N      = 2·excess·f / 343
lossDb = 10·log10(3 + 20·N) + 3.5·(corners−1)
gain   = 10^(−lossDb/20)
```

A room **without** an explicitly open entrance never transmits sound. A portal
path is rejected if any leg is occluded (with a 0.035 m shortening) or if the
total path exceeds 90 m.

### `room.js`

| Function | Purpose |
|---|---|
| `roomParameters(w, d, h, type='furnished', doorArea=0)` | Sabine RT60 per band |
| `makeRoom(spec)` | room descriptor from an explicit box |
| `pointInRoom(p, room)` | containment with the original 0.1 m inset |
| `portalCoupling(sourceRoom, listenerRoom, sourcePosition)` | `1` same room, `0.18` just outside an open door, else `0` |

Sabine:

```
RT60 = 0.161·V / (2h(w+d)·αwall + w·d·(αfloor+αceiling) + doorArea·(1−αwall))
```

clamped to `[0.12, 4.5]` s. Dimensions clamped to `w∈[2,40]`, `d∈[2,60]`,
`h∈[2,12]` m.

### `lateReverb.js`

| Function | Purpose |
|---|---|
| `makeReverbImpulse({rt60, sampleRate, seed, preDelay, bloom, lengthScale, tailPad, amplitude})` | deterministic stereo noise IR |
| `lateReverbSend({coupling, distance, inRoom, enabled})` | send gain in `[0, 0.18]` |
| `portalPathCoupling(totalPath)` | `min(0.6, 0.75/(1+path/14))` |
| `roomTailRetainMs(rt60)` | `min(5200, max(rt60)·1100 + 250)` ms |
| `directDelay(distance)` | `min(1.95, d/343)` s |

The IR is a linearly-interpolated noise source split into a 350 Hz low band, a
3.5 kHz high band and the residual, each decaying with `exp(−6.907755·t/RT60)`
(i.e. −60 dB per RT60), with a 22 ms pre-delay and a 35 ms fade-in. One PRNG
(LCG, `1664525`/`1013904223`) runs across both channels, so output is
**reproducible** for a given seed.

Send: `min(0.18, 0.095·coupling / (1 + distance/9))`, zero outdoors.

### `headShadow.js`

| Function | Purpose |
|---|---|
| `headShadow(angle, side)` | `{amount, cutoff, gain}` for one ear |
| `voiceRadiation(source, listener, yaw)` | forward-facing mouth spectrum |

`headShadow`: the far ear (`side 0` = left shadows for a right-side source)
gets `u = clamp((far−0.04)/0.84, 0, 1)`, `amount = smoothstep(u)`,
`cutoff = 18500·exp(ln(5600/18500)·amount)`, `gain = 1 − 0.22·amount`.

`voiceRadiation`: `gain = 0.35 + 0.65·forward`,
`cutoff = clamp(18000·exp(−2.3·(1−forward)), 1800, 18000)`.

### `occlusion.js`

| Function | Purpose |
|---|---|
| `computeOcclusion({source, listener, solids, probes})` | 3-probe ray test |
| `closestOccluderMaterial(source, listener, solids)` | `{hz, gain}` of the first blocker |
| `materialOcclusion(fraction, material)` | `{gain: m.gain^f, cutoff: m.hz + (1−f)·4500}` |

Probes sit at `source.x + {−0.22, 0, +0.22}` m.

```
fraction = blockedProbes / 3
gain     = 0.22^fraction
airGain  = exp(−max(0, d − 2)/55)
cutoff   = max(700, 19000·exp(−d/42)·(1 − 0.94·fraction))
```

### `binaural.js`

| Function | Purpose |
|---|---|
| `earPositions(listenerPosition, basis, earSpacing=0.0875)` | `[left, right]` |
| `computeEar({...})` | one ear's dry path |
| `solveBinaural({...})` | both ears + one early reflection per ear |

Per ear:

```
d        = max(0.03, |ear − source|)
blocked  = segmentOccluded(source, ear, blockers)
angle    = dot(normalize(source − head), basis.right)
shadow   = headShadow(angle, side)
cutoff   = min(cabinCutoff, blocked ? 1100 : shadow.cutoff)
gain     = distGain(d) · (blocked ? 0.18 : 1) · shadow.gain · cabinGain / √2
delay    = min(1.95, d/343)
```

Reflection gain per ear is `path.gain / √2 · cabinGain`.

---

## Approximations (the full list)

Stated plainly, because the original engine's own comments say the same:

1. **No wave physics.** Rays and image sources only. No interference, no
   standing waves, no diffraction integral, no UTD, no BEM/FDTD.
2. **Materials are invented.** Every absorption number is a hand-tuned guess
   ("assumed builds, not laboratory samples"). `SCATTERING` is explicitly
   "illustrative, not measured surface impedance".
3. **Single bounce only.** `solveReflections` is first-order. No second-order
   reflections, no diffuse scattering, no coupled room modes.
4. **Finite-facet fudge.** `edgeWeight` shrinks taps near a facet boundary with a
   square-root curve; this is a perceptual guard, not physics.
5. **Energy budget is perceptual.** The `0.42`/`0.72` aggregate cap exists to stop
   early echoes dominating; it is "not an experimentally measured calibration".
6. **Diffraction is a knife-edge estimate.** `1/(1+2.2√excess)` and
   `343/(3.2·excess+0.015)` are fitted curves, not a Fresnel integral.
7. **The 3-band shadow model is empirical.** `10·log10(3+20N)` with a flat
   3.5 dB per extra corner is a screen approximation.
8. **Two corners maximum.** Paths with three or more corners are never found.
9. **Only the first two occluders are diffracted around.** Boxes further down
   the line of sight are ignored.
10. **Fallback shadow is fabricated.** With no geometric detour the engine
    assumes a fixed 0.8 m excess path.
11. **Portals are points.** A doorway is a single point at 1.65 m height; door
    width and the listener's height inside the opening are not modelled.
12. **Rooms are shoeboxes.** Sabine's formula assumes a diffuse field in a
    rectangular room — it is inaccurate for small or irregular rooms.
13. **Late reverb is synthetic.** A noise burst shaped by three exponential
    decays. It is not a measured IR and is not convolved with the geometry.
14. **The head is two points.** 0.175 m apart on the right axis. No torso, no
    pinna, no elevation cues, no personalised HRTF.
15. **Head shadow is a smoothstep.** Bounded and symmetric, not an HRTF.
16. **Occlusion is a 3-ray vote.** A thin pole between two probes is missed;
    the 0.22 leak is a fixed constant.
17. **Air absorption is a curve.** `exp(−(d−2)/55)` is not a frequency-dependent
    atmospheric absorption model.
18. **Voice radiation is a cardioid-ish lobe.** No mouth geometry, no formants.
19. **Ear reflections are the same solver.** Each ear gets its own first-order
    tap, but the head itself is not a scatterer.
20. **Deterministic PRNG.** The reverb IR is reproducible, which is good for
    tests but means no decorrelation between rooms.

---

## What changed versus the original

| Original | Port |
|---|---|
| `import … from './x.js?v=141-dual'` | plain `'./x.js'` |
| `installX(g)` monkey-patching a gameplay global | pure functions taking explicit arguments |
| `roomAt(game, p)` world lookup | `roomAt(position)` callback or explicit `sourceRoom`/`listenerRoom` |
| `g.pos`, `g.camera.quaternion`, `g.ctx` | `listener.position`, `listener.quaternion`, no AudioContext at all |
| `THREE.Vector3` maths | `[x,y,z]` arrays |
| Web Audio graph construction | returned descriptors (`delaySeconds`, `gain`, `cutoff`, `pan`) |
| `g.worldAcoustics.compatibilityMode` | `headShadow.compatibilityMode` |
| `g.vehicle` checks | caller decides whether to call at all |

**Numeric behaviour is unchanged.** Every formula, constant, clamp, epsilon and
iteration count was carried over verbatim. The only additions are the
`describeTap`/`panFromDirection` equal-power stereo projection and the
`listenerBasis` helper, which replace `PannerNode` and `camera.quaternion`.

---

## Tests

```bash
node --test src/acoustics/acoustics.test.mjs   # 29 tests
node --test                                    # whole project
```

Coverage:

* **Clear line of sight** — no occlusion, unity gain, inert diffraction, no path.
* **Box occlusion** — full/partial blocking, embedded sources, rotated boxes,
  the far-end shortening rule, material lookup.
* **Finite-edge diffraction** — 1-corner and 2-corner paths, the un-nudged
  stationary point lying exactly on an edge, monotonic cutoff/amplitude vs
  excess path, 3-band ordering, the 0.29 edge gain cap, open-door portals.
* **Room late decay** — Sabine RT60 against a hand-computed value, preset
  ordering, open-door shortening, IR energy falling over RT60 and 2×RT60,
  distance-dependent and capped send, 5.2 s tail retain.
* Plus reflections, head shadow, radiation, binaural ears and serialisability.

---

## Source files ported

| ORBE file | Ported into |
|---|---|
| `reflection_geometry.js` | `reflection.js`, `geometry.js`, `constants.js` |
| `acoustic_diffraction.js` | `diffraction.js`, `geometry.js` |
| `game_hybrid_wave.js` | `hybrid.js` |
| `game_room_physics.js` | `room.js` |
| `game_edge_diffraction.js` | `occlusion.js`, `index.js` (diffraction block) |
| `game_binaural_ears.js` | `binaural.js` |
| `game_room_late.js` | `lateReverb.js` |
| `game_source_radiation.js` | `headShadow.js` (`voiceRadiation`) |
| `game_head_shadow.js` | `headShadow.js` |
| `game_world_reflections.js` | `reflection.js` (solver + budget) |
| `game.js` `updateAudio` | `occlusion.js` |
