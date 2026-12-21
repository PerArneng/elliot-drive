import * as THREE from "three";
import { mergeGeometries } from "three/examples/jsm/utils/BufferGeometryUtils.js";
import { terrainOrientation } from "../../core/terrain";
import type { TrafficVehicleKind, TrafficVehicleSnapshot } from "../../types/drive";
import { createContactShadowMaterial, createContactShadowTexture } from "./textures";

export interface TrafficFleetMeshRig {
  readonly group: THREE.Group;
  update(traffic: readonly TrafficVehicleSnapshot[] | undefined): void;
  dispose(): void;
}

interface PooledVehicle {
  readonly kind: TrafficVehicleKind;
  readonly colorIndex: number;
  readonly group: THREE.Group;
  readonly wheels: readonly THREE.Group[];
  readonly brakeLightMat: THREE.MeshStandardMaterial;
  readonly brakeGlowMat: THREE.MeshBasicMaterial;
  readonly headlightMat: THREE.MeshStandardMaterial;
  readonly headlightFlashMat: THREE.MeshBasicMaterial;
  readonly ownMaterials: readonly THREE.Material[];
}

// Tail lamps glow steadily (crisp red against the lens housing); brake lamps flare well above the bloom threshold.
const TAIL_LENS_COLOR = 0x7a0e10;
const TAIL_EMISSIVE_INTENSITY = 0.7;
const BRAKE_LENS_COLOR = 0xff3b2f;
const BRAKE_EMISSIVE_INTENSITY = 3.6;
const HEADLIGHT_EMISSIVE_INTENSITY = 1.6;
const HEADLIGHT_HONK_INTENSITY = 5.4;

// Understated real-world Nordic car colors, with per-paint metallic flake and base roughness under a clearcoat.
interface CarPaint {
  readonly color: number;
  readonly metalness: number;
  readonly roughness: number;
}

const CAR_COLORS: readonly CarPaint[] = [
  { color: 0xb6bcc4, metalness: 0.78, roughness: 0.34 }, // Silver metallic
  { color: 0x1f3047, metalness: 0.6, roughness: 0.32 }, // Dark navy metallic
  { color: 0x273d31, metalness: 0.55, roughness: 0.34 }, // Forest green metallic
  { color: 0xe6e8ea, metalness: 0.12, roughness: 0.3 }, // Pearl white (solid)
  { color: 0x4a5058, metalness: 0.7, roughness: 0.33 }, // Slate gray metallic
  { color: 0x5c1d24, metalness: 0.58, roughness: 0.32 }, // Deep burgundy metallic
];

// Realistic Scandinavian freight lorry liveries.
interface LorryLivery {
  readonly cab: number;
  readonly box: number;
  readonly stripe: number;
}

const LORRY_LIVERIES: readonly LorryLivery[] = [
  { cab: 0xe6e8eb, box: 0xebedf0, stripe: 0x1b4e7c }, // Crisp white + Nordic blue
  { cab: 0x1d4b75, box: 0x20527d, stripe: 0xd0d5dc }, // Nordic blue + silver
  { cab: 0x3b424b, box: 0xc2c8cf, stripe: 0x262c33 }, // Silver + slate
];

// Swedish city/regional bus liveries (SL red & Västtrafik Nordic blue).
interface BusLivery {
  readonly body: number;
  readonly stripe: number;
  readonly routeText: string;
}

const BUS_LIVERIES: readonly BusLivery[] = [
  { body: 0xb51f24, stripe: 0xeeece6, routeText: "4  GULLMARSPLAN" }, // Classic SL red
  { body: 0x195b8f, stripe: 0xe4bf2e, routeText: "18  CENTRUM" }, // Västtrafik blue
];

function finiteOrZero(value: number): number {
  return Number.isFinite(value) ? value : 0;
}

function normalizeColorIndex(index: number): number {
  return Number.isFinite(index) ? Math.abs(Math.floor(index)) : 0;
}

function makeCanvasTexture(
  width: number,
  height: number,
  draw: (ctx: CanvasRenderingContext2D, w: number, h: number) => void,
): THREE.CanvasTexture {
  const canvas = document.createElement("canvas");
  canvas.width = width;
  canvas.height = height;
  const ctx = canvas.getContext("2d");
  if (ctx) {
    draw(ctx, width, height);
  }
  const texture = new THREE.CanvasTexture(canvas);
  texture.colorSpace = THREE.SRGBColorSpace;
  texture.anisotropy = 4;
  return texture;
}

function createBusDestinationTexture(text: string): THREE.CanvasTexture {
  return makeCanvasTexture(256, 48, (ctx, w, h) => {
    ctx.fillStyle = "#101214";
    ctx.fillRect(0, 0, w, h);

    ctx.fillStyle = "#ffad24";
    ctx.font = "bold 24px monospace";
    ctx.textAlign = "center";
    ctx.textBaseline = "middle";
    ctx.fillText(text, w / 2, h / 2 + 1);

    // Subtle LED scanline grid so it reads like a real amber dot-matrix display.
    ctx.fillStyle = "rgba(16, 18, 20, 0.35)";
    for (let y = 0; y < h; y += 3) {
      ctx.fillRect(0, y, w, 1);
    }
  });
}

function createSwedishPlateTexture(): THREE.CanvasTexture {
  return makeCanvasTexture(128, 32, (ctx, w, h) => {
    ctx.fillStyle = "#f2f3f0";
    ctx.fillRect(0, 0, w, h);
    ctx.fillStyle = "#0046a3";
    ctx.fillRect(0, 0, 18, h);
    ctx.strokeStyle = "#1e2024";
    ctx.lineWidth = 2;
    ctx.strokeRect(1, 1, w - 2, h - 2);
    ctx.fillStyle = "#181a1e";
    ctx.font = "bold 18px sans-serif";
    ctx.textAlign = "center";
    ctx.textBaseline = "middle";
    ctx.fillText("SE  742", w / 2 + 8, h / 2 + 1);
  });
}

