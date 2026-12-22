import { describe, expect, it } from "vitest";
import { INITIAL_DRIVE_SNAPSHOT, type DriveSnapshot } from "../types/drive";
import { grassBumpOffset, terrainHeight, terrainOrientation } from "./terrain";
import {
  COCKPIT_BASE_FOV_DEG,
  COCKPIT_EYE_BACK_M,
  COCKPIT_EYE_HEIGHT_M,
  DRIVER_SEAT_OFFSET_X,
  MAX_DYNAMIC_FOV_BOOST_DEG,
  THIRD_PERSON_BASE_FOV_DEG,
  THIRD_PERSON_DISTANCE_M,
  THIRD_PERSON_HEIGHT_M,
  computeCameraTarget,
  createInitialCameraState,
  headingVectors,
  stepCameraRig,
} from "./camera";

function makeSnapshot(overrides: Partial<DriveSnapshot> = {}): DriveSnapshot {
  return {
    ...INITIAL_DRIVE_SNAPSHOT,
    ...overrides,
  };
}

function expectFiniteVec(vec: { x: number; y: number; z: number }): void {
  expect(Number.isFinite(vec.x)).toBe(true);
  expect(Number.isFinite(vec.y)).toBe(true);
  expect(Number.isFinite(vec.z)).toBe(true);
}

describe("headingVectors", () => {
  it("maps headingRad = 0 to -Z forward and +X right", () => {
    const { forward, right } = headingVectors(0);
    expect(forward.x).toBeCloseTo(0);
    expect(forward.z).toBeCloseTo(-1);
    expect(right.x).toBeCloseTo(1);
    expect(right.z).toBeCloseTo(0);
  });

  it("turns clockwise from above for positive headingRad", () => {
    const { forward, right } = headingVectors(Math.PI / 2);
    expect(forward.x).toBeCloseTo(1);
    expect(forward.z).toBeCloseTo(0);
    expect(right.x).toBeCloseTo(0);
    expect(right.z).toBeCloseTo(1);
  });

  it("sanitizes non-finite heading to zero", () => {
    const { forward } = headingVectors(Number.NaN);
    expect(forward.x).toBeCloseTo(0);
    expect(forward.z).toBeCloseTo(-1);
  });
});

