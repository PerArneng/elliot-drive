import type { CameraMode, DriveSnapshot } from "../types/drive";
import { grassBumpOffset, terrainHeight, terrainOrientation } from "./terrain";

export interface Vec3 {
  readonly x: number;
  readonly y: number;
  readonly z: number;
}

export interface CameraPose {
  readonly position: Vec3;
  readonly lookAt: Vec3;
  readonly up: Vec3;
  readonly fovDeg: number;
}

export interface CameraRigState {
  readonly position: Vec3;
  readonly lookAt: Vec3;
  readonly up: Vec3;
  readonly mode: CameraMode;
  readonly initialized: boolean;
}

/**
 * Shared left-hand-drive lateral offset so the cockpit camera eye and the
 * procedural steering wheel stay aligned.
 */
export const DRIVER_SEAT_OFFSET_X = -0.35;

export const COCKPIT_EYE_HEIGHT_M = 1.25;
export const COCKPIT_EYE_BACK_M = 0.12;
export const COCKPIT_LOOK_HEIGHT_M = 1.05;
export const COCKPIT_LOOK_AHEAD_M = 18.0;
export const COCKPIT_BASE_FOV_DEG = 68;

export const THIRD_PERSON_DISTANCE_M = 7.2;
export const THIRD_PERSON_HEIGHT_M = 3.4;
export const THIRD_PERSON_LOOK_AHEAD_M = 3.5;
export const THIRD_PERSON_LOOK_HEIGHT_M = 1.0;
export const THIRD_PERSON_BASE_FOV_DEG = 58;

export const MAX_DYNAMIC_FOV_BOOST_DEG = 6;
export const MAX_REFERENCE_SPEED_MPS = 24;

const THIRD_PERSON_POSITION_LAMBDA = 7.5;
const THIRD_PERSON_LOOK_LAMBDA = 12.0;
const MAX_DT_SECS = 1.0;

function finiteOrZero(value: number): number {
  return Number.isFinite(value) ? value : 0;
}

function clamp(value: number, min: number, max: number): number {
  if (value < min) {
    return min;
  }
  if (value > max) {
    return max;
  }
  return value;
}

function sanitizeDt(dtSecs: number): number {
  if (!Number.isFinite(dtSecs) || dtSecs <= 0) {
    return 0;
  }
  return Math.min(dtSecs, MAX_DT_SECS);
}

function lerp(a: number, b: number, alpha: number): number {
  return a + (b - a) * alpha;
}

function lerpVec3(a: Vec3, b: Vec3, alpha: number): Vec3 {
  return {
    x: lerp(a.x, b.x, alpha),
    y: lerp(a.y, b.y, alpha),
    z: lerp(a.z, b.z, alpha),
  };
}

function dampingAlpha(lambda: number, dtSecs: number): number {
  if (dtSecs <= 0) {
    return 0;
  }
  return 1 - Math.exp(-lambda * dtSecs);
}

function computeFovDeg(mode: CameraMode, speedMps: number): number {
  const base = mode === "cockpit" ? COCKPIT_BASE_FOV_DEG : THIRD_PERSON_BASE_FOV_DEG;
  const speedRatio = clamp(Math.abs(finiteOrZero(speedMps)) / MAX_REFERENCE_SPEED_MPS, 0, 1);
  return base + speedRatio * MAX_DYNAMIC_FOV_BOOST_DEG;
}

/**
 * Returns unit horizontal forward and right vectors for a car heading.
 * Matches Three.js convention: headingRad = 0 faces -Z, positive turns right
 * (clockwise from above, i.e. car.rotation.y = -headingRad).
 */
export function headingVectors(headingRad: number): {
  readonly forward: Vec3;
  readonly right: Vec3;
} {
  const heading = finiteOrZero(headingRad);
  const sinH = Math.sin(heading);
  const cosH = Math.cos(heading);
  return {
    forward: { x: sinH, y: 0, z: -cosH },
    right: { x: cosH, y: 0, z: sinH },
  };
}

const THIRD_PERSON_MIN_GROUND_CLEARANCE_M = 1.25;
const WORLD_UP: Vec3 = { x: 0, y: 1, z: 0 };

/**
 * Rotates a vehicle-local vector by Three.js Euler `order = "YXZ"`
 * with angles `(pitchRad, -headingRad, rollRad)`.
 */
function rotateVehicleLocal(
  local: Vec3,
  pitchRad: number,
  headingRad: number,
  rollRad: number,
): Vec3 {
  const cosR = Math.cos(rollRad);
  const sinR = Math.sin(rollRad);
  const cosP = Math.cos(pitchRad);
  const sinP = Math.sin(pitchRad);
  const cosH = Math.cos(headingRad);
  const sinH = Math.sin(headingRad);

  // 1) Local Z roll
  const x1 = local.x * cosR - local.y * sinR;
  const y1 = local.x * sinR + local.y * cosR;
  const z1 = local.z;

  // 2) Local X pitch
  const x2 = x1;
  const y2 = y1 * cosP - z1 * sinP;
  const z2 = y1 * sinP + z1 * cosP;

  // 3) World Y yaw by -headingRad
  return {
    x: x2 * cosH - z2 * sinH,
    y: y2,
    z: x2 * sinH + z2 * cosH,
  };
}