interface SharedResources {
  readonly geos: Set<THREE.BufferGeometry>;
  readonly mats: Set<THREE.Material>;
  readonly texs: Set<THREE.Texture>;
  readonly tireMat: THREE.MeshStandardMaterial;
  readonly rimMat: THREE.MeshPhysicalMaterial;
  readonly wheelWellMat: THREE.MeshStandardMaterial;
  readonly brakeDiscMat: THREE.MeshStandardMaterial;
  readonly glassMat: THREE.MeshPhysicalMaterial;
  readonly trimBlackMat: THREE.MeshStandardMaterial;
  readonly glossBlackMat: THREE.MeshPhysicalMaterial;
  readonly chassisMat: THREE.MeshStandardMaterial;
  readonly chromeMat: THREE.MeshStandardMaterial;
  readonly plateMat: THREE.MeshStandardMaterial;
  readonly markerAmberMat: THREE.MeshStandardMaterial;
  readonly contactShadowMat: THREE.MeshBasicMaterial;
  readonly glowGeo: THREE.PlaneGeometry;
  readonly headlightGlowGeo: THREE.PlaneGeometry;
  readonly plateGeo: THREE.PlaneGeometry;
  readonly busDestGeo: THREE.PlaneGeometry;
  readonly carBodyGeo: THREE.ExtrudeGeometry;
  readonly carCabinGeo: THREE.ExtrudeGeometry;
  readonly contactShadowGeos: Readonly<Record<TrafficVehicleKind, THREE.PlaneGeometry>>;
  readonly boxGeo: (w: number, h: number, d: number) => THREE.BoxGeometry;
  readonly planeGeo: (w: number, h: number) => THREE.PlaneGeometry;
  readonly paint: (key: string, create: () => THREE.Material) => THREE.Material;
  readonly busDestMats: readonly THREE.MeshStandardMaterial[];
  readonly carWheelGeos: WheelGeos;
  readonly lorryWheelGeos: WheelGeos;
  readonly busWheelGeos: WheelGeos;
}

interface WheelGeos {
  /** Lathe-turned tyre with rounded shoulders and sidewalls (axis along X). */
  readonly tire: THREE.BufferGeometry;
  /** Dark recessed rim barrel / wheel well seen between the spokes. */
  readonly well: THREE.CylinderGeometry;
  /** Brake disc peeking through the spokes. */
  readonly disc: THREE.CylinderGeometry;
  /** Merged metallic rim lips, five spokes, centre cap and lug nuts on both faces (one draw call). */
  readonly rimFace: THREE.BufferGeometry;
  readonly radius: number;
  readonly width: number;
}

function track<Base, T extends Base>(set: Set<Base>, item: T): T {
  set.add(item);
  return item;
}

function createTireGeometry(radius: number, width: number): THREE.BufferGeometry {
  const hw = width / 2;
  const profile = [
    new THREE.Vector2(radius * 0.64, -hw),
    new THREE.Vector2(radius * 0.88, -hw),
    new THREE.Vector2(radius * 0.97, -hw * 0.9),
    new THREE.Vector2(radius, -hw * 0.66),
    new THREE.Vector2(radius, hw * 0.66),
    new THREE.Vector2(radius * 0.97, hw * 0.9),
    new THREE.Vector2(radius * 0.88, hw),
    new THREE.Vector2(radius * 0.64, hw),
  ];
  const geo = new THREE.LatheGeometry(profile, 22);
  geo.rotateZ(Math.PI / 2);
  return geo;
}

function createRimFaceGeometry(radius: number, width: number): THREE.BufferGeometry {
  const parts: THREE.BufferGeometry[] = [];
  const spokeCount = 5;
  for (const face of [-1, 1]) {
    const faceX = face * (width / 2 + 0.008);

    const lip = new THREE.TorusGeometry(radius * 0.625, radius * 0.035, 6, 22);
    lip.rotateY(Math.PI / 2);
    lip.translate(faceX, 0, 0);
    parts.push(lip);

    for (let i = 0; i < spokeCount; i += 1) {
      const spoke = new THREE.BoxGeometry(0.022, radius * 0.5, radius * 0.12);
      spoke.translate(0, radius * 0.37, 0);
      spoke.rotateX((i / spokeCount) * Math.PI * 2);
      spoke.translate(faceX, 0, 0);
      parts.push(spoke);

      const lug = new THREE.CylinderGeometry(radius * 0.028, radius * 0.028, 0.03, 6);
      lug.rotateZ(Math.PI / 2);
      lug.translate(0, radius * 0.2, 0);
      lug.rotateX(((i + 0.5) / spokeCount) * Math.PI * 2);
      lug.translate(faceX + face * 0.006, 0, 0);
      parts.push(lug);
    }

    const cap = new THREE.CylinderGeometry(radius * 0.12, radius * 0.15, 0.03, 12);
    cap.rotateZ(Math.PI / 2);
    cap.translate(faceX + face * 0.004, 0, 0);
    parts.push(cap);
  }
  const merged = mergeGeometries(parts, false);
  for (const part of parts) {
    part.dispose();
  }
  return merged ?? new THREE.BufferGeometry();
}

function createWheelGeos(
  geos: Set<THREE.BufferGeometry>,
  radius: number,
  width: number,
): WheelGeos {
  const tire = track(geos, createTireGeometry(radius, width));

  const well = track(geos, new THREE.CylinderGeometry(radius * 0.64, radius * 0.64, width * 0.94, 18));
  well.rotateZ(Math.PI / 2);

  const disc = track(geos, new THREE.CylinderGeometry(radius * 0.5, radius * 0.5, width * 0.99, 16));
  disc.rotateZ(Math.PI / 2);

  const rimFace = track(geos, createRimFaceGeometry(radius, width));

  return { tire, well, disc, rimFace, radius, width };
}

function buildWheel(shared: SharedResources, wg: WheelGeos): THREE.Group {
  const pivot = new THREE.Group();

  const tire = new THREE.Mesh(wg.tire, shared.tireMat);
  tire.castShadow = true;
  tire.receiveShadow = true;
  pivot.add(tire);

  pivot.add(new THREE.Mesh(wg.well, shared.wheelWellMat));
  pivot.add(new THREE.Mesh(wg.disc, shared.brakeDiscMat));
  pivot.add(new THREE.Mesh(wg.rimFace, shared.rimMat));

  return pivot;
}

function createContactShadowPlane(
  geos: Set<THREE.BufferGeometry>,
  width: number,
  length: number,
): THREE.PlaneGeometry {
  const geo = track(geos, new THREE.PlaneGeometry(width, length));
  geo.rotateX(-Math.PI / 2);
  return geo;
}

function addContactShadow(shared: SharedResources, group: THREE.Group, kind: TrafficVehicleKind): void {
  const shadow = new THREE.Mesh(shared.contactShadowGeos[kind], shared.contactShadowMat);
  shadow.position.y = 0.02;
  shadow.renderOrder = -1;
  group.add(shadow);
}

/**
 * Adds a sloped glass pane with a gloss-black frame (and optional wipers) flush on a body panel.
 * `normal` is the outward panel normal in vehicle space; the pane's local +Z faces along it.
 */
