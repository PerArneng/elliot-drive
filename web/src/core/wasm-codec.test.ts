import { describe, expect, it } from "vitest";
import {
  decodeCameraMode,
  decodeDriveGear,
  decodeSnapshot,
  decodeWorldLayout,
} from "./wasm-codec";

describe("wasm-codec", () => {
  it("decodes a valid 11-float snapshot in wire order", () => {
    const raw = new Float32Array([
      1.0, 2.0, 0.5, 12.5, -0.25, 0.75, 0.25, 1, 1, 42.0, 0.5,
    ]);
    expect(decodeSnapshot(raw)).toEqual({
      x: 1.0,
      z: 2.0,
      headingRad: 0.5,
      speedMps: 12.5,
      steeringAngleRad: -0.25,
      throttle: 0.75,
      brake: 0.25,
      gear: "drive",
      cameraMode: "third-person",
      wheelSpinRad: 42.0,
      roadProgress: 0.5,
    });
  });

  it("rejects short, long, and invalid-enum snapshots", () => {
    expect(decodeSnapshot(new Float32Array(10))).toBeNull();
    expect(decodeSnapshot(new Float32Array(12))).toBeNull();

    const badGear = new Float32Array(11);
    badGear[7] = 9;
    expect(decodeSnapshot(badGear)).toBeNull();

    const badCamera = new Float32Array(11);
    badCamera[8] = 2;
    expect(decodeSnapshot(badCamera)).toBeNull();

    expect(decodeCameraMode(0)).toBe("cockpit");
    expect(decodeCameraMode(7)).toBeNull();
    expect(decodeDriveGear(2)).toBe("reverse");
    expect(decodeDriveGear(-1)).toBeNull();
  });

  it("decodes a valid world layout with obstacles", () => {
    const raw = new Float32Array([
      120, 60, 14, 2, 10, -20, 2.5, 1, -5, 15, 4, 3,
    ]);
    expect(decodeWorldLayout(raw)).toEqual({
      worldRadius: 120,
      roadRadius: 60,
      roadWidth: 14,
      obstacles: [
        { x: 10, z: -20, radius: 2.5, kind: 1 },
        { x: -5, z: 15, radius: 4, kind: 3 },
      ],
    });
  });

  it("rejects malformed world layouts", () => {
    expect(decodeWorldLayout(new Float32Array([120, 60, 14]))).toBeNull();
    expect(decodeWorldLayout(new Float32Array([120, 60, 14, 1, 0, 0]))).toBeNull();
    expect(decodeWorldLayout(new Float32Array([120, 60, 14, -1]))).toBeNull();
    expect(decodeWorldLayout(new Float32Array([120, 60, 14, 1.5]))).toBeNull();
  });
});
