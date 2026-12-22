import * as THREE from "three";
import { mergeGeometries } from "three/examples/jsm/utils/BufferGeometryUtils.js";
import {
  AVENUE_WIDTH,
  OBSTACLE_ROUNDABOUT_ISLAND,
  ROUNDABOUT_ISLAND_RADIUS,
  ROUNDABOUT_OUTER_RADIUS,
} from "../../core/fallback-engine";
import { terrainHeight, terrainOrientation } from "../../core/terrain";
import type { WorldLayout, WorldObstacle } from "../../types/drive";
import { sunDirection } from "./atmosphere";
import { createCommercialPlaza, isInPlazaExclusion } from "./commercial-plaza";
import { createForest, keepCardNormals, type TreePlacement } from "./foliage";
import {
  createDirectionalGantryPost,
  createSignPost,
  createSwedishSignLibrary,
  createSwedishTrafficLights,
  type ResourceTracker,
} from "./swedish-signs";
import {
  createAsphaltTextures,
  createFaluSidingTextures,
  createGraniteTextures,
  createGrassTuftTexture,
  createMeadowTextures,
  createPlasterTextures,
  createRoofTileTextures,
  createSidewalkTextures,
  createWindowTexture,
  mulberry32,
  type PbrTextureSet,
} from "./textures";

export interface WorldMeshRig {
  readonly group: THREE.Group;
  readonly sunLight: THREE.DirectionalLight;
  update(
    dtSecs: number,
    focusX: number,
    focusZ: number,
    trafficTimeSecs?: number,
    headingRad?: number,
  ): void;
  dispose(): void;
}

/** Sun shadow frustum half-size (m); centred slightly ahead of the car and snapped to texels. */
const SHADOW_HALF_EXTENT = 62;
const SHADOW_MAP_SIZE = 4096;
const SHADOW_LOOK_AHEAD_M = 22;
const SUN_DISTANCE = 120;

/** Applies world-space box-projected UVs (metres / tile) using each vertex normal's dominant axis. */
function applyWorldBoxUv(geometry: THREE.BufferGeometry, tile: number): void {
  const pos = geometry.getAttribute("position");
  const normal = geometry.getAttribute("normal");
  if (!pos || !normal) {
    return;
  }
  const uv = new Float32Array(pos.count * 2);
  for (let i = 0; i < pos.count; i += 1) {
    const ax = Math.abs(normal.getX(i));
    const ay = Math.abs(normal.getY(i));
    const az = Math.abs(normal.getZ(i));
    let u: number;
    let v: number;
    if (ay >= ax && ay >= az) {
      u = pos.getX(i);
      v = pos.getZ(i);
    } else if (ax >= az) {
      u = pos.getZ(i);
      v = pos.getY(i);
    } else {
      u = pos.getX(i);
      v = pos.getY(i);
    }
    uv[i * 2] = u / tile;
    uv[i * 2 + 1] = v / tile;
  }
  geometry.setAttribute("uv", new THREE.BufferAttribute(uv, 2));
}

function applyPbr(
  set: PbrTextureSet,
  params: THREE.MeshStandardMaterialParameters,
  normalScale = 1,
): THREE.MeshStandardMaterialParameters {
  return {
    ...params,
    map: set.map,
    normalMap: set.normalMap,
    normalScale: new THREE.Vector2(normalScale, normalScale),
    roughnessMap: set.roughnessMap,
  };
}

/** Cheap deterministic 2D value noise in [0, 1] for macro colour variation across the meadow. */
function macroNoise(x: number, z: number): number {
  const s = Math.sin(x * 0.043 + Math.sin(z * 0.031) * 1.7) * Math.cos(z * 0.037 - Math.sin(x * 0.027) * 1.3);
  const t = Math.sin(x * 0.11 + z * 0.07) * Math.sin(z * 0.13 - x * 0.05);
  return 0.5 + s * 0.35 + t * 0.15;
}

const STREET_NAMES = ["Storgatan", "Björkvägen", "Parkgatan", "Kyrkogatan"] as const;
const APARTMENT_WALL_PALETTE = [0xc9a86a, 0xd8d0be, 0xb7b4aa, 0xc39a6b] as const;
const TRIM_WHITE = 0xeeebe4;

function createWispyCloudTexture(): THREE.CanvasTexture {
  const canvas = document.createElement("canvas");
  canvas.width = 256;
  canvas.height = 128;
  const ctx = canvas.getContext("2d");
  if (ctx) {
    ctx.clearRect(0, 0, 256, 128);
    const drawStreak = (x: number, y: number, rx: number, ry: number, alpha: number): void => {
      const grad = ctx.createRadialGradient(x, y, rx * 0.1, x, y, rx);
      grad.addColorStop(0, `rgba(244, 247, 250, ${alpha})`);
      grad.addColorStop(0.6, `rgba(232, 239, 245, ${alpha * 0.45})`);
      grad.addColorStop(1, "rgba(232, 239, 245, 0)");
      ctx.save();
      ctx.translate(x, y);
      ctx.scale(1, ry / rx);
      ctx.beginPath();
      ctx.arc(0, 0, rx, 0, Math.PI * 2);
      ctx.fillStyle = grad;
      ctx.fill();
      ctx.restore();
    };
    drawStreak(110, 64, 96, 22, 0.42);
    drawStreak(165, 58, 72, 16, 0.34);
    drawStreak(68, 72, 54, 14, 0.28);
  }
  const texture = new THREE.CanvasTexture(canvas);
  texture.colorSpace = THREE.SRGBColorSpace;
  return texture;
}

