import * as THREE from "three";
import { GLTFLoader, type GLTF } from "three/examples/jsm/loaders/GLTFLoader.js";
import { DRIVER_SEAT_OFFSET_X } from "../../core/camera";
import { grassBumpOffset, terrainOrientation } from "../../core/terrain";
import type { DriveSnapshot } from "../../types/drive";
import { createContactShadowMaterial, createContactShadowTexture } from "./textures";
import { createVolvoDashboard } from "./volvo-dashboard";

export interface CarMeshRig {
  readonly group: THREE.Group;
  update(snapshot: DriveSnapshot): void;
  dispose(): void;
}

export interface CarMeshOptions {
  readonly modelUrl?: string;
}

export const VOLVO_V70_MODEL_URL = "/models/volvo_v70.glb";
export const VOLVO_V70_TARGET_LENGTH_M = 4.75;

const VOLVO_DEFAULT_PAINT_COLOR = 0x0e1014;
const CONTACT_SHADOW_WIDTH_M = 2.3;
const CONTACT_SHADOW_LENGTH_M = 5.4;

/** Deep wet-look black metallic paint: flaked metallic base coat under a glossy clear lacquer. */
function createVolvoPaintMaterial(name = "volvo_paint"): THREE.MeshPhysicalMaterial {
  const mat = new THREE.MeshPhysicalMaterial({
    name,
    color: VOLVO_DEFAULT_PAINT_COLOR,
    metalness: 0.6,
    roughness: 0.3,
    clearcoat: 1.0,
    clearcoatRoughness: 0.08,
    envMapIntensity: 1.35,
  });
  return mat;
}

/** Darkly tinted automotive glass with crisp specular reflections. */
function createVolvoGlassMaterial(name: string, opacity: number): THREE.MeshPhysicalMaterial {
  return new THREE.MeshPhysicalMaterial({
    name,
    color: 0x0b1218,
    metalness: 0.0,
    // No clearcoat lobe and a lowered specular level: otherwise the direct-sun glint is so bright that
    // bloom smears it into a large white blob across the tailgate glass.
    roughness: 0.05,
    transparent: true,
    opacity,
    depthWrite: false,
    specularIntensity: 0.45,
    envMapIntensity: 1.6,
  });
}
const MAX_ROAD_WHEEL_STEER_RAD = 0.75;

const WHEEL_NODE_PATTERN = /^wheel_lfchild\d*$/;
const WHEEL_PART_EXCLUSIONS = ["og_rim", "tyre", "og_volvo"] as const;

interface WheelRig {
  readonly root: THREE.Group;
  readonly steerPivot: THREE.Group;
  readonly spinPivot: THREE.Group;
  readonly isFront: boolean;
}

interface LightOverlaySpec {
  readonly kind: "brake" | "reverse" | "headlight" | "taillight";
  readonly center: THREE.Vector3;
  readonly size: THREE.Vector3;
  readonly zOffset: number;
  readonly tiltX: number;
}

function clamp(value: number, min: number, max: number): number {
  if (value < min) {
    return min;
  }
  if (value > max) {
    return max;
  }
  return value;
}

function finiteOrZero(value: number): number {
  return Number.isFinite(value) ? value : 0;
}

function normalizeNodeName(name: string): string {
  return name.toLowerCase().replace(/[^a-z0-9_]/g, "");
}

function isMaterialTransparent(material: THREE.Material | THREE.Material[]): boolean {
  const list = Array.isArray(material) ? material : [material];
  return list.some((mat) => mat.transparent || mat.opacity < 0.99);
}

function disposeObjectTree(root: THREE.Object3D): void {
  const geometries = new Set<THREE.BufferGeometry>();
  const materials = new Set<THREE.Material>();
  const textures = new Set<THREE.Texture>();

  root.traverse((obj) => {
    if (obj instanceof THREE.Mesh) {
      if (obj.geometry) {
        geometries.add(obj.geometry);
      }
      const matList = Array.isArray(obj.material) ? obj.material : [obj.material];
      for (const mat of matList) {
        if (!mat) {
          continue;
        }
        materials.add(mat);
        const record = mat as unknown as Record<string, unknown>;
        for (const value of Object.values(record)) {
          if (value instanceof THREE.Texture) {
            textures.add(value);
          }
        }
      }
    }
  });

  for (const tex of textures) {
    tex.dispose();
  }
  for (const mat of materials) {
    mat.dispose();
  }
  for (const geo of geometries) {
    geo.dispose();
  }
}

