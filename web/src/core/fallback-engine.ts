import {
  type CameraMode,
  type DriveGear,
  type DriveInput,
  type DriveSnapshot,
  type TrafficHonkEvent,
  type TrafficVehicleSnapshot,
  type WorldLayout,
  type WorldObstacle,
} from "../types/drive";
import type { SimulationEngine } from "./edges";
import { TrafficSimulation } from "./traffic";

const TAU = Math.PI * 2;
const MAX_SUBSTEPS_PER_FRAME = 10;

export const OBSTACLE_TREE = 1;
export const OBSTACLE_HOUSE = 2;
export const OBSTACLE_ARCH = 3;
export const OBSTACLE_ROUNDABOUT_ISLAND = 4;
export const OBSTACLE_MCDONALDS = 5;
export const OBSTACLE_ICA_STORE = 6;

const PLAZA_MIN_X = 72.0;
const PLAZA_MAX_X = 118.0;
const PLAZA_MIN_Z = -44.0;
const PLAZA_MAX_Z = 34.0;

function isInCommercialPlaza(x: number, z: number): boolean {
  return x >= PLAZA_MIN_X && x <= PLAZA_MAX_X && z >= PLAZA_MIN_Z && z <= PLAZA_MAX_Z;
}

function pushIfOutsidePlaza(obstacles: WorldObstacle[], obs: WorldObstacle): void {
  if (!isInCommercialPlaza(obs.x, obs.z)) {
    obstacles.push(obs);
  }
}

export const ROUNDABOUT_ISLAND_RADIUS = 9.5;
export const ROUNDABOUT_OUTER_RADIUS = 22.0;
export const AVENUE_WIDTH = 12.0;

export const DEFAULT_WORLD_RADIUS = 130.0;
export const DEFAULT_ROAD_RADIUS = 65.0;
export const DEFAULT_ROAD_WIDTH = 14.0;
export const BOUNDARY_MARGIN = 6.0;

export interface PaddleConfig {
  readonly throttleRiseRate: number;
  readonly throttleFallRate: number;
  readonly brakeRiseRate: number;
  readonly brakeFallRate: number;
  readonly stopSpeedThreshold: number;
  readonly reverseHoldDelaySecs: number;
  readonly driveHoldDelaySecs: number;
}

export const DEFAULT_PADDLE_CONFIG: PaddleConfig = {
  throttleRiseRate: 2.2,
  throttleFallRate: 3.5,
  brakeRiseRate: 3.2,
  brakeFallRate: 4.5,
  stopSpeedThreshold: 0.25,
  reverseHoldDelaySecs: 0.25,
  driveHoldDelaySecs: 0.15,
};

export interface PhysicsConfig {
  readonly fixedDt: number;
  readonly maxFrameDt: number;
  readonly maxForwardSpeed: number;
  readonly maxReverseSpeed: number;
  readonly forwardAccel: number;
  readonly reverseAccel: number;
  readonly brakeDecel: number;
  readonly coastDrag: number;
  readonly rollingFriction: number;
  readonly steeringResponse: number;
  readonly maxSteerAngleRad: number;
  readonly baseTurnRate: number;
  readonly highSpeedTurnFactor: number;
  readonly wheelRadius: number;
  readonly carRadius: number;
}

export const DEFAULT_PHYSICS_CONFIG: PhysicsConfig = {
  fixedDt: 1.0 / 60.0,
  maxFrameDt: 0.1,
  maxForwardSpeed: 24.0,
  maxReverseSpeed: 8.0,
  forwardAccel: 10.5,
  reverseAccel: 6.5,
  brakeDecel: 16.0,
  coastDrag: 0.45,
  rollingFriction: 1.2,
  steeringResponse: 7.5,
  maxSteerAngleRad: 0.52,
  baseTurnRate: 1.65,
  highSpeedTurnFactor: 0.55,
  wheelRadius: 0.34,
  carRadius: 1.8,
};

export interface EngineConfig {
  readonly paddles: PaddleConfig;
  readonly physics: PhysicsConfig;
}

export const DEFAULT_ENGINE_CONFIG: EngineConfig = {
  paddles: DEFAULT_PADDLE_CONFIG,
  physics: DEFAULT_PHYSICS_CONFIG,
};

