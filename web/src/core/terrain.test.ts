import { describe, expect, it } from "vitest";
import { terrainHeight, terrainOrientation } from "./terrain";

describe("terrainHeight", () => {
  it("keeps the central roundabout completely flat at y = 0 for r <= 20", () => {
    expect(terrainHeight(0, 0)).toBe(0);
    for (let angle = 0; angle < Math.PI * 2; angle += Math.PI / 8) {
      for (const r of [5, 10, 15]) {
        expect(terrainHeight(Math.cos(angle) * r, Math.sin(angle) * r)).toBe(0);
      }
      expect(terrainHeight(Math.cos(angle) * 20, Math.sin(angle) * 20)).toBeCloseTo(0, 12);
    }
  });

  it("produces smooth, drivable rolling hills along the outer ring boulevard (r = 65)", () => {
    const r = 65;
    let minH = Number.POSITIVE_INFINITY;
    let maxH = Number.NEGATIVE_INFINITY;
    let maxSlope = 0;

    const samples = 256;
    for (let i = 0; i < samples; i += 1) {
      const a0 = (i / samples) * Math.PI * 2;
      const a1 = ((i + 1) / samples) * Math.PI * 2;
      const x0 = Math.cos(a0) * r;
      const z0 = Math.sin(a0) * r;
      const x1 = Math.cos(a1) * r;
      const z1 = Math.sin(a1) * r;
      const h0 = terrainHeight(x0, z0);
      const h1 = terrainHeight(x1, z1);

      minH = Math.min(minH, h0);
      maxH = Math.max(maxH, h0);
      const dist = Math.hypot(x1 - x0, z1 - z0);
      maxSlope = Math.max(maxSlope, Math.abs(h1 - h0) / dist);
    }

    expect(maxH - minH).toBeGreaterThan(2.0);
    expect(minH).toBeGreaterThanOrEqual(-3.25);
    expect(maxH).toBeLessThanOrEqual(3.25);
    // Keep boulevard grades gentle and realistic (under ~10%).
    expect(maxSlope).toBeLessThan(0.1);
  });

  it("rises into taller scenic Nordic hills outside the ring road (r > 78)", () => {
    const r = 140;
    let minH = Number.POSITIVE_INFINITY;
    let maxH = Number.NEGATIVE_INFINITY;

    for (let i = 0; i < 64; i += 1) {
      const a = (i / 64) * Math.PI * 2;
      const h = terrainHeight(Math.cos(a) * r, Math.sin(a) * r);
      minH = Math.min(minH, h);
      maxH = Math.max(maxH, h);
    }

    expect(maxH).toBeGreaterThan(8.0);
    expect(minH).toBeGreaterThan(0.5);
    expect(maxH).toBeLessThanOrEqual(15.5);
  });

  it("returns 0 for non-finite inputs", () => {
    expect(terrainHeight(Number.NaN, 50)).toBe(0);
    expect(terrainHeight(50, Number.NaN)).toBe(0);
    expect(terrainHeight(Number.POSITIVE_INFINITY, 0)).toBe(0);
    expect(terrainHeight(0, Number.NEGATIVE_INFINITY)).toBe(0);
  });

  it("is deterministic across repeated queries", () => {
    expect(terrainHeight(65, -18.5)).toBe(terrainHeight(65, -18.5));
    expect(terrainHeight(-42.3, 88.1)).toBe(terrainHeight(-42.3, 88.1));
  });
});

describe("terrainOrientation", () => {
  it("reports level zero pitch and roll on the flat central roundabout", () => {
    const o = terrainOrientation(0, 0, 0.7);
    expect(o.y).toBe(0);
    expect(o.pitchRad).toBe(0);
    expect(o.rollRad).toBe(0);
  });

  it("matches forward slope sign (positive pitchRad = nose up) and right slope sign (positive rollRad)", () => {
    const x = 65;
    const z = 12;
    const heading = 0.4;
    const orient = terrainOrientation(x, z, heading);

    const fwdX = Math.sin(heading);
    const fwdZ = -Math.cos(heading);
    const rightX = Math.cos(heading);
    const rightZ = Math.sin(heading);

    const eps = 0.25;
    const forwardSlope = (terrainHeight(x + fwdX * eps, z + fwdZ * eps) - terrainHeight(x - fwdX * eps, z - fwdZ * eps)) / (2 * eps);
    const rightSlope = (terrainHeight(x + rightX * eps, z + rightZ * eps) - terrainHeight(x - rightX * eps, z - rightZ * eps)) / (2 * eps);

    expect(orient.y).toBeCloseTo(terrainHeight(x, z));
    expect(Math.sign(orient.pitchRad)).toBe(Math.sign(forwardSlope));
    expect(Math.sign(orient.rollRad)).toBe(Math.sign(rightSlope));
    expect(Math.abs(orient.pitchRad)).toBeLessThan(0.15);
    expect(Math.abs(orient.rollRad)).toBeLessThan(0.15);
  });

  it("reverses pitch and roll signs when turning 180 degrees", () => {
    const x = 60;
    const z = 25;
    const h = 0.9;
    const a = terrainOrientation(x, z, h);
    const b = terrainOrientation(x, z, h + Math.PI);

    expect(a.y).toBeCloseTo(b.y);
    expect(a.pitchRad).toBeCloseTo(-b.pitchRad, 6);
    expect(a.rollRad).toBeCloseTo(-b.rollRad, 6);
  });

  it("handles non-finite inputs safely", () => {
    const o = terrainOrientation(Number.NaN, Number.POSITIVE_INFINITY, Number.NaN);
    expect(Number.isFinite(o.y)).toBe(true);
    expect(Number.isFinite(o.pitchRad)).toBe(true);
    expect(Number.isFinite(o.rollRad)).toBe(true);
    expect(o.y).toBe(0);
    expect(o.pitchRad).toBe(0);
    expect(o.rollRad).toBe(0);
  });
});
