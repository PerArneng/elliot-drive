mod camera;
mod engine;
mod paddles;
mod physics;
mod world;

pub use camera::CameraController;
pub use elliot_types::{
    CameraMode, DriveGear, DriveInput, DriveSnapshot, WorldLayout, WorldObstacle,
};
pub use engine::{DriveEngine, EngineConfig};
pub use paddles::{PaddleConfig, PaddleController, PaddleOutput};
pub use physics::{sanitize_dt, sanitize_steering, PhysicsConfig, VehicleState};
pub use world::{
    compute_road_progress, default_world_layout, resolve_world_collision, wrap_angle_rad,
    BOUNDARY_MARGIN, CollisionResult, DEFAULT_ROAD_RADIUS, DEFAULT_ROAD_WIDTH,
    DEFAULT_WORLD_RADIUS, OBSTACLE_ARCH, OBSTACLE_HOUSE, OBSTACLE_TREE,
};