function addFramedPane(
  shared: SharedResources,
  group: THREE.Group,
  center: THREE.Vector3,
  normal: THREE.Vector3,
  width: number,
  height: number,
  wipers: boolean,
): void {
  // Basis: local +Z along the panel normal, local +Y up the slope, so the pane's bottom edge is the low edge.
  const zAxis = normal.clone().normalize();
  const yAxis = new THREE.Vector3(0, 1, 0).addScaledVector(zAxis, -zAxis.y).normalize();
  const xAxis = new THREE.Vector3().crossVectors(yAxis, zAxis);
  const quat = new THREE.Quaternion().setFromRotationMatrix(new THREE.Matrix4().makeBasis(xAxis, yAxis, zAxis));

  const frame = new THREE.Mesh(shared.planeGeo(width + 0.1, height + 0.08), shared.glossBlackMat);
  frame.quaternion.copy(quat);
  frame.position.copy(center);
  group.add(frame);

  const pane = new THREE.Mesh(shared.planeGeo(width, height), shared.glassMat);
  pane.quaternion.copy(quat);
  pane.position.copy(center).addScaledVector(normal, 0.008);
  group.add(pane);

  if (wipers) {
    const wiperGeo = shared.boxGeo(width * 0.42, 0.024, 0.02);
    for (const side of [-1, 1]) {
      const wiper = new THREE.Mesh(wiperGeo, shared.trimBlackMat);
      wiper.position.set(side * width * 0.2 - width * 0.04, -height / 2 + 0.07, 0.014);
      wiper.rotation.z = 0.12;
      pane.add(wiper);
    }
  }
}

function addFlatWipers(
  shared: SharedResources,
  group: THREE.Group,
  y: number,
  z: number,
  spread: number,
  length: number,
): void {
  const wiperGeo = shared.boxGeo(length, 0.032, 0.03);
  for (const side of [-1, 1]) {
    const wiper = new THREE.Mesh(wiperGeo, shared.trimBlackMat);
    wiper.position.set(side * spread - spread * 0.25, y, z);
    wiper.rotation.z = 0.2;
    group.add(wiper);
  }
}

function createCarProfileGeometry(geos: Set<THREE.BufferGeometry>): THREE.ExtrudeGeometry {
  // Side profile in X-Y plane, extruded along Z then rotated so vehicle faces -Z.
  // Profile +X points to car FRONT (-Z after rotateY(PI/2)).
  const s = new THREE.Shape();
  s.moveTo(-2.22, 0.26); // Rear bottom
  s.lineTo(2.22, 0.26); // Front bottom
  s.lineTo(2.26, 0.56); // Front bumper face
  s.lineTo(2.14, 0.78); // Nose / grille top
  s.lineTo(1.06, 0.9); // Hood leading edge
  s.lineTo(0.42, 1.38); // Windshield top
  s.lineTo(-1.55, 1.38); // Estate/hatch roofline
  s.lineTo(-2.12, 0.92); // Rear tailgate slope
  s.lineTo(-2.25, 0.62); // Rear bumper top
  s.closePath();

  const geo = new THREE.ExtrudeGeometry(s, {
    depth: 1.72,
    bevelEnabled: true,
    bevelThickness: 0.06,
    bevelSize: 0.04,
    bevelSegments: 3,
  });
  geo.translate(0, 0, -0.86);
  geo.rotateY(Math.PI / 2);
  return track(geos, geo);
}

function createCarCabinGlassGeometry(geos: Set<THREE.BufferGeometry>): THREE.ExtrudeGeometry {
  const s = new THREE.Shape();
  s.moveTo(-1.92, 0.9);
  s.lineTo(0.95, 0.92);
  s.lineTo(0.36, 1.33);
  s.lineTo(-1.46, 1.33);
  s.closePath();

  const geo = new THREE.ExtrudeGeometry(s, {
    depth: 1.86,
    bevelEnabled: false,
  });
  geo.translate(0, 0, -0.93);
  geo.rotateY(Math.PI / 2);
  return track(geos, geo);
}