export function createWorldMesh(layout: WorldLayout): WorldMeshRig {
  const geometries: THREE.BufferGeometry[] = [];
  const materials: THREE.Material[] = [];
  const textures: THREE.Texture[] = [];

  const tracker: ResourceTracker = {
    geo<T extends THREE.BufferGeometry>(geometry: T): T {
      geometries.push(geometry);
      return geometry;
    },
    mat<T extends THREE.Material>(material: T): T {
      materials.push(material);
      return material;
    },
    tex<T extends THREE.Texture>(texture: T): T {
      textures.push(texture);
      return texture;
    },
  };

  const group = new THREE.Group();
  const worldRadius = Math.max(20, Number.isFinite(layout.worldRadius) ? layout.worldRadius : 130);
  const roadRadius = Math.max(10, Number.isFinite(layout.roadRadius) ? layout.roadRadius : 65);
  const roadWidth = Math.max(4, Number.isFinite(layout.roadWidth) ? layout.roadWidth : 14);
  const innerRoadR = Math.max(2, roadRadius - roadWidth / 2);
  const outerRoadR = roadRadius + roadWidth / 2;
  const halfAve = AVENUE_WIDTH / 2;

  const armLocalToWorldXZ = (
    armIndex: number,
    lx: number,
    lz: number,
  ): { readonly x: number; readonly z: number } => {
    const theta = armIndex * (Math.PI / 2);
    const c = Math.cos(theta);
    const s = Math.sin(theta);
    return {
      x: lx * c + lz * s,
      z: -lx * s + lz * c,
    };
  };

  const conformToTerrain = <T extends THREE.BufferGeometry>(
    geometry: T,
    yOffset: number,
    worldMatrix?: THREE.Matrix4,
  ): T => {
    if (worldMatrix) {
      geometry.applyMatrix4(worldMatrix);
    }
    const pos = geometry.getAttribute("position");
    if (pos instanceof THREE.BufferAttribute) {
      for (let k = 0; k < pos.count; k += 1) {
        const vx = pos.getX(k);
        const vz = pos.getZ(k);
        pos.setY(k, pos.getY(k) + terrainHeight(vx, vz) + yOffset);
      }
      pos.needsUpdate = true;
    }
    geometry.computeVertexNormals();
    return tracker.geo(geometry);
  };

  const buildPlacementMatrix = (
    armIndex: number,
    lx: number,
    lz: number,
    rotX: number,
    rotY = 0,
    rotZ = 0,
  ): THREE.Matrix4 => {
    const armMat = new THREE.Matrix4().makeRotationY(armIndex * (Math.PI / 2));
    const localPos = new THREE.Matrix4().makeTranslation(lx, 0, lz);
    const localRot = new THREE.Matrix4().makeRotationFromEuler(
      new THREE.Euler(rotX, rotY, rotZ, "XYZ"),
    );
    return armMat.multiply(localPos).multiply(localRot);
  };

  const placeOnArmTerrain = (
    obj: THREE.Object3D,
    armIndex: number,
    lx: number,
    lz: number,
    yOffset = -0.05,
  ): void => {
    const w = armLocalToWorldXZ(armIndex, lx, lz);
    obj.position.set(lx, terrainHeight(w.x, w.z) + yOffset, lz);
  };

  // Subtle high Scandinavian cirrus/stratus wisps (no cartoon ball clouds).
  const cloudsGroup = new THREE.Group();
  group.add(cloudsGroup);
  const cloudTex = tracker.tex(createWispyCloudTexture());
  const cloudMat = tracker.mat(
    new THREE.MeshBasicMaterial({
      map: cloudTex,
      transparent: true,
      opacity: 0.72,
      depthWrite: false,
      side: THREE.DoubleSide,
      fog: false,
    }),
  );
  const cloudPlaneGeo = tracker.geo(new THREE.PlaneGeometry(1, 0.5));
  for (let i = 0; i < 12; i += 1) {
    const angle = (i / 12) * Math.PI * 2 + (i % 3) * 0.19;
    const dist = worldRadius * (0.75 + (i % 3) * 0.38);
    const height = 62 + (i % 4) * 11;
    const cloud = new THREE.Mesh(cloudPlaneGeo, cloudMat);
    const w = 78 + (i % 3) * 28;
    cloud.scale.set(w, w, 1);
    cloud.position.set(Math.cos(angle) * dist, height, Math.sin(angle) * dist);
    cloud.rotation.x = Math.PI / 2;
    cloud.rotation.z = angle + 0.5;
    cloudsGroup.add(cloud);
  }

  // ---- Nordic daylight lighting (sun matches the procedural sky; IBL comes from the sky PMREM) ----
  const hemiLight = new THREE.HemisphereLight(0xc4d8ec, 0x56643f, 0.42);
  group.add(hemiLight);

  const sunDir = sunDirection();
  const sunLight = new THREE.DirectionalLight(0xfff0dc, 2.7);
  sunLight.position.copy(sunDir).multiplyScalar(SUN_DISTANCE);
  sunLight.castShadow = true;
  sunLight.shadow.mapSize.set(SHADOW_MAP_SIZE, SHADOW_MAP_SIZE);
  sunLight.shadow.camera.near = 20;
  sunLight.shadow.camera.far = SUN_DISTANCE + 110;
  sunLight.shadow.camera.left = -SHADOW_HALF_EXTENT;
  sunLight.shadow.camera.right = SHADOW_HALF_EXTENT;
  sunLight.shadow.camera.top = SHADOW_HALF_EXTENT;
  sunLight.shadow.camera.bottom = -SHADOW_HALF_EXTENT;
  sunLight.shadow.bias = -0.00025;
  sunLight.shadow.normalBias = 0.035;
  sunLight.shadow.radius = 2.5;
  sunLight.shadow.camera.updateProjectionMatrix();
  group.add(sunLight);
  group.add(sunLight.target);

  // Light-space basis for texel snapping so shadows never shimmer while driving.
  const shadowTexel = (SHADOW_HALF_EXTENT * 2) / SHADOW_MAP_SIZE;
  const lightRight = new THREE.Vector3().crossVectors(new THREE.Vector3(0, 1, 0), sunDir).normalize();
  const lightUp = new THREE.Vector3().crossVectors(sunDir, lightRight).normalize();
  const shadowFocus = new THREE.Vector3();

  // ---- Road geometry helpers used by the ground tint and asphalt wear ----
  const signedRoadDistance = (x: number, z: number): number => {
    const r = Math.hypot(x, z);
    let d = Math.abs(r - roadRadius) - roadWidth / 2;
    if (r < ROUNDABOUT_OUTER_RADIUS) {
      d = Math.min(d, r < ROUNDABOUT_ISLAND_RADIUS ? ROUNDABOUT_ISLAND_RADIUS - r : 0);
    } else {
      d = Math.min(d, r - ROUNDABOUT_OUTER_RADIUS);
    }
    if (Math.abs(x) > ROUNDABOUT_OUTER_RADIUS - 2 && Math.abs(x) < innerRoadR + 2) {
      d = Math.min(d, Math.abs(z) - halfAve);
    }
    if (Math.abs(z) > ROUNDABOUT_OUTER_RADIUS - 2 && Math.abs(z) < innerRoadR + 2) {
      d = Math.min(d, Math.abs(x) - halfAve);
    }
    return d;
  };

  /** 0..1 darkening for twin tyre-wear tracks in each lane (ring road, avenues, roundabout). */
  const tyreTrackWear = (x: number, z: number): number => {
    const trackHalf = 0.32;
    const wheelOffset = 0.8;
    const laneWear = (lateral: number, laneCenters: readonly number[]): number => {
      let w = 0;
      for (const c of laneCenters) {
        for (const side of [-wheelOffset, wheelOffset]) {
          const d = Math.abs(lateral - (c + side));
          w = Math.max(w, 1 - Math.min(1, d / trackHalf));
        }
      }
      return w * w * (3 - 2 * w);
    };
    const r = Math.hypot(x, z);
    let wear = 0;
    if (Math.abs(r - roadRadius) < roadWidth / 2) {
      wear = Math.max(wear, laneWear(r - roadRadius, [-roadWidth / 4, roadWidth / 4]));
    }
    if (r > ROUNDABOUT_ISLAND_RADIUS && r < ROUNDABOUT_OUTER_RADIUS) {
      const rbMid = (ROUNDABOUT_ISLAND_RADIUS + ROUNDABOUT_OUTER_RADIUS) / 2;
      wear = Math.max(wear, laneWear(r - rbMid, [1.6]));
    }
    const onXArm = Math.abs(x) > ROUNDABOUT_OUTER_RADIUS && Math.abs(x) < innerRoadR && Math.abs(z) < halfAve;
    const onZArm = Math.abs(z) > ROUNDABOUT_OUTER_RADIUS && Math.abs(z) < innerRoadR && Math.abs(x) < halfAve;
    if (onXArm) {
      wear = Math.max(wear, laneWear(z, [-AVENUE_WIDTH / 4, AVENUE_WIDTH / 4]));
    }
    if (onZArm) {
      wear = Math.max(wear, laneWear(x, [-AVENUE_WIDTH / 4, AVENUE_WIDTH / 4]));
    }
    return wear;
  };

  // ---- Subdivided Nordic meadow terrain with rolling Swedish hills ----
  const meadowSet = createMeadowTextures();
  for (const t of [meadowSet.map, meadowSet.normalMap, meadowSet.roughnessMap]) {
    tracker.tex(t);
  }
  const groundMat = tracker.mat(
    new THREE.MeshStandardMaterial(
      applyPbr(meadowSet, { color: 0xffffff, roughness: 1, metalness: 0, vertexColors: true }, 0.7),
    ),
  );
  const groundSize = worldRadius * 4.4;
  const groundGeo = conformToTerrain(
    new THREE.PlaneGeometry(groundSize, groundSize, 220, 220),
    0,
    new THREE.Matrix4().makeRotationX(-Math.PI / 2),
  );
  {
    // Vertex tint: lusher in hollows, drier/warmer on crests, worn dusty verges next to the roads.
    const pos = groundGeo.getAttribute("position");
    const colors = new Float32Array(pos.count * 3);
    const lush = new THREE.Color(0.72, 0.9, 0.66);
    const dry = new THREE.Color(1.12, 1.04, 0.74);
    const verge = new THREE.Color(1.05, 0.98, 0.82);
    const tmp = new THREE.Color();
    for (let k = 0; k < pos.count; k += 1) {
      const x = pos.getX(k);
      const y = pos.getY(k);
      const z = pos.getZ(k);
      const n = macroNoise(x, z);
      const crest = THREE.MathUtils.clamp((y - 1.0) / 9, 0, 1);
      const hollow = THREE.MathUtils.clamp((-y + 0.5) / 2.5, 0, 1);
      tmp.setRGB(1, 1, 1);
      tmp.lerp(dry, crest * 0.75 + (n - 0.5) * 0.4);
      tmp.lerp(lush, hollow * 0.8 + (0.5 - n) * 0.3);
      const d = signedRoadDistance(x, z);
      const vergeT = 1 - THREE.MathUtils.smoothstep(d, 2.0, 6.0);
      tmp.lerp(verge, vergeT * 0.55);
      colors[k * 3] = tmp.r;
      colors[k * 3 + 1] = tmp.g;
      colors[k * 3 + 2] = tmp.b;
    }
    groundGeo.setAttribute("color", new THREE.BufferAttribute(colors, 3));
    applyWorldBoxUv(groundGeo, 7.5);
  }
  const ground = new THREE.Mesh(groundGeo, groundMat);
  ground.receiveShadow = true;
  group.add(ground);

  const innerGroundMat = tracker.mat(
    new THREE.MeshStandardMaterial(
      applyPbr(
        meadowSet,
        {
          color: 0xc8dcc0,
          roughness: 1,
          metalness: 0.0,
          polygonOffset: true,
          polygonOffsetFactor: -1,
          polygonOffsetUnits: -1,
        },
        0.7,
      ),
    ),
  );
  const innerLawnGeo = conformToTerrain(
    new THREE.RingGeometry(ROUNDABOUT_OUTER_RADIUS, innerRoadR, 72, 12),
    0.015,
    new THREE.Matrix4().makeRotationX(-Math.PI / 2),
  );
  applyWorldBoxUv(innerLawnGeo, 7.5);
  const innerLawn = new THREE.Mesh(innerLawnGeo, innerGroundMat);
  innerLawn.receiveShadow = true;
  group.add(innerLawn);

  // ---- Shared weathered road, curb, sidewalk, and marking materials (procedural PBR) ----
  const trackSet = (set: PbrTextureSet): PbrTextureSet => {
    tracker.tex(set.map);
    tracker.tex(set.normalMap);
    tracker.tex(set.roughnessMap);
    return set;
  };
  const asphaltSet = trackSet(createAsphaltTextures());
  const sidewalkSet = trackSet(createSidewalkTextures());
  const graniteSet = trackSet(createGraniteTextures());
  const asphaltMat = tracker.mat(
    new THREE.MeshStandardMaterial(
      applyPbr(
        asphaltSet,
        {
          color: 0xffffff,
          roughness: 1,
          metalness: 0.0,
          vertexColors: true,
          polygonOffset: true,
          polygonOffsetFactor: -1,
          polygonOffsetUnits: -1,
        },
        0.9,
      ),
    ),
  );
  const curbMat = tracker.mat(
    new THREE.MeshStandardMaterial(applyPbr(graniteSet, { color: 0xe4e6e8, roughness: 1, metalness: 0 }, 0.8)),
  );
  const graniteMat = tracker.mat(
    new THREE.MeshStandardMaterial(applyPbr(graniteSet, { color: 0xb4b8bc, roughness: 1, metalness: 0 }, 1.0)),
  );
  const sidewalkMat = tracker.mat(
    new THREE.MeshStandardMaterial(applyPbr(sidewalkSet, { color: 0xffffff, roughness: 1, metalness: 0 }, 0.9)),
  );
  const whiteLineMat = tracker.mat(
    new THREE.MeshStandardMaterial({
      color: 0xe2e4e6,
      roughness: 0.62,
      metalness: 0.0,
      normalMap: asphaltSet.normalMap,
      normalScale: new THREE.Vector2(0.5, 0.5),
      polygonOffset: true,
      polygonOffsetFactor: -2,
      polygonOffsetUnits: -2,
    }),
  );

  // ---- Outer ring boulevard asphalt (conformed to terrain) ----
  const ringRoadGeo = conformToTerrain(
    new THREE.RingGeometry(innerRoadR, outerRoadR, 160, 56),
    0.038,
    new THREE.Matrix4().makeRotationX(-Math.PI / 2),
  );
  const ringRoad = new THREE.Mesh(ringRoadGeo, asphaltMat);
  ringRoad.receiveShadow = true;
  group.add(ringRoad);

  // ---- Central roundabout (*cirkulationsplats*) asphalt ----
  const roundaboutRoadGeo = conformToTerrain(
    new THREE.RingGeometry(ROUNDABOUT_ISLAND_RADIUS - 0.1, ROUNDABOUT_OUTER_RADIUS, 112, 50),
    0.04,
    new THREE.Matrix4().makeRotationX(-Math.PI / 2),
  );
  const roundaboutRoad = new THREE.Mesh(roundaboutRoadGeo, asphaltMat);
  roundaboutRoad.receiveShadow = true;
  group.add(roundaboutRoad);

  // ---- Dimensions for 4 radial arms + intersections ----
  const avenueLen = innerRoadR - ROUNDABOUT_OUTER_RADIUS + 3.6;
  const avenueCenterDist = ROUNDABOUT_OUTER_RADIUS - 1.8 + avenueLen / 2;

  const sideStubLen = 15.0;
  const sideStubWidth = 7.4;

  const aveSidewalkLen = innerRoadR - ROUNDABOUT_OUTER_RADIUS - 1.4;
  const aveSidewalkCenter = ROUNDABOUT_OUTER_RADIUS + 0.7 + aveSidewalkLen / 2;

  // Shark-tooth yield triangle shape.
  const sharkShape = new THREE.Shape();
  sharkShape.moveTo(0, -0.34);
  sharkShape.lineTo(0, 0.34);
  sharkShape.lineTo(0.86, 0);
  sharkShape.closePath();

  // Ring road quadrant arc sidewalk/curb angles (cleanly broken at intersections).
  const ringGapHalfAngle = Math.asin((halfAve + 2.0) / innerRoadR);
  const ringArcLen = Math.PI / 2 - ringGapHalfAngle * 2;
  const outerGapHalfAngle = Math.asin((sideStubWidth / 2 + 1.8) / outerRoadR);
  const outerArcLen = Math.PI / 2 - outerGapHalfAngle * 2;

  // Roundabout outer apron sidewalk/curb angles.
  const rbGapHalfAngle = Math.asin((halfAve + 0.25) / ROUNDABOUT_OUTER_RADIUS);
  const rbArcLen = Math.PI / 2 - rbGapHalfAngle * 2;

  const signs = createSwedishSignLibrary(tracker);

  // ---- Street lamp helper (galvanized Swedish gatlykta with a curved outreach arm) ----
  const lampPoleMat = tracker.mat(
    new THREE.MeshStandardMaterial({ color: 0x8b9298, roughness: 0.38, metalness: 0.85 }),
  );
  const lampHeadMat = tracker.mat(
    new THREE.MeshStandardMaterial({ color: 0x3a4046, roughness: 0.42, metalness: 0.55 }),
  );
  const lampGlassMat = tracker.mat(
    new THREE.MeshStandardMaterial({
      color: 0xf4efe2,
      emissive: 0xffdcaa,
      emissiveIntensity: 0.35,
      roughness: 0.2,
    }),
  );
  const lampMastGeo = tracker.geo(new THREE.CylinderGeometry(0.055, 0.1, 5.6, 12));
  lampMastGeo.translate(0, 2.8, 0);
  const lampBaseGeo = tracker.geo(new THREE.CylinderGeometry(0.14, 0.16, 0.5, 12));
  lampBaseGeo.translate(0, 0.25, 0);
  const lampArmCurve = new THREE.CubicBezierCurve3(
    new THREE.Vector3(0, 5.5, 0),
    new THREE.Vector3(0, 6.35, 0),
    new THREE.Vector3(-0.35, 6.45, 0),
    new THREE.Vector3(-1.35, 6.3, 0),
  );
  const lampArmGeo = tracker.geo(new THREE.TubeGeometry(lampArmCurve, 16, 0.045, 8, false));
  const lampFixtureGeo = tracker.geo(new THREE.CylinderGeometry(0.2, 0.32, 0.16, 16));
  lampFixtureGeo.scale(1.35, 1, 0.85);
  const lampLensGeo = tracker.geo(new THREE.CircleGeometry(0.27, 16));
  lampLensGeo.scale(1.3, 0.8, 1);

  const addStreetLamp = (
    parent: THREE.Group,
    armIndex: number,
    x: number,
    z: number,
    yaw: number,
  ): void => {
    const lamp = new THREE.Group();
    placeOnArmTerrain(lamp, armIndex, x, z, -0.05);
    lamp.rotation.y = yaw;

    const base = new THREE.Mesh(lampBaseGeo, lampHeadMat);
    lamp.add(base);

    const mast = new THREE.Mesh(lampMastGeo, lampPoleMat);
    mast.castShadow = true;
    lamp.add(mast);

    const arm = new THREE.Mesh(lampArmGeo, lampPoleMat);
    arm.castShadow = true;
    lamp.add(arm);

    const fixture = new THREE.Mesh(lampFixtureGeo, lampHeadMat);
    fixture.position.set(-1.45, 6.24, 0);
    fixture.rotation.z = -0.08;
    fixture.castShadow = true;
    lamp.add(fixture);

    const lens = new THREE.Mesh(lampLensGeo, lampGlassMat);
    lens.rotation.x = Math.PI / 2;
    lens.position.set(-1.45, 6.155, 0);
    lamp.add(lens);

    parent.add(lamp);
  };

  // Build 4 symmetric radial arms + intersections, conformed to rolling terrain.
  for (let i = 0; i < 4; i += 1) {
    const arm = new THREE.Group();
    arm.rotation.y = i * (Math.PI / 2);

    // Connecting avenue asphalt.
    const avenue = new THREE.Mesh(
      conformToTerrain(
        new THREE.PlaneGeometry(avenueLen, AVENUE_WIDTH, 32, 48),
        0.035,
        buildPlacementMatrix(i, avenueCenterDist, 0, -Math.PI / 2),
      ),
      asphaltMat,
    );
    avenue.receiveShadow = true;
    group.add(avenue);

    // Short outer neighborhood side-street stub (for authentic STOP junction!).
    const stub = new THREE.Mesh(
      conformToTerrain(
        new THREE.PlaneGeometry(sideStubLen, sideStubWidth, 12, 3),
        0.032,
        buildPlacementMatrix(i, outerRoadR + sideStubLen / 2 - 1.2, 0, -Math.PI / 2),
      ),
      asphaltMat,
    );
    stub.receiveShadow = true;
    group.add(stub);

    // Sidewalks, curbs & edge lines on both sides of connecting avenue.
    for (const side of [-1, 1]) {
      const sw = new THREE.Mesh(
        conformToTerrain(
          new THREE.BoxGeometry(aveSidewalkLen, 0.24, 2.2, 24, 1, 2),
          0.01,
          buildPlacementMatrix(i, aveSidewalkCenter, side * (halfAve + 1.1), 0),
        ),
        sidewalkMat,
      );
      sw.receiveShadow = true;
      group.add(sw);

      const cb = new THREE.Mesh(
        conformToTerrain(
          new THREE.BoxGeometry(aveSidewalkLen, 0.28, 0.28, 24, 1, 1),
          0.03,
          buildPlacementMatrix(i, aveSidewalkCenter, side * (halfAve + 0.14), 0),
        ),
        curbMat,
      );
      cb.receiveShadow = true;
      group.add(cb);

      const edgeLine = new THREE.Mesh(
        conformToTerrain(
          new THREE.PlaneGeometry(aveSidewalkLen - 0.6, 0.2, 24, 1),
          0.056,
          buildPlacementMatrix(i, aveSidewalkCenter, side * (halfAve - 0.3), -Math.PI / 2),
        ),
        whiteLineMat,
      );
      group.add(edgeLine);
    }

    // Dashed white center divider along avenue.
    for (let d = 27.5; d <= 49.5; d += 5.5) {
      const dash = new THREE.Mesh(
        conformToTerrain(
          new THREE.PlaneGeometry(2.6, 0.22, 4, 1),
          0.056,
          buildPlacementMatrix(i, d, 0, -Math.PI / 2),
        ),
        whiteLineMat,
      );
      group.add(dash);
    }

    // Ring road quadrant sidewalk/curb/edge arcs (with curb cuts on East side for plaza driveways).
    const armFlatMatrix = buildPlacementMatrix(i, 0, 0, -Math.PI / 2);

    const innerSwArc = new THREE.Mesh(
      conformToTerrain(
        new THREE.RingGeometry(innerRoadR - 2.3, innerRoadR, 28, 2, ringGapHalfAngle, ringArcLen),
        0.075,
        armFlatMatrix,
      ),
      sidewalkMat,
    );
    innerSwArc.receiveShadow = true;
    group.add(innerSwArc);

    const outerArcRanges: readonly (readonly [number, number])[] =
      i === 0
        ? [
            // North-East quadrant: leave opening for North plaza driveway at z = -24 (width 10m).
            [outerGapHalfAngle, 0.255 - outerGapHalfAngle],
            [0.425, outerGapHalfAngle + outerArcLen - 0.425],
          ]
        : i === 3
          ? [
              // South-East quadrant: stop before South plaza driveway at z = +10 (width 10m).
              [outerGapHalfAngle, 1.35 - outerGapHalfAngle],
            ]
          : [[outerGapHalfAngle, outerArcLen]];

    for (const [arcStart, arcSpan] of outerArcRanges) {
      if (arcSpan <= 0.02) {
        continue;
      }
      const outerSwArc = new THREE.Mesh(
        conformToTerrain(
          new THREE.RingGeometry(outerRoadR, outerRoadR + 2.4, 28, 2, arcStart, arcSpan),
          0.075,
          armFlatMatrix,
        ),
        sidewalkMat,
      );
      outerSwArc.receiveShadow = true;
      group.add(outerSwArc);

      const outerCbArc = new THREE.Mesh(
        conformToTerrain(
          new THREE.RingGeometry(outerRoadR, outerRoadR + 0.32, 28, 1, arcStart, arcSpan),
          0.14,
          armFlatMatrix,
        ),
        curbMat,
      );
      outerCbArc.receiveShadow = true;
      group.add(outerCbArc);
    }

    const innerCbArc = new THREE.Mesh(
      conformToTerrain(
        new THREE.RingGeometry(innerRoadR - 0.32, innerRoadR, 28, 1, ringGapHalfAngle, ringArcLen),
        0.14,
        armFlatMatrix,
      ),
      curbMat,
    );
    innerCbArc.receiveShadow = true;
    group.add(innerCbArc);

    const innerEdge = new THREE.Mesh(
      conformToTerrain(
        new THREE.RingGeometry(innerRoadR + 0.18, innerRoadR + 0.4, 28, 1, ringGapHalfAngle, ringArcLen),
        0.058,
        armFlatMatrix,
      ),
      whiteLineMat,
    );
    group.add(innerEdge);

    const outerEdge = new THREE.Mesh(
      conformToTerrain(
        new THREE.RingGeometry(outerRoadR - 0.4, outerRoadR - 0.18, 28, 1, outerGapHalfAngle, outerArcLen),
        0.058,
        armFlatMatrix,
      ),
      whiteLineMat,
    );
    group.add(outerEdge);

    // Roundabout outer apron arcs.
    const rbApron = new THREE.Mesh(
      conformToTerrain(
        new THREE.RingGeometry(
          ROUNDABOUT_OUTER_RADIUS,
          ROUNDABOUT_OUTER_RADIUS + 1.9,
          20,
          2,
          rbGapHalfAngle,
          rbArcLen,
        ),
        0.07,
        armFlatMatrix,
      ),
      sidewalkMat,
    );
    rbApron.receiveShadow = true;
    group.add(rbApron);

    const rbCurb = new THREE.Mesh(
      conformToTerrain(
        new THREE.RingGeometry(
          ROUNDABOUT_OUTER_RADIUS,
          ROUNDABOUT_OUTER_RADIUS + 0.3,
          20,
          1,
          rbGapHalfAngle,
          rbArcLen,
        ),
        0.14,
        armFlatMatrix,
      ),
      curbMat,
    );
    rbCurb.receiveShadow = true;
    group.add(rbCurb);

    // ---- Zebra crosswalks (*övergångsställe*) at ring road intersection ----
    for (const zPos of [-10.5, 10.5]) {
      for (let xOff = innerRoadR + 0.9; xOff <= outerRoadR - 0.8; xOff += 1.15) {
        const stripe = new THREE.Mesh(
          conformToTerrain(
            new THREE.PlaneGeometry(3.2, 0.56, 4, 1),
            0.058,
            buildPlacementMatrix(i, xOff, zPos, -Math.PI / 2, 0, Math.PI / 2),
          ),
          whiteLineMat,
        );
        group.add(stripe);
      }
    }
    const aveCrossX = innerRoadR - 2.6;
    for (let zOff = -halfAve + 0.85; zOff <= halfAve - 0.8; zOff += 1.15) {
      const stripe = new THREE.Mesh(
        conformToTerrain(
          new THREE.PlaneGeometry(3.2, 0.56, 4, 1),
          0.058,
          buildPlacementMatrix(i, aveCrossX, zOff, -Math.PI / 2),
        ),
        whiteLineMat,
      );
      group.add(stripe);
    }

    // Solid white stop bars before crosswalks.
    const stopNorthbound = new THREE.Mesh(
      conformToTerrain(
        new THREE.PlaneGeometry(0.42, 5.4, 1, 6),
        0.058,
        buildPlacementMatrix(i, roadRadius + 3.2, 13.6, -Math.PI / 2, 0, Math.PI / 2),
      ),
      whiteLineMat,
    );
    group.add(stopNorthbound);

    const stopSouthbound = new THREE.Mesh(
      conformToTerrain(
        new THREE.PlaneGeometry(0.42, 5.4, 1, 6),
        0.058,
        buildPlacementMatrix(i, roadRadius - 3.2, -13.6, -Math.PI / 2, 0, Math.PI / 2),
      ),
      whiteLineMat,
    );
    group.add(stopSouthbound);

    const stopEastbound = new THREE.Mesh(
      conformToTerrain(
        new THREE.PlaneGeometry(0.42, 5.4, 1, 6),
        0.058,
        buildPlacementMatrix(i, aveCrossX - 2.9, 2.9, -Math.PI / 2),
      ),
      whiteLineMat,
    );
    group.add(stopEastbound);

    // ---- White yield triangles (*hajtänder* / shark teeth) at roundabout entry ----
    for (let t = 0; t < 6; t += 1) {
      const shark = new THREE.Mesh(
        conformToTerrain(
          new THREE.ShapeGeometry(sharkShape),
          0.059,
          buildPlacementMatrix(i, ROUNDABOUT_OUTER_RADIUS + 0.15, -5.0 + t * 0.9, -Math.PI / 2),
        ),
        whiteLineMat,
      );
      group.add(shark);
    }

    // ---- Authentic Swedish Road Signs at intersection & roundabout approach ----
    const rbApproachSign = createSignPost(tracker, signs, 3.05, [
      { mat: signs.giveWayMat, width: 0.92, height: 0.84, y: 2.8 },
      { mat: signs.roundaboutMat, width: 0.72, height: 0.72, y: 2.0 },
    ]);
    placeOnArmTerrain(rbApproachSign, i, ROUNDABOUT_OUTER_RADIUS + 3.2, -(halfAve + 1.05));
    rbApproachSign.rotation.y = Math.PI / 2;
    arm.add(rbApproachSign);

    const speed30Sign = createSignPost(tracker, signs, 2.9, [
      { mat: signs.speed30Mat, width: 0.82, height: 0.82, y: 2.55 },
    ]);
    placeOnArmTerrain(speed30Sign, i, innerRoadR - 8.5, -(halfAve + 1.05));
    speed30Sign.rotation.y = Math.PI / 2;
    arm.add(speed30Sign);

    if (i !== 0) {
      const speed50Sign = createSignPost(tracker, signs, 3.15, [
        { mat: signs.speed50Mat, width: 0.9, height: 0.9, y: 2.75 },
      ]);
      placeOnArmTerrain(speed50Sign, i, outerRoadR + 1.15, -18.5);
      arm.add(speed50Sign);

      const pedSignFwd = createSignPost(tracker, signs, 2.9, [
        { mat: signs.pedestrianMat, width: 0.78, height: 0.78, y: 2.52 },
      ]);
      placeOnArmTerrain(pedSignFwd, i, outerRoadR + 1.1, -8.5);
      arm.add(pedSignFwd);
    }

    const pedSignAvenue = createSignPost(tracker, signs, 2.8, [
      { mat: signs.pedestrianMat, width: 0.74, height: 0.74, y: 2.45 },
    ]);
    placeOnArmTerrain(pedSignAvenue, i, aveCrossX - 1.2, halfAve + 1.05);
    pedSignAvenue.rotation.y = -Math.PI / 2;
    arm.add(pedSignAvenue);

    const gantry = createDirectionalGantryPost(
      tracker,
      signs,
      STREET_NAMES[i] ?? "Storgatan",
    );
    placeOnArmTerrain(gantry, i, innerRoadR - 1.15, -9.2);
    arm.add(gantry);

    if (i !== 0) {
      const stopSign = createSignPost(tracker, signs, 2.9, [
        { mat: signs.stopMat, width: 0.9, height: 0.9, y: 2.52 },
      ]);
      placeOnArmTerrain(stopSign, i, outerRoadR + 2.8, -(sideStubWidth / 2 + 1.05));
      stopSign.rotation.y = Math.PI / 2;
      arm.add(stopSign);
    }

    const islandSign = createSignPost(tracker, signs, 2.25, [
      { mat: signs.roundaboutMat, width: 0.85, height: 0.85, y: 1.85 },
    ]);
    placeOnArmTerrain(islandSign, i, ROUNDABOUT_ISLAND_RADIUS - 1.25, 0, 0.25);
    islandSign.rotation.y = Math.PI / 2;
    arm.add(islandSign);

    // Galvanized Swedish street lamps along the avenue and boulevard corner.
    addStreetLamp(arm, i, 32, halfAve + 1.3, -Math.PI / 2);
    addStreetLamp(arm, i, 45, -(halfAve + 1.3), Math.PI / 2);
    if (i !== 0) {
      addStreetLamp(arm, i, outerRoadR + 1.3, 24, 0);
      addStreetLamp(arm, i, outerRoadR + 1.3, -34, 0);
    }

    group.add(arm);
  }

  // ---- Dashed white center lane divider on outer ring boulevard (skipping intersections) ----
  const dashCount = 64;
  const ringDashGeo = tracker.geo(new THREE.BoxGeometry(0.24, 0.02, 3.0));
  const dummy = new THREE.Object3D();
  dummy.rotation.order = "YXZ";
  const ringDashMatrices: THREE.Matrix4[] = [];
  for (let i = 0; i < dashCount; i += 1) {
    const theta = (i / dashCount) * Math.PI * 2;
    const x = Math.cos(theta) * roadRadius;
    const z = Math.sin(theta) * roadRadius;
    const nearNS = Math.abs(x) < halfAve + 9.0;
    const nearEW = Math.abs(z) < halfAve + 9.0;
    if (nearNS || nearEW) {
      continue;
    }
    const orient = terrainOrientation(x, z, theta);
    dummy.position.set(x, orient.y + 0.056, z);
    dummy.rotation.set(orient.pitchRad, -theta, orient.rollRad);
    dummy.scale.set(1, 1, 1);
    dummy.updateMatrix();
    ringDashMatrices.push(dummy.matrix.clone());
  }
  const ringDashes = new THREE.InstancedMesh(ringDashGeo, whiteLineMat, ringDashMatrices.length);
  ringDashMatrices.forEach((m, idx) => ringDashes.setMatrixAt(idx, m));
  ringDashes.instanceMatrix.needsUpdate = true;
  group.add(ringDashes);

  // Subtle dashed lane divider inside the roundabout guiding counterclockwise circulation.
  const rbDashCount = 24;
  const rbDashGeo = tracker.geo(new THREE.BoxGeometry(0.18, 0.018, 1.8));
  const rbDashes = new THREE.InstancedMesh(rbDashGeo, whiteLineMat, rbDashCount);
  const rbMidR = (ROUNDABOUT_ISLAND_RADIUS + ROUNDABOUT_OUTER_RADIUS) / 2;
  for (let i = 0; i < rbDashCount; i += 1) {
    const theta = (i / rbDashCount) * Math.PI * 2;
    const rx = Math.cos(theta) * rbMidR;
    const rz = Math.sin(theta) * rbMidR;
    const orient = terrainOrientation(rx, rz, theta);
    dummy.position.set(rx, orient.y + 0.056, rz);
    dummy.rotation.set(orient.pitchRad, -theta, orient.rollRad);
    dummy.scale.set(1, 1, 1);
    dummy.updateMatrix();
    rbDashes.setMatrixAt(i, dummy.matrix);
  }
  rbDashes.instanceMatrix.needsUpdate = true;
  group.add(rbDashes);

  // ---- Shared procedural prop geometry: lumpy granite boulders and leafy shrubs ----
  const makeLumpyGeometry = (
    base: THREE.BufferGeometry,
    seed: number,
    amount: number,
    color?: (y: number) => THREE.Color,
  ): THREE.BufferGeometry => {
    const geo = base.index ? base.toNonIndexed() : base;
    if (geo !== base) {
      base.dispose();
    }
    const pos = geo.getAttribute("position");
    // Displace along the radial direction with a smooth position-keyed field so shared corners stay welded.
    for (let k = 0; k < pos.count; k += 1) {
      const x = pos.getX(k);
      const y = pos.getY(k);
      const z = pos.getZ(k);
      const n =
        Math.sin(x * 3.1 + seed) * Math.cos(z * 2.7 - seed * 0.7) * 0.6 +
        Math.sin(y * 4.3 + x * 1.9 + seed * 1.3) * 0.4;
      const s = 1 + n * amount;
      pos.setXYZ(k, x * s, y * s, z * s);
    }
    geo.computeVertexNormals();
    if (color) {
      const colors = new Float32Array(pos.count * 3);
      for (let k = 0; k < pos.count; k += 1) {
        const c = color(pos.getY(k));
        colors[k * 3] = c.r;
        colors[k * 3 + 1] = c.g;
        colors[k * 3 + 2] = c.b;
      }
      geo.setAttribute("color", new THREE.BufferAttribute(colors, 3));
    }
    return tracker.geo(geo);
  };
  const boulderGeo = makeLumpyGeometry(new THREE.IcosahedronGeometry(1, 2), 3.7, 0.22);
  boulderGeo.scale(1.15, 0.62, 0.95);
  boulderGeo.computeVertexNormals();
  applyWorldBoxUv(boulderGeo, 1.2);
  const shrubGeo = makeLumpyGeometry(new THREE.IcosahedronGeometry(1, 2), 1.3, 0.28, (y) =>
    new THREE.Color().setRGB(0.55 + y * 0.35, 0.62 + y * 0.35, 0.5 + y * 0.25),
  );
  const shrubMat = tracker.mat(
    new THREE.MeshStandardMaterial({
      color: 0x4e6a3c,
      roughness: 0.9,
      vertexColors: true,
      normalMap: meadowSet.normalMap,
      normalScale: new THREE.Vector2(1.6, 1.6),
    }),
  );
  applyWorldBoxUv(shrubGeo, 0.9);

  // ---- Solid central roundabout island visual matching collider (r = 9.5) ----
  const islandGroup = new THREE.Group();
  const islandCurbGeo = tracker.geo(
    new THREE.CylinderGeometry(ROUNDABOUT_ISLAND_RADIUS, ROUNDABOUT_ISLAND_RADIUS + 0.12, 0.34, 64),
  );
  islandCurbGeo.translate(0, 0.17, 0);
  applyWorldBoxUv(islandCurbGeo, 1.0);
  const islandCurb = new THREE.Mesh(islandCurbGeo, graniteMat);
  islandCurb.castShadow = true;
  islandCurb.receiveShadow = true;
  islandGroup.add(islandCurb);

  const islandLawnGeo = tracker.geo(
    new THREE.CylinderGeometry(ROUNDABOUT_ISLAND_RADIUS - 0.55, ROUNDABOUT_ISLAND_RADIUS - 0.32, 0.42, 48),
  );
  islandLawnGeo.translate(0, 0.24, 0);
  applyWorldBoxUv(islandLawnGeo, 7.5);
  const islandLawn = new THREE.Mesh(islandLawnGeo, innerGroundMat);
  islandLawn.receiveShadow = true;
  islandGroup.add(islandLawn);
  group.add(islandGroup);

  // ---- Instanced roadside props (filled below once obstacle positions are known) ----
  interface PropPlacement {
    readonly x: number;
    readonly z: number;
    readonly s: number;
    readonly rot: number;
    readonly yOffset?: number;
  }
  const boulderPlacements: PropPlacement[] = [];
  const shrubPlacements: PropPlacement[] = [];
  const treePlacements: TreePlacement[] = [];

  // Low natural Nordic shrubs, granite boulders and a birch centrepiece on the island.
  for (let i = 0; i < 9; i += 1) {
    const a = (i / 9) * Math.PI * 2 + 0.35;
    const r = 3.4 + (i % 2) * 1.6;
    shrubPlacements.push({ x: Math.cos(a) * r, z: Math.sin(a) * r, s: 0.8 + (i % 3) * 0.2, rot: a, yOffset: 0.55 });
  }
  for (let i = 0; i < 4; i += 1) {
    const a = (i / 4) * Math.PI * 2 + Math.PI / 4;
    boulderPlacements.push({ x: Math.cos(a) * 1.9, z: Math.sin(a) * 1.9, s: 0.85 + (i % 2) * 0.25, rot: a, yOffset: 0.5 });
  }
  treePlacements.push({ species: "birch", x: 0.3, y: 0.42, z: -0.2, scale: 0.72, rotY: 0.4 });
  treePlacements.push({ species: "birch", x: -1.4, y: 0.42, z: 1.1, scale: 0.6, rotY: 2.1 });

  // ---- Working animated Swedish Traffic Lights (*Trafikljus*) ----
  const trafficLights = createSwedishTrafficLights(tracker, roadRadius, roadWidth);
  group.add(trafficLights.group);
  trafficLights.group.updateMatrixWorld(true);
  const poleWorldPos = new THREE.Vector3();
  for (const intersection of trafficLights.group.children) {
    for (const pole of intersection.children) {
      pole.getWorldPosition(poleWorldPos);
      pole.position.y = terrainHeight(poleWorldPos.x, poleWorldPos.z) - 0.06;
    }
  }

  // ---- Realistic Nordic obstacles (trees, Swedish buildings, bus-stop shelters) ----
  const faluSet = trackSet(createFaluSidingTextures());
  const plasterSet = trackSet(createPlasterTextures());
  const roofSet = trackSet(createRoofTileTextures());
  const windowTex = tracker.tex(createWindowTexture());

  const faluWallMat = tracker.mat(
    new THREE.MeshStandardMaterial(applyPbr(faluSet, { color: 0xffffff, roughness: 1 }, 1.0)),
  );
  const whiteTrimMat = tracker.mat(new THREE.MeshStandardMaterial({ color: TRIM_WHITE, roughness: 0.6 }));
  const roofMat = tracker.mat(
    new THREE.MeshStandardMaterial(applyPbr(roofSet, { color: 0xd0d4d8, roughness: 1 }, 1.2)),
  );
  const windowGlassMat = tracker.mat(
    new THREE.MeshStandardMaterial({
      map: windowTex,
      roughness: 0.08,
      metalness: 0.2,
      envMapIntensity: 1.3,
    }),
  );
  const doorMat = tracker.mat(new THREE.MeshStandardMaterial({ color: 0x31443a, roughness: 0.55 }));
  const plinthMat = tracker.mat(
    new THREE.MeshStandardMaterial(applyPbr(graniteSet, { color: 0x8c9094, roughness: 1 }, 1.0)),
  );
  const chimneyMat = tracker.mat(new THREE.MeshStandardMaterial({ color: 0x6a2a24, roughness: 0.9 }));
  const plasterMats = APARTMENT_WALL_PALETTE.map((color) =>
    tracker.mat(new THREE.MeshStandardMaterial(applyPbr(plasterSet, { color, roughness: 1 }, 0.8))),
  );

  const shelterFrameMat = tracker.mat(
    new THREE.MeshStandardMaterial({ color: 0x2d3238, roughness: 0.38, metalness: 0.75 }),
  );
  const shelterGlassMat = tracker.mat(
    new THREE.MeshPhysicalMaterial({
      color: 0xe2edf2,
      transparent: true,
      opacity: 0.2,
      roughness: 0.04,
      metalness: 0.0,
      envMapIntensity: 1.6,
      clearcoat: 1,
      clearcoatRoughness: 0.03,
      depthWrite: false,
      side: THREE.DoubleSide,
    }),
  );
  const benchWoodMat = tracker.mat(new THREE.MeshStandardMaterial({ color: 0x8a6545, roughness: 0.75 }));
  const timetableTex = tracker.tex(createTimetableTexture());
  const timetableMat = tracker.mat(
    new THREE.MeshStandardMaterial({ map: timetableTex, roughness: 0.4, emissive: 0xffffff, emissiveMap: timetableTex, emissiveIntensity: 0.15 }),
  );
  const binMat = tracker.mat(new THREE.MeshStandardMaterial({ color: 0x2f4a3a, roughness: 0.5, metalness: 0.4 }));

  // Shared building part geometry.
  const windowPaneGeo = tracker.geo(new THREE.PlaneGeometry(1.08, 1.26));
  const windowFrameGeo = tracker.geo(new THREE.BoxGeometry(1.24, 1.42, 0.08));
  const windowSillGeo = tracker.geo(new THREE.BoxGeometry(1.42, 0.07, 0.22));

  const addWindow = (parent: THREE.Group, x: number, y: number, z: number, face: number, alongX = true): void => {
    const win = new THREE.Group();
    win.position.set(x, y, z);
    win.rotation.y = alongX ? (face > 0 ? 0 : Math.PI) : face > 0 ? Math.PI / 2 : -Math.PI / 2;
    const frame = new THREE.Mesh(windowFrameGeo, whiteTrimMat);
    frame.position.z = 0.02;
    win.add(frame);
    const pane = new THREE.Mesh(windowPaneGeo, windowGlassMat);
    pane.position.z = 0.065;
    win.add(pane);
    const sill = new THREE.Mesh(windowSillGeo, whiteTrimMat);
    sill.position.set(0, -0.74, 0.1);
    sill.castShadow = true;
    win.add(sill);
    parent.add(win);
  };

  const addSwedishBuilding = (obs: WorldObstacle, idx: number): void => {
    const building = new THREE.Group();
    const dist = Math.hypot(obs.x, obs.z);
    building.position.set(obs.x, terrainHeight(obs.x, obs.z), obs.z);
    building.rotation.y = Math.atan2(-obs.x, -obs.z);

    // Outer suburb mixes classic Faluröd wooden houses with muted plastered town blocks.
    const isFaluVilla = dist > roadRadius && idx % 2 === 0;
    const isInnerBlock = dist < roadRadius;

    if (isFaluVilla) {
      const w = Math.max(6.8, obs.radius * 1.55);
      const d = w * 0.78;
      const wallH = 4.6;

      // Dark granite foundation plinth extending below terrainHeight so houses never float on slopes.
      const plinthDepth = 3.55;
      const plinthGeo = tracker.geo(new THREE.BoxGeometry(w + 0.16, plinthDepth, d + 0.16));
      applyWorldBoxUv(plinthGeo, 1.2);
      const plinth = new THREE.Mesh(plinthGeo, plinthMat);
      plinth.position.y = 0.55 - plinthDepth / 2;
      plinth.castShadow = true;
      plinth.receiveShadow = true;
      building.add(plinth);

      const bodyGeo = tracker.geo(new THREE.BoxGeometry(w, wallH, d));
      applyWorldBoxUv(bodyGeo, 1.6);
      const body = new THREE.Mesh(bodyGeo, faluWallMat);
      body.position.y = 0.55 + wallH / 2;
      body.castShadow = true;
      body.receiveShadow = true;
      building.add(body);

      // Authentic white corner boards (*vita knutar*) and a white eave fascia.
      const trimGeo = tracker.geo(new THREE.BoxGeometry(0.24, wallH + 0.08, 0.24));
      for (const sx of [-1, 1]) {
        for (const sz of [-1, 1]) {
          const trim = new THREE.Mesh(trimGeo, whiteTrimMat);
          trim.position.set(sx * (w / 2), 0.55 + wallH / 2, sz * (d / 2));
          trim.castShadow = true;
          building.add(trim);
        }
      }
      const fasciaGeo = tracker.geo(new THREE.BoxGeometry(w + 0.7, 0.18, 0.08));
      for (const sz of [-1, 1]) {
        const fascia = new THREE.Mesh(fasciaGeo, whiteTrimMat);
        fascia.position.set(0, 0.55 + wallH + 0.02, sz * (d / 2 + 0.47));
        building.add(fascia);
      }

      // Concrete-tile pitched gable roof; the gable triangles keep the red board siding.
      const roofShape = new THREE.Shape();
      roofShape.moveTo(-d / 2 - 0.45, 0);
      roofShape.lineTo(d / 2 + 0.45, 0);
      roofShape.lineTo(0, 2.55);
      roofShape.closePath();
      const roofGeo = tracker.geo(
        new THREE.ExtrudeGeometry(roofShape, { depth: w + 0.7, bevelEnabled: false }),
      );
      roofGeo.center();
      roofGeo.rotateY(Math.PI / 2);
      applyWorldBoxUv(roofGeo, 2.0);
      const roof = new THREE.Mesh(roofGeo, [faluWallMat, roofMat]);
      roof.position.y = 0.55 + wallH + 1.2;
      roof.castShadow = true;
      roof.receiveShadow = true;
      building.add(roof);

      // Front door with a small porch step & white-trimmed mullioned windows.
      const door = new THREE.Mesh(tracker.geo(new THREE.BoxGeometry(1.1, 2.2, 0.14)), doorMat);
      door.position.set(0, 0.55 + 1.1, d / 2 + 0.05);
      building.add(door);
      const doorFrame = new THREE.Mesh(tracker.geo(new THREE.BoxGeometry(1.36, 2.38, 0.1)), whiteTrimMat);
      doorFrame.position.set(0, 0.55 + 1.15, d / 2 + 0.02);
      building.add(doorFrame);
      const stepGeo = tracker.geo(new THREE.BoxGeometry(1.8, 0.6, 0.9));
      applyWorldBoxUv(stepGeo, 1.2);
      const step = new THREE.Mesh(stepGeo, plinthMat);
      step.position.set(0, 0.25, d / 2 + 0.45);
      step.castShadow = true;
      step.receiveShadow = true;
      building.add(step);

      for (const side of [-1, 1]) {
        addWindow(building, side * (w * 0.28), 0.55 + 2.35, d / 2, 1);
        addWindow(building, side * (w * 0.28), 0.55 + 2.35, -d / 2, -1);
      }
      addWindow(building, w / 2, 0.55 + 2.35, 0, 1, false);
      addWindow(building, -w / 2, 0.55 + 2.35, 0, -1, false);

      // Brick chimney.
      const chimney = new THREE.Mesh(tracker.geo(new THREE.BoxGeometry(0.7, 1.8, 0.7)), chimneyMat);
      chimney.position.set(w * 0.22, 0.55 + wallH + 2.0, -d * 0.15);
      chimney.castShadow = true;
      building.add(chimney);
    } else {
      // 2-3 story muted Swedish plastered (*putsat*) town apartment block.
      const w = Math.max(7.2, obs.radius * 1.68);
      const d = w * 0.76;
      const floors = isInnerBlock ? 3 : 2;
      const wallH = floors * 3.1;
      const wallMat = plasterMats[Math.abs(idx) % plasterMats.length] ?? faluWallMat;

      const plinthDepth = 3.65;
      const plinthGeo = tracker.geo(new THREE.BoxGeometry(w + 0.18, plinthDepth, d + 0.18));
      applyWorldBoxUv(plinthGeo, 1.2);
      const plinth = new THREE.Mesh(plinthGeo, plinthMat);
      plinth.position.y = 0.65 - plinthDepth / 2;
      plinth.castShadow = true;
      plinth.receiveShadow = true;
      building.add(plinth);

      const bodyGeo = tracker.geo(new THREE.BoxGeometry(w, wallH, d));
      applyWorldBoxUv(bodyGeo, 3.0);
      const body = new THREE.Mesh(bodyGeo, wallMat);
      body.position.y = 0.65 + wallH / 2;
      body.castShadow = true;
      body.receiveShadow = true;
      building.add(body);

      // Storey cornice bands.
      const bandGeo = tracker.geo(new THREE.BoxGeometry(w + 0.08, 0.14, d + 0.08));
      for (let floor = 1; floor < floors; floor += 1) {
        const band = new THREE.Mesh(bandGeo, whiteTrimMat);
        band.position.y = 0.65 + floor * 3.1 - 0.05;
        building.add(band);
      }

      // Low-pitched tiled roof with overhang, white fascia and gutter.
      const roofGeo = tracker.geo(new THREE.BoxGeometry(w + 0.6, 0.45, d + 0.6));
      applyWorldBoxUv(roofGeo, 2.0);
      const roof = new THREE.Mesh(roofGeo, roofMat);
      roof.position.y = 0.65 + wallH + 0.2;
      roof.castShadow = true;
      building.add(roof);
      const capGeo = tracker.geo(new THREE.BoxGeometry(w - 0.3, 0.8, d - 0.3));
      applyWorldBoxUv(capGeo, 2.0);
      const roofCap = new THREE.Mesh(capGeo, roofMat);
      roofCap.position.y = 0.65 + wallH + 0.72;
      roofCap.castShadow = true;
      building.add(roofCap);
      const fascia = new THREE.Mesh(tracker.geo(new THREE.BoxGeometry(w + 0.64, 0.16, d + 0.64)), whiteTrimMat);
      fascia.position.y = 0.65 + wallH + 0.02;
      building.add(fascia);

      for (const face of [-1, 1]) {
        for (let floor = 0; floor < floors; floor += 1) {
          for (let col = -1; col <= 1; col += 1) {
            if (face === 1 && floor === 0 && col === 0) {
              const entry = new THREE.Mesh(tracker.geo(new THREE.BoxGeometry(1.4, 2.3, 0.14)), doorMat);
              entry.position.set(0, 0.65 + 1.15, d / 2 + 0.05);
              building.add(entry);
              const canopy = new THREE.Mesh(tracker.geo(new THREE.BoxGeometry(2.2, 0.12, 1.1)), shelterFrameMat);
              canopy.position.set(0, 0.65 + 2.6, d / 2 + 0.55);
              canopy.castShadow = true;
              building.add(canopy);
              continue;
            }
            addWindow(building, col * (w * 0.28), 0.65 + floor * 3.0 + 1.75, face * (d / 2), face);
          }
        }
      }
    }

    group.add(building);

    // Foundation planting: a few shrubs and a boulder hugging the house.
    const rand = mulberry32(9000 + idx);
    for (let k = 0; k < 3; k += 1) {
      const a = rand() * Math.PI * 2;
      const r = obs.radius * 1.05 + 0.6 + rand() * 0.8;
      shrubPlacements.push({ x: obs.x + Math.cos(a) * r, z: obs.z + Math.sin(a) * r, s: 0.55 + rand() * 0.35, rot: a });
    }
  };

  const addBusStopShelter = (obs: WorldObstacle): void => {
    const shelter = new THREE.Group();
    shelter.position.set(obs.x, terrainHeight(obs.x, obs.z), obs.z);
    // Face shelter opening toward the boulevard center.
    shelter.rotation.y = Math.atan2(-obs.x, -obs.z);

    // Concrete platform pad extending into the hillside so it stays grounded on slopes.
    const padGeo = tracker.geo(new THREE.BoxGeometry(4.4, 1.34, 2.2));
    applyWorldBoxUv(padGeo, 1.4);
    const pad = new THREE.Mesh(padGeo, sidewalkMat);
    pad.position.y = 0.14 - 0.67;
    pad.receiveShadow = true;
    shelter.add(pad);

    // Dark steel frame posts.
    const postGeo = tracker.geo(new THREE.BoxGeometry(0.08, 2.45, 0.08));
    for (const sx of [-1.7, 0, 1.7]) {
      for (const sz of [-0.78, 0.45]) {
        if (sz > 0 && sx === 0) {
          continue;
        }
        const post = new THREE.Mesh(postGeo, shelterFrameMat);
        post.position.set(sx, 1.28, sz);
        post.castShadow = true;
        shelter.add(post);
      }
    }

    // Cantilevered dark roof with a thin glazed edge.
    const roof = new THREE.Mesh(tracker.geo(new THREE.BoxGeometry(4.0, 0.12, 1.85)), shelterFrameMat);
    roof.position.set(0, 2.52, -0.05);
    roof.castShadow = true;
    shelter.add(roof);

    // Reflective glass back and side panels.
    const backGlass = new THREE.Mesh(tracker.geo(new THREE.BoxGeometry(3.32, 2.0, 0.025)), shelterGlassMat);
    backGlass.position.set(0, 1.25, -0.78);
    shelter.add(backGlass);
    for (const sx of [-1.7, 1.7]) {
      const sideGlass = new THREE.Mesh(tracker.geo(new THREE.BoxGeometry(0.025, 2.0, 1.15)), shelterGlassMat);
      sideGlass.position.set(sx, 1.25, -0.16);
      shelter.add(sideGlass);
    }

    // Slatted timber bench on steel legs.
    const slatGeo = tracker.geo(new THREE.BoxGeometry(2.4, 0.04, 0.12));
    for (let k = 0; k < 3; k += 1) {
      const slat = new THREE.Mesh(slatGeo, benchWoodMat);
      slat.position.set(0, 0.56, -0.58 + k * 0.15);
      slat.castShadow = true;
      shelter.add(slat);
    }
    const backrest = new THREE.Mesh(slatGeo, benchWoodMat);
    backrest.position.set(0, 0.88, -0.7);
    backrest.rotation.x = -0.25;
    shelter.add(backrest);
    const legGeo = tracker.geo(new THREE.BoxGeometry(0.05, 0.54, 0.4));
    for (const lx of [-1.05, 1.05]) {
      const leg = new THREE.Mesh(legGeo, shelterFrameMat);
      leg.position.set(lx, 0.29, -0.46);
      shelter.add(leg);
    }

    // Timetable board on the left glass and a green litter bin.
    const board = new THREE.Mesh(tracker.geo(new THREE.PlaneGeometry(0.62, 0.86)), timetableMat);
    board.position.set(-1.0, 1.4, -0.75);
    shelter.add(board);
    const bin = new THREE.Mesh(tracker.geo(new THREE.CylinderGeometry(0.22, 0.2, 0.7, 14)), binMat);
    bin.position.set(2.0, 0.49, -0.3);
    bin.castShadow = true;
    shelter.add(bin);

    // Authentic yellow/blue Swedish bus stop flag sign ("BUSS H").
    const flagPole = new THREE.Mesh(
      tracker.geo(new THREE.CylinderGeometry(0.04, 0.05, 2.85, 8)),
      signs.postMat,
    );
    flagPole.position.set(2.05, 1.425, 0.65);
    flagPole.castShadow = true;
    shelter.add(flagPole);

    const flag = new THREE.Mesh(tracker.geo(new THREE.BoxGeometry(0.46, 0.46, 0.04)), signs.busFlagMat);
    flag.position.set(2.05, 2.65, 0.65);
    shelter.add(flag);

    group.add(shelter);
  };

  layout.obstacles.forEach((obstacle, idx) => {
    if (obstacle.kind >= OBSTACLE_ROUNDABOUT_ISLAND) {
      // Kind 4 (roundabout island) and kinds 5/6 (McDonald's, ICA Servett) have dedicated meshes.
      return;
    }
    if (obstacle.kind === 2) {
      addSwedishBuilding(obstacle, idx);
    } else if (obstacle.kind === 3) {
      addBusStopShelter(obstacle);
    } else {
      const scaleFactor = Math.max(0.85, obstacle.radius / 2.3);
      treePlacements.push({
        species: idx % 2 === 0 ? "spruce" : "birch",
        x: obstacle.x,
        y: terrainHeight(obstacle.x, obstacle.z) - 0.15,
        z: obstacle.z,
        scale: scaleFactor * (idx % 2 === 0 ? 0.92 : 0.88),
        rotY: idx * 2.39,
      });
      // A boulder or bush at the foot of some trees.
      if (idx % 3 === 0) {
        const a = idx * 1.7;
        boulderPlacements.push({
          x: obstacle.x + Math.cos(a) * (obstacle.radius + 0.4),
          z: obstacle.z + Math.sin(a) * (obstacle.radius + 0.4),
          s: 0.35 + (idx % 4) * 0.08,
          rot: a,
        });
      } else {
        const a = idx * 2.3;
        shrubPlacements.push({
          x: obstacle.x + Math.cos(a) * (obstacle.radius * 0.6 + 0.5),
          z: obstacle.z + Math.sin(a) * (obstacle.radius * 0.6 + 0.5),
          s: 0.5 + (idx % 3) * 0.15,
          rot: a,
        });
      }
    }
  });

  // ---- Realistic dark timber Nordic perimeter fence & distant conifer forest ----
  const postCount = 84;
  const fenceRadius = worldRadius;
  const fencePostMat = tracker.mat(new THREE.MeshStandardMaterial({ color: 0x5c4a38, roughness: 0.92 }));
  const fencePostGeo = tracker.geo(new THREE.BoxGeometry(0.2, 1.45, 0.2));
  const railLength = (2 * Math.PI * fenceRadius) / postCount;
  const fenceRailGeo = tracker.geo(new THREE.BoxGeometry(0.08, 0.14, railLength * 1.03));

  const posts = new THREE.InstancedMesh(fencePostGeo, fencePostMat, postCount);
  const topRails = new THREE.InstancedMesh(fenceRailGeo, fencePostMat, postCount);
  const lowRails = new THREE.InstancedMesh(fenceRailGeo, fencePostMat, postCount);
  posts.castShadow = true;
  topRails.castShadow = true;

  const forestRand = mulberry32(777);
  for (let i = 0; i < postCount; i += 1) {
    const theta = (i / postCount) * Math.PI * 2;
    const nextTheta = ((i + 1) / postCount) * Math.PI * 2;
    const midTheta = theta + Math.PI / postCount;

    const px = Math.cos(theta) * fenceRadius;
    const pz = Math.sin(theta) * fenceRadius;
    const py = terrainHeight(px, pz);

    const nx = Math.cos(nextTheta) * fenceRadius;
    const nz = Math.sin(nextTheta) * fenceRadius;
    const ny = terrainHeight(nx, nz);

    const dx = nx - px;
    const dz = nz - pz;
    const chordLen = Math.hypot(dx, dz);
    const spanLen = Math.hypot(chordLen, ny - py);
    const railPitch = -Math.atan2(ny - py, Math.max(0.01, chordLen));
    const midX = (px + nx) / 2;
    const midZ = (pz + nz) / 2;
    const midY = (py + ny) / 2;

    dummy.rotation.order = "YXZ";
    dummy.rotation.set(0, -theta, 0);
    dummy.scale.set(1, 1, 1);
    dummy.position.set(px, py + 0.64, pz);
    dummy.updateMatrix();
    posts.setMatrixAt(i, dummy.matrix);

    const railScaleZ = spanLen / (railLength * 1.03);
    dummy.rotation.set(railPitch, -midTheta, 0);
    dummy.scale.set(1, 1, railScaleZ * 1.03);
    dummy.position.set(midX, midY + 1.1, midZ);
    dummy.updateMatrix();
    topRails.setMatrixAt(i, dummy.matrix);

    dummy.position.set(midX, midY + 0.54, midZ);
    dummy.updateMatrix();
    lowRails.setMatrixAt(i, dummy.matrix);

    // Dense layered Scandinavian spruce forest rooted on the rolling outer hills, with a few birches at the edge.
    for (let row = 0; row < 3; row += 1) {
      const jitterA = (forestRand() - 0.5) * (Math.PI / postCount) * 1.6;
      const forestR = fenceRadius + 8 + row * 9 + forestRand() * 5;
      const a = theta + jitterA + row * 0.013;
      const fx = Math.cos(a) * forestR;
      const fz = Math.sin(a) * forestR;
      const isBirch = row === 0 && forestRand() < 0.22;
      treePlacements.push({
        species: isBirch ? "birch" : "spruce",
        x: fx,
        y: terrainHeight(fx, fz) - 0.3,
        z: fz,
        scale: isBirch ? 1.0 + forestRand() * 0.3 : 1.15 + row * 0.2 + forestRand() * 0.45,
        rotY: forestRand() * Math.PI * 2,
      });
    }
    if (i % 2 === 0) {
      const a = theta + forestRand() * 0.05;
      const r = fenceRadius - 1.2 - forestRand() * 2.5;
      boulderPlacements.push({ x: Math.cos(a) * r, z: Math.sin(a) * r, s: 0.35 + forestRand() * 0.45, rot: a });
    }
  }
  posts.instanceMatrix.needsUpdate = true;
  topRails.instanceMatrix.needsUpdate = true;
  lowRails.instanceMatrix.needsUpdate = true;
  group.add(posts, topRails, lowRails);

  const forest = createForest(tracker, treePlacements);
  group.add(forest.group);

  // ---- Instanced boulders and shrubs ----
  const placeInstances = (
    geo: THREE.BufferGeometry,
    mat: THREE.Material,
    list: readonly PropPlacement[],
    sink: number,
  ): void => {
    if (list.length === 0) {
      return;
    }
    const mesh = new THREE.InstancedMesh(geo, mat, list.length);
    list.forEach((p, i) => {
      dummy.rotation.set(0, p.rot, 0);
      dummy.scale.setScalar(p.s);
      dummy.position.set(p.x, terrainHeight(p.x, p.z) + (p.yOffset ?? 0) + sink * p.s, p.z);
      dummy.updateMatrix();
      mesh.setMatrixAt(i, dummy.matrix);
    });
    mesh.instanceMatrix.needsUpdate = true;
    mesh.castShadow = true;
    mesh.receiveShadow = true;
    mesh.computeBoundingSphere();
    group.add(mesh);
  };
  placeInstances(boulderGeo, graniteMat, boulderPlacements, 0.18);
  placeInstances(shrubGeo, shrubMat, shrubPlacements, 0.25);

  // ---- Wild grass & flower tufts scattered over the meadow (never on roads or inside obstacles) ----
  const tuftTex = tracker.tex(createGrassTuftTexture());
  const tuftMat = tracker.mat(
    keepCardNormals(
      new THREE.MeshStandardMaterial({
        map: tuftTex,
        alphaTest: 0.5,
        side: THREE.DoubleSide,
        roughness: 0.9,
      }),
    ),
  );
  const tuftA = new THREE.PlaneGeometry(0.9, 0.6).toNonIndexed();
  tuftA.translate(0, 0.28, 0);
  const tuftB = tuftA.clone().rotateY(Math.PI / 2);
  const tuftMerged = mergeGeometries([tuftA, tuftB], false);
  tuftA.dispose();
  tuftB.dispose();
  if (tuftMerged) {
    const tuftGeo = tracker.geo(tuftMerged);
    const normals = tuftGeo.getAttribute("normal");
    for (let k = 0; k < normals.count; k += 1) {
      normals.setXYZ(k, 0, 1, 0);
    }
    const tuftRand = mulberry32(31337);
    const tuftMatrices: THREE.Matrix4[] = [];
    const obstacleHit = (x: number, z: number): boolean =>
      layout.obstacles.some((o) => Math.hypot(o.x - x, o.z - z) < o.radius + 0.6);
    for (let tries = 0; tries < 6000 && tuftMatrices.length < 1800; tries += 1) {
      const a = tuftRand() * Math.PI * 2;
      const r = Math.sqrt(tuftRand()) * (worldRadius + 14);
      const x = Math.cos(a) * r;
      const z = Math.sin(a) * r;
      if (signedRoadDistance(x, z) < 3.4 || isInPlazaExclusion(x, z) || obstacleHit(x, z)) {
        continue;
      }
      dummy.rotation.set(0, tuftRand() * Math.PI, 0);
      dummy.scale.setScalar(0.7 + tuftRand() * 0.8);
      dummy.position.set(x, terrainHeight(x, z) - 0.04, z);
      dummy.updateMatrix();
      tuftMatrices.push(dummy.matrix.clone());
    }
    const tufts = new THREE.InstancedMesh(tuftGeo, tuftMat, tuftMatrices.length);
    tuftMatrices.forEach((m, i) => tufts.setMatrixAt(i, m));
    tufts.instanceMatrix.needsUpdate = true;
    tufts.receiveShadow = true;
    tufts.computeBoundingSphere();
    group.add(tufts);
  }

  // ---- Swedish white delineator posts (*kantstolpar*) along the outer boulevard verge ----
  {
    const postBodyGeo = tracker.geo(new THREE.BoxGeometry(0.1, 0.9, 0.08));
    postBodyGeo.translate(0, 0.45, 0);
    const postBandGeo = tracker.geo(new THREE.BoxGeometry(0.104, 0.2, 0.084));
    postBandGeo.translate(0, 0.82, 0);
    const reflectorGeo = tracker.geo(new THREE.BoxGeometry(0.05, 0.12, 0.09));
    reflectorGeo.translate(0, 0.66, 0);
    const postWhiteMat = tracker.mat(new THREE.MeshStandardMaterial({ color: 0xf2f2ee, roughness: 0.5 }));
    const postBlackMat = tracker.mat(new THREE.MeshStandardMaterial({ color: 0x1a1a1a, roughness: 0.5 }));
    const reflectorMat = tracker.mat(
      new THREE.MeshStandardMaterial({ color: 0xffe9b0, roughness: 0.15, metalness: 0.9, emissive: 0x3a2a08 }),
    );
    const verge = outerRoadR + 3.3;
    const matrices: THREE.Matrix4[] = [];
    const steps = 72;
    for (let k = 0; k < steps; k += 1) {
      const theta = (k / steps) * Math.PI * 2 + 0.02;
      const x = Math.cos(theta) * verge;
      const z = Math.sin(theta) * verge;
      if (Math.abs(x) < sideStubWidth / 2 + 3 || Math.abs(z) < sideStubWidth / 2 + 3) {
        continue;
      }
      if (
        isInPlazaExclusion(x, z) ||
        layout.obstacles.some((o) => Math.hypot(o.x - x, o.z - z) < o.radius + 0.8)
      ) {
        continue;
      }
      dummy.rotation.set(0, -theta, 0);
      dummy.scale.setScalar(1);
      dummy.position.set(x, terrainHeight(x, z) - 0.05, z);
      dummy.updateMatrix();
      matrices.push(dummy.matrix.clone());
    }
    for (const [geo, mat] of [
      [postBodyGeo, postWhiteMat],
      [postBandGeo, postBlackMat],
      [reflectorGeo, reflectorMat],
    ] as const) {
      const mesh = new THREE.InstancedMesh(geo, mat, matrices.length);
      matrices.forEach((m, i) => mesh.setMatrixAt(i, m));
      mesh.instanceMatrix.needsUpdate = true;
      mesh.castShadow = true;
      mesh.computeBoundingSphere();
      group.add(mesh);
    }
  }

  // ---- World-space UVs and wear colours for every terrain-conformed road surface ----
  const uvTiles = new Map<THREE.Material, number>([
    [asphaltMat, 7],
    [sidewalkMat, 1.4],
    [curbMat, 1.0],
  ]);
  for (const child of group.children) {
    if (!(child instanceof THREE.Mesh) || child instanceof THREE.InstancedMesh) {
      continue;
    }
    const mat = child.material;
    if (!(mat instanceof THREE.Material)) {
      continue;
    }
    const tile = uvTiles.get(mat);
    if (tile === undefined) {
      continue;
    }
    const geo = child.geometry;
    applyWorldBoxUv(geo, tile);
    if (mat === asphaltMat) {
      const pos = geo.getAttribute("position");
      const colors = new Float32Array(pos.count * 3);
      for (let k = 0; k < pos.count; k += 1) {
        const x = pos.getX(k);
        const z = pos.getZ(k);
        const wear = tyreTrackWear(x, z);
        const patch = 0.93 + macroNoise(x * 2.3, z * 2.3) * 0.14;
        const edgeDust = 1 + (1 - THREE.MathUtils.smoothstep(-signedRoadDistance(x, z), 0, 1.4)) * 0.08;
        const v = (1 - wear * 0.2) * patch * edgeDust;
        colors[k * 3] = v;
        colors[k * 3 + 1] = v;
        colors[k * 3 + 2] = v * 1.01;
      }
      geo.setAttribute("color", new THREE.BufferAttribute(colors, 3));
    }
  }

  // ---- NE Commercial Plaza: McDonald's with Drive-Through, ICA Servett & 30-car parking lot ----
  const commercialPlaza = createCommercialPlaza({
    tracker,
    asphaltSet,
    sidewalkSet,
    graniteSet,
  });
  group.add(commercialPlaza);

  return {
    group,
    sunLight,
    update(
      dtSecs: number,
      focusX: number,
      focusZ: number,
      trafficTimeSecs?: number,
      headingRad?: number,
    ): void {
      const safeDt = Number.isFinite(dtSecs) && dtSecs > 0 ? Math.min(dtSecs, 0.5) : 0;
      cloudsGroup.rotation.y += safeDt * 0.0028;
      if (trafficTimeSecs !== undefined && Number.isFinite(trafficTimeSecs)) {
        trafficLights.setCycleTime(trafficTimeSecs);
      } else {
        trafficLights.update(safeDt);
      }

      // Centre the shadow frustum a little ahead of the car (and on the terrain), snapped to whole shadow
      // texels in light space so shadow edges stay rock steady while driving.
      const heading = headingRad !== undefined && Number.isFinite(headingRad) ? headingRad : 0;
      const fx = (Number.isFinite(focusX) ? focusX : 0) + Math.sin(heading) * SHADOW_LOOK_AHEAD_M;
      const fz = (Number.isFinite(focusZ) ? focusZ : 0) - Math.cos(heading) * SHADOW_LOOK_AHEAD_M;
      shadowFocus.set(fx, terrainHeight(fx, fz), fz);
      const r = Math.round(shadowFocus.dot(lightRight) / shadowTexel) * shadowTexel;
      const u = Math.round(shadowFocus.dot(lightUp) / shadowTexel) * shadowTexel;
      const f = shadowFocus.dot(sunDir);
      shadowFocus
        .copy(lightRight)
        .multiplyScalar(r)
        .addScaledVector(lightUp, u)
        .addScaledVector(sunDir, f);
      sunLight.target.position.copy(shadowFocus);
      sunLight.position.copy(shadowFocus).addScaledVector(sunDir, SUN_DISTANCE);
      sunLight.target.updateMatrixWorld();
    },
    dispose(): void {
      for (const geo of geometries) {
        geo.dispose();
      }
      for (const mat of materials) {
        mat.dispose();
      }
      for (const tex of textures) {
        tex.dispose();
      }
    },
  };
}

/** Västtrafik/SL-style yellow-headed timetable sheet for the bus shelter board. */
function createTimetableTexture(): THREE.CanvasTexture {
  const canvas = document.createElement("canvas");
  canvas.width = 128;
  canvas.height = 176;
  const ctx = canvas.getContext("2d");
  if (ctx) {
    ctx.fillStyle = "#f7f6f1";
    ctx.fillRect(0, 0, 128, 176);
    ctx.fillStyle = "#f2c200";
    ctx.fillRect(0, 0, 128, 26);
    ctx.fillStyle = "#1d3f8a";
    ctx.font = "bold 16px sans-serif";
    ctx.fillText("BUSS 4", 8, 19);
    ctx.fillStyle = "#555";
    for (let row = 0; row < 14; row += 1) {
      const y = 38 + row * 9.5;
      ctx.fillRect(8, y, 18, 4);
      for (let c = 0; c < 4; c += 1) {
        ctx.fillRect(34 + c * 22, y, 14, 4);
      }
    }
  }
  const texture = new THREE.CanvasTexture(canvas);
  texture.colorSpace = THREE.SRGBColorSpace;
  return texture;
}
