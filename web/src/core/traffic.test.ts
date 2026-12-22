import { describe, expect, it } from "vitest";
import {
  INITIAL_CYCLE_TIME_SECS,
  INNER_LANE_RADIUS,
  OUTER_LANE_RADIUS,
  PARKING_AISLE_X,
  PARKING_EAST_ROW_X,
  PARKING_STALL_COUNT_PER_ROW,
  PARKING_WEST_ROW_X,
  ROUNDABOUT_LANE_RADIUS,
  SIGNAL_CYCLE_SECS,
  TRAFFIC_BLOCKED_HONK_DELAY_SECS,
  TRAFFIC_BLOCKED_HONK_VISUAL_SECS,
  TRAFFIC_FOOTPRINTS,
  TRAFFIC_HONK_COOLDOWN_SECS,
  TRAFFIC_PAUSE_DURATION_SECS,
  TRAFFIC_STOP_LINE_OFFSET,
  TrafficSimulation,
  computeSignalState,
  defaultParkedCarSeeds,
  defaultShopperCarSeeds,
  defaultTrafficSeeds,
  parkingStallPose,
  parkingStallZ,
  type PlayerCollisionState,
} from "./traffic";

function farPlayer(): PlayerCollisionState {
  return { x: 200, z: 200, headingRad: 0, speedMps: 0 };
}

describe("computeSignalState", () => {
  it("matches the Swedish 25s boulevard and avenue phase timings", () => {
    expect(computeSignalState(0.0, "boulevard")).toEqual({
      red: false,
      amber: false,
      green: true,
    });
    expect(computeSignalState(8.9, "boulevard").green).toBe(true);
    expect(computeSignalState(9.5, "boulevard")).toEqual({
      red: false,
      amber: true,
      green: false,
    });
    expect(computeSignalState(11.0, "boulevard")).toEqual({
      red: true,
      amber: false,
      green: false,
    });
    expect(computeSignalState(22.8, "boulevard")).toEqual({
      red: true,
      amber: false,
      green: false,
    });
    expect(computeSignalState(23.5, "boulevard")).toEqual({
      red: true,
      amber: true,
      green: false,
    });
    expect(computeSignalState(25.0, "boulevard").green).toBe(true);

    expect(computeSignalState(0.0, "avenue").red).toBe(true);
    expect(computeSignalState(11.5, "avenue")).toEqual({
      red: true,
      amber: true,
      green: false,
    });
    expect(computeSignalState(12.5, "avenue").green).toBe(true);
    expect(computeSignalState(22.0, "avenue")).toEqual({
      red: false,
      amber: true,
      green: false,
    });
    expect(computeSignalState(24.0, "avenue")).toEqual({
      red: true,
      amber: false,
      green: false,
    });
  });

  it("handles negative, wrapped, and non-finite cycle times", () => {
    expect(computeSignalState(-1.0, "boulevard")).toEqual({
      red: true,
      amber: true,
      green: false,
    });
    expect(computeSignalState(SIGNAL_CYCLE_SECS + 2.0, "boulevard").green).toBe(true);
    expect(computeSignalState(Number.NaN, "boulevard").green).toBe(true);
  });
});

