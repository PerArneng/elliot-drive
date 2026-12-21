---
id: 002
name: rust-driving-core
description: Kid-friendly Rust/Wasm driving physics, paddle gas/brake-reverse, and camera state
---

# 002 rust-driving-core

**Depends on:** 001.

## Goal
Implement the pure Rust driving simulation core and thin `elliot-wasm` bindings so a kid can immediately drive around a safe, forgiving open world using digital right-paddle gas and left-paddle brake/reverse (no pedals required), with a single-button camera toggle starting in inside-the-car (`Cockpit`) view.

## Background
Elliot Drive is built for kids and must always be in drive mode with no levels, menus, or fail states. The Thrustmaster T80 metal paddles behind the wheel are digital on/off switches (`TL`/`TR`), and pedals are not available initially. Holding the right paddle should feel smooth and controllable (not jerky on/off), and holding the left paddle should brake smoothly to a stop and then seamlessly reverse without needing a gear shifter.

Per `AGENTS.md` and `rust-architecture`, all vehicle physics, paddle ramp curves, steering response, camera mode state, and world/boundary handling belong in pure Rust (`elliot-types` + `elliot-core`) with zero browser or OS IO.

## Approach
1. **Digital paddle smoothing (`crates/elliot-core/src/paddles.rs`)**:
   - Right paddle (`gas: bool`) ramps smoothed throttle `0.0..=1.0` smoothly up when held and decays smoothly when released.
   - Left paddle (`brake_reverse: bool`) ramps smoothed brake/reverse `0.0..=1.0`.
   - Automatic brake-to-reverse state machine:
     - When moving forward (`speed > stop_threshold`), left paddle applies braking force.
     - When speed reaches `<= stop_threshold` while left paddle remains held (after a brief, natural pause e.g. ~0.25s so kids don't accidentally jerk backward), the car smoothly enters reverse gear and accelerates backward up to a gentle reverse top speed (e.g. ~8 m/s).
     - When moving in reverse and right paddle is pressed, the car smoothly brakes to a stop and then accelerates forward again.
     - Holding both paddles simultaneously prioritizes braking to a gentle stop.
2. **Kid-friendly vehicle physics (`crates/elliot-core/src/physics.rs`)**:
   - Arcade bicycle/car model tuned for fun and forgiveness:
     - Gentle forward top speed (e.g. ~22–28 m/s / ~80–100 km/h feel), smooth acceleration, forgiving cornering without spin-outs or rollovers.
     - Steering input (`-1.0..=1.0`) with speed-sensitive turn rate so steering is responsive at low speeds and stable at higher speeds, plus smooth visual wheel angle output for cockpit steering wheel and front tire animation.
     - Fixed-timestep accumulator (e.g. 60 Hz, with `dt` clamped to prevent instability on tab-switch spikes).
3. **Open kid-friendly world & soft boundaries (`crates/elliot-core/src/world.rs`)**:
   - Deterministic open world description (e.g. a wide closed-loop scenic road + open grassy driving area + landmark/obstacle bounding shapes) exported as plain data so Three.js can render the exact same layout.
   - Soft boundary / gentle elastic deflection on world edges and obstacles so kids can never fall off the world or get permanently wedged.
4. **Camera mode state (`crates/elliot-core/src/camera.rs`)**:
   - `CameraMode::Cockpit` is the initial default state.
   - Edge-triggered `camera_toggle: bool` flips `Cockpit` ↔ `ThirdPerson` on rising edge (holding the button does not flicker).
5. **Facade & Wasm bindings**:
   - `DriveEngine` in `crates/elliot-core/src/engine.rs` owns simulation state and exposes `new(config)`, `step(input, dt_secs) -> DriveSnapshot`, and `world_layout() -> WorldLayout`.
   - `crates/elliot-wasm/src/lib.rs` wraps `DriveEngine` via `wasm-bindgen` with zero simulation logic of its own.

## Verification
- Unit tests (`#[cfg(test)]`) in every pure module covering happy paths and bad/edge cases:
  - Paddle ramp curves: smooth rise/decay, both paddles held, NaN/negative/huge `dt` clamping.
  - Brake-to-reverse: forward -> brake to stop -> hold left paddle -> reverse -> right paddle brakes -> forward.
  - Steering: out-of-range inputs clamped to `[-1.0, 1.0]`, NaN treated as `0.0`.
  - Camera toggle: starts in `Cockpit`, toggles to `ThirdPerson` on press, stays stable while held, toggles back to `Cockpit` on next press.
  - World bounds: driving into outer boundary or obstacle gently deflects without NaN, sticking, or escaping bounds.
- Integration tests in `crates/elliot-core/tests/` running multi-second driving sequences through `DriveEngine`.
- `cargo test --workspace`, `cargo clippy --workspace -- -D warnings`, and `cargo build -p elliot-wasm --target wasm32-unknown-unknown` all pass.

## Out of scope
- Analog pedal inputs (pedals are unavailable initially).
- Manual gear shifting, clutch, stall, fuel, damage, or fail states.
- Menus, levels, lap timers, or scoring systems.
- Browser WebHID/Gamepad/Keyboard parsing or Three.js rendering.

## Result
(Filled in when the spec moves to done or dropped: what was built, decisions, numbers, follow-ups.)
