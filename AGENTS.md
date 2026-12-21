# Working on Elliot Drive

Elliot Drive is a web-based Three.js driving game with steering wheel support, designed as a fullscreen driving experience with simple menus.

## Architecture & technology

- **Rust + WebAssembly**: Put as much of the game as possible in Rust compiled to WebAssembly (`wasm32-unknown-unknown`) — vehicle physics, steering/input processing, paddle throttle/brake smoothing, track/world state, collision, scoring, and game state transitions. Follow [rust-architecture](.agents/skills/rust-architecture/SKILL.md) for Rust code structure, pure core vs. Wasm edge boundaries, and verification.
- **Three.js + React + TypeScript**: The game runs fullscreen with simple menus. Keep Three.js rendering, WebHID/Gamepad input adapters, audio, and any web interface/menus/HUD in React + TypeScript, following [typescript-architecture](.agents/skills/typescript-architecture/SKILL.md) for strict types, thin React components, pure core modules, and injected browser edges.

## Steering wheel support (Thrustmaster T80)

Read [references/thrustmaster-t80-protocol.md](references/thrustmaster-t80-protocol.md) before implementing or changing wheel support.

- **Target device**: Thrustmaster T80 Racing Wheel (Ferrari 488 GTB Edition, USB `044F:B668`), integrated via **WebHID** (preferred in Racing Wheel Mode) with **Gamepad API** fallback (Gamepad Mode) and keyboard fallback for testing without hardware.
- **No pedals initially**: For simplicity, do not require the pedal set initially.
- **Metal paddle shifters (behind the wheel) for gas and brake**: The metal paddles behind the T80 wheel are **digital on/off switches** (not analog) — they map to left/right bumper buttons (`TL`/`TR`, i.e. `L1`/`R1`, `data[6]` bits `0x01` and `0x02`). Even though they are digital, they can be used cleanly for a simple, pedal-free experience (e.g., right paddle = gas, left paddle = brake/reverse) by applying smooth throttle/brake ramp curves in the Rust simulation core.
- **Steering wheel lights / LEDs (engine start, etc.)**: The T80 has **only a single red status LED** controlled internally by hardware firmware to show its operating mode (solid red = Racing Wheel Mode, flashing red = Gamepad Mode). It has **no programmable LEDs and no USB HID output reports** to toggle lights from software, and the "ENGINE START" markings on the Ferrari 488 GTB rim are a standard D-pad/button cluster without a built-in LED. Render all engine-start, shift/rev, and dashboard indicator lights **in-game** (HUD / 3D cockpit) instead.

## Start here

Read the [GitHub spec workflow](.agents/skills/gh-spec-driven/SKILL.md). From the repository root, use `uv` and an authenticated GitHub CLI to check what is ready.

```sh
uv run .agents/skills/gh-spec-driven/scripts/wave-manager.py next
uv run .agents/skills/gh-spec-driven/scripts/gh-spec-manager.py list
```

The workflow uses GitHub labels `spec`, `status:working`, `status:hold`, `idea` and `wave`. Read the relevant `spec.md` and its Result before resuming an open issue. An implementation can be complete locally while the issue awaits a push.

## Spec-driven development

Start a spec for features, gameplay/physics changes, wheel/input integration, experiments, and architecture or technology decisions. Small documentation edits, typos and routine fixes can proceed directly.

1. Use `gh-spec-manager.py init` to create the issue and `specs/NNN-kebab-name/spec.md`. GitHub holds status. The file holds the plan and result. Use only the bundled scripts to create specs, update status and manage waves.
2. Fill in dependencies, goal, background, approach, verification and scope exclusions. Use `wave-manager.py` to group compatible work and respect wave dependencies.
3. Mark the issue `working` before implementation. Verify the change and record the result, including limitations and follow-ups.
4. Run `uv run .agents/skills/gh-spec-driven/scripts/gh-spec-manager.py check` before committing spec changes. Use `check --offline` for local validation. After the result lands on `origin/main`, mark the spec `done` and run `wave-manager.py sync`.
