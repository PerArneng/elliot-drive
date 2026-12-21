import type {
  TrafficHonkEvent,
  TrafficVehicleKind,
  TrafficVehicleSnapshot,
} from "../types/drive";

const TAU = Math.PI * 2;
const QUARTER_TAU = Math.PI / 2;

export const SIGNAL_CYCLE_SECS = 25.0;
export const INITIAL_CYCLE_TIME_SECS = 22.8;

/**
 * Matches the white boulevard stop bars placed at ±13.6m from each intersection
 * center in `world-mesh.ts`, leaving ~0.3m clearance before the bar edge.
 */
export const TRAFFIC_STOP_LINE_OFFSET = 13.9;
const STOP_PAST_TOLERANCE = 0.45;
const SIGNAL_LOOKAHEAD_M = 48.0;

export const OUTER_LANE_RADIUS = 68.5;
export const INNER_LANE_RADIUS = 61.5;
export const ROUNDABOUT_LANE_RADIUS = 15.8;

export const TRAFFIC_PAUSE_DURATION_SECS = 1.6;
export const TRAFFIC_HONK_COOLDOWN_SECS = 1.8;
export const TRAFFIC_HONK_VISUAL_SECS = 0.9;
export const TRAFFIC_BLOCKED_HONK_DELAY_SECS = 2.0;
export const TRAFFIC_BLOCKED_HONK_VISUAL_SECS = 0.7;
export const TRAFFIC_BLOCKED_HONK_COOLDOWN_SECS = 2.0;

const BLOCKED_SPEED_EPS_MPS = 0.6;
const BLOCKED_RESET_SPEED_MPS = 2.5;

const BASE_FOLLOW_GAP_M = 4.2;
const FOLLOW_HEADWAY_SECS = 0.55;
const PLAYER_FOLLOW_GAP_M = 3.6;
const PLAYER_FOLLOW_HEADWAY_SECS = 0.5;
const SEPARATION_EPS = 0.02;
const MAX_SEPARATION_PASSES = 3;
const MAX_REBOUND_SPEED_MPS = 3.5;

export type TrafficPhase = "boulevard" | "avenue";

export interface SignalState {
  readonly red: boolean;
  readonly amber: boolean;
  readonly green: boolean;
}

export interface VehicleFootprint {
  readonly halfLength: number;
  readonly halfWidth: number;
  readonly circleOffsets: readonly number[];
}

export interface TrafficPerformance {
  readonly cruiseAccel: number;
  readonly comfortDecel: number;
  readonly maxDecel: number;
  readonly wheelRadius: number;
}

export interface TrafficVehicleSeed {
  readonly id: number;
  readonly kind: TrafficVehicleKind;
  readonly colorIndex: number;
  readonly laneRadius: number;
  /** +1 for counterclockwise (increasing polar angle), -1 for clockwise. */
  readonly direction: 1 | -1;
  readonly hasTrafficLights: boolean;
  readonly initialAngleRad: number;
  readonly cruiseSpeedMps: number;
  readonly initialSpeedMps?: number;
}

export interface PlayerCollisionState {
  x: number;
  z: number;
  headingRad: number;
  speedMps: number;
}

export interface TrafficStepResult {
  readonly honks: readonly TrafficHonkEvent[];
  readonly collided: boolean;
}

export interface TrafficSimulationOptions {
  readonly initialCycleTimeSecs?: number;
  readonly vehicles?: readonly TrafficVehicleSeed[];
}

function buildCircleOffsets(halfLength: number, halfWidth: number): readonly number[] {
  const endOffset = Math.max(0.0, halfLength - halfWidth);
  if (endOffset <= 1e-4) {
    return [0.0];
  }
  const count = Math.max(2, Math.ceil(endOffset / (halfWidth * 0.7)) + 1);
  const offsets: number[] = [];
  for (let i = 0; i < count; i += 1) {
    const t = i / (count - 1);
    offsets.push(-endOffset + t * (2.0 * endOffset));
  }
  return offsets;
}

export const PLAYER_FOOTPRINT: VehicleFootprint = {
  halfLength: 2.35,
  halfWidth: 1.05,
  circleOffsets: buildCircleOffsets(2.35, 1.05),
};

