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

/**
 * 30-car ICA Servett commercial plaza parking lot geometry (`x = 76..100, z = -14..+28`).
 * Matches the flat plaza layout in `world-mesh.ts` / `commercial-plaza.ts`.
 */
export const PARKING_STALL_COUNT_PER_ROW = 15;
export const PARKING_STALL_SPACING_M = 2.6;
export const PARKING_STALL_FIRST_Z = -11.7;
export const PARKING_WEST_ROW_X = 79.0;
export const PARKING_EAST_ROW_X = 91.0;
export const PARKING_AISLE_X = 85.0;
export const PARKING_APRON_X = 74.0;
export const PARKING_NORTH_ENTRY_Z = -18.0;
export const PARKING_SOUTH_TURN_Z = 28.4;

export const SHOPPER_APPROACH_SPEED_MPS = 4.8;
export const SHOPPER_LOOP_SPEED_MPS = 5.2;
export const SHOPPER_TURN_SPEED_MPS = 2.4;
export const SHOPPER_REVERSE_SPEED_MPS = 2.0;
const SHOPPER_SHIFT_PAUSE_SECS = 0.45;
const SHOPPER_PARK_DECEL_MPS2 = 2.2;
const SHOPPER_FOLLOW_GAP_M = 2.8;
const SHOPPER_FOLLOW_HEADWAY_SECS = 0.45;
const SHOPPER_LOOKAHEAD_M = 16.0;
const SHOPPER_BLOCKED_RESET_SPEED_MPS = 1.5;
const BEZIER_STEPS = 18;
const TURN_LEAD_M = 4.2;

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
export type ParkingRow = "west" | "east";
export type ShopperInitialPhase = "approach" | "parked" | "exit-loop";

export interface ParkedCarSeed {
  readonly id: number;
  readonly colorIndex: number;
  readonly row: ParkingRow;
  readonly stallIndex: number;
  /** Defaults to `row` (nose-in); pass the opposite row for backed-in parking. */
  readonly facing?: ParkingRow;
}

export interface ShopperCarSeed {
  readonly id: number;
  readonly colorIndex: number;
  readonly row: ParkingRow;
  readonly stallIndex: number;
  readonly parkDurationSecs: number;
  readonly initialPhase?: ShopperInitialPhase;
  /** Fraction `0..1` through the initial phase segment or park stay. */
  readonly initialProgress?: number;
}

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
  /** Defaults to the 6 ICA Servett parked cars when `vehicles` is omitted. */
  readonly parkedCars?: readonly ParkedCarSeed[];
  /** Defaults to the 3 dynamic shopping cars when `vehicles` is omitted. */
  readonly shoppers?: readonly ShopperCarSeed[];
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

/**
 * Computes the Z coordinate for stall `i = 0..14` in either row of the 30-car lot.
 */
export function parkingStallZ(stallIndex: number): number {
  const clamped = clamp(
    Number.isFinite(stallIndex) ? Math.round(stallIndex) : 0,
    0,
    PARKING_STALL_COUNT_PER_ROW - 1,
  );
  return PARKING_STALL_FIRST_Z + clamped * PARKING_STALL_SPACING_M;
}

/**
 * Computes the parked center pose for a stall in the 30-car ICA Servett lot.
 * West stalls face West (`-π/2`) by default; East stalls face East (`+π/2`).
 */
export function parkingStallPose(
  row: ParkingRow,
  stallIndex: number,
  facing: ParkingRow = row,
): { x: number; z: number; headingRad: number } {
  const x = row === "west" ? PARKING_WEST_ROW_X : PARKING_EAST_ROW_X;
  const z = parkingStallZ(stallIndex);
  const headingRad = facing === "east" ? QUARTER_TAU : -QUARTER_TAU;
  return { x, z, headingRad };
}

/**
 * 6 neatly parked Nordic cars (`id = 13..18`) spread across both rows of the
 * 30-car ICA Servett lot, leaving ~24 stalls open for players and arriving shoppers.
 */
