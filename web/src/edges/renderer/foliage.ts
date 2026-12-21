import * as THREE from "three";
import { mergeGeometries } from "three/examples/jsm/utils/BufferGeometryUtils.js";
import type { ResourceTracker } from "./swedish-signs";
import {
  createBirchBarkTexture,
  createBirchLeafTexture,
  createConiferBarkTexture,
  createSpruceBoughTexture,
  mulberry32,
} from "./textures";

/**
 * Instanced Scandinavian spruce (*gran*) and silver birch (*björk*).
 * Each species has a few seeded geometry variants; every variant is drawn with one InstancedMesh per part
 * (trunk, solid core, alpha-tested foliage cards) so hundreds of trees cost only a handful of draw calls.
 */

export type TreeSpecies = "spruce" | "birch";

export interface TreePlacement {
  readonly species: TreeSpecies;
  readonly x: number;
  readonly y: number;
  readonly z: number;
  readonly scale: number;
  readonly rotY: number;
}

interface TreeVariant {
  readonly trunk: THREE.BufferGeometry;
  readonly core: THREE.BufferGeometry;
  readonly cards: THREE.BufferGeometry;
}

const VARIANTS_PER_SPECIES = 3;

function hash1(n: number): number {
  const s = Math.sin(n * 127.1 + 311.7) * 43758.5453;
  return s - Math.floor(s);
}

function setUniformColor(geometry: THREE.BufferGeometry, color: THREE.Color): THREE.BufferGeometry {
  const count = geometry.getAttribute("position").count;
  const colors = new Float32Array(count * 3);
  for (let i = 0; i < count; i += 1) {
    colors[i * 3] = color.r;
    colors[i * 3 + 1] = color.g;
    colors[i * 3 + 2] = color.b;
  }
  geometry.setAttribute("color", new THREE.BufferAttribute(colors, 3));
  return geometry;
}

/** A quad lying in its local XY plane from x=0..length, centred on y, uv 0..1. Non-indexed for merging. */
function cardQuad(length: number, width: number): THREE.BufferGeometry {
  const geo = new THREE.PlaneGeometry(length, width);
  geo.translate(length / 2, 0, 0);
  return geo.toNonIndexed();
}

function overrideNormals(geometry: THREE.BufferGeometry, fn: (p: THREE.Vector3, out: THREE.Vector3) => void): void {
  const pos = geometry.getAttribute("position");
  const normals = new Float32Array(pos.count * 3);
  const p = new THREE.Vector3();
  const n = new THREE.Vector3();
  for (let i = 0; i < pos.count; i += 1) {
    p.set(pos.getX(i), pos.getY(i), pos.getZ(i));
    fn(p, n);
    n.normalize();
    normals[i * 3] = n.x;
    normals[i * 3 + 1] = n.y;
    normals[i * 3 + 2] = n.z;
  }
  geometry.setAttribute("normal", new THREE.BufferAttribute(normals, 3));
}

function mergeOrThrow(parts: THREE.BufferGeometry[]): THREE.BufferGeometry {
  const merged = mergeGeometries(parts, false);
  for (const part of parts) {
    part.dispose();
  }
  if (!merged) {
    throw new Error("Failed to merge foliage geometry.");
  }
  return merged;
}

/** Normalises geometry to non-indexed position/normal/uv/color so variants with different sources merge. */
function normaliseForMerge(geometry: THREE.BufferGeometry, color: THREE.Color): THREE.BufferGeometry {
  const geo = geometry.index ? geometry.toNonIndexed() : geometry;
  if (geo !== geometry) {
    geometry.dispose();
  }
  if (!geo.getAttribute("color")) {
    setUniformColor(geo, color);
  }
  for (const name of Object.keys(geo.attributes)) {
    if (name !== "position" && name !== "normal" && name !== "uv" && name !== "color") {
      geo.deleteAttribute(name);
    }
  }
  return geo;
}

