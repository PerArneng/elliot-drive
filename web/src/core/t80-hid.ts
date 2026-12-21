import type { DriveInput } from "../types/drive";
import { NEUTRAL_DRIVE_INPUT } from "../types/drive";

export const T80_VENDOR_ID = 0x044f;
export const T80_PRODUCT_ID = 0xb668;
export const T80_MIN_REPORT_BYTES = 7;
export const T80_STEERING_16BIT_MIN_BYTES = 45;

export const T80_X_AXIS_OFFSET = 1;
export const T80_FACE_BUTTONS_OFFSET = 5;
export const T80_SHOULDER_BUTTONS_OFFSET = 6;
export const T80_STEERING_LSB_OFFSET = 43;
export const T80_STEERING_MSB_OFFSET = 44;

export const T80_LEFT_PADDLE_MASK = 0x01;
export const T80_RIGHT_PADDLE_MASK = 0x02;
/** North / Triangle / Y face button on the Ferrari 488 GTB rim. */
export const T80_CAMERA_TOGGLE_MASK = 0x10;
/** East / Circle / O face button on the Ferrari 488 GTB rim. */
export const T80_HORN_MASK = 0x40;

export const T80_RAW_MIN = 0;
export const T80_RAW_MAX = 65535;
export const T80_NOMINAL_CENTER = 32768;

export interface T80RawReport {
  readonly steeringRaw: number;
  readonly gas: boolean;
  readonly brakeReverse: boolean;
  readonly cameraToggle: boolean;
  readonly horn: boolean;
}

export type T80DecodeResult =
  | { readonly ok: true; readonly report: T80RawReport }
  | {
      readonly ok: false;
      readonly reason: "report-too-short";
      readonly length: number;
      readonly minLength: number;
    };

export interface T80CalibrationConfig {
  readonly stableSampleCount: number;
  readonly stabilityThreshold: number;
  readonly deadzone: number;
  readonly minValidCenter: number;
  readonly maxValidCenter: number;
}

export const DEFAULT_T80_CALIBRATION_CONFIG: T80CalibrationConfig = {
  stableSampleCount: 12,
  stabilityThreshold: 180,
  deadzone: 0.04,
  minValidCenter: 8192,
  maxValidCenter: 57344,
};

export type T80CalibrationState =
  | {
      readonly kind: "calibrating";
      readonly anchorRaw: number | null;
      readonly sumRaw: number;
      readonly sampleCount: number;
    }
  | {
      readonly kind: "locked";
      readonly centerRaw: number;
    };

