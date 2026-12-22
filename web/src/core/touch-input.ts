import type { DriveInput } from "../types/drive";

export const TOUCH_FADE_DELAY_SECS = 2.5;
export const TOUCH_STEER_FULL_LOCK_PX = 75;
export const TOUCH_STEER_DEADZONE = 0.06;
export const TOUCH_STEER_RETURN_PER_SEC = 8.0;

export type TouchPointerRole =
  | "steer"
  | "gas"
  | "brakeReverse"
  | "horn"
  | "zone";

export interface TouchInputConfig {
  readonly fadeDelaySecs: number;
  readonly steerFullLockPx: number;
  readonly steerDeadzone: number;
  readonly steerReturnPerSec: number;
}

export const DEFAULT_TOUCH_INPUT_CONFIG: TouchInputConfig = {
  fadeDelaySecs: TOUCH_FADE_DELAY_SECS,
  steerFullLockPx: TOUCH_STEER_FULL_LOCK_PX,
  steerDeadzone: TOUCH_STEER_DEADZONE,
  steerReturnPerSec: TOUCH_STEER_RETURN_PER_SEC,
};

export interface TouchInputState {
  readonly visible: boolean;
  readonly idleSecs: number;
  readonly activePointers: ReadonlyMap<number, TouchPointerRole>;
  readonly steerPointerId: number | null;
  readonly steerAnchorX: number | null;
  readonly steering: number;
}

