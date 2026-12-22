import type { DriveSnapshot } from "../types/drive";
import { surfaceAt } from "./terrain";

export const IDLE_RPM = 720;
export const MAX_RPM = 4200;
export const MAX_REVERSE_RPM = 2600;
export const MAX_FORWARD_SPEED_MPS = 24.0;
export const MAX_AUDIO_DT_SECS = 0.25;

// Gentle 4-speed automatic gear curve tuned for a warm, torquey Volvo-inspired feel.
const UPSHIFT_SPEEDS_MPS = [6.0, 11.8, 17.8] as const;
const DOWNSHIFT_SPEEDS_MPS = [4.2, 9.2, 14.5] as const;
const GEAR_RPM_PER_MPS = [430, 235, 158, 120] as const;
const REVERSE_RPM_PER_MPS = 220;

const SHIFT_DIP_DURATION_SECS = 0.22;
const SHIFT_COOLDOWN_SECS = 0.35;

const BASE_FREQ_IDLE_HZ = 36;
const BASE_FREQ_SPAN_HZ = 74; // 36 Hz -> 110 Hz
const HARMONIC_MULTIPLIER = 2.5; // Warm inline-5 style half-order harmonic

const FILTER_CUTOFF_IDLE_HZ = 200;
const FILTER_CUTOFF_RPM_SPAN_HZ = 165;
const FILTER_CUTOFF_LOAD_SPAN_HZ = 195; // 200 Hz idle -> 560 Hz full power (3rd-person)
const COCKPIT_MUFFLE_FACTOR = 0.75; // ~25% more muffled inside cockpit (150 Hz -> 420 Hz)

const ENGINE_GAIN_IDLE = 0.14;
const ENGINE_GAIN_RPM_SPAN = 0.08;
const ENGINE_GAIN_LOAD_SPAN = 0.12; // 0.14 idle -> 0.34 max
const ROAD_GAIN_MAX = 0.08;

const GRASS_MIN_SPEED_MPS = 0.2;
const GRASS_GAIN_MIN = 0.04;
const GRASS_GAIN_MAX = 0.28;
const GRASS_CUTOFF_MIN_HZ = 240;
const GRASS_CUTOFF_MAX_HZ = 620;

export interface EngineAudioState {
  readonly rpm: number;
  readonly load: number;
  readonly gearIndex: number;
  readonly shiftTimerSecs: number;
  readonly shiftCooldownSecs: number;
}

export interface EngineAudioParams {
  readonly rpm: number;
  readonly gearIndex: number;
  readonly baseFreqHz: number;
  readonly harmonicFreqHz: number;
  readonly filterCutoffHz: number;
  readonly engineGain: number;
  readonly roadGain: number;
  readonly grassGain: number;
  readonly grassCutoffHz: number;
}

export interface EngineAudioStepResult {
  readonly state: EngineAudioState;
  readonly params: EngineAudioParams;
}

function clamp(value: number, min: number, max: number): number {
  return Math.max(min, Math.min(max, value));
}

function sanitizeFinite(value: number, fallback: number): number {
  return Number.isFinite(value) ? value : fallback;
}

function sanitizeDt(dtSecs: number): number {
  if (!Number.isFinite(dtSecs) || dtSecs <= 0) {
    return 0;
  }
  return Math.min(dtSecs, MAX_AUDIO_DT_SECS);
}

function sanitizeGearIndex(rawGear: number): number {
  if (!Number.isFinite(rawGear)) {
    return 1;
  }
  return clamp(Math.round(rawGear), 1, GEAR_RPM_PER_MPS.length);
}

function smoothToward(
  current: number,
  target: number,
  ratePerSec: number,
  dtSecs: number,
): number {
  if (dtSecs <= 0) {
    return current;
  }
  const alpha = 1 - Math.exp(-ratePerSec * dtSecs);
  return current + (target - current) * alpha;
}

