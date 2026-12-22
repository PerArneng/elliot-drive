use std::f32::consts::TAU;

use elliot_types::{WorldLayout, WorldObstacle};

/// Obstacle kind: Nordic tree (spruce or silver birch).
pub const OBSTACLE_TREE: u32 = 1;
/// Obstacle kind: Swedish house or town apartment block.
pub const OBSTACLE_HOUSE: u32 = 2;
/// Obstacle kind: street furniture (bus stop shelter / park kiosk).
pub const OBSTACLE_ARCH: u32 = 3;
/// Obstacle kind: solid central roundabout island.
pub const OBSTACLE_ROUNDABOUT_ISLAND: u32 = 4;
/// Obstacle kind: solid McDonald's drive-through restaurant building collider.
pub const OBSTACLE_MCDONALDS: u32 = 5;
/// Obstacle kind: solid ICA Servett grocery store building collider.
pub const OBSTACLE_ICA_STORE: u32 = 6;

/// Radius of the solid central roundabout island in meters.
pub const ROUNDABOUT_ISLAND_RADIUS: f32 = 9.5;

/// Commercial plaza exclusion bounds (NE quadrant: McDonald's, ICA Servett, 30-car lot).
const PLAZA_MIN_X: f32 = 72.0;
const PLAZA_MAX_X: f32 = 118.0;
const PLAZA_MIN_Z: f32 = -44.0;
const PLAZA_MAX_Z: f32 = 34.0;

/// Default outer world radius in meters.
pub const DEFAULT_WORLD_RADIUS: f32 = 130.0;
/// Default circular road centerline radius in meters.
pub const DEFAULT_ROAD_RADIUS: f32 = 65.0;
/// Default road width in meters.
pub const DEFAULT_ROAD_WIDTH: f32 = 14.0;
/// Soft outer drivable boundary margin inside the world perimeter fence.
pub const BOUNDARY_MARGIN: f32 = 6.0;

/// Result of resolving world perimeter and obstacle collisions.
#[derive(Debug, Clone, Copy, PartialEq)]
pub struct CollisionResult {
    pub x: f32,
    pub z: f32,
    pub heading_rad: f32,
    pub speed_mps: f32,
    pub collided: bool,
}

