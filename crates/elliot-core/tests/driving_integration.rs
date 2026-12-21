use elliot_core::{
    CameraMode, DriveEngine, DriveGear, DriveInput, BOUNDARY_MARGIN, DEFAULT_ROAD_RADIUS,
    DEFAULT_ROAD_WIDTH, DEFAULT_WORLD_RADIUS, OBSTACLE_ARCH, OBSTACLE_HOUSE, OBSTACLE_TREE,
};

const DT: f32 = 1.0 / 60.0;

#[test]
fn full_forward_brake_pause_reverse_forward_cycle() {
    let mut engine = DriveEngine::new();
    let gas = DriveInput {
        gas: true,
        ..DriveInput::default()
    };
    let brake_reverse = DriveInput {
        brake_reverse: true,
        ..DriveInput::default()
    };

    // 1. Accelerate forward smoothly along -Z.
    let mut snap = engine.snapshot();
    for _ in 0..180 {
        snap = engine.step(gas, DT);
    }
    assert_eq!(snap.gear, DriveGear::Drive);
    assert!(snap.speed_mps > 12.0 && snap.speed_mps <= 24.0);
    assert!(snap.throttle > 0.9);
    assert_eq!(snap.brake, 0.0);
    assert!(snap.z < 0.0);
    assert!(snap.wheel_spin_rad > 0.0);
    assert!(snap.road_progress > 0.0 && snap.road_progress < 0.5);

    // 2. Hold left paddle to brake smoothly to a stop (no instant reverse snap).
    let braking_snap = engine.step(brake_reverse, DT);
    assert_eq!(braking_snap.gear, DriveGear::Drive);
    assert!(braking_snap.brake > 0.0);
    assert!(braking_snap.speed_mps < snap.speed_mps);

    let mut stopped_at = None;
    let mut reversed_at = None;
    for step_idx in 0..240 {
        snap = engine.step(brake_reverse, DT);
        if stopped_at.is_none() && snap.speed_mps <= 0.25 && snap.gear == DriveGear::Stopped {
            stopped_at = Some(step_idx);
        }
        if reversed_at.is_none() && snap.gear == DriveGear::Reverse {
            reversed_at = Some(step_idx);
            break;
        }
    }
    let stopped_idx = stopped_at.expect("car should stop cleanly before reversing");
    let reversed_idx = reversed_at.expect("holding left paddle should enter reverse");
    // ~0.25s pause at 60 Hz ≈ 15 frames (allow slight tolerance for ramp timing).
    assert!(
        reversed_idx > stopped_idx + 8,
        "reverse should pause briefly after stopping (stopped={stopped_idx}, reversed={reversed_idx})"
    );

    // 3. Keep holding left paddle to reach gentle reverse speed.
    for _ in 0..180 {
        snap = engine.step(brake_reverse, DT);
    }
    assert_eq!(snap.gear, DriveGear::Reverse);
    assert!(snap.speed_mps < -5.0 && snap.speed_mps >= -8.0);
    assert!(snap.brake == 0.0);

    // 4. Hold right paddle to brake out of reverse and resume forward driving.
    let rev_brake = engine.step(gas, DT);
    assert_eq!(rev_brake.gear, DriveGear::Reverse);
    assert!(rev_brake.brake > 0.0);

    for _ in 0..180 {
        snap = engine.step(gas, DT);
    }
    assert_eq!(snap.gear, DriveGear::Drive);
    assert!(snap.speed_mps > 5.0);
}

#[test]
fn both_paddles_held_stops_car_safely() {
    let mut engine = DriveEngine::new();
    let gas = DriveInput {
        gas: true,
        ..DriveInput::default()
    };
    let both = DriveInput {
        gas: true,
        brake_reverse: true,
        ..DriveInput::default()
    };

    for _ in 0..120 {
        engine.step(gas, DT);
    }
    assert!(engine.snapshot().speed_mps > 8.0);

    let mut snap = engine.snapshot();
    for _ in 0..180 {
        snap = engine.step(both, DT);
    }
    assert_eq!(snap.speed_mps, 0.0);
    assert_eq!(snap.gear, DriveGear::Stopped);
    assert_eq!(snap.throttle, 0.0);
    assert_eq!(snap.brake, 1.0);
}