export interface T80ProcessResult {
  readonly ok: boolean;
  readonly calibration: T80CalibrationState;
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

function readSteering16(data: Uint8Array): number | null {
  if (data.length < T80_STEERING_16BIT_MIN_BYTES) {
    return null;
  }
  const steeringLsb = data[T80_STEERING_LSB_OFFSET] ?? 0;
  const steeringMsb = data[T80_STEERING_MSB_OFFSET] ?? 0;
  return ((steeringMsb & 0xff) << 8) | (steeringLsb & 0xff);
}

/**
 * Returns true when a report carries a non-extreme 16-bit LE steering value at
 * `data[43..=44]`, indicating Racing Wheel Mode 16-bit steering is active.
 */
export function hasValidT80Steering16(data: Uint8Array): boolean {
  const raw16 = readSteering16(data);
  return raw16 !== null && raw16 > T80_RAW_MIN && raw16 < T80_RAW_MAX;
}

/**
 * Decodes a Thrustmaster T80 HID input report (reportId at byte 0).
 * Uses 16-bit LE steering at `data[43..=44]` when present and non-extreme
 * (or when `prefer16Bit` is true after 16-bit steering has been observed);
 * otherwise falls back to 8-bit X-axis steering at `data[1]` scaled to 0..65535.
 * Pedal bytes (`data[45..=48]`) are intentionally ignored while pedals are unavailable.
 */
export function decodeT80Report(
  data: Uint8Array,
  prefer16Bit = false,
): T80DecodeResult {
  if (data.length < T80_MIN_REPORT_BYTES) {
    return {
      ok: false,
      reason: "report-too-short",
      length: data.length,
      minLength: T80_MIN_REPORT_BYTES,
    };
  }

  const faceButtons = data[T80_FACE_BUTTONS_OFFSET] ?? 0;
  const shoulderButtons = data[T80_SHOULDER_BUTTONS_OFFSET] ?? 0;
  const raw16 = readSteering16(data);
  const use16Bit =
    raw16 !== null &&
    (prefer16Bit || (raw16 > T80_RAW_MIN && raw16 < T80_RAW_MAX));
  const steeringRaw = use16Bit
    ? raw16
    : ((data[T80_X_AXIS_OFFSET] ?? 0) & 0xff) * 257;

  return {
    ok: true,
    report: {
      steeringRaw,
      gas: (shoulderButtons & T80_RIGHT_PADDLE_MASK) !== 0,
      brakeReverse: (shoulderButtons & T80_LEFT_PADDLE_MASK) !== 0,
      cameraToggle: (faceButtons & T80_CAMERA_TOGGLE_MASK) !== 0,
      horn: (faceButtons & T80_HORN_MASK) !== 0,
    },
  };
}

export function createT80CalibrationState(): T80CalibrationState {
  return {
    kind: "calibrating",
    anchorRaw: null,
    sumRaw: 0,
    sampleCount: 0,
  };
}

export function updateT80Calibration(
  state: T80CalibrationState,
  rawSteering: number,
  config: T80CalibrationConfig = DEFAULT_T80_CALIBRATION_CONFIG,
): T80CalibrationState {
  if (state.kind === "locked") {
    return state;
  }
  if (!Number.isFinite(rawSteering)) {
    return state;
  }

  const clampedRaw = clamp(Math.round(rawSteering), T80_RAW_MIN, T80_RAW_MAX);
  if (
    clampedRaw < config.minValidCenter ||
    clampedRaw > config.maxValidCenter
  ) {
    return createT80CalibrationState();
  }

  const requiredSamples = Math.max(1, Math.floor(config.stableSampleCount));
  const threshold = Math.max(0, config.stabilityThreshold);

  if (
    state.anchorRaw === null ||
    Math.abs(clampedRaw - state.anchorRaw) > threshold
  ) {
    if (requiredSamples === 1) {
      return { kind: "locked", centerRaw: clampedRaw };
    }
    return {
      kind: "calibrating",
      anchorRaw: clampedRaw,
      sumRaw: clampedRaw,
      sampleCount: 1,
    };
  }

  const nextSum = state.sumRaw + clampedRaw;
  const nextCount = state.sampleCount + 1;
  if (nextCount >= requiredSamples) {
    return {
      kind: "locked",
      centerRaw: clamp(
        Math.round(nextSum / nextCount),
        config.minValidCenter,
        config.maxValidCenter,
      ),
    };
  }

  return {
    kind: "calibrating",
    anchorRaw: state.anchorRaw,
    sumRaw: nextSum,
    sampleCount: nextCount,
  };
}

export function normalizeT80Steering(
  rawSteering: number,
  calibration: T80CalibrationState,
  config: T80CalibrationConfig = DEFAULT_T80_CALIBRATION_CONFIG,
): number {
  if (!Number.isFinite(rawSteering)) {
    return 0;
  }

  const clampedRaw = clamp(rawSteering, T80_RAW_MIN, T80_RAW_MAX);
  const rawCenter =
    calibration.kind === "locked" ? calibration.centerRaw : T80_NOMINAL_CENTER;
  const center = clamp(rawCenter, T80_RAW_MIN + 1, T80_RAW_MAX - 1);
  const delta = clampedRaw - center;
  const span = delta < 0 ? center - T80_RAW_MIN : T80_RAW_MAX - center;
  if (span <= 0) {
    return 0;
  }

  const normalized = clamp(delta / span, -1, 1);
  return applyDeadzone(normalized, config.deadzone);
}

export function processT80Report(
  data: Uint8Array,
  calibration: T80CalibrationState,
  config: T80CalibrationConfig = DEFAULT_T80_CALIBRATION_CONFIG,
  prefer16Bit = false,
): T80ProcessResult {
  const decoded = decodeT80Report(data, prefer16Bit);
  if (!decoded.ok) {
    return {
      ok: false,
      calibration,
      input: NEUTRAL_DRIVE_INPUT,
    };
  }

  const nextCalibration = updateT80Calibration(
    calibration,
    decoded.report.steeringRaw,
    config,
  );
  const steering = normalizeT80Steering(
    decoded.report.steeringRaw,
    nextCalibration,
    config,
  );

  return {
    ok: true,
    calibration: nextCalibration,
    input: {
      steering,
      gas: decoded.report.gas,
      brakeReverse: decoded.report.brakeReverse,
      cameraToggle: decoded.report.cameraToggle,
      horn: decoded.report.horn,
    },
  };
}
