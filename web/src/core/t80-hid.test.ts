import { describe, expect, it } from "vitest";
import {
  DEFAULT_T80_CALIBRATION_CONFIG,
  T80_CAMERA_TOGGLE_MASK,
  T80_FACE_BUTTONS_OFFSET,
  T80_HORN_MASK,
  T80_LEFT_PADDLE_MASK,
  T80_MIN_REPORT_BYTES,
  T80_NOMINAL_CENTER,
  T80_PRODUCT_ID,
  T80_RIGHT_PADDLE_MASK,
  T80_SHOULDER_BUTTONS_OFFSET,
  T80_STEERING_LSB_OFFSET,
  T80_STEERING_MSB_OFFSET,
  T80_VENDOR_ID,
  T80_X_AXIS_OFFSET,
  createT80CalibrationState,
  decodeT80Report,
  hasValidT80Steering16,
  normalizeT80Steering,
  processT80Report,
  updateT80Calibration,
} from "./t80-hid";

function makeT80Packet(options: {
  length?: number;
  xAxis?: number;
  steering?: number;
  faceButtons?: number;
  shoulderButtons?: number;
  gasPedal?: number;
  brakePedal?: number;
} = {}): Uint8Array {
  const length = options.length ?? 49;
  const packet = new Uint8Array(length);
  if (length > T80_X_AXIS_OFFSET && options.xAxis !== undefined) {
    packet[T80_X_AXIS_OFFSET] = options.xAxis & 0xff;
  }
  if (length > T80_FACE_BUTTONS_OFFSET) {
    packet[T80_FACE_BUTTONS_OFFSET] = options.faceButtons ?? 0;
  }
  if (length > T80_SHOULDER_BUTTONS_OFFSET) {
    packet[T80_SHOULDER_BUTTONS_OFFSET] = options.shoulderButtons ?? 0;
  }
  if (length >= 45) {
    const steering = options.steering ?? T80_NOMINAL_CENTER;
    packet[T80_STEERING_LSB_OFFSET] = steering & 0xff;
    packet[T80_STEERING_MSB_OFFSET] = (steering >> 8) & 0xff;
  }
  if (length >= 49) {
    const gasPedal = options.gasPedal ?? 0;
    const brakePedal = options.brakePedal ?? 0;
    packet[45] = gasPedal & 0xff;
    packet[46] = (gasPedal >> 8) & 0xff;
    packet[47] = brakePedal & 0xff;
    packet[48] = (brakePedal >> 8) & 0xff;
  }
  return packet;
}