export function createEngineAudioState(): EngineAudioState {
  return {
    rpm: IDLE_RPM,
    load: 0,
    gearIndex: 1,
    shiftTimerSecs: 0,
    shiftCooldownSecs: 0,
  };
}

function selectDriveGear(
  currentGear: number,
  absSpeedMps: number,
  cooldownSecs: number,
): { readonly gearIndex: number; readonly upshifted: boolean; readonly shifted: boolean } {
  if (cooldownSecs > 0) {
    return { gearIndex: currentGear, upshifted: false, shifted: false };
  }

  let nextGear = currentGear;
  const upshiftThreshold = UPSHIFT_SPEEDS_MPS[currentGear - 1];
  if (upshiftThreshold !== undefined && absSpeedMps >= upshiftThreshold) {
    nextGear = Math.min(GEAR_RPM_PER_MPS.length, currentGear + 1);
  } else {
    const downshiftThreshold = DOWNSHIFT_SPEEDS_MPS[currentGear - 2];
    if (downshiftThreshold !== undefined && absSpeedMps <= downshiftThreshold) {
      nextGear = Math.max(1, currentGear - 1);
    }
  }

  return {
    gearIndex: nextGear,
    upshifted: nextGear > currentGear,
    shifted: nextGear !== currentGear,
  };
}

function computeParams(
  rpm: number,
  load: number,
  gearIndex: number,
  absSpeedMps: number,
  cameraMode: DriveSnapshot["cameraMode"],
  x: number,
  z: number,
): EngineAudioParams {
  const rpmNorm = clamp((rpm - IDLE_RPM) / (MAX_RPM - IDLE_RPM), 0, 1);
  const clampedLoad = clamp(load, 0, 1);

  const baseFreqHz = BASE_FREQ_IDLE_HZ + rpmNorm * BASE_FREQ_SPAN_HZ;
  const harmonicFreqHz = baseFreqHz * HARMONIC_MULTIPLIER;

  const openCutoffHz =
    FILTER_CUTOFF_IDLE_HZ +
    rpmNorm * FILTER_CUTOFF_RPM_SPAN_HZ +
    clampedLoad * FILTER_CUTOFF_LOAD_SPAN_HZ;
  const muffleScale = cameraMode === "cockpit" ? COCKPIT_MUFFLE_FACTOR : 1.0;
  const filterCutoffHz = openCutoffHz * muffleScale;

  const engineGain = clamp(
    ENGINE_GAIN_IDLE +
      rpmNorm * ENGINE_GAIN_RPM_SPAN +
      clampedLoad * ENGINE_GAIN_LOAD_SPAN,
    ENGINE_GAIN_IDLE,
    ENGINE_GAIN_IDLE + ENGINE_GAIN_RPM_SPAN + ENGINE_GAIN_LOAD_SPAN,
  );

  const speedNorm = clamp(absSpeedMps / MAX_FORWARD_SPEED_MPS, 0, 1);
  const roadGain = Math.pow(speedNorm, 1.15) * ROAD_GAIN_MAX;

  const onGrass = surfaceAt(x, z) === "grass";
  const grassGain =
    onGrass && absSpeedMps >= GRASS_MIN_SPEED_MPS
      ? clamp(
          GRASS_GAIN_MIN + Math.pow(speedNorm, 0.9) * (GRASS_GAIN_MAX - GRASS_GAIN_MIN),
          GRASS_GAIN_MIN,
          GRASS_GAIN_MAX,
        )
      : 0;
  const grassCutoffHz = clamp(
    GRASS_CUTOFF_MIN_HZ + speedNorm * (GRASS_CUTOFF_MAX_HZ - GRASS_CUTOFF_MIN_HZ),
    GRASS_CUTOFF_MIN_HZ,
    GRASS_CUTOFF_MAX_HZ,
  );

  return {
    rpm,
    gearIndex,
    baseFreqHz,
    harmonicFreqHz,
    filterCutoffHz,
    engineGain,
    roadGain,
    grassGain,
    grassCutoffHz,
  };
}

