import {
  BOUNDARY_MARGIN,
  DEFAULT_PHYSICS_CONFIG,
  LocalSimulationEngine,
  computeRoadProgress,
  decodeSnapshot,
  decodeWorldLayout,
  sanitizeDt,
  type SimulationEngine,
} from "../core";
import { TrafficSimulation, type PlayerCollisionState } from "../core/traffic";
import {
  INITIAL_DRIVE_SNAPSHOT,
  type DriveInput,
  type DriveSnapshot,
  type WorldLayout,
} from "../types/drive";

const BUMP_OFFSET_MIN_SPEED_MPS = 0.25;
const BUMP_OFFSET_DECAY_PER_MPS = 0.25;
const BUMP_OFFSET_MAX_DECAY_RATE = 2.5;
const BUMP_OFFSET_EPS_M = 1e-3;

export interface WasmEngineExports {
  readonly memory: WebAssembly.Memory;
  readonly engine_init: () => void;
  readonly engine_step: (
    steering: number,
    gas: number,
    brakeReverse: number,
    cameraToggle: number,
    dtSecs: number,
  ) => void;
  readonly engine_snapshot_ptr: () => number;
  readonly engine_snapshot_len: () => number;
  readonly engine_world_ptr: () => number;
  readonly engine_world_len: () => number;
}

function isWasmEngineExports(
  raw: WebAssembly.Exports,
): raw is WebAssembly.Exports & WasmEngineExports {
  return (
    raw.memory instanceof WebAssembly.Memory &&
    typeof raw.engine_init === "function" &&
    typeof raw.engine_step === "function" &&
    typeof raw.engine_snapshot_ptr === "function" &&
    typeof raw.engine_snapshot_len === "function" &&
    typeof raw.engine_world_ptr === "function" &&
    typeof raw.engine_world_len === "function"
  );
}

function readF32Slice(
  memory: WebAssembly.Memory,
  ptr: number,
  len: number,
): Float32Array | null {
  if (
    !Number.isInteger(ptr) ||
    !Number.isInteger(len) ||
    ptr <= 0 ||
    len <= 0
  ) {
    return null;
  }
  const byteLength = len * Float32Array.BYTES_PER_ELEMENT;
  if (ptr + byteLength > memory.buffer.byteLength) {
    return null;
  }
  return new Float32Array(memory.buffer.slice(ptr, ptr + byteLength));
}

export class WasmSimulationEngine implements SimulationEngine {
  private readonly exports: WasmEngineExports;
  private readonly layout: WorldLayout;
  private readonly traffic = new TrafficSimulation();
  private lastRawSnapshot: DriveSnapshot;
  private lastSnapshot: DriveSnapshot;
  private bumpOffsetX = 0;
  private bumpOffsetZ = 0;

  constructor(exports: WasmEngineExports) {
    this.exports = exports;
    this.exports.engine_init();

    const worldBuf = readF32Slice(
      this.exports.memory,
      this.exports.engine_world_ptr(),
      this.exports.engine_world_len(),
    );
    const layout = worldBuf ? decodeWorldLayout(worldBuf) : null;
    if (layout === null) {
      throw new Error("Invalid world layout returned by Wasm engine.");
    }
    this.layout = layout;

    const snapBuf = readF32Slice(
      this.exports.memory,
      this.exports.engine_snapshot_ptr(),
      this.exports.engine_snapshot_len(),
    );
    const initialRaw =
      (snapBuf ? decodeSnapshot(snapBuf) : null) ?? INITIAL_DRIVE_SNAPSHOT;
    this.lastRawSnapshot = initialRaw;
    this.lastSnapshot = {
      ...initialRaw,
      playerHonking: false,
      trafficTimeSecs: this.traffic.cycleTimeSecs(),
      traffic: this.traffic.snapshot(),
      trafficHonks: [],
    };
  }