/// Builds the deterministic Swedish town street world layout.
///
/// Coordinate convention (matching Three.js right-handed XZ plane):
/// - Forward at `heading_rad = 0.0` is `-Z`: `(sin(heading), -cos(heading))`.
/// - The car spawns on the outer ring boulevard at `(x = road_radius, z = 0.0)` facing `-Z`.
/// - The central roundabout (*cirkulationsplats*) sits at `(0.0, 0.0)` with a solid
///   island collider (`radius = 9.5m`, `kind = 4`) surrounded by roadway out to `22m`.
/// - Four straight avenues connect the roundabout to the outer ring boulevard along
///   the X and Z axes (`width = 12m`).
/// - Every non-island procedural obstacle stays safely clear of the outer ring road
///   (`|r - 65| > 11`), the N/S/E/W avenues (`|x| > 10` and `|z| > 10`), the
///   central roundabout roadway (`r > 26`), the NE commercial plaza, and the soft
///   outer boundary (`124m`).
/// - Solid building colliders protect McDonald's (leaving the surrounding drive-through
///   loop open) and ICA Servett (leaving the 30-car parking lot and walkways open).
pub fn default_world_layout() -> WorldLayout {
    let mut obstacles = Vec::with_capacity(42);
    let quarter = TAU / 4.0;

    // Solid central roundabout island collider at origin.
    obstacles.push(WorldObstacle {
        x: 0.0,
        z: 0.0,
        radius: ROUNDABOUT_ISLAND_RADIUS,
        kind: OBSTACLE_ROUNDABOUT_ISLAND,
    });

    // Inner town quadrant apartment blocks & Faluröd corner houses facing the roundabout.
    for i in 0..4 {
        let base = (i as f32) * quarter;
        push_if_outside_plaza(
            &mut obstacles,
            polar_obstacle(34.0, base + 0.785, 4.2, OBSTACLE_HOUSE),
        );
    }

    // Inner town quadrant spruce and birch trees.
    for i in 0..4 {
        let base = (i as f32) * quarter;
        push_if_outside_plaza(
            &mut obstacles,
            polar_obstacle(46.5, base + 0.45, 2.2, OBSTACLE_TREE),
        );
        push_if_outside_plaza(
            &mut obstacles,
            polar_obstacle(46.5, base + 1.12, 2.2, OBSTACLE_TREE),
        );
    }

    // Inner quadrant park/street furniture facing the boulevard.
    for i in 0..4 {
        let base = (i as f32) * quarter;
        push_if_outside_plaza(
            &mut obstacles,
            polar_obstacle(48.0, base + 0.785, 2.2, OBSTACLE_ARCH),
        );
    }

    // Outer suburb Faluröd villas and town houses (2 per quadrant).
    for i in 0..4 {
        let base = (i as f32) * quarter;
        push_if_outside_plaza(
            &mut obstacles,
            polar_obstacle(88.0, base + 0.42, 4.4, OBSTACLE_HOUSE),
        );
        push_if_outside_plaza(
            &mut obstacles,
            polar_obstacle(88.0, base + 1.15, 4.4, OBSTACLE_HOUSE),
        );
    }

    // Outer boulevard bus-stop shelters (*Busshållplats*), 1 per quadrant.
    for i in 0..4 {
        let base = (i as f32) * quarter;
        push_if_outside_plaza(
            &mut obstacles,
            polar_obstacle(80.5, base + 0.25, 2.0, OBSTACLE_ARCH),
        );
    }

    // Outer Nordic spruce and birch woodland ring (3 per quadrant).
    for i in 0..4 {
        let base = (i as f32) * quarter;
        push_if_outside_plaza(
            &mut obstacles,
            polar_obstacle(104.0, base + 0.22, 2.5, OBSTACLE_TREE),
        );
        push_if_outside_plaza(
            &mut obstacles,
            polar_obstacle(102.0, base + 0.785, 2.8, OBSTACLE_TREE),
        );
        push_if_outside_plaza(
            &mut obstacles,
            polar_obstacle(104.0, base + 1.35, 2.5, OBSTACLE_TREE),
        );
    }

    // Solid McDonald's building colliders (x = 86..100, z = -33..-23).
    // Leaves the surrounding drive-through lane (x <= 83, z <= -35, x >= 102) open.
    obstacles.push(WorldObstacle {
        x: 90.0,
        z: -28.0,
        radius: 4.8,
        kind: OBSTACLE_MCDONALDS,
    });
    obstacles.push(WorldObstacle {
        x: 96.0,
        z: -28.0,
        radius: 4.8,
        kind: OBSTACLE_MCDONALDS,
    });

    // Solid ICA Servett grocery store colliders (x = 100..113, z = -12..26).
    obstacles.push(WorldObstacle {
        x: 106.5,
        z: -5.0,
        radius: 6.2,
        kind: OBSTACLE_ICA_STORE,
    });
    obstacles.push(WorldObstacle {
        x: 106.5,
        z: 7.0,
        radius: 6.2,
        kind: OBSTACLE_ICA_STORE,
    });
    obstacles.push(WorldObstacle {
        x: 106.5,
        z: 19.0,
        radius: 6.2,
        kind: OBSTACLE_ICA_STORE,
    });

    WorldLayout {
        world_radius: DEFAULT_WORLD_RADIUS,
        road_radius: DEFAULT_ROAD_RADIUS,
        road_width: DEFAULT_ROAD_WIDTH,
        obstacles,
    }
}

fn is_in_commercial_plaza(x: f32, z: f32) -> bool {
    (PLAZA_MIN_X..=PLAZA_MAX_X).contains(&x) && (PLAZA_MIN_Z..=PLAZA_MAX_Z).contains(&z)
}

fn push_if_outside_plaza(obstacles: &mut Vec<WorldObstacle>, obs: WorldObstacle) {
    if !is_in_commercial_plaza(obs.x, obs.z) {
        obstacles.push(obs);
    }
}

fn polar_obstacle(distance: f32, angle_rad: f32, radius: f32, kind: u32) -> WorldObstacle {
    WorldObstacle {
        x: distance * angle_rad.cos(),
        z: -distance * angle_rad.sin(),
        radius,
        kind,
    }
}

