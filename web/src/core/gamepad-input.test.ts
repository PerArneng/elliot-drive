import { describe, expect, it } from "vitest";
import {
  DEFAULT_GAMEPAD_DEADZONE,
  GAMEPAD_HORN_BUTTON,
  mapGamepadInput,
  selectActiveGamepad,
} from "./gamepad-input";
import { NEUTRAL_DRIVE_INPUT } from "../types/drive";

function buttonsWithPressed(indices: readonly number[]) {
  const pressedSet = new Set(indices);
  return Array.from({ length: 12 }, (_, idx) => ({ pressed: pressedSet.has(idx) }));
}

describe("gamepad-input", () => {
  it("maps axis 0 and R1/L1/Triangle/Circle buttons accurately", () => {
    const driving = mapGamepadInput({
      connected: true,
      axes: [0.53],
      buttons: buttonsWithPressed([GAMEPAD_HORN_BUTTON, 4, 5]),
    });

    expect(driving.steering).toBeCloseTo(0.5, 4);
    expect(driving.gas).toBe(true);
    expect(driving.brakeReverse).toBe(true);
    expect(driving.cameraToggle).toBe(false);
    expect(driving.horn).toBe(true);

    // Camera toggle uses Start/Options (9) when paddles are not held; button 3 does not toggle
    // (prevents Android Chrome T80 left-paddle aliasing onto button 3 from flipping camera even on release skew).
    expect(
      mapGamepadInput({
        connected: true,
        axes: [0],
        buttons: buttonsWithPressed([9]),
      }).cameraToggle,
    ).toBe(true);
    expect(
      mapGamepadInput({
        connected: true,
        axes: [0],
        buttons: buttonsWithPressed([3]),
      }).cameraToggle,
    ).toBe(false);

    // Suppress camera toggle when left paddle (4) or right paddle (5) is held.
    const aliasedBrake = mapGamepadInput({
      connected: true,
      axes: [0],
      buttons: buttonsWithPressed([9, 4]),
    });
    expect(aliasedBrake.brakeReverse).toBe(true);
    expect(aliasedBrake.cameraToggle).toBe(false);
    expect(aliasedBrake.horn).toBe(false);
  });

  it("applies deadzone and clamps steering extremes", () => {
    expect(
      mapGamepadInput({
        connected: true,
        axes: [DEFAULT_GAMEPAD_DEADZONE * 0.5],
        buttons: [],
      }).steering,
    ).toBe(0);

    expect(
      mapGamepadInput({
        connected: true,
        axes: [-1.8],
        buttons: [],
      }).steering,
    ).toBe(-1);

    expect(
      mapGamepadInput({
        connected: true,
        axes: [2.5],
        buttons: [],
      }).steering,
    ).toBe(1);
  });

  it("handles missing, disconnected, empty, and non-finite gamepad inputs", () => {
    expect(mapGamepadInput(null)).toEqual(NEUTRAL_DRIVE_INPUT);
    expect(mapGamepadInput(undefined)).toEqual(NEUTRAL_DRIVE_INPUT);
    expect(
      mapGamepadInput({
        connected: false,
        axes: [1],
        buttons: buttonsWithPressed([3, 4, 5]),
      }),
    ).toEqual(NEUTRAL_DRIVE_INPUT);
    expect(
      mapGamepadInput({
        connected: true,
        axes: [Number.NaN],
        buttons: [undefined, undefined, undefined, undefined],
      }),
    ).toEqual({ ...NEUTRAL_DRIVE_INPUT, horn: false });
    expect(
      mapGamepadInput({
        connected: true,
        axes: [],
        buttons: [],
      }),
    ).toEqual({ ...NEUTRAL_DRIVE_INPUT, horn: false });
  });

  it("selects a connected Thrustmaster T80 gamepad over generic controllers", () => {
    const generic = {
      id: "Generic USB Controller",
      connected: true,
      axes: [0],
      buttons: [],
    };
    const wheel = {
      id: "Thrustmaster T80 Ferrari 488 GTB (044f:b668)",
      connected: true,
      axes: [0],
      buttons: [],
    };
    const disconnectedWheel = {
      id: "Thrustmaster T80",
      connected: false,
      axes: [0],
      buttons: [],
    };

    expect(selectActiveGamepad([null, generic, wheel])).toBe(wheel);
    expect(selectActiveGamepad([disconnectedWheel, generic])).toBe(generic);
    expect(selectActiveGamepad([null, undefined, disconnectedWheel])).toBeNull();
  });
});