describe("TrafficSimulation", () => {
  it("spawns 12 road/roundabout vehicles plus 6 parked and 3 shopping cars clear of player spawn", () => {
    const sim = new TrafficSimulation();
    expect(sim.cycleTimeSecs()).toBeCloseTo(INITIAL_CYCLE_TIME_SECS, 6);

    const fleet = sim.snapshot();
    expect(fleet).toHaveLength(21);
    expect(fleet.filter((v) => v.kind === "car")).toHaveLength(15);
    expect(fleet.filter((v) => v.kind === "lorry")).toHaveLength(3);
    expect(fleet.filter((v) => v.kind === "bus")).toHaveLength(3);

    // Every vehicle sits cleanly away from player spawn at (65, 0).
    for (const v of fleet) {
      expect(Math.hypot(v.x - 65, v.z)).toBeGreaterThan(8.0);
    }

    // Check right-hand traffic (högertrafik) directions on the 12 road/roundabout seeds:
    // outer CCW lane (r = 68.5) moves tangent in increasing polar angle,
    // inner CW lane (r = 61.5) moves tangent in decreasing polar angle.
    const seeds = defaultTrafficSeeds();
    expect(seeds).toHaveLength(12);
    for (const seed of seeds) {
      const snap = fleet.find((v) => v.id === seed.id);
      expect(snap).toBeDefined();
      const fx = Math.sin(snap!.headingRad);
      const fz = -Math.cos(snap!.headingRad);
      const rx = snap!.x / seed.laneRadius;
      const rz = snap!.z / seed.laneRadius;
      // Radial dot forward should be ~0 (tangent).
      expect(Math.abs(fx * rx + fz * rz)).toBeLessThan(1e-5);
      // Cross product in (x, -z) plane: x * (-fz) - (-z) * fx = -x*fz + z*fx.
      const angularDir = -rx * fz + rz * fx;
      expect(angularDir).toBeCloseTo(seed.direction, 5);
    }

    expect(
      seeds.filter((s) => s.laneRadius === ROUNDABOUT_LANE_RADIUS && s.direction === 1),
    ).toHaveLength(3);
    expect(seeds.filter((s) => s.laneRadius === OUTER_LANE_RADIUS)).toHaveLength(5);
    expect(seeds.filter((s) => s.laneRadius === INNER_LANE_RADIUS)).toHaveLength(4);
  });

  it("stops boulevard traffic behind the stop line on red and drives off on green", () => {
    const dt = 1 / 60;
    // Start well inside red phase (t = 12.0s; green begins at 25.0s -> 13s of red).
    const sim = new TrafficSimulation({
      initialCycleTimeSecs: 12.0,
      vehicles: [
        {
          id: 1,
          kind: "car",
          colorIndex: 0,
          laneRadius: OUTER_LANE_RADIUS,
          direction: 1,
          hasTrafficLights: true,
          initialAngleRad: -0.5, // ~34.25m before intersection at theta=0
          cruiseSpeedMps: 12.0,
        },
      ],
    });

    const player = farPlayer();
    for (let i = 0; i < 420; i += 1) {
      sim.step(dt, player);
    }
    // At t = 19.0s (still RED), the car should be stopped behind the stop bar.
    const stopped = sim.snapshot()[0]!;
    expect(stopped.speedMps).toBeCloseTo(0.0, 2);
    expect(stopped.braking).toBe(true);
    const carAngle = Math.atan2(-stopped.z, stopped.x);
    const centerDistBeforeIntersection = -carAngle * OUTER_LANE_RADIUS;
    const bumperDistBeforeIntersection =
      centerDistBeforeIntersection - TRAFFIC_FOOTPRINTS.car.halfLength;
    expect(bumperDistBeforeIntersection).toBeGreaterThanOrEqual(
      TRAFFIC_STOP_LINE_OFFSET - 0.15,
    );
    expect(bumperDistBeforeIntersection).toBeLessThan(
      TRAFFIC_STOP_LINE_OFFSET + 1.5,
    );

    // Advance past t = 25.0s into GREEN phase (to t = 30.0s).
    for (let i = 0; i < 660; i += 1) {
      sim.step(dt, player);
    }
    const moving = sim.snapshot()[0]!;
    expect(moving.speedMps).toBeGreaterThan(8.0);
    expect(moving.braking).toBe(false);
    // Should have crossed the intersection (z < 0).
    expect(moving.z).toBeLessThan(-5.0);
  });

  it("maintains safe following distance behind a slower vehicle in the same lane", () => {
    const dt = 1 / 60;
    const sim = new TrafficSimulation({
      initialCycleTimeSecs: 0.0, // Green
      vehicles: [
        {
          id: 1,
          kind: "lorry",
          colorIndex: 0,
          laneRadius: ROUNDABOUT_LANE_RADIUS,
          direction: 1,
          hasTrafficLights: false,
          initialAngleRad: 1.0,
          cruiseSpeedMps: 3.0,
        },
        {
          id: 2,
          kind: "car",
          colorIndex: 0,
          laneRadius: ROUNDABOUT_LANE_RADIUS,
          direction: 1,
          hasTrafficLights: false,
          initialAngleRad: 0.0,
          cruiseSpeedMps: 12.0,
        },
      ],
    });

    const player = farPlayer();
    const minCenterDistAllowed =
      TRAFFIC_FOOTPRINTS.lorry.halfLength + TRAFFIC_FOOTPRINTS.car.halfLength;

    for (let i = 0; i < 480; i += 1) {
      sim.step(dt, player);
      const [lead, follower] = sim.snapshot();
      const leadAngle = Math.atan2(-lead!.z, lead!.x);
      const followAngle = Math.atan2(-follower!.z, follower!.x);
      const deltaAngle = ((leadAngle - followAngle) % (Math.PI * 2) + Math.PI * 2) % (Math.PI * 2);
      const arcDist = deltaAngle * ROUNDABOUT_LANE_RADIUS;
      expect(arcDist).toBeGreaterThan(minCenterDistAllowed + 2.0);
    }
  });

  it("stops safely behind the player car in its lane and resumes once clear", () => {
    const dt = 1 / 60;
    const sim = new TrafficSimulation({
      initialCycleTimeSecs: 0.0,
      vehicles: [
        {
          id: 1,
          kind: "car",
          colorIndex: 0,
          laneRadius: OUTER_LANE_RADIUS,
          direction: 1,
          hasTrafficLights: false,
          initialAngleRad: -0.4,
          cruiseSpeedMps: 11.0,
        },
      ],
    });

    // Park the player directly in the outer lane ahead at theta = 0.
    const player: PlayerCollisionState = {
      x: OUTER_LANE_RADIUS,
      z: 0.0,
      headingRad: 0.0,
      speedMps: 0.0,
    };

    let stopHonks = 0;
    for (let i = 0; i < 360; i += 1) {
      const res = sim.step(dt, player);
      expect(res.collided).toBe(false);
      stopHonks += res.honks.length;
    }
    expect(stopHonks).toBeLessThanOrEqual(1);
    const stopped = sim.snapshot()[0]!;
    expect(stopped.speedMps).toBeCloseTo(0.0, 2);
    expect(stopped.z).toBeGreaterThan(5.0);

    // Move player out of the lane -> traffic car smoothly accelerates away.
    player.x = 200;
    player.z = 200;
    for (let i = 0; i < 180; i += 1) {
      sim.step(dt, player);
    }
    expect(sim.snapshot()[0]!.speedMps).toBeGreaterThan(5.0);
  });

  it("honks exactly once after ~2s when stopped behind the player on open road", () => {
    const dt = 1 / 60;
    const sim = new TrafficSimulation({
      initialCycleTimeSecs: 0.0,
      vehicles: [
        {
          id: 42,
          kind: "car",
          colorIndex: 0,
          laneRadius: OUTER_LANE_RADIUS,
          direction: 1,
          hasTrafficLights: false,
          initialAngleRad: -0.15, // ~10.3m behind player -> bumper gap ~5.7m
          cruiseSpeedMps: 11.0,
          initialSpeedMps: 0.0,
        },
        {
          id: 43,
          kind: "car",
          colorIndex: 1,
          laneRadius: OUTER_LANE_RADIUS,
          direction: 1,
          hasTrafficLights: false,
          initialAngleRad: -0.32, // queued behind car 42, not directly behind player
          cruiseSpeedMps: 11.0,
          initialSpeedMps: 0.0,
        },
      ],
    });

    const player: PlayerCollisionState = {
      x: OUTER_LANE_RADIUS,
      z: 0.0,
      headingRad: 0.0,
      speedMps: 0.0,
    };

    const honkIds: number[] = [];
    let flashedOnHonk = false;
    let firstStopTime: number | null = null;
    let honkTime: number | null = null;
    let totalTime = 0.0;

    // Stay blocked for 8 full seconds (well past 6s+).
    for (let i = 0; i < 480; i += 1) {
      totalTime += dt;
      const res = sim.step(dt, player);
      expect(res.collided).toBe(false);
      const car42Snap = sim.snapshot().find((v) => v.id === 42)!;
      if (firstStopTime === null && car42Snap.braking && car42Snap.speedMps === 0.0) {
        firstStopTime = totalTime;
      }
      for (const h of res.honks) {
        honkTime = totalTime;
        honkIds.push(h.id);
        expect(h.kind).toBe("car");
        const snap = sim.snapshot().find((v) => v.id === h.id)!;
        flashedOnHonk = snap.honking;
      }
    }

    // Only the car immediately behind the player honks, and it honks exactly once ~2s after stopping.
    expect(honkIds).toEqual([42]);
    expect(firstStopTime).not.toBeNull();
    expect(honkTime).not.toBeNull();
    const waitAfterStop = honkTime! - firstStopTime!;
    expect(waitAfterStop).toBeGreaterThanOrEqual(TRAFFIC_BLOCKED_HONK_DELAY_SECS - 0.15);
    expect(waitAfterStop).toBeLessThan(TRAFFIC_BLOCKED_HONK_DELAY_SECS + 0.1);
    expect(flashedOnHonk).toBe(true);

    // After the brief headlight flash window, honking visual resets to false.
    const car42 = sim.snapshot().find((v) => v.id === 42)!;
    expect(car42.honking).toBe(false);
    expect(TRAFFIC_BLOCKED_HONK_VISUAL_SECS).toBeCloseTo(0.7, 5);
  });

  it("resets single-honk state after accelerating past 2.5 m/s so blocking again honks once more", () => {
    const dt = 1 / 60;
    const sim = new TrafficSimulation({
      initialCycleTimeSecs: 0.0,
      vehicles: [
        {
          id: 9,
          kind: "car",
          colorIndex: 0,
          laneRadius: OUTER_LANE_RADIUS,
          direction: 1,
          hasTrafficLights: false,
          initialAngleRad: -0.11, // ~7.5m behind player -> already inside stop gap
          cruiseSpeedMps: 11.0,
          initialSpeedMps: 0.0,
        },
      ],
    });

    const player: PlayerCollisionState = {
      x: OUTER_LANE_RADIUS,
      z: 0.0,
      headingRad: 0.0,
      speedMps: 0.0,
    };

    // First block: should honk exactly once during 4s.
    let firstBlockHonks = 0;
    for (let i = 0; i < 240; i += 1) {
      firstBlockHonks += sim.step(dt, player).honks.length;
    }
    expect(firstBlockHonks).toBe(1);

    // Player pulls away; car accelerates cleanly above 2.5 m/s.
    player.x = 200;
    player.z = 200;
    for (let i = 0; i < 120; i += 1) {
      sim.step(dt, player);
    }
    const movingCar = sim.snapshot()[0]!;
    expect(movingCar.speedMps).toBeGreaterThan(2.5);

    // Place player directly ahead of the moving car along the outer lane.
    const carAngle = Math.atan2(-movingCar.z, movingCar.x);
    const blockAngle = carAngle + 14.0 / OUTER_LANE_RADIUS;
    player.x = OUTER_LANE_RADIUS * Math.cos(blockAngle);
    player.z = -OUTER_LANE_RADIUS * Math.sin(blockAngle);
    player.headingRad = -blockAngle;
    player.speedMps = 0.0;

    // Second block: once stopped again for ~2s, honks exactly once more.
    let secondBlockHonks = 0;
    for (let i = 0; i < 420; i += 1) {
      const res = sim.step(dt, player);
      expect(res.collided).toBe(false);
      secondBlockHonks += res.honks.length;
    }
    expect(secondBlockHonks).toBe(1);
  });

  it("does not honk while waiting behind the player at a red light, then honks once after green", () => {
    const dt = 1 / 60;
    // Start at t = 11.5s (boulevard red until t = 25.0s -> 13.5s until green).
    const sim = new TrafficSimulation({
      initialCycleTimeSecs: 11.5,
      vehicles: [
        {
          id: 5,
          kind: "car",
          colorIndex: 0,
          laneRadius: OUTER_LANE_RADIUS,
          direction: 1,
          hasTrafficLights: true,
          initialAngleRad: -0.36, // ~24.7m before intersection (inside 48m lookahead)
          cruiseSpeedMps: 11.0,
          initialSpeedMps: 0.0,
        },
      ],
    });

    // Park the player right at the boulevard stop bar (center ~16.35m before theta=0).
    const playerAngle = -16.35 / OUTER_LANE_RADIUS;
    const player: PlayerCollisionState = {
      x: OUTER_LANE_RADIUS * Math.cos(playerAngle),
      z: -OUTER_LANE_RADIUS * Math.sin(playerAngle),
      headingRad: -playerAngle,
      speedMps: 0.0,
    };

    // Wait 11s (from t = 11.5s to t = 22.5s): still strictly RED.
    for (let i = 0; i < 660; i += 1) {
      const res = sim.step(dt, player);
      expect(res.collided).toBe(false);
      expect(res.honks).toHaveLength(0);
    }
    expect(sim.snapshot()[0]!.speedMps).toBeCloseTo(0.0, 2);

    // Advance across green (t = 22.5s -> t = 30.5s): after ~2s of green, honks exactly once.
    const greenHonkCycleTimes: number[] = [];
    for (let i = 0; i < 480; i += 1) {
      const res = sim.step(dt, player);
      for (const h of res.honks) {
        expect(h).toEqual({ id: 5, kind: "car" });
        greenHonkCycleTimes.push(sim.cycleTimeSecs());
      }
    }
    expect(greenHonkCycleTimes).toHaveLength(1);
    expect(greenHonkCycleTimes[0]!).toBeGreaterThanOrEqual(
      TRAFFIC_BLOCKED_HONK_DELAY_SECS - dt,
    );
    expect(greenHonkCycleTimes[0]!).toBeLessThan(TRAFFIC_BLOCKED_HONK_DELAY_SECS + 0.5);
  });

  it("separates cleanly on player bump, emits honk with cooldown, pauses, then drives off", () => {
    const dt = 1 / 60;
    const sim = new TrafficSimulation({
      initialCycleTimeSecs: 0.0,
      vehicles: [
        {
          id: 7,
          kind: "bus",
          colorIndex: 0,
          laneRadius: OUTER_LANE_RADIUS,
          direction: 1,
          hasTrafficLights: false,
          initialAngleRad: 0.0, // at (68.5, 0) facing North (-Z)
          cruiseSpeedMps: 10.0,
          initialSpeedMps: 0.0,
        },
      ],
    });

    // Drive player forward into the rear of the bus.
    const player: PlayerCollisionState = {
      x: OUTER_LANE_RADIUS,
      z: 6.2, // overlaps rear of bus (halfLength 4.8 + player halfLength 2.35 = 7.15)
      headingRad: 0.0,
      speedMps: 9.0,
    };

    const hit = sim.step(dt, player);
    expect(hit.collided).toBe(true);
    expect(hit.honks).toEqual([{ id: 7, kind: "bus" }]);
    expect(Number.isFinite(player.x)).toBe(true);
    expect(Number.isFinite(player.z)).toBe(true);
    expect(Number.isFinite(player.speedMps)).toBe(true);
    // Player bounced gently backward and was pushed clear of the bus rear.
    expect(player.speedMps).toBeLessThan(0.0);
    expect(player.speedMps).toBeGreaterThanOrEqual(-3.5);
    expect(player.z).toBeGreaterThan(7.1);

    const busAfterHit = sim.snapshot()[0]!;
    expect(busAfterHit.honking).toBe(true);
    expect(busAfterHit.braking).toBe(true);
    expect(busAfterHit.speedMps).toBe(0.0);

    // Immediate second bump triggers collision pause, but respects honk cooldown (no spam!).
    player.z = 6.2;
    player.speedMps = 5.0;
    const hit2 = sim.step(dt, player);
    expect(hit2.collided).toBe(true);
    expect(hit2.honks).toHaveLength(0);

    // Move player away; bus stays paused for ~1.6s, then accelerates away.
    player.x = 200;
    player.z = 200;
    const halfPauseSteps = Math.floor((TRAFFIC_PAUSE_DURATION_SECS * 0.5) / dt);
    for (let i = 0; i < halfPauseSteps; i += 1) {
      sim.step(dt, player);
    }
    expect(sim.snapshot()[0]!.speedMps).toBe(0.0);

    // Wait past pause + honk cooldown and verify the bus drives off cleanly.
    const resumeSteps = Math.ceil((TRAFFIC_HONK_COOLDOWN_SECS + 1.5) / dt);
    for (let i = 0; i < resumeSteps; i += 1) {
      sim.step(dt, player);
    }
    const resumed = sim.snapshot()[0]!;
    expect(resumed.honking).toBe(false);
    expect(resumed.speedMps).toBeGreaterThan(4.0);
    expect(resumed.z).toBeLessThan(-2.0);

    // Bumping again after cooldown emits a fresh honk event.
    player.x = resumed.x;
    player.z = resumed.z;
    player.speedMps = 4.0;
    const hit3 = sim.step(dt, player);
    expect(hit3.collided).toBe(true);
    expect(hit3.honks).toEqual([{ id: 7, kind: "bus" }]);
  });

  it("handles zero/negative dt and non-finite player coordinates safely", () => {
    const sim = new TrafficSimulation();
    const initialTime = sim.cycleTimeSecs();
    const nanPlayer: PlayerCollisionState = {
      x: Number.NaN,
      z: Number.POSITIVE_INFINITY,
      headingRad: Number.NaN,
      speedMps: Number.NaN,
    };

    expect(sim.step(0, nanPlayer)).toEqual({ honks: [], collided: false });
    expect(sim.step(-1, nanPlayer)).toEqual({ honks: [], collided: false });
    expect(sim.cycleTimeSecs()).toBe(initialTime);

    const res = sim.step(1 / 60, nanPlayer);
    expect(res.collided).toBe(false);
    expect(sim.cycleTimeSecs()).toBeCloseTo(initialTime + 1 / 60, 6);
  });
});