/// Computes normalized progress `[0.0, 1.0)` around the circular road loop.
///
/// Spawn `(road_radius, 0.0)` maps to `0.0`, increasing as the car travels
/// forward along `-Z` around the loop.
pub fn compute_road_progress(x: f32, z: f32) -> f32 {
    if !x.is_finite() || !z.is_finite() || (x * x + z * z) < 1e-4 {
        return 0.0;
    }
    let angle = (-z).atan2(x);
    angle.rem_euclid(TAU) / TAU
}

/// Wraps an angle in radians into `[-PI, PI]`.
pub fn wrap_angle_rad(angle: f32) -> f32 {
    if !angle.is_finite() {
        return 0.0;
    }
    (angle + std::f32::consts::PI).rem_euclid(TAU) - std::f32::consts::PI
}

/// Gently deflects the vehicle off obstacles and keeps it inside the soft outer
/// world boundary so kids can never get stuck or leave the meadow.
pub fn resolve_world_collision(
    mut x: f32,
    mut z: f32,
    mut heading_rad: f32,
    mut speed_mps: f32,
    world: &WorldLayout,
    car_radius: f32,
) -> CollisionResult {
    if !x.is_finite() || !z.is_finite() || !heading_rad.is_finite() || !speed_mps.is_finite() {
        return CollisionResult {
            x: world.road_radius,
            z: 0.0,
            heading_rad: 0.0,
            speed_mps: 0.0,
            collided: true,
        };
    }

    let safe_car_radius = if car_radius.is_finite() && car_radius > 0.0 {
        car_radius
    } else {
        1.8
    };
    let mut collided = false;

    for obstacle in &world.obstacles {
        let min_dist = safe_car_radius + obstacle.radius.max(0.0);
        let dx = x - obstacle.x;
        let dz = z - obstacle.z;
        let dist_sq = dx * dx + dz * dz;
        if dist_sq < min_dist * min_dist {
            collided = true;
            let dist = dist_sq.sqrt();
            let (nx, nz) = if dist > 1e-4 {
                (dx / dist, dz / dist)
            } else {
                // Deterministic push direction if centered directly on an obstacle.
                let origin_dist = (x * x + z * z).sqrt();
                if origin_dist > 1e-4 {
                    (x / origin_dist, z / origin_dist)
                } else {
                    (1.0, 0.0)
                }
            };

            // Push cleanly outside obstacle radius.
            x = obstacle.x + nx * min_dist;
            z = obstacle.z + nz * min_dist;

            // Check velocity along outward normal using forward = (sin(h), -cos(h)).
            let fx = heading_rad.sin();
            let fz = -heading_rad.cos();
            let normal_speed = speed_mps * (fx * nx + fz * nz);
            if normal_speed < 0.0 {
                speed_mps *= 0.55;
                // Gentle tangent nudge so holding gas slides around the landmark.
                let cross = fx * nz - fz * nx;
                let steer_away = if cross >= 0.0 { 0.035 } else { -0.035 };
                heading_rad = wrap_angle_rad(heading_rad + steer_away);
            }
        }
    }

    // Soft outer world boundary (inside perimeter fence at world_radius).
    let max_radius = (world.world_radius - BOUNDARY_MARGIN).max(world.road_radius + world.road_width);
    let dist_from_origin = (x * x + z * z).sqrt();
    if dist_from_origin > max_radius {
        collided = true;
        let rx = x / dist_from_origin;
        let rz = z / dist_from_origin;
        x = rx * max_radius;
        z = rz * max_radius;

        let fx = heading_rad.sin();
        let fz = -heading_rad.cos();
        let outward_speed = speed_mps * (fx * rx + fz * rz);
        if outward_speed > 0.0 {
            speed_mps *= 0.7;
            // Curve smoothly along the perimeter so kids never pin against the fence.
            let cross = fx * rz - fz * rx;
            let curve_inward = if cross >= 0.0 { -0.05 } else { 0.05 };
            heading_rad = wrap_angle_rad(heading_rad + curve_inward);
        }
    }

    CollisionResult {
        x,
        z,
        heading_rad,
        speed_mps,
        collided,
    }
}

#[cfg(test)]
mod tests {
    use super::*;

