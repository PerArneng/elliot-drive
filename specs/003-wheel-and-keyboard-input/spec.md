---
id: 003
name: wheel-and-keyboard-input
description: Thrustmaster T80 WebHID/Gamepad paddle controls and keyboard fallback
---

# 003 wheel-and-keyboard-input

**Depends on:** 001.

## Goal
Support driving with the Thrustmaster T80 Racing Wheel (preferring WebHID in Racing Wheel Mode, with Gamepad API fallback in Gamepad Mode) and with a standard keyboard, mapping the right metal paddle to gas, the left metal paddle to brake/reverse, steering to the wheel or keyboard, and a single button/key to toggle between inside-car and 3rd-person camera views.

## Background
Per `references/thrustmaster-t80-protocol.md` and `AGENTS.md`:
- Target wheel: Thrustmaster T80 Racing Wheel (Ferrari 488 GTB Edition, USB `044F:B668`).
- Pedals are not available at the moment; the metal paddles behind the wheel are digital switches mapped to `data[6] & 0x02` (right paddle / `TR` = gas) and `data[6] & 0x01` (left paddle / `TL` = brake & reverse).
- In Racing Wheel Mode, WebHID receives `>= 49`-byte input reports where steering is 16-bit little-endian at `data[43..=44]` and center drifts slightly after power-on, requiring center auto-calibration.
- One button on the wheel (plus a keyboard key) toggles camera view between inside-car and 3rd-person.
- Per `typescript-architecture`, all HID report decoding, calibration math, deadzone/normalization, and multi-source input merging live as pure functions in `web/src/core/`, while browser `navigator.hid`, `navigator.getGamepads`, and `window` keyboard listeners live in thin `web/src/edges/input/` adapters.

## Approach
1. **Pure T80 HID report decoder & steering calibrator (`web/src/core/t80-hid.ts`)**:
   - Parse `Uint8Array` reports (`length >= 49`; reject shorter reports cleanly without throwing):
     - Steering raw `u16 = (data[44] << 8) | data[43]`.
     - Right paddle (gas): `(data[6] & 0x02) !== 0`.
     - Left paddle (brake/reverse): `(data[6] & 0x01) !== 0`.
     - Camera toggle button: North/Triangle face button `(data[5] & 0x10) !== 0` (also easy for kids to reach on the wheel rim; documented clearly and configurable in constants).
     - Ignore pedal bytes (`data[45..=48]`) for now since pedals are not connected.
   - Pure steering center auto-calibrator: samples initial stable frames (delta below threshold over N frames) to lock center, normalizes to `[-1.0, 1.0]` with a small kid-friendly center deadzone.
2. **Pure Gamepad & Keyboard mappers (`web/src/core/gamepad-input.ts`, `web/src/core/keyboard-input.ts`)**:
   - Gamepad API mapper (T80 Gamepad Mode / generic gamepad): axis `0` -> steering `[-1, 1]` with deadzone; button `5` (`R1`/`RB`) -> gas; button `4` (`L1`/`LB`) -> brake/reverse; button `3` (`Triangle`/`Y`) -> camera toggle.
   - Keyboard mapper:
     - `ArrowLeft` / `KeyA` -> steer left (`-1`), `ArrowRight` / `KeyD` -> steer right (`+1`), both -> `0`.
     - `ArrowUp` / `KeyW` -> gas.
     - `ArrowDown` / `KeyS` -> brake/reverse.
     - `KeyC` (and `KeyV`) -> camera toggle.
     - Smooth keyboard steering ramp so tapping keys feels good for kids too.
3. **Pure input combiner (`web/src/core/input-combiner.ts`)**:
   - Merges active sources (WebHID T80 > Gamepad > Keyboard for steering when wheel is moved/connected, OR-combines digital paddles and camera-toggle edge across sources) into a single `DriveInput` with rising-edge detection for `cameraToggle`.
4. **Thin browser edges (`web/src/edges/input/`)**:
   - `WebHidT80Source`: handles `navigator.hid.getDevices()` (auto-reconnect previously granted wheel on load), `requestDevice({ filters: [{ vendorId: 0x044F, productId: 0xB668 }] })` triggered by user gesture, `inputreport` listener, and disconnect cleanup.
   - `GamepadInputSource`: polls `navigator.getGamepads()`.
   - `KeyboardInputSource`: listens to `keydown` / `keyup` and clears pressed keys on `blur` so keys never stick.
   - Expose connection status (`"disconnected" | "connected-webhid" | "connected-gamepad" | "unsupported"`) for minimal UI feedback.

## Verification
- Vitest unit tests in `web/src/core/*.test.ts` covering happy paths and bad cases:
  - T80 HID parser: valid 49+ byte packets (steering extremes/center, right paddle, left paddle, camera button, simultaneous presses) and malformed/short packets (`< 49` bytes, empty buffers).
  - Center auto-calibrator: off-center power-on neutral locks cleanly, deadzone suppresses jitter, clamping bounds to `[-1, 1]`.
  - Gamepad & Keyboard mappers: all key/button bindings, opposing keys cancel cleanly, blur resets state.
  - Input combiner: rising-edge camera toggle fires once per press (no repeat while held), priority/merging between wheel and keyboard.
- `npm run typecheck`, `npm run lint`, and `npm test` pass in `web/`.

## Out of scope
- Analog pedal parsing or calibration (pedals unavailable at the moment).
- Force feedback or LED control (T80 has no FFB motor and no programmable LEDs).
- Custom keybind remapping UI.
- Simulation physics or 3D rendering.

## Result
(Filled in when the spec moves to done or dropped: what was built, decisions, numbers, follow-ups.)