describe("ICA Servett parking lot traffic", () => {
  it("clamps invalid stall indices and computes exact 30-car lot poses", () => {
    expect(parkingStallZ(0)).toBeCloseTo(-11.7, 5);
    expect(parkingStallZ(14)).toBeCloseTo(-11.7 + 14 * 2.6, 5);
    expect(parkingStallZ(-5)).toBeCloseTo(-11.7, 5);
    expect(parkingStallZ(99)).toBeCloseTo(-11.7 + (PARKING_STALL_COUNT_PER_ROW - 1) * 2.6, 5);
    expect(parkingStallZ(Number.NaN)).toBeCloseTo(-11.7, 5);

    expect(parkingStallPose("west", 3)).toEqual({
      x: PARKING_WEST_ROW_X,
      z: parkingStallZ(3),
      headingRad: -Math.PI / 2,
    });
    expect(parkingStallPose("east", 7)).toEqual({
      x: PARKING_EAST_ROW_X,
      z: parkingStallZ(7),
      headingRad: Math.PI / 2,
    });
    expect(parkingStallPose("west", 6, "east").headingRad).toBeCloseTo(Math.PI / 2, 6);
  });

  it("places 6 parked Nordic cars in valid distinct stalls and keeps them motionless", () => {
    const parkedSeeds = defaultParkedCarSeeds();
    const shopperSeeds = defaultShopperCarSeeds();
    expect(parkedSeeds).toHaveLength(6);
    expect(shopperSeeds).toHaveLength(3);

    const occupied = new Set<string>();
    for (const seed of parkedSeeds) {
      expect(seed.id).toBeGreaterThanOrEqual(13);
      expect(seed.id).toBeLessThanOrEqual(18);
      expect(seed.stallIndex).toBeGreaterThanOrEqual(0);
      expect(seed.stallIndex).toBeLessThan(PARKING_STALL_COUNT_PER_ROW);
      const key = `${seed.row}:${seed.stallIndex}`;
      expect(occupied.has(key)).toBe(false);
      occupied.add(key);
    }
    for (const seed of shopperSeeds) {
      expect(seed.id).toBeGreaterThanOrEqual(19);
      expect(seed.id).toBeLessThanOrEqual(21);
      expect(seed.parkDurationSecs).toBeGreaterThanOrEqual(8.0);
      expect(seed.parkDurationSecs).toBeLessThanOrEqual(12.0);
      const key = `${seed.row}:${seed.stallIndex}`;
      expect(occupied.has(key)).toBe(false);
      occupied.add(key);
    }

    const sim = new TrafficSimulation();
    const initial = sim.snapshot();
    const player = farPlayer();
    for (let i = 0; i < 600; i += 1) {
      sim.step(1 / 60, player);
    }
    const after = sim.snapshot();

    for (const seed of parkedSeeds) {
      const expected = parkingStallPose(seed.row, seed.stallIndex, seed.facing ?? seed.row);
      const snap0 = initial.find((v) => v.id === seed.id)!;
      const snap1 = after.find((v) => v.id === seed.id)!;
      expect(snap0.kind).toBe("car");
      expect(snap0.x).toBeCloseTo(expected.x, 5);
      expect(snap0.z).toBeCloseTo(expected.z, 5);
      expect(snap0.headingRad).toBeCloseTo(expected.headingRad, 5);
      expect(snap0.speedMps).toBe(0);
      expect(snap0.braking).toBe(false);

      expect(snap1.x).toBeCloseTo(expected.x, 5);
      expect(snap1.z).toBeCloseTo(expected.z, 5);
      expect(snap1.headingRad).toBeCloseTo(expected.headingRad, 5);
      expect(snap1.speedMps).toBe(0);
      expect(snap1.braking).toBe(false);
    }
  });

  it("drives a dynamic shopping car into its stall, parks ~8-12s, reverses out, and loops cleanly", () => {
    const dt = 1 / 60;
    const stallIndex = 7;
    const parkDurationSecs = 9.0;
    const expectedStall = parkingStallPose("east", stallIndex);
    const sim = new TrafficSimulation({
      vehicles: [],
      parkedCars: defaultParkedCarSeeds(),
      shoppers: [
        {
          id: 20,
          colorIndex: 5,
          row: "east",
          stallIndex,
          parkDurationSecs,
          initialPhase: "approach",
          initialProgress: 0.0,
        },
      ],
    });

    const player = farPlayer();
    const parkedIds = defaultParkedCarSeeds().map((s) => s.id);
    let reachedStallTime: number | null = null;
    let leftStallTime: number | null = null;
    let sawReverseWheelSpin = false;
    let sawLoopReturn = false;
    let prevWheelSpin = sim.snapshot().find((v) => v.id === 20)!.wheelSpinRad;
    let elapsed = 0.0;

    // Simulate 60 seconds: approach -> park -> stay ~9s -> reverse out -> apron loop -> approach again.
    for (let i = 0; i < 3600; i += 1) {
      elapsed += dt;
      sim.step(dt, player);
      const snapAll = sim.snapshot();
      const shopper = snapAll.find((v) => v.id === 20)!;

      // Never overlap any parked car in the other stalls.
      for (const pid of parkedIds) {
        const parked = snapAll.find((v) => v.id === pid)!;
        expect(Math.hypot(shopper.x - parked.x, shopper.z - parked.z)).toBeGreaterThan(2.1);
      }

      const distToStall = Math.hypot(
        shopper.x - expectedStall.x,
        shopper.z - expectedStall.z,
      );

      if (reachedStallTime === null && distToStall < 0.08 && shopper.speedMps === 0) {
        reachedStallTime = elapsed;
        expect(shopper.braking).toBe(false);
        expect(shopper.headingRad).toBeCloseTo(expectedStall.headingRad, 2);
      } else if (reachedStallTime !== null && leftStallTime === null && distToStall > 0.25) {
        leftStallTime = elapsed;
      }

      if (leftStallTime !== null && shopper.wheelSpinRad < prevWheelSpin - 1e-4) {
        sawReverseWheelSpin = true;
      }
      if (leftStallTime !== null && shopper.x < 75.5 && shopper.z > 0 && shopper.z < 20) {
        sawLoopReturn = true;
      }

      prevWheelSpin = shopper.wheelSpinRad;
    }

    expect(reachedStallTime).not.toBeNull();
    expect(leftStallTime).not.toBeNull();
    const actualStay = leftStallTime! - reachedStallTime!;
    expect(actualStay).toBeGreaterThanOrEqual(parkDurationSecs - 0.15);
    expect(actualStay).toBeLessThan(parkDurationSecs + 0.5);
    expect(sawReverseWheelSpin).toBe(true);
    expect(sawLoopReturn).toBe(true);
  });

  it("keeps all 3 default shopping cars clear of parked cars and road lanes over 60s", () => {
    const dt = 1 / 60;
    const sim = new TrafficSimulation();
    const player = farPlayer();
    const parkedIds = defaultParkedCarSeeds().map((s) => s.id);
    const shopperIds = defaultShopperCarSeeds().map((s) => s.id);

    for (let i = 0; i < 3600; i += 1) {
      const res = sim.step(dt, player);
      expect(res.collided).toBe(false);
      const snap = sim.snapshot();
      for (const sid of shopperIds) {
        const shopper = snap.find((v) => v.id === sid)!;
        expect(Number.isFinite(shopper.x)).toBe(true);
        expect(Number.isFinite(shopper.z)).toBe(true);
        expect(Number.isFinite(shopper.headingRad)).toBe(true);
        expect(Number.isFinite(shopper.speedMps)).toBe(true);
        // Never overlap any parked car.
        for (const pid of parkedIds) {
          const parked = snap.find((v) => v.id === pid)!;
          expect(Math.hypot(shopper.x - parked.x, shopper.z - parked.z)).toBeGreaterThan(2.1);
        }
        // Stay clear of outer boulevard lane (r = 68.5) on the plaza apron.
        expect(Math.hypot(shopper.x, shopper.z)).toBeGreaterThan(72.5);
      }
    }
  });

  it("stops a shopping car politely and honks once when the player blocks the central aisle", () => {
    const dt = 1 / 60;
    const sim = new TrafficSimulation({
      vehicles: [],
      parkedCars: [],
      shoppers: [
        {
          id: 19,
          colorIndex: 0,
          row: "east",
          stallIndex: 12,
          parkDurationSecs: 10.0,
          initialPhase: "approach",
          initialProgress: 0.4,
        },
      ],
    });

    // Block the central driving aisle ahead of the approaching shopper.
    const player: PlayerCollisionState = {
      x: PARKING_AISLE_X,
      z: 2.0,
      headingRad: Math.PI / 2,
      speedMps: 0.0,
    };

    const honks: number[] = [];
    for (let i = 0; i < 600; i += 1) {
      const res = sim.step(dt, player);
      expect(res.collided).toBe(false);
      for (const h of res.honks) {
        honks.push(h.id);
      }
    }

    expect(honks).toEqual([19]);
    const stopped = sim.snapshot()[0]!;
    expect(stopped.speedMps).toBeCloseTo(0.0, 2);
    expect(stopped.x).toBeCloseTo(PARKING_AISLE_X, 1);
    expect(stopped.z).toBeLessThan(player.z - 4.0);
  });

  it("separates cleanly and emits a honk when bumping a parked car, keeping it parked", () => {
    const dt = 1 / 60;
    const seed = defaultParkedCarSeeds()[0]!; // west stall 1 (x=79.0, z=-9.1, heading=-PI/2)
    const expected = parkingStallPose(seed.row, seed.stallIndex, seed.facing ?? seed.row);
    const sim = new TrafficSimulation({
      vehicles: [],
      parkedCars: [seed],
      shoppers: [],
    });

    // Drive player East into the rear/side of the parked car.
    const player: PlayerCollisionState = {
      x: expected.x + 3.6, // overlaps rear bumper (2.2 + 2.35 = 4.55)
      z: expected.z,
      headingRad: -Math.PI / 2,
      speedMps: 6.0,
    };

    const hit = sim.step(dt, player);
    expect(hit.collided).toBe(true);
    expect(hit.honks).toEqual([{ id: seed.id, kind: "car" }]);
    expect(player.x).toBeGreaterThan(expected.x + 4.5);
    expect(player.speedMps).toBeLessThan(0.0);

    const bumped = sim.snapshot()[0]!;
    expect(bumped.x).toBeCloseTo(expected.x, 5);
    expect(bumped.z).toBeCloseTo(expected.z, 5);
    expect(bumped.speedMps).toBe(0.0);
    expect(bumped.honking).toBe(true);
    expect(bumped.braking).toBe(true);

    // Wait past pause/cooldown; parked car stays in stall with brake & honk lights off.
    player.x = 200;
    player.z = 200;
    for (let i = 0; i < Math.ceil((TRAFFIC_PAUSE_DURATION_SECS + 1.0) / dt); i += 1) {
      sim.step(dt, player);
    }
    const calm = sim.snapshot()[0]!;
    expect(calm.x).toBeCloseTo(expected.x, 5);
    expect(calm.z).toBeCloseTo(expected.z, 5);
    expect(calm.speedMps).toBe(0.0);
    expect(calm.honking).toBe(false);
    expect(calm.braking).toBe(false);
  });
});