export const TRAFFIC_FOOTPRINTS: Readonly<Record<TrafficVehicleKind, VehicleFootprint>> = {
  car: {
    halfLength: 2.2,
    halfWidth: 1.0,
    circleOffsets: buildCircleOffsets(2.2, 1.0),
  },
  lorry: {
    halfLength: 3.7,
    halfWidth: 1.25,
    circleOffsets: buildCircleOffsets(3.7, 1.25),
  },
  bus: {
    halfLength: 4.8,
    halfWidth: 1.28,
    circleOffsets: buildCircleOffsets(4.8, 1.28),
  },
};

const TRAFFIC_PERFORMANCE: Readonly<Record<TrafficVehicleKind, TrafficPerformance>> = {
  car: {
    cruiseAccel: 3.4,
    comfortDecel: 4.8,
    maxDecel: 9.0,
    wheelRadius: 0.33,
  },
  lorry: {
    cruiseAccel: 2.1,
    comfortDecel: 3.4,
    maxDecel: 6.8,
    wheelRadius: 0.48,
  },
  bus: {
    cruiseAccel: 2.3,
    comfortDecel: 3.6,
    maxDecel: 7.2,
    wheelRadius: 0.46,
  },
};

function remEuclid(value: number, modulus: number): number {
  return ((value % modulus) + modulus) % modulus;
}

function clamp(value: number, min: number, max: number): number {
  return Math.max(min, Math.min(max, value));
}

function wrapAngleRad(angle: number): number {
  if (!Number.isFinite(angle)) {
    return 0.0;
  }
  return remEuclid(angle + Math.PI, TAU) - Math.PI;
}

/**
 * Exact mirror of `computeSignalState` in `edges/renderer/swedish-signs.ts`:
 * - `"boulevard"`: 0..9 Green, 9..11 Amber, 11..23.5 Red, 23.5..25 Red+Amber.
 * - `"avenue"`: 0..11 Red, 11..12.5 Red+Amber, 12.5..21.5 Green, 21.5..23.5 Amber, 23.5..25 Red.
 */
export function computeSignalState(cycleTimeSecs: number, phase: TrafficPhase): SignalState {
  const raw = Number.isFinite(cycleTimeSecs)
    ? remEuclid(cycleTimeSecs, SIGNAL_CYCLE_SECS)
    : 0.0;
  if (phase === "boulevard") {
    if (raw < 9.0) return { red: false, amber: false, green: true };
    if (raw < 11.0) return { red: false, amber: true, green: false };
    if (raw < 23.5) return { red: true, amber: false, green: false };
    return { red: true, amber: true, green: false };
  }
  if (raw < 11.0) return { red: true, amber: false, green: false };
  if (raw < 12.5) return { red: true, amber: true, green: false };
  if (raw < 21.5) return { red: false, amber: false, green: true };
  if (raw < 23.5) return { red: false, amber: true, green: false };
  return { red: true, amber: false, green: false };
}

/**
 * Default 12-vehicle Swedish town fleet (6 cars, 3 lorries, 3 buses):
 * - Outer CCW boulevard (`r = 68.5`, *högertrafik*) — 5 vehicles, clear of player spawn `(65, 0)`.
 * - Inner CW boulevard (`r = 61.5`, *högertrafik*) — 4 vehicles.
 * - Central roundabout CCW (`r = 15.8`) — 3 vehicles.
 */