interface PaddleOutput {
  readonly throttle: number;
  readonly brake: number;
  readonly gear: DriveGear;
}

interface VehicleState {
  x: number;
  z: number;
  headingRad: number;
  speedMps: number;
  smoothedSteering: number;
  steeringAngleRad: number;
  wheelSpinRad: number;
}

function remEuclid(value: number, modulus: number): number {
  return ((value % modulus) + modulus) % modulus;
}

function clamp(value: number, min: number, max: number): number {
  return Math.max(min, Math.min(max, value));
}

function rampTowards(
  current: number,
  target: number,
  riseRate: number,
  fallRate: number,
  dt: number,
): number {
  const next =
    target > current
      ? Math.min(current + riseRate * dt, target)
      : Math.max(current - fallRate * dt, target);
  return clamp(next, 0.0, 1.0);
}

function approachZero(value: number, step: number): number {
  if (value > 0.0) {
    return Math.max(value - step, 0.0);
  }
  if (value < 0.0) {
    return Math.min(value + step, 0.0);
  }
  return 0.0;
}

function polarObstacle(
  distance: number,
  angleRad: number,
  radius: number,
  kind: number,
): WorldObstacle {
  return {
    x: distance * Math.cos(angleRad),
    z: -distance * Math.sin(angleRad),
    radius,
    kind,
  };
}

export function defaultWorldLayout(): WorldLayout {
  const obstacles: WorldObstacle[] = [];
  const quarter = TAU / 4.0;

  // Solid central roundabout island collider at origin.
  obstacles.push({
    x: 0.0,
    z: 0.0,
    radius: ROUNDABOUT_ISLAND_RADIUS,
    kind: OBSTACLE_ROUNDABOUT_ISLAND,
  });

  // Inner town quadrant apartment blocks & Faluröd corner houses facing the roundabout.
  for (let i = 0; i < 4; i++) {
    const base = i * quarter;
    pushIfOutsidePlaza(obstacles, polarObstacle(34.0, base + 0.785, 4.2, OBSTACLE_HOUSE));
  }

  // Inner town quadrant spruce and birch trees.
  for (let i = 0; i < 4; i++) {
    const base = i * quarter;
    pushIfOutsidePlaza(obstacles, polarObstacle(46.5, base + 0.45, 2.2, OBSTACLE_TREE));
    pushIfOutsidePlaza(obstacles, polarObstacle(46.5, base + 1.12, 2.2, OBSTACLE_TREE));
  }

  // Inner quadrant park/street furniture facing the boulevard.
  for (let i = 0; i < 4; i++) {
    const base = i * quarter;
    pushIfOutsidePlaza(obstacles, polarObstacle(48.0, base + 0.785, 2.2, OBSTACLE_ARCH));
  }

  // Outer suburb Faluröd villas and town houses (2 per quadrant).
  for (let i = 0; i < 4; i++) {
    const base = i * quarter;
    pushIfOutsidePlaza(obstacles, polarObstacle(88.0, base + 0.42, 4.4, OBSTACLE_HOUSE));
    pushIfOutsidePlaza(obstacles, polarObstacle(88.0, base + 1.15, 4.4, OBSTACLE_HOUSE));
  }

  // Outer boulevard bus-stop shelters (Busshållplats), 1 per quadrant.
  for (let i = 0; i < 4; i++) {
    const base = i * quarter;
    pushIfOutsidePlaza(obstacles, polarObstacle(80.5, base + 0.25, 2.0, OBSTACLE_ARCH));
  }

  // Outer Nordic spruce and birch woodland ring (3 per quadrant).
  for (let i = 0; i < 4; i++) {
    const base = i * quarter;
    pushIfOutsidePlaza(obstacles, polarObstacle(104.0, base + 0.22, 2.5, OBSTACLE_TREE));
    pushIfOutsidePlaza(obstacles, polarObstacle(102.0, base + 0.785, 2.8, OBSTACLE_TREE));
    pushIfOutsidePlaza(obstacles, polarObstacle(104.0, base + 1.35, 2.5, OBSTACLE_TREE));
  }

  // Solid McDonald's building colliders (x = 86..100, z = -33..-23).
  // Leaves the surrounding drive-through lane (x <= 83, z <= -35, x >= 102) open.
  obstacles.push(
    { x: 90.0, z: -28.0, radius: 4.8, kind: OBSTACLE_MCDONALDS },
    { x: 96.0, z: -28.0, radius: 4.8, kind: OBSTACLE_MCDONALDS },
  );

  // Solid ICA Servett grocery store colliders (x = 100..113, z = -12..26).
  obstacles.push(
    { x: 106.5, z: -5.0, radius: 6.2, kind: OBSTACLE_ICA_STORE },
    { x: 106.5, z: 7.0, radius: 6.2, kind: OBSTACLE_ICA_STORE },
    { x: 106.5, z: 19.0, radius: 6.2, kind: OBSTACLE_ICA_STORE },
  );

  return {
    worldRadius: DEFAULT_WORLD_RADIUS,
    roadRadius: DEFAULT_ROAD_RADIUS,
    roadWidth: DEFAULT_ROAD_WIDTH,
    obstacles,
  };
}