function buildSpruceVariant(seed: number): TreeVariant {
  const rand = mulberry32(seed);
  const height = 9.6 + rand() * 1.6;

  const trunk = new THREE.CylinderGeometry(0.1, 0.3, height * 0.92, 8, 1);
  trunk.translate(0, (height * 0.92) / 2, 0);

  const coreParts: THREE.BufferGeometry[] = [];
  const cardParts: THREE.BufferGeometry[] = [];
  const tiers = 9;
  const baseY = 1.3 + rand() * 0.5;
  const baseRadius = 2.45 + rand() * 0.35;
  for (let t = 0; t < tiers; t += 1) {
    const f = t / (tiers - 1);
    const tierTop = baseY + (height - baseY) * (0.16 + f * 0.84);
    const radius = baseRadius * (1 - f * 0.86) + 0.15;
    const tierH = Math.min(2.6, radius * 1.15 + 0.5);

    // Solid irregular skirt: drooping cone with a jagged hem so the silhouette is not a perfect cone.
    const segments = 16;
    const cone = new THREE.ConeGeometry(radius, tierH, segments, 3, true);
    const pos = cone.getAttribute("position");
    const phase = rand() * 100;
    for (let i = 0; i < pos.count; i += 1) {
      const x = pos.getX(i);
      const y = pos.getY(i);
      const z = pos.getZ(i);
      const r = Math.hypot(x, z);
      if (r < 1e-4) {
        continue;
      }
      const angle = Math.atan2(z, x);
      const segIdx = Math.round(((angle + Math.PI) / (Math.PI * 2)) * segments) % segments;
      const k = (0.5 - y / tierH) ** 1.5; // 0 at apex, 1 at hem.
      const jag = 0.78 + hash1(segIdx + phase) * 0.44;
      const rScale = 1 + (jag - 1) * k;
      pos.setX(i, x * rScale);
      pos.setZ(i, z * rScale);
      pos.setY(i, y - k * (0.15 + hash1(segIdx * 3.1 + phase) * 0.45));
    }
    cone.computeVertexNormals();
    cone.translate(0, tierTop - tierH / 2, 0);
    // Darker, bluer underside and inner needles; lighter fresh tips.
    const coreGeo = cone.toNonIndexed();
    cone.dispose();
    const cpos = coreGeo.getAttribute("position");
    const colors = new Float32Array(cpos.count * 3);
    for (let i = 0; i < cpos.count; i += 1) {
      const local = (tierTop - cpos.getY(i)) / tierH;
      const shade = 0.55 + (1 - local) * 0.25 + f * 0.15;
      colors[i * 3] = 0.11 * shade;
      colors[i * 3 + 1] = 0.21 * shade;
      colors[i * 3 + 2] = 0.12 * shade;
    }
    coreGeo.setAttribute("color", new THREE.BufferAttribute(colors, 3));
    coreParts.push(normaliseForMerge(coreGeo, new THREE.Color(1, 1, 1)));

    // Drooping alpha-tested bough cards radiating from the trunk.
    const cardsInTier = t < tiers - 2 ? 8 : 5;
    const offset = rand() * Math.PI * 2;
    for (let c = 0; c < cardsInTier; c += 1) {
      const len = radius * (1.1 + rand() * 0.25) + 0.2;
      const card = cardQuad(len, len * 0.62);
      const flat = c % 2 === 0;
      card.rotateX(flat ? 1.25 + rand() * 0.2 : 0.25 + rand() * 0.3);
      card.rotateZ(-(0.32 + rand() * 0.25));
      card.rotateY(offset + (c / cardsInTier) * Math.PI * 2 + (rand() - 0.5) * 0.3);
      card.translate(0, tierTop - tierH * (0.55 + rand() * 0.25), 0);
      const tint = 0.62 + rand() * 0.22;
      cardParts.push(normaliseForMerge(card, new THREE.Color(tint, tint, tint)));
    }
  }

  // Spire.
  const spire = new THREE.ConeGeometry(0.22, 1.3, 6, 1);
  spire.translate(0, height + 0.3, 0);
  coreParts.push(normaliseForMerge(spire, new THREE.Color(0.14, 0.27, 0.15)));

  const core = mergeOrThrow(coreParts);
  const cards = mergeOrThrow(cardParts);
  // Canopy-style lighting: normals mostly up and outward so double-sided cards never turn black.
  overrideNormals(cards, (p, out) => out.set(p.x * 0.35, 1.2, p.z * 0.35));

  return { trunk: normaliseForMerge(trunk, new THREE.Color(1, 1, 1)), core, cards };
}

function taperedTube(curve: THREE.Curve<THREE.Vector3>, segments: number, radius: number, tipScale: number): THREE.BufferGeometry {
  const radial = 8;
  const tube = new THREE.TubeGeometry(curve, segments, radius, radial, false);
  const pos = tube.getAttribute("position");
  const uv = tube.getAttribute("uv");
  const center = new THREE.Vector3();
  for (let i = 0; i <= segments; i += 1) {
    const t = i / segments;
    curve.getPointAt(t, center);
    const s = 1 + (tipScale - 1) * t;
    for (let j = 0; j <= radial; j += 1) {
      const idx = i * (radial + 1) + j;
      pos.setXYZ(
        idx,
        center.x + (pos.getX(idx) - center.x) * s,
        center.y + (pos.getY(idx) - center.y) * s,
        center.z + (pos.getZ(idx) - center.z) * s,
      );
      // Bark texture wraps around U and runs up the trunk along V.
      uv.setXY(idx, j / radial, t);
    }
  }
  tube.computeVertexNormals();
  return tube;
}

