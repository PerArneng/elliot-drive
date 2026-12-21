---
id: 009
name: graphics-realism-upgrade
description: Procedural sky, PBR textures, Nordic foliage, clearcoat vehicles, contact shadows and subtle bloom
---

# 009 graphics-realism-upgrade

**Depends on:** 004.

## Goal
Make the world look like a real Swedish suburb on a crisp late-morning day instead of flat-shaded primitives,
while holding 60 FPS in desktop Chromium. Concretely:

- A physically based sky with a Nordic sun at ~35° elevation that also drives the environment reflections on the
  glossy black Volvo V70, and fog that matches the horizon.
- Procedural albedo/normal/roughness textures for asphalt, curbs/sidewalks, meadow, Falu-red timber, plaster and roofs.
- Recognisable spruce and silver birch silhouettes, plus instanced boulders, shrubs, grass tufts and Swedish
  delineator posts (*kantstolpar*).
- Clearcoat paint on the player car and traffic, contact shadows under every vehicle, refined glass and interior trim.
- Subtle bloom so only lamps, brake lights and gauges glow.

## Background
The user asked for a graphics upgrade following `temp/graphix-improvements.md` (local brief, not committed). Baseline
(spec 004/005 build, 1600×900, headless Chromium on Apple Silicon): 60 FPS in both camera modes, flat gradient sky,
`RoomEnvironment` reflections (grey studio boxes on the black paint), single-colour cones for spruces, dodecahedron
blobs for birches, untextured curbs and walls.

## Approach
All work stays in `web/src/edges/renderer/` (layer rule in `web/eslint.config.js`); `core/` and `types/` are untouched.

1. `three-renderer.ts`: `Sky` (Preetham) dome, PMREM environment generated from a sky-only scene, `FogExp2` in the
   horizon colour, `EffectComposer` with `RenderPass` → `UnrealBloomPass` (threshold ~0.9, strength ~0.25) →
   `OutputPass` (ACES, exposure ~1.05). Composer resized in `resize()` and disposed in `dispose()`.
2. New `textures.ts`: deterministic canvas generators (seeded PRNG + value noise) returning albedo, normal and
   roughness maps; contact-shadow radial texture shared by vehicles.
3. `world-mesh.ts`: tight sun shadow frustum that follows the car, textured ground with vertex-colour variation
   (hollows lusher, crests drier, gravel near roads), textured roads/curbs/sidewalks/buildings, new tree geometry,
   instanced roadside props, upgraded lamps and bus shelters.
4. `car-mesh.ts` / `volvo-dashboard.ts`: `MeshPhysicalMaterial` clearcoat paint and tinted glass, contact shadow,
   leather grain, gauge glass, walnut clearcoat. Windshield stays clear.
5. `traffic-mesh.ts`: clearcoat bodies, contact shadows, crisper wheels and light lenses.

## Verification
- `npm --prefix web run typecheck`, `lint`, `test`, `build` all pass.
- Headless Chromium screenshots in cockpit and third-person before/after, with an FPS sample (rAF count over 2 s)
  staying ≥ 58 on the dev machine, and no new console errors.
- Every vehicle, prop and tree sits on `terrainHeight` (visual check on hills), no z-fighting on roads/markings.

## Out of scope
- Day/night cycle, weather, wet roads.
- New external model or texture assets (everything procedural or already bundled).
- Gameplay, physics, input or HUD changes.

## Result
Kept. All work is in `web/src/edges/renderer/`. Three new modules were added: `atmosphere.ts`, `textures.ts` and `foliage.ts`.

- **Sky and lighting:**
  - A Preetham `Sky` sits at 35° elevation and 38° azimuth, with a gain uniform so the sky stays below the bloom threshold.
  - The PMREM environment is built from a sky-only scene with a ground and treeline band, which replaces `RoomEnvironment`. The sun disc in that scene is scaled down to 0.004, so the clearcoat shows a glint, not a blob.
  - Distance fog is `FogExp2` (0.0032) in the horizon colour.
  - The sun casts 4096² PCF soft shadows over ±62 m. The shadow area is centred 22 m ahead of the car and snapped to whole texels in light space, so the shadows don't shimmer.
- **Post-processing:** a 4× MSAA HalfFloat target feeds `RenderPass`, then `UnrealBloomPass` (0.28 / 0.35 / 0.92), then `OutputPass` (ACES, exposure 1.05). The composer is resized in `resize()` and its passes and targets are released in `dispose()`.
- **Textures (`textures.ts`):** seeded value-noise generators produce albedo, normal and roughness maps for:
  - asphalt with granite aggregate and cracks
  - concrete sidewalk slabs and granite curbs
  - meadow ground
  - Falu-red board-and-batten siding, stucco and concrete roof tiles
  - birch and conifer bark, alpha cards for spruce boughs, birch leaves and grass tufts
  - window, timetable, contact-shadow and leather-grain textures
- **World:**
  - Surfaces use world-space box-projected UVs, so the texture scale is the same on every mesh.
  - Ground vertex tint is lusher in hollows, drier on crests and dusty along road verges. Asphalt vertex colours add twin tyre-wear tracks per lane.
  - Lamps have curved galvanized arms. Bus shelters get reflective glass, a slatted bench, a timetable and a bin. Buildings get mullioned windows with sills, fascias and cornices, and Falu gables keep the board siding.
- **Foliage and props:** spruce and birch each have 3 seeded variants, drawn as instanced trunk, core and alpha-to-coverage card meshes. That covers 2 island birches, the obstacle trees and 252 forest trees in three rows. Boulders, shrubs, about 1,800 grass tufts and the *kantstolpar* delineator posts along the outer verge are all instanced.
- **Vehicles (car-mesh, volvo-dashboard, traffic-mesh):**
  - Paint is clearcoat `MeshPhysicalMaterial`, and glass is tinted physical glass.
  - Every vehicle has a contact-shadow plane.
  - The cockpit gets leather-grain normal maps, walnut with clearcoat 0.85 / 0.14, an additive glass cover over the gauges, warm button backlights and a darker fabric headliner.
  - Traffic gets new wheels (rim, lugs, disc), wipers, glass frames and stronger brake-light contrast.

**Numbers:** headless Chromium on Apple Silicon at 1600×900 holds 60 FPS in both camera modes at DPR 1 and at DPR 2, the same as the baseline. No new console errors appeared. The two pre-existing `texImage3D` warnings and the wasm 404s are unchanged. The JS bundle grew from 956 kB to 1,016 kB (+60 kB from postprocessing and the new modules), so the 500 kB chunk warning that was already there remains. typecheck, lint, 95 tests and build all pass.

**Decisions:**
- Double-sided foliage cards keep their authored canopy normals. A shader patch removes the back-face normal flip, which had turned the far side of every card black.
- Alpha cards are uploaded as DataTextures with the average colour bled into transparent texels, so the mipmaps don't produce dark fringes.
- Car glass has no clearcoat and uses specularIntensity 0.45. Otherwise the direct-sun glint blooms into a large white blob on the tailgate.

**Follow-ups:**
- Merge the per-building meshes to cut draw calls.
- Add an optional quality toggle (MSAA/bloom off, 2048 shadows) for weaker GPUs.
- Tyre tracks on the side-street stubs.
- Measure FPS on a real display with vsync off for headroom numbers.