export function computeRoadProgress(x: number, z: number): number {
  if (!Number.isFinite(x) || !Number.isFinite(z) || x * x + z * z < 1e-4) {
    return 0.0;
  }
  const angle = Math.atan2(-z, x);
  return remEuclid(angle, TAU) / TAU;
}

export function wrapAngleRad(angle: number): number {
  if (!Number.isFinite(angle)) {
    return 0.0;
  }
  return remEuclid(angle + Math.PI, TAU) - Math.PI;
}

export function sanitizeDt(dtSecs: number, maxDt: number): number {
  if (Number.isFinite(dtSecs) && dtSecs > 0.0) {
    return Math.min(dtSecs, Math.max(maxDt, 0.0));
  }
  return 0.0;
}

export function sanitizeSteering(steering: number): number {
  if (Number.isFinite(steering)) {
    return clamp(steering, -1.0, 1.0);
  }
  return 0.0;
}

interface CollisionResult {
  readonly x: number;
  readonly z: number;
  readonly headingRad: number;
  readonly speedMps: number;
  readonly collided: boolean;
}

function resolveWorldCollision(
  initialX: number,
  initialZ: number,
  initialHeadingRad: number,
  initialSpeedMps: number,
  world: WorldLayout,
  carRadius: number,
): CollisionResult {
  let x = initialX;
  let z = initialZ;
  let headingRad = initialHeadingRad;
  let speedMps = initialSpeedMps;

  if (
    !Number.isFinite(x) ||
    !Number.isFinite(z) ||
    !Number.isFinite(headingRad) ||
    !Number.isFinite(speedMps)
  ) {
    return {
      x: world.roadRadius,
      z: 0.0,
      headingRad: 0.0,
      speedMps: 0.0,
      collided: true,
    };
  }

  const safeCarRadius =
    Number.isFinite(carRadius) && carRadius > 0.0 ? carRadius : 1.8;
  let collided = false;

  for (const obstacle of world.obstacles) {
    const minDist = safeCarRadius + Math.max(obstacle.radius, 0.0);
    const dx = x - obstacle.x;
    const dz = z - obstacle.z;
    const distSq = dx * dx + dz * dz;
    if (distSq < minDist * minDist) {
      collided = true;
      const dist = Math.sqrt(distSq);
      let nx: number;
      let nz: number;
      if (dist > 1e-4) {
        nx = dx / dist;
        nz = dz / dist;
      } else {
        const originDist = Math.sqrt(x * x + z * z);
        if (originDist > 1e-4) {
          nx = x / originDist;
          nz = z / originDist;
        } else {
          nx = 1.0;
          nz = 0.0;
        }
      }

      x = obstacle.x + nx * minDist;
      z = obstacle.z + nz * minDist;

      const fx = Math.sin(headingRad);
      const fz = -Math.cos(headingRad);
      const normalSpeed = speedMps * (fx * nx + fz * nz);
      if (normalSpeed < 0.0) {
        speedMps *= 0.55;
        const cross = fx * nz - fz * nx;
        const steerAway = cross >= 0.0 ? 0.035 : -0.035;
        headingRad = wrapAngleRad(headingRad + steerAway);
      }
    }
  }

  const maxRadius = Math.max(
    world.worldRadius - BOUNDARY_MARGIN,
    world.roadRadius + world.roadWidth,
  );
  const distFromOrigin = Math.sqrt(x * x + z * z);
  if (distFromOrigin > maxRadius) {
    collided = true;
    const rx = x / distFromOrigin;
    const rz = z / distFromOrigin;
    x = rx * maxRadius;
    z = rz * maxRadius;

    const fx = Math.sin(headingRad);
    const fz = -Math.cos(headingRad);
    const outwardSpeed = speedMps * (fx * rx + fz * rz);
    if (outwardSpeed > 0.0) {
      speedMps *= 0.7;
      const cross = fx * rz - fz * rx;
      const curveInward = cross >= 0.0 ? -0.05 : 0.05;
      headingRad = wrapAngleRad(headingRad + curveInward);
    }
  }

  return { x, z, headingRad, speedMps, collided };
}

