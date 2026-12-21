import * as THREE from "three";
import {
  AVENUE_WIDTH,
  OBSTACLE_ROUNDABOUT_ISLAND,
  ROUNDABOUT_ISLAND_RADIUS,
  ROUNDABOUT_OUTER_RADIUS,
} from "../../core/fallback-engine";
import { terrainHeight, terrainOrientation } from "../../core/terrain";
import type { WorldLayout, WorldObstacle } from "../../types/drive";
import {
  createDirectionalGantryPost,
  createSignPost,
  createSwedishSignLibrary,
  createSwedishTrafficLights,
  type ResourceTracker,
} from "./swedish-signs";

export interface WorldMeshRig {
  readonly group: THREE.Group;
  readonly sunLight: THREE.DirectionalLight;
  update(dtSecs: number, focusX: number, focusZ: number, trafficTimeSecs?: number): void;
  dispose(): void;
}

const STREET_NAMES = ["Storgatan", "Björkvägen", "Parkgatan", "Kyrkogatan"] as const;
const APARTMENT_WALL_PALETTE = [0xc9a86a, 0xd8d0be, 0xb7b4aa, 0xc39a6b] as const;
const FALU_RED = 0x7c2924;
const TRIM_WHITE = 0xeeebe4;
const SLATE_ROOF = 0x2e3136;

function pickColor(palette: readonly number[], index: number): number {
  return palette[Math.abs(index) % palette.length] ?? 0xc9a86a;
}

function createNordicSkyTexture(): THREE.CanvasTexture {
  const canvas = document.createElement("canvas");
  canvas.width = 16;
  canvas.height = 256;
  const ctx = canvas.getContext("2d");
  if (ctx) {
    const grad = ctx.createLinearGradient(0, 0, 0, 256);
    grad.addColorStop(0.0, "#507ea8");
    grad.addColorStop(0.32, "#7aa5c9");
    grad.addColorStop(0.62, "#b5cedf");
    grad.addColorStop(0.84, "#d6e1e8");
    grad.addColorStop(1.0, "#c8d2d0");
    ctx.fillStyle = grad;
    ctx.fillRect(0, 0, 16, 256);
  }
  const texture = new THREE.CanvasTexture(canvas);
  texture.colorSpace = THREE.SRGBColorSpace;
  return texture;
}

function createAsphaltTexture(): THREE.CanvasTexture {
  const canvas = document.createElement("canvas");
  canvas.width = 256;
  canvas.height = 256;
  const ctx = canvas.getContext("2d");
  if (ctx) {
    ctx.fillStyle = "#383b40";
    ctx.fillRect(0, 0, 256, 256);
    // Deterministic weathered aggregate grain.
    let seed = 1337;
    const rand = (): number => {
      seed = (seed * 16807) % 2147483647;
      return (seed - 1) / 2147483646;
    };
    for (let i = 0; i < 4200; i += 1) {
      const x = Math.floor(rand() * 256);
      const y = Math.floor(rand() * 256);
      const shade = 44 + Math.floor(rand() * 28);
      ctx.fillStyle = `rgb(${shade}, ${shade + 2}, ${shade + 5})`;
      ctx.fillRect(x, y, rand() > 0.7 ? 2 : 1, 1);
    }
  }
  const texture = new THREE.CanvasTexture(canvas);
  texture.colorSpace = THREE.SRGBColorSpace;
  texture.wrapS = THREE.RepeatWrapping;
  texture.wrapT = THREE.RepeatWrapping;
  texture.repeat.set(16, 16);
  texture.anisotropy = 4;
  return texture;
}

function createGrassTexture(): THREE.CanvasTexture {
  const canvas = document.createElement("canvas");
  canvas.width = 256;
  canvas.height = 256;
  const ctx = canvas.getContext("2d");
  if (ctx) {
    ctx.fillStyle = "#566d46";
    ctx.fillRect(0, 0, 256, 256);
    let seed = 4242;
    const rand = (): number => {
      seed = (seed * 16807) % 2147483647;
      return (seed - 1) / 2147483646;
    };
    for (let i = 0; i < 3600; i += 1) {
      const x = Math.floor(rand() * 256);
      const y = Math.floor(rand() * 256);
      const r = 72 + Math.floor(rand() * 26);
      const g = 96 + Math.floor(rand() * 28);
      const b = 58 + Math.floor(rand() * 22);
      ctx.fillStyle = `rgb(${r}, ${g}, ${b})`;
      ctx.fillRect(x, y, 2, 2);
    }
  }
  const texture = new THREE.CanvasTexture(canvas);
  texture.colorSpace = THREE.SRGBColorSpace;
  texture.wrapS = THREE.RepeatWrapping;
  texture.wrapT = THREE.RepeatWrapping;
  texture.repeat.set(22, 22);
  return texture;
}