    #[test]
    fn default_world_has_varied_obstacles_safely_off_roads_and_roundabout_island() {
        let world = default_world_layout();
        assert_eq!(world.world_radius, 130.0);
        assert_eq!(world.road_radius, 65.0);
        assert_eq!(world.road_width, 14.0);
        assert_eq!(world.obstacles.len(), 42);

        let max_radius = world.world_radius - BOUNDARY_MARGIN;

        let mut has_trees = false;
        let mut has_houses = false;
        let mut has_arches = false;
        let mut island_count = 0;
        let mut mcdonalds_count = 0;
        let mut ica_count = 0;

        for (i, obs) in world.obstacles.iter().enumerate() {
            match obs.kind {
                OBSTACLE_TREE => has_trees = true,
                OBSTACLE_HOUSE => has_houses = true,
                OBSTACLE_ARCH => has_arches = true,
                OBSTACLE_ROUNDABOUT_ISLAND => {
                    island_count += 1;
                    assert_eq!(obs.x, 0.0);
                    assert_eq!(obs.z, 0.0);
                    assert_eq!(obs.radius, ROUNDABOUT_ISLAND_RADIUS);
                }
                OBSTACLE_MCDONALDS => mcdonalds_count += 1,
                OBSTACLE_ICA_STORE => ica_count += 1,
                other => panic!("unexpected obstacle kind {other}"),
            }

            let dist = (obs.x * obs.x + obs.z * obs.z).sqrt();
            if obs.kind < OBSTACLE_ROUNDABOUT_ISLAND {
                assert!(
                    !is_in_commercial_plaza(obs.x, obs.z),
                    "procedural obstacle {i} overlaps commercial plaza (x={}, z={})",
                    obs.x,
                    obs.z
                );
                assert!(
                    (dist - world.road_radius).abs() > 11.0,
                    "obstacle {i} too close to outer ring road center (dist={dist})"
                );
                let clear_inner = dist + obs.radius <= world.road_radius - 11.0;
                let clear_outer = dist - obs.radius >= world.road_radius + 11.0;
                assert!(
                    clear_inner || clear_outer,
                    "obstacle {i} edge overlaps ring road clearance band (dist={dist}, r={})",
                    obs.radius
                );
                assert!(
                    obs.x.abs() > 10.0 && obs.z.abs() > 10.0,
                    "obstacle {i} overlaps connecting avenue (x={}, z={})",
                    obs.x,
                    obs.z
                );
                assert!(
                    dist > 26.0,
                    "obstacle {i} overlaps central roundabout roadway (dist={dist})"
                );
            }

            if obs.kind != OBSTACLE_ROUNDABOUT_ISLAND {
                assert!(
                    dist + obs.radius <= max_radius - 2.0,
                    "obstacle {i} too close to outer boundary (dist={dist}, r={})",
                    obs.radius
                );
            }

            for (j, other) in world.obstacles.iter().enumerate().skip(i + 1) {
                // Multi-circle colliders representing the same commercial building intentionally overlap.
                if obs.kind >= OBSTACLE_MCDONALDS && obs.kind == other.kind {
                    continue;
                }
                let dx = obs.x - other.x;
                let dz = obs.z - other.z;
                let sep = (dx * dx + dz * dz).sqrt();
                assert!(
                    sep >= obs.radius + other.radius + 5.0,
                    "obstacles {i} and {j} too close (sep={sep})"
                );
            }
        }

        assert!(has_trees && has_houses && has_arches);
        assert_eq!(island_count, 1);
        assert_eq!(mcdonalds_count, 2);
        assert_eq!(ica_count, 3);
    }

    #[test]
    fn commercial_plaza_buildings_block_interior_but_keep_drive_through_and_lot_open() {
        let world = default_world_layout();

        // Inside McDonald's building -> deflected cleanly outside.
        let mcd_hit = resolve_world_collision(93.0, -28.0, 0.0, 8.0, &world, 1.8);
        assert!(mcd_hit.collided);

        // Inside ICA Servett store -> deflected cleanly outside.
        let ica_hit = resolve_world_collision(106.5, 7.0, 0.0, 8.0, &world, 1.8);
        assert!(ica_hit.collided);

        // Drive-through lane waypoints around McDonald's remain completely clear.
        let drive_through_points = [
            (80.2, -19.0),
            (80.2, -28.0),
            (80.2, -36.5),
            (93.0, -36.5),
            (103.5, -36.5),
            (103.5, -30.0),
            (103.5, -25.0),
            (103.5, -18.0),
        ];
        for (px, pz) in drive_through_points {
            let res = resolve_world_collision(px, pz, 0.0, 5.0, &world, 1.8);
            assert!(
                !res.collided,
                "drive-through point ({px}, {pz}) collided unexpectedly"
            );
        }

        // Parking lot aisle and West/East stall centers remain completely clear.
        let parking_points = [
            (85.0, -11.7),
            (85.0, 6.5),
            (85.0, 24.7),
            (79.0, -11.7),
            (91.0, -1.3),
            (91.0, 24.7),
        ];
        for (px, pz) in parking_points {
            let res = resolve_world_collision(px, pz, 0.0, 3.0, &world, 1.8);
            assert!(
                !res.collided,
                "parking lot point ({px}, {pz}) collided unexpectedly"
            );
        }
    }

