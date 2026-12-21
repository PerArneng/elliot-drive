use elliot_types::{DriveGear, WorldLayout};

use crate::paddles::PaddleOutput;
use crate::world::{resolve_world_collision, wrap_angle_rad};

/// Tuning parameters for the forgiving, kid-friendly arcade vehicle model.
#[derive(Debug, Clone, Copy, PartialEq)]
pub struct PhysicsConfig {
    /// Fixed internal physics step duration (s).
    pub fixed_dt: f32,
    /// Maximum accepted frame delta (s) to prevent tab-switch spikes.
    pub max_frame_dt: f32,
    /// Gentle forward top speed (m/s, ~86 km/h feel).
    pub max_forward_speed: f32,
    /// Gentle reverse top speed (m/s, ~29 km/h feel).
    pub max_reverse_speed: f32,
    /// Peak forward acceleration (m/s²).
    pub forward_accel: f32,
    /// Peak reverse acceleration (m/s²).
    pub reverse_accel: f32,
    /// Peak braking deceleration (m/s²).
    pub brake_decel: f32,
    /// Proportional coasting drag factor (1/s).
    pub coast_drag: f32,
    /// Constant rolling friction deceleration while coasting (m/s²).
    pub rolling_friction: f32,
    /// Exponential steering smoothing rate (1/s).
    pub steering_response: f32,
    /// Maximum visual wheel/steering-wheel angle (rad).
    pub max_steer_angle_rad: f32,
    /// Base cornering turn rate at low-medium speed (rad/s).
    pub base_turn_rate: f32,
    /// Turn rate multiplier at top speed for forgiving high-speed stability.
    pub high_speed_turn_factor: f32,
    /// Effective wheel radius (m) used to advance `wheel_spin_rad`.
    pub wheel_radius: f32,
    /// Vehicle collision radius (m).
    pub car_radius: f32,
}

impl Default for PhysicsConfig {
    fn default() -> Self {
        Self {
            fixed_dt: 1.0 / 60.0,
            max_frame_dt: 0.1,
            max_forward_speed: 24.0,
            max_reverse_speed: 8.0,
            forward_accel: 10.5,
            reverse_accel: 6.5,
            brake_decel: 16.0,
            coast_drag: 0.45,
            rolling_friction: 1.2,
            steering_response: 7.5,
            max_steer_angle_rad: 0.52,
            base_turn_rate: 1.65,
            high_speed_turn_factor: 0.55,
            wheel_radius: 0.34,
            car_radius: 1.8,
        }
    }
}

/// Kinematic state of the player vehicle on the XZ plane.
///
/// Coordinate convention:
/// - Forward vector = `(sin(heading_rad), -cos(heading_rad))`.
/// - `heading_rad = 0.0` faces `-Z`.
/// - Positive `heading_rad` turns right (clockwise when viewed from `+Y`).
#[derive(Debug, Clone, Copy, PartialEq)]
pub struct VehicleState {
    pub x: f32,
    pub z: f32,
    pub heading_rad: f32,
    pub speed_mps: f32,
    pub smoothed_steering: f32,
    pub steering_angle_rad: f32,
    pub wheel_spin_rad: f32,
}

impl VehicleState {
    pub const fn spawn_on_road(road_radius: f32) -> Self {
        Self {
            x: road_radius,
            z: 0.0,
            heading_rad: 0.0,
            speed_mps: 0.0,
            smoothed_steering: 0.0,
            steering_angle_rad: 0.0,
            wheel_spin_rad: 0.0,
        }
    }
}

/// Clamps frame delta into `[0.0, max_dt]`, turning NaN, infinity, and negative values into `0.0`.
pub fn sanitize_dt(dt_secs: f32, max_dt: f32) -> f32 {
    if dt_secs.is_finite() && dt_secs > 0.0 {
        dt_secs.min(max_dt.max(0.0))
    } else {
        0.0
    }
}

/// Clamps steering input into `[-1.0, 1.0]`, turning NaN and infinity into `0.0`.
pub fn sanitize_steering(steering: f32) -> f32 {
    if steering.is_finite() {
        steering.clamp(-1.0, 1.0)
    } else {
        0.0
    }
}