export interface TouchStepResult {
  readonly state: TouchInputState;
  readonly input: DriveInput;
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

function moveToward(current: number, target: number, maxDelta: number): number {
  const diff = target - current;
  if (Math.abs(diff) <= maxDelta) {
    return target;
  }
  return current + Math.sign(diff) * maxDelta;
}

function hasRole(
  activePointers: ReadonlyMap<number, TouchPointerRole>,
  role: TouchPointerRole,
): boolean {
  for (const current of activePointers.values()) {
    if (current === role) {
      return true;
    }
  }
  return false;
}

export function mapTouchSteerOffset(
  offsetPx: number,
  config: TouchInputConfig = DEFAULT_TOUCH_INPUT_CONFIG,
): number {
  if (!Number.isFinite(offsetPx)) {
    return 0;
  }
  const fullLock =
    Number.isFinite(config.steerFullLockPx) && config.steerFullLockPx > 0
      ? config.steerFullLockPx
      : TOUCH_STEER_FULL_LOCK_PX;
  const deadzone = Number.isFinite(config.steerDeadzone)
    ? clamp(config.steerDeadzone, 0, 0.9)
    : TOUCH_STEER_DEADZONE;

  const normalized = clamp(offsetPx / fullLock, -1, 1);
  const magnitude = Math.abs(normalized);
  if (magnitude <= deadzone) {
    return 0;
  }
  const rescaled = (magnitude - deadzone) / (1 - deadzone);
  return clamp(Math.sign(normalized) * rescaled, -1, 1);
}

export function createTouchInputState(): TouchInputState {
  return {
    visible: false,
    idleSecs: 0,
    activePointers: new Map<number, TouchPointerRole>(),
    steerPointerId: null,
    steerAnchorX: null,
    steering: 0,
  };
}

export function toTouchDriveInput(state: TouchInputState): DriveInput {
  const safeSteering = Number.isFinite(state.steering)
    ? clamp(state.steering, -1, 1)
    : 0;
  return {
    steering: safeSteering,
    gas: hasRole(state.activePointers, "gas"),
    brakeReverse: hasRole(state.activePointers, "brakeReverse"),
    cameraToggle: false,
    horn: hasRole(state.activePointers, "horn"),
  };
}

export function applyTouchDown(
  state: TouchInputState,
  pointerId: number,
  role: TouchPointerRole,
  clientX: number,
): TouchInputState {
  if (!Number.isFinite(pointerId)) {
    return state;
  }

  const nextPointers = new Map(state.activePointers);
  const canClaimSteer = role === "steer" && state.steerPointerId === null;
  const assignedRole: TouchPointerRole =
    role === "steer" && !canClaimSteer ? "zone" : role;

  nextPointers.set(pointerId, assignedRole);

  if (canClaimSteer) {
    const safeAnchorX = Number.isFinite(clientX) ? clientX : 0;
    return {
      visible: true,
      idleSecs: 0,
      activePointers: nextPointers,
      steerPointerId: pointerId,
      steerAnchorX: safeAnchorX,
      steering: 0,
    };
  }

  return {
    visible: true,
    idleSecs: 0,
    activePointers: nextPointers,
    steerPointerId: state.steerPointerId,
    steerAnchorX: state.steerAnchorX,
    steering: state.steering,
  };
}

export function applyTouchMove(
  state: TouchInputState,
  pointerId: number,
  clientX: number,
  config: TouchInputConfig = DEFAULT_TOUCH_INPUT_CONFIG,
): TouchInputState {
  if (!state.activePointers.has(pointerId)) {
    return state;
  }

  if (
    state.steerPointerId !== pointerId ||
    state.steerAnchorX === null ||
    !Number.isFinite(clientX)
  ) {
    return {
      ...state,
      visible: true,
      idleSecs: 0,
    };
  }

  const nextSteering = mapTouchSteerOffset(
    clientX - state.steerAnchorX,
    config,
  );
  return {
    ...state,
    visible: true,
    idleSecs: 0,
    steering: nextSteering,
  };
}

export function applyTouchUp(
  state: TouchInputState,
  pointerId: number,
): TouchInputState {
  if (!state.activePointers.has(pointerId)) {
    return state;
  }

  const nextPointers = new Map(state.activePointers);
  nextPointers.delete(pointerId);

  const releasedSteer = state.steerPointerId === pointerId;
  return {
    visible: state.visible,
    idleSecs: nextPointers.size === 0 ? 0 : state.idleSecs,
    activePointers: nextPointers,
    steerPointerId: releasedSteer ? null : state.steerPointerId,
    steerAnchorX: releasedSteer ? null : state.steerAnchorX,
    steering: state.steering,
  };
}

export function stepTouchInput(
  state: TouchInputState,
  dtSecs: number,
  config: TouchInputConfig = DEFAULT_TOUCH_INPUT_CONFIG,
): TouchStepResult {
  const safeDt = Number.isFinite(dtSecs) && dtSecs > 0 ? dtSecs : 0;
  const fadeDelay =
    Number.isFinite(config.fadeDelaySecs) && config.fadeDelaySecs >= 0
      ? config.fadeDelaySecs
      : TOUCH_FADE_DELAY_SECS;
  const returnRate =
    Number.isFinite(config.steerReturnPerSec) && config.steerReturnPerSec >= 0
      ? config.steerReturnPerSec
      : TOUCH_STEER_RETURN_PER_SEC;
  const safeSteering = Number.isFinite(state.steering)
    ? clamp(state.steering, -1, 1)
    : 0;

  const nextSteering =
    state.steerPointerId === null
      ? clamp(moveToward(safeSteering, 0, returnRate * safeDt), -1, 1)
      : safeSteering;

  let nextIdleSecs = 0;
  let nextVisible = state.visible;

  if (state.activePointers.size > 0) {
    nextIdleSecs = 0;
    nextVisible = true;
  } else if (state.visible) {
    nextIdleSecs = Math.min(fadeDelay, Math.max(0, state.idleSecs) + safeDt);
    if (nextIdleSecs >= fadeDelay) {
      nextVisible = false;
    }
  }

  const nextState: TouchInputState = {
    visible: nextVisible,
    idleSecs: nextIdleSecs,
    activePointers: state.activePointers,
    steerPointerId: state.steerPointerId,
    steerAnchorX: state.steerAnchorX,
    steering: nextSteering,
  };

  return {
    state: nextState,
    input: toTouchDriveInput(nextState),
  };
}