    #[test]
    fn roundabout_island_deflects_vehicle_around_center() {
        let world = default_world_layout();
        let res = resolve_world_collision(0.0, 5.0, 0.0, 10.0, &world, 1.8);
        assert!(res.collided);
        let dist = (res.x * res.x + res.z * res.z).sqrt();
        assert!(dist >= ROUNDABOUT_ISLAND_RADIUS + 1.8 - 1e-3);
        assert!(res.speed_mps < 10.0 && res.speed_mps > 0.0);
    }

    #[test]
    fn road_progress_matches_coordinate_convention() {
        assert!((compute_road_progress(65.0, 0.0) - 0.0).abs() < 1e-5);
        assert!((compute_road_progress(0.0, -65.0) - 0.25).abs() < 1e-5);
        assert!((compute_road_progress(-65.0, 0.0) - 0.5).abs() < 1e-5);
        assert!((compute_road_progress(0.0, 65.0) - 0.75).abs() < 1e-5);
        assert_eq!(compute_road_progress(0.0, 0.0), 0.0);
        assert_eq!(compute_road_progress(f32::NAN, 10.0), 0.0);
    }

    #[test]
    fn obstacle_collision_pushes_out_and_deflects_gently() {
        let world = WorldLayout {
            world_radius: 130.0,
            road_radius: 65.0,
            road_width: 14.0,
            obstacles: vec![WorldObstacle {
                x: 65.0,
                z: -10.0,
                radius: 2.5,
                kind: OBSTACLE_TREE,
            }],
        };
        let res = resolve_world_collision(65.0, -8.5, 0.0, 12.0, &world, 1.8);
        assert!(res.collided);
        let dx = res.x - 65.0;
        let dz = res.z - (-10.0);
        let dist = (dx * dx + dz * dz).sqrt();
        assert!(dist >= 4.29);
        assert!(res.speed_mps < 12.0 && res.speed_mps > 0.0);
        assert!(res.heading_rad.is_finite());
    }

    #[test]
    fn outer_boundary_clamps_car_inside_meadow() {
        let world = default_world_layout();
        let max_radius = world.world_radius - BOUNDARY_MARGIN;
        let res = resolve_world_collision(0.0, -140.0, 0.0, 20.0, &world, 1.8);
        assert!(res.collided);
        let dist = (res.x * res.x + res.z * res.z).sqrt();
        assert!((dist - max_radius).abs() < 1e-3);
        assert!(res.speed_mps < 20.0 && res.speed_mps > 0.0);
    }

    #[test]
    fn exact_overlap_and_nan_state_recover_cleanly() {
        let world = WorldLayout {
            world_radius: 130.0,
            road_radius: 65.0,
            road_width: 14.0,
            obstacles: vec![WorldObstacle {
                x: 20.0,
                z: 0.0,
                radius: 2.0,
                kind: OBSTACLE_TREE,
            }],
        };
        let overlap = resolve_world_collision(20.0, 0.0, 0.0, 5.0, &world, 1.8);
        assert!(overlap.collided);
        assert!(overlap.x.is_finite() && overlap.z.is_finite());
        let sep = ((overlap.x - 20.0).powi(2) + overlap.z.powi(2)).sqrt();
        assert!(sep >= 3.79);

        let recovered = resolve_world_collision(f32::NAN, 0.0, f32::INFINITY, 10.0, &world, 1.8);
        assert_eq!(recovered.x, world.road_radius);
        assert_eq!(recovered.z, 0.0);
        assert_eq!(recovered.heading_rad, 0.0);
        assert_eq!(recovered.speed_mps, 0.0);
    }
}
