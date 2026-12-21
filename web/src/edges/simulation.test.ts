import { describe, expect, it } from "vitest";
import { LocalSimulationEngine } from "../core";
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

function createFakeWasmExports(): {
  exports: WasmEngineExports;
  calls: Array<readonly [number, number, number, number, number]>;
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

  const view = new Float32Array(memory.buffer);
  view.set(worldFloats, worldPtr / 4);
  snapshotFloats[0] = 65;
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
      mem[snapshotPtr / 4 + 0] = 65;
      mem[snapshotPtr / 4 + 1] = -2.5;
      mem[snapshotPtr / 4 + 3] = 8.0;
      mem[snapshotPtr / 4 + 5] = gas ? 0.5 : 0.0;
      mem[snapshotPtr / 4 + 7] = gas ? 1.0 : 0.0;
      mem[snapshotPtr / 4 + 8] = cameraToggle ? 1.0 : 0.0;
    },
    engine_snapshot_ptr: () => snapshotPtr,
    engine_snapshot_len: () => SNAPSHOT_F32_LEN,
    engine_world_ptr: () => worldPtr,
    engine_world_len: () => WORLD_HEADER_LEN + WORLD_OBSTACLE_STRIDE,
  };

  return { exports, calls };
}

describe("simulation edge", () => {
  it("wraps valid Wasm C-ABI exports and decodes world and snapshots", () => {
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
  });

  it("falls back to LocalSimulationEngine on 404, network error, or invalid Wasm bytes", async () => {
    const notFound = await createSimulationEngine("/missing.wasm", {
      fetchFn: async () => new Response(null, { status: 404 }),
    });
    expect(notFound).toBeInstanceOf(LocalSimulationEngine);
    expect(notFound.worldLayout().obstacles).toHaveLength(41);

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