export function defaultParkedCarSeeds(): readonly ParkedCarSeed[] {
  return [
    { id: 13, colorIndex: 1, row: "west", stallIndex: 1, facing: "west" },
    { id: 14, colorIndex: 3, row: "west", stallIndex: 6, facing: "east" },
    { id: 15, colorIndex: 5, row: "west", stallIndex: 11, facing: "west" },
    { id: 16, colorIndex: 0, row: "east", stallIndex: 2, facing: "east" },
    { id: 17, colorIndex: 2, row: "east", stallIndex: 9, facing: "east" },
    { id: 18, colorIndex: 4, row: "east", stallIndex: 14, facing: "east" },
  ];
}

/**
 * 3 dynamic shopping cars (`id = 19..21`) assigned to open stalls (`west 3`,
 * `east 7`, `east 12`), staggered across approach, parked, and apron loop.
 */
export function defaultShopperCarSeeds(): readonly ShopperCarSeed[] {
  return [
    {
      id: 19,
      colorIndex: 0,
      row: "west",
      stallIndex: 3,
      parkDurationSecs: 9.5,
      initialPhase: "approach",
      initialProgress: 0.65,
    },
    {
      id: 20,
      colorIndex: 5,
      row: "east",
      stallIndex: 7,
      parkDurationSecs: 10.5,
      initialPhase: "parked",
      initialProgress: 0.45,
    },
    {
      id: 21,
      colorIndex: 3,
      row: "east",
      stallIndex: 12,
      parkDurationSecs: 11.5,
      initialPhase: "exit-loop",
      initialProgress: 0.62,
    },
  ];
}

type VehicleRole = "road" | "parked" | "shopper";
type ShopperState = "approach" | "park-turn" | "parked" | "reverse-out" | "shift-pause" | "exit-loop";

interface Vec2 {
  readonly x: number;
  readonly z: number;
}

interface PathSample {
  readonly x: number;
  readonly z: number;
  readonly s: number;
  readonly headingRad: number;
}

interface ShopperSegment {
  readonly points: readonly PathSample[];
  readonly totalLength: number;
  readonly maxSpeedMps: number;
  readonly reverse: boolean;
  readonly stopAtEnd: boolean;
}

interface ShopperPlan {
  readonly approach: ShopperSegment;
  readonly parkTurn: ShopperSegment;
  readonly reverseOut: ShopperSegment;
  readonly exitLoop: ShopperSegment;
  readonly stallPose: { readonly x: number; readonly z: number; readonly headingRad: number };
  readonly parkDurationSecs: number;
}

function cubicBezierPoint(p0: Vec2, p1: Vec2, p2: Vec2, p3: Vec2, t: number): Vec2 {
  const u = 1.0 - t;
  const uu = u * u;
  const uuu = uu * u;
  const tt = t * t;
  const ttt = tt * t;
  return {
    x: uuu * p0.x + 3.0 * uu * t * p1.x + 3.0 * u * tt * p2.x + ttt * p3.x,
    z: uuu * p0.z + 3.0 * uu * t * p1.z + 3.0 * u * tt * p2.z + ttt * p3.z,
  };
}

function cubicBezierTangent(p0: Vec2, p1: Vec2, p2: Vec2, p3: Vec2, t: number): Vec2 {
  const u = 1.0 - t;
  const uu = u * u;
  const tt = t * t;
  return {
    x:
      3.0 * uu * (p1.x - p0.x) +
      6.0 * u * t * (p2.x - p1.x) +
      3.0 * tt * (p3.x - p2.x),
    z:
      3.0 * uu * (p1.z - p0.z) +
      6.0 * u * t * (p2.z - p1.z) +
      3.0 * tt * (p3.z - p2.z),
  };
}

function headingFromTravel(dx: number, dz: number, reverse: boolean): number {
  if (reverse) {
    return Math.atan2(-dx, dz);
  }
  return Math.atan2(dx, -dz);
}

