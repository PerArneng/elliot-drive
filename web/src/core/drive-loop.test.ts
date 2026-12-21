import { describe, expect, it } from "vitest";
import {
  NEUTRAL_DRIVE_INPUT,
  type DriveInput,
  type DriveSnapshot,
  type WheelConnectionStatus,
} from "../types/drive";
import { createDriveLoop, hudStateEqual, toHudState, type HudState } from "./drive-loop";
import type {
  Clock,
  EngineAudio,
  FrameCallback,
  FrameHandle,
  FrameScheduler,
  InputSource,
  WorldRenderer,
} from "./edges";
import { LocalSimulationEngine } from "./fallback-engine";

class ManualClock implements Clock {
  constructor(private currentMs = 0) {}

  nowMs(): number {
    return this.currentMs;
  }

  advance(ms: number): void {
    this.currentMs += ms;
  }

  set(ms: number): void {
    this.currentMs = ms;
  }
}

class FakeScheduler implements FrameScheduler {
  private nextHandle = 1;
  private readonly callbacks = new Map<FrameHandle, FrameCallback>();
  readonly cancelled: FrameHandle[] = [];

  requestFrame(callback: FrameCallback): FrameHandle {
    const handle = this.nextHandle++;
    this.callbacks.set(handle, callback);
    return handle;
  }

  cancelFrame(handle: FrameHandle): void {
    this.cancelled.push(handle);
    this.callbacks.delete(handle);
  }

  pendingCount(): number {
    return this.callbacks.size;
  }

  flushNext(timestampMs = 0): void {
    const first = this.callbacks.entries().next();
    if (first.done) {
      return;
    }
    const [handle, callback] = first.value;
    this.callbacks.delete(handle);
    callback(timestampMs);
  }
}

class FakeInput implements InputSource {
  currentInput: DriveInput = NEUTRAL_DRIVE_INPUT;
  wheelStatus: WheelConnectionStatus = "disconnected";
  private queuedToggle = false;

  read(): DriveInput {
    const cameraToggle = this.currentInput.cameraToggle || this.queuedToggle;
    this.queuedToggle = false;
    return { ...this.currentInput, cameraToggle };
  }

  status(): WheelConnectionStatus {
    return this.wheelStatus;
  }

  triggerCameraToggle(): void {
    this.queuedToggle = true;
  }

  dispose(): void {}
}

class FakeRenderer implements WorldRenderer {
  readonly rendered: Array<{ snapshot: DriveSnapshot; dtSecs: number }> = [];

  mount(): void {}
  setWorld(): void {}
  render(snapshot: DriveSnapshot, dtSecs: number): void {
    this.rendered.push({ snapshot, dtSecs });
  }
  resize(): void {}
  dispose(): void {}
}

class FakeAudio implements EngineAudio {
  readonly updates: Array<{ snapshot: DriveSnapshot; dtSecs: number }> = [];
  unlockCalls = 0;
  muted = false;

  update(snapshot: DriveSnapshot, dtSecs: number): void {
    this.updates.push({ snapshot, dtSecs });
  }
  unlock(): void {
    this.unlockCalls += 1;
  }
  setMuted(muted: boolean): void {
    this.muted = muted;
  }
  isMuted(): boolean {
    return this.muted;
  }
  dispose(): void {}
}