export function defaultTrafficSeeds(): readonly TrafficVehicleSeed[] {
  return [
    // Outer ring road CCW (right-hand lane, heading North at theta = 0).
    {
      id: 1,
      kind: "car",
      colorIndex: 0,
      laneRadius: OUTER_LANE_RADIUS,
      direction: 1,
      hasTrafficLights: true,
      initialAngleRad: -0.32,
      cruiseSpeedMps: 12.0,
      initialSpeedMps: 5.0,
    },
    {
      id: 2,
      kind: "bus",
      colorIndex: 0,
      laneRadius: OUTER_LANE_RADIUS,
      direction: 1,
      hasTrafficLights: true,
      initialAngleRad: 0.78,
      cruiseSpeedMps: 10.0,
    },
    {
      id: 3,
      kind: "car",
      colorIndex: 2,
      laneRadius: OUTER_LANE_RADIUS,
      direction: 1,
      hasTrafficLights: true,
      initialAngleRad: 1.98,
      cruiseSpeedMps: 12.8,
    },
    {
      id: 4,
      kind: "lorry",
      colorIndex: 0,
      laneRadius: OUTER_LANE_RADIUS,
      direction: 1,
      hasTrafficLights: true,
      initialAngleRad: 3.55,
      cruiseSpeedMps: 9.0,
    },
    {
      id: 5,
      kind: "car",
      colorIndex: 4,
      laneRadius: OUTER_LANE_RADIUS,
      direction: 1,
      hasTrafficLights: true,
      initialAngleRad: 4.95,
      cruiseSpeedMps: 11.4,
    },

    // Inner ring road CW (right-hand lane, heading South at theta = 0).
    {
      id: 6,
      kind: "car",
      colorIndex: 1,
      laneRadius: INNER_LANE_RADIUS,
      direction: -1,
      hasTrafficLights: true,
      initialAngleRad: 0.36,
      cruiseSpeedMps: 11.8,
      initialSpeedMps: 5.0,
    },
    {
      id: 7,
      kind: "lorry",
      colorIndex: 1,
      laneRadius: INNER_LANE_RADIUS,
      direction: -1,
      hasTrafficLights: true,
      initialAngleRad: 1.85,
      cruiseSpeedMps: 8.8,
    },
    {
      id: 8,
      kind: "bus",
      colorIndex: 1,
      laneRadius: INNER_LANE_RADIUS,
      direction: -1,
      hasTrafficLights: true,
      initialAngleRad: 3.48,
      cruiseSpeedMps: 9.8,
    },
    {
      id: 9,
      kind: "car",
      colorIndex: 5,
      laneRadius: INNER_LANE_RADIUS,
      direction: -1,
      hasTrafficLights: true,
      initialAngleRad: 5.02,
      cruiseSpeedMps: 12.4,
    },

    // Central roundabout CCW circulation.
    {
      id: 10,
      kind: "car",
      colorIndex: 3,
      laneRadius: ROUNDABOUT_LANE_RADIUS,
      direction: 1,
      hasTrafficLights: false,
      initialAngleRad: 0.4,
      cruiseSpeedMps: 9.2,
    },
    {
      id: 11,
      kind: "lorry",
      colorIndex: 2,
      laneRadius: ROUNDABOUT_LANE_RADIUS,
      direction: 1,
      hasTrafficLights: false,
      initialAngleRad: 2.5,
      cruiseSpeedMps: 7.4,
    },
    {
      id: 12,
      kind: "bus",
      colorIndex: 0,
      laneRadius: ROUNDABOUT_LANE_RADIUS,
      direction: 1,
      hasTrafficLights: false,
      initialAngleRad: 4.6,
      cruiseSpeedMps: 8.0,
    },
  ];
}

interface InternalTrafficVehicle {
  readonly id: number;
  readonly kind: TrafficVehicleKind;
  readonly colorIndex: number;
  readonly laneRadius: number;
  readonly direction: 1 | -1;
  readonly hasTrafficLights: boolean;
  readonly cruiseSpeedMps: number;
  readonly footprint: VehicleFootprint;
  readonly perf: TrafficPerformance;
  readonly circumference: number;
  readonly quarterArc: number;
  s: number;
  x: number;
  z: number;
  headingRad: number;
  speedMps: number;
  wheelSpinRad: number;
  braking: boolean;
  honking: boolean;
  pauseTimer: number;
  honkVisualTimer: number;
  honkCooldown: number;
  blockedByPlayerSecs: number;
  hasHonkedWhileBlocked: boolean;
}

function updatePoseFromArc(v: InternalTrafficVehicle): void {
  const theta = v.direction * (v.s / v.laneRadius);
  v.x = v.laneRadius * Math.cos(theta);
  v.z = -v.laneRadius * Math.sin(theta);
  v.headingRad = v.direction === 1 ? wrapAngleRad(-theta) : wrapAngleRad(Math.PI - theta);
}