class PaddleController {
  private throttle = 0.0;
  private brake = 0.0;
  private gear: DriveGear = "stopped";
  private holdTimerSecs = 0.0;
  private brakedFromReverse = false;

  constructor(private readonly config: PaddleConfig) {}

  output(): PaddleOutput {
    return {
      throttle: this.throttle,
      brake: this.brake,
      gear: this.gear,
    };
  }

  step(
    gas: boolean,
    brakeReverse: boolean,
    speedMps: number,
    dtSecs: number,
  ): PaddleOutput {
    if (!Number.isFinite(dtSecs) || dtSecs <= 0.0) {
      return this.output();
    }
    const dt = dtSecs;
    const speed = Number.isFinite(speedMps) ? speedMps : 0.0;
    const stopEps = this.config.stopSpeedThreshold;
    const movingForward = speed > stopEps;
    const movingReverse = speed < -stopEps;
    const stopped = !movingForward && !movingReverse;

    let targetThrottle = 0.0;
    let targetBrake = 0.0;

    if (gas && brakeReverse) {
      this.holdTimerSecs = 0.0;
      this.brakedFromReverse = false;
      if (stopped) {
        this.gear = "stopped";
      }
      targetThrottle = 0.0;
      targetBrake = 1.0;
    } else if (gas && !brakeReverse) {
      if (movingReverse) {
        this.holdTimerSecs = 0.0;
        this.brakedFromReverse = true;
        this.gear = "reverse";
        targetThrottle = 0.0;
        targetBrake = 1.0;
      } else if (stopped && this.brakedFromReverse) {
        this.holdTimerSecs += dt;
        if (this.holdTimerSecs >= this.config.driveHoldDelaySecs) {
          this.brakedFromReverse = false;
          this.holdTimerSecs = 0.0;
          this.gear = "drive";
          targetThrottle = 1.0;
          targetBrake = 0.0;
        } else {
          this.gear = "stopped";
          targetThrottle = 0.0;
          targetBrake = 1.0;
        }
      } else {
        this.holdTimerSecs = 0.0;
        this.brakedFromReverse = false;
        this.gear = "drive";
        targetThrottle = 1.0;
        targetBrake = 0.0;
      }
    } else if (!gas && brakeReverse) {
      this.brakedFromReverse = false;
      if (movingForward) {
        this.holdTimerSecs = 0.0;
        this.gear = "drive";
        targetThrottle = 0.0;
        targetBrake = 1.0;
      } else if (movingReverse || this.gear === "reverse") {
        this.holdTimerSecs = 0.0;
        this.gear = "reverse";
        targetThrottle = 1.0;
        targetBrake = 0.0;
      } else {
        this.holdTimerSecs += dt;
        if (this.holdTimerSecs >= this.config.reverseHoldDelaySecs) {
          this.holdTimerSecs = 0.0;
          this.gear = "reverse";
          targetThrottle = 1.0;
          targetBrake = 0.0;
        } else {
          this.gear = "stopped";
          targetThrottle = 0.0;
          targetBrake = 1.0;
        }
      }
    } else {
      this.holdTimerSecs = 0.0;
      if (stopped) {
        this.gear = "stopped";
        this.brakedFromReverse = false;
      } else if (movingForward) {
        this.gear = "drive";
        this.brakedFromReverse = false;
      } else {
        this.gear = "reverse";
      }
      targetThrottle = 0.0;
      targetBrake = 0.0;
    }

    this.throttle = rampTowards(
      this.throttle,
      targetThrottle,
      this.config.throttleRiseRate,
      this.config.throttleFallRate,
      dt,
    );
    this.brake = rampTowards(
      this.brake,
      targetBrake,
      this.config.brakeRiseRate,
      this.config.brakeFallRate,
      dt,
    );

    return this.output();
  }
}