function buildBirchVariant(seed: number): TreeVariant {
  const rand = mulberry32(seed);
  const height = 9.5 + rand() * 2.0;
  const lean = new THREE.Vector3((rand() - 0.5) * 0.9, 0, (rand() - 0.5) * 0.9);

  const trunkCurve = new THREE.CatmullRomCurve3([
    new THREE.Vector3(0, -0.3, 0),
    new THREE.Vector3(lean.x * 0.2, height * 0.3, lean.z * 0.2),
    new THREE.Vector3(lean.x * 0.7 + (rand() - 0.5) * 0.3, height * 0.65, lean.z * 0.7),
    new THREE.Vector3(lean.x, height, lean.z),
  ]);
  const trunkParts: THREE.BufferGeometry[] = [normaliseForMerge(taperedTube(trunkCurve, 14, 0.2, 0.25), new THREE.Color(1, 1, 1))];

  const crownCenters: THREE.Vector3[] = [];
  const branches = 5;
  for (let b = 0; b < branches; b += 1) {
    const t0 = 0.42 + (b / branches) * 0.4;
    const start = trunkCurve.getPointAt(t0);
    const a = rand() * Math.PI * 2;
    const reach = 1.6 + rand() * 1.4;
    const mid = start.clone().add(new THREE.Vector3(Math.cos(a) * reach * 0.5, 0.9, Math.sin(a) * reach * 0.5));
    const end = start.clone().add(new THREE.Vector3(Math.cos(a) * reach, 1.6 + rand() * 1.2, Math.sin(a) * reach));
    const curve = new THREE.QuadraticBezierCurve3(start, mid, end);
    trunkParts.push(normaliseForMerge(taperedTube(curve, 5, 0.07, 0.35), new THREE.Color(1, 1, 1)));
    crownCenters.push(end);
  }
  crownCenters.push(trunkCurve.getPointAt(0.95));

  const crownMid = new THREE.Vector3(lean.x * 0.8, height * 0.72, lean.z * 0.8);
  const crownRadius = new THREE.Vector3(2.7 + rand() * 0.6, 3.2 + rand() * 0.6, 2.7 + rand() * 0.6);

  // Sparse inner leaf mass so the crown reads as volume, while the airy cards provide the silhouette.
  const coreParts: THREE.BufferGeometry[] = [];
  for (const c of crownCenters) {
    const blob = new THREE.IcosahedronGeometry(0.16, 0);
    blob.scale(1.1, 0.9, 1.1);
    blob.translate(c.x * 0.85 + crownMid.x * 0.15, c.y - 0.4, c.z * 0.85 + crownMid.z * 0.15);
    coreParts.push(normaliseForMerge(blob, new THREE.Color(0.1, 0.17, 0.07)));
  }

  const cardParts: THREE.BufferGeometry[] = [];
  const cardCount = 44;
  for (let i = 0; i < cardCount; i += 1) {
    // Random point inside the crown ellipsoid, biased outward.
    const u = rand() * Math.PI * 2;
    const v = Math.acos(2 * rand() - 1);
    const rr = 0.45 + Math.cbrt(rand()) * 0.55;
    const px = crownMid.x + Math.sin(v) * Math.cos(u) * crownRadius.x * rr;
    const py = crownMid.y + Math.cos(v) * crownRadius.y * rr * 0.85;
    const pz = crownMid.z + Math.sin(v) * Math.sin(u) * crownRadius.z * rr;
    const size = 2.0 + rand() * 0.9;
    const card = new THREE.PlaneGeometry(size, size).toNonIndexed();
    card.rotateX((rand() - 0.5) * 0.6);
    card.rotateY(rand() * Math.PI);
    card.translate(px, py, pz);
    const tint = 0.82 + rand() * 0.32;
    cardParts.push(normaliseForMerge(card, new THREE.Color(tint, tint * (0.98 + rand() * 0.06), tint * 0.92)));
  }
  const cards = mergeOrThrow(cardParts);
  // Spherical crown normals give soft volumetric shading across the airy leaf cards.
  overrideNormals(cards, (p, out) => out.set(p.x - crownMid.x, (p.y - crownMid.y) * 0.8 + 1.2, p.z - crownMid.z));

  return { trunk: mergeOrThrow(trunkParts), core: mergeOrThrow(coreParts), cards };
}

/**
 * Double-sided foliage cards carry hand-authored canopy normals; stop three.js from flipping them on back
 * faces (which would light the far side of every card from below and turn it black).
 */
export function keepCardNormals<T extends THREE.Material>(material: T): T {
  material.onBeforeCompile = (shader) => {
    shader.fragmentShader = shader.fragmentShader.replace(
      "#include <normal_fragment_begin>",
      THREE.ShaderChunk.normal_fragment_begin.replace("normal *= faceDirection;", ""),
    );
  };
  material.customProgramCacheKey = () => "keep-card-normals";
  return material;
}