describe("drive-loop", () => {
  it("renders initial snapshot on start and steps simulation with clamped dt", () => {
    const clock = new ManualClock(1000);
    const scheduler = new FakeScheduler();
    const input = new FakeInput();
    const engine = new LocalSimulationEngine();
    const renderer = new FakeRenderer();
    const hudUpdates: HudState[] = [];

    const loop = createDriveLoop({
      engine,
      input,
      renderer,
      clock,
      scheduler,
      onHudUpdate: (hud) => hudUpdates.push(hud),
    });

    loop.start();
    // Idempotent second start does not double-schedule.
    loop.start();
    expect(loop.isRunning()).toBe(true);
    expect(scheduler.pendingCount()).toBe(1);
    expect(renderer.rendered).toHaveLength(1);
    expect(hudUpdates).toEqual([
      {
        speedKmh: 0,
        gear: "stopped",
        cameraMode: "cockpit",
        wheelStatus: "disconnected",
      },
    ]);

    input.currentInput = { ...NEUTRAL_DRIVE_INPUT, gas: true };
    clock.advance(50);
    scheduler.flushNext(clock.nowMs());

    const lastRender = renderer.rendered.at(-1);
    expect(lastRender?.dtSecs).toBeCloseTo(0.05, 5);
    expect(lastRender?.snapshot.gear).toBe("drive");
    expect(lastRender?.snapshot.speedMps).toBeGreaterThan(0);

    // Huge tab-switch delta is clamped to maxFrameDtSecs (0.1s).
    clock.advance(5000);
    scheduler.flushNext(clock.nowMs());
    expect(renderer.rendered.at(-1)?.dtSecs).toBeCloseTo(0.1, 5);

    loop.stop();
    expect(loop.isRunning()).toBe(false);
    expect(scheduler.pendingCount()).toBe(0);
    expect(scheduler.cancelled).toHaveLength(1);
  });

  it("handles negative or non-finite clock deltas safely", () => {
    const clock = new ManualClock(500);
    const scheduler = new FakeScheduler();
    const input = new FakeInput();
    const engine = new LocalSimulationEngine();
    const renderer = new FakeRenderer();

    const loop = createDriveLoop({ engine, input, renderer, clock, scheduler });
    loop.start();

    clock.set(100);
    scheduler.flushNext(100);
    expect(renderer.rendered.at(-1)?.dtSecs).toBe(0);

    clock.set(Number.NaN);
    scheduler.flushNext(Number.NaN);
    expect(renderer.rendered.at(-1)?.dtSecs).toBe(0);

    loop.stop();
  });

  it("suppresses duplicate HUD notifications and forwards camera & wheel changes", () => {
    const clock = new ManualClock(0);
    const scheduler = new FakeScheduler();
    const input = new FakeInput();
    const engine = new LocalSimulationEngine();
    const renderer = new FakeRenderer();
    const hudUpdates: HudState[] = [];

    const loop = createDriveLoop({
      engine,
      input,
      renderer,
      clock,
      scheduler,
      onHudUpdate: (hud) => hudUpdates.push(hud),
    });

    loop.start();
    // Neutral frames produce identical HUD state -> no extra callbacks.
    clock.advance(16);
    scheduler.flushNext(16);
    clock.advance(16);
    scheduler.flushNext(32);
    expect(hudUpdates).toHaveLength(1);

    // Trigger camera toggle and wheel connection change.
    input.triggerCameraToggle();
    input.wheelStatus = "connected-webhid";
    clock.advance(16);
    scheduler.flushNext(48);

    expect(hudUpdates).toHaveLength(2);
    expect(hudUpdates[1]).toEqual({
      speedKmh: 0,
      gear: "stopped",
      cameraMode: "third-person",
      wheelStatus: "connected-webhid",
    });

    loop.stop();
  });

  it("computes HUD state safely from non-finite speeds and compares equality", () => {
    const engine = new LocalSimulationEngine();
    const badSnap: DriveSnapshot = { ...engine.snapshot(), speedMps: Number.NaN };
    const hud = toHudState(badSnap, "unsupported");
    expect(hud).toEqual({
      speedKmh: 0,
      gear: "stopped",
      cameraMode: "cockpit",
      wheelStatus: "unsupported",
    });
    expect(hudStateEqual(hud, { ...hud })).toBe(true);
    expect(hudStateEqual(hud, { ...hud, speedKmh: 1 })).toBe(false);
  });

  it("updates audio every frame and unlocks only on active driving input", () => {
    const clock = new ManualClock(0);
    const scheduler = new FakeScheduler();
    const input = new FakeInput();
    const engine = new LocalSimulationEngine();
    const renderer = new FakeRenderer();
    const audio = new FakeAudio();

    const loop = createDriveLoop({ engine, input, renderer, clock, scheduler, audio });
    loop.start();
    expect(audio.updates).toHaveLength(1);
    expect(audio.unlockCalls).toBe(0);

    // Neutral frame updates audio without unlocking.
    clock.advance(16);
    scheduler.flushNext(16);
    expect(audio.updates).toHaveLength(2);
    expect(audio.unlockCalls).toBe(0);

    // Small steering noise within 0.05 deadzone does not unlock.
    input.currentInput = { ...NEUTRAL_DRIVE_INPUT, steering: 0.03 };
    clock.advance(16);
    scheduler.flushNext(32);
    expect(audio.unlockCalls).toBe(0);

    // Gas unlocks audio.
    input.currentInput = { ...NEUTRAL_DRIVE_INPUT, gas: true };
    clock.advance(16);
    scheduler.flushNext(48);
    expect(audio.unlockCalls).toBe(1);
    expect(audio.updates).toHaveLength(4);

    // Steering past 0.05 unlocks audio too.
    input.currentInput = { ...NEUTRAL_DRIVE_INPUT, steering: -0.2 };
    clock.advance(16);
    scheduler.flushNext(64);
    expect(audio.unlockCalls).toBe(2);

    // Horn unlocks audio even when steering and paddles are neutral.
    input.currentInput = { ...NEUTRAL_DRIVE_INPUT, horn: true };
    clock.advance(16);
    scheduler.flushNext(80);
    expect(audio.unlockCalls).toBe(3);

    loop.stop();
  });
});