function findWheelContainerNodes(root: THREE.Object3D): THREE.Object3D[] {
  const found: THREE.Object3D[] = [];
  root.traverse((obj) => {
    if (obj instanceof THREE.Mesh) {
      return;
    }
    const normalized = normalizeNodeName(obj.name);
    if (!WHEEL_NODE_PATTERN.test(normalized)) {
      return;
    }
    if (WHEEL_PART_EXCLUSIONS.some((part) => normalized.includes(part))) {
      return;
    }
    found.push(obj);
  });
  return found;
}

function computeWheelCenterAndBounds(wheelNode: THREE.Object3D): THREE.Box3 {
  const tireBox = new THREE.Box3();
  wheelNode.traverse((child) => {
    if (child instanceof THREE.Mesh && normalizeNodeName(child.name).includes("tyre")) {
      const meshBox = new THREE.Box3().setFromObject(child);
      tireBox.union(meshBox);
    }
  });
  if (!tireBox.isEmpty()) {
    return tireBox;
  }
  return new THREE.Box3().setFromObject(wheelNode);
}

/**
 * GLTFLoader names runtime meshes after the glTF node (e.g. "Object_64"), while
 * semantic labels ("brakelight_l_...") live on the glTF mesh definition. Map them
 * safely so light overlays land pixel-perfectly on the Volvo V70 lamps.
 */
function buildNodeToMeshNameMap(gltf: GLTF): Map<string, string> {
  const map = new Map<string, string>();
  const json: unknown = gltf.parser?.json;
  if (!json || typeof json !== "object") {
    return map;
  }
  const nodesRaw = (json as { nodes?: unknown }).nodes;
  const meshesRaw = (json as { meshes?: unknown }).meshes;
  if (!Array.isArray(nodesRaw) || !Array.isArray(meshesRaw)) {
    return map;
  }

  for (const node of nodesRaw) {
    if (!node || typeof node !== "object") {
      continue;
    }
    const nodeName = (node as { name?: unknown }).name;
    const meshIndex = (node as { mesh?: unknown }).mesh;
    if (typeof nodeName !== "string" || typeof meshIndex !== "number") {
      continue;
    }
    const meshEntry: unknown = meshesRaw[meshIndex];
    if (!meshEntry || typeof meshEntry !== "object") {
      continue;
    }
    const meshName = (meshEntry as { name?: unknown }).name;
    if (typeof meshName === "string") {
      map.set(nodeName, meshName);
    }
  }
  return map;
}

function extractLightOverlaySpecs(gltf: GLTF, root: THREE.Object3D): LightOverlaySpec[] {
  const nodeToMesh = buildNodeToMeshNameMap(gltf);
  const specs: LightOverlaySpec[] = [];
  const matchers: ReadonlyArray<{
    readonly prefix: string;
    readonly kind: LightOverlaySpec["kind"];
    readonly zOffset: number;
    readonly tiltX: number;
  }> = [
    { prefix: "brakelight_l_", kind: "brake", zOffset: 0.032, tiltX: -0.38 },
    { prefix: "brakelight_r_", kind: "brake", zOffset: 0.032, tiltX: -0.38 },
    { prefix: "brakelight_m_", kind: "brake", zOffset: 0.028, tiltX: 0 },
    { prefix: "taillight_l_", kind: "taillight", zOffset: 0.024, tiltX: 0 },
    { prefix: "taillight_r_", kind: "taillight", zOffset: 0.024, tiltX: 0 },
    { prefix: "reversinglight_l_", kind: "reverse", zOffset: 0.026, tiltX: 0 },
    { prefix: "reversinglight_r_", kind: "reverse", zOffset: 0.026, tiltX: 0 },
    { prefix: "headlight_l_", kind: "headlight", zOffset: -0.028, tiltX: 0 },
    { prefix: "headlight_r_", kind: "headlight", zOffset: -0.028, tiltX: 0 },
  ];

  root.traverse((obj) => {
    if (!(obj instanceof THREE.Mesh)) {
      return;
    }
    const semanticName = nodeToMesh.get(obj.name) ?? obj.name;
    const normalized = normalizeNodeName(semanticName);
    const matcher = matchers.find((m) => normalized.startsWith(m.prefix));
    if (!matcher) {
      return;
    }
    const box = new THREE.Box3().setFromObject(obj);
    if (box.isEmpty()) {
      return;
    }
    const center = box.getCenter(new THREE.Vector3());
    const size = box.getSize(new THREE.Vector3());
    specs.push({
      kind: matcher.kind,
      center,
      size,
      zOffset: matcher.zOffset,
      tiltX: matcher.tiltX,
    });
  });

  return specs;
}

