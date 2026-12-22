import type {
  DriveInput,
  DriveSnapshot,
  WheelConnectionStatus,
  WorldLayout,
} from "../types/drive";

export interface SimulationEngine {
  step(input: DriveInput, dtSecs: number): DriveSnapshot;
  worldLayout(): WorldLayout;
  dispose?(): void;
}

export interface InputSource {
  read(dtSecs: number): DriveInput;
  status(): WheelConnectionStatus;
  connectWheel?(): Promise<void>;
  triggerCameraToggle?(): void;
  setTouchInput?(input: DriveInput): void;
  dispose(): void;
}

export interface WorldRenderer {
  mount(canvas: HTMLCanvasElement): void;
  setWorld(layout: WorldLayout): void;
  render(snapshot: DriveSnapshot, dtSecs: number): void;
  resize(width: number, height: number): void;
  dispose(): void;
}

export interface Clock {
  nowMs(): number;
}

export type FrameHandle = number;
export type FrameCallback = (timestampMs: number) => void;

export interface FrameScheduler {
  requestFrame(callback: FrameCallback): FrameHandle;
  cancelFrame(handle: FrameHandle): void;
}

export interface EngineAudio {
  update(snapshot: DriveSnapshot, dtSecs: number): void;
  unlock(): void;
  setMuted(muted: boolean): void;
  isMuted(): boolean;
  dispose(): void;
}

export interface AppEdges {
  readonly engine: SimulationEngine;
  readonly input: InputSource;
  readonly renderer: WorldRenderer;
  readonly clock: Clock;
  readonly scheduler: FrameScheduler;
  readonly audio?: EngineAudio;
}