/// Advances vehicle kinematics and resolves world/obstacle collisions for a single fixed step.
pub fn step_vehicle(
    state: &mut VehicleState,
    raw_steering: f32,
    paddle: PaddleOutput,
    world: &WorldLayout,
    config: &PhysicsConfig,
    dt: f32,
) {
    if !dt.is_finite() || dt <= 0.0 {
        return;
    }

    let steer_target = sanitize_steering(raw_steering);
    let steer_alpha = 1.0 - (-config.steering_response * dt).exp();
    state.smoothed_steering += (steer_target - state.smoothed_steering) * steer_alpha;
    state.smoothed_steering = state.smoothed_steering.clamp(-1.0, 1.0);
    state.steering_angle_rad = state.smoothed_steering * config.max_steer_angle_rad;

    // Longitudinal acceleration, braking, and gentle coasting drag.
    let mut speed = if state.speed_mps.is_finite() {
        state.speed_mps
    } else {
        0.0
    };

    if paddle.brake > 0.0 {
        speed = approach_zero(speed, config.brake_decel * paddle.brake * dt);
    } else if paddle.gear == DriveGear::Drive && paddle.throttle > 0.0 {
        let accel = config.forward_accel * paddle.throttle;
        let drag = speed.max(0.0) * (accel / config.max_forward_speed.max(0.1));
        speed = (speed + (accel - drag) * dt).min(config.max_forward_speed);
    } else if paddle.gear == DriveGear::Reverse && paddle.throttle > 0.0 {
        let accel = config.reverse_accel * paddle.throttle;
        let drag = (-speed).max(0.0) * (accel / config.max_reverse_speed.max(0.1));
        speed = (speed - (accel - drag) * dt).max(-config.max_reverse_speed);
    } else {
        let drag_step = (speed.abs() * config.coast_drag + config.rolling_friction) * dt;
        speed = approach_zero(speed, drag_step);
    }

    // Speed-sensitive forgiving turn rate (no spinning in place, stable at top speed).
    let abs_speed = speed.abs();
    let low_speed_scale = (abs_speed / 3.0).min(1.0);
    let speed_ratio = (abs_speed / config.max_forward_speed.max(0.1)).min(1.0);
    let high_speed_scale = 1.0 - (1.0 - config.high_speed_turn_factor) * speed_ratio;
    let direction_sign = if speed < 0.0 { -1.0 } else { 1.0 };
    let yaw_rate =
        state.smoothed_steering * config.base_turn_rate * low_speed_scale * high_speed_scale;

    state.heading_rad = wrap_angle_rad(state.heading_rad + yaw_rate * direction_sign * dt);

    // Integrate position along forward = (sin(heading), -cos(heading)).
    let distance = speed * dt;
    state.x += state.heading_rad.sin() * distance;
    state.z += -state.heading_rad.cos() * distance;
    state.speed_mps = speed;

    // Resolve soft world boundary and gentle obstacle deflection.
    let collision = resolve_world_collision(
        state.x,
        state.z,
        state.heading_rad,
        state.speed_mps,
        world,
        config.car_radius,
    );
    state.x = collision.x;
    state.z = collision.z;
    state.heading_rad = collision.heading_rad;
    state.speed_mps = collision.speed_mps;

    // Advance wheel spin based on final longitudinal travel.
    let effective_radius = config.wheel_radius.max(0.05);
    state.wheel_spin_rad += (state.speed_mps * dt) / effective_radius;
}

fn approach_zero(value: f32, step: f32) -> f32 {
    if value > 0.0 {
        (value - step).max(0.0)
    } else if value < 0.0 {
        (value + step).min(0.0)
    } else {
        0.0
    }
}

#[cfg(test)]
mod tests {
    use super::*;
    use crate::world::default_world_layout;