function tuneVolvoMaterials(root: THREE.Object3D): THREE.Color | null {
  let detectedPaintColor: THREE.Color | null = null;
  const visited = new Set<THREE.Material>();
  // Original GLB material -> upgraded physical replacement (paint & glass).
  const replacements = new Map<THREE.Material, THREE.Material>();

  const upgrade = (mat: THREE.MeshStandardMaterial): THREE.Material | null => {
    const name = mat.name.toLowerCase();
    if (name.includes("smallspecmap")) {
      // Deep glossy metallic black Volvo V70 body paint with clearcoat lacquer.
      const paint = createVolvoPaintMaterial(mat.name);
      paint.map = mat.map;
      paint.normalMap = mat.normalMap;
      paint.aoMap = mat.aoMap;
      detectedPaintColor = paint.color.clone();
      return paint;
    }
    if (mat.transparent && (name.includes("windows") || name.includes("og_glass"))) {
      return createVolvoGlassMaterial(mat.name, name.includes("windows") ? 0.62 : 0.32);
    }
    return null;
  };

  root.traverse((obj) => {
    if (!(obj instanceof THREE.Mesh)) {
      return;
    }
    const hasTransparent = isMaterialTransparent(obj.material);
    obj.castShadow = !hasTransparent;
    obj.receiveShadow = true;

    const matList: THREE.Material[] = Array.isArray(obj.material) ? obj.material : [obj.material];
    const nextList = matList.map((mat) => {
      const existing = replacements.get(mat);
      if (existing) {
        return existing;
      }
      if (!(mat instanceof THREE.MeshStandardMaterial)) {
        return mat;
      }
      if (!visited.has(mat)) {
        visited.add(mat);
        const upgraded = upgrade(mat);
        if (upgraded) {
          replacements.set(mat, upgraded);
          return upgraded;
        }
        const name = mat.name.toLowerCase();
        if (name.includes("og_rim")) {
          // Polished alloy rims.
          mat.color.setHex(0xb8bec6);
          mat.metalness = 0.9;
          mat.roughness = 0.22;
          mat.envMapIntensity = 1.4;
        } else if (name.includes("detail2")) {
          // Bright chrome trim strips.
          mat.metalness = 0.95;
          mat.roughness = 0.12;
          mat.envMapIntensity = 1.4;
        } else if (name.includes("og_glass")) {
          // Opaque dark glass-like trim (headlamp internals, pillar blackout).
          mat.roughness = 0.12;
          mat.metalness = 0.3;
          mat.envMapIntensity = 1.3;
        } else if (name.includes("tyrewallblack")) {
          mat.roughness = 0.92;
          mat.metalness = 0.0;
        } else if (name.includes("og_brakes")) {
          mat.color.setHex(0x2a2c30);
          mat.metalness = 0.6;
          mat.roughness = 0.45;
        }
      }
      return mat;
    });
    obj.material = Array.isArray(obj.material) ? nextList : (nextList[0] ?? obj.material);
  });

  for (const old of replacements.keys()) {
    old.dispose();
  }

  return detectedPaintColor;
}