  step(input: DriveInput, dtSecs: number): DriveSnapshot {
    this.exports.engine_step(
      input.steering,
      input.gas ? 1 : 0,
      input.brakeReverse ? 1 : 0,
      input.cameraToggle ? 1 : 0,
      dtSecs,
    );

    const snapBuf = readF32Slice(
      this.exports.memory,
      this.exports.engine_snapshot_ptr(),
      this.exports.engine_snapshot_len(),
    );
    const decoded = snapBuf ? decodeSnapshot(snapBuf) : null;
    if (decoded !== null) {
      this.lastRawSnapshot = decoded;
    }

    const base = this.lastRawSnapshot;
    const clampedDt = sanitizeDt(dtSecs, DEFAULT_PHYSICS_CONFIG.maxFrameDt);
    const playerState: PlayerCollisionState = {
      x: base.x + this.bumpOffsetX,
      z: base.z + this.bumpOffsetZ,
      headingRad: base.headingRad,
      speedMps: base.speedMps,
    };

    const trafficResult = this.traffic.step(clampedDt, playerState);

    if (trafficResult.collided) {
      const maxRadius = Math.max(
        this.layout.worldRadius - BOUNDARY_MARGIN,
        this.layout.roadRadius + this.layout.roadWidth,
      );
      const dist = Math.hypot(playerState.x, playerState.z);
      if (dist > maxRadius) {
        const scale = maxRadius / dist;
        playerState.x *= scale;
        playerState.z *= scale;
      }
      this.bumpOffsetX = playerState.x - base.x;
      this.bumpOffsetZ = playerState.z - base.z;
    } else if (
      clampedDt > 0 &&
      (this.bumpOffsetX !== 0 || this.bumpOffsetZ !== 0) &&
      Math.abs(base.speedMps) > BUMP_OFFSET_MIN_SPEED_MPS
    ) {
      const decayRate = Math.min(
        BUMP_OFFSET_MAX_DECAY_RATE,
        Math.abs(base.speedMps) * BUMP_OFFSET_DECAY_PER_MPS,
      );
      const decay = Math.exp(-decayRate * clampedDt);
      this.bumpOffsetX *= decay;
      this.bumpOffsetZ *= decay;
      if (Math.hypot(this.bumpOffsetX, this.bumpOffsetZ) < BUMP_OFFSET_EPS_M) {
        this.bumpOffsetX = 0;
        this.bumpOffsetZ = 0;
      }
      playerState.x = base.x + this.bumpOffsetX;
      playerState.z = base.z + this.bumpOffsetZ;
    }

    this.lastSnapshot = {
      ...base,
      x: playerState.x,
      z: playerState.z,
      headingRad: playerState.headingRad,
      speedMps: playerState.speedMps,
      roadProgress:
        this.bumpOffsetX !== 0 || this.bumpOffsetZ !== 0
          ? computeRoadProgress(playerState.x, playerState.z)
          : base.roadProgress,
      playerHonking: input.horn === true,
      trafficTimeSecs: this.traffic.cycleTimeSecs(),
      traffic: this.traffic.snapshot(),
      trafficHonks: trafficResult.honks,
    };
    return this.lastSnapshot;
  }

  worldLayout(): WorldLayout {
    return this.layout;
  }
}

export interface CreateSimulationEngineOptions {
  readonly fetchFn?: typeof fetch;
}

/**
 * Attempts to fetch and instantiate the Rust/Wasm driving engine.
 * Falls back cleanly to {@link LocalSimulationEngine} when `/elliot_wasm.wasm`
 * is missing, unreachable, or fails to compile/validate.
 */
export async function createSimulationEngine(
  wasmUrl = "/elliot_wasm.wasm",
  options: CreateSimulationEngineOptions = {},
): Promise<SimulationEngine> {
  const fetchFn = options.fetchFn ?? globalThis.fetch;
  if (typeof fetchFn !== "function" || typeof WebAssembly === "undefined") {
    return new LocalSimulationEngine();
  }

  try {
    const response = await fetchFn(wasmUrl);
    if (!response.ok) {
      return new LocalSimulationEngine();
    }
    const bytes = await response.arrayBuffer();
    const { instance } = await WebAssembly.instantiate(bytes, {});
    if (!isWasmEngineExports(instance.exports)) {
      return new LocalSimulationEngine();
    }
    return new WasmSimulationEngine(instance.exports);
  } catch {
    return new LocalSimulationEngine();
  }
}
