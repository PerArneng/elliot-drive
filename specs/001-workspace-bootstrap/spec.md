---
id: 001
name: workspace-bootstrap
description: Scaffold Rust/Wasm workspace and Three.js React/TS web app
---

# 001 workspace-bootstrap

**Depends on:** none.

## Goal
Establish the monorepo workspace layout, build pipeline, lint rules, and shared simulation/input contract types so the Rust/WebAssembly driving core, Thrustmaster T80 + keyboard input adapters, and Three.js renderer can be developed in parallel and verified locally with zero browser or OS IO in pure modules.

## Background
Elliot Drive is a kid-friendly, fullscreen 3D web driving simulator that launches straight into drive mode (no menus or levels initially). Per `AGENTS.md`, simulation logic lives in Rust compiled to WebAssembly (`wasm32-unknown-unknown`) following `rust-architecture`, and rendering/input/UI live in React + TypeScript + Three.js following `typescript-architecture`.

Defining the shared `DriveInput`, `CameraMode`, and `DriveSnapshot` data contracts upfront unblocks parallel work on specs `002`, `003`, and `004`.

## Approach
1. **Rust workspace** at repo root:
   - `Cargo.toml` workspace with `[workspace.lints.clippy]` and members:
     - `crates/elliot-types/` — pure shared types & constants (`DriveInput`, `CameraMode` (`Cockpit`, `ThirdPerson`), `DriveGear` (`Drive`, `Reverse`, `Stopped`), `CarState`, `DriveSnapshot`).
     - `crates/elliot-core/` — pure simulation crate with placeholder facade (`DriveEngine`) and `Clock`/pure step API.
     - `crates/elliot-wasm/` — thin `wasm-bindgen` edge crate compiling to `wasm32-unknown-unknown` (via `wasm-pack` or `wasm-bindgen`).
   - `clippy.toml` with `disallowed-methods` and `disallowed-macros` enforcing the IO-free rule in pure crates.
2. **Web frontend** in `web/`:
   - Vite + React + TypeScript (`strict: true`, `noUncheckedIndexedAccess: true`), Three.js (`three`, `@types/three`), and Vitest.
   - `web/eslint.config.js` enforcing IO restrictions (`fetch`, `Date.now`, `new Date()`, `localStorage`, `import.meta`) and one-way layer boundaries (`types/` -> none, `core/` -> `types/`, `ui/` -> `core/` + `types/`, `edges/` -> `core/` + `types/`, `main.tsx` as the single composition root).
   - Directory skeleton:
     - `web/src/types/` — shared readonly TypeScript mirrors of `DriveInput`, `CameraMode`, `DriveSnapshot`.
     - `web/src/core/` — edge interfaces (`SimulationEngine`, `InputSource`, `WorldRenderer`, `Clock`, `FrameScheduler`) and `index.ts` re-exports.
     - `web/src/edges/` — placeholder stubs for Wasm, input, renderer, and clock edges.
     - `web/src/ui/` — `EdgesContext.tsx` and minimal fullscreen `<App />` shell (100vw x 100vh, no scrollbars, no title screen or menus).
     - `web/src/main.tsx` — single composition root.
3. **Build & check scripts** (e.g. root `Makefile` or `package.json` scripts) to build Wasm into `web/src/wasm/` (gitignored generated artifacts) and run Rust + TS checks.

## Verification
- `cargo test --workspace` passes (with unit tests on shared types and stub engine).
- `cargo clippy --workspace -- -D warnings` passes; `cargo tree -p elliot-core` shows no `wasm-bindgen` or IO crates.
- `cargo build -p elliot-wasm --target wasm32-unknown-unknown` (or `wasm-pack build`) succeeds cleanly.
- In `web/`: `npm run typecheck`, `npm run lint`, `npm test`, and `npm run build` all pass.
- Opening the dev build renders a fullscreen viewport with zero menus/chrome blocking the canvas.

## Out of scope
- Actual vehicle physics, paddle smoothing, or world collision (spec `002`).
- Thrustmaster T80 WebHID/Gamepad or keyboard input handling (spec `003`).
- Three.js 3D world, car model, or camera rig (spec `004`).
- Full loop integration (spec `005`).
- Any menus, level selection, or audio.

## Result
(Filled in when the spec moves to done or dropped: what was built, decisions, numbers, follow-ups.)
