use std::sync::Mutex;

use elliot_core::DriveEngine;
use elliot_types::{DriveInput, SNAPSHOT_F32_LEN};

struct WasmState {
    engine: DriveEngine,
    snapshot_buf: [f32; SNAPSHOT_F32_LEN],
    world_buf: Vec<f32>,
}

impl WasmState {
    fn new() -> Self {
        let engine = DriveEngine::new();
        let snapshot_buf = engine.snapshot().to_f32_array();
        let world_buf = engine.world_layout().to_f32_vec();
        Self {
            engine,
            snapshot_buf,
            world_buf,
        }
    }
}

static STATE: Mutex<Option<WasmState>> = Mutex::new(None);

#[no_mangle]
pub extern "C" fn engine_init() {
    let mut guard = match STATE.lock() {
        Ok(guard) => guard,
        Err(poisoned) => poisoned.into_inner(),
    };
    *guard = Some(WasmState::new());
}

#[no_mangle]
pub extern "C" fn engine_step(
    steering: f32,
    gas: u32,
    brake_reverse: u32,
    camera_toggle: u32,
    dt_secs: f32,
) {
    let mut guard = match STATE.lock() {
        Ok(guard) => guard,
        Err(poisoned) => poisoned.into_inner(),
    };
    let state = guard.get_or_insert_with(WasmState::new);
    let input = DriveInput {
        steering,
        gas: gas != 0,
        brake_reverse: brake_reverse != 0,
        camera_toggle: camera_toggle != 0,
    };
    state.snapshot_buf = state.engine.step(input, dt_secs).to_f32_array();
}

#[no_mangle]
pub extern "C" fn engine_snapshot_ptr() -> *const f32 {
    let guard = match STATE.lock() {
        Ok(guard) => guard,
        Err(poisoned) => poisoned.into_inner(),
    };
    match guard.as_ref() {
        Some(state) => state.snapshot_buf.as_ptr(),
        None => std::ptr::null(),
    }
}

#[no_mangle]
pub extern "C" fn engine_snapshot_len() -> usize {
    SNAPSHOT_F32_LEN
}

#[no_mangle]
pub extern "C" fn engine_world_ptr() -> *const f32 {
    let guard = match STATE.lock() {
        Ok(guard) => guard,
        Err(poisoned) => poisoned.into_inner(),
    };
    match guard.as_ref() {
        Some(state) => state.world_buf.as_ptr(),
        None => std::ptr::null(),
    }
}

#[no_mangle]
pub extern "C" fn engine_world_len() -> usize {
    let guard = match STATE.lock() {
        Ok(guard) => guard,
        Err(poisoned) => poisoned.into_inner(),
    };
    guard.as_ref().map_or(0, |state| state.world_buf.len())
}

#[cfg(test)]
mod tests {
    use super::*;

    #[test]
    fn c_abi_init_step_and_buffer_lengths() {
        engine_init();
        assert_eq!(engine_snapshot_len(), SNAPSHOT_F32_LEN);
        assert!(!engine_snapshot_ptr().is_null());
        assert!(engine_world_len() >= 4 + 30 * 4);
        assert!(!engine_world_ptr().is_null());

        // SAFETY: `engine_init` populated `world_buf` and no other thread runs in this test.
        let world = unsafe { std::slice::from_raw_parts(engine_world_ptr(), engine_world_len()) };
        assert_eq!(world[0], 130.0);
        assert_eq!(world[1], 65.0);
        assert_eq!(world[2], 14.0);
        assert!(world[3] >= 30.0);
        assert_eq!(world.len(), 4 + (world[3] as usize) * 4);

        // Initial snapshot is stopped on the road at (65, 0) in Cockpit view.
        // SAFETY: `engine_init` populated `snapshot_buf` and no other thread runs in this test.
        let initial =
            unsafe { std::slice::from_raw_parts(engine_snapshot_ptr(), engine_snapshot_len()) };
        assert_eq!(initial[0], 65.0);
        assert_eq!(initial[1], 0.0);
        assert_eq!(initial[8], 0.0);

        engine_step(0.5, 1, 0, 1, 1.0 / 60.0);
        for _ in 0..30 {
            engine_step(0.5, 1, 0, 1, 1.0 / 60.0);
        }
        // SAFETY: `engine_step` updated `snapshot_buf` and no other thread runs in this test.
        let snap =
            unsafe { std::slice::from_raw_parts(engine_snapshot_ptr(), engine_snapshot_len()) };
        assert!(snap[1] < 0.0); // moved forward along -Z
        assert!(snap[3] > 0.0); // positive speed
        assert!(snap[5] > 0.0); // ramped throttle
        assert_eq!(snap[7], 1.0); // Drive gear
        assert_eq!(snap[8], 1.0); // ThirdPerson after single rising edge (no flicker while held)
    }
}