export interface ForestRig {
  readonly group: THREE.Group;
}

/**
 * Builds instanced trees for every placement. Geometry, materials and textures are registered with the
 * tracker and released with the world.
 */
export function createForest(tracker: ResourceTracker, placements: readonly TreePlacement[]): ForestRig {
  const group = new THREE.Group();

  const coniferBark = tracker.tex(createConiferBarkTexture());
  coniferBark.repeat.set(2, 3);
  const birchBark = tracker.tex(createBirchBarkTexture());
  const spruceBough = tracker.tex(createSpruceBoughTexture());
  const birchLeaf = tracker.tex(createBirchLeafTexture());

  const spruceTrunkMat = tracker.mat(new THREE.MeshStandardMaterial({ map: coniferBark, roughness: 0.95 }));
  const birchTrunkMat = tracker.mat(new THREE.MeshStandardMaterial({ map: birchBark, roughness: 0.82 }));
  const spruceCoreMat = tracker.mat(new THREE.MeshStandardMaterial({ vertexColors: true, roughness: 0.92 }));
  const birchCoreMat = tracker.mat(new THREE.MeshStandardMaterial({ vertexColors: true, roughness: 0.9 }));
  const spruceCardMat = tracker.mat(
    keepCardNormals(new THREE.MeshStandardMaterial({
      map: spruceBough,
      alphaTest: 0.35,
      alphaToCoverage: true,
      side: THREE.DoubleSide,
      vertexColors: true,
      roughness: 0.88,
    })),
  );
  const birchCardMat = tracker.mat(
    keepCardNormals(new THREE.MeshStandardMaterial({
      map: birchLeaf,
      alphaTest: 0.3,
      alphaToCoverage: true,
      side: THREE.DoubleSide,
      vertexColors: true,
      roughness: 0.8,
    })),
  );

  const variants: Record<TreeSpecies, TreeVariant[]> = { spruce: [], birch: [] };
  for (let v = 0; v < VARIANTS_PER_SPECIES; v += 1) {
    const spruce = buildSpruceVariant(1000 + v * 17);
    const birch = buildBirchVariant(2000 + v * 31);
    for (const geo of [spruce.trunk, spruce.core, spruce.cards, birch.trunk, birch.core, birch.cards]) {
      tracker.geo(geo);
    }
    variants.spruce.push(spruce);
    variants.birch.push(birch);
  }

  const buckets = new Map<string, TreePlacement[]>();
  placements.forEach((p, idx) => {
    const key = `${p.species}:${idx % VARIANTS_PER_SPECIES}`;
    const list = buckets.get(key) ?? [];
    list.push(p);
    buckets.set(key, list);
  });

  const dummy = new THREE.Object3D();
  const tint = new THREE.Color();
  for (const [key, list] of buckets) {
    const [speciesKey, variantKey] = key.split(":");
    const species: TreeSpecies = speciesKey === "birch" ? "birch" : "spruce";
    const variant = variants[species][Number(variantKey)] ?? variants[species][0];
    if (!variant) {
      continue;
    }
    const isSpruce = species === "spruce";
    const parts: ReadonlyArray<readonly [THREE.BufferGeometry, THREE.Material, boolean]> = [
      [variant.trunk, isSpruce ? spruceTrunkMat : birchTrunkMat, false],
      [variant.core, isSpruce ? spruceCoreMat : birchCoreMat, true],
      [variant.cards, isSpruce ? spruceCardMat : birchCardMat, true],
    ];
    for (const [geo, mat, tinted] of parts) {
      const mesh = new THREE.InstancedMesh(geo, mat, list.length);
      list.forEach((p, i) => {
        dummy.position.set(p.x, p.y, p.z);
        dummy.rotation.set(0, p.rotY, 0);
        dummy.scale.setScalar(p.scale);
        dummy.updateMatrix();
        mesh.setMatrixAt(i, dummy.matrix);
        if (tinted) {
          const h = hash1(p.x * 0.37 + p.z * 1.13);
          if (isSpruce) {
            tint.setRGB(0.85 + h * 0.25, 0.9 + h * 0.2, 0.85 + h * 0.15);
          } else {
            tint.setRGB(0.9 + h * 0.25, 0.92 + h * 0.15, 0.75 + h * 0.2);
          }
          mesh.setColorAt(i, tint);
        }
      });
      mesh.instanceMatrix.needsUpdate = true;
      if (mesh.instanceColor) {
        mesh.instanceColor.needsUpdate = true;
      }
      mesh.castShadow = true;
      mesh.receiveShadow = true;
      mesh.computeBoundingSphere();
      group.add(mesh);
    }
  }

  return { group };
}
