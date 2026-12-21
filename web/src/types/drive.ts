export const SNAPSHOT_F32_LEN = 11;
export const WORLD_HEADER_LEN = 4;
export const WORLD_OBSTACLE_STRIDE = 4;

export type CameraMode = "cockpit" | "third-person";

export type DriveGear = "stopped" | "drive" | "reverse";

export type WheelConnectionStatus =
  | "disconnected"
  | "connected-webhid"
  | "connected-gamepad"
  | "unsupported";

export type TrafficVehicleKind = "car" | "lorry" | "bus";

export interface TrafficVehicleSnapshot {
  readonly id: number;
  readonly kind: TrafficVehicleKind;
  readonly colorIndex: number;
  readonly x: number;
  readonly z: number;
  readonly headingRad: number;
  readonly speedMps: number;
  readonly wheelSpinRad: number;
  readonly braking: boolean;
  readonly honking: boolean;
}

export interface TrafficHonkEvent {
  readonly id: number;
  readonly kind: TrafficVehicleKind;
}

export interface DriveInput {
  readonly steering: number;
  readonly gas: boolean;
  readonly brakeReverse: boolean;
  readonly cameraToggle: boolean;
  readonly horn?: boolean;
}

export interface DriveSnapshot {
  readonly x: number;
  readonly z: number;
  readonly headingRad: number;
  readonly speedMps: number;
  readonly steeringAngleRad: number;
  readonly throttle: number;
  readonly brake: number;
  readonly gear: DriveGear;
  readonly cameraMode: CameraMode;
  readonly wheelSpinRad: number;
  readonly roadProgress: number;
  readonly playerHonking?: boolean;
  readonly trafficTimeSecs?: number;
  readonly traffic?: readonly TrafficVehicleSnapshot[];
  readonly trafficHonks?: readonly TrafficHonkEvent[];
}

export interface WorldObstacle {
  readonly x: number;
  readonly z: number;
  readonly radius: number;
  readonly kind: number;
}

export interface WorldLayout {
  readonly worldRadius: number;
  readonly roadRadius: number;
  readonly roadWidth: number;
  readonly obstacles: readonly WorldObstacle[];
}

export const NEUTRAL_DRIVE_INPUT: DriveInput = {
  steering: 0,
  gas: false,
  brakeReverse: false,
  cameraToggle: false,
};

export const INITIAL_DRIVE_SNAPSHOT: DriveSnapshot = {
  x: 0,
  z: 0,
  headingRad: 0,
  speedMps: 0,
  steeringAngleRad: 0,
  throttle: 0,
  brake: 0,
  gear: "stopped",
  cameraMode: "cockpit",
  wheelSpinRad: 0,
  roadProgress: 0,
};

export const EMPTY_WORLD_LAYOUT: WorldLayout = {
  worldRadius: 120,
  roadRadius: 60,
  roadWidth: 14,
  obstacles: [],
};
