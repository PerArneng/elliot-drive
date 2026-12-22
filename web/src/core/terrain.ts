export type SurfaceType = "asphalt" | "grass";

export interface TerrainOrientation {
  readonly y: number;
  readonly pitchRad: number;
  readonly rollRad: number;
}

export interface GrassBumpOffset {
  readonly yOffset: number;
  readonly pitchOffset: number;
  readonly rollOffset: number;
}

const ROUNDABOUT_FLAT_INNER_R = 20;
const ROUNDABOUT_FLAT_OUTER_R = 34;

const OUTER_HILLS_INNER_R = 78;
const OUTER_HILLS_OUTER_R = 138;

const MIN_SCENIC_HILL_M = 4.0;
const MAX_SCENIC_HILL_M = 12.0;

/** Flat commercial plaza terrace bounds (ICA Servett, 30-car lot, McDonald's drive-through). */
const PLAZA_TERRACE_MIN_X = 72;
const PLAZA_TERRACE_MAX_X = 118;
const PLAZA_TERRACE_MIN_Z = -44;
const PLAZA_TERRACE_MAX_Z = 34;
const PLAZA_TERRACE_TRANSITION_M = 7;

/** Drivable asphalt surface geometry constants. */
const OUTER_RING_MIN_R = 57.5;
const OUTER_RING_MAX_R = 72.5;
const AVENUE_HALF_WIDTH_M = 6.5;
const AVENUE_MAX_R = 73;
const ROUNDABOUT_ROAD_MIN_R = 9.5;
const ROUNDABOUT_ROAD_MAX_R = 22.5;
const PLAZA_ASPHALT_MIN_X = 70;
const PLAZA_ASPHALT_MAX_X = 114;
const PLAZA_ASPHALT_MIN_Z = -41;
const PLAZA_ASPHALT_MAX_Z = 30;

/** Grass suspension jounce tuning. */
const GRASS_BUMP_MIN_SPEED_MPS = 0.4;
const GRASS_BUMP_MAX_Y_M = 0.055;
const GRASS_BUMP_MAX_PITCH_RAD = 0.022;
const GRASS_BUMP_MAX_ROLL_RAD = 0.032;

const ZERO_GRASS_BUMP: GrassBumpOffset = {
  yOffset: 0,
  pitchOffset: 0,
  rollOffset: 0,
};

/** Half-wheelbase and half-track sample offsets (m) for smooth vehicle pitch/roll. */
const SAMPLE_HALF_LENGTH_M = 1.4;
const SAMPLE_HALF_WIDTH_M = 0.9;

function finiteOrZero(value: number): number {
  return Number.isFinite(value) ? value : 0;
}

function clamp(value: number, min: number, max: number): number {
  if (value < min) {
    return min;
  }
  if (value > max) {
    return max;
  }
  return value;
}

function smoothstep(edge0: number, edge1: number, x: number): number {
  const span = edge1 - edge0;
  if (span <= 0) {
    return x >= edge1 ? 1 : 0;
  }
  const t = clamp((x - edge0) / span, 0, 1);
  return t * t * (3 - 2 * t);
}

function plazaTerraceBlend(x: number, z: number): number {
  const dx =
    x < PLAZA_TERRACE_MIN_X
      ? PLAZA_TERRACE_MIN_X - x
      : x > PLAZA_TERRACE_MAX_X
        ? x - PLAZA_TERRACE_MAX_X
        : 0;
  const dz =
    z < PLAZA_TERRACE_MIN_Z
      ? PLAZA_TERRACE_MIN_Z - z
      : z > PLAZA_TERRACE_MAX_Z
        ? z - PLAZA_TERRACE_MAX_Z
        : 0;
  const distOutside = Math.hypot(dx, dz);
  return smoothstep(0, PLAZA_TERRACE_TRANSITION_M, distOutside);
}

/**
 * Classifies the ground surface at `(x, z)` as `"asphalt"` (roads, roundabout,
 * commercial plaza parking lot & drive-through) or `"grass"` everywhere else.
 */
export function surfaceAt(x: number, z: number): SurfaceType {
  if (!Number.isFinite(x) || !Number.isFinite(z)) {
    return "asphalt";
  }

  const r = Math.hypot(x, z);
  if (r >= OUTER_RING_MIN_R && r <= OUTER_RING_MAX_R) {
    return "asphalt";
  }
  if ((Math.abs(x) <= AVENUE_HALF_WIDTH_M || Math.abs(z) <= AVENUE_HALF_WIDTH_M) && r <= AVENUE_MAX_R) {
    return "asphalt";
  }
  if (r >= ROUNDABOUT_ROAD_MIN_R && r <= ROUNDABOUT_ROAD_MAX_R) {
    return "asphalt";
  }
  if (
    x >= PLAZA_ASPHALT_MIN_X &&
    x <= PLAZA_ASPHALT_MAX_X &&
    z >= PLAZA_ASPHALT_MIN_Z &&
    z <= PLAZA_ASPHALT_MAX_Z
  ) {
    return "asphalt";
  }
  return "grass";
}

/**
 * Deterministic multi-frequency suspension jounce when driving off-road on grass.
 * Returns all zeros on asphalt or below 0.4 m/s.
 */
