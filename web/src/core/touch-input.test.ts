import { describe, expect, it } from "vitest";
import {
  DEFAULT_TOUCH_INPUT_CONFIG,
  TOUCH_FADE_DELAY_SECS,
  TOUCH_STEER_FULL_LOCK_PX,
  applyTouchDown,
  applyTouchMove,
  applyTouchUp,
  createTouchInputState,
  mapTouchSteerOffset,
  stepTouchInput,
  toTouchDriveInput,
} from "./touch-input";

describe("touch-input", () => {
  it("starts completely hidden and neutral", () => {
    const state = createTouchInputState();
    expect(state.visible).toBe(false);
    expect(state.idleSecs).toBe(0);
    expect(state.activePointers.size).toBe(0);
    expect(toTouchDriveInput(state)).toEqual({
      steering: 0,
      gas: false,
      brakeReverse: false,
      cameraToggle: false,
      horn: false,
    });
  });

  it("maps steering drag offset with deadzone and clamps to [-1, 1]", () => {
    expect(mapTouchSteerOffset(0)).toBe(0);
    expect(mapTouchSteerOffset(4)).toBe(0);
    expect(mapTouchSteerOffset(-4)).toBe(0);
    expect(mapTouchSteerOffset(TOUCH_STEER_FULL_LOCK_PX)).toBe(1);
    expect(mapTouchSteerOffset(-TOUCH_STEER_FULL_LOCK_PX)).toBe(-1);
    expect(mapTouchSteerOffset(TOUCH_STEER_FULL_LOCK_PX * 3)).toBe(1);
    expect(mapTouchSteerOffset(-TOUCH_STEER_FULL_LOCK_PX * 3)).toBe(-1);

    const mid = mapTouchSteerOffset(TOUCH_STEER_FULL_LOCK_PX * 0.53);
    expect(mid).toBeCloseTo(0.5, 4);
  });

  it("supports simultaneous multi-touch steering, gas, brake/reverse, and horn", () => {
    let state = createTouchInputState();
    state = applyTouchDown(state, 1, "steer", 100);
    expect(state.visible).toBe(true);

    state = applyTouchMove(state, 1, 175);
    state = applyTouchDown(state, 2, "gas", 600);
    state = applyTouchDown(state, 3, "horn", 580);

    expect(toTouchDriveInput(state)).toEqual({
      steering: 1,
      gas: true,
      brakeReverse: false,
      cameraToggle: false,
      horn: true,
    });

    // Second finger on the left steering zone does not steal steering control.
    state = applyTouchDown(state, 4, "steer", 200);
    state = applyTouchMove(state, 4, 50);
    expect(state.steering).toBe(1);

    // Releasing the extra finger keeps steering and gas intact.
    state = applyTouchUp(state, 4);
    expect(state.steering).toBe(1);
    expect(toTouchDriveInput(state).gas).toBe(true);

    // Press brake while releasing gas and horn.
    state = applyTouchUp(state, 2);
    state = applyTouchUp(state, 3);
    state = applyTouchDown(state, 5, "brakeReverse", 540);
    expect(toTouchDriveInput(state)).toEqual({
      steering: 1,
      gas: false,
      brakeReverse: true,
      cameraToggle: false,
      horn: false,
    });
  });

  it("keeps controls visible while touched and fades after TOUCH_FADE_DELAY_SECS of idle", () => {
    let state = createTouchInputState();
    state = applyTouchDown(state, 1, "zone", 500);
    expect(state.visible).toBe(true);

    // Even after a long time, an active touch keeps controls visible.
    const held = stepTouchInput(state, 10);
    expect(held.state.visible).toBe(true);
    expect(held.state.idleSecs).toBe(0);

    // Release finger and verify fade timing.
    state = applyTouchUp(held.state, 1);
    const almostFaded = stepTouchInput(state, TOUCH_FADE_DELAY_SECS - 0.1);
    expect(almostFaded.state.visible).toBe(true);
    expect(almostFaded.state.idleSecs).toBeCloseTo(TOUCH_FADE_DELAY_SECS - 0.1, 4);

    // Touching again resets the idle timer.
    state = applyTouchDown(almostFaded.state, 2, "gas", 620);
    expect(state.visible).toBe(true);
    expect(state.idleSecs).toBe(0);

    state = applyTouchUp(state, 2);
    const faded = stepTouchInput(state, TOUCH_FADE_DELAY_SECS);
    expect(faded.state.visible).toBe(false);
    expect(faded.state.idleSecs).toBe(TOUCH_FADE_DELAY_SECS);
  });

  it("smoothly returns steering to center when the steering thumb releases", () => {
    let state = createTouchInputState();
    state = applyTouchDown(state, 1, "steer", 100);
    state = applyTouchMove(state, 1, 175);
    expect(state.steering).toBe(1);

    state = applyTouchUp(state, 1);
    const partial = stepTouchInput(state, 0.05);
    expect(partial.input.steering).toBeCloseTo(
      1 - DEFAULT_TOUCH_INPUT_CONFIG.steerReturnPerSec * 0.05,
      4,
    );
    expect(partial.input.steering).toBeGreaterThan(0);

    const centered = stepTouchInput(partial.state, 0.5);
    expect(centered.input.steering).toBe(0);
  });

  it("handles bad inputs, unknown pointers, and invalid config values safely", () => {
    const initial = createTouchInputState();
    expect(applyTouchDown(initial, Number.NaN, "gas", 0)).toBe(initial);
    expect(applyTouchMove(initial, 99, 200)).toBe(initial);
    expect(applyTouchUp(initial, 99)).toBe(initial);

    expect(mapTouchSteerOffset(Number.NaN)).toBe(0);
    expect(mapTouchSteerOffset(Number.POSITIVE_INFINITY)).toBe(0);
    expect(
      mapTouchSteerOffset(75, {
        fadeDelaySecs: -1,
        steerFullLockPx: 0,
        steerDeadzone: 2,
        steerReturnPerSec: -5,
      }),
    ).toBe(1);

    const steppedBadDt = stepTouchInput(
      applyTouchUp(applyTouchDown(initial, 1, "zone", 10), 1),
      Number.NaN,
    );
    expect(steppedBadDt.state.visible).toBe(true);
    expect(steppedBadDt.state.idleSecs).toBe(0);

    const negativeDt = stepTouchInput(steppedBadDt.state, -5);
    expect(negativeDt.state.idleSecs).toBe(0);
    expect(negativeDt.state.visible).toBe(true);

    const badSteeringState = {
      ...applyTouchDown(initial, 1, "steer", Number.NaN),
      steering: Number.NaN,
    };
    expect(toTouchDriveInput(badSteeringState).steering).toBe(0);
  });
});