function addVec3(a: Vec3, b: Vec3): Vec3 {
  return {
    x: a.x + b.x,
    y: a.y + b.y,
    z: a.z + b.z,
  };
}

export function createInitialCameraState(): CameraRigState {
  return {
    position: { x: 0, y: THIRD_PERSON_HEIGHT_M, z: THIRD_PERSON_DISTANCE_M },
    lookAt: { x: 0, y: THIRD_PERSON_LOOK_HEIGHT_M, z: 0 },
    up: WORLD_UP,
    mode: "cockpit",
    initialized: false,
  };
}

export function computeCameraTarget(snapshot: DriveSnapshot): CameraPose {
  const carX = finiteOrZero(snapshot.x);
  const carZ = finiteOrZero(snapshot.z);
  const heading = finiteOrZero(snapshot.headingRad);
  const orient = terrainOrientation(carX, carZ, heading);
  const bump = grassBumpOffset(carX, carZ, snapshot.speedMps, snapshot.wheelSpinRad);
  const carOrigin: Vec3 = { x: carX, y: orient.y + bump.yOffset, z: carZ };
  const carPitch = orient.pitchRad + bump.pitchOffset;
  const carRoll = orient.rollRad + bump.rollOffset;
  const fovDeg = computeFovDeg(snapshot.cameraMode, snapshot.speedMps);

  if (snapshot.cameraMode === "cockpit") {
    // Lock camera tightly to the car's local frame so dashboard & windshield
    // never shift relative to the viewport when climbing, cresting, or leaning on hills.
    const localEye: Vec3 = {
      x: DRIVER_SEAT_OFFSET_X,
      y: COCKPIT_EYE_HEIGHT_M,
      z: COCKPIT_EYE_BACK_M,
    };
    const localLook: Vec3 = {
      x: DRIVER_SEAT_OFFSET_X,
      y: COCKPIT_LOOK_HEIGHT_M,
      z: -COCKPIT_LOOK_AHEAD_M,
    };
    return {
      position: addVec3(carOrigin, rotateVehicleLocal(localEye, carPitch, heading, carRoll)),
      lookAt: addVec3(carOrigin, rotateVehicleLocal(localLook, carPitch, heading, carRoll)),
      up: rotateVehicleLocal(WORLD_UP, carPitch, heading, carRoll),
      fovDeg,
    };
  }

  // Third-person chase camera follows terrain elevation, gentle pitch, and
  // damped off-road grass jounce so cresting a hill never clips into the slope.
  const chaseRoll = bump.rollOffset * 0.65;
  const localChase: Vec3 = {
    x: 0,
    y: THIRD_PERSON_HEIGHT_M,
    z: THIRD_PERSON_DISTANCE_M,
  };
  const localChaseLook: Vec3 = {
    x: 0,
    y: THIRD_PERSON_LOOK_HEIGHT_M,
    z: -THIRD_PERSON_LOOK_AHEAD_M,
  };
  const rawPos = addVec3(
    carOrigin,
    rotateVehicleLocal(localChase, carPitch, heading, chaseRoll),
  );
  const minGroundY = terrainHeight(rawPos.x, rawPos.z) + THIRD_PERSON_MIN_GROUND_CLEARANCE_M;
  const chaseUp =
    chaseRoll === 0 ? WORLD_UP : rotateVehicleLocal(WORLD_UP, 0, heading, chaseRoll);
  return {
    position: {
      x: rawPos.x,
      y: Math.max(rawPos.y, minGroundY),
      z: rawPos.z,
    },
    lookAt: addVec3(
      carOrigin,
      rotateVehicleLocal(localChaseLook, carPitch, heading, chaseRoll),
    ),
    up: chaseUp,
    fovDeg,
  };
}

export function stepCameraRig(
  state: CameraRigState,
  snapshot: DriveSnapshot,
  dtSecs: number,
): { readonly state: CameraRigState; readonly pose: CameraPose } {
  const target = computeCameraTarget(snapshot);
  const shouldSnap =
    !state.initialized || state.mode !== snapshot.cameraMode || snapshot.cameraMode === "cockpit";

  if (shouldSnap) {
    const nextState: CameraRigState = {
      position: target.position,
      lookAt: target.lookAt,
      up: target.up,
      mode: snapshot.cameraMode,
      initialized: true,
    };
    return { state: nextState, pose: target };
  }

  const safeDt = sanitizeDt(dtSecs);
  const posAlpha = dampingAlpha(THIRD_PERSON_POSITION_LAMBDA, safeDt);
  const lookAlpha = dampingAlpha(THIRD_PERSON_LOOK_LAMBDA, safeDt);

  const nextPosition = lerpVec3(state.position, target.position, posAlpha);
  const nextLookAt = lerpVec3(state.lookAt, target.lookAt, lookAlpha);
  const nextUp = lerpVec3(state.up, target.up, lookAlpha);

  const nextState: CameraRigState = {
    position: nextPosition,
    lookAt: nextLookAt,
    up: nextUp,
    mode: snapshot.cameraMode,
    initialized: true,
  };
  return {
    state: nextState,
    pose: {
      position: nextPosition,
      lookAt: nextLookAt,
      up: nextUp,
      fovDeg: target.fovDeg,
    },
  };
}