describe("t80-hid", () => {
  it("exports the Thrustmaster T80 USB identifiers", () => {
    expect(T80_VENDOR_ID).toBe(0x044f);
    expect(T80_PRODUCT_ID).toBe(0xb668);
  });

  it("decodes steering extremes, paddles, and camera toggle from valid 49+ byte reports", () => {
    const leftFull = decodeT80Report(
      makeT80Packet({
        steering: 0,
        shoulderButtons: T80_LEFT_PADDLE_MASK,
        gasPedal: 65535,
        brakePedal: 65535,
      }),
    );
    expect(leftFull).toEqual({
      ok: true,
      report: {
        steeringRaw: 0,
        gas: false,
        brakeReverse: true,
        cameraToggle: false,
        horn: false,
      },
    });

    const rightGasAndCamera = decodeT80Report(
      makeT80Packet({
        length: 64,
        steering: 65535,
        faceButtons: T80_CAMERA_TOGGLE_MASK | T80_HORN_MASK,
        shoulderButtons: T80_RIGHT_PADDLE_MASK,
      }),
      true,
    );
    expect(rightGasAndCamera).toEqual({
      ok: true,
      report: {
        steeringRaw: 65535,
        gas: true,
        brakeReverse: false,
        cameraToggle: true,
        horn: true,
      },
    });

    const bothPaddles = decodeT80Report(
      makeT80Packet({
        steering: 34123,
        shoulderButtons: T80_LEFT_PADDLE_MASK | T80_RIGHT_PADDLE_MASK,
      }),
    );
    expect(bothPaddles).toEqual({
      ok: true,
      report: {
        steeringRaw: 34123,
        gas: true,
        brakeReverse: true,
        cameraToggle: false,
        horn: false,
      },
    });
  });

  it("ignores pedal bytes and unrelated face/shoulder bits", () => {
    const result = decodeT80Report(
      makeT80Packet({
        steering: 32768,
        faceButtons: 0xaf,
        shoulderButtons: 0xfc,
        gasPedal: 60000,
        brakePedal: 50000,
      }),
    );
    expect(result).toEqual({
      ok: true,
      report: {
        steeringRaw: 32768,
        gas: false,
        brakeReverse: false,
        cameraToggle: false,
        horn: false,
      },
    });
  });

  it("falls back to 8-bit X-axis steering when 16-bit bytes are absent or zero", () => {
    const shortCenter = decodeT80Report(
      makeT80Packet({
        length: T80_MIN_REPORT_BYTES,
        xAxis: 128,
        shoulderButtons: T80_RIGHT_PADDLE_MASK,
      }),
    );
    expect(shortCenter).toEqual({
      ok: true,
      report: {
        steeringRaw: 128 * 257,
        gas: true,
        brakeReverse: false,
        cameraToggle: false,
        horn: false,
      },
    });

    const zero16Fallback = decodeT80Report(
      makeT80Packet({
        length: 49,
        xAxis: 200,
        steering: 0,
        shoulderButtons: T80_LEFT_PADDLE_MASK,
      }),
    );
    expect(zero16Fallback).toEqual({
      ok: true,
      report: {
        steeringRaw: 200 * 257,
        gas: false,
        brakeReverse: true,
        cameraToggle: false,
        horn: false,
      },
    });

    const max16FallbackBeforeLock = decodeT80Report(
      makeT80Packet({
        length: 49,
        xAxis: 64,
        steering: 65535,
      }),
    );
    expect(max16FallbackBeforeLock).toEqual({
      ok: true,
      report: {
        steeringRaw: 64 * 257,
        gas: false,
        brakeReverse: false,
        cameraToggle: false,
        horn: false,
      },
    });

    expect(hasValidT80Steering16(makeT80Packet({ length: 44, xAxis: 128 }))).toBe(false);
    expect(hasValidT80Steering16(makeT80Packet({ length: 45, steering: 0 }))).toBe(false);
    expect(hasValidT80Steering16(makeT80Packet({ length: 45, steering: 65535 }))).toBe(false);
    expect(hasValidT80Steering16(makeT80Packet({ length: 45, steering: 32768 }))).toBe(true);
  });

  it("rejects empty and short reports cleanly without throwing", () => {
    expect(decodeT80Report(new Uint8Array(0))).toEqual({
      ok: false,
      reason: "report-too-short",
      length: 0,
      minLength: 7,
    });
    expect(decodeT80Report(new Uint8Array(6))).toEqual({
      ok: false,
      reason: "report-too-short",
      length: 6,
      minLength: 7,
    });
  });

  it("auto-calibrates an off-center power-on neutral after stable samples", () => {
    const config = {
      ...DEFAULT_T80_CALIBRATION_CONFIG,
      stableSampleCount: 4,
      stabilityThreshold: 120,
    };
    let state = createT80CalibrationState();

    // Unstable initial samples reset calibration.
    state = updateT80Calibration(state, 34000, config);
    state = updateT80Calibration(state, 35500, config);
    expect(state.kind).toBe("calibrating");

    // Four stable samples around ~34000 lock the center average.
    const samples = [34000, 34040, 33960, 34000];
    for (const sample of samples) {
      state = updateT80Calibration(state, sample, config);
    }
    expect(state).toEqual({ kind: "locked", centerRaw: 34000 });

    // Further movement after lock never shifts the calibrated center.
    const afterMove = updateT80Calibration(state, 5000, config);
    expect(afterMove).toEqual({ kind: "locked", centerRaw: 34000 });
  });

  it("refuses to lock center on extreme full-lock values or non-finite samples", () => {
    const config = {
      ...DEFAULT_T80_CALIBRATION_CONFIG,
      stableSampleCount: 2,
    };
    let state = createT80CalibrationState();
    state = updateT80Calibration(state, 0, config);
    state = updateT80Calibration(state, 0, config);
    expect(state.kind).toBe("calibrating");

    state = updateT80Calibration(state, 65535, config);
    state = updateT80Calibration(state, 65535, config);
    expect(state.kind).toBe("calibrating");

    state = updateT80Calibration(state, Number.NaN, config);
    state = updateT80Calibration(state, Number.POSITIVE_INFINITY, config);
    expect(state.kind).toBe("calibrating");
  });

  it("steers using nominal center while calibrating, applies deadzone, and clamps to [-1, 1]", () => {
    const calibrating = createT80CalibrationState();
    expect(normalizeT80Steering(T80_NOMINAL_CENTER, calibrating)).toBe(0);
    // 8-bit neutral (128 * 257 = 32896) sits inside the default deadzone around 32768.
    expect(normalizeT80Steering(128 * 257, calibrating)).toBe(0);
    expect(normalizeT80Steering(0, calibrating)).toBe(-1);
    expect(normalizeT80Steering(65535, calibrating)).toBe(1);
    expect(normalizeT80Steering(Number.NaN, calibrating)).toBe(0);

    const locked = { kind: "locked" as const, centerRaw: 34000 };
    expect(normalizeT80Steering(34000, locked)).toBe(0);
    // Small jitter inside deadzone (4% of 31535 ~= 1261) is suppressed.
    expect(normalizeT80Steering(34500, locked)).toBe(0);
    expect(normalizeT80Steering(33500, locked)).toBe(0);

    // Extremes map cleanly to [-1, 1] and clamp out-of-range raw inputs.
    expect(normalizeT80Steering(0, locked)).toBe(-1);
    expect(normalizeT80Steering(-500, locked)).toBe(-1);
    expect(normalizeT80Steering(65535, locked)).toBe(1);
    expect(normalizeT80Steering(70000, locked)).toBe(1);

    // Halfway right outside deadzone is smoothly rescaled in (0, 1).
    const midRight = normalizeT80Steering(49767, locked);
    expect(midRight).toBeGreaterThan(0.45);
    expect(midRight).toBeLessThan(0.55);

    // Bad numeric value returns 0.
    expect(normalizeT80Steering(Number.NaN, locked)).toBe(0);
  });

  it("processes a full stream of HID reports end-to-end", () => {
    const config = {
      ...DEFAULT_T80_CALIBRATION_CONFIG,
      stableSampleCount: 2,
    };
    let calibration = createT80CalibrationState();

    const bad = processT80Report(new Uint8Array(6), calibration, config);
    expect(bad.ok).toBe(false);
    expect(bad.calibration).toEqual(calibration);

    const r1 = processT80Report(makeT80Packet({ steering: 33000 }), calibration, config);
    calibration = r1.calibration;
    expect(r1.ok).toBe(true);
    expect(calibration.kind).toBe("calibrating");

    const r2 = processT80Report(makeT80Packet({ steering: 33000 }), calibration, config);
    calibration = r2.calibration;
    expect(calibration).toEqual({ kind: "locked", centerRaw: 33000 });

    const r3 = processT80Report(
      makeT80Packet({
        steering: 65535,
        shoulderButtons: T80_RIGHT_PADDLE_MASK,
        faceButtons: T80_CAMERA_TOGGLE_MASK | T80_HORN_MASK,
      }),
      calibration,
      config,
      true,
    );
    expect(r3).toEqual({
      ok: true,
      calibration: { kind: "locked", centerRaw: 33000 },
      input: {
        steering: 1,
        gas: true,
        brakeReverse: false,
        cameraToggle: true,
        horn: true,
      },
    });
  });
});
