import type { DriveInput } from "../types/drive";

export const KEYBOARD_STEER_LEFT_CODES = ["ArrowLeft", "KeyA"] as const;
export const KEYBOARD_STEER_RIGHT_CODES = ["ArrowRight", "KeyD"] as const;
export const KEYBOARD_GAS_CODES = ["ArrowUp", "KeyW"] as const;
export const KEYBOARD_BRAKE_REVERSE_CODES = ["ArrowDown", "KeyS"] as const;
export const KEYBOARD_CAMERA_TOGGLE_CODES = ["KeyC", "KeyV"] as const;
export const KEYBOARD_HORN_CODES = ["KeyH", "Space"] as const;

const CAMERA_TOGGLE_KEY_CODE_SET: ReadonlySet<string> = new Set(
  KEYBOARD_CAMERA_TOGGLE_CODES,
);

const ALL_DRIVING_KEY_CODES: ReadonlySet<string> = new Set([
  ...KEYBOARD_STEER_LEFT_CODES,
  ...KEYBOARD_STEER_RIGHT_CODES,
  ...KEYBOARD_GAS_CODES,
  ...KEYBOARD_BRAKE_REVERSE_CODES,
  ...KEYBOARD_CAMERA_TOGGLE_CODES,
  ...KEYBOARD_HORN_CODES,
]);

export const KEYBOARD_MAX_DT_SECS = 0.1;

export interface KeyboardRampConfig {
  readonly steerRampInPerSec: number;
  readonly steerRampOutPerSec: number;
  readonly steerDirectionFlipPerSec: number;
}

export const DEFAULT_KEYBOARD_RAMP_CONFIG: KeyboardRampConfig = {
  steerRampInPerSec: 3.5,
  steerRampOutPerSec: 5.5,
  steerDirectionFlipPerSec: 7.0,
};

export interface KeyboardInputState {
  readonly pressedCodes: ReadonlySet<string>;
  readonly steering: number;
  readonly pendingCameraToggle: boolean;
}

export interface KeyboardStepResult {
  readonly state: KeyboardInputState;
  readonly input: DriveInput;
}

function hasAnyCode(
  pressedCodes: ReadonlySet<string>,
  codes: readonly string[],
): boolean {
  for (const code of codes) {
    if (pressedCodes.has(code)) {
      return true;
    }
  }
  return false;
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

export function isDrivingKeyCode(code: string): boolean {
  return ALL_DRIVING_KEY_CODES.has(code);
}

export function isCameraToggleKeyCode(code: string): boolean {
  return CAMERA_TOGGLE_KEY_CODE_SET.has(code);
}

export function createKeyboardState(): KeyboardInputState {
  return {
    pressedCodes: new Set<string>(),
    steering: 0,
    pendingCameraToggle: false,
  };
}

export function resetKeyboardState(): KeyboardInputState {
  return createKeyboardState();
}

export function applyKeyDown(
  state: KeyboardInputState,
  code: string,
): KeyboardInputState {
  if (!isDrivingKeyCode(code) || state.pressedCodes.has(code)) {
    return state;
  }
  const nextCodes = new Set(state.pressedCodes);
  nextCodes.add(code);
  return {
    pressedCodes: nextCodes,
    steering: state.steering,
    pendingCameraToggle: state.pendingCameraToggle || isCameraToggleKeyCode(code),
  };
}

export function applyKeyUp(
  state: KeyboardInputState,
  code: string,
): KeyboardInputState {
  if (!state.pressedCodes.has(code)) {
    return state;
  }
  const nextCodes = new Set(state.pressedCodes);
  nextCodes.delete(code);
  return {
    pressedCodes: nextCodes,
    steering: state.steering,
    pendingCameraToggle: state.pendingCameraToggle,
  };
}

export function stepKeyboardInput(
  state: KeyboardInputState,
  dtSecs: number,
  config: KeyboardRampConfig = DEFAULT_KEYBOARD_RAMP_CONFIG,
): KeyboardStepResult {
  const safeDt = Number.isFinite(dtSecs)
    ? clamp(dtSecs, 0, KEYBOARD_MAX_DT_SECS)
    : 0;
  const safeCurrentSteering = Number.isFinite(state.steering)
    ? clamp(state.steering, -1, 1)
    : 0;

  const steerLeft = hasAnyCode(state.pressedCodes, KEYBOARD_STEER_LEFT_CODES);
  const steerRight = hasAnyCode(state.pressedCodes, KEYBOARD_STEER_RIGHT_CODES);
  const targetSteering = steerLeft === steerRight ? 0 : steerLeft ? -1 : 1;

  let rampRate: number;
  if (targetSteering === 0) {
    rampRate = Math.max(0, config.steerRampOutPerSec);
  } else if (
    safeCurrentSteering !== 0 &&
    Math.sign(safeCurrentSteering) !== targetSteering
  ) {
    rampRate = Math.max(0, config.steerDirectionFlipPerSec);
  } else {
    rampRate = Math.max(0, config.steerRampInPerSec);
  }

  const nextSteering = clamp(
    moveToward(safeCurrentSteering, targetSteering, rampRate * safeDt),
    -1,
    1,
  );

  const gas = hasAnyCode(state.pressedCodes, KEYBOARD_GAS_CODES);
  const brakeReverse = hasAnyCode(
    state.pressedCodes,
    KEYBOARD_BRAKE_REVERSE_CODES,
  );
  const cameraToggle = state.pendingCameraToggle;
  const horn = hasAnyCode(state.pressedCodes, KEYBOARD_HORN_CODES);

  return {
    state: {
      pressedCodes: state.pressedCodes,
      steering: nextSteering,
      pendingCameraToggle: false,
    },
    input: {
      steering: nextSteering,
      gas,
      brakeReverse,
      cameraToggle,
      horn,
    },
  };
}