function createSharedResources(): SharedResources {
  const geos = new Set<THREE.BufferGeometry>();
  const mats = new Set<THREE.Material>();
  const texs = new Set<THREE.Texture>();
  const boxCache = new Map<string, THREE.BoxGeometry>();
  const planeCache = new Map<string, THREE.PlaneGeometry>();
  const paintCache = new Map<string, THREE.Material>();

  const boxGeo = (w: number, h: number, d: number): THREE.BoxGeometry => {
    const key = `${w}|${h}|${d}`;
    let geo = boxCache.get(key);
    if (!geo) {
      geo = track(geos, new THREE.BoxGeometry(w, h, d));
      boxCache.set(key, geo);
    }
    return geo;
  };

  const planeGeo = (w: number, h: number): THREE.PlaneGeometry => {
    const key = `${w}|${h}`;
    let geo = planeCache.get(key);
    if (!geo) {
      geo = track(geos, new THREE.PlaneGeometry(w, h));
      planeCache.set(key, geo);
    }
    return geo;
  };

  // Body paints are shared per livery so a dozen vehicles compile and upload only a handful of materials.
  const paint = (key: string, create: () => THREE.Material): THREE.Material => {
    let mat = paintCache.get(key);
    if (!mat) {
      mat = track(mats, create());
      paintCache.set(key, mat);
    }
    return mat;
  };

  const plateTex = track(texs, createSwedishPlateTexture());
  const contactShadowTex = track(texs, createContactShadowTexture());

  return {
    geos,
    mats,
    texs,
    tireMat: track(
      mats,
      new THREE.MeshStandardMaterial({ color: 0x111214, roughness: 0.95, metalness: 0.0 }),
    ),
    rimMat: track(
      mats,
      new THREE.MeshPhysicalMaterial({
        color: 0xc6cbd2,
        roughness: 0.24,
        metalness: 0.92,
        clearcoat: 0.6,
        clearcoatRoughness: 0.12,
        envMapIntensity: 1.3,
      }),
    ),
    wheelWellMat: track(
      mats,
      new THREE.MeshStandardMaterial({ color: 0x0c0d0f, roughness: 0.8, metalness: 0.2 }),
    ),
    brakeDiscMat: track(
      mats,
      new THREE.MeshStandardMaterial({ color: 0x7c7f84, roughness: 0.42, metalness: 0.85 }),
    ),
    glassMat: track(
      mats,
      new THREE.MeshPhysicalMaterial({
        color: 0x17212b,
        roughness: 0.04,
        metalness: 0.35,
        clearcoat: 1.0,
        clearcoatRoughness: 0.02,
        envMapIntensity: 1.6,
      }),
    ),
    trimBlackMat: track(
      mats,
      new THREE.MeshStandardMaterial({ color: 0x1a1c20, roughness: 0.72, metalness: 0.12 }),
    ),
    glossBlackMat: track(
      mats,
      new THREE.MeshPhysicalMaterial({
        color: 0x0b0c0e,
        roughness: 0.3,
        metalness: 0.1,
        clearcoat: 0.8,
        clearcoatRoughness: 0.1,
      }),
    ),
    chassisMat: track(
      mats,
      new THREE.MeshStandardMaterial({ color: 0x23262b, roughness: 0.85, metalness: 0.3 }),
    ),
    chromeMat: track(
      mats,
      new THREE.MeshStandardMaterial({ color: 0xd4d8de, roughness: 0.14, metalness: 0.95, envMapIntensity: 1.4 }),
    ),
    plateMat: track(
      mats,
      new THREE.MeshStandardMaterial({ map: plateTex, roughness: 0.45, metalness: 0.08 }),
    ),
    markerAmberMat: track(
      mats,
      new THREE.MeshStandardMaterial({
        color: 0xffb326,
        emissive: 0xff9b00,
        emissiveIntensity: 0.9,
        roughness: 0.3,
      }),
    ),
    contactShadowMat: track(mats, createContactShadowMaterial(contactShadowTex, 0.72)),
    glowGeo: track(geos, new THREE.PlaneGeometry(0.46, 0.3)),
    headlightGlowGeo: track(geos, new THREE.PlaneGeometry(0.95, 0.65)),
    plateGeo: track(geos, new THREE.PlaneGeometry(0.52, 0.13)),
    busDestGeo: track(geos, new THREE.PlaneGeometry(1.88, 0.34)),
    carBodyGeo: createCarProfileGeometry(geos),
    carCabinGeo: createCarCabinGlassGeometry(geos),
    contactShadowGeos: {
      car: createContactShadowPlane(geos, 2.5, 5.4),
      lorry: createContactShadowPlane(geos, 3.2, 8.4),
      bus: createContactShadowPlane(geos, 3.3, 10.6),
    },
    boxGeo,
    planeGeo,
    paint,
    busDestMats: BUS_LIVERIES.map((livery) => {
      const tex = track(texs, createBusDestinationTexture(livery.routeText));
      return track(
        mats,
        new THREE.MeshStandardMaterial({
          map: tex,
          emissive: 0xffaa22,
          emissiveMap: tex,
          emissiveIntensity: 1.35,
          roughness: 0.35,
        }),
      );
    }),
    carWheelGeos: createWheelGeos(geos, 0.33, 0.22),
    lorryWheelGeos: createWheelGeos(geos, 0.48, 0.28),
    busWheelGeos: createWheelGeos(geos, 0.49, 0.3),
  };
}

function createPerVehicleLightMaterials(): {
  brakeLightMat: THREE.MeshStandardMaterial;
  brakeGlowMat: THREE.MeshBasicMaterial;
  headlightMat: THREE.MeshStandardMaterial;
  headlightFlashMat: THREE.MeshBasicMaterial;
} {
  return {
    brakeLightMat: new THREE.MeshStandardMaterial({
      color: TAIL_LENS_COLOR,
      emissive: 0xff1e18,
      emissiveIntensity: TAIL_EMISSIVE_INTENSITY,
      roughness: 0.12,
      metalness: 0.1,
    }),
    brakeGlowMat: new THREE.MeshBasicMaterial({
      color: 0xff2b20,
      transparent: true,
      opacity: 0.0,
      depthWrite: false,
      blending: THREE.AdditiveBlending,
    }),
    headlightMat: new THREE.MeshStandardMaterial({
      color: 0xf6f6f0,
      emissive: 0xfff6e4,
      emissiveIntensity: HEADLIGHT_EMISSIVE_INTENSITY,
      roughness: 0.08,
      metalness: 0.1,
    }),
    headlightFlashMat: new THREE.MeshBasicMaterial({
      color: 0xfff6dc,
      transparent: true,
      opacity: 0.0,
      depthWrite: false,
      blending: THREE.AdditiveBlending,
    }),
  };
}