function createProceduralWheelAssembly(
  radius: number,
  width: number,
  isFront: boolean,
  tireMat: THREE.Material,
  rimMat: THREE.Material,
  caliperMat: THREE.Material,
  hubMat: THREE.Material,
  geometries: THREE.BufferGeometry[],
): WheelRig {
  const root = new THREE.Group();
  const steerPivot = new THREE.Group();
  const spinPivot = new THREE.Group();
  root.add(steerPivot);
  steerPivot.add(spinPivot);

  const tireGeo = new THREE.CylinderGeometry(radius, radius, width, 24);
  tireGeo.rotateZ(Math.PI / 2);
  geometries.push(tireGeo);
  const tire = new THREE.Mesh(tireGeo, tireMat);
  tire.castShadow = true;
  tire.receiveShadow = true;
  spinPivot.add(tire);

  const rimGeo = new THREE.CylinderGeometry(radius * 0.62, radius * 0.62, width + 0.015, 20);
  rimGeo.rotateZ(Math.PI / 2);
  geometries.push(rimGeo);
  const rim = new THREE.Mesh(rimGeo, rimMat);
  spinPivot.add(rim);

  const spokeGeo = new THREE.BoxGeometry(width + 0.025, radius * 1.12, 0.055);
  geometries.push(spokeGeo);
  for (let i = 0; i < 5; i += 1) {
    const spoke = new THREE.Mesh(spokeGeo, rimMat);
    spoke.rotation.x = (i * Math.PI) / 5;
    spinPivot.add(spoke);
  }

  const hubGeo = new THREE.CylinderGeometry(radius * 0.18, radius * 0.18, width + 0.035, 16);
  hubGeo.rotateZ(Math.PI / 2);
  geometries.push(hubGeo);
  const hub = new THREE.Mesh(hubGeo, hubMat);
  spinPivot.add(hub);

  if (isFront) {
    const caliperGeo = new THREE.BoxGeometry(width * 0.6, radius * 0.4, radius * 0.25);
    geometries.push(caliperGeo);
    const caliper = new THREE.Mesh(caliperGeo, caliperMat);
    caliper.position.set(0, 0.04, radius * 0.42);
    steerPivot.add(caliper);
  }

  return { root, steerPivot, spinPivot, isFront };
}

function buildNormalizedVolvoRig(
  gltf: GLTF,
  brakeLightMat: THREE.Material,
  tailLightMat: THREE.Material,
  reverseLightMat: THREE.Material,
  headlightMat: THREE.Material,
  overlayGeometries: THREE.BufferGeometry[],
): {
  readonly root: THREE.Group;
  readonly wheels: readonly WheelRig[];
  readonly brakeOverlays: readonly THREE.Mesh[];
  readonly paintColor: THREE.Color | null;
} {
  // Build while detached at origin so all local/world normalization math is exact.
  const glbRoot = new THREE.Group();
  const modelRoot = new THREE.Group();
  const sceneRoot = gltf.scene;

  // GLB front faces +Z with driver side at +X; rotate 180° around Y so front faces -Z
  // and left-hand driver side aligns with DRIVER_SEAT_OFFSET_X (-0.35).
  sceneRoot.rotation.y = Math.PI;
  modelRoot.add(sceneRoot);
  glbRoot.add(modelRoot);
  glbRoot.updateMatrixWorld(true);

  const paintColor = tuneVolvoMaterials(sceneRoot);

  const wheelNodes = findWheelContainerNodes(sceneRoot);
  const rawBodyBox = new THREE.Box3().setFromObject(modelRoot);
  const rawSize = rawBodyBox.getSize(new THREE.Vector3());
  const rawCenter = rawBodyBox.getCenter(new THREE.Vector3());

  let groundY = rawBodyBox.min.y;
  if (wheelNodes.length > 0) {
    const wheelUnion = new THREE.Box3();
    for (const node of wheelNodes) {
      wheelUnion.union(computeWheelCenterAndBounds(node));
    }
    if (!wheelUnion.isEmpty()) {
      groundY = wheelUnion.min.y;
    }
  }

  const rawLength = rawSize.z > 0.01 ? rawSize.z : Math.max(rawSize.x, rawSize.y, 1);
  const scaleFactor = VOLVO_V70_TARGET_LENGTH_M / rawLength;

  modelRoot.scale.setScalar(scaleFactor);
  modelRoot.position.set(
    -rawCenter.x * scaleFactor,
    -groundY * scaleFactor,
    -rawCenter.z * scaleFactor,
  );
  glbRoot.updateMatrixWorld(true);

  // Wire each wheel node under dedicated car-axis-aligned steer/spin pivots.
  const wheels: WheelRig[] = [];
  for (const wheelNode of wheelNodes) {
    const wheelBox = computeWheelCenterAndBounds(wheelNode);
    if (wheelBox.isEmpty()) {
      continue;
    }
    const center = wheelBox.getCenter(new THREE.Vector3());
    const isFront = center.z < 0;

    const root = new THREE.Group();
    root.position.copy(center);
    const steerPivot = new THREE.Group();
    const spinPivot = new THREE.Group();
    root.add(steerPivot);
    steerPivot.add(spinPivot);
    glbRoot.add(root);
    glbRoot.updateMatrixWorld(true);

    spinPivot.attach(wheelNode);
    wheels.push({ root, steerPivot, spinPivot, isFront });
  }

  // Place crisp glowing light overlays directly from the normalized GLB light mesh bounds.
  const brakeOverlays: THREE.Mesh[] = [];
  const lightSpecs = extractLightOverlaySpecs(gltf, sceneRoot);
  for (const spec of lightSpecs) {
    const width = Math.max(0.06, spec.size.x * 0.92);
    const height = Math.max(0.028, spec.size.y * 0.9);
    const depth = 0.036;
    const geo = new THREE.BoxGeometry(width, height, depth);
    overlayGeometries.push(geo);

    const material =
      spec.kind === "brake"
        ? brakeLightMat
        : spec.kind === "taillight"
          ? tailLightMat
          : spec.kind === "reverse"
            ? reverseLightMat
            : headlightMat;

    const overlay = new THREE.Mesh(geo, material);
    overlay.position.set(spec.center.x, spec.center.y, spec.center.z + spec.zOffset);
    overlay.rotation.x = spec.tiltX;
    if (spec.kind === "brake") {
      overlay.visible = false;
      brakeOverlays.push(overlay);
    }
    glbRoot.add(overlay);
  }

  return { root: glbRoot, wheels, brakeOverlays, paintColor };
}

