export interface TerrainOrientation {
  readonly y: number;
  readonly pitchRad: number;
  readonly rollRad: number;
}

const ROUNDABOUT_FLAT_INNER_R = 20;
const ROUNDABOUT_FLAT_OUTER_R = 34;

const OUTER_HILLS_INNER_R = 78;
const OUTER_HILLS_OUTER_R = 138;

const MIN_SCENIC_HILL_M = 4.0;
const MAX_SCENIC_HILL_M = 12.0;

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

/**
 * Deterministic rolling Swedish countryside heightfield (meters).
 *
 * - Central roundabout (`r <= 20`) stays level at `y = 0`.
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

  return roundaboutFlatness * rolling + scenicHills;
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
