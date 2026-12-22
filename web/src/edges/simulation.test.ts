import { describe, expect, it } from "vitest";
import { LocalSimulationEngine } from "../core";
import { INITIAL_CYCLE_TIME_SECS, SIGNAL_CYCLE_SECS } from "../core/traffic";
import {
  SNAPSHOT_F32_LEN,
  WORLD_HEADER_LEN,
  WORLD_OBSTACLE_STRIDE,
} from "../types/drive";
import {
  WasmSimulationEngine,
  createSimulationEngine,
  type WasmEngineExports,
} from "./simulation";

interface FakePlayerPose {
  x: number;
  z: number;
  headingRad: number;
  speedMps: number;
}

function createFakeWasmExports(initialPose?: Partial<FakePlayerPose>): {
  exports: WasmEngineExports;
  calls: Array<readonly [number, number, number, number, number]>;
  pose: FakePlayerPose;
  setPose: (next: Partial<FakePlayerPose>) => void;
} {
  const memory = new WebAssembly.Memory({ initial: 1 });
  const worldPtr = 16;
  const worldFloats = new Float32Array([
    130, 65, 14, 1,
    10, -20, 2.5, 1,
  ]);
  const snapshotPtr = 128;
  const snapshotFloats = new Float32Array(SNAPSHOT_F32_LEN);
  const calls: Array<readonly [number, number, number, number, number]> = [];
  const pose: FakePlayerPose = {
    x: initialPose?.x ?? 65,
    z: initialPose?.z ?? 0,
    headingRad: initialPose?.headingRad ?? 0,
    speedMps: initialPose?.speedMps ?? 0,
  };
  let useDynamicPose = initialPose !== undefined;

  const view = new Float32Array(memory.buffer);
  view.set(worldFloats, worldPtr / 4);
  snapshotFloats[0] = pose.x;
  snapshotFloats[1] = pose.z;
  snapshotFloats[2] = pose.headingRad;
  snapshotFloats[3] = pose.speedMps;
  view.set(snapshotFloats, snapshotPtr / 4);

  const exports: WasmEngineExports = {
    memory,
    engine_init() {
      const mem = new Float32Array(memory.buffer);
      mem.set(worldFloats, worldPtr / 4);
      mem.set(snapshotFloats, snapshotPtr / 4);
    },
    engine_step(steering, gas, brakeReverse, cameraToggle, dtSecs) {
      calls.push([steering, gas, brakeReverse, cameraToggle, dtSecs]);
      const mem = new Float32Array(memory.buffer);
      if (useDynamicPose) {
        mem[snapshotPtr / 4 + 0] = pose.x;
        mem[snapshotPtr / 4 + 1] = pose.z;
        mem[snapshotPtr / 4 + 2] = pose.headingRad;
        mem[snapshotPtr / 4 + 3] = pose.speedMps;
      } else {
        mem[snapshotPtr / 4 + 0] = 65;
        mem[snapshotPtr / 4 + 1] = -2.5;
        mem[snapshotPtr / 4 + 3] = 8.0;
      }
      mem[snapshotPtr / 4 + 5] = gas ? 0.5 : 0.0;
      mem[snapshotPtr / 4 + 7] = gas ? 1.0 : 0.0;
      mem[snapshotPtr / 4 + 8] = cameraToggle ? 1.0 : 0.0;
    },
    engine_snapshot_ptr: () => snapshotPtr,
    engine_snapshot_len: () => SNAPSHOT_F32_LEN,
    engine_world_ptr: () => worldPtr,
    engine_world_len: () => WORLD_HEADER_LEN + WORLD_OBSTACLE_STRIDE,
  };

  return {
    exports,
    calls,
    pose,
    setPose(next) {
      useDynamicPose = true;
      Object.assign(pose, next);
    },
  };
}

