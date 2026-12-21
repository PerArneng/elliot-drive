import {
  SNAPSHOT_F32_LEN,
  WORLD_HEADER_LEN,
  WORLD_OBSTACLE_STRIDE,
  type CameraMode,
  type DriveGear,
  type DriveSnapshot,
  type WorldLayout,
  type WorldObstacle,
} from "../types/drive";

export function decodeCameraMode(code: number): CameraMode | null {
  switch (code) {
    case 0:
      return "cockpit";
    case 1:
      return "third-person";
    default:
      return null;
  }
}

export function decodeDriveGear(code: number): DriveGear | null {
  switch (code) {
    case 0:
      return "stopped";
    case 1:
      return "drive";
    case 2:
      return "reverse";
    default:
      return null;
  }
}

export function decodeSnapshot(buffer: Float32Array): DriveSnapshot | null {
  if (buffer.length !== SNAPSHOT_F32_LEN) {
    return null;
  }

  const x = buffer[0];
  const z = buffer[1];
  const headingRad = buffer[2];
  const speedMps = buffer[3];
  const steeringAngleRad = buffer[4];
  const throttle = buffer[5];
  const brake = buffer[6];
  const gearCode = buffer[7];
  const cameraModeCode = buffer[8];
  const wheelSpinRad = buffer[9];
  const roadProgress = buffer[10];

  if (
    x === undefined ||
    z === undefined ||
    headingRad === undefined ||
    speedMps === undefined ||
    steeringAngleRad === undefined ||
    throttle === undefined ||
    brake === undefined ||
    gearCode === undefined ||
    cameraModeCode === undefined ||
    wheelSpinRad === undefined ||
    roadProgress === undefined
  ) {
    return null;
  }

  const gear = decodeDriveGear(gearCode);
  const cameraMode = decodeCameraMode(cameraModeCode);
  if (gear === null || cameraMode === null) {
    return null;
  }

  return {
    x,
    z,
    headingRad,
    speedMps,
    steeringAngleRad,
    throttle,
    brake,
    gear,
    cameraMode,
    wheelSpinRad,
    roadProgress,
  };
}

export function decodeWorldLayout(buffer: Float32Array): WorldLayout | null {
  if (buffer.length < WORLD_HEADER_LEN) {
    return null;
  }

  const worldRadius = buffer[0];
  const roadRadius = buffer[1];
  const roadWidth = buffer[2];
  const obstacleCountRaw = buffer[3];

  if (
    worldRadius === undefined ||
    roadRadius === undefined ||
    roadWidth === undefined ||
    obstacleCountRaw === undefined ||
    !Number.isFinite(obstacleCountRaw) ||
    obstacleCountRaw < 0 ||
    !Number.isInteger(obstacleCountRaw)
  ) {
    return null;
  }

  const expectedLen = WORLD_HEADER_LEN + obstacleCountRaw * WORLD_OBSTACLE_STRIDE;
  if (buffer.length !== expectedLen) {
    return null;
  }

  const obstacles: WorldObstacle[] = [];
  for (let i = 0; i < obstacleCountRaw; i++) {
    const base = WORLD_HEADER_LEN + i * WORLD_OBSTACLE_STRIDE;
    const x = buffer[base];
    const z = buffer[base + 1];
    const radius = buffer[base + 2];
    const kind = buffer[base + 3];
    if (
      x === undefined ||
      z === undefined ||
      radius === undefined ||
      kind === undefined
    ) {
      return null;
    }
    obstacles.push({ x, z, radius, kind });
  }

  return { worldRadius, roadRadius, roadWidth, obstacles };
}
