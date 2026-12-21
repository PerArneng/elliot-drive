# Elliot Drive

Web-based Three.js driving game with a Rust/WebAssembly core, React + TypeScript UI, and Thrustmaster T80 steering wheel support.

## Highlights

- **Fullscreen 3D driving** rendered with Three.js and simple React + TypeScript menus/HUD.
- **Rust + WebAssembly core** handling physics, steering/input processing, and game state.
- **Thrustmaster T80 support** via WebHID / Gamepad API (see [references/thrustmaster-t80-protocol.md](references/thrustmaster-t80-protocol.md)), starting with pedal-free paddle gas/brake controls.
- **Spec-driven development** via GitHub issues and `specs/` (see [AGENTS.md](AGENTS.md)).