function buildCarMesh(shared: SharedResources, colorIndex: number): PooledVehicle {
  const group = new THREE.Group();
  group.rotation.order = "YXZ";
  const paintIdx = normalizeColorIndex(colorIndex) % CAR_COLORS.length;
  const carPaint = CAR_COLORS[paintIdx] ?? CAR_COLORS[0]!;

  // Deep wet automotive lacquer: metallic base coat under a glossy clearcoat.
  const paintMat = shared.paint(
    `car|${paintIdx}`,
    () =>
      new THREE.MeshPhysicalMaterial({
        color: carPaint.color,
        metalness: carPaint.metalness,
        roughness: carPaint.roughness,
        clearcoat: 1.0,
        clearcoatRoughness: 0.08,
        envMapIntensity: 1.25,
      }),
  );
  const lights = createPerVehicleLightMaterials();
  const ownMaterials: THREE.Material[] = [
    lights.brakeLightMat,
    lights.brakeGlowMat,
    lights.headlightMat,
    lights.headlightFlashMat,
  ];

  addContactShadow(shared, group, "car");

  // Sculpted Nordic sedan/estate body facing -Z.
  const body = new THREE.Mesh(shared.carBodyGeo, paintMat);
  body.castShadow = true;
  body.receiveShadow = true;
  group.add(body);

  // Dark tinted wrap cabin window band.
  const glass = new THREE.Mesh(shared.carCabinGeo, shared.glassMat);
  group.add(glass);

  // Framed windshield with wipers and rear hatch glass, laid flush on the painted body slopes
  // (body surface sits 0.04 m outside the profile line because of the extrude bevel).
  const windshieldNormal = new THREE.Vector3(0, 0.8, -0.6);
  addFramedPane(
    shared,
    group,
    new THREE.Vector3(0, 1.14, -0.74).addScaledVector(windshieldNormal, 0.046),
    windshieldNormal,
    1.46,
    0.66,
    true,
  );
  const rearNormal = new THREE.Vector3(0, 0.778, 0.628);
  addFramedPane(
    shared,
    group,
    new THREE.Vector3(0, 1.127, 1.863).addScaledVector(rearNormal, 0.046),
    rearNormal,
    1.32,
    0.46,
    false,
  );

  // Thin B-pillars and C-pillars for realistic window division.
  const pillarGeo = shared.boxGeo(1.88, 0.42, 0.09);
  for (const zPos of [-0.36, -1.26]) {
    const pillar = new THREE.Mesh(pillarGeo, shared.trimBlackMat);
    pillar.position.set(0, 1.12, -zPos);
    group.add(pillar);
  }

  // Roof cap slightly above glass so top looks painted, not glass.
  const roof = new THREE.Mesh(shared.boxGeo(1.56, 0.09, 1.94), paintMat);
  roof.position.set(0, 1.4, 0.56);
  roof.castShadow = true;
  group.add(roof);

  // Front grille + chrome slash bar (flush outside front bevel at z = -2.30).
  const grille = new THREE.Mesh(shared.boxGeo(0.92, 0.22, 0.08), shared.trimBlackMat);
  grille.position.set(0, 0.58, -2.27);
  group.add(grille);

  const grilleBar = new THREE.Mesh(shared.boxGeo(0.84, 0.04, 0.09), shared.chromeMat);
  grilleBar.position.set(0, 0.59, -2.275);
  group.add(grilleBar);

  // Side mirrors.
  const mirrorGeo = shared.boxGeo(0.24, 0.12, 0.16);
  for (const sx of [-1, 1]) {
    const mirror = new THREE.Mesh(mirrorGeo, paintMat);
    mirror.position.set(sx * 1.0, 0.96, -0.78);
    mirror.castShadow = true;
    group.add(mirror);
  }

  // Headlights & honk-flash glow planes (facing -Z).
  const headGeo = shared.boxGeo(0.36, 0.14, 0.1);
  const headBezelGeo = shared.boxGeo(0.42, 0.2, 0.08);
  for (const sx of [-1, 1]) {
    const bezel = new THREE.Mesh(headBezelGeo, shared.glossBlackMat);
    bezel.position.set(sx * 0.68, 0.66, -2.265);
    group.add(bezel);

    const lamp = new THREE.Mesh(headGeo, lights.headlightMat);
    lamp.position.set(sx * 0.68, 0.66, -2.265);
    group.add(lamp);

    const flash = new THREE.Mesh(shared.headlightGlowGeo, lights.headlightFlashMat);
    flash.rotation.y = Math.PI;
    flash.position.set(sx * 0.68, 0.66, -2.34);
    group.add(flash);
  }

  // Rear brake/tail light clusters & glow planes (facing +Z).
  const tailGeo = shared.boxGeo(0.42, 0.14, 0.1);
  const tailBezelGeo = shared.boxGeo(0.48, 0.2, 0.08);
  for (const sx of [-1, 1]) {
    const bezel = new THREE.Mesh(tailBezelGeo, shared.glossBlackMat);
    bezel.position.set(sx * 0.64, 0.78, 2.235);
    group.add(bezel);

    const tail = new THREE.Mesh(tailGeo, lights.brakeLightMat);
    tail.position.set(sx * 0.64, 0.78, 2.24);
    group.add(tail);

    const glow = new THREE.Mesh(shared.glowGeo, lights.brakeGlowMat);
    glow.position.set(sx * 0.64, 0.78, 2.33);
    group.add(glow);
  }

  // Center high-mounted stop lamp (CHMSL).
  const chmsl = new THREE.Mesh(shared.boxGeo(0.44, 0.05, 0.06), lights.brakeLightMat);
  chmsl.position.set(0, 1.32, 1.62);
  group.add(chmsl);

  // Front and rear Swedish license plates.
  const frontPlate = new THREE.Mesh(shared.plateGeo, shared.plateMat);
  frontPlate.rotation.y = Math.PI;
  frontPlate.position.set(0, 0.42, -2.33);
  group.add(frontPlate);

  const rearPlate = new THREE.Mesh(shared.plateGeo, shared.plateMat);
  rearPlate.position.set(0, 0.52, 2.32);
  group.add(rearPlate);

  // 4 spinning wheels touching y = 0.
  const wheels: THREE.Group[] = [];
  const wheelCoords = [
    [-0.84, -1.36],
    [0.84, -1.36],
    [-0.84, 1.34],
    [0.84, 1.34],
  ] as const;
  for (const [wx, wz] of wheelCoords) {
    const wheel = buildWheel(shared, shared.carWheelGeos);
    wheel.position.set(wx, shared.carWheelGeos.radius, wz);
    group.add(wheel);
    wheels.push(wheel);
  }

  return {
    kind: "car",
    colorIndex,
    group,
    wheels,
    ...lights,
    ownMaterials,
  };
}