export function createCarMesh(options: CarMeshOptions = {}): CarMeshRig {
  const modelUrl = options.modelUrl ?? VOLVO_V70_MODEL_URL;
  const geometries: THREE.BufferGeometry[] = [];
  const materials: THREE.Material[] = [];

  const trackGeo = <T extends THREE.BufferGeometry>(geo: T): T => {
    geometries.push(geo);
    return geo;
  };
  const trackMat = <T extends THREE.Material>(mat: T): T => {
    materials.push(mat);
    return mat;
  };

  // Materials — deep glossy metallic black Volvo V70 palette matching the GLB.
  const bodyPaint = trackMat(createVolvoPaintMaterial("volvo_body_paint"));
  const cockpitHoodPaint = trackMat(createVolvoPaintMaterial("volvo_hood_paint"));
  const darkTrim = trackMat(
    new THREE.MeshStandardMaterial({
      color: 0x20242c,
      roughness: 0.72,
      metalness: 0.15,
    }),
  );
  const seatLeather = trackMat(
    new THREE.MeshStandardMaterial({
      color: 0x3a3732,
      roughness: 0.78,
      metalness: 0.04,
    }),
  );
  const chromeMat = trackMat(
    new THREE.MeshStandardMaterial({
      color: 0xd8dee6,
      roughness: 0.14,
      metalness: 0.95,
      envMapIntensity: 1.3,
    }),
  );
  const glassMat = trackMat(createVolvoGlassMaterial("volvo_fallback_glass", 0.45));
  glassMat.side = THREE.DoubleSide;
  const tireMat = trackMat(
    new THREE.MeshStandardMaterial({
      color: 0x1e2024,
      roughness: 0.9,
      metalness: 0.05,
    }),
  );
  const headlightMat = trackMat(
    new THREE.MeshStandardMaterial({
      color: 0xfffce0,
      emissive: 0xfff3b0,
      emissiveIntensity: 1.5,
      roughness: 0.15,
    }),
  );
  const brakeLightMat = trackMat(
    new THREE.MeshStandardMaterial({
      color: 0xc80f18,
      emissive: 0xff1a24,
      emissiveIntensity: 0.5,
      roughness: 0.2,
    }),
  );
  const tailLightMat = trackMat(
    new THREE.MeshStandardMaterial({
      color: 0xb01018,
      emissive: 0xff2424,
      emissiveIntensity: 0.75,
      roughness: 0.2,
    }),
  );
  const reverseLightMat = trackMat(
    new THREE.MeshStandardMaterial({
      color: 0xeef5ff,
      emissive: 0xffffff,
      emissiveIntensity: 0.08,
      roughness: 0.2,
    }),
  );

  const group = new THREE.Group();
  group.rotation.order = "YXZ";

  // ---- Soft ground contact / ambient-occlusion shadow so the car sits firmly on the asphalt ----
  const contactShadowTex = createContactShadowTexture();
  const contactShadowMat = trackMat(createContactShadowMaterial(contactShadowTex, 0.8));
  const contactShadowGeo = trackGeo(
    new THREE.PlaneGeometry(CONTACT_SHADOW_WIDTH_M, CONTACT_SHADOW_LENGTH_M),
  );
  contactShadowGeo.rotateX(-Math.PI / 2);
  const contactShadow = new THREE.Mesh(contactShadowGeo, contactShadowMat);
  contactShadow.position.set(0, 0.02, 0);
  contactShadow.renderOrder = -1;
  contactShadow.receiveShadow = false;
  contactShadow.castShadow = false;
  group.add(contactShadow);

  // ---- Volvo-matched hood & front fenders (shown in cockpit mode and fallback 3rd-person) ----
  const cockpitHoodGroup = new THREE.Group();
  group.add(cockpitHoodGroup);

  const hood = new THREE.Mesh(trackGeo(new THREE.BoxGeometry(1.74, 0.2, 1.48)), cockpitHoodPaint);
  hood.position.set(0, 0.72, -1.42);
  hood.rotation.x = -0.09;
  hood.castShadow = true;
  hood.receiveShadow = true;
  cockpitHoodGroup.add(hood);

  // Subtle sculpted Volvo V70 twin hood ridges for crisp forward spatial cue.
  const hoodRidgeGeo = trackGeo(new THREE.BoxGeometry(0.055, 0.024, 1.38));
  for (const side of [-1, 1]) {
    const ridge = new THREE.Mesh(hoodRidgeGeo, cockpitHoodPaint);
    ridge.position.set(side * 0.44, 0.822, -1.41);
    ridge.rotation.x = -0.09;
    ridge.rotation.y = side * -0.05;
    cockpitHoodGroup.add(ridge);
  }

  // Front nose & Volvo grille edge.
  const nose = new THREE.Mesh(trackGeo(new THREE.BoxGeometry(1.86, 0.28, 0.34)), cockpitHoodPaint);
  nose.position.set(0, 0.56, -2.14);
  nose.castShadow = true;
  cockpitHoodGroup.add(nose);

  const frontFenderGeo = trackGeo(new THREE.BoxGeometry(0.32, 0.24, 1.34));
  for (const side of [-1, 1]) {
    const frontFender = new THREE.Mesh(frontFenderGeo, cockpitHoodPaint);
    frontFender.position.set(side * 0.82, 0.74, -1.36);
    frontFender.rotation.x = -0.06;
    frontFender.castShadow = true;
    frontFender.receiveShadow = true;
    cockpitHoodGroup.add(frontFender);

    // Side mirrors.
    const mirrorStem = new THREE.Mesh(
      trackGeo(new THREE.BoxGeometry(0.14, 0.05, 0.06)),
      cockpitHoodPaint,
    );
    mirrorStem.position.set(side * 0.96, 0.96, -0.62);
    cockpitHoodGroup.add(mirrorStem);
    const mirrorCap = new THREE.Mesh(
      trackGeo(new THREE.BoxGeometry(0.16, 0.11, 0.12)),
      cockpitHoodPaint,
    );
    mirrorCap.position.set(side * 1.05, 0.99, -0.62);
    cockpitHoodGroup.add(mirrorCap);
  }

  // ---- Authentic 2008 Volvo V70 3D interior dashboard & steering wheel ----
  const volvoDashboard = createVolvoDashboard({ bodyPaintMaterial: bodyPaint });
  group.add(volvoDashboard.group);

  // ---- Fallback procedural Volvo V70 estate exterior (visible until GLB finishes loading) ----
  const fallbackExteriorGroup = new THREE.Group();
  group.add(fallbackExteriorGroup);

  const chassis = new THREE.Mesh(trackGeo(new THREE.BoxGeometry(1.9, 0.36, 4.55)), bodyPaint);
  chassis.position.set(0, 0.44, 0.0);
  chassis.castShadow = true;
  chassis.receiveShadow = true;
  fallbackExteriorGroup.add(chassis);

  const underbody = new THREE.Mesh(trackGeo(new THREE.BoxGeometry(1.96, 0.14, 4.4)), darkTrim);
  underbody.position.set(0, 0.25, 0.0);
  underbody.castShadow = true;
  fallbackExteriorGroup.add(underbody);

  const doorGeo = trackGeo(new THREE.BoxGeometry(0.16, 0.44, 2.0));
  for (const side of [-1, 1]) {
    const door = new THREE.Mesh(doorGeo, bodyPaint);
    door.position.set(side * 0.88, 0.72, 0.25);
    door.castShadow = true;
    fallbackExteriorGroup.add(door);

    const headlight = new THREE.Mesh(
      trackGeo(new THREE.BoxGeometry(0.32, 0.12, 0.1)),
      headlightMat,
    );
    headlight.position.set(side * 0.64, 0.66, -2.26);
    fallbackExteriorGroup.add(headlight);
  }

  const grille = new THREE.Mesh(trackGeo(new THREE.BoxGeometry(0.84, 0.2, 0.08)), darkTrim);
  grille.position.set(0, 0.56, -2.31);
  fallbackExteriorGroup.add(grille);

  const rearCargo = new THREE.Mesh(trackGeo(new THREE.BoxGeometry(1.9, 0.44, 1.56)), bodyPaint);
  rearCargo.position.set(0, 0.76, 1.48);
  rearCargo.castShadow = true;
  rearCargo.receiveShadow = true;
  fallbackExteriorGroup.add(rearCargo);

  const wagonRoof = new THREE.Mesh(trackGeo(new THREE.BoxGeometry(1.62, 0.1, 2.58)), bodyPaint);
  wagonRoof.position.set(0, 1.44, 0.92);
  wagonRoof.castShadow = true;
  fallbackExteriorGroup.add(wagonRoof);

  const pillarGeo = trackGeo(new THREE.BoxGeometry(0.14, 0.58, 0.18));
  for (const side of [-1, 1]) {
    const dPillar = new THREE.Mesh(pillarGeo, bodyPaint);
    dPillar.position.set(side * 0.74, 1.18, 2.15);
    dPillar.castShadow = true;
    fallbackExteriorGroup.add(dPillar);

    const brakePillar = new THREE.Mesh(
      trackGeo(new THREE.BoxGeometry(0.12, 0.42, 0.08)),
      brakeLightMat,
    );
    brakePillar.position.set(side * 0.76, 1.14, 2.27);
    fallbackExteriorGroup.add(brakePillar);

    const reverseLamp = new THREE.Mesh(
      trackGeo(new THREE.BoxGeometry(0.14, 0.1, 0.06)),
      reverseLightMat,
    );
    reverseLamp.position.set(side * 0.62, 0.9, 2.28);
    fallbackExteriorGroup.add(reverseLamp);
  }

  const windshieldGlass = new THREE.Mesh(trackGeo(new THREE.PlaneGeometry(1.52, 0.74)), glassMat);
  windshieldGlass.position.set(0, 1.22, -0.58);
  windshieldGlass.rotation.x = 0.52;
  fallbackExteriorGroup.add(windshieldGlass);

  for (const x of [DRIVER_SEAT_OFFSET_X, -DRIVER_SEAT_OFFSET_X]) {
    const seatBack = new THREE.Mesh(trackGeo(new THREE.BoxGeometry(0.5, 0.62, 0.14)), seatLeather);
    seatBack.position.set(x, 0.88, 0.25);
    seatBack.rotation.x = 0.18;
    fallbackExteriorGroup.add(seatBack);
  }

  // Fallback spinning/steering wheels.
  const wheelRadius = 0.34;
  const wheelWidth = 0.24;
  const fallbackWheels: WheelRig[] = [];
  const wheelPositions: ReadonlyArray<{
    readonly x: number;
    readonly z: number;
    readonly isFront: boolean;
  }> = [
    { x: -0.82, z: -1.42, isFront: true },
    { x: 0.82, z: -1.42, isFront: true },
    { x: -0.82, z: 1.35, isFront: false },
    { x: 0.82, z: 1.35, isFront: false },
  ];
  for (const pos of wheelPositions) {
    const wheel = createProceduralWheelAssembly(
      wheelRadius,
      wheelWidth,
      pos.isFront,
      tireMat,
      chromeMat,
      darkTrim,
      chromeMat,
      geometries,
    );
    wheel.root.position.set(pos.x, wheelRadius, pos.z);
    fallbackExteriorGroup.add(wheel.root);
    fallbackWheels.push(wheel);
  }

  // ---- Async Volvo V70 GLB loading state ----
  let glbRoot: THREE.Group | null = null;
  let glbWheels: readonly WheelRig[] = [];
  let glbBrakeOverlays: readonly THREE.Mesh[] = [];
  let disposed = false;
  let lastSnapshot: DriveSnapshot | null = null;

  const applySnapshot = (snapshot: DriveSnapshot): void => {
    const x = finiteOrZero(snapshot.x);
    const z = finiteOrZero(snapshot.z);
    const heading = finiteOrZero(snapshot.headingRad);
    const steerRad = finiteOrZero(snapshot.steeringAngleRad);
    const spinRad = finiteOrZero(snapshot.wheelSpinRad);
    const speedMps = finiteOrZero(snapshot.speedMps);
    const brake = finiteOrZero(snapshot.brake);

    const orient = terrainOrientation(x, z, heading);
    const bump = grassBumpOffset(x, z, speedMps, spinRad);
    group.position.set(x, orient.y + bump.yOffset, z);
    group.rotation.set(
      orient.pitchRad + bump.pitchOffset,
      -heading,
      orient.rollRad + bump.rollOffset,
    );
    contactShadow.position.y = 0.02 - bump.yOffset;

    const isCockpit = snapshot.cameraMode === "cockpit";
    const hasGlb = glbRoot !== null;

    if (glbRoot) {
      glbRoot.visible = !isCockpit;
    }
    // Keep cockpit view 100% unobstructed with our Volvo-matched hood & authentic 2008 V70 dash.
    fallbackExteriorGroup.visible = !isCockpit && !hasGlb;
    cockpitHoodGroup.visible = isCockpit || !hasGlb;
    volvoDashboard.group.visible = isCockpit || !hasGlb;
    contactShadow.visible = !isCockpit;

    const roadSteer = clamp(steerRad, -MAX_ROAD_WHEEL_STEER_RAD, MAX_ROAD_WHEEL_STEER_RAD);
    const activeWheels = hasGlb ? glbWheels : fallbackWheels;
    for (const wheel of activeWheels) {
      // Negative X rotation rolls forward toward -Z.
      wheel.spinPivot.rotation.x = -spinRad;
      if (wheel.isFront) {
        // Positive steering = turn right = negative Y rotation.
        wheel.steerPivot.rotation.y = -roadSteer;
      }
    }

    volvoDashboard.update(snapshot);

    // Rear brake, tail & reverse lights (shared by GLB overlays and fallback car).
    const isBraking = brake > 0.05;
    const isReversing = snapshot.gear === "reverse";
    for (const overlay of glbBrakeOverlays) {
      overlay.visible = isBraking;
    }
    brakeLightMat.emissiveIntensity = isBraking ? 3.6 : 0.5;
    tailLightMat.emissiveIntensity = isBraking ? 2.4 : 0.75;
    reverseLightMat.emissiveIntensity = isReversing ? 3.2 : 0.08;
  };

  const loader = new GLTFLoader();
  loader.load(
    modelUrl,
    (gltf) => {
      if (disposed) {
        disposeObjectTree(gltf.scene);
        return;
      }
      const built = buildNormalizedVolvoRig(
        gltf,
        brakeLightMat,
        tailLightMat,
        reverseLightMat,
        headlightMat,
        geometries,
      );
      if (built.paintColor) {
        bodyPaint.color.copy(built.paintColor);
        cockpitHoodPaint.color.copy(built.paintColor);
      }
      glbRoot = built.root;
      glbWheels = built.wheels;
      glbBrakeOverlays = built.brakeOverlays;
      // Default hidden until third-person mode is active; applySnapshot updates immediately.
      glbRoot.visible = lastSnapshot ? lastSnapshot.cameraMode !== "cockpit" : false;
      group.add(glbRoot);

      if (lastSnapshot) {
        applySnapshot(lastSnapshot);
      }
    },
    undefined,
    (error) => {
      if (!disposed) {
        console.warn(`Failed to load Volvo V70 model from ${modelUrl}; keeping fallback car.`, error);
      }
    },
  );

  return {
    group,
    update(snapshot: DriveSnapshot): void {
      lastSnapshot = snapshot;
      applySnapshot(snapshot);
    },
    dispose(): void {
      disposed = true;
      if (glbRoot) {
        group.remove(glbRoot);
        disposeObjectTree(glbRoot);
        glbRoot = null;
        glbWheels = [];
        glbBrakeOverlays = [];
      }
      volvoDashboard.dispose();
      for (const geo of geometries) {
        geo.dispose();
      }
      for (const mat of materials) {
        mat.dispose();
      }
      contactShadowTex.dispose();
    },
  };
}