function appendPoint(
  out: PathSample[],
  x: number,
  z: number,
  headingRad: number,
): void {
  const prev = out[out.length - 1];
  if (!prev) {
    out.push({ x, z, s: 0.0, headingRad });
    return;
  }
  const dist = Math.hypot(x - prev.x, z - prev.z);
  if (dist < 1e-4) {
    return;
  }
  out.push({ x, z, s: prev.s + dist, headingRad });
}

function appendLine(
  out: PathSample[],
  from: Vec2,
  to: Vec2,
  reverse: boolean,
): void {
  const dx = to.x - from.x;
  const dz = to.z - from.z;
  if (Math.hypot(dx, dz) < 1e-4) {
    return;
  }
  const heading = headingFromTravel(dx, dz, reverse);
  appendPoint(out, from.x, from.z, heading);
  appendPoint(out, to.x, to.z, heading);
}

function appendCubic(
  out: PathSample[],
  p0: Vec2,
  p1: Vec2,
  p2: Vec2,
  p3: Vec2,
  reverse: boolean,
): void {
  for (let i = 0; i <= BEZIER_STEPS; i += 1) {
    const t = i / BEZIER_STEPS;
    const pt = cubicBezierPoint(p0, p1, p2, p3, t);
    const tan = cubicBezierTangent(p0, p1, p2, p3, t);
    const heading =
      Math.hypot(tan.x, tan.z) > 1e-5
        ? headingFromTravel(tan.x, tan.z, reverse)
        : out[out.length - 1]?.headingRad ?? 0.0;
    appendPoint(out, pt.x, pt.z, heading);
  }
}

function finalizeSegment(
  points: PathSample[],
  maxSpeedMps: number,
  reverse: boolean,
  stopAtEnd: boolean,
): ShopperSegment {
  const last = points[points.length - 1];
  return {
    points,
    totalLength: last ? last.s : 0.0,
    maxSpeedMps,
    reverse,
    stopAtEnd,
  };
}

function sampleSegment(
  seg: ShopperSegment,
  dist: number,
): { x: number; z: number; headingRad: number } {
  const pts = seg.points;
  const first = pts[0]!;
  if (pts.length <= 1 || dist <= 0.0) {
    return { x: first.x, z: first.z, headingRad: first.headingRad };
  }
  const last = pts[pts.length - 1]!;
  if (dist >= seg.totalLength) {
    return { x: last.x, z: last.z, headingRad: last.headingRad };
  }

  let lo = 0;
  let hi = pts.length - 1;
  while (lo + 1 < hi) {
    const mid = (lo + hi) >> 1;
    if (pts[mid]!.s <= dist) {
      lo = mid;
    } else {
      hi = mid;
    }
  }
  const a = pts[lo]!;
  const b = pts[hi]!;
  const span = Math.max(b.s - a.s, 1e-6);
  const t = clamp((dist - a.s) / span, 0.0, 1.0);
  const deltaAngle = wrapAngleRad(b.headingRad - a.headingRad);
  return {
    x: a.x + (b.x - a.x) * t,
    z: a.z + (b.z - a.z) * t,
    headingRad: wrapAngleRad(a.headingRad + deltaAngle * t),
  };
}