function createBirchBarkTexture(): THREE.CanvasTexture {
  const canvas = document.createElement("canvas");
  canvas.width = 64;
  canvas.height = 128;
  const ctx = canvas.getContext("2d");
  if (ctx) {
    ctx.fillStyle = "#dcd8cf";
    ctx.fillRect(0, 0, 64, 128);
    ctx.fillStyle = "#3a3833";
    for (let y = 8; y < 128; y += 14) {
      const w = 10 + ((y * 7) % 24);
      const x = (y * 13) % (64 - w);
      ctx.fillRect(x, y, w, 3 + (y % 2));
    }
    ctx.fillStyle = "#5c574f";
    ctx.fillRect(0, 102, 64, 26);
  }
  const texture = new THREE.CanvasTexture(canvas);
  texture.colorSpace = THREE.SRGBColorSpace;
  return texture;
}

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

function createFaluWoodTexture(): THREE.CanvasTexture {
  const canvas = document.createElement("canvas");
  canvas.width = 128;
  canvas.height = 128;
  const ctx = canvas.getContext("2d");
  if (ctx) {
    ctx.fillStyle = "#7c2924";
    ctx.fillRect(0, 0, 128, 128);
    for (let x = 0; x < 128; x += 8) {
      ctx.fillStyle = x % 16 === 0 ? "#6e231e" : "#832e28";
      ctx.fillRect(x, 0, 6, 128);
      ctx.fillStyle = "#5b1c18";
      ctx.fillRect(x + 6, 0, 2, 128);
    }
  }
  const texture = new THREE.CanvasTexture(canvas);
  texture.colorSpace = THREE.SRGBColorSpace;
  texture.wrapS = THREE.RepeatWrapping;
  texture.wrapT = THREE.RepeatWrapping;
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

  // ---- Pale Nordic daylight sky dome ----
  const skyTex = tracker.tex(createNordicSkyTexture());
  const skyDome = new THREE.Mesh(
    tracker.geo(new THREE.SphereGeometry(worldRadius * 2.8, 32, 20)),
    tracker.mat(new THREE.MeshBasicMaterial({ map: skyTex, side: THREE.BackSide, fog: false })),
  );
  group.add(skyDome);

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

  // ---- Nordic daylight lighting ----
  const hemiLight = new THREE.HemisphereLight(0xb8d0e4, 0x4c5d41, 0.85);
  group.add(hemiLight);

  const sunLight = new THREE.DirectionalLight(0xfff2de, 1.35);
  sunLight.position.set(60, 72, 42);
  sunLight.castShadow = true;
  sunLight.shadow.mapSize.set(2048, 2048);
  sunLight.shadow.camera.near = 10;
  sunLight.shadow.camera.far = 230;
  const shadowHalf = 54;
  sunLight.shadow.camera.left = -shadowHalf;
  sunLight.shadow.camera.right = shadowHalf;
  sunLight.shadow.camera.top = shadowHalf;
  sunLight.shadow.camera.bottom = -shadowHalf;
  sunLight.shadow.bias = -0.0005;
  group.add(sunLight);
  group.add(sunLight.target);

  // ---- Subdivided Nordic meadow terrain with rolling Swedish hills ----
  const grassTex = tracker.tex(createGrassTexture());
  const groundMat = tracker.mat(
    new THREE.MeshStandardMaterial({
      map: grassTex,
      color: 0xffffff,
      roughness: 0.96,
      metalness: 0.0,
    }),
  );
  const groundSize = worldRadius * 4.4;
  const groundGeo = conformToTerrain(
    new THREE.PlaneGeometry(groundSize, groundSize, 144, 144),
    0,
    new THREE.Matrix4().makeRotationX(-Math.PI / 2),
  );
  const ground = new THREE.Mesh(groundGeo, groundMat);
  ground.receiveShadow = true;
  group.add(ground);

  const innerGroundMat = tracker.mat(
    new THREE.MeshStandardMaterial({
      color: 0x4f6540,
      roughness: 0.95,
      metalness: 0.0,
      polygonOffset: true,
      polygonOffsetFactor: -1,
      polygonOffsetUnits: -1,
    }),
  );
  const innerLawnGeo = conformToTerrain(
    new THREE.RingGeometry(ROUNDABOUT_OUTER_RADIUS, innerRoadR, 72, 12),
    0.015,
    new THREE.Matrix4().makeRotationX(-Math.PI / 2),
  );
  const innerLawn = new THREE.Mesh(innerLawnGeo, innerGroundMat);
  innerLawn.receiveShadow = true;
  group.add(innerLawn);

  // ---- Shared weathered road, curb, sidewalk, and marking materials ----
  const asphaltTex = tracker.tex(createAsphaltTexture());
  const asphaltMat = tracker.mat(
    new THREE.MeshStandardMaterial({
      map: asphaltTex,
      color: 0xffffff,
      roughness: 0.9,
      metalness: 0.04,
      polygonOffset: true,
      polygonOffsetFactor: -1,
      polygonOffsetUnits: -1,
    }),
  );
  const curbMat = tracker.mat(
    new THREE.MeshStandardMaterial({
      color: 0x9da1a6,
      roughness: 0.86,
      metalness: 0.02,
    }),
  );
  const graniteMat = tracker.mat(
    new THREE.MeshStandardMaterial({
      color: 0x7e8388,
      roughness: 0.82,
      metalness: 0.04,
    }),
  );
  const sidewalkMat = tracker.mat(
    new THREE.MeshStandardMaterial({
      color: 0xb2b5ba,
      roughness: 0.92,
      metalness: 0.0,
    }),
  );
  const whiteLineMat = tracker.mat(
    new THREE.MeshStandardMaterial({
      color: 0xe8eaed,
      roughness: 0.78,
      metalness: 0.0,
      polygonOffset: true,
      polygonOffsetFactor: -2,
      polygonOffsetUnits: -2,
    }),
  );

  // ---- Outer ring boulevard asphalt (conformed to terrain) ----
  const ringRoadGeo = conformToTerrain(
    new THREE.RingGeometry(innerRoadR, outerRoadR, 128, 6),
    0.038,
    new THREE.Matrix4().makeRotationX(-Math.PI / 2),
  );
  const ringRoad = new THREE.Mesh(ringRoadGeo, asphaltMat);
  ringRoad.receiveShadow = true;
  group.add(ringRoad);

  // ---- Central roundabout (*cirkulationsplats*) asphalt ----
  const roundaboutRoadGeo = conformToTerrain(
    new THREE.RingGeometry(ROUNDABOUT_ISLAND_RADIUS - 0.1, ROUNDABOUT_OUTER_RADIUS, 96, 4),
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

  // ---- Street lamp helper (galvanized Swedish gatlykta) ----
  const lampPoleMat = tracker.mat(
    new THREE.MeshStandardMaterial({ color: 0x676e75, roughness: 0.45, metalness: 0.7 }),
  );
  const lampHeadMat = tracker.mat(
    new THREE.MeshStandardMaterial({ color: 0x2d3238, roughness: 0.5, metalness: 0.4 }),
  );
  const lampGlassMat = tracker.mat(
    new THREE.MeshStandardMaterial({
      color: 0xeaf0f4,
      emissive: 0xfff0d0,
      emissiveIntensity: 0.18,
      roughness: 0.25,
    }),
  );
  const lampMastGeo = tracker.geo(new THREE.CylinderGeometry(0.06, 0.09, 6.2, 8));
  const lampArmGeo = tracker.geo(new THREE.BoxGeometry(1.15, 0.08, 0.08));
  const lampFixtureGeo = tracker.geo(new THREE.BoxGeometry(0.55, 0.12, 0.26));
  const lampLensGeo = tracker.geo(new THREE.PlaneGeometry(0.46, 0.2));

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

    const mast = new THREE.Mesh(lampMastGeo, lampPoleMat);
    mast.position.y = 3.1;
    mast.castShadow = true;
    lamp.add(mast);

    const arm = new THREE.Mesh(lampArmGeo, lampPoleMat);
    arm.position.set(-0.55, 6.1, 0);
    lamp.add(arm);

    const fixture = new THREE.Mesh(lampFixtureGeo, lampHeadMat);
    fixture.position.set(-1.05, 6.08, 0);
    lamp.add(fixture);

    const lens = new THREE.Mesh(lampLensGeo, lampGlassMat);
    lens.rotation.x = Math.PI / 2;
    lens.position.set(-1.05, 6.01, 0);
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
        new THREE.PlaneGeometry(avenueLen, AVENUE_WIDTH, 24, 4),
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

    // Ring road quadrant sidewalk/curb/edge arcs.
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

    const outerSwArc = new THREE.Mesh(
      conformToTerrain(
        new THREE.RingGeometry(outerRoadR, outerRoadR + 2.4, 28, 2, outerGapHalfAngle, outerArcLen),
        0.075,
        armFlatMatrix,
      ),
      sidewalkMat,
    );
    outerSwArc.receiveShadow = true;
    group.add(outerSwArc);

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

    const outerCbArc = new THREE.Mesh(
      conformToTerrain(
        new THREE.RingGeometry(outerRoadR, outerRoadR + 0.32, 28, 1, outerGapHalfAngle, outerArcLen),
        0.14,
        armFlatMatrix,
      ),
      curbMat,
    );
    outerCbArc.receiveShadow = true;
    group.add(outerCbArc);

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

    const stopSign = createSignPost(tracker, signs, 2.9, [
      { mat: signs.stopMat, width: 0.9, height: 0.9, y: 2.52 },
    ]);
    placeOnArmTerrain(stopSign, i, outerRoadR + 2.8, -(sideStubWidth / 2 + 1.05));
    stopSign.rotation.y = Math.PI / 2;
    arm.add(stopSign);

    const islandSign = createSignPost(tracker, signs, 2.25, [
      { mat: signs.roundaboutMat, width: 0.85, height: 0.85, y: 1.85 },
    ]);
    placeOnArmTerrain(islandSign, i, ROUNDABOUT_ISLAND_RADIUS - 1.25, 0, 0.25);
    islandSign.rotation.y = Math.PI / 2;
    arm.add(islandSign);

    // Galvanized Swedish street lamps along the avenue and boulevard corner.
    addStreetLamp(arm, i, 32, halfAve + 1.3, -Math.PI / 2);
    addStreetLamp(arm, i, 45, -(halfAve + 1.3), Math.PI / 2);
    addStreetLamp(arm, i, outerRoadR + 1.3, 24, 0);
    addStreetLamp(arm, i, outerRoadR + 1.3, -34, 0);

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

  // ---- Solid central roundabout island visual matching collider (r = 9.5) ----
  const islandGroup = new THREE.Group();
  const islandCurb = new THREE.Mesh(
    tracker.geo(new THREE.CylinderGeometry(ROUNDABOUT_ISLAND_RADIUS, ROUNDABOUT_ISLAND_RADIUS + 0.12, 0.34, 48)),
    graniteMat,
  );
  islandCurb.position.y = 0.17;
  islandCurb.castShadow = true;
  islandCurb.receiveShadow = true;
  islandGroup.add(islandCurb);

  const islandLawn = new THREE.Mesh(
    tracker.geo(new THREE.CylinderGeometry(ROUNDABOUT_ISLAND_RADIUS - 0.55, ROUNDABOUT_ISLAND_RADIUS - 0.32, 0.42, 40)),
    tracker.mat(new THREE.MeshStandardMaterial({ color: 0x586e48, roughness: 0.96 })),
  );
  islandLawn.position.y = 0.24;
  islandLawn.receiveShadow = true;
  islandGroup.add(islandLawn);

  // Low natural Nordic shrubs and granite boulders on the island.
  const shrubMatDark = tracker.mat(
    new THREE.MeshStandardMaterial({ color: 0x354d33, roughness: 0.94 }),
  );
  const shrubMatSage = tracker.mat(
    new THREE.MeshStandardMaterial({ color: 0x4b6142, roughness: 0.94 }),
  );
  const shrubGeo = tracker.geo(new THREE.DodecahedronGeometry(1.0, 1));
  for (let i = 0; i < 8; i += 1) {
    const a = (i / 8) * Math.PI * 2 + 0.35;
    const r = 3.2 + (i % 2) * 1.4;
    const shrub = new THREE.Mesh(shrubGeo, i % 2 === 0 ? shrubMatDark : shrubMatSage);
    shrub.scale.set(1.3 + (i % 3) * 0.25, 0.72 + (i % 2) * 0.2, 1.2);
    shrub.position.set(Math.cos(a) * r, 0.65, Math.sin(a) * r);
    shrub.castShadow = true;
    shrub.receiveShadow = true;
    islandGroup.add(shrub);
  }
  const boulderGeo = tracker.geo(new THREE.DodecahedronGeometry(1.15, 0));
  for (let i = 0; i < 4; i += 1) {
    const a = (i / 4) * Math.PI * 2 + Math.PI / 4;
    const boulder = new THREE.Mesh(boulderGeo, graniteMat);
    boulder.scale.set(1.2, 0.62, 0.95);
    boulder.rotation.set(0.1, a, 0.15);
    boulder.position.set(Math.cos(a) * 1.9, 0.55, Math.sin(a) * 1.9);
    boulder.castShadow = true;
    islandGroup.add(boulder);
  }

  // Modest central birch/spruce centerpiece on the roundabout island.
  const islandBirchMat = tracker.mat(
    new THREE.MeshStandardMaterial({ map: tracker.tex(createBirchBarkTexture()), roughness: 0.9 }),
  );
  const islandTrunk = new THREE.Mesh(
    tracker.geo(new THREE.CylinderGeometry(0.18, 0.26, 3.6, 10)),
    islandBirchMat,
  );
  islandTrunk.position.y = 2.0;
  islandTrunk.castShadow = true;
  islandGroup.add(islandTrunk);

  const islandCrown = new THREE.Mesh(
    tracker.geo(new THREE.DodecahedronGeometry(2.0, 1)),
    tracker.mat(new THREE.MeshStandardMaterial({ color: 0x4a6b3e, roughness: 0.92 })),
  );
  islandCrown.scale.set(1.1, 1.25, 1.0);
  islandCrown.position.y = 4.6;
  islandCrown.castShadow = true;
  islandGroup.add(islandCrown);

  group.add(islandGroup);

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
  const darkBarkMat = tracker.mat(new THREE.MeshStandardMaterial({ color: 0x4d3a2c, roughness: 0.94 }));
  const birchBarkMat = tracker.mat(
    new THREE.MeshStandardMaterial({ map: tracker.tex(createBirchBarkTexture()), roughness: 0.9 }),
  );
  const spruceMatDark = tracker.mat(new THREE.MeshStandardMaterial({ color: 0x2d4a32, roughness: 0.92 }));
  const spruceMatDeep = tracker.mat(new THREE.MeshStandardMaterial({ color: 0x243d29, roughness: 0.94 }));
  const birchLeafMat = tracker.mat(new THREE.MeshStandardMaterial({ color: 0x4a6b3e, roughness: 0.9 }));
  const birchLeafAltMat = tracker.mat(new THREE.MeshStandardMaterial({ color: 0x567549, roughness: 0.9 }));

  const faluWoodTex = tracker.tex(createFaluWoodTexture());
  const faluWallMat = tracker.mat(
    new THREE.MeshStandardMaterial({ map: faluWoodTex, color: 0xffffff, roughness: 0.88 }),
  );
  const whiteTrimMat = tracker.mat(new THREE.MeshStandardMaterial({ color: TRIM_WHITE, roughness: 0.72 }));
  const roofMat = tracker.mat(new THREE.MeshStandardMaterial({ color: SLATE_ROOF, roughness: 0.78 }));
  const windowGlassMat = tracker.mat(
    new THREE.MeshStandardMaterial({
      color: 0x2c3c4c,
      roughness: 0.18,
      metalness: 0.55,
    }),
  );
  const doorMat = tracker.mat(new THREE.MeshStandardMaterial({ color: 0x3a403a, roughness: 0.78 }));
  const plinthMat = tracker.mat(new THREE.MeshStandardMaterial({ color: 0x6f7377, roughness: 0.92 }));

  const shelterFrameMat = tracker.mat(
    new THREE.MeshStandardMaterial({ color: 0x2d3238, roughness: 0.45, metalness: 0.65 }),
  );
  const shelterGlassMat = tracker.mat(
    new THREE.MeshStandardMaterial({
      color: 0xc2d5e0,
      transparent: true,
      opacity: 0.36,
      roughness: 0.15,
      metalness: 0.25,
    }),
  );
  const benchWoodMat = tracker.mat(new THREE.MeshStandardMaterial({ color: 0x826043, roughness: 0.85 }));

  const addNordicTree = (obs: WorldObstacle, idx: number): void => {
    const tree = new THREE.Group();
    const scale = Math.max(0.85, obs.radius / 2.3);
    tree.position.set(obs.x, terrainHeight(obs.x, obs.z) - 0.15, obs.z);

    if (idx % 2 === 0) {
      // Scandinavian spruce (*gran*) with layered dark green tiers.
      const trunk = new THREE.Mesh(
        tracker.geo(new THREE.CylinderGeometry(0.18 * scale, 0.32 * scale, 3.0 * scale, 8)),
        darkBarkMat,
      );
      trunk.position.y = 1.5 * scale;
      trunk.castShadow = true;
      trunk.receiveShadow = true;
      tree.add(trunk);

      const tiers = [
        { r: 2.3, h: 3.1, y: 3.0 },
        { r: 1.9, h: 2.8, y: 4.8 },
        { r: 1.45, h: 2.4, y: 6.4 },
        { r: 0.95, h: 2.0, y: 7.7 },
      ];
      tiers.forEach((tier, tIdx) => {
        const cone = new THREE.Mesh(
          tracker.geo(new THREE.ConeGeometry(tier.r * scale, tier.h * scale, 9)),
          tIdx % 2 === 0 ? spruceMatDark : spruceMatDeep,
        );
        cone.position.y = tier.y * scale;
        cone.rotation.y = tIdx * 0.4;
        cone.castShadow = true;
        cone.receiveShadow = true;
        tree.add(cone);
      });
    } else {
      // Silver birch (*björk*) with white streaked bark and airy Nordic green foliage.
      const trunk = new THREE.Mesh(
        tracker.geo(new THREE.CylinderGeometry(0.13 * scale, 0.22 * scale, 5.2 * scale, 9)),
        birchBarkMat,
      );
      trunk.position.y = 2.6 * scale;
      trunk.castShadow = true;
      trunk.receiveShadow = true;
      tree.add(trunk);

      const foliageClusters = [
        { x: 0, y: 5.5, z: 0, sx: 1.75, sy: 1.55, sz: 1.65 },
        { x: 0.85, y: 6.1, z: -0.4, sx: 1.25, sy: 1.2, sz: 1.2 },
        { x: -0.8, y: 5.1, z: 0.6, sx: 1.15, sy: 1.1, sz: 1.15 },
      ];
      foliageClusters.forEach((c, cIdx) => {
        const cluster = new THREE.Mesh(
          tracker.geo(new THREE.DodecahedronGeometry(1.0 * scale, 1)),
          cIdx % 2 === 0 ? birchLeafMat : birchLeafAltMat,
        );
        cluster.scale.set(c.sx, c.sy, c.sz);
        cluster.position.set(c.x * scale, c.y * scale, c.z * scale);
        cluster.castShadow = true;
        cluster.receiveShadow = true;
        tree.add(cluster);
      });
    }

    group.add(tree);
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

      // Dark stone foundation plinth extending 3m below terrainHeight so houses never float on slopes.
      const plinthDepth = 3.55;
      const plinth = new THREE.Mesh(
        tracker.geo(new THREE.BoxGeometry(w + 0.16, plinthDepth, d + 0.16)),
        plinthMat,
      );
      plinth.position.y = 0.55 - plinthDepth / 2;
      plinth.castShadow = true;
      plinth.receiveShadow = true;
      building.add(plinth);

      const body = new THREE.Mesh(
        tracker.geo(new THREE.BoxGeometry(w, wallH, d)),
        faluWallMat,
      );
      body.position.y = 0.55 + wallH / 2;
      body.castShadow = true;
      body.receiveShadow = true;
      building.add(body);

      // Authentic white corner boards (*vita knutar*).
      const trimGeo = tracker.geo(new THREE.BoxGeometry(0.24, wallH + 0.08, 0.24));
      for (const sx of [-1, 1]) {
        for (const sz of [-1, 1]) {
          const trim = new THREE.Mesh(trimGeo, whiteTrimMat);
          trim.position.set(sx * (w / 2), 0.55 + wallH / 2, sz * (d / 2));
          building.add(trim);
        }
      }

      // Dark slate pitched gable roof.
      const roofShape = new THREE.Shape();
      roofShape.moveTo(-d / 2 - 0.45, 0);
      roofShape.lineTo(d / 2 + 0.45, 0);
      roofShape.lineTo(0, 2.55);
      roofShape.closePath();
      const roofGeo = tracker.geo(
        new THREE.ExtrudeGeometry(roofShape, { depth: w + 0.7, bevelEnabled: false }),
      );
      roofGeo.center();
      const roof = new THREE.Mesh(roofGeo, roofMat);
      roof.rotation.y = Math.PI / 2;
      roof.position.y = 0.55 + wallH + 1.2;
      roof.castShadow = true;
      building.add(roof);

      // Front door & white-trimmed multi-pane windows.
      const door = new THREE.Mesh(
        tracker.geo(new THREE.BoxGeometry(1.1, 2.2, 0.14)),
        doorMat,
      );
      door.position.set(0, 0.55 + 1.1, d / 2 + 0.05);
      building.add(door);

      for (const side of [-1, 1]) {
        const frame = new THREE.Mesh(
          tracker.geo(new THREE.BoxGeometry(1.32, 1.32, 0.1)),
          whiteTrimMat,
        );
        frame.position.set(side * (w * 0.28), 0.55 + 2.35, d / 2 + 0.03);
        building.add(frame);

        const glass = new THREE.Mesh(
          tracker.geo(new THREE.BoxGeometry(1.06, 1.06, 0.12)),
          windowGlassMat,
        );
        glass.position.set(side * (w * 0.28), 0.55 + 2.35, d / 2 + 0.045);
        building.add(glass);
      }
      // Subtle brick chimney.
      const chimney = new THREE.Mesh(
        tracker.geo(new THREE.BoxGeometry(0.7, 1.8, 0.7)),
        tracker.mat(new THREE.MeshStandardMaterial({ color: FALU_RED, roughness: 0.9 })),
      );
      chimney.position.set(w * 0.22, 0.55 + wallH + 2.0, -d * 0.15);
      chimney.castShadow = true;
      building.add(chimney);
    } else {
      // 2-3 story muted Swedish plastered town apartment block.
      const w = Math.max(7.2, obs.radius * 1.68);
      const d = w * 0.76;
      const floors = isInnerBlock ? 3 : 2;
      const wallH = floors * 3.1;

      const wallMat = tracker.mat(
        new THREE.MeshStandardMaterial({
          color: pickColor(APARTMENT_WALL_PALETTE, idx),
          roughness: 0.88,
        }),
      );

      // Dark stone foundation plinth extending 3m below terrainHeight so blocks never float on slopes.
      const plinthDepth = 3.65;
      const plinth = new THREE.Mesh(
        tracker.geo(new THREE.BoxGeometry(w + 0.18, plinthDepth, d + 0.18)),
        plinthMat,
      );
      plinth.position.y = 0.65 - plinthDepth / 2;
      plinth.castShadow = true;
      plinth.receiveShadow = true;
      building.add(plinth);

      const body = new THREE.Mesh(
        tracker.geo(new THREE.BoxGeometry(w, wallH, d)),
        wallMat,
      );
      body.position.y = 0.65 + wallH / 2;
      body.castShadow = true;
      body.receiveShadow = true;
      building.add(body);

      // Dark slate low-pitched roof with overhang.
      const roof = new THREE.Mesh(
        tracker.geo(new THREE.BoxGeometry(w + 0.6, 0.45, d + 0.6)),
        roofMat,
      );
      roof.position.y = 0.65 + wallH + 0.2;
      roof.castShadow = true;
      building.add(roof);

      const roofCap = new THREE.Mesh(
        tracker.geo(new THREE.BoxGeometry(w - 0.3, 0.8, d - 0.3)),
        roofMat,
      );
      roofCap.position.y = 0.65 + wallH + 0.72;
      building.add(roofCap);

      // Regular grid of dark-framed apartment windows on front and back.
      const winFrameGeo = tracker.geo(new THREE.BoxGeometry(1.18, 1.38, 0.08));
      const winGlassGeo = tracker.geo(new THREE.BoxGeometry(0.98, 1.18, 0.1));
      for (const face of [-1, 1]) {
        for (let floor = 0; floor < floors; floor += 1) {
          for (let col = -1; col <= 1; col += 1) {
            if (face === 1 && floor === 0 && col === 0) {
              const entry = new THREE.Mesh(
                tracker.geo(new THREE.BoxGeometry(1.4, 2.3, 0.14)),
                doorMat,
              );
              entry.position.set(0, 0.65 + 1.15, d / 2 + 0.05);
              building.add(entry);
              continue;
            }
            const wx = col * (w * 0.28);
            const wy = 0.65 + floor * 3.0 + 1.75;
            const wz = face * (d / 2 + 0.03);
            const frame = new THREE.Mesh(winFrameGeo, whiteTrimMat);
            frame.position.set(wx, wy, wz);
            building.add(frame);

            const glass = new THREE.Mesh(winGlassGeo, windowGlassMat);
            glass.position.set(wx, wy, wz + face * 0.015);
            building.add(glass);
          }
        }
      }
    }

    group.add(building);
  };

  const addBusStopShelter = (obs: WorldObstacle): void => {
    const shelter = new THREE.Group();
    shelter.position.set(obs.x, terrainHeight(obs.x, obs.z), obs.z);
    // Face shelter opening toward the boulevard center.
    shelter.rotation.y = Math.atan2(-obs.x, -obs.z);

    // Concrete platform pad extending into the hillside so it stays grounded on slopes.
    const pad = new THREE.Mesh(
      tracker.geo(new THREE.BoxGeometry(4.4, 1.34, 2.2)),
      sidewalkMat,
    );
    pad.position.y = 0.14 - 0.67;
    pad.receiveShadow = true;
    shelter.add(pad);

    // Dark steel frame posts.
    const postGeo = tracker.geo(new THREE.BoxGeometry(0.1, 2.45, 0.1));
    for (const sx of [-1.7, 0, 1.7]) {
      const post = new THREE.Mesh(postGeo, shelterFrameMat);
      post.position.set(sx, 1.28, -0.78);
      post.castShadow = true;
      shelter.add(post);
    }

    // Cantilevered dark roof.
    const roof = new THREE.Mesh(
      tracker.geo(new THREE.BoxGeometry(4.0, 0.14, 1.85)),
      shelterFrameMat,
    );
    roof.position.set(0, 2.52, -0.05);
    roof.castShadow = true;
    shelter.add(roof);

    // Translucent glass back and side panels.
    const backGlass = new THREE.Mesh(
      tracker.geo(new THREE.BoxGeometry(3.4, 2.05, 0.04)),
      shelterGlassMat,
    );
    backGlass.position.set(0, 1.22, -0.78);
    shelter.add(backGlass);

    for (const sx of [-1.7, 1.7]) {
      const sideGlass = new THREE.Mesh(
        tracker.geo(new THREE.BoxGeometry(0.04, 2.05, 1.25)),
        shelterGlassMat,
      );
      sideGlass.position.set(sx, 1.22, -0.15);
      shelter.add(sideGlass);
    }

    // Simple timber bench.
    const bench = new THREE.Mesh(
      tracker.geo(new THREE.BoxGeometry(2.4, 0.1, 0.45)),
      benchWoodMat,
    );
    bench.position.set(0, 0.56, -0.42);
    shelter.add(bench);

    // Authentic yellow/blue Swedish bus stop flag sign ("BUSS H").
    const flagPole = new THREE.Mesh(
      tracker.geo(new THREE.CylinderGeometry(0.04, 0.05, 2.85, 8)),
      signs.postMat,
    );
    flagPole.position.set(2.05, 1.425, 0.65);
    flagPole.castShadow = true;
    shelter.add(flagPole);

    const flag = new THREE.Mesh(
      tracker.geo(new THREE.BoxGeometry(0.46, 0.46, 0.04)),
      signs.busFlagMat,
    );
    flag.position.set(2.05, 2.65, 0.65);
    shelter.add(flag);

    group.add(shelter);
  };

  layout.obstacles.forEach((obstacle, idx) => {
    if (obstacle.kind === OBSTACLE_ROUNDABOUT_ISLAND) {
      // Visual central roundabout island is already built above to match collider.
      return;
    }
    if (obstacle.kind === 2) {
      addSwedishBuilding(obstacle, idx);
    } else if (obstacle.kind === 3) {
      addBusStopShelter(obstacle);
    } else {
      addNordicTree(obstacle, idx);
    }
  });

  // ---- Realistic dark timber Nordic perimeter fence & distant conifer treeline ----
  const postCount = 84;
  const fenceRadius = worldRadius;
  const fencePostMat = tracker.mat(new THREE.MeshStandardMaterial({ color: 0x5c4a38, roughness: 0.92 }));
  const fencePostGeo = tracker.geo(new THREE.BoxGeometry(0.26, 1.45, 0.26));
  const railLength = (2 * Math.PI * fenceRadius) / postCount;
  const fenceRailGeo = tracker.geo(new THREE.BoxGeometry(0.1, 0.16, railLength * 1.03));

  const posts = new THREE.InstancedMesh(fencePostGeo, fencePostMat, postCount);
  const topRails = new THREE.InstancedMesh(fenceRailGeo, fencePostMat, postCount);
  const lowRails = new THREE.InstancedMesh(fenceRailGeo, fencePostMat, postCount);

  const treelineConeGeo = tracker.geo(new THREE.ConeGeometry(4.6, 15.0, 7));
  const treelineMat = tracker.mat(new THREE.MeshStandardMaterial({ color: 0x263b2a, roughness: 0.96 }));
  const treeline = new THREE.InstancedMesh(treelineConeGeo, treelineMat, postCount);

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

    // Subtle varied distant Scandinavian pine forest wall rooted on the rolling outer hills.
    const forestR = fenceRadius + 10.5 + (i % 3) * 3.5;
    const fx = Math.cos(theta) * forestR;
    const fz = Math.sin(theta) * forestR;
    const fy = terrainHeight(fx, fz);
    const hScale = 0.8 + (i % 4) * 0.18;
    dummy.position.set(fx, fy + 6.2 * hScale - 1.2, fz);
    dummy.rotation.set(0, theta * 1.7, 0);
    dummy.scale.set(0.9 + (i % 3) * 0.18, hScale, 0.9 + (i % 3) * 0.18);
    dummy.updateMatrix();
    treeline.setMatrixAt(i, dummy.matrix);
  }
  posts.instanceMatrix.needsUpdate = true;
  topRails.instanceMatrix.needsUpdate = true;
  lowRails.instanceMatrix.needsUpdate = true;
  treeline.instanceMatrix.needsUpdate = true;
  group.add(posts, topRails, lowRails, treeline);

  return {
    group,
    sunLight,
    update(dtSecs: number, focusX: number, focusZ: number, trafficTimeSecs?: number): void {
      const safeDt = Number.isFinite(dtSecs) && dtSecs > 0 ? Math.min(dtSecs, 0.5) : 0;
      cloudsGroup.rotation.y += safeDt * 0.0028;
      if (trafficTimeSecs !== undefined && Number.isFinite(trafficTimeSecs)) {
        trafficLights.setCycleTime(trafficTimeSecs);
      } else {
        trafficLights.update(safeDt);
      }

      // Follow the car (and terrain elevation) with the shadow frustum so shadows stay crisp across hills.
      const fx = Number.isFinite(focusX) ? focusX : 0;
      const fz = Number.isFinite(focusZ) ? focusZ : 0;
      const fy = terrainHeight(fx, fz);
      sunLight.position.set(fx + 60, fy + 72, fz + 42);
      sunLight.target.position.set(fx, fy, fz);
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
