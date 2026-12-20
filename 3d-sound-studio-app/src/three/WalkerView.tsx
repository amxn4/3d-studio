import { useEffect, useRef } from 'react';
import * as THREE from 'three';
import {
  DRIVE_TUNING,
  resolveObstacleCollision,
  WALK_TUNING,
  type Obstacle,
  type WalkerState,
} from './walkMath';

export { DRIVE_TUNING, resolveObstacleCollision, WALK_TUNING };
export type { Obstacle, WalkerState };

/**
 * Walkable listener for the Game mode.
 *
 * The world here is deliberately the same stage the Studio uses — orbs, room and
 * acoustic colliders stay the same data. This component only moves the listener
 * through it, so switching modes never loses the scene.
 *
 * Controls: WASD or arrow keys to move, Q/E to turn, mouse drag to look.
 */
interface WalkerViewProps {
  state: WalkerState;
  onChange: (next: WalkerState) => void;
  /** Room bounds used to keep the listener inside the walls. */
  bounds: { widthM: number; depthM: number };
  /** Called once per animation frame with the current pose, for audio sync. */
  onFrame?: (state: WalkerState) => void;
  /** Solid obstacles the walker must not walk through (orbs, props). */
  obstacles?: Array<{ x: number; z: number; radius: number }>;
  /** Where the car is parked, for entering it. */
  vehicleAnchor?: { x: number; z: number } | null;
}

