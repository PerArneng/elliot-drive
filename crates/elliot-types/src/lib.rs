pub const SNAPSHOT_F32_LEN: usize = 11;
pub const WORLD_HEADER_LEN: usize = 4;
pub const WORLD_OBSTACLE_STRIDE: usize = 4;

#[derive(Debug, Clone, Copy, PartialEq, Default)]
pub struct DriveInput {
    pub steering: f32,
    pub gas: bool,
    pub brake_reverse: bool,
    pub camera_toggle: bool,
}

#[derive(Debug, Clone, Copy, PartialEq, Eq, Default)]
#[repr(u32)]
pub enum CameraMode {
    #[default]
    Cockpit = 0,
    ThirdPerson = 1,
}

impl CameraMode {
    pub const fn as_u32(self) -> u32 {
        self as u32
    }

    pub const fn from_u32(value: u32) -> Option<Self> {
        match value {
            0 => Some(Self::Cockpit),
            1 => Some(Self::ThirdPerson),
            _ => None,
        }
    }
}

#[derive(Debug, Clone, Copy, PartialEq, Eq, Default)]
#[repr(u32)]
pub enum DriveGear {
    #[default]
    Stopped = 0,
    Drive = 1,
    Reverse = 2,
}

impl DriveGear {
    pub const fn as_u32(self) -> u32 {
        self as u32
    }

    pub const fn from_u32(value: u32) -> Option<Self> {
        match value {
            0 => Some(Self::Stopped),
            1 => Some(Self::Drive),
            2 => Some(Self::Reverse),
            _ => None,
        }
    }
}

#[derive(Debug, Clone, Copy, PartialEq, Default)]
pub struct DriveSnapshot {
    pub x: f32,
    pub z: f32,
    pub heading_rad: f32,
    pub speed_mps: f32,
    pub steering_angle_rad: f32,
    pub throttle: f32,
    pub brake: f32,
    pub gear: DriveGear,
    pub camera_mode: CameraMode,
    pub wheel_spin_rad: f32,
    pub road_progress: f32,
}

impl DriveSnapshot {
    /// Packs the snapshot in the shared C-ABI wire order:
    /// `[x, z, heading_rad, speed_mps, steering_angle_rad, throttle, brake, gear_code, camera_mode, wheel_spin_rad, road_progress]`.
    pub fn to_f32_array(self) -> [f32; SNAPSHOT_F32_LEN] {
        [
            self.x,
            self.z,
            self.heading_rad,
            self.speed_mps,
            self.steering_angle_rad,
            self.throttle,
            self.brake,
            self.gear.as_u32() as f32,
            self.camera_mode.as_u32() as f32,
            self.wheel_spin_rad,
            self.road_progress,
        ]
    }
}

#[derive(Debug, Clone, Copy, PartialEq)]
pub struct WorldObstacle {
    pub x: f32,
    pub z: f32,
    pub radius: f32,
    pub kind: u32,
}

#[derive(Debug, Clone, PartialEq)]
pub struct WorldLayout {
    pub world_radius: f32,
    pub road_radius: f32,
    pub road_width: f32,
    pub obstacles: Vec<WorldObstacle>,
}

impl WorldLayout {
    /// Packs the world layout in the shared C-ABI wire order:
    /// `[world_radius, road_radius, road_width, obstacle_count, x0, z0, r0, k0, ...]`.
    pub fn to_f32_vec(&self) -> Vec<f32> {
        let mut out = Vec::with_capacity(
            WORLD_HEADER_LEN + self.obstacles.len() * WORLD_OBSTACLE_STRIDE,
        );
        out.push(self.world_radius);
        out.push(self.road_radius);
        out.push(self.road_width);
        out.push(self.obstacles.len() as f32);
        for obstacle in &self.obstacles {
            out.push(obstacle.x);
            out.push(obstacle.z);
            out.push(obstacle.radius);
            out.push(obstacle.kind as f32);
        }
        out
    }
}

#[cfg(test)]
mod tests {
    use super::*;

    #[test]
    fn defaults_start_stopped_in_cockpit() {
        let snapshot = DriveSnapshot::default();
        assert_eq!(snapshot.gear, DriveGear::Stopped);
        assert_eq!(snapshot.camera_mode, CameraMode::Cockpit);
        assert_eq!(snapshot.to_f32_array(), [0.0; SNAPSHOT_F32_LEN]);
    }

    #[test]
    fn snapshot_to_f32_array_preserves_exact_order() {
        let snapshot = DriveSnapshot {
            x: 1.0,
            z: 2.0,
            heading_rad: 0.5,
            speed_mps: 12.5,
            steering_angle_rad: -0.25,
            throttle: 0.8,
            brake: 0.1,
            gear: DriveGear::Drive,
            camera_mode: CameraMode::ThirdPerson,
            wheel_spin_rad: 42.0,
            road_progress: 0.75,
        };
        assert_eq!(
            snapshot.to_f32_array(),
            [1.0, 2.0, 0.5, 12.5, -0.25, 0.8, 0.1, 1.0, 1.0, 42.0, 0.75]
        );
    }

    #[test]
    fn enum_conversions_handle_valid_and_invalid_codes() {
        assert_eq!(CameraMode::from_u32(0), Some(CameraMode::Cockpit));
        assert_eq!(CameraMode::from_u32(1), Some(CameraMode::ThirdPerson));
        assert_eq!(CameraMode::from_u32(2), None);
        assert_eq!(DriveGear::from_u32(0), Some(DriveGear::Stopped));
        assert_eq!(DriveGear::from_u32(1), Some(DriveGear::Drive));
        assert_eq!(DriveGear::from_u32(2), Some(DriveGear::Reverse));
        assert_eq!(DriveGear::from_u32(99), None);
    }

    #[test]
    fn world_layout_packs_header_and_obstacles() {
        let layout = WorldLayout {
            world_radius: 120.0,
            road_radius: 60.0,
            road_width: 14.0,
            obstacles: vec![
                WorldObstacle {
                    x: 10.0,
                    z: -20.0,
                    radius: 2.5,
                    kind: 1,
                },
                WorldObstacle {
                    x: -5.0,
                    z: 15.0,
                    radius: 4.0,
                    kind: 3,
                },
            ],
        };
        assert_eq!(
            layout.to_f32_vec(),
            vec![120.0, 60.0, 14.0, 2.0, 10.0, -20.0, 2.5, 1.0, -5.0, 15.0, 4.0, 3.0]
        );
    }

    #[test]
    fn empty_world_layout_packs_header_with_zero_count() {
        let layout = WorldLayout {
            world_radius: 100.0,
            road_radius: 50.0,
            road_width: 12.0,
            obstacles: Vec::new(),
        };
        assert_eq!(layout.to_f32_vec(), vec![100.0, 50.0, 12.0, 0.0]);
    }
}
