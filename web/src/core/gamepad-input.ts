import type { DriveInput } from "../types/drive";
import { NEUTRAL_DRIVE_INPUT } from "../types/drive";

export const GAMEPAD_STEERING_AXIS = 0;
export const GAMEPAD_HORN_BUTTON = 1;
export const GAMEPAD_CAMERA_TOGGLE_BUTTON = 3;
export const GAMEPAD_CAMERA_ALT_BUTTON = 9;
export const GAMEPAD_LEFT_PADDLE_BUTTON = 4;
export const GAMEPAD_RIGHT_PADDLE_BUTTON = 5;
export const DEFAULT_GAMEPAD_DEADZONE = 0.06;

export interface GamepadButtonLike {
  readonly pressed: boolean;
  readonly value?: number;
}

export interface GamepadLike {
  readonly id?: string;
  readonly connected?: boolean;
  readonly axes: readonly number[];
  readonly buttons: readonly (GamepadButtonLike | undefined)[];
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

function applyDeadzone(value: number, deadzone: number): number {
  if (!Number.isFinite(value)) {
    return 0;
  }
  const clampedValue = clamp(value, -1, 1);
  const clampedDeadzone = Number.isFinite(deadzone)
    ? clamp(deadzone, 0, 0.99)
    : 0;
  const magnitude = Math.abs(clampedValue);
  if (magnitude <= clampedDeadzone) {
    return 0;
  }
  const scaled = (magnitude - clampedDeadzone) / (1 - clampedDeadzone);
  return Math.sign(clampedValue) * clamp(scaled, 0, 1);
}

function isPreferredWheelId(id: string | undefined): boolean {
  if (!id) {
    return false;
  }
  const lower = id.toLowerCase();
  return (
    lower.includes("thrustmaster") ||
    lower.includes("t80") ||
    lower.includes("044f") ||
    lower.includes("b668")
  );
}

/**
 * Selects the best connected gamepad, preferring a Thrustmaster T80 wheel if present.
 */
export function selectActiveGamepad(
  gamepads: readonly (GamepadLike | null | undefined)[],
): GamepadLike | null {
  let fallback: GamepadLike | null = null;
  for (const gamepad of gamepads) {
    if (gamepad === null || gamepad === undefined || gamepad.connected === false) {
      continue;
    }
    if (isPreferredWheelId(gamepad.id)) {
      return gamepad;
    }
    if (fallback === null) {
      fallback = gamepad;
    }
  }
  return fallback;
}

/**
 * Maps a T80 in Gamepad Mode (or generic standard gamepad) into a DriveInput.
 */
export function mapGamepadInput(
  gamepad: GamepadLike | null | undefined,
  deadzone: number = DEFAULT_GAMEPAD_DEADZONE,
): DriveInput {
  if (gamepad === null || gamepad === undefined || gamepad.connected === false) {
    return NEUTRAL_DRIVE_INPUT;
  }

  const rawAxis = gamepad.axes[GAMEPAD_STEERING_AXIS] ?? 0;
  const steering = applyDeadzone(rawAxis, deadzone);

  const gas = gamepad.buttons[GAMEPAD_RIGHT_PADDLE_BUTTON]?.pressed === true;
  const brakeReverse =
    gamepad.buttons[GAMEPAD_LEFT_PADDLE_BUTTON]?.pressed === true;
  const rawCameraToggle =
    gamepad.buttons[GAMEPAD_CAMERA_TOGGLE_BUTTON]?.pressed === true ||
    gamepad.buttons[GAMEPAD_CAMERA_ALT_BUTTON]?.pressed === true;
  // On Android Chrome, T80's left metal paddle can alias onto button 3 alongside button 4;
  // suppress camera toggle whenever a paddle is active so braking/gassing never flips the camera.
  const cameraToggle = rawCameraToggle && !gas && !brakeReverse;
  const horn = gamepad.buttons[GAMEPAD_HORN_BUTTON]?.pressed === true;

  return {
    steering,
    gas,
    brakeReverse,
    cameraToggle,
    horn,
  };
}