function buildLorryMesh(shared: SharedResources, colorIndex: number): PooledVehicle {
  const group = new THREE.Group();
  group.rotation.order = "YXZ";
  const livery =
    LORRY_LIVERIES[normalizeColorIndex(colorIndex) % LORRY_LIVERIES.length] ?? LORRY_LIVERIES[0]!;

  const liveryIdx = normalizeColorIndex(colorIndex) % LORRY_LIVERIES.length;
  const cabMat = shared.paint(
    `lorry-cab|${liveryIdx}`,
    () =>
      new THREE.MeshPhysicalMaterial({
        color: livery.cab,
        metalness: 0.3,
        roughness: 0.34,
        clearcoat: 0.5,
        clearcoatRoughness: 0.14,
        envMapIntensity: 1.0,
      }),
  );
  const boxMat = shared.paint(
    `lorry-box|${liveryIdx}`,
    () =>
      new THREE.MeshPhysicalMaterial({
        color: livery.box,
        metalness: 0.12,
        roughness: 0.48,
        clearcoat: 0.35,
        clearcoatRoughness: 0.25,
      }),
  );
  const stripeMat = shared.paint(
    `lorry-stripe|${liveryIdx}`,
    () =>
      new THREE.MeshPhysicalMaterial({
        color: livery.stripe,
        metalness: 0.18,
        roughness: 0.42,
        clearcoat: 0.5,
        clearcoatRoughness: 0.2,
      }),
  );
  const lights = createPerVehicleLightMaterials();
  const ownMaterials: THREE.Material[] = [
    lights.brakeLightMat,
    lights.brakeGlowMat,
    lights.headlightMat,
    lights.headlightFlashMat,
  ];

  addContactShadow(shared, group, "lorry");

  // Chassis rails underneath cargo box & cab.
  const frame = new THREE.Mesh(shared.boxGeo(1.72, 0.34, 6.8), shared.chassisMat);
  frame.position.set(0, 0.72, 0.05);
  frame.castShadow = true;
  group.add(frame);

  // Scandinavian cab-over truck cab (z: -3.65..-1.65).
  const cab = new THREE.Mesh(shared.boxGeo(2.38, 2.26, 2.02), cabMat);
  cab.position.set(0, 1.66, -2.64);
  cab.castShadow = true;
  cab.receiveShadow = true;
  group.add(cab);

  // Aerodynamic roof fairing angling toward tall cargo box.
  const fairing = new THREE.Mesh(shared.boxGeo(2.28, 0.46, 1.3), cabMat);
  fairing.position.set(0, 2.94, -2.2);
  fairing.rotation.x = 0.24;
  fairing.castShadow = true;
  group.add(fairing);

  // Wrap-around dark windshield & cab side windows.
  const windshieldFrame = new THREE.Mesh(shared.boxGeo(2.26, 0.88, 0.04), shared.glossBlackMat);
  windshieldFrame.position.set(0, 2.15, -3.64);
  group.add(windshieldFrame);

  const windshield = new THREE.Mesh(shared.boxGeo(2.14, 0.76, 0.08), shared.glassMat);
  windshield.position.set(0, 2.15, -3.63);
  group.add(windshield);
  addFlatWipers(shared, group, 1.83, -3.685, 0.5, 0.8);

  const sideWinGeo = shared.boxGeo(0.06, 0.68, 1.18);
  for (const sx of [-1, 1]) {
    const win = new THREE.Mesh(sideWinGeo, shared.glassMat);
    win.position.set(sx * 1.18, 2.13, -2.9);
    group.add(win);
  }

  // Heavy dark front grille & lower bumper.
  const bumper = new THREE.Mesh(shared.boxGeo(2.44, 0.52, 0.24), shared.trimBlackMat);
  bumper.position.set(0, 0.62, -3.62);
  bumper.castShadow = true;
  group.add(bumper);

  const grille = new THREE.Mesh(shared.boxGeo(1.76, 0.82, 0.07), shared.trimBlackMat);
  grille.position.set(0, 1.24, -3.64);
  group.add(grille);

  const slatGeo = shared.boxGeo(1.56, 0.06, 0.09);
  for (let i = 0; i < 3; i += 1) {
    const slat = new THREE.Mesh(slatGeo, shared.chromeMat);
    slat.position.set(0, 1.0 + i * 0.22, -3.645);
    group.add(slat);
  }

  // Wide vertical commercial side mirrors on brackets.
  const mirrorGeo = shared.boxGeo(0.14, 0.54, 0.22);
  const armGeo = shared.boxGeo(0.32, 0.06, 0.06);
  for (const sx of [-1, 1]) {
    const arm = new THREE.Mesh(armGeo, shared.trimBlackMat);
    arm.position.set(sx * 1.28, 2.34, -3.35);
    group.add(arm);

    const mirror = new THREE.Mesh(mirrorGeo, shared.trimBlackMat);
    mirror.position.set(sx * 1.4, 2.12, -3.35);
    group.add(mirror);
  }

  // Tall Nordic freight cargo box (z: -1.4..+3.65, top y = 3.25m).
  const box = new THREE.Mesh(shared.boxGeo(2.45, 2.35, 5.05), boxMat);
  box.position.set(0, 2.08, 1.12);
  box.castShadow = true;
  box.receiveShadow = true;
  group.add(box);

  // Subtle horizontal livery stripe along both cargo box flanks.
  const stripe = new THREE.Mesh(shared.boxGeo(2.47, 0.28, 4.92), stripeMat);
  stripe.position.set(0, 1.65, 1.12);
  group.add(stripe);

  // Rear door center seam + vertical silver locking bars.
  const seam = new THREE.Mesh(shared.boxGeo(0.05, 2.28, 0.05), shared.trimBlackMat);
  seam.position.set(0, 2.08, 3.64);
  group.add(seam);

  const latchGeo = shared.boxGeo(0.05, 2.05, 0.06);
  for (const sx of [-0.36, 0.36]) {
    const latch = new THREE.Mesh(latchGeo, shared.chromeMat);
    latch.position.set(sx, 2.08, 3.65);
    group.add(latch);
  }

  // Lower steel rear underrun protection bar & mudguards.
  const underrun = new THREE.Mesh(shared.boxGeo(2.38, 0.2, 0.16), shared.trimBlackMat);
  underrun.position.set(0, 0.56, 3.62);
  group.add(underrun);

  // Amber side/roof clearance markers.
  const markerGeo = shared.boxGeo(0.14, 0.08, 0.08);
  for (const sx of [-0.95, 0.95]) {
    const m = new THREE.Mesh(markerGeo, shared.markerAmberMat);
    m.position.set(sx, 2.75, -3.62);
    group.add(m);
  }

  // Headlights & honk-flash glow planes.
  const headGeo = shared.boxGeo(0.38, 0.2, 0.08);
  for (const sx of [-1, 1]) {
    const lamp = new THREE.Mesh(headGeo, lights.headlightMat);
    lamp.position.set(sx * 0.94, 0.68, -3.72);
    group.add(lamp);

    const flash = new THREE.Mesh(shared.headlightGlowGeo, lights.headlightFlashMat);
    flash.rotation.y = Math.PI;
    flash.scale.set(1.2, 1.2, 1);
    flash.position.set(sx * 0.94, 0.68, -3.78);
    group.add(flash);
  }

  // Bright rear red brake/tail light clusters.
  const tailGeo = shared.boxGeo(0.46, 0.18, 0.07);
  for (const sx of [-1, 1]) {
    const tail = new THREE.Mesh(tailGeo, lights.brakeLightMat);
    tail.position.set(sx * 0.94, 0.58, 3.7);
    group.add(tail);

    const glow = new THREE.Mesh(shared.glowGeo, lights.brakeGlowMat);
    glow.scale.set(1.2, 1.1, 1);
    glow.position.set(sx * 0.94, 0.58, 3.74);
    group.add(glow);
  }

  // Front license plate.
  const frontPlate = new THREE.Mesh(shared.plateGeo, shared.plateMat);
  frontPlate.rotation.y = Math.PI;
  frontPlate.position.set(0, 0.52, -3.75);
  group.add(frontPlate);

  // 6 spinning wheels (1 steer axle + 2 rear tandem axles) touching y = 0.
  const wheels: THREE.Group[] = [];
  const wheelCoords = [
    [-1.08, -2.65],
    [1.08, -2.65],
    [-1.08, 1.45],
    [1.08, 1.45],
    [-1.08, 2.65],
    [1.08, 2.65],
  ] as const;
  for (const [wx, wz] of wheelCoords) {
    const wheel = buildWheel(shared, shared.lorryWheelGeos);
    wheel.position.set(wx, shared.lorryWheelGeos.radius, wz);
    group.add(wheel);
    wheels.push(wheel);
  }

  return {
    kind: "lorry",
    colorIndex,
    group,
    wheels,
    ...lights,
    ownMaterials,
  };
}