function buildShopperPlan(seed: ShopperCarSeed): ShopperPlan {
  const stallPose = parkingStallPose(seed.row, seed.stallIndex, seed.row);
  const dirX = seed.row === "east" ? 1.0 : -1.0;
  const turnStartZ = stallPose.z - TURN_LEAD_M;
  const entryEndZ = Math.min(-12.5, turnStartZ);
  const parkDurationSecs = clamp(
    Number.isFinite(seed.parkDurationSecs) ? seed.parkDurationSecs : 10.0,
    1.0,
    60.0,
  );

  // 1. North entrance (78.5, -18.0) -> central aisle (85.0, turnStartZ).
  const approachPts: PathSample[] = [];
  appendCubic(
    approachPts,
    { x: 78.5, z: PARKING_NORTH_ENTRY_Z },
    { x: 82.5, z: PARKING_NORTH_ENTRY_Z },
    { x: PARKING_AISLE_X, z: -17.0 },
    { x: PARKING_AISLE_X, z: entryEndZ },
    false,
  );
  appendLine(
    approachPts,
    { x: PARKING_AISLE_X, z: entryEndZ },
    { x: PARKING_AISLE_X, z: turnStartZ },
    false,
  );
  const approach = finalizeSegment(approachPts, SHOPPER_APPROACH_SPEED_MPS, false, false);

  // 2. Smooth forward cubic Bezier turn from central aisle into the stall.
  const parkTurnPts: PathSample[] = [];
  appendCubic(
    parkTurnPts,
    { x: PARKING_AISLE_X, z: turnStartZ },
    { x: PARKING_AISLE_X, z: stallPose.z - 0.8 },
    { x: PARKING_AISLE_X + dirX * 1.8, z: stallPose.z },
    { x: stallPose.x, z: stallPose.z },
    false,
  );
  const parkTurn = finalizeSegment(parkTurnPts, SHOPPER_TURN_SPEED_MPS, false, true);

  // 3. Smooth reverse cubic Bezier backing out into the central aisle facing South.
  const reverseOutPts: PathSample[] = [];
  appendCubic(
    reverseOutPts,
    { x: stallPose.x, z: stallPose.z },
    { x: PARKING_AISLE_X + dirX * 1.8, z: stallPose.z },
    { x: PARKING_AISLE_X, z: stallPose.z - 0.8 },
    { x: PARKING_AISLE_X, z: turnStartZ },
    true,
  );
  const reverseOut = finalizeSegment(reverseOutPts, SHOPPER_REVERSE_SPEED_MPS, true, true);

  // 4. South exit -> around South end of west row -> North along plaza apron -> North entrance.
  const exitLoopPts: PathSample[] = [];
  appendLine(
    exitLoopPts,
    { x: PARKING_AISLE_X, z: turnStartZ },
    { x: PARKING_AISLE_X, z: 25.0 },
    false,
  );
  appendCubic(
    exitLoopPts,
    { x: PARKING_AISLE_X, z: 25.0 },
    { x: PARKING_AISLE_X, z: 28.0 },
    { x: 84.0, z: PARKING_SOUTH_TURN_Z },
    { x: 79.5, z: PARKING_SOUTH_TURN_Z },
    false,
  );
  appendCubic(
    exitLoopPts,
    { x: 79.5, z: PARKING_SOUTH_TURN_Z },
    { x: 75.0, z: PARKING_SOUTH_TURN_Z },
    { x: PARKING_APRON_X, z: 27.8 },
    { x: PARKING_APRON_X, z: 23.0 },
    false,
  );
  appendLine(
    exitLoopPts,
    { x: PARKING_APRON_X, z: 23.0 },
    { x: PARKING_APRON_X, z: -14.5 },
    false,
  );
  appendCubic(
    exitLoopPts,
    { x: PARKING_APRON_X, z: -14.5 },
    { x: PARKING_APRON_X, z: -17.2 },
    { x: 75.2, z: PARKING_NORTH_ENTRY_Z },
    { x: 78.5, z: PARKING_NORTH_ENTRY_Z },
    false,
  );
  const exitLoop = finalizeSegment(exitLoopPts, SHOPPER_LOOP_SPEED_MPS, false, false);

  return { approach, parkTurn, reverseOut, exitLoop, stallPose, parkDurationSecs };
}

function activeShopperSegment(v: InternalTrafficVehicle): ShopperSegment | null {
  const plan = v.shopperPlan;
  if (!plan) return null;
  if (v.shopperState === "approach") return plan.approach;
  if (v.shopperState === "park-turn") return plan.parkTurn;
  if (v.shopperState === "reverse-out") return plan.reverseOut;
  if (v.shopperState === "exit-loop") return plan.exitLoop;
  return null;
}

