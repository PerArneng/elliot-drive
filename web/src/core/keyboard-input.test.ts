import { describe, expect, it } from "vitest";
import {
  DEFAULT_KEYBOARD_RAMP_CONFIG,
  applyKeyDown,
  applyKeyUp,
  createKeyboardState,
  isDrivingKeyCode,
  resetKeyboardState,
  stepKeyboardInput,
} from "./keyboard-input";

describe("keyboard-input", () => {
  it("recognizes all driving key codes and ignores unrelated keys", () => {
    for (const code of [
      "ArrowLeft",
      "KeyA",
      "ArrowRight",
      "KeyD",
      "ArrowUp",
      "KeyW",
      "ArrowDown",
      "KeyS",
      "KeyC",
      "KeyV",
      "KeyH",
      "Space",
    ]) {
      expect(isDrivingKeyCode(code)).toBe(true);
    }
    expect(isDrivingKeyCode("Escape")).toBe(false);
  });

  it("ramps steering smoothly left/right and returns to center when released", () => {
    let state = createKeyboardState();
    state = applyKeyDown(state, "ArrowRight");

    const step1 = stepKeyboardInput(state, 0.1, DEFAULT_KEYBOARD_RAMP_CONFIG);
    expect(step1.input.steering).toBeCloseTo(0.35, 5);

    const step2 = stepKeyboardInput(step1.state, 0.1, DEFAULT_KEYBOARD_RAMP_CONFIG);
    expect(step2.input.steering).toBeCloseTo(0.7, 5);

    const step3 = stepKeyboardInput(step2.state, 0.1, DEFAULT_KEYBOARD_RAMP_CONFIG);
    expect(step3.input.steering).toBe(1);

    // Direction reversal ramps faster than initial steer-in.
    const reversed = applyKeyDown(applyKeyUp(step3.state, "ArrowRight"), "KeyA");
    const flipStep = stepKeyboardInput(reversed, 0.1, DEFAULT_KEYBOARD_RAMP_CONFIG);
    expect(flipStep.input.steering).toBeCloseTo(0.3, 5);

    // Releasing ramps back toward zero.
    const released = applyKeyUp(flipStep.state, "KeyA");
    const centerStep = stepKeyboardInput(released, 0.1, DEFAULT_KEYBOARD_RAMP_CONFIG);
    expect(centerStep.input.steering).toBe(0);
  });

  it("cancels opposing steer keys cleanly and maps gas/brake/camera keys", () => {
    let state = createKeyboardState();
    state = applyKeyDown(state, "KeyA");
    state = applyKeyDown(state, "KeyD");
    state = applyKeyDown(state, "KeyW");
    state = applyKeyDown(state, "ArrowDown");
    state = applyKeyDown(state, "KeyC");

    const stepped = stepKeyboardInput(state, 0.05);
    expect(stepped.input).toEqual({
      steering: 0,
      gas: true,
      brakeReverse: true,
      cameraToggle: true,
      horn: false,
    });

    const swappedCamera = applyKeyDown(applyKeyUp(stepped.state, "KeyC"), "KeyV");
    expect(stepKeyboardInput(swappedCamera, 0.016).input.cameraToggle).toBe(true);

    // Holding a camera key only emits once until released and pressed again.
    const heldStep = stepKeyboardInput(
      stepKeyboardInput(swappedCamera, 0.016).state,
      0.016,
    );
    expect(heldStep.input.cameraToggle).toBe(false);

    // Fast tap (keydown + keyup before stepping) still emits once.
    const tapped = applyKeyUp(applyKeyDown(heldStep.state, "KeyC"), "KeyC");
    const tapStep1 = stepKeyboardInput(tapped, 0.016);
    expect(tapStep1.input.cameraToggle).toBe(true);
    expect(stepKeyboardInput(tapStep1.state, 0.016).input.cameraToggle).toBe(false);
  });

  it("maps KeyH and Space to held horn input", () => {
    let state = applyKeyDown(createKeyboardState(), "KeyH");
    const first = stepKeyboardInput(state, 0.016);
    expect(first.input.horn).toBe(true);
    const held = stepKeyboardInput(first.state, 0.016);
    expect(held.input.horn).toBe(true);

    state = applyKeyUp(held.state, "KeyH");
    expect(stepKeyboardInput(state, 0.016).input.horn).toBe(false);

    state = applyKeyDown(state, "Space");
    expect(stepKeyboardInput(state, 0.016).input.horn).toBe(true);
    state = applyKeyUp(state, "Space");
    expect(stepKeyboardInput(state, 0.016).input.horn).toBe(false);
  });

  it("ignores unknown keys, handles bad dt values, and clears on reset", () => {
    const initial = createKeyboardState();
    expect(applyKeyDown(initial, "KeyQ")).toBe(initial);
    expect(applyKeyUp(initial, "KeyW")).toBe(initial);

    let state = applyKeyDown(initial, "ArrowLeft");
    const nanDt = stepKeyboardInput(state, Number.NaN);
    expect(nanDt.input.steering).toBe(0);

    const negDt = stepKeyboardInput(state, -1);
    expect(negDt.input.steering).toBe(0);

    // Huge dt is clamped to 0.1s so tab switches do not snap steering.
    const hugeDt = stepKeyboardInput(state, 10);
    expect(hugeDt.input.steering).toBeCloseTo(-0.35, 5);

    state = resetKeyboardState();
    expect(stepKeyboardInput(state, 0.05).input).toEqual({
      steering: 0,
      gas: false,
      brakeReverse: false,
      cameraToggle: false,
      horn: false,
    });
  });
});