function buildBusMesh(shared: SharedResources, colorIndex: number): PooledVehicle {
  const group = new THREE.Group();
  group.rotation.order = "YXZ";
  const liveryIdx = normalizeColorIndex(colorIndex) % BUS_LIVERIES.length;
  const livery = BUS_LIVERIES[liveryIdx] ?? BUS_LIVERIES[0]!;
  const destMat = shared.busDestMats[liveryIdx] ?? shared.busDestMats[0]!;

  const bodyMat = shared.paint(
    `bus-body|${liveryIdx}`,
    () =>
      new THREE.MeshPhysicalMaterial({
        color: livery.body,
        metalness: 0.2,
        roughness: 0.32,
        clearcoat: 0.5,
        clearcoatRoughness: 0.12,
        envMapIntensity: 1.0,
      }),
  );
  const stripeMat = shared.paint(
    `bus-stripe|${liveryIdx}`,
    () =>
      new THREE.MeshPhysicalMaterial({
        color: livery.stripe,
        metalness: 0.12,
        roughness: 0.4,
        clearcoat: 0.5,
        clearcoatRoughness: 0.18,
      }),
  );
  const hvacMat = shared.paint(
    "bus-hvac",
    () =>
      new THREE.MeshStandardMaterial({
        color: 0xd0d4d9,
        metalness: 0.22,
        roughness: 0.55,
      }),
  );
  const lights = createPerVehicleLightMaterials();
  const ownMaterials: THREE.Material[] = [
    lights.brakeLightMat,
    lights.brakeGlowMat,
    lights.headlightMat,
    lights.headlightFlashMat,
  ];

  addContactShadow(shared, group, "bus");

  // Low-floor Swedish city/regional bus shell (~9.6m long, 2.52m wide).
  const body = new THREE.Mesh(shared.boxGeo(2.52, 2.54, 9.52), bodyMat);
  body.position.set(0, 1.63, 0);
  body.castShadow = true;
  body.receiveShadow = true;
  group.add(body);

  // Subtle livery beltline stripe wrapping around sides, front, and back.
  const stripe = new THREE.Mesh(shared.boxGeo(2.55, 0.18, 9.55), stripeMat);
  stripe.position.set(0, 1.24, 0);
  group.add(stripe);

  // Lower dark skirt / bumper apron.
  const skirt = new THREE.Mesh(shared.boxGeo(2.54, 0.32, 9.56), shared.trimBlackMat);
  skirt.position.set(0, 0.5, 0);
  group.add(skirt);

  // Panoramic dark tinted side window bands on both sides.
  const sideBandGeo = shared.boxGeo(0.06, 1.12, 8.7);
  for (const sx of [-1, 1]) {
    const band = new THREE.Mesh(sideBandGeo, shared.glassMat);
    band.position.set(sx * 1.255, 2.02, 0.08);
    group.add(band);
  }

  // Side window pillars / mullions so glass reads as distinct panoramic bays.
  const mullionGeo = shared.boxGeo(2.58, 1.16, 0.16);
  for (const mz of [-3.4, -1.7, 0.0, 1.7, 3.4]) {
    const mullion = new THREE.Mesh(mullionGeo, shared.trimBlackMat);
    mullion.position.set(0, 2.02, mz);
    group.add(mullion);
  }

  // Right-side (curbside in Sweden) glazed passenger double doors.
  const doorGlassGeo = shared.boxGeo(0.07, 1.88, 1.15);
  for (const dz of [-3.85, 0.85]) {
    const door = new THREE.Mesh(doorGlassGeo, shared.glassMat);
    door.position.set(1.26, 1.38, dz);
    group.add(door);
  }

  // Tall panoramic front windshield.
  const frontWinFrame = new THREE.Mesh(shared.boxGeo(2.42, 1.56, 0.04), shared.glossBlackMat);
  frontWinFrame.position.set(0, 1.76, -4.765);
  group.add(frontWinFrame);

  const frontWin = new THREE.Mesh(shared.boxGeo(2.3, 1.48, 0.08), shared.glassMat);
  frontWin.position.set(0, 1.78, -4.75);
  group.add(frontWin);
  addFlatWipers(shared, group, 1.12, -4.8, 0.55, 0.92);

  // Glowing amber LED front destination strip above windshield (in front of the glass edge).
  const destSign = new THREE.Mesh(shared.busDestGeo, destMat);
  destSign.rotation.y = Math.PI;
  destSign.position.set(0, 2.66, -4.8);
  group.add(destSign);

  // Coach side mirrors protruding forward.
  const mirrorArmGeo = shared.boxGeo(0.24, 0.07, 0.42);
  const mirrorGeo = shared.boxGeo(0.14, 0.42, 0.16);
  for (const sx of [-1, 1]) {
    const arm = new THREE.Mesh(mirrorArmGeo, shared.trimBlackMat);
    arm.position.set(sx * 1.3, 2.38, -4.78);
    group.add(arm);

    const mirror = new THREE.Mesh(mirrorGeo, shared.trimBlackMat);
    mirror.position.set(sx * 1.4, 2.18, -4.96);
    group.add(mirror);
  }

  // Roof HVAC pod + rear ventilation cowling (top height ~3.12m).
  const hvac = new THREE.Mesh(shared.boxGeo(1.62, 0.24, 2.8), hvacMat);
  hvac.position.set(0, 3.02, -0.4);
  hvac.castShadow = true;
  group.add(hvac);

  const rearPod = new THREE.Mesh(shared.boxGeo(1.85, 0.18, 2.0), hvacMat);
  rearPod.position.set(0, 2.99, 2.95);
  group.add(rearPod);

  // Rear window and engine vent grille.
  const rearWin = new THREE.Mesh(shared.boxGeo(2.12, 0.88, 0.07), shared.glassMat);
  rearWin.position.set(0, 2.14, 4.75);
  group.add(rearWin);

  const vent = new THREE.Mesh(shared.boxGeo(1.6, 0.52, 0.06), shared.trimBlackMat);
  vent.position.set(0, 0.96, 4.76);
  group.add(vent);

  // Headlights & honk-flash glow planes.
  const headGeo = shared.boxGeo(0.42, 0.18, 0.07);
  for (const sx of [-1, 1]) {
    const lamp = new THREE.Mesh(headGeo, lights.headlightMat);
    lamp.position.set(sx * 0.94, 0.72, -4.77);
    group.add(lamp);

    const flash = new THREE.Mesh(shared.headlightGlowGeo, lights.headlightFlashMat);
    flash.rotation.y = Math.PI;
    flash.scale.set(1.25, 1.2, 1);
    flash.position.set(sx * 0.94, 0.72, -4.83);
    group.add(flash);
  }

  // Rear vertical red brake/tail light clusters + high center stop lamp.
  const tailGeo = shared.boxGeo(0.22, 0.68, 0.07);
  for (const sx of [-1, 1]) {
    const tail = new THREE.Mesh(tailGeo, lights.brakeLightMat);
    tail.position.set(sx * 1.06, 1.04, 4.77);
    group.add(tail);

    const glow = new THREE.Mesh(shared.glowGeo, lights.brakeGlowMat);
    glow.scale.set(0.9, 1.9, 1);
    glow.position.set(sx * 1.06, 1.04, 4.82);
    group.add(glow);
  }

  const chmsl = new THREE.Mesh(shared.boxGeo(0.86, 0.08, 0.06), lights.brakeLightMat);
  chmsl.position.set(0, 2.74, 4.77);
  group.add(chmsl);

  // Front and rear Swedish license plates.
  const frontPlate = new THREE.Mesh(shared.plateGeo, shared.plateMat);
  frontPlate.rotation.y = Math.PI;
  frontPlate.position.set(0, 0.56, -4.795);
  group.add(frontPlate);

  const rearPlate = new THREE.Mesh(shared.plateGeo, shared.plateMat);
  rearPlate.position.set(0, 0.54, 4.795);
  group.add(rearPlate);

  // 4 large spinning wheels touching y = 0.
  const wheels: THREE.Group[] = [];
  const wheelCoords = [
    [-1.12, -2.85],
    [1.12, -2.85],
    [-1.12, 2.45],
    [1.12, 2.45],
  ] as const;
  for (const [wx, wz] of wheelCoords) {
    const wheel = buildWheel(shared, shared.busWheelGeos);
    wheel.position.set(wx, shared.busWheelGeos.radius, wz);
    group.add(wheel);
    wheels.push(wheel);
  }

  return {
    kind: "bus",
    colorIndex,
    group,
    wheels,
    ...lights,
    ownMaterials,
  };
}