export function WalkerView({
  state,
  onChange,
  bounds,
  onFrame,
  obstacles = [],
  vehicleAnchor = null,
}: WalkerViewProps) {
  const stateRef = useRef(state);
  stateRef.current = state;
  const onChangeRef = useRef(onChange);
  onChangeRef.current = onChange;
  const onFrameRef = useRef(onFrame);
  onFrameRef.current = onFrame;

  useEffect(() => {
    const keys = new Set<string>();
    let disposed = false;
    let frame = 0;
    let last = performance.now();
    let dragging = false;
    let lastPointerX = 0;
    let wasWDown = false;
    let jumpQueued = false;
    let interactQueued = false;
    let turnLeftQueued = false;

    const maxX = bounds.widthM / 2 - 0.6;
    const maxZ = bounds.depthM / 2 - 0.6;

    const down = (e: KeyboardEvent) => {
      const tag = (e.target as HTMLElement | null)?.tagName;
      if (tag === 'INPUT' || tag === 'TEXTAREA' || tag === 'SELECT') return;
      // Space would otherwise scroll the page while jumping.
      if (e.key === ' ') {
        e.preventDefault();
        // Latch the jump on the event itself: a short tap must not fall between
        // two animation frames.
        jumpQueued = true;
      }
      if (e.key.toLowerCase() === 'e') interactQueued = true;
      if (e.key.toLowerCase() === 'q' && !pose.vehicle) turnLeftQueued = true;
      keys.add(e.key === ' ' ? ' ' : e.key.toLowerCase());
    };
    const up = (e: KeyboardEvent) => keys.delete(e.key.toLowerCase());
    window.addEventListener('keydown', down);
    window.addEventListener('keyup', up);

    const pointerDown = (e: PointerEvent) => {
      dragging = true;
      lastPointerX = e.clientX;
    };
    const pointerMove = (e: PointerEvent) => {
      if (!dragging) return;
      const dx = e.clientX - lastPointerX;
      lastPointerX = e.clientX;
      const current = stateRef.current;
      onChangeRef.current({ ...current, yawDeg: current.yawDeg + dx * 0.25 });
    };
    const pointerUp = () => {
      dragging = false;
    };
    window.addEventListener('pointerdown', pointerDown);
    window.addEventListener('pointermove', pointerMove);
    window.addEventListener('pointerup', pointerUp);

    // Authoritative pose. React state is the output, not the input, so physics
    // cannot fight a stale render and snap the walker back.
    const pose = { ...stateRef.current };
    let verticalVelocity = 0;
    let lastWDownAt = 0;
    let sprintUntil = 0;

    const tick = () => {
      if (disposed) return;
      const now = performance.now();
      const dt = Math.min(0.1, (now - last) / 1000);
      last = now;

      const current = pose;
      // Snapshot before mutation: `current` and `pose` are the same object, so
      // comparing after the fact would never report a change.
      const prevVehicle = pose.vehicle ? { speed: pose.vehicle.speed } : null;
      const prevX = pose.x;
      const prevZ = pose.z;
      const prevY = pose.y;
      const prevYaw = pose.yawDeg;

      // E toggles the vehicle. Entering needs a car nearby; leaving needs |speed|
      // under 0.5 m/s, exactly like the reference.
      if (interactQueued) {
        interactQueued = false;
        if (!current.vehicle && vehicleAnchor) {
          const distance = Math.hypot(current.x - vehicleAnchor.x, current.z - vehicleAnchor.z);
          if (distance <= DRIVE_TUNING.enterDistance) {
            pose.vehicle = { speed: 0 };
            pose.x = vehicleAnchor.x;
            pose.z = vehicleAnchor.z;
            pose.y = WALK_TUNING.groundHeight;
          }
        } else if (current.vehicle && Math.abs(current.vehicle.speed) <= DRIVE_TUNING.exitMaxSpeed) {
          pose.vehicle = null;
          // Step out beside the car so re-entering is still possible.
          pose.x = Math.max(-maxX, Math.min(maxX, current.x + 1.2));
        }
      }

      let forward = 0;
      let strafe = 0;
      let turn = 0;
      if (keys.has('w') || keys.has('arrowup')) forward += 1;
      if (keys.has('s') || keys.has('arrowdown')) forward -= 1;
      if (keys.has('a')) strafe -= 1;
      if (keys.has('d')) strafe += 1;
      if (keys.has('q') || keys.has('arrowleft') || turnLeftQueued) turn -= 1;
      turnLeftQueued = false;
      if (keys.has('arrowright')) turn += 1;

      // Double-tap W within 320 ms starts a sprint, exactly like the reference.
      const wDown = keys.has('w');
      if (wDown && !wasWDown) {
        if (now - lastWDownAt < WALK_TUNING.doubleTapMs) sprintUntil = now + 2000;
        lastWDownAt = now;
      }
      wasWDown = wDown;
      const running =
        keys.has('shift') || (sprintUntil > now && forward > 0) || keys.has('shiftleft');
      const speed = running ? WALK_TUNING.runSpeed : WALK_TUNING.walkSpeed;

      let yaw = current.yawDeg;
      if (turn !== 0 && !current.vehicle) yaw += turn * 70 * dt;
      yaw = ((yaw + 180) % 360 + 360) % 360 - 180;

      let { x, z, y } = current;

      // ---- Vehicle handling ----
      if (current.vehicle) {
        let speed = current.vehicle.speed;
        if (forward > 0) speed += DRIVE_TUNING.throttle * dt;
        if (forward < 0) {
          // Braking is twice as strong as accelerating, as in the reference.
          speed -= (speed > 0 ? DRIVE_TUNING.brake : DRIVE_TUNING.throttle) * dt;
        }
        // Rolling resistance pulls toward zero.
        if (forward === 0) {
          const drag = DRIVE_TUNING.rolling * dt;
          speed = Math.abs(speed) <= drag ? 0 : speed - Math.sign(speed) * drag;
        }
        if (keys.has(' ')) {
          const brake = DRIVE_TUNING.handbrake * dt;
          speed = Math.abs(speed) <= brake ? 0 : speed - Math.sign(speed) * brake;
        }
        speed = Math.max(DRIVE_TUNING.minSpeed, Math.min(DRIVE_TUNING.maxSpeed, speed));

        // Steering scales with speed, so a parked car cannot pivot on the spot.
        const steer = (strafe !== 0 ? strafe : 0) * DRIVE_TUNING.steerPerSpeed * speed * dt * 12;
        yaw = ((yaw + steer + 180) % 360 + 360) % 360 - 180;

        const yawRad = (yaw * Math.PI) / 180;
        x += Math.sin(yawRad) * speed * dt;
        z += Math.cos(yawRad) * speed * dt;
        x = Math.max(-maxX, Math.min(maxX, x));
        z = Math.max(-maxZ, Math.min(maxZ, z));
        y = WALK_TUNING.groundHeight;
        pose.vehicle = { speed };
      } else if (forward !== 0 || strafe !== 0) {
        const yawRad = (yaw * Math.PI) / 180;
        const fx = Math.sin(yawRad);
        const fz = Math.cos(yawRad);
        const rx = Math.cos(yawRad);
        const rz = Math.sin(yawRad);
        const step = speed * dt;
        const nextX = x + (fx * forward + rx * strafe) * step;
        const nextZ = z + (fz * forward + rz * strafe) * step;
        const resolved = resolveObstacleCollision(nextX, nextZ, obstacles);
        x = Math.max(-maxX, Math.min(maxX, resolved.x));
        z = Math.max(-maxZ, Math.min(maxZ, resolved.z));
      }

      // Jump: v0 6 m/s against 16 m/s² gravity, landing back on the ground height.
      const jumpHeld = keys.has(' ') || jumpQueued;
      if (jumpHeld && y <= WALK_TUNING.groundHeight + 1e-3) {
        verticalVelocity = WALK_TUNING.jumpVelocity;
      }
      jumpQueued = false;
      if (verticalVelocity !== 0 || y > WALK_TUNING.groundHeight) {
        verticalVelocity -= WALK_TUNING.gravity * dt;
        y += verticalVelocity * dt;
        if (y <= WALK_TUNING.groundHeight) {
          y = WALK_TUNING.groundHeight;
          verticalVelocity = 0;
        }
      }

      pose.x = x;
      pose.z = z;
      pose.y = y;
      pose.yawDeg = yaw;
      (window as unknown as { __pose?: unknown }).__pose = { ...pose, vv: verticalVelocity, jumpQ: jumpQueued };
      const changed =
        x !== prevX ||
        z !== prevZ ||
        yaw !== prevYaw ||
        y !== prevY ||
        (pose.vehicle?.speed ?? null) !== (prevVehicle?.speed ?? null) ||
        Boolean(pose.vehicle) !== Boolean(prevVehicle);
      if (changed) {
        // The vehicle flag must travel with the pose, otherwise the HUD and the
        // stage lose the car on the next render.
        onChangeRef.current({ x, z, y, yawDeg: yaw, vehicle: pose.vehicle ?? null });
      }
      onFrameRef.current?.({ x, z, y, yawDeg: yaw, vehicle: pose.vehicle ?? null });
      frame = requestAnimationFrame(tick);
    };
    frame = requestAnimationFrame(tick);

    return () => {
      disposed = true;
      cancelAnimationFrame(frame);
      window.removeEventListener('keydown', down);
      window.removeEventListener('keyup', up);
      window.removeEventListener('pointerdown', pointerDown);
      window.removeEventListener('pointermove', pointerMove);
      window.removeEventListener('pointerup', pointerUp);
    };
  }, [bounds.widthM, bounds.depthM]);

  return null;
}

/** A first-person camera placed at the walker, looking along its yaw. */
export function createWalkCamera(
  state: WalkerState,
  heightM = 1.45,
): { position: THREE.Vector3; target: THREE.Vector3 } {
  const yaw = (state.yawDeg * Math.PI) / 180;
  const position = new THREE.Vector3(state.x, heightM, state.z);
  const target = new THREE.Vector3(
    state.x + Math.sin(yaw) * 3,
    heightM - 0.05,
    state.z + Math.cos(yaw) * 3,
  );
  return { position, target };
}
