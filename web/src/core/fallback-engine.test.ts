import { describe, expect, it } from "vitest";
import { NEUTRAL_DRIVE_INPUT } from "../types/drive";
import {
  BOUNDARY_MARGIN,
  DEFAULT_PHYSICS_CONFIG,
  LocalSimulationEngine,
  OBSTACLE_ARCH,
  OBSTACLE_HOUSE,
  OBSTACLE_ICA_STORE,
  OBSTACLE_MCDONALDS,
  OBSTACLE_ROUNDABOUT_ISLAND,
  OBSTACLE_TREE,
  ROUNDABOUT_ISLAND_RADIUS,
  computeRoadProgress,
  defaultWorldLayout,
} from "./fallback-engine";

describe("LocalSimulationEngine", () => {
  it("spawns stopped on the ring boulevard in cockpit mode with 42 Swedish town & plaza obstacles", () => {
    const engine = new LocalSimulationEngine();
    const snap = engine.snapshot();
    const world = engine.worldLayout();

    expect(snap.cameraMode).toBe("cockpit");
    expect(snap.gear).toBe("stopped");
    expect(snap.speedMps).toBe(0);
    expect(snap.x).toBe(65);
    expect(snap.z).toBe(0);
    expect(snap.headingRad).toBe(0);
    expect(snap.roadProgress).toBe(0);

    expect(world.worldRadius).toBe(130);
    expect(world.roadRadius).toBe(65);
    expect(world.roadWidth).toBe(14);
    expect(world.obstacles).toHaveLength(42);

    const trees = world.obstacles.filter((o) => o.kind === OBSTACLE_TREE);
    const houses = world.obstacles.filter((o) => o.kind === OBSTACLE_HOUSE);
    const arches = world.obstacles.filter((o) => o.kind === OBSTACLE_ARCH);
    const islands = world.obstacles.filter((o) => o.kind === OBSTACLE_ROUNDABOUT_ISLAND);
    const mcdonalds = world.obstacles.filter((o) => o.kind === OBSTACLE_MCDONALDS);
    const icaStores = world.obstacles.filter((o) => o.kind === OBSTACLE_ICA_STORE);
    expect(trees).toHaveLength(18);
    expect(houses).toHaveLength(11);
    expect(arches).toHaveLength(7);
    expect(islands).toHaveLength(1);
    expect(mcdonalds).toHaveLength(2);
    expect(icaStores).toHaveLength(3);
    expect(islands[0]).toEqual({
      x: 0,
      z: 0,
      radius: ROUNDABOUT_ISLAND_RADIUS,
      kind: OBSTACLE_ROUNDABOUT_ISLAND,
    });
  });

  it("keeps procedural obstacles clear of roads and plaza while placing solid building colliders inside boundary", () => {
    const world = defaultWorldLayout();
    const maxRadius = world.worldRadius - BOUNDARY_MARGIN;

    for (const obs of world.obstacles) {
      if (obs.kind === OBSTACLE_ROUNDABOUT_ISLAND) {
        continue;
      }
      const dist = Math.hypot(obs.x, obs.z);
      expect(dist + obs.radius).toBeLessThanOrEqual(maxRadius - 2.0);
      if (obs.kind >= OBSTACLE_MCDONALDS) {
        continue;
      }
      const inPlaza = obs.x >= 72 && obs.x <= 118 && obs.z >= -44 && obs.z <= 34;
      expect(inPlaza).toBe(false);
      expect(Math.abs(dist - world.roadRadius)).toBeGreaterThan(11.0);
      const clearInner = dist + obs.radius <= world.roadRadius - 11.0;
      const clearOuter = dist - obs.radius >= world.roadRadius + 11.0;
      expect(clearInner || clearOuter).toBe(true);
      expect(Math.abs(obs.x)).toBeGreaterThan(10.0);
      expect(Math.abs(obs.z)).toBeGreaterThan(10.0);
      expect(dist).toBeGreaterThan(26.0);
    }
  });

  it("drives forward along -Z, brakes, pauses, reverses, and returns to drive", () => {
    const engine = new LocalSimulationEngine();
    const dt = 1 / 60;

    // Accelerate forward with right paddle.
    let snap = engine.snapshot();
    for (let i = 0; i < 60; i++) {
      snap = engine.step({ ...NEUTRAL_DRIVE_INPUT, gas: true }, dt);
    }
    expect(snap.gear).toBe("drive");
    expect(snap.speedMps).toBeGreaterThan(5);
    expect(snap.throttle).toBe(1);
    expect(snap.z).toBeLessThan(0);
    expect(snap.wheelSpinRad).toBeGreaterThan(0);

    // Hold left paddle to brake down to a stop.
    const braking = engine.step({ ...NEUTRAL_DRIVE_INPUT, brakeReverse: true }, dt);
    expect(braking.gear).toBe("drive");
    expect(braking.brake).toBeGreaterThan(0);

    for (let i = 0; i < 120; i++) {
      snap = engine.step({ ...NEUTRAL_DRIVE_INPUT, brakeReverse: true }, dt);
    }
    expect(snap.gear).toBe("reverse");
    expect(snap.speedMps).toBeLessThan(-1);
    expect(snap.speedMps).toBeGreaterThanOrEqual(-DEFAULT_PHYSICS_CONFIG.maxReverseSpeed);

    // Hold right paddle while reversing: brakes first, pauses, then enters drive.
    const brakingReverse = engine.step({ ...NEUTRAL_DRIVE_INPUT, gas: true }, dt);
    expect(brakingReverse.gear).toBe("reverse");
    expect(brakingReverse.brake).toBeGreaterThan(0);

    for (let i = 0; i < 120; i++) {
      snap = engine.step({ ...NEUTRAL_DRIVE_INPUT, gas: true }, dt);
    }
    expect(snap.gear).toBe("drive");
    expect(snap.speedMps).toBeGreaterThan(1);
  });

  it("brakes safely when both paddles are held simultaneously", () => {
    const engine = new LocalSimulationEngine();
    const dt = 1 / 60;

    for (let i = 0; i < 60; i++) {
      engine.step({ ...NEUTRAL_DRIVE_INPUT, gas: true }, dt);
    }
    let snap = engine.snapshot();
    for (let i = 0; i < 120; i++) {
      snap = engine.step(
        { ...NEUTRAL_DRIVE_INPUT, gas: true, brakeReverse: true },
        dt,
      );
    }
    expect(snap.gear).toBe("stopped");
    expect(snap.speedMps).toBe(0);
    expect(snap.throttle).toBe(0);
    expect(snap.brake).toBe(1);
  });

  it("toggles camera mode only on rising edge even when dt is zero", () => {
    const engine = new LocalSimulationEngine();
    const pressed = { ...NEUTRAL_DRIVE_INPUT, cameraToggle: true };

    expect(engine.step(pressed, 0).cameraMode).toBe("third-person");
    expect(engine.step(pressed, 1 / 60).cameraMode).toBe("third-person");
    expect(engine.step(NEUTRAL_DRIVE_INPUT, 1 / 60).cameraMode).toBe("third-person");
    expect(engine.step(pressed, 0).cameraMode).toBe("cockpit");
  });

  it("contains vehicle inside the soft outer boundary", () => {
    const engine = new LocalSimulationEngine();
    const maxRadius = engine.worldLayout().worldRadius - BOUNDARY_MARGIN;
    let snap = engine.snapshot();

    for (let i = 0; i < 600; i++) {
      snap = engine.step({ ...NEUTRAL_DRIVE_INPUT, gas: true }, 1 / 60);
    }
    expect(Math.hypot(snap.x, snap.z)).toBeLessThanOrEqual(maxRadius + 1e-3);
  });

  it("sanitizes NaN, Infinity, negative dt, and out-of-range steering", () => {
    const engine = new LocalSimulationEngine();
    const initial = engine.step(
      { steering: Number.NaN, gas: true, brakeReverse: false, cameraToggle: false },
      Number.NaN,
    );
    expect(initial.steeringAngleRad).toBe(0);
    expect(initial.speedMps).toBe(0);

    let last = initial;
    for (let i = 0; i < 60; i++) {
      last = engine.step(
        { steering: 9, gas: true, brakeReverse: false, cameraToggle: false },
        1 / 60,
      );
    }
    expect(last.steeringAngleRad).toBeGreaterThan(0);
    expect(last.steeringAngleRad).toBeLessThanOrEqual(
      DEFAULT_PHYSICS_CONFIG.maxSteerAngleRad,
    );

    const negDt = engine.step(
      { steering: -5, gas: false, brakeReverse: true, cameraToggle: false },
      -1,
    );
    expect(negDt.speedMps).toBe(last.speedMps);
    expect(negDt.x).toBe(last.x);
    expect(negDt.z).toBe(last.z);
  });

  it("computes road progress matching the Rust coordinate convention", () => {
    expect(computeRoadProgress(65, 0)).toBeCloseTo(0.0, 5);
    expect(computeRoadProgress(0, -65)).toBeCloseTo(0.25, 5);
    expect(computeRoadProgress(-65, 0)).toBeCloseTo(0.5, 5);
    expect(computeRoadProgress(0, 65)).toBeCloseTo(0.75, 5);
    expect(computeRoadProgress(0, 0)).toBe(0);
    expect(computeRoadProgress(Number.NaN, 10)).toBe(0);
  });

  it("exposes traffic fleet, synced trafficTimeSecs, and playerHonking on snapshots", () => {
    const engine = new LocalSimulationEngine();
    const initial = engine.snapshot();
    expect(initial.playerHonking).toBe(false);
    expect(initial.trafficTimeSecs).toBeCloseTo(22.8, 5);
    expect(initial.traffic).toHaveLength(21);
    expect(initial.trafficHonks).toEqual([]);

    const honkingZeroDt = engine.step({ ...NEUTRAL_DRIVE_INPUT, horn: true }, 0);
    expect(honkingZeroDt.playerHonking).toBe(true);
    expect(honkingZeroDt.trafficHonks).toEqual([]);

    let snap = engine.step({ ...NEUTRAL_DRIVE_INPUT, horn: false }, 1 / 60);
    expect(snap.playerHonking).toBe(false);
    for (let i = 0; i < 120; i += 1) {
      snap = engine.step(NEUTRAL_DRIVE_INPUT, 1 / 60);
    }
    expect(snap.trafficTimeSecs).toBeCloseTo((22.8 + 121 / 60) % 25.0, 3);
    expect(snap.traffic).toHaveLength(21);
  });

  it("resolves player collision with traffic and emits a honk event", () => {
    const engine = new LocalSimulationEngine();
    const dt = 1 / 60;
    const allHonks = [];

    // Steer directly toward car #6 (approaching the red light in the inner CW lane).
    for (let i = 0; i < 360; i += 1) {
      const prev = engine.snapshot();
      const target = prev.traffic?.find((v) => v.id === 6);
      let steer = 0.0;
      if (target) {
        const dx = target.x - prev.x;
        const dz = target.z - prev.z;
        const desiredHeading = Math.atan2(dx, -dz);
        const angleErr =
          ((desiredHeading - prev.headingRad + Math.PI) % (Math.PI * 2) + Math.PI * 2) %
            (Math.PI * 2) -
          Math.PI;
        steer = Math.max(-1.0, Math.min(1.0, angleErr * 2.5));
      }
      const snap = engine.step(
        {
          steering: steer,
          gas: true,
          brakeReverse: false,
          cameraToggle: false,
        },
        dt,
      );
      expect(Number.isFinite(snap.x)).toBe(true);
      expect(Number.isFinite(snap.z)).toBe(true);
      expect(Number.isFinite(snap.speedMps)).toBe(true);
      if (snap.trafficHonks && snap.trafficHonks.length > 0) {
        allHonks.push(...snap.trafficHonks);
      }
    }
    expect(allHonks.length).toBeGreaterThan(0);
    expect(allHonks[0]?.kind).toBe("car");
    expect(engine.snapshot().traffic).toHaveLength(21);
  });
});
