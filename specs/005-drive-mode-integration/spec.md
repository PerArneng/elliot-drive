---
id: 005
name: drive-mode-integration
description: Wire fullscreen always-on drive mode with Wasm engine, wheel/keyboard input, and 3D view
---

# 005 drive-mode-integration

**Depends on:** 002, 003, 004.

## Goal
Connect the Rust/Wasm driving engine (`002`), Thrustmaster T80 + keyboard input adapters (`003`), and Three.js world/car/camera renderer (`004`) into the fullscreen always-on drive experience with zero menus or levels, ready for a kid to sit down and drive immediately.

## Background
The simulator must launch straight into drive mode — no start screen, no level picker, no modal dialogs blocking the car. Keyboard and already-authorized/gamepad wheels work immediately on load. Because WebHID requires a browser user gesture the first time a Thrustmaster T80 is paired, we provide only a small, unobtrusive corner button to connect the wheel when WebHID is available and no wheel is connected yet, plus a subtle camera-toggle icon button (mirroring the wheel/keyboard button) that never interrupts driving.

Per `typescript-architecture`, `web/src/main.tsx` is the single composition root wiring real edges (`WasmSimulationEngine`, `WebHidT80Source`, `GamepadInputSource`, `KeyboardInputSource`, `ThreeWorldRenderer`, `SystemClock`, `RafFrameScheduler`), while the game loop controller and React UI stay thin and fully testable against in-memory fakes.

## Approach
1. **Pure drive loop coordinator (`web/src/core/drive-loop.ts`)**:
   - Coordinates per-frame `clock` delta -> read combined `DriveInput` -> `engine.step(input, dtSecs)` -> `renderer.render(snapshot, dtSecs)` -> lightweight HUD state callback (only speed/gear/camera/wheel status, throttled or cheap).
   - Handles start/stop cleanup cleanly without leaking listeners or animation frames.
2. **Wasm engine edge (`web/src/edges/wasm-engine.ts`)**:
   - Loads `elliot-wasm`, constructs `DriveEngine`, exposes `worldLayout()` and `step(input, dtSecs) -> DriveSnapshot` matching `SimulationEngine`.
3. **Minimal fullscreen UI (`web/src/ui/`)**:
   - Fullscreen `<canvas>` (`100vw x 100vh`, `overflow: hidden`) active immediately on mount in `Cockpit` view.
   - Tiny, unobtrusive top-corner controls (non-blocking, pointer-events only on the small pills):
     - **"Connect Wheel"** pill shown only when WebHID is supported and no wheel is connected; triggers `requestWheel()` and disappears (or shrinks to a tiny green wheel dot) once connected.
     - **Camera view toggle** pill (shows Cockpit / 3rd Person icon) wired to the same camera toggle action as the wheel button and `C` key, handy for parents or mouse/touch testing.
   - No menus, no level selection, no pause gates, no text clutter for kids.
4. **Composition root (`web/src/main.tsx`)**:
   - Initializes Wasm, constructs all real edges, passes `AppEdges` into `<EdgesProvider>`, and mounts `<App />`.

## Verification
- Vitest integration tests (`web/src/core/drive-loop.test.ts` and `web/src/ui/App.test.tsx`) using in-memory fakes (`ManualClock`, fake input, fake engine, fake renderer):
  - App mounts directly into drive mode in `Cockpit` view with no menu or level gate.
  - Pressing right paddle / `W` / `ArrowUp` advances forward speed in the engine and renders updated snapshots.
  - Pressing left paddle / `S` / `ArrowDown` brakes and transitions into reverse.
  - Pressing the camera toggle button (wheel button, `C` key, or corner pill) switches `Cockpit` ↔ `ThirdPerson` and back.
  - Clicking "Connect Wheel" invokes the WebHID edge and updates status cleanly; rejected/cancelled picker errors are handled gracefully without crashing drive mode.
- Full workspace checks:
  - `cargo test --workspace` and `cargo clippy --workspace -- -D warnings`
  - `npm run typecheck`, `npm run lint`, `npm test`, `npm run build`
- Manual smoke test in Chromium: fullscreen 3D cockpit opens immediately, keyboard drives/brakes/reverses smoothly, `C` toggles cockpit ↔ 3rd-person view, and Thrustmaster T80 WebHID connects and drives with right/left paddles.

## Out of scope
- Main menu, settings menu, car selector, or level/track selector (deferred to future specs).
- Engine/driving sound effects (deferred to a future audio spec).
- Pedal set support (deferred until pedals are available).
- Multiplayer or persistent high scores.

## Result
(Filled in when the spec moves to done or dropped: what was built, decisions, numbers, follow-ups.)
