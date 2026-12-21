import {
  NEUTRAL_DRIVE_INPUT,
  type CameraMode,
  type DriveGear,
  type DriveSnapshot,
  type WheelConnectionStatus,
} from "../types/drive";
import type {
  Clock,
  EngineAudio,
  FrameHandle,
  FrameScheduler,
  InputSource,
  SimulationEngine,
  WorldRenderer,
} from "./edges";

export const DEFAULT_MAX_FRAME_DT_SECS = 0.1;

export interface HudState {
  readonly speedKmh: number;
  readonly gear: DriveGear;
  readonly cameraMode: CameraMode;
  readonly wheelStatus: WheelConnectionStatus;
}

export function toHudState(
  snapshot: DriveSnapshot,
  wheelStatus: WheelConnectionStatus,
): HudState {
  const safeSpeedMps = Number.isFinite(snapshot.speedMps) ? snapshot.speedMps : 0;
  return {
    speedKmh: Math.round(Math.abs(safeSpeedMps) * 3.6),
    gear: snapshot.gear,
    cameraMode: snapshot.cameraMode,
    wheelStatus,
  };
}

export function hudStateEqual(a: HudState, b: HudState): boolean {
  return (
    a.speedKmh === b.speedKmh &&
    a.gear === b.gear &&
    a.cameraMode === b.cameraMode &&
    a.wheelStatus === b.wheelStatus
  );
}

export interface DriveLoopOptions {
  readonly engine: SimulationEngine;
  readonly input: InputSource;
  readonly renderer: WorldRenderer;
  readonly clock: Clock;
  readonly scheduler: FrameScheduler;
  readonly audio?: EngineAudio;
  readonly onHudUpdate?: (hud: HudState) => void;
  readonly maxFrameDtSecs?: number;
}

export interface DriveLoop {
  start(): void;
  stop(): void;
  isRunning(): boolean;
}

export function createDriveLoop(options: DriveLoopOptions): DriveLoop {
  const { engine, input, renderer, clock, scheduler, audio, onHudUpdate } = options;
  const maxFrameDtSecs = options.maxFrameDtSecs ?? DEFAULT_MAX_FRAME_DT_SECS;

  let running = false;
  let frameHandle: FrameHandle | null = null;
  let lastNowMs = 0;
  let lastHud: HudState | null = null;

  const emitHud = (snapshot: DriveSnapshot): void => {
    if (!onHudUpdate) {
      return;
    }
    const next = toHudState(snapshot, input.status());
    if (lastHud === null || !hudStateEqual(lastHud, next)) {
      lastHud = next;
      onHudUpdate(next);
    }
  };

  const tick = (): void => {
    frameHandle = null;
    if (!running) {
      return;
    }

    const nowMs = clock.nowMs();
    const rawDtSecs = (nowMs - lastNowMs) / 1000;
    lastNowMs = nowMs;

    const dtSecs =
      Number.isFinite(rawDtSecs) && rawDtSecs >= 0
        ? Math.min(rawDtSecs, Math.max(maxFrameDtSecs, 0))
        : 0;

    const driveInput = input.read(dtSecs);
    if (
      driveInput.gas ||
      driveInput.brakeReverse ||
      driveInput.horn === true ||
      Math.abs(driveInput.steering) > 0.05
    ) {
      audio?.unlock();
    }
    const snapshot = engine.step(driveInput, dtSecs);
    renderer.render(snapshot, dtSecs);
    audio?.update(snapshot, dtSecs);
    emitHud(snapshot);

    if (running) {
      frameHandle = scheduler.requestFrame(tick);
    }
  };

  return {
    start(): void {
      if (running) {
        return;
      }
      running = true;
      lastNowMs = clock.nowMs();

      const initialSnapshot = engine.step(NEUTRAL_DRIVE_INPUT, 0);
      renderer.render(initialSnapshot, 0);
      audio?.update(initialSnapshot, 0);
      emitHud(initialSnapshot);

      frameHandle = scheduler.requestFrame(tick);
    },

    stop(): void {
      running = false;
      if (frameHandle !== null) {
        scheduler.cancelFrame(frameHandle);
        frameHandle = null;
      }
    },

    isRunning(): boolean {
      return running;
    },
  };
}