class CameraController {
  private currentMode: CameraMode = "cockpit";
  private prevToggle = false;

  mode(): CameraMode {
    return this.currentMode;
  }

  step(cameraToggle: boolean): CameraMode {
    if (cameraToggle && !this.prevToggle) {
      this.currentMode =
        this.currentMode === "cockpit" ? "third-person" : "cockpit";
    }
    this.prevToggle = cameraToggle;
    return this.currentMode;
  }
}

function stepVehicle(
  state: VehicleState,
  rawSteering: number,
  paddle: PaddleOutput,
  world: WorldLayout,
  config: PhysicsConfig,
  dt: number,
): void {
  if (!Number.isFinite(dt) || dt <= 0.0) {
    return;
  }

  const steerTarget = sanitizeSteering(rawSteering);
  const steerAlpha = 1.0 - Math.exp(-config.steeringResponse * dt);
  state.smoothedSteering += (steerTarget - state.smoothedSteering) * steerAlpha;
  state.smoothedSteering = clamp(state.smoothedSteering, -1.0, 1.0);
  state.steeringAngleRad = state.smoothedSteering * config.maxSteerAngleRad;

  let speed = Number.isFinite(state.speedMps) ? state.speedMps : 0.0;

  if (paddle.brake > 0.0) {
    speed = approachZero(speed, config.brakeDecel * paddle.brake * dt);
  } else if (paddle.gear === "drive" && paddle.throttle > 0.0) {
    const accel = config.forwardAccel * paddle.throttle;
    const drag = Math.max(speed, 0.0) * (accel / Math.max(config.maxForwardSpeed, 0.1));
    speed = Math.min(speed + (accel - drag) * dt, config.maxForwardSpeed);
  } else if (paddle.gear === "reverse" && paddle.throttle > 0.0) {
    const accel = config.reverseAccel * paddle.throttle;
    const drag = Math.max(-speed, 0.0) * (accel / Math.max(config.maxReverseSpeed, 0.1));
    speed = Math.max(speed - (accel - drag) * dt, -config.maxReverseSpeed);
  } else {
    const dragStep = (Math.abs(speed) * config.coastDrag + config.rollingFriction) * dt;
    speed = approachZero(speed, dragStep);
  }

  const absSpeed = Math.abs(speed);
  const lowSpeedScale = Math.min(absSpeed / 3.0, 1.0);
  const speedRatio = Math.min(absSpeed / Math.max(config.maxForwardSpeed, 0.1), 1.0);
  const highSpeedScale = 1.0 - (1.0 - config.highSpeedTurnFactor) * speedRatio;
  const directionSign = speed < 0.0 ? -1.0 : 1.0;
  const yawRate =
    state.smoothedSteering * config.baseTurnRate * lowSpeedScale * highSpeedScale;

  state.headingRad = wrapAngleRad(state.headingRad + yawRate * directionSign * dt);

  const distance = speed * dt;
  state.x += Math.sin(state.headingRad) * distance;
  state.z += -Math.cos(state.headingRad) * distance;
  state.speedMps = speed;

  const collision = resolveWorldCollision(
    state.x,
    state.z,
    state.headingRad,
    state.speedMps,
    world,
    config.carRadius,
  );
  state.x = collision.x;
  state.z = collision.z;
  state.headingRad = collision.headingRad;
  state.speedMps = collision.speedMps;

  const effectiveRadius = Math.max(config.wheelRadius, 0.05);
  state.wheelSpinRad += (state.speedMps * dt) / effectiveRadius;
}