    #[test]
    fn sanitizes_bad_dt_and_steering() {
        assert_eq!(sanitize_dt(f32::NAN, 0.1), 0.0);
        assert_eq!(sanitize_dt(f32::INFINITY, 0.1), 0.0);
        assert_eq!(sanitize_dt(-2.0, 0.1), 0.0);
        assert_eq!(sanitize_dt(5.0, 0.1), 0.1);
        assert_eq!(sanitize_dt(0.016, 0.1), 0.016);

        assert_eq!(sanitize_steering(f32::NAN), 0.0);
        assert_eq!(sanitize_steering(f32::NEG_INFINITY), 0.0);
        assert_eq!(sanitize_steering(3.5), 1.0);
        assert_eq!(sanitize_steering(-2.5), -1.0);
        assert_eq!(sanitize_steering(-0.4), -0.4);
    }

    #[test]
    fn forward_drive_accelerates_along_minus_z_and_caps_speed() {
        let world = WorldLayout {
            world_radius: 500.0,
            road_radius: 65.0,
            road_width: 14.0,
            obstacles: Vec::new(),
        };
        let config = PhysicsConfig::default();
        let mut state = VehicleState::spawn_on_road(world.road_radius);
        let paddle = PaddleOutput {
            throttle: 1.0,
            brake: 0.0,
            gear: DriveGear::Drive,
        };

        for _ in 0..600 {
            step_vehicle(&mut state, 0.0, paddle, &world, &config, config.fixed_dt);
        }
        assert!(state.speed_mps > 20.0 && state.speed_mps <= config.max_forward_speed);
        assert!(state.z < 0.0);
        assert!(state.wheel_spin_rad > 0.0);
    }

    #[test]
    fn reverse_caps_speed_and_spins_wheels_backwards() {
        let world = default_world_layout();
        let config = PhysicsConfig::default();
        let mut state = VehicleState::spawn_on_road(world.road_radius);
        let paddle = PaddleOutput {
            throttle: 1.0,
            brake: 0.0,
            gear: DriveGear::Reverse,
        };

        for _ in 0..240 {
            step_vehicle(&mut state, 0.0, paddle, &world, &config, config.fixed_dt);
        }
        assert!(state.speed_mps < -6.0 && state.speed_mps >= -config.max_reverse_speed);
        assert!(state.z > 0.0);
        assert!(state.wheel_spin_rad < 0.0);
    }

    #[test]
    fn braking_and_coasting_never_overshoot_zero() {
        let world = default_world_layout();
        let config = PhysicsConfig::default();
        let mut state = VehicleState::spawn_on_road(world.road_radius);
        state.speed_mps = 0.1;

        let brake = PaddleOutput {
            throttle: 0.0,
            brake: 1.0,
            gear: DriveGear::Drive,
        };
        step_vehicle(&mut state, 0.0, brake, &world, &config, config.fixed_dt);
        assert_eq!(state.speed_mps, 0.0);

        state.speed_mps = -0.01;
        let coast = PaddleOutput::default();
        step_vehicle(&mut state, 0.0, coast, &world, &config, config.fixed_dt);
        assert_eq!(state.speed_mps, 0.0);

        state.speed_mps = -0.05;
        step_vehicle(&mut state, 0.0, coast, &world, &config, config.fixed_dt);
        assert!(state.speed_mps > -0.05 && state.speed_mps < 0.0);
        for _ in 0..5 {
            step_vehicle(&mut state, 0.0, coast, &world, &config, config.fixed_dt);
        }
        assert_eq!(state.speed_mps, 0.0);
    }

    #[test]
    fn steering_right_increases_heading_when_moving_forward() {
        let world = default_world_layout();
        let config = PhysicsConfig::default();
        let mut state = VehicleState::spawn_on_road(world.road_radius);
        state.speed_mps = 10.0;
        let coast = PaddleOutput::default();

        for _ in 0..30 {
            step_vehicle(&mut state, 5.0, coast, &world, &config, config.fixed_dt);
        }
        assert!(state.heading_rad > 0.0);
        assert!(state.steering_angle_rad > 0.0 && state.steering_angle_rad <= config.max_steer_angle_rad);
        assert!(state.x > world.road_radius);
    }
}