describe("computeCameraTarget", () => {
  it("places cockpit eye at driver offset looking down car heading", () => {
    const snapshot = makeSnapshot({ x: 12, z: 0, headingRad: 0, cameraMode: "cockpit" });
    const pose = computeCameraTarget(snapshot);

    expect(pose.position.x).toBeCloseTo(12 + DRIVER_SEAT_OFFSET_X);
    expect(pose.position.y).toBeCloseTo(COCKPIT_EYE_HEIGHT_M);
    expect(pose.position.z).toBeCloseTo(COCKPIT_EYE_BACK_M);
    expect(pose.lookAt.x).toBeCloseTo(12 + DRIVER_SEAT_OFFSET_X);
    expect(pose.lookAt.z).toBeLessThan(pose.position.z);
    expect(pose.up.y).toBeCloseTo(1);
    expect(pose.fovDeg).toBeCloseTo(COCKPIT_BASE_FOV_DEG);
  });

  it("keeps cockpit eye aligned across arbitrary positions and yaws on hills", () => {
    const heading = Math.PI / 3;
    const snapshot = makeSnapshot({
      x: -22,
      z: 48,
      headingRad: heading,
      cameraMode: "cockpit",
    });
    const pose = computeCameraTarget(snapshot);
    const orient = terrainOrientation(-22, 48, heading);
    const { forward } = headingVectors(heading);

    // Horizontal look direction matches car heading closely (gentle hill pitch/roll).
    const viewDx = pose.lookAt.x - pose.position.x;
    const viewDz = pose.lookAt.z - pose.position.z;
    const viewLen = Math.hypot(viewDx, viewDz);
    expect(viewDx / viewLen).toBeCloseTo(forward.x, 1);
    expect(viewDz / viewLen).toBeCloseTo(forward.z, 1);
    // Cockpit eye rides the terrain elevation at the car position.
    expect(pose.position.y).toBeCloseTo(orient.y + COCKPIT_EYE_HEIGHT_M, 1);
    expect(pose.up.y).toBeGreaterThan(0.95);
    expect(Math.hypot(pose.up.x, pose.up.y, pose.up.z)).toBeCloseTo(1, 5);
  });

  it("follows hill elevation and pitch in both cockpit and third-person modes", () => {
    // Pick a sloped spot on the outer ring boulevard.
    const x = 65;
    const z = 0;
    const heading = 0;
    const orient = terrainOrientation(x, z, heading);
    expect(Math.abs(orient.y)).toBeGreaterThan(0.5);

    const cockpit = computeCameraTarget(
      makeSnapshot({ x, z, headingRad: heading, cameraMode: "cockpit" }),
    );
    expect(cockpit.position.y).toBeCloseTo(orient.y + COCKPIT_EYE_HEIGHT_M, 1);

    const chase = computeCameraTarget(
      makeSnapshot({ x, z, headingRad: heading, cameraMode: "third-person" }),
    );
    const expectedChaseY =
      orient.y -
      THIRD_PERSON_DISTANCE_M * Math.sin(orient.pitchRad) +
      THIRD_PERSON_HEIGHT_M * Math.cos(orient.pitchRad);
    expect(chase.position.y).toBeGreaterThanOrEqual(terrainHeight(chase.position.x, chase.position.z) + 1.25 - 1e-6);
    expect(chase.position.y).toBeCloseTo(expectedChaseY, 3);
  });

  it("places third-person camera behind and above the car on flat roundabout", () => {
    const snapshot = makeSnapshot({ x: 8, z: -6, headingRad: Math.PI / 2, cameraMode: "third-person" });
    const pose = computeCameraTarget(snapshot);

    expect(pose.position.x).toBeCloseTo(8 - THIRD_PERSON_DISTANCE_M);
    expect(pose.position.y).toBeCloseTo(THIRD_PERSON_HEIGHT_M);
    expect(pose.position.z).toBeCloseTo(-6);
    expect(pose.lookAt.x).toBeGreaterThan(8);
    expect(pose.up.y).toBeCloseTo(1);
    expect(pose.fovDeg).toBeCloseTo(THIRD_PERSON_BASE_FOV_DEG);
  });

  it("gently widens FOV with speed and caps the boost", () => {
    const stopped = computeCameraTarget(makeSnapshot({ speedMps: 0, cameraMode: "third-person" }));
    const fast = computeCameraTarget(makeSnapshot({ speedMps: 100, cameraMode: "third-person" }));
    expect(fast.fovDeg).toBeCloseTo(stopped.fovDeg + MAX_DYNAMIC_FOV_BOOST_DEG);
  });

  it("applies bumpy grass suspension jounce in both cockpit and third-person views", () => {
    const x = 36.0;
    const z = 34.0;
    const heading = 0.25;
    const speedMps = 12;
    const wheelSpinRad = 4.2;

    const bump = grassBumpOffset(x, z, speedMps, wheelSpinRad);
    expect(Math.abs(bump.yOffset)).toBeGreaterThan(0.005);

    const cockpitStill = computeCameraTarget(
      makeSnapshot({ x, z, headingRad: heading, speedMps: 0, wheelSpinRad, cameraMode: "cockpit" }),
    );
    const cockpitMoving = computeCameraTarget(
      makeSnapshot({ x, z, headingRad: heading, speedMps, wheelSpinRad, cameraMode: "cockpit" }),
    );
    expect(cockpitMoving.position.y).not.toBeCloseTo(cockpitStill.position.y, 4);
    expect(cockpitMoving.up.x).not.toBeCloseTo(cockpitStill.up.x, 4);

    const chaseStill = computeCameraTarget(
      makeSnapshot({ x, z, headingRad: heading, speedMps: 0, wheelSpinRad, cameraMode: "third-person" }),
    );
    const chaseMoving = computeCameraTarget(
      makeSnapshot({ x, z, headingRad: heading, speedMps, wheelSpinRad, cameraMode: "third-person" }),
    );
    expect(chaseMoving.position.y).not.toBeCloseTo(chaseStill.position.y, 4);
    expect(chaseMoving.lookAt.y).not.toBeCloseTo(chaseStill.lookAt.y, 4);
  });
});