function toSnapshot(v: InternalTrafficVehicle): TrafficVehicleSnapshot {
  return {
    id: v.id,
    kind: v.kind,
    colorIndex: v.colorIndex,
    x: v.x,
    z: v.z,
    headingRad: v.headingRad,
    speedMps: v.speedMps,
    wheelSpinRad: v.wheelSpinRad,
    braking: v.braking,
    honking: v.honking,
  };
}

function createVehicle(seed: TrafficVehicleSeed): InternalTrafficVehicle {
  const laneRadius = Math.max(4.0, Number.isFinite(seed.laneRadius) ? seed.laneRadius : OUTER_LANE_RADIUS);
  const circumference = TAU * laneRadius;
  const initialAngle = Number.isFinite(seed.initialAngleRad) ? seed.initialAngleRad : 0.0;
  const cruiseSpeed = Math.max(0.0, Number.isFinite(seed.cruiseSpeedMps) ? seed.cruiseSpeedMps : 10.0);
  const initialSpeed = clamp(
    Number.isFinite(seed.initialSpeedMps) ? (seed.initialSpeedMps as number) : cruiseSpeed,
    0.0,
    cruiseSpeed,
  );
  const vehicle: InternalTrafficVehicle = {
    id: seed.id,
    kind: seed.kind,
    colorIndex: seed.colorIndex,
    laneRadius,
    direction: seed.direction,
    hasTrafficLights: seed.hasTrafficLights,
    cruiseSpeedMps: cruiseSpeed,
    footprint: TRAFFIC_FOOTPRINTS[seed.kind],
    perf: TRAFFIC_PERFORMANCE[seed.kind],
    circumference,
    quarterArc: QUARTER_TAU * laneRadius,
    s: remEuclid(seed.direction * initialAngle * laneRadius, circumference),
    x: 0.0,
    z: 0.0,
    headingRad: 0.0,
    speedMps: initialSpeed,
    wheelSpinRad: 0.0,
    braking: false,
    honking: false,
    pauseTimer: 0.0,
    honkVisualTimer: 0.0,
    honkCooldown: 0.0,
    blockedByPlayerSecs: 0.0,
    hasHonkedWhileBlocked: false,
  };
  updatePoseFromArc(vehicle);
  return vehicle;
}

function maxSafeSpeedForGap(gapM: number, comfortDecel: number): number {
  if (gapM <= 0.0) {
    return 0.0;
  }
  return Math.sqrt(2.0 * comfortDecel * gapM);
}

/**
 * Returns the forward arc distance from a vehicle's front bumper to the next
 * stop line, or `null` if the light is green, past the stop line, or too far away.
 */
function computeStopLineGap(
  v: InternalTrafficVehicle,
  signal: SignalState,
): number | null {
  if (!v.hasTrafficLights || signal.green) {
    return null;
  }
  const sFront = remEuclid(v.s + v.footprint.halfLength, v.circumference);
  const q = remEuclid(sFront, v.quarterArc);
  const qStop = v.quarterArc - TRAFFIC_STOP_LINE_OFFSET;
  let distToStop = remEuclid(qStop - q, v.quarterArc);

  // Guard against tiny floating-point overshoot right at the stop bar.
  if (distToStop > v.quarterArc - STOP_PAST_TOLERANCE) {
    distToStop = 0.0;
  }

  if (distToStop > SIGNAL_LOOKAHEAD_M) {
    return null;
  }

  // On amber only (not red), clear the intersection if already past the point of no return.
  if (!signal.red && signal.amber) {
    const minStopDist = (v.speedMps * v.speedMps) / (2.0 * v.perf.maxDecel);
    if (distToStop < minStopDist && distToStop > 0.5) {
      return null;
    }
  }

  return distToStop;
}