export function grassBumpOffset(
  x: number,
  z: number,
  speedMps: number,
  wheelSpinRad: number,
): GrassBumpOffset {
  if (!Number.isFinite(x) || !Number.isFinite(z) || !Number.isFinite(speedMps)) {
    return ZERO_GRASS_BUMP;
  }

  const absSpeed = Math.abs(speedMps);
  if (absSpeed < GRASS_BUMP_MIN_SPEED_MPS || surfaceAt(x, z) !== "grass") {
    return ZERO_GRASS_BUMP;
  }

  const spin = finiteOrZero(wheelSpinRad);
  const amp =
    smoothstep(GRASS_BUMP_MIN_SPEED_MPS, 4.5, absSpeed) * 0.55 +
    smoothstep(GRASS_BUMP_MIN_SPEED_MPS, 12.0, absSpeed) * 0.45;

  const heaveWave =
    0.5 * Math.sin(x * 1.15 + z * 0.87) +
    0.3 * Math.cos(x * 2.43 - z * 1.91 + 0.7) +
    0.2 * Math.sin(x * 4.1 + z * 3.6 + spin * 0.25);

  const pitchWave =
    0.55 * Math.sin(x * 1.42 - z * 1.18 + 1.1) +
    0.3 * Math.cos(x * 2.85 + z * 2.15 - 0.4) +
    0.15 * Math.sin(spin * 0.6 + x * 0.9);

  const rollWave =
    0.55 * Math.cos(x * 1.28 + z * 1.54 - 0.6) +
    0.3 * Math.sin(x * 2.67 - z * 2.31 + 1.4) +
    0.15 * Math.cos(spin * 0.55 - z * 0.95);

  return {
    yOffset: heaveWave * GRASS_BUMP_MAX_Y_M * amp,
    pitchOffset: pitchWave * GRASS_BUMP_MAX_PITCH_RAD * amp,
    rollOffset: rollWave * GRASS_BUMP_MAX_ROLL_RAD * amp,
  };
}

/**
 * Deterministic rolling Swedish countryside heightfield (meters).
 *
 * - Central roundabout (`r <= 20`) stays level at `y = 0`.
 * - Commercial plaza (`x ∈ [72, 118], z ∈ [-44, 34]`) stays flat at `y = 0`
 *   with a smooth 7m blend back into the surrounding hills.
 * - Drivable boulevard & connecting avenues roll smoothly within ~±3.2m (~5–8% slopes).
 * - Outside the ring road (`r > 78`), scenic Nordic hills rise +4m to +12m toward the treeline.
 */
export function terrainHeight(x: number, z: number): number {
  if (!Number.isFinite(x) || !Number.isFinite(z)) {
    return 0;
  }

  const r = Math.hypot(x, z);
  if (r <= ROUNDABOUT_FLAT_INNER_R) {
    return 0;
  }

  const plazaBlend = plazaTerraceBlend(x, z);
  if (plazaBlend <= 0) {
    return 0;
  }

  const roundaboutFlatness = smoothstep(ROUNDABOUT_FLAT_INNER_R, ROUNDABOUT_FLAT_OUTER_R, r);

  // Low-frequency asymmetric rolling hills across the drivable town grid (±3.2m peak).
  const rolling =
    2.1 * Math.sin(x * 0.029) * Math.cos(z * 0.024) +
    1.1 * Math.sin(z * 0.031 - 0.15) * Math.cos(x * 0.022);

  // Scenic outer Nordic ridges rising outside the outer ring road toward the pine treeline.
  const outerBlend = smoothstep(OUTER_HILLS_INNER_R, OUTER_HILLS_OUTER_R, r);
  const angle = Math.atan2(z, x);
  const scenicRaw =
    7.2 +
    2.8 * Math.sin(angle * 3.0 + 0.6) +
    1.6 * Math.cos(angle * 5.0 - 0.9) +
    1.4 * Math.sin(x * 0.021 + z * 0.019);
  const scenicHills = outerBlend * clamp(scenicRaw, MIN_SCENIC_HILL_M, MAX_SCENIC_HILL_M);

  return plazaBlend * (roundaboutFlatness * rolling + scenicHills);
}

/**
 * Computes vehicle ground elevation and orientation from finite differences along
 * forward `(sin(h), -cos(h))` and right `(cos(h), sin(h))`.
 *
 * Matches Three.js `rotation.order = "YXZ"`, `rotation.set(pitchRad, -headingRad, rollRad)`:
 * - Positive `pitchRad` tilts the nose (`-Z`) upward when driving uphill.
 * - Positive `rollRad` tilts the right side (`+X`) upward.
 */
export function terrainOrientation(
  x: number,
  z: number,
  headingRad: number,
): TerrainOrientation {
  const safeX = finiteOrZero(x);
  const safeZ = finiteOrZero(z);
  const heading = finiteOrZero(headingRad);

  const sinH = Math.sin(heading);
  const cosH = Math.cos(heading);

  const fwdX = sinH;
  const fwdZ = -cosH;
  const rightX = cosH;
  const rightZ = sinH;

  const y = terrainHeight(safeX, safeZ);
  const yFront = terrainHeight(
    safeX + fwdX * SAMPLE_HALF_LENGTH_M,
    safeZ + fwdZ * SAMPLE_HALF_LENGTH_M,
  );
  const yBack = terrainHeight(
    safeX - fwdX * SAMPLE_HALF_LENGTH_M,
    safeZ - fwdZ * SAMPLE_HALF_LENGTH_M,
  );
  const yRight = terrainHeight(
    safeX + rightX * SAMPLE_HALF_WIDTH_M,
    safeZ + rightZ * SAMPLE_HALF_WIDTH_M,
  );
  const yLeft = terrainHeight(
    safeX - rightX * SAMPLE_HALF_WIDTH_M,
    safeZ - rightZ * SAMPLE_HALF_WIDTH_M,
  );

  const pitchRad = Math.atan2(yFront - yBack, 2 * SAMPLE_HALF_LENGTH_M);
  const rollRad = Math.atan2(yRight - yLeft, 2 * SAMPLE_HALF_WIDTH_M);

  return { y, pitchRad, rollRad };
}