#[test]
fn driving_into_perimeter_never_escapes_or_produces_nan() {
    let mut engine = DriveEngine::new();
    let gas = DriveInput {
        gas: true,
        ..DriveInput::default()
    };
    let max_r = DEFAULT_WORLD_RADIUS - BOUNDARY_MARGIN;

    // Drive straight ahead for 25 simulated seconds — well past the boundary.
    for _ in 0..1500 {
        let snap = engine.step(gas, DT);
        assert!(snap.x.is_finite() && snap.z.is_finite());
        assert!(snap.heading_rad.is_finite() && snap.speed_mps.is_finite());
        assert!(snap.road_progress.is_finite() && (0.0..=1.0).contains(&snap.road_progress));
        let dist = (snap.x * snap.x + snap.z * snap.z).sqrt();
        assert!(
            dist <= max_r + 0.01,
            "car escaped soft world boundary: dist={dist}, max_r={max_r}"
        );
    }
}

#[test]
fn driving_with_huge_and_erratic_frame_dts_stays_stable() {
    let mut engine = DriveEngine::new();
    let input = DriveInput {
        steering: 0.4,
        gas: true,
        ..DriveInput::default()
    };
    let dts = [10.0, f32::NAN, -3.0, 0.0, 0.25, f32::INFINITY, 1.0 / 60.0, 0.033];
    for _ in 0..30 {
        for dt in dts {
            let snap = engine.step(input, dt);
            for value in snap.to_f32_array() {
                assert!(value.is_finite(), "non-finite value in snapshot: {snap:?}");
            }
        }
    }
    assert!(engine.snapshot().speed_mps > 0.0);
}

#[test]
fn world_layout_and_camera_toggle_match_contract() {
    let mut engine = DriveEngine::new();
    let world = engine.world_layout();
    assert_eq!(world.world_radius, DEFAULT_WORLD_RADIUS);
    assert_eq!(world.road_radius, DEFAULT_ROAD_RADIUS);
    assert_eq!(world.road_width, DEFAULT_ROAD_WIDTH);
    assert!(world.obstacles.len() >= 30);
    assert!(world.obstacles.iter().any(|o| o.kind == OBSTACLE_TREE));
    assert!(world.obstacles.iter().any(|o| o.kind == OBSTACLE_HOUSE));
    assert!(world.obstacles.iter().any(|o| o.kind == OBSTACLE_ARCH));

    assert_eq!(engine.snapshot().camera_mode, CameraMode::Cockpit);
    let toggle = DriveInput {
        camera_toggle: true,
        ..DriveInput::default()
    };
    assert_eq!(engine.step(toggle, DT).camera_mode, CameraMode::ThirdPerson);
    assert_eq!(engine.step(toggle, DT).camera_mode, CameraMode::ThirdPerson);
    assert_eq!(
        engine.step(DriveInput::default(), DT).camera_mode,
        CameraMode::ThirdPerson
    );
    assert_eq!(engine.step(toggle, DT).camera_mode, CameraMode::Cockpit);
}

#[test]
fn gentle_left_turn_follows_circular_road_and_advances_progress() {
    let mut engine = DriveEngine::new();
    let cruise = DriveInput {
        steering: -0.18,
        gas: true,
        ..DriveInput::default()
    };
    let start_progress = engine.snapshot().road_progress;
    for _ in 0..240 {
        engine.step(cruise, DT);
    }
    let snap = engine.snapshot();
    assert!(snap.road_progress > start_progress);
    assert!(snap.heading_rad < 0.0);
}
