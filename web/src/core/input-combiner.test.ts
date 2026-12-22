import { describe, expect, it } from "vitest";
import {
  combineInputs,
  createInputCombinerState,
  queueCameraToggle,
} from "./input-combiner";

describe("input-combiner", () => {
  it("prioritizes steering WebHID > Gamepad > Touch > Keyboard and falls back when higher source is centered", () => {
    const state = createInputCombinerState();

    const webhidWins = combineInputs(state, {
      webhid: { steering: 0.4, gas: false, brakeReverse: false, cameraToggle: false },
      gamepad: { steering: -0.7, gas: false, brakeReverse: false, cameraToggle: false },
      touch: { steering: 0.5, gas: false, brakeReverse: false, cameraToggle: false },
      keyboard: { steering: -1, gas: false, brakeReverse: false, cameraToggle: false },
    });
    expect(webhidWins.input.steering).toBe(0.4);

    const gamepadWins = combineInputs(state, {
      webhid: { steering: 0, gas: false, brakeReverse: false, cameraToggle: false },
      gamepad: { steering: -0.6, gas: false, brakeReverse: false, cameraToggle: false },
      touch: { steering: 0.5, gas: false, brakeReverse: false, cameraToggle: false },
      keyboard: { steering: 0.9, gas: false, brakeReverse: false, cameraToggle: false },
    });
    expect(gamepadWins.input.steering).toBe(-0.6);

    const touchWins = combineInputs(state, {
      webhid: { steering: 0, gas: false, brakeReverse: false, cameraToggle: false },
      gamepad: { steering: 0, gas: false, brakeReverse: false, cameraToggle: false },
      touch: { steering: 0.5, gas: false, brakeReverse: false, cameraToggle: false },
      keyboard: { steering: 0.9, gas: false, brakeReverse: false, cameraToggle: false },
    });
    expect(touchWins.input.steering).toBe(0.5);

    const keyboardWins = combineInputs(state, {
      webhid: { steering: 0, gas: false, brakeReverse: false, cameraToggle: false },
      gamepad: { steering: 0, gas: false, brakeReverse: false, cameraToggle: false },
      touch: { steering: 0, gas: false, brakeReverse: false, cameraToggle: false },
      keyboard: { steering: 0.8, gas: false, brakeReverse: false, cameraToggle: false },
    });
    expect(keyboardWins.input.steering).toBe(0.8);
  });

  it("OR-combines digital paddles, camera toggle, and horn across sources including touch", () => {
    const result = combineInputs(createInputCombinerState(), {
      webhid: { steering: 0, gas: true, brakeReverse: false, cameraToggle: false, horn: false },
      gamepad: null,
      touch: { steering: 0, gas: false, brakeReverse: false, cameraToggle: true, horn: true },
      keyboard: { steering: 0, gas: false, brakeReverse: true, cameraToggle: false, horn: false },
    });
    expect(result.input.gas).toBe(true);
    expect(result.input.brakeReverse).toBe(true);
    expect(result.input.cameraToggle).toBe(true);
    expect(result.input.horn).toBe(true);

    // Held horn stays active on subsequent frames across any source.
    const fromWebhid = combineInputs(result.state, {
      webhid: { steering: 0, gas: false, brakeReverse: false, cameraToggle: false, horn: true },
    });
    expect(fromWebhid.input.horn).toBe(true);

    const fromGamepad = combineInputs(fromWebhid.state, {
      gamepad: { steering: 0, gas: false, brakeReverse: false, cameraToggle: false, horn: true },
    });
    expect(fromGamepad.input.horn).toBe(true);

    const fromTouchGasBrake = combineInputs(fromGamepad.state, {
      touch: { steering: 0, gas: true, brakeReverse: true, cameraToggle: false, horn: false },
    });
    expect(fromTouchGasBrake.input.gas).toBe(true);
    expect(fromTouchGasBrake.input.brakeReverse).toBe(true);
  });

  it("emits rising-edge cameraToggle once per press without flickering while held", () => {
    let state = createInputCombinerState();

    // First frame pressed: triggers once.
    const f1 = combineInputs(state, {
      webhid: { steering: 0, gas: false, brakeReverse: false, cameraToggle: true },
    });
    state = f1.state;
    expect(f1.input.cameraToggle).toBe(true);

    // Held on second frame: suppressed.
    const f2 = combineInputs(state, {
      webhid: { steering: 0, gas: false, brakeReverse: false, cameraToggle: true },
      keyboard: { steering: 0, gas: false, brakeReverse: false, cameraToggle: true },
    });
    state = f2.state;
    expect(f2.input.cameraToggle).toBe(false);

    // Released on third frame: still false.
    const f3 = combineInputs(state, {
      webhid: { steering: 0, gas: false, brakeReverse: false, cameraToggle: false },
      keyboard: { steering: 0, gas: false, brakeReverse: false, cameraToggle: false },
    });
    state = f3.state;
    expect(f3.input.cameraToggle).toBe(false);

    // Pressed again: triggers again.
    const f4 = combineInputs(state, {
      keyboard: { steering: 0, gas: false, brakeReverse: false, cameraToggle: true },
    });
    expect(f4.input.cameraToggle).toBe(true);
  });

  it("supports programmatic camera toggle even while physical button is held", () => {
    let state = createInputCombinerState();
    const held = combineInputs(state, {
      webhid: { steering: 0, gas: false, brakeReverse: false, cameraToggle: true },
    });
    state = queueCameraToggle(held.state);

    const triggered = combineInputs(state, {
      webhid: { steering: 0, gas: false, brakeReverse: false, cameraToggle: true },
    });
    expect(triggered.input.cameraToggle).toBe(true);

    const next = combineInputs(triggered.state, {
      webhid: { steering: 0, gas: false, brakeReverse: false, cameraToggle: true },
    });
    expect(next.input.cameraToggle).toBe(false);
  });

  it("handles missing sources, NaN steering, and out-of-range steering safely", () => {
    const empty = combineInputs(createInputCombinerState(), {});
    expect(empty.input).toEqual({
      steering: 0,
      gas: false,
      brakeReverse: false,
      cameraToggle: false,
      horn: false,
    });

    const badSteer = combineInputs(createInputCombinerState(), {
      webhid: { steering: Number.NaN, gas: false, brakeReverse: false, cameraToggle: false },
      gamepad: { steering: 4, gas: false, brakeReverse: false, cameraToggle: false },
    });
    expect(badSteer.input.steering).toBe(1);

    const badTouchSteer = combineInputs(createInputCombinerState(), {
      touch: { steering: -5, gas: false, brakeReverse: false, cameraToggle: false },
    });
    expect(badTouchSteer.input.steering).toBe(-1);
  });
});