function resolvePlayerTrafficCollision(
  player: PlayerCollisionState,
  v: InternalTrafficVehicle,
  honks: TrafficHonkEvent[],
): boolean {
  const pFoot = PLAYER_FOOTPRINT;
  const vFoot = v.footprint;
  const vfx = Math.sin(v.headingRad);
  const vfz = -Math.cos(v.headingRad);

  let anyCollided = false;
  let lastNx = 0.0;
  let lastNz = 0.0;
  let foundNormal = false;

  for (let pass = 0; pass < MAX_SEPARATION_PASSES; pass += 1) {
    const pfx = Math.sin(player.headingRad);
    const pfz = -Math.cos(player.headingRad);

    let maxOverlap = 0.0;
    let bestNx = 0.0;
    let bestNz = 0.0;

    for (const pOff of pFoot.circleOffsets) {
      const px = player.x + pfx * pOff;
      const pz = player.z + pfz * pOff;

      for (const vOff of vFoot.circleOffsets) {
        const vx = v.x + vfx * vOff;
        const vz = v.z + vfz * vOff;

        const dx = px - vx;
        const dz = pz - vz;
        const minDist = pFoot.halfWidth + vFoot.halfWidth;
        const distSq = dx * dx + dz * dz;

        if (distSq < minDist * minDist) {
          const dist = Math.sqrt(distSq);
          const overlap = minDist - dist;
          if (overlap > maxOverlap) {
            maxOverlap = overlap;
            if (dist > 1e-4) {
              bestNx = dx / dist;
              bestNz = dz / dist;
            } else {
              const cdx = player.x - v.x;
              const cdz = player.z - v.z;
              const cDist = Math.hypot(cdx, cdz);
              if (cDist > 1e-4) {
                bestNx = cdx / cDist;
                bestNz = cdz / cDist;
              } else {
                // Coincident fallback: push laterally right off the traffic vehicle.
                bestNx = vfz;
                bestNz = -vfx;
              }
            }
          }
        }
      }
    }

    if (maxOverlap <= 0.0) {
      break;
    }

    anyCollided = true;
    lastNx = bestNx;
    lastNz = bestNz;
    foundNormal = true;

    const push = maxOverlap + SEPARATION_EPS;
    player.x += bestNx * push;
    player.z += bestNz * push;
  }

  if (!anyCollided) {
    return false;
  }

  if (foundNormal) {
    const fx = Math.sin(player.headingRad);
    const fz = -Math.cos(player.headingRad);
    const dotN = fx * lastNx + fz * lastNz;

    if (Math.abs(dotN) > 0.35 && player.speedMps * dotN < 0.0) {
      // Head-on or reversing into a traffic vehicle: soft forgiving rebound.
      const rebound = -player.speedMps * 0.25;
      player.speedMps = clamp(rebound, -MAX_REBOUND_SPEED_MPS, MAX_REBOUND_SPEED_MPS);
    } else {
      // Glancing / side-scrape: gentle slow-down without stalling.
      player.speedMps *= 0.6;
    }

    const cross = fx * lastNz - fz * lastNx;
    if (Math.abs(cross) > 0.05) {
      player.headingRad = wrapAngleRad(
        player.headingRad + (cross >= 0.0 ? 0.03 : -0.03),
      );
    }
  }

  // Stop the traffic vehicle immediately, pause, and honk (respecting cooldown).
  v.speedMps = 0.0;
  v.braking = true;
  v.pauseTimer = TRAFFIC_PAUSE_DURATION_SECS;
  v.honking = true;
  v.honkVisualTimer = TRAFFIC_HONK_VISUAL_SECS;

  if (v.honkCooldown <= 0.0) {
    honks.push({ id: v.id, kind: v.kind });
    v.honkCooldown = TRAFFIC_HONK_COOLDOWN_SECS;
  }

  return true;
}

/**
 * Pure Swedish right-hand traffic simulation synchronized with the boulevard
 * signal cycle and multi-circle player collision physics.
 */
export class TrafficSimulation {
  private cycleTime: number;
  private readonly vehicles: InternalTrafficVehicle[];

  constructor(options: TrafficSimulationOptions = {}) {
    const initialTime = options.initialCycleTimeSecs ?? INITIAL_CYCLE_TIME_SECS;
    this.cycleTime = Number.isFinite(initialTime)
      ? remEuclid(initialTime, SIGNAL_CYCLE_SECS)
      : INITIAL_CYCLE_TIME_SECS;
    const seeds = options.vehicles ?? defaultTrafficSeeds();
    this.vehicles = seeds.map(createVehicle);
  }

