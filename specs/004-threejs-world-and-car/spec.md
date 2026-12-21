---
id: 004
name: threejs-world-and-car
description: Three.js kid-friendly world, car cockpit/exterior, and cockpit/3rd-person cameras
---

# 004 threejs-world-and-car

**Depends on:** 001.

## Goal
Build the Three.js 3D scene, stylized car (with both interior cockpit and exterior meshes), and dual-mode camera system so the simulator opens in an engaging inside-the-car view and cleanly toggles to a behind-and-above 3rd-person chase view on a single button press.

## Background
Kids need a bright, colorful, readable 3D world with an immediate sense of motion and steering response. Because the Thrustmaster T80 has no programmable LEDs on the wheel rim, any engine/speed/reverse indicator lights must be rendered in-game on the 3D cockpit dashboard.

The experience starts inside the car (`CameraMode::Cockpit`) looking over the steering wheel and hood, and switches to a classic behind-and-above 3rd-person view (`CameraMode::ThirdPerson`) when the camera toggle button is pressed. Per `typescript-architecture`, camera math and interpolation live as pure functions in `web/src/core/camera.ts`, while Three.js scene/renderer management lives in `web/src/edges/renderer/`.

## Approach
1. **Pure camera rig math (`web/src/core/camera.ts`)**:
   - Compute target camera position & look-at target from `DriveSnapshot` (car position, heading, speed, `cameraMode`):
     - `Cockpit`: positioned at driver eye level inside the cabin, looking forward over the dashboard and hood with subtle speed/turn feel.
     - `ThirdPerson`: positioned behind and above the car (e.g. ~6.5m behind, ~3.2m high), smoothly following car heading/position via framerate-independent exponential damping so turns feel natural and never disorienting.
   - Handle instant or brief smooth switch between `Cockpit` and `ThirdPerson` without clipping through the car roof.
2. **3D Car model (`web/src/edges/renderer/car-mesh.ts`)**:
   - Built procedurally in Three.js (zero external asset downloads required to run offline):
     - **Interior cockpit** (visible in `Cockpit` view): bright stylized dashboard, rotating steering wheel synced to `DriveSnapshot.steeringAngle`, windshield A-pillars/frame, hood visible through windshield, and simple glowing in-cockpit indicator lights (green drive / amber reverse / speed bar LEDs).
     - **Exterior body** (visible in `ThirdPerson` view): colorful kid-friendly car silhouette, four wheels that spin with speed and steer on the front axle, headlights, and brake/reverse tail lights that glow when braking or reversing.
     - Clean visibility/clipping setup so interior parts never obstruct 3rd-person view and exterior roof never blocks cockpit view.
3. **Kid-friendly 3D driving world (`web/src/edges/renderer/world-mesh.ts`)**:
   - Constructed from the `WorldLayout` data provided by the core (matching the physics world):
     - Bright daytime sky, soft directional sunlight + hemisphere fill light, gentle shadows.
     - Wide looping road with clear lane markings and colorful curbs, surrounded by rolling green ground, simple stylized trees, houses/barns, arches/bridges, and friendly boundary fences/hedges so the world feels alive and gives strong visual speed cues.
4. **Thin Three.js renderer edge (`web/src/edges/renderer/three-renderer.ts`)**:
   - Implements `WorldRenderer` interface (`mount(canvas)`, `setWorld(layout)`, `render(snapshot, dtSecs)`, `resize(width, height)`, `dispose()`).
   - Handles device pixel ratio capping (e.g. `<= 2`) for smooth 60 FPS performance.

## Verification
- Vitest unit tests in `web/src/core/camera.test.ts` covering happy paths and bad cases:
  - `Cockpit` camera places eye inside cabin facing car heading across arbitrary positions/yaws.
  - `ThirdPerson` camera sits behind and above the car and smoothly converges toward target across multiple steps.
  - Switching `Cockpit` ↔ `ThirdPerson` produces finite, non-NaN vectors even with zero or huge `dt`.
- `npm run typecheck`, `npm run lint`, and `npm test` pass in `web/`.
- Visual/runtime check (once wired or via a minimal harness) confirms crisp rendering in both `Cockpit` (default) and `ThirdPerson` views with animated steering wheel, spinning/steering tires, and brake/reverse lights.

## Out of scope
- Physics simulation or collision detection (spec `002`).
- WebHID/Gamepad/Keyboard input handling (spec `003`).
- Complex photorealistic textures, weather/day-night cycles, or heavy external GLTF packs.
- Menus, level selection, or audio.

## Result
(Filled in when the spec moves to done or dropped: what was built, decisions, numbers, follow-ups.)