function buildVehicle(
  shared: SharedResources,
  kind: TrafficVehicleKind,
  colorIndex: number,
): PooledVehicle {
  if (kind === "lorry") {
    return buildLorryMesh(shared, colorIndex);
  }
  if (kind === "bus") {
    return buildBusMesh(shared, colorIndex);
  }
  return buildCarMesh(shared, colorIndex);
}

function disposePooledVehicle(entry: PooledVehicle): void {
  for (const mat of entry.ownMaterials) {
    mat.dispose();
  }
}

export function createTrafficFleetMesh(): TrafficFleetMeshRig {
  const group = new THREE.Group();
  const shared = createSharedResources();
  const pool = new Map<number, PooledVehicle>();
  const activeIds = new Set<number>();

  return {
    group,
    update(traffic: readonly TrafficVehicleSnapshot[] | undefined): void {
      if (!traffic || traffic.length === 0) {
        if (pool.size > 0) {
          for (const entry of pool.values()) {
            group.remove(entry.group);
            disposePooledVehicle(entry);
          }
          pool.clear();
        }
        return;
      }

      activeIds.clear();
      const nowMs = typeof performance !== "undefined" ? performance.now() : 0;
      const flashPulse = Math.sin(nowMs * 0.028) > -0.15;

      for (const vehicle of traffic) {
        activeIds.add(vehicle.id);
        let entry = pool.get(vehicle.id);
        if (!entry || entry.kind !== vehicle.kind || entry.colorIndex !== vehicle.colorIndex) {
          if (entry) {
            group.remove(entry.group);
            disposePooledVehicle(entry);
          }
          entry = buildVehicle(shared, vehicle.kind, vehicle.colorIndex);
          pool.set(vehicle.id, entry);
          group.add(entry.group);
        }

        const x = finiteOrZero(vehicle.x);
        const z = finiteOrZero(vehicle.z);
        const heading = finiteOrZero(vehicle.headingRad);
        const spin = finiteOrZero(vehicle.wheelSpinRad);

        const orient = terrainOrientation(x, z, heading);
        entry.group.position.set(x, orient.y, z);
        entry.group.rotation.set(orient.pitchRad, -heading, orient.rollRad);

        for (const wheel of entry.wheels) {
          wheel.rotation.x = -spin;
        }

        // Bright red brake lights when braking; subtle red tail lights otherwise.
        if (vehicle.braking) {
          entry.brakeLightMat.color.setHex(BRAKE_LENS_COLOR);
          entry.brakeLightMat.emissiveIntensity = BRAKE_EMISSIVE_INTENSITY;
          entry.brakeGlowMat.opacity = 0.36;
        } else {
          entry.brakeLightMat.color.setHex(TAIL_LENS_COLOR);
          entry.brakeLightMat.emissiveIntensity = TAIL_EMISSIVE_INTENSITY;
          entry.brakeGlowMat.opacity = 0.0;
        }

        // Mandatory Nordic DRL/low-beams on; bright double-flash when honking!
        if (vehicle.honking && flashPulse) {
          entry.headlightMat.emissiveIntensity = HEADLIGHT_HONK_INTENSITY;
          entry.headlightFlashMat.opacity = 0.58;
        } else {
          entry.headlightMat.emissiveIntensity = HEADLIGHT_EMISSIVE_INTENSITY;
          entry.headlightFlashMat.opacity = 0.0;
        }
      }

      for (const [id, entry] of pool.entries()) {
        if (!activeIds.has(id)) {
          group.remove(entry.group);
          disposePooledVehicle(entry);
          pool.delete(id);
        }
      }
    },
    dispose(): void {
      for (const entry of pool.values()) {
        group.remove(entry.group);
        disposePooledVehicle(entry);
      }
      pool.clear();

      for (const geo of shared.geos) {
        geo.dispose();
      }
      for (const mat of shared.mats) {
        mat.dispose();
      }
      for (const tex of shared.texs) {
        tex.dispose();
      }
    },
  };
}
