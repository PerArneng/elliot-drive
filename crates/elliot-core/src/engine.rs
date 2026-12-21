use elliot_types::{DriveInput, DriveSnapshot, WorldLayout};

use crate::camera::CameraController;
use crate::paddles::{PaddleConfig, PaddleController, PaddleOutput};
use crate::physics::{sanitize_dt, sanitize_steering, step_vehicle, PhysicsConfig, VehicleState};
use crate::world::{compute_road_progress, default_world_layout};

const MAX_SUBSTEPS_PER_FRAME: u32 = 10;

/// Combined configuration for [`DriveEngine`].
#[derive(Debug, Clone, Copy, PartialEq, Default)]
pub struct EngineConfig {
    pub paddles: PaddleConfig,
    pub physics: PhysicsConfig,
}

/// Pure driving simulation facade.
///
/// Coordinates digital paddle smoothing, fixed-timestep arcade vehicle physics,
/// soft world boundaries/obstacle deflection, and camera mode toggle state with
/// zero external dependencies and zero IO.
#[derive(Debug, Clone)]
pub struct DriveEngine {
    config: EngineConfig,
    world: WorldLayout,
    paddles: PaddleController,
    camera: CameraController,
    vehicle: VehicleState,
    accumulator: f32,
    last_paddle: PaddleOutput,
    snapshot: DriveSnapshot,
}

impl DriveEngine {
    pub fn new() -> Self {
        Self::with_config(EngineConfig::default())
    }

    pub fn with_config(config: EngineConfig) -> Self {
        let world = default_world_layout();
        let vehicle = VehicleState::spawn_on_road(world.road_radius);
        let paddles = PaddleController::new(config.paddles);
        let camera = CameraController::new();
        let last_paddle = paddles.output();
        let snapshot = build_snapshot(&vehicle, last_paddle, camera.mode());
        Self {
            config,
            world,
            paddles,
            camera,
            vehicle,
            accumulator: 0.0,
            last_paddle,
            snapshot,
        }
    }

    pub fn step(&mut self, input: DriveInput, dt_secs: f32) -> DriveSnapshot {
        // Always evaluate camera edge trigger even when dt == 0.
        let camera_mode = self.camera.step(input.camera_toggle);
        let steering = sanitize_steering(input.steering);
        let dt = sanitize_dt(dt_secs, self.config.physics.max_frame_dt);

        if dt > 0.0 {
            let fixed_dt = self.config.physics.fixed_dt.max(1e-4);
            self.accumulator = (self.accumulator + dt).min(self.config.physics.max_frame_dt);
            let mut substeps = 0u32;
            while self.accumulator + 1e-6 >= fixed_dt && substeps < MAX_SUBSTEPS_PER_FRAME {
                self.last_paddle = self.paddles.step(
                    input.gas,
                    input.brake_reverse,
                    self.vehicle.speed_mps,
                    fixed_dt,
                );
                step_vehicle(
                    &mut self.vehicle,
                    steering,
                    self.last_paddle,
                    &self.world,
                    &self.config.physics,
                    fixed_dt,
                );
                self.accumulator = (self.accumulator - fixed_dt).max(0.0);
                substeps += 1;
            }
        }

        self.snapshot = build_snapshot(&self.vehicle, self.last_paddle, camera_mode);
        self.snapshot
    }

    pub fn snapshot(&self) -> DriveSnapshot {
        self.snapshot
    }

    pub fn world_layout(&self) -> &WorldLayout {
        &self.world
    }
}

impl Default for DriveEngine {
    fn default() -> Self {
        Self::new()
    }
}

fn build_snapshot(
    vehicle: &VehicleState,
    paddle: PaddleOutput,
    camera_mode: elliot_types::CameraMode,
) -> DriveSnapshot {
    DriveSnapshot {
        x: vehicle.x,
        z: vehicle.z,
        heading_rad: vehicle.heading_rad,
        speed_mps: vehicle.speed_mps,
        steering_angle_rad: vehicle.steering_angle_rad,
        throttle: paddle.throttle,
        brake: paddle.brake,
        gear: paddle.gear,
        camera_mode,
        wheel_spin_rad: vehicle.wheel_spin_rad,
        road_progress: compute_road_progress(vehicle.x, vehicle.z),
    }
}

#[cfg(test)]
mod tests {
    use super::*;
    use elliot_types::{CameraMode, DriveGear};

    #[test]
    fn starts_stopped_on_road_in_cockpit() {
        let engine = DriveEngine::new();
        let snap = engine.snapshot();
        assert_eq!(snap.camera_mode, CameraMode::Cockpit);
        assert_eq!(snap.gear, DriveGear::Stopped);
        assert_eq!(snap.speed_mps, 0.0);
        assert_eq!(snap.x, 65.0);
        assert_eq!(snap.z, 0.0);
        assert_eq!(snap.heading_rad, 0.0);
        assert_eq!(snap.road_progress, 0.0);
        assert!(engine.world_layout().obstacles.len() >= 30);
    }

    #[test]
    fn camera_toggle_flips_on_rising_edge_even_at_zero_dt() {
        let mut engine = DriveEngine::new();
        let pressed = DriveInput {
            camera_toggle: true,
            ..DriveInput::default()
        };
        assert_eq!(engine.step(pressed, 0.0).camera_mode, CameraMode::ThirdPerson);
        assert_eq!(engine.step(pressed, 1.0 / 60.0).camera_mode, CameraMode::ThirdPerson);
        assert_eq!(
            engine.step(DriveInput::default(), 1.0 / 60.0).camera_mode,
            CameraMode::ThirdPerson
        );
        assert_eq!(engine.step(pressed, 0.0).camera_mode, CameraMode::Cockpit);
    }

    #[test]
    fn sanitizes_non_finite_and_out_of_range_inputs() {
        let mut engine = DriveEngine::new();
        let bad_input = DriveInput {
            steering: f32::NAN,
            gas: true,
            ..DriveInput::default()
        };
        let snap = engine.step(bad_input, f32::NAN);
        assert_eq!(snap.steering_angle_rad, 0.0);
        assert_eq!(snap.speed_mps, 0.0);

        let clamped_high = DriveInput {
            steering: 5.0,
            gas: true,
            ..DriveInput::default()
        };
        let mut last = snap;
        for _ in 0..60 {
            last = engine.step(clamped_high, 1.0 / 60.0);
        }
        assert!(last.steering_angle_rad > 0.0);
        assert!(last.steering_angle_rad <= EngineConfig::default().physics.max_steer_angle_rad);

        let clamped_neg_dt = engine.step(
            DriveInput {
                steering: -5.0,
                ..DriveInput::default()
            },
            -1.0,
        );
        assert_eq!(clamped_neg_dt.speed_mps, last.speed_mps);
        assert_eq!(clamped_neg_dt.x, last.x);
        assert_eq!(clamped_neg_dt.z, last.z);
    }
}