function buildSnapshot(
  vehicle: VehicleState,
  paddle: PaddleOutput,
  cameraMode: CameraMode,
  playerHonking: boolean,
  trafficTimeSecs: number,
  traffic: readonly TrafficVehicleSnapshot[],
  trafficHonks: readonly TrafficHonkEvent[],
): DriveSnapshot {
  return {
    x: vehicle.x,
    z: vehicle.z,
    headingRad: vehicle.headingRad,
    speedMps: vehicle.speedMps,
    steeringAngleRad: vehicle.steeringAngleRad,
    throttle: paddle.throttle,
    brake: paddle.brake,
    gear: paddle.gear,
    cameraMode,
    wheelSpinRad: vehicle.wheelSpinRad,
    roadProgress: computeRoadProgress(vehicle.x, vehicle.z),
    playerHonking,
    trafficTimeSecs,
    traffic,
    trafficHonks,
  };
}

/**
 * Pure TypeScript mirror of `crates/elliot-core`'s `DriveEngine`, used as a
 * seamless fallback when `/elliot_wasm.wasm` is not available.
 */
export class LocalSimulationEngine implements SimulationEngine {
  private readonly config: EngineConfig;
  private readonly world: WorldLayout;
  private readonly paddles: PaddleController;
  private readonly camera: CameraController;
  private readonly vehicle: VehicleState;
  private readonly traffic: TrafficSimulation;
  private accumulator = 0.0;
  private lastPaddle: PaddleOutput;
  private currentSnapshot: DriveSnapshot;

  constructor(config: EngineConfig = DEFAULT_ENGINE_CONFIG) {
    this.config = config;
    this.world = defaultWorldLayout();
    this.vehicle = {
      x: this.world.roadRadius,
      z: 0.0,
      headingRad: 0.0,
      speedMps: 0.0,
      smoothedSteering: 0.0,
      steeringAngleRad: 0.0,
      wheelSpinRad: 0.0,
    };
    this.paddles = new PaddleController(config.paddles);
    this.camera = new CameraController();
    this.traffic = new TrafficSimulation();
    this.lastPaddle = this.paddles.output();
    this.currentSnapshot = buildSnapshot(
      this.vehicle,
      this.lastPaddle,
      this.camera.mode(),
      false,
      this.traffic.cycleTimeSecs(),
      this.traffic.snapshot(),
      [],
    );
  }

  step(input: DriveInput, dtSecs: number): DriveSnapshot {
    const cameraMode = this.camera.step(input.cameraToggle);
    const steering = sanitizeSteering(input.steering);
    const dt = sanitizeDt(dtSecs, this.config.physics.maxFrameDt);
    const trafficHonks: TrafficHonkEvent[] = [];

    if (dt > 0.0) {
      const fixedDt = Math.max(this.config.physics.fixedDt, 1e-4);
      this.accumulator = Math.min(
        this.accumulator + dt,
        this.config.physics.maxFrameDt,
      );
      let substeps = 0;
      while (this.accumulator + 1e-6 >= fixedDt && substeps < MAX_SUBSTEPS_PER_FRAME) {
        this.lastPaddle = this.paddles.step(
          input.gas,
          input.brakeReverse,
          this.vehicle.speedMps,
          fixedDt,
        );
        stepVehicle(
          this.vehicle,
          steering,
          this.lastPaddle,
          this.world,
          this.config.physics,
          fixedDt,
        );
        const trafficResult = this.traffic.step(fixedDt, this.vehicle);
        if (trafficResult.collided) {
          const clamped = resolveWorldCollision(
            this.vehicle.x,
            this.vehicle.z,
            this.vehicle.headingRad,
            this.vehicle.speedMps,
            this.world,
            this.config.physics.carRadius,
          );
          this.vehicle.x = clamped.x;
          this.vehicle.z = clamped.z;
          this.vehicle.headingRad = clamped.headingRad;
          this.vehicle.speedMps = clamped.speedMps;
        }
        if (trafficResult.honks.length > 0) {
          trafficHonks.push(...trafficResult.honks);
        }
        this.accumulator = Math.max(this.accumulator - fixedDt, 0.0);
        substeps += 1;
      }
    }

    this.currentSnapshot = buildSnapshot(
      this.vehicle,
      this.lastPaddle,
      cameraMode,
      input.horn === true,
      this.traffic.cycleTimeSecs(),
      this.traffic.snapshot(),
      trafficHonks,
    );
    return this.currentSnapshot;
  }

  snapshot(): DriveSnapshot {
    return this.currentSnapshot;
  }

  worldLayout(): WorldLayout {
    return this.world;
  }
}