interface InternalTrafficVehicle {
  readonly id: number;
  readonly role: VehicleRole;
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
  readonly shopperPlan: ShopperPlan | null;
  shopperState: ShopperState;
  segDist: number;
  parkTimer: number;
  shiftTimer: number;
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
    role: "road",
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
    shopperPlan: null,
    shopperState: "parked",
    segDist: 0.0,
    parkTimer: 0.0,
    shiftTimer: 0.0,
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

function createParkedVehicle(seed: ParkedCarSeed): InternalTrafficVehicle {
  const pose = parkingStallPose(seed.row, seed.stallIndex, seed.facing ?? seed.row);
  return {
    id: seed.id,
    role: "parked",
    kind: "car",
    colorIndex: seed.colorIndex,
    laneRadius: 0.0,
    direction: 1,
    hasTrafficLights: false,
    cruiseSpeedMps: 0.0,
    footprint: TRAFFIC_FOOTPRINTS.car,
    perf: TRAFFIC_PERFORMANCE.car,
    circumference: 0.0,
    quarterArc: 0.0,
    shopperPlan: null,
    shopperState: "parked",
    segDist: 0.0,
    parkTimer: 0.0,
    shiftTimer: 0.0,
    s: 0.0,
    x: pose.x,
    z: pose.z,
    headingRad: pose.headingRad,
    speedMps: 0.0,
    wheelSpinRad: 0.0,
    braking: false,
    honking: false,
    pauseTimer: 0.0,
    honkVisualTimer: 0.0,
    honkCooldown: 0.0,
    blockedByPlayerSecs: 0.0,
    hasHonkedWhileBlocked: false,
  };
}

function createShopperVehicle(seed: ShopperCarSeed): InternalTrafficVehicle {
  const plan = buildShopperPlan(seed);
  const initialPhase: ShopperInitialPhase = seed.initialPhase ?? "approach";
  const progress = clamp(
    Number.isFinite(seed.initialProgress) ? (seed.initialProgress as number) : 0.0,
    0.0,
    1.0,
  );

  let segDist = 0.0;
  let parkTimer = 0.0;
  let speedMps = 0.0;
  let x = plan.stallPose.x;
  let z = plan.stallPose.z;
  let headingRad = plan.stallPose.headingRad;

  if (initialPhase === "parked") {
    parkTimer = Math.max(0.5, plan.parkDurationSecs * (1.0 - progress));
    speedMps = 0.0;
  } else {
    const seg = initialPhase === "approach" ? plan.approach : plan.exitLoop;
    segDist = seg.totalLength * progress;
    const pose = sampleSegment(seg, segDist);
    x = pose.x;
    z = pose.z;
    headingRad = pose.headingRad;
    speedMps = seg.maxSpeedMps * 0.85;
  }

  return {
    id: seed.id,
    role: "shopper",
    kind: "car",
    colorIndex: seed.colorIndex,
    laneRadius: 0.0,
    direction: 1,
    hasTrafficLights: false,
    cruiseSpeedMps: SHOPPER_APPROACH_SPEED_MPS,
    footprint: TRAFFIC_FOOTPRINTS.car,
    perf: TRAFFIC_PERFORMANCE.car,
    circumference: 0.0,
    quarterArc: 0.0,
    shopperPlan: plan,
    shopperState: initialPhase,
    segDist,
    parkTimer,
    shiftTimer: 0.0,
    s: 0.0,
    x,
    z,
    headingRad,
    speedMps,
    wheelSpinRad: 0.0,
    braking: false,
    honking: false,
    pauseTimer: 0.0,
    honkVisualTimer: 0.0,
    honkCooldown: 0.0,
    blockedByPlayerSecs: 0.0,
    hasHonkedWhileBlocked: false,
  };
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

function orientedObstacleGap(
  vx: number,
  vz: number,
  vHalfLength: number,
  vHalfWidth: number,
  tx: number,
  tz: number,
  ox: number,
  oz: number,
  oHeadingRad: number,
  oHalfLength: number,
  oHalfWidth: number,
): number | null {
  const dx = ox - vx;
  const dz = oz - vz;
  const forwardDist = dx * tx + dz * tz;
  if (forwardDist <= 0.0 || forwardDist > SHOPPER_LOOKAHEAD_M) {
    return null;
  }
  const rx = -tz;
  const rz = tx;
  const lateralDist = Math.abs(dx * rx + dz * rz);
  const ofx = Math.sin(oHeadingRad);
  const ofz = -Math.cos(oHeadingRad);
  const oLatExtent =
    oHalfWidth * Math.abs(ofx * tx + ofz * tz) +
    oHalfLength * Math.abs(ofx * rx + ofz * rz);
  if (lateralDist > vHalfWidth + oLatExtent + 0.55) {
    return null;
  }
  const oFwdExtent =
    oHalfLength * Math.abs(ofx * tx + ofz * tz) +
    oHalfWidth * Math.abs(ofx * rx + ofz * rz);
  return forwardDist - vHalfLength - oFwdExtent;
}

function stepShopperVehicle(
  v: InternalTrafficVehicle,
  allVehicles: readonly InternalTrafficVehicle[],
  player: PlayerCollisionState,
  playerValid: boolean,
  dt: number,
  honks: TrafficHonkEvent[],
): void {
  const plan = v.shopperPlan;
  if (!plan) return;

  if (v.shopperState === "parked") {
    v.speedMps = 0.0;
    v.braking = false;
    v.parkTimer -= dt;
    if (v.parkTimer <= 0.0) {
      v.shopperState = "reverse-out";
      v.segDist = 0.0;
      v.parkTimer = 0.0;
      const pose = sampleSegment(plan.reverseOut, 0.0);
      v.x = pose.x;
      v.z = pose.z;
      v.headingRad = pose.headingRad;
    }
    return;
  }

  if (v.shopperState === "shift-pause") {
    v.speedMps = 0.0;
    v.braking = true;
    v.shiftTimer -= dt;
    if (v.shiftTimer <= 0.0) {
      v.shopperState = "exit-loop";
      v.segDist = 0.0;
      v.shiftTimer = 0.0;
      v.braking = false;
      const pose = sampleSegment(plan.exitLoop, 0.0);
      v.x = pose.x;
      v.z = pose.z;
      v.headingRad = pose.headingRad;
    }
    return;
  }

  const seg = activeShopperSegment(v);
  if (!seg) return;

  const remaining = Math.max(0.0, seg.totalLength - v.segDist);
  let targetSpeed = seg.maxSpeedMps;
  let hardStop = false;
  let heldStopped = false;
  let blockedByPlayer = false;
  let nearestOtherGap = Infinity;

  if (seg.stopAtEnd) {
    targetSpeed = Math.min(
      targetSpeed,
      maxSafeSpeedForGap(remaining, SHOPPER_PARK_DECEL_MPS2),
    );
  }

  // Forward unit vector along actual direction of travel (flipped when reversing).
  const fx = Math.sin(v.headingRad);
  const fz = -Math.cos(v.headingRad);
  const tx = seg.reverse ? -fx : fx;
  const tz = seg.reverse ? -fz : fz;

  // Yield to other moving/waiting shopping cars ahead in the aisle or apron.
  for (const other of allVehicles) {
    if (other.id === v.id || other.role !== "shopper") continue;
    if (other.shopperState === "parked") continue;
    const gap = orientedObstacleGap(
      v.x,
      v.z,
      v.footprint.halfLength,
      v.footprint.halfWidth,
      tx,
      tz,
      other.x,
      other.z,
      other.headingRad,
      other.footprint.halfLength,
      other.footprint.halfWidth,
    );
    if (gap === null) continue;
    if (gap < nearestOtherGap) {
      nearestOtherGap = gap;
    }
    const followGap = SHOPPER_FOLLOW_GAP_M + v.speedMps * SHOPPER_FOLLOW_HEADWAY_SECS;
    const usableGap = gap - followGap;
    if (usableGap <= 0.0 || (v.speedMps < 0.25 && other.speedMps < 0.2 && gap <= SHOPPER_FOLLOW_GAP_M + 0.35)) {
      targetSpeed = 0.0;
      hardStop = true;
      heldStopped = true;
    } else {
      targetSpeed = Math.min(targetSpeed, maxSafeSpeedForGap(usableGap, v.perf.comfortDecel));
    }
  }

  // Stop safely if the player is blocking the aisle, apron, or stall ahead.
  if (playerValid) {
    const pGap = orientedObstacleGap(
      v.x,
      v.z,
      v.footprint.halfLength,
      v.footprint.halfWidth,
      tx,
      tz,
      player.x,
      player.z,
      player.headingRad,
      PLAYER_FOOTPRINT.halfLength,
      PLAYER_FOOTPRINT.halfWidth,
    );
    if (pGap !== null) {
      const followGap = SHOPPER_FOLLOW_GAP_M + v.speedMps * SHOPPER_FOLLOW_HEADWAY_SECS;
      const usableGap = pGap - followGap;
      if (usableGap <= 0.0 || (v.speedMps < 0.25 && pGap <= SHOPPER_FOLLOW_GAP_M + 0.35)) {
        targetSpeed = 0.0;
        hardStop = true;
        heldStopped = true;
        if (pGap < nearestOtherGap) {
          blockedByPlayer = true;
        }
      } else {
        targetSpeed = Math.min(targetSpeed, maxSafeSpeedForGap(usableGap, v.perf.comfortDecel));
      }
    }
  }

  // Integrate shopper speed gently.
  if (hardStop && targetSpeed === 0.0) {
    v.speedMps = Math.max(0.0, v.speedMps - v.perf.maxDecel * dt);
    v.braking = true;
  } else if (v.speedMps < targetSpeed) {
    v.speedMps = Math.min(targetSpeed, v.speedMps + 2.4 * dt);
    v.braking = false;
  } else if (v.speedMps > targetSpeed + 0.05) {
    const neededDecel = Math.min(
      v.perf.maxDecel,
      Math.max(SHOPPER_PARK_DECEL_MPS2, (v.speedMps - targetSpeed) * 2.6),
    );
    v.speedMps = Math.max(targetSpeed, v.speedMps - neededDecel * dt);
    v.braking = true;
  } else {
    v.braking = heldStopped;
  }

  // Polite single honk when held stationary by the player blocking the aisle.
  if (blockedByPlayer && v.speedMps <= BLOCKED_SPEED_EPS_MPS) {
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
  } else if (!blockedByPlayer && v.speedMps > SHOPPER_BLOCKED_RESET_SPEED_MPS) {
    v.blockedByPlayerSecs = 0.0;
    v.hasHonkedWhileBlocked = false;
  }

  const distance = v.speedMps * dt;
  const nextDist = v.segDist + distance;
  v.wheelSpinRad += (seg.reverse ? -distance : distance) / Math.max(v.perf.wheelRadius, 0.05);

  if (seg.stopAtEnd && nextDist >= seg.totalLength - 0.06) {
    v.segDist = seg.totalLength;
    const endPose = sampleSegment(seg, seg.totalLength);
    v.x = endPose.x;
    v.z = endPose.z;
    v.headingRad = endPose.headingRad;
    v.speedMps = 0.0;

    if (v.shopperState === "park-turn") {
      v.shopperState = "parked";
      v.parkTimer = plan.parkDurationSecs;
      v.braking = false;
    } else if (v.shopperState === "reverse-out") {
      v.shopperState = "shift-pause";
      v.shiftTimer = SHOPPER_SHIFT_PAUSE_SECS;
      v.braking = true;
    }
    return;
  }

  if (!seg.stopAtEnd && nextDist >= seg.totalLength) {
    const overflow = nextDist - seg.totalLength;
    if (v.shopperState === "approach") {
      v.shopperState = "park-turn";
      v.segDist = Math.min(overflow, plan.parkTurn.totalLength);
      const pose = sampleSegment(plan.parkTurn, v.segDist);
      v.x = pose.x;
      v.z = pose.z;
      v.headingRad = pose.headingRad;
    } else {
      v.shopperState = "approach";
      v.segDist = Math.min(overflow, plan.approach.totalLength);
      const pose = sampleSegment(plan.approach, v.segDist);
      v.x = pose.x;
      v.z = pose.z;
      v.headingRad = pose.headingRad;
    }
    return;
  }

  v.segDist = nextDist;
  const pose = sampleSegment(seg, v.segDist);
  v.x = pose.x;
  v.z = pose.z;
  v.headingRad = pose.headingRad;
}

/**
 * Pure Swedish right-hand traffic simulation synchronized with the boulevard
 * signal cycle, ICA Servett 30-car parking lot (parked + dynamic shopping cars),
 * and multi-circle player collision physics.
 */
export class TrafficSimulation {
  private cycleTime: number;
  private readonly vehicles: InternalTrafficVehicle[];

  constructor(options: TrafficSimulationOptions = {}) {
    const initialTime = options.initialCycleTimeSecs ?? INITIAL_CYCLE_TIME_SECS;
    this.cycleTime = Number.isFinite(initialTime)
      ? remEuclid(initialTime, SIGNAL_CYCLE_SECS)
      : INITIAL_CYCLE_TIME_SECS;
    const useDefaults = options.vehicles === undefined;
    const roadSeeds = options.vehicles ?? defaultTrafficSeeds();
    const parkedSeeds = options.parkedCars ?? (useDefaults ? defaultParkedCarSeeds() : []);
    const shopperSeeds = options.shoppers ?? (useDefaults ? defaultShopperCarSeeds() : []);
    this.vehicles = [
      ...roadSeeds.map(createVehicle),
      ...parkedSeeds.map(createParkedVehicle),
      ...shopperSeeds.map(createShopperVehicle),
    ];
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

    // 1. Advance every traffic vehicle according to role (road, parked, shopper).
    for (let i = 0; i < this.vehicles.length; i += 1) {
      const v = this.vehicles[i]!;
      v.honkCooldown = Math.max(0.0, v.honkCooldown - dt);
      v.honkVisualTimer = Math.max(0.0, v.honkVisualTimer - dt);
      v.honking = v.honkVisualTimer > 0.0;

      if (v.pauseTimer > 0.0) {
        v.pauseTimer = Math.max(0.0, v.pauseTimer - dt);
        v.speedMps = Math.max(0.0, v.speedMps - v.perf.maxDecel * dt);
        v.braking = v.role !== "parked" || v.pauseTimer > 0.0;
        continue;
      }

      if (v.role === "parked") {
        v.speedMps = 0.0;
        v.braking = false;
        continue;
      }

      if (v.role === "shopper") {
        stepShopperVehicle(v, this.vehicles, player, playerValid, dt, honks);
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

      // Following distance behind other road traffic vehicles in the same lane & direction.
      const followGap = BASE_FOLLOW_GAP_M + v.speedMps * FOLLOW_HEADWAY_SECS;
      let heldStopped = false;
      let blockedByPlayer = false;
      let nearestTrafficDeltaS = Infinity;
      for (let j = 0; j < this.vehicles.length; j += 1) {
        if (i === j) continue;
        const other = this.vehicles[j]!;
        if (
          other.role !== "road" ||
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