export function stepEngineAudio(
  state: EngineAudioState,
  snapshot: DriveSnapshot,
  dtSecs: number,
): EngineAudioStepResult {
  const dt = sanitizeDt(dtSecs);
  const prevRpm = clamp(sanitizeFinite(state.rpm, IDLE_RPM), IDLE_RPM, MAX_RPM);
  const prevLoad = clamp(sanitizeFinite(state.load, 0), 0, 1);
  const prevGear = sanitizeGearIndex(state.gearIndex);
  const prevShiftTimer = Math.max(0, sanitizeFinite(state.shiftTimerSecs, 0));
  const prevCooldown = Math.max(0, sanitizeFinite(state.shiftCooldownSecs, 0));

  const speedMps = sanitizeFinite(snapshot.speedMps, 0);
  const absSpeedMps = Math.abs(speedMps);
  const rawThrottle = clamp(sanitizeFinite(snapshot.throttle, 0), 0, 1);

  let nextGear = 1;
  let shiftTimerSecs = Math.max(0, prevShiftTimer - dt);
  let shiftCooldownSecs = Math.max(0, prevCooldown - dt);
  let targetRpm = IDLE_RPM;

  if (snapshot.gear === "drive") {
    const selection = selectDriveGear(prevGear, absSpeedMps, shiftCooldownSecs);
    nextGear = selection.gearIndex;
    if (selection.shifted && dt > 0) {
      shiftCooldownSecs = SHIFT_COOLDOWN_SECS;
      if (selection.upshifted) {
        shiftTimerSecs = SHIFT_DIP_DURATION_SECS;
      }
    }
    const rpmPerMps = GEAR_RPM_PER_MPS[nextGear - 1] ?? GEAR_RPM_PER_MPS[0];
    const effectiveThrottle = shiftTimerSecs > 0 ? rawThrottle * 0.3 : rawThrottle;
    targetRpm = clamp(
      IDLE_RPM + absSpeedMps * rpmPerMps + effectiveThrottle * 460,
      IDLE_RPM,
      MAX_RPM,
    );
  } else if (snapshot.gear === "reverse") {
    nextGear = 1;
    shiftTimerSecs = 0;
    shiftCooldownSecs = 0;
    targetRpm = clamp(
      IDLE_RPM + absSpeedMps * REVERSE_RPM_PER_MPS + rawThrottle * 320,
      IDLE_RPM,
      MAX_REVERSE_RPM,
    );
  } else {
    nextGear = 1;
    shiftTimerSecs = 0;
    shiftCooldownSecs = 0;
    targetRpm = clamp(IDLE_RPM + rawThrottle * 320, IDLE_RPM, MAX_RPM);
  }

  const targetLoad = shiftTimerSecs > 0 ? rawThrottle * 0.35 : rawThrottle;
  const loadRate = targetLoad > prevLoad ? 9.0 : 6.0;
  const rpmRate =
    shiftTimerSecs > 0 ? 7.5 : targetRpm > prevRpm ? 6.5 : 4.2;

  const nextLoad = clamp(smoothToward(prevLoad, targetLoad, loadRate, dt), 0, 1);
  const nextRpm = clamp(smoothToward(prevRpm, targetRpm, rpmRate, dt), IDLE_RPM, MAX_RPM);

  const nextState: EngineAudioState = {
    rpm: nextRpm,
    load: nextLoad,
    gearIndex: nextGear,
    shiftTimerSecs,
    shiftCooldownSecs,
  };

  const x = sanitizeFinite(snapshot.x, 0);
  const z = sanitizeFinite(snapshot.z, 0);
  const params = computeParams(
    nextRpm,
    nextLoad,
    nextGear,
    absSpeedMps,
    snapshot.cameraMode,
    x,
    z,
  );

  return { state: nextState, params };
}