describe("simulation edge", () => {
  it("wraps valid Wasm C-ABI exports and decodes world and snapshots with traffic", () => {
    const fake = createFakeWasmExports();
    const engine = new WasmSimulationEngine(fake.exports);

    const world = engine.worldLayout();
    expect(world.worldRadius).toBe(130);
    expect(world.roadRadius).toBe(65);
    expect(world.roadWidth).toBe(14);
    expect(world.obstacles).toEqual([{ x: 10, z: -20, radius: 2.5, kind: 1 }]);

    const snap = engine.step(
      { steering: 0.25, gas: true, brakeReverse: false, cameraToggle: true },
      1 / 60,
    );
    expect(fake.calls).toEqual([[0.25, 1, 0, 1, 1 / 60]]);
    expect(snap.x).toBe(65);
    expect(snap.z).toBe(-2.5);
    expect(snap.speedMps).toBe(8);
    expect(snap.throttle).toBe(0.5);
    expect(snap.gear).toBe("drive");
    expect(snap.cameraMode).toBe("third-person");
    expect(snap.playerHonking).toBe(false);
    expect(snap.traffic).toHaveLength(21);
    expect(snap.trafficTimeSecs).toBeCloseTo(INITIAL_CYCLE_TIME_SECS + 1 / 60, 5);
    expect(snap.trafficHonks).toEqual([]);
  });

  it("reports playerHonking and advances trafficTimeSecs with dt clamping", () => {
    const fake = createFakeWasmExports({ x: 65, z: 0, headingRad: 0, speedMps: 0 });
    const engine = new WasmSimulationEngine(fake.exports);

    const honkZeroDt = engine.step(
      { steering: 0, gas: false, brakeReverse: false, cameraToggle: false, horn: true },
      0,
    );
    expect(honkZeroDt.playerHonking).toBe(true);
    expect(honkZeroDt.traffic).toHaveLength(21);
    expect(honkZeroDt.trafficTimeSecs).toBeCloseTo(INITIAL_CYCLE_TIME_SECS, 5);
    expect(honkZeroDt.trafficHonks).toEqual([]);

    let snap = honkZeroDt;
    for (let i = 0; i < 60; i += 1) {
      snap = engine.step(
        { steering: 0, gas: false, brakeReverse: false, cameraToggle: false, horn: false },
        1 / 60,
      );
    }
    expect(snap.playerHonking).toBe(false);
    expect(snap.traffic).toHaveLength(21);
    expect(snap.trafficTimeSecs).toBeCloseTo(
      (INITIAL_CYCLE_TIME_SECS + 1.0) % SIGNAL_CYCLE_SECS,
      4,
    );

    const clamped = engine.step(
      { steering: 0, gas: false, brakeReverse: false, cameraToggle: false },
      5.0,
    );
    expect(clamped.trafficTimeSecs).toBeCloseTo(
      (INITIAL_CYCLE_TIME_SECS + 1.1) % SIGNAL_CYCLE_SECS,
      4,
    );
  });

  it("applies traffic collision pushback, emits honk events, and decays offset when driving away", () => {
    const fake = createFakeWasmExports({ x: 65, z: 0, headingRad: 0, speedMps: 0 });
    const engine = new WasmSimulationEngine(fake.exports);

    const initial = engine.step(
      { steering: 0, gas: false, brakeReverse: false, cameraToggle: false },
      0,
    );
    const targetCar = initial.traffic?.find((v) => v.id === 1);
    expect(targetCar).toBeDefined();

    // Place the Wasm player directly onto traffic car #1 moving toward it.
    fake.setPose({
      x: targetCar!.x,
      z: targetCar!.z,
      headingRad: targetCar!.headingRad,
      speedMps: 6.0,
    });
    const collidedSnap = engine.step(
      { steering: 0, gas: true, brakeReverse: false, cameraToggle: false },
      1 / 60,
    );

    expect(collidedSnap.trafficHonks).toEqual([{ id: 1, kind: "car" }]);
    const pushDist = Math.hypot(
      collidedSnap.x - targetCar!.x,
      collidedSnap.z - targetCar!.z,
    );
    expect(pushDist).toBeGreaterThan(0.5);

    // Step once at zero speed so multi-pass capsule separation settles completely.
    fake.setPose({
      x: targetCar!.x,
      z: targetCar!.z,
      headingRad: targetCar!.headingRad,
      speedMps: 0.0,
    });
    const settledSnap = engine.step(
      { steering: 0, gas: false, brakeReverse: false, cameraToggle: false },
      1 / 60,
    );
    const settledPushDist = Math.hypot(
      settledSnap.x - targetCar!.x,
      settledSnap.z - targetCar!.z,
    );
    expect(settledPushDist).toBeGreaterThanOrEqual(pushDist);

    // Remaining stopped holds the pushback offset steady so the player does not rubber-band back in.
    const stoppedSnap = engine.step(
      { steering: 0, gas: false, brakeReverse: false, cameraToggle: false },
      1 / 60,
    );
    expect(
      Math.hypot(stoppedSnap.x - targetCar!.x, stoppedSnap.z - targetCar!.z),
    ).toBeCloseTo(settledPushDist, 6);

    // Driving well away from the paused vehicle smoothly decays the bump offset toward zero.
    const farX = -65;
    const farZ = 0;
    fake.setPose({ x: farX, z: farZ, headingRad: 0, speedMps: 10.0 });
    let awaySnap = stoppedSnap;
    for (let i = 0; i < 60; i += 1) {
      awaySnap = engine.step(
        { steering: 0, gas: true, brakeReverse: false, cameraToggle: false },
        1 / 60,
      );
    }
    const remainingOffset = Math.hypot(awaySnap.x - farX, awaySnap.z - farZ);
    expect(remainingOffset).toBeLessThan(settledPushDist * 0.2);
  });

  it("falls back to LocalSimulationEngine on 404, network error, or invalid Wasm bytes", async () => {
    const notFound = await createSimulationEngine("/missing.wasm", {
      fetchFn: async () => new Response(null, { status: 404 }),
    });
    expect(notFound).toBeInstanceOf(LocalSimulationEngine);
    expect(notFound.worldLayout().obstacles).toHaveLength(42);

    const networkError = await createSimulationEngine("/missing.wasm", {
      fetchFn: async () => {
        throw new Error("offline");
      },
    });
    expect(networkError).toBeInstanceOf(LocalSimulationEngine);

    const badBytes = await createSimulationEngine("/bad.wasm", {
      fetchFn: async () =>
        new Response(new Uint8Array([0, 1, 2, 3]), { status: 200 }),
    });
    expect(badBytes).toBeInstanceOf(LocalSimulationEngine);
  });
});