  cycleTimeSecs(): number {
    return this.cycleTime;
  }

  snapshot(): readonly TrafficVehicleSnapshot[] {
    return this.vehicles.map(toSnapshot);
  }

  step(dtSecs: number, player: PlayerCollisionState): TrafficStepResult {
    const honks: TrafficHonkEvent[] = [];
    if (!Number.isFinite(dtSecs) || dtSecs <= 0.0) {
      return { honks, collided: false };
    }

    const dt = dtSecs;
    this.cycleTime = remEuclid(this.cycleTime + dt, SIGNAL_CYCLE_SECS);
    const blvdSignal = computeSignalState(this.cycleTime, "boulevard");

    const playerValid =
      Number.isFinite(player.x) &&
      Number.isFinite(player.z) &&
      Number.isFinite(player.headingRad) &&
      Number.isFinite(player.speedMps);
    const playerRadiusFromOrigin = playerValid ? Math.hypot(player.x, player.z) : Infinity;
    const playerPolarAngle =
      playerValid && playerRadiusFromOrigin > 1e-4 ? Math.atan2(-player.z, player.x) : 0.0;

    // 1. Advance every traffic vehicle according to signals, following distance, and pause timer.
    for (let i = 0; i < this.vehicles.length; i += 1) {
      const v = this.vehicles[i]!;
      v.honkCooldown = Math.max(0.0, v.honkCooldown - dt);
      v.honkVisualTimer = Math.max(0.0, v.honkVisualTimer - dt);
      v.honking = v.honkVisualTimer > 0.0;

      if (v.pauseTimer > 0.0) {
        v.pauseTimer = Math.max(0.0, v.pauseTimer - dt);
        v.speedMps = Math.max(0.0, v.speedMps - v.perf.maxDecel * dt);
        v.braking = true;
        continue;
      }

      let targetSpeed = v.cruiseSpeedMps;
      let hardStop = false;

      // Traffic light constraint (boulevard lanes only).
      const stopGap = computeStopLineGap(v, blvdSignal);
      const heldBySignal = stopGap !== null;
      if (stopGap !== null) {
        if (stopGap <= 0.08) {
          targetSpeed = 0.0;
          hardStop = true;
        } else {
          targetSpeed = Math.min(
            targetSpeed,
            maxSafeSpeedForGap(stopGap, v.perf.comfortDecel),
          );
        }
      }

      // Following distance behind other traffic vehicles in the same lane & direction.
      const followGap = BASE_FOLLOW_GAP_M + v.speedMps * FOLLOW_HEADWAY_SECS;
      let heldStopped = false;
      let blockedByPlayer = false;
      let nearestTrafficDeltaS = Infinity;
      for (let j = 0; j < this.vehicles.length; j += 1) {
        if (i === j) continue;
        const other = this.vehicles[j]!;
        if (
          other.direction !== v.direction ||
          Math.abs(other.laneRadius - v.laneRadius) > v.footprint.halfWidth + other.footprint.halfWidth + 0.5
        ) {
          continue;
        }
        const deltaS = remEuclid(other.s - v.s, v.circumference);
        if (deltaS > 0.0 && deltaS < nearestTrafficDeltaS) {
          nearestTrafficDeltaS = deltaS;
        }
        const bumperGap = deltaS - v.footprint.halfLength - other.footprint.halfLength;
        if (bumperGap < 42.0) {
          const usableGap = bumperGap - followGap;
          if (
            usableGap <= 0.0 ||
            (v.speedMps < 0.3 && other.speedMps < 0.2 && bumperGap <= BASE_FOLLOW_GAP_M + 0.35)
          ) {
            targetSpeed = Math.min(targetSpeed, Math.max(0.0, other.speedMps - 0.5));
            if (other.speedMps < 0.2 || bumperGap <= BASE_FOLLOW_GAP_M * 0.75) {
              targetSpeed = 0.0;
              hardStop = true;
              heldStopped = true;
            }
          } else {
            targetSpeed = Math.min(
              targetSpeed,
              maxSafeSpeedForGap(usableGap, v.perf.comfortDecel),
            );
          }
        }
      }

      // Safe following distance behind the player's Volvo when it occupies this lane ahead.
      if (playerValid) {
        const lateralAllowance =
          v.footprint.halfWidth + PLAYER_FOOTPRINT.halfWidth + 0.55;
        if (Math.abs(playerRadiusFromOrigin - v.laneRadius) < lateralAllowance) {
          const playerS = remEuclid(
            v.direction * playerPolarAngle * v.laneRadius,
            v.circumference,
          );
          const deltaS = remEuclid(playerS - v.s, v.circumference);
          const bumperGap = deltaS - v.footprint.halfLength - PLAYER_FOOTPRINT.halfLength;
          if (deltaS > 0.0 && bumperGap < 42.0) {
            const pFollowGap = PLAYER_FOLLOW_GAP_M + v.speedMps * PLAYER_FOLLOW_HEADWAY_SECS;
            const usableGap = bumperGap - pFollowGap;
            if (
              usableGap <= 0.0 ||
              (v.speedMps < 0.3 && bumperGap <= PLAYER_FOLLOW_GAP_M + 0.35)
            ) {
              targetSpeed = 0.0;
              hardStop = true;
              heldStopped = true;
              if (deltaS < nearestTrafficDeltaS) {
                blockedByPlayer = true;
              }
            } else {
              targetSpeed = Math.min(
                targetSpeed,
                maxSafeSpeedForGap(usableGap, v.perf.comfortDecel),
              );
            }
          }
        }
      }

      // Integrate speed smoothly.
      if (hardStop && targetSpeed === 0.0) {
        v.speedMps = Math.max(0.0, v.speedMps - v.perf.maxDecel * dt);
        v.braking = true;
      } else if (v.speedMps < targetSpeed) {
        v.speedMps = Math.min(targetSpeed, v.speedMps + v.perf.cruiseAccel * dt);
        v.braking = false;
      } else if (v.speedMps > targetSpeed + 0.05) {
        const neededDecel = Math.min(
          v.perf.maxDecel,
          Math.max(v.perf.comfortDecel, (v.speedMps - targetSpeed) * 3.0),
        );
        v.speedMps = Math.max(targetSpeed, v.speedMps - neededDecel * dt);
        v.braking = true;
      } else {
        v.braking = heldStopped || (v.speedMps < 0.15 && stopGap !== null && stopGap < 2.0);
      }

      // Polite single honk when held stationary directly behind the player on a green/open road.
      if (heldBySignal) {
        v.blockedByPlayerSecs = 0.0;
      } else if (blockedByPlayer && v.speedMps <= BLOCKED_SPEED_EPS_MPS) {
        v.blockedByPlayerSecs += dt;
        if (
          v.blockedByPlayerSecs >= TRAFFIC_BLOCKED_HONK_DELAY_SECS &&
          !v.hasHonkedWhileBlocked &&
          v.honkCooldown <= 0.0
        ) {
          honks.push({ id: v.id, kind: v.kind });
          v.hasHonkedWhileBlocked = true;
          v.honkVisualTimer = TRAFFIC_BLOCKED_HONK_VISUAL_SECS;
          v.honking = true;
          v.honkCooldown = TRAFFIC_BLOCKED_HONK_COOLDOWN_SECS;
        }
      } else if (!blockedByPlayer && v.speedMps > BLOCKED_RESET_SPEED_MPS) {
        v.blockedByPlayerSecs = 0.0;
        v.hasHonkedWhileBlocked = false;
      }

      const distance = v.speedMps * dt;
      v.s = remEuclid(v.s + distance, v.circumference);
      updatePoseFromArc(v);
      v.wheelSpinRad += distance / Math.max(v.perf.wheelRadius, 0.05);
    }

    // 2. Resolve player ↔ traffic collisions with multi-circle footprints.
    let collided = false;
    if (playerValid) {
      for (const v of this.vehicles) {
        if (resolvePlayerTrafficCollision(player, v, honks)) {
          collided = true;
        }
      }
    }

    return { honks, collided };
  }
}