describe("stepCameraRig", () => {
  it("snaps cleanly on initial step without lerping from defaults", () => {
    const initial = createInitialCameraState();
    const snapshot = makeSnapshot({ x: 65, z: 12, headingRad: 0.4, cameraMode: "cockpit" });
    const { state, pose } = stepCameraRig(initial, snapshot, 1 / 60);
    const target = computeCameraTarget(snapshot);

    expect(state.initialized).toBe(true);
    expect(pose.position).toEqual(target.position);
    expect(pose.lookAt).toEqual(target.lookAt);
  });

  it("snaps immediately on cockpit <-> third-person mode switch", () => {
    const start = createInitialCameraState();
    const cockpitSnap = makeSnapshot({ x: 65, z: 0, cameraMode: "cockpit" });
    const afterCockpit = stepCameraRig(start, cockpitSnap, 1 / 60);

    const chaseSnap = makeSnapshot({ x: 65, z: 0, cameraMode: "third-person" });
    const afterSwitch = stepCameraRig(afterCockpit.state, chaseSnap, 1 / 60);
    const chaseTarget = computeCameraTarget(chaseSnap);

    expect(afterSwitch.state.mode).toBe("third-person");
    expect(afterSwitch.pose.position).toEqual(chaseTarget.position);
    expect(afterSwitch.pose.lookAt).toEqual(chaseTarget.lookAt);

    const backToCockpit = stepCameraRig(afterSwitch.state, cockpitSnap, 1 / 60);
    const cockpitTarget = computeCameraTarget(cockpitSnap);
    expect(backToCockpit.state.mode).toBe("cockpit");
    expect(backToCockpit.pose.position).toEqual(cockpitTarget.position);
  });

  it("smoothly damps third-person chase camera toward target across frames", () => {
    const start = createInitialCameraState();
    const s0 = makeSnapshot({ x: 0, z: 0, headingRad: 0, cameraMode: "third-person" });
    let { state } = stepCameraRig(start, s0, 1 / 60);

    const moved = makeSnapshot({ x: 0, z: -10, headingRad: 0, cameraMode: "third-person" });
    const target = computeCameraTarget(moved);

    const step1 = stepCameraRig(state, moved, 1 / 60);
    expect(step1.pose.position.z).toBeLessThan(0 + THIRD_PERSON_DISTANCE_M);
    expect(step1.pose.position.z).toBeGreaterThan(target.position.z);

    state = step1.state;
    for (let i = 0; i < 60; i += 1) {
      state = stepCameraRig(state, moved, 1 / 60).state;
    }
    expect(state.position.z).toBeCloseTo(target.position.z, 2);
  });

  it("handles zero, negative, NaN, and huge dtSecs safely", () => {
    const start = createInitialCameraState();
    const s0 = makeSnapshot({ x: 0, z: 0, cameraMode: "third-person" });
    const { state } = stepCameraRig(start, s0, 1 / 60);
    const moved = makeSnapshot({ x: 20, z: -15, headingRad: 0.7, cameraMode: "third-person" });

    for (const badDt of [0, -1, Number.NaN, Number.POSITIVE_INFINITY, 9999]) {
      const result = stepCameraRig(state, moved, badDt);
      expectFiniteVec(result.pose.position);
      expectFiniteVec(result.pose.lookAt);
      expect(Number.isFinite(result.pose.fovDeg)).toBe(true);
    }

    const zeroDtResult = stepCameraRig(state, moved, 0);
    expect(zeroDtResult.pose.position).toEqual(state.position);
    expect(zeroDtResult.pose.lookAt).toEqual(state.lookAt);
  });

  it("sanitizes non-finite snapshot coordinates and speed", () => {
    const start = createInitialCameraState();
    const broken = makeSnapshot({
      x: Number.NaN,
      z: Number.POSITIVE_INFINITY,
      headingRad: Number.NaN,
      speedMps: Number.NaN,
      cameraMode: "third-person",
    });
    const result = stepCameraRig(start, broken, 1 / 60);
    expectFiniteVec(result.pose.position);
    expectFiniteVec(result.pose.lookAt);
    expect(Number.isFinite(result.pose.fovDeg)).toBe(true);
  });
});
