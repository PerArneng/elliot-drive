import { describe, expect, it } from "vitest";
import { INITIAL_DRIVE_SNAPSHOT, type DriveSnapshot } from "../types/drive";
import {
  IDLE_RPM,
  MAX_REVERSE_RPM,
  MAX_RPM,
  createEngineAudioState,
  stepEngineAudio,
  type EngineAudioParams,
  type EngineAudioState,
} from "./engine-audio";

function makeSnapshot(overrides: Partial<DriveSnapshot>): DriveSnapshot {
  return { ...INITIAL_DRIVE_SNAPSHOT, ...overrides };
}

function advance(
  initial: EngineAudioState,
  snapshot: DriveSnapshot,
  totalSecs: number,
  stepSecs = 1 / 60,
): { state: EngineAudioState; params: EngineAudioParams } {
  let state = initial;
  let params = stepEngineAudio(state, snapshot, 0).params;
  const steps = Math.max(1, Math.round(totalSecs / stepSecs));
  for (let i = 0; i < steps; i++) {
    const result = stepEngineAudio(state, snapshot, stepSecs);
    state = result.state;
    params = result.params;
  }
  return { state, params };
}

describe("engine-audio", () => {
  it("settles at a warm, low, deeply muffled idle when stopped", () => {
    const initial = createEngineAudioState();
    const { state, params } = advance(initial, makeSnapshot({ gear: "stopped" }), 0.5);

    expect(state.rpm).toBeCloseTo(IDLE_RPM, 1);
    expect(state.gearIndex).toBe(1);
    expect(params.baseFreqHz).toBeCloseTo(36, 1);
    expect(params.harmonicFreqHz).toBeCloseTo(36 * 2.5, 1);
    expect(params.filterCutoffHz).toBeCloseTo(150, 1); // cockpit idle
    expect(params.engineGain).toBeCloseTo(0.14, 2);
    expect(params.roadGain).toBe(0);
  });

  it("raises RPM, cutoff, gain, and road noise smoothly under throttle in Drive", () => {
    const idle = stepEngineAudio(
      createEngineAudioState(),
      makeSnapshot({ gear: "stopped", cameraMode: "third-person" }),
      0.016,
    ).params;

    const fullGas = advance(
      createEngineAudioState(),
      makeSnapshot({
        gear: "drive",
        speedMps: 20,
        throttle: 1,
        cameraMode: "third-person",
      }),
      1.2,
    ).params;

    expect(fullGas.rpm).toBeGreaterThan(idle.rpm + 1500);
    expect(fullGas.rpm).toBeLessThanOrEqual(MAX_RPM);
    expect(fullGas.baseFreqHz).toBeGreaterThan(idle.baseFreqHz);
    expect(fullGas.baseFreqHz).toBeLessThanOrEqual(110);
    expect(fullGas.filterCutoffHz).toBeGreaterThan(420);
    expect(fullGas.filterCutoffHz).toBeLessThanOrEqual(560);
    expect(fullGas.engineGain).toBeGreaterThan(idle.engineGain);
    expect(fullGas.engineGain).toBeLessThanOrEqual(0.34);
    expect(fullGas.roadGain).toBeGreaterThan(0.05);
    expect(fullGas.roadGain).toBeLessThanOrEqual(0.08);
  });

  it("keeps cockpit ~25% more muffled than third-person view", () => {
    const snapBase = makeSnapshot({
      gear: "drive",
      speedMps: 14,
      throttle: 0.7,
    });
    const baseState = advance(createEngineAudioState(), snapBase, 0.8).state;

    const cockpit = stepEngineAudio(
      baseState,
      { ...snapBase, cameraMode: "cockpit" },
      0,
    ).params;
    const thirdPerson = stepEngineAudio(
      baseState,
      { ...snapBase, cameraMode: "third-person" },
      0,
    ).params;

    expect(cockpit.filterCutoffHz).toBeCloseTo(thirdPerson.filterCutoffHz * 0.75, 1);
    expect(cockpit.baseFreqHz).toBeCloseTo(thirdPerson.baseFreqHz, 3);
  });

  it("performs virtual automatic upshifts that drop RPM naturally", () => {
    let state = createEngineAudioState();
    const peakBeforeShift = advance(
      state,
      makeSnapshot({ gear: "drive", speedMps: 5.8, throttle: 1 }),
      0.9,
    );
    expect(peakBeforeShift.state.gearIndex).toBe(1);

    // Cross 1->2 upshift speed threshold (6.0 m/s) and settle briefly.
    state = peakBeforeShift.state;
    const afterShift = advance(
      state,
      makeSnapshot({ gear: "drive", speedMps: 6.3, throttle: 1 }),
      0.45,
    );
    expect(afterShift.state.gearIndex).toBe(2);
    expect(afterShift.params.rpm).toBeLessThan(peakBeforeShift.params.rpm - 300);
  });

  it("keeps reverse RPM gentle and settles back to idle when stopped", () => {
    const reversing = advance(
      createEngineAudioState(),
      makeSnapshot({ gear: "reverse", speedMps: -7.5, throttle: 1 }),
      1.0,
    );
    expect(reversing.state.rpm).toBeGreaterThan(IDLE_RPM + 800);
    expect(reversing.state.rpm).toBeLessThanOrEqual(MAX_REVERSE_RPM);
    expect(reversing.params.roadGain).toBeGreaterThan(0);

    const settled = advance(
      reversing.state,
      makeSnapshot({ gear: "stopped", speedMps: 0, throttle: 0 }),
      1.5,
    );
    expect(settled.state.rpm).toBeLessThan(IDLE_RPM + 20);
    expect(settled.params.roadGain).toBe(0);
  });

  it("handles zero, negative, NaN, and huge dt values safely", () => {
    const state = createEngineAudioState();
    const goodSnap = makeSnapshot({ gear: "drive", speedMps: 10, throttle: 0.8 });

    const zeroDt = stepEngineAudio(state, goodSnap, 0);
    expect(zeroDt.state.rpm).toBe(state.rpm);

    const negDt = stepEngineAudio(state, goodSnap, -5);
    expect(negDt.state.rpm).toBe(state.rpm);

    const nanDt = stepEngineAudio(state, goodSnap, Number.NaN);
    expect(Number.isFinite(nanDt.params.filterCutoffHz)).toBe(true);
    expect(nanDt.state.rpm).toBe(state.rpm);

    const hugeDt = stepEngineAudio(state, goodSnap, 999);
    expect(Number.isFinite(hugeDt.state.rpm)).toBe(true);
    expect(hugeDt.state.rpm).toBeLessThanOrEqual(MAX_RPM);

    const corruptedState: EngineAudioState = {
      rpm: Number.NaN,
      load: Number.POSITIVE_INFINITY,
      gearIndex: Number.NaN,
      shiftTimerSecs: -10,
      shiftCooldownSecs: Number.NaN,
    };
    const corruptedSnap = makeSnapshot({
      speedMps: Number.NaN,
      throttle: Number.NEGATIVE_INFINITY,
      gear: "drive",
    });
    const recovered = stepEngineAudio(corruptedState, corruptedSnap, 0.016);
    expect(Number.isFinite(recovered.state.rpm)).toBe(true);
    expect(Number.isFinite(recovered.params.baseFreqHz)).toBe(true);
    expect(Number.isFinite(recovered.params.filterCutoffHz)).toBe(true);
    expect(Number.isFinite(recovered.params.engineGain)).toBe(true);
    expect(Number.isFinite(recovered.params.roadGain)).toBe(true);
    expect(Number.isFinite(recovered.params.grassGain)).toBe(true);
    expect(Number.isFinite(recovered.params.grassCutoffHz)).toBe(true);
    expect(recovered.state.gearIndex).toBe(1);
  });

  it("emits zero grass noise on asphalt and scaled crunchy turf noise when moving on grass", () => {
    const initial = createEngineAudioState();

    // On outer ring road asphalt at speed.
    const asphalt = stepEngineAudio(
      initial,
      makeSnapshot({ x: 65, z: 0, gear: "drive", speedMps: 14, throttle: 0.6 }),
      0.016,
    ).params;
    expect(asphalt.grassGain).toBe(0);
    expect(asphalt.grassCutoffHz).toBeGreaterThanOrEqual(240);
    expect(asphalt.grassCutoffHz).toBeLessThanOrEqual(620);

    // On commercial plaza parking lot asphalt at speed.
    const plaza = stepEngineAudio(
      initial,
      makeSnapshot({ x: 85, z: 10, gear: "drive", speedMps: 8, throttle: 0.4 }),
      0.016,
    ).params;
    expect(plaza.grassGain).toBe(0);

    // Stopped on grass meadow.
    const grassStopped = stepEngineAudio(
      initial,
      makeSnapshot({ x: 35, z: 35, gear: "stopped", speedMps: 0, throttle: 0 }),
      0.016,
    ).params;
    expect(grassStopped.grassGain).toBe(0);

    // Moving slowly vs quickly on grass meadow.
    const grassSlow = stepEngineAudio(
      initial,
      makeSnapshot({ x: 35, z: 35, gear: "drive", speedMps: 4, throttle: 0.3 }),
      0.016,
    ).params;
    const grassFast = stepEngineAudio(
      initial,
      makeSnapshot({ x: 35, z: 35, gear: "drive", speedMps: 18, throttle: 0.8 }),
      0.016,
    ).params;

    expect(grassSlow.grassGain).toBeGreaterThanOrEqual(0.04);
    expect(grassSlow.grassGain).toBeLessThanOrEqual(0.28);
    expect(grassFast.grassGain).toBeGreaterThan(grassSlow.grassGain);
    expect(grassFast.grassGain).toBeLessThanOrEqual(0.28);
    expect(grassFast.grassCutoffHz).toBeGreaterThan(grassSlow.grassCutoffHz);
    expect(grassFast.grassCutoffHz).toBeLessThanOrEqual(620);
  });
});
