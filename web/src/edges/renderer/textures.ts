import * as THREE from "three";

/**
 * Deterministic procedural PBR canvas textures (albedo + normal + roughness) for the Swedish street world.
 * Everything is generated at startup from a seeded PRNG so the game stays fully offline and reproducible.
 * When a 2D canvas context is unavailable (jsdom tests), textures fall back to blank canvases.
 */

export interface PbrTextureSet {
  readonly map: THREE.CanvasTexture;
  readonly normalMap: THREE.CanvasTexture;
  readonly roughnessMap: THREE.CanvasTexture;
}

type Rgb = readonly [number, number, number];

export function mulberry32(seed: number): () => number {
  let a = seed >>> 0;
  return () => {
    a = (a + 0x6d2b79f5) >>> 0;
    let t = a;
    t = Math.imul(t ^ (t >>> 15), t | 1);
    t ^= t + Math.imul(t ^ (t >>> 7), t | 61);
    return ((t ^ (t >>> 14)) >>> 0) / 4294967296;
  };
}

/** Tileable 2D value noise with integer period, sampled in [0, period) lattice space. */
class TileNoise {
  private readonly values: Float32Array;

  constructor(
    private readonly period: number,
    seed: number,
  ) {
    const rand = mulberry32(seed);
    this.values = new Float32Array(period * period);
    for (let i = 0; i < this.values.length; i += 1) {
      this.values[i] = rand();
    }
  }

  private at(ix: number, iy: number): number {
    const p = this.period;
    const x = ((ix % p) + p) % p;
    const y = ((iy % p) + p) % p;
    return this.values[y * p + x] ?? 0;
  }

  sample(x: number, y: number): number {
    const ix = Math.floor(x);
    const iy = Math.floor(y);
    const fx = x - ix;
    const fy = y - iy;
    const sx = fx * fx * (3 - 2 * fx);
    const sy = fy * fy * (3 - 2 * fy);
    const a = this.at(ix, iy);
    const b = this.at(ix + 1, iy);
    const c = this.at(ix, iy + 1);
    const d = this.at(ix + 1, iy + 1);
    return a + (b - a) * sx + (c - a) * sy + (a - b - c + d) * sx * sy;
  }
}

/** Tileable fractal noise in [0, 1] for uv in [0, 1). */
export class Fbm {
  private readonly layers: TileNoise[];

  constructor(
    private readonly basePeriod: number,
    private readonly octaves: number,
    seed: number,
  ) {
    this.layers = [];
    for (let o = 0; o < octaves; o += 1) {
      this.layers.push(new TileNoise(basePeriod << o, seed + o * 7919));
    }
  }

  sample(u: number, v: number): number {
    let sum = 0;
    let amp = 0.5;
    let norm = 0;
    for (let o = 0; o < this.octaves; o += 1) {
      const p = this.basePeriod << o;
      sum += (this.layers[o]?.sample(u * p, v * p) ?? 0) * amp;
      norm += amp;
      amp *= 0.5;
    }
    return sum / norm;
  }
}

function makeCanvas(width: number, height: number): {
  readonly canvas: HTMLCanvasElement;
  readonly ctx: CanvasRenderingContext2D | null;
} {
  const canvas = document.createElement("canvas");
  canvas.width = width;
  canvas.height = height;
  let ctx: CanvasRenderingContext2D | null = null;
  try {
    ctx = canvas.getContext("2d");
  } catch {
    ctx = null;
  }
  return { canvas, ctx };
}

function toTexture(
  canvas: HTMLCanvasElement,
  srgb: boolean,
  repeat = true,
): THREE.CanvasTexture {
  const texture = new THREE.CanvasTexture(canvas);
  texture.colorSpace = srgb ? THREE.SRGBColorSpace : THREE.NoColorSpace;
  if (repeat) {
    texture.wrapS = THREE.RepeatWrapping;
    texture.wrapT = THREE.RepeatWrapping;
  }
  texture.anisotropy = 8;
  texture.generateMipmaps = true;
  texture.minFilter = THREE.LinearMipmapLinearFilter;
  texture.magFilter = THREE.LinearFilter;
  return texture;
}

/**
 * Converts an alpha-cutout canvas into a DataTexture whose fully transparent texels carry the average
 * opaque colour, so mipmaps never bleed black fringes into alpha-tested foliage cards.
 */
function toAlphaCardTexture(
  canvas: HTMLCanvasElement,
  ctx: CanvasRenderingContext2D | null,
): THREE.Texture {
  if (!ctx) {
    return toTexture(canvas, true, false);
  }
  const { width, height } = canvas;
  const img = ctx.getImageData(0, 0, width, height);
  const data = img.data;
  let r = 0;
  let g = 0;
  let b = 0;
  let n = 0;
  for (let i = 0; i < data.length; i += 4) {
    if ((data[i + 3] ?? 0) > 128) {
      r += data[i] ?? 0;
      g += data[i + 1] ?? 0;
      b += data[i + 2] ?? 0;
      n += 1;
    }
  }
  const avg = n > 0 ? [r / n, g / n, b / n] : [80, 100, 60];
  const out = new Uint8Array(data.length);
  // Flip rows so the DataTexture matches the canvas orientation used by CanvasTexture (flipY).
  for (let y = 0; y < height; y += 1) {
    const src = (height - 1 - y) * width * 4;
    const dst = y * width * 4;
    for (let x = 0; x < width * 4; x += 4) {
      const a = data[src + x + 3] ?? 0;
      const k = a / 255;
      out[dst + x] = (data[src + x] ?? 0) * k + (avg[0] ?? 0) * (1 - k);
      out[dst + x + 1] = (data[src + x + 1] ?? 0) * k + (avg[1] ?? 0) * (1 - k);
      out[dst + x + 2] = (data[src + x + 2] ?? 0) * k + (avg[2] ?? 0) * (1 - k);
      out[dst + x + 3] = a;
    }
  }
  const texture = new THREE.DataTexture(out, width, height, THREE.RGBAFormat);
  texture.colorSpace = THREE.SRGBColorSpace;
  texture.generateMipmaps = true;
  texture.minFilter = THREE.LinearMipmapLinearFilter;
  texture.magFilter = THREE.LinearFilter;
  texture.anisotropy = 8;
  texture.needsUpdate = true;
  return texture;
}

interface PixelField {
  readonly width: number;
  readonly height: number;
  /** Linear albedo in 0..255 sRGB-encoded bytes, RGBA. */
  readonly albedo: Uint8ClampedArray;
  /** Height in 0..1, used to derive the normal map. */
  readonly heightField: Float32Array;
  /** Roughness 0..1. */
  readonly roughness: Float32Array;
}

function createField(width: number, height: number): PixelField {
  return {
    width,
    height,
    albedo: new Uint8ClampedArray(width * height * 4),
    heightField: new Float32Array(width * height),
    roughness: new Float32Array(width * height),
  };
}

function fieldToTextures(field: PixelField, normalStrength: number): PbrTextureSet {
  const { width, height } = field;
  const albedoCanvas = makeCanvas(width, height);
  const normalCanvas = makeCanvas(width, height);
  const roughCanvas = makeCanvas(width, height);

  if (albedoCanvas.ctx && normalCanvas.ctx && roughCanvas.ctx) {
    const albedoImg = albedoCanvas.ctx.createImageData(width, height);
    albedoImg.data.set(field.albedo);
    albedoCanvas.ctx.putImageData(albedoImg, 0, 0);

    const normalImg = normalCanvas.ctx.createImageData(width, height);
    const roughImg = roughCanvas.ctx.createImageData(width, height);
    const h = field.heightField;
    for (let y = 0; y < height; y += 1) {
      const yUp = ((y - 1 + height) % height) * width;
      const yDn = ((y + 1) % height) * width;
      const row = y * width;
      for (let x = 0; x < width; x += 1) {
        const xL = (x - 1 + width) % width;
        const xR = (x + 1) % width;
        const dx = ((h[row + xR] ?? 0) - (h[row + xL] ?? 0)) * normalStrength;
        const dy = ((h[yDn + x] ?? 0) - (h[yUp + x] ?? 0)) * normalStrength;
        const inv = 1 / Math.sqrt(dx * dx + dy * dy + 1);
        const o = (row + x) * 4;
        normalImg.data[o] = (-dx * inv * 0.5 + 0.5) * 255;
        normalImg.data[o + 1] = (dy * inv * 0.5 + 0.5) * 255;
        normalImg.data[o + 2] = (inv * 0.5 + 0.5) * 255;
        normalImg.data[o + 3] = 255;

        const r = Math.max(0, Math.min(1, field.roughness[row + x] ?? 1)) * 255;
        roughImg.data[o] = r;
        roughImg.data[o + 1] = r;
        roughImg.data[o + 2] = r;
        roughImg.data[o + 3] = 255;
      }
    }
    normalCanvas.ctx.putImageData(normalImg, 0, 0);
    roughCanvas.ctx.putImageData(roughImg, 0, 0);
  }

  return {
    map: toTexture(albedoCanvas.canvas, true),
    normalMap: toTexture(normalCanvas.canvas, false),
    roughnessMap: toTexture(roughCanvas.canvas, false),
  };
}

function setPixel(field: PixelField, idx: number, rgb: Rgb, heightValue: number, roughness: number): void {
  const o = idx * 4;
  field.albedo[o] = rgb[0];
  field.albedo[o + 1] = rgb[1];
  field.albedo[o + 2] = rgb[2];
  field.albedo[o + 3] = 255;
  field.heightField[idx] = heightValue;
  field.roughness[idx] = roughness;
}

function mix(a: Rgb, b: Rgb, t: number): Rgb {
  const k = Math.max(0, Math.min(1, t));
  return [a[0] + (b[0] - a[0]) * k, a[1] + (b[1] - a[1]) * k, a[2] + (b[2] - a[2]) * k];
}

function scale(c: Rgb, s: number): Rgb {
  return [c[0] * s, c[1] * s, c[2] * s];
}

function smoothstep(e0: number, e1: number, x: number): number {
  const t = Math.max(0, Math.min(1, (x - e0) / (e1 - e0)));
  return t * t * (3 - 2 * t);
}

/**
 * Swedish weathered asphalt, tiled square. Granite aggregate speckle, tar patches, micro cracks.
 * Tyre-wear tracks are added through vertex colours on the road meshes, so this tile stays isotropic.
 */
export function createAsphaltTextures(size = 512): PbrTextureSet {
  const field = createField(size, size);
  const rand = mulberry32(1337);
  const large = new Fbm(4, 5, 11);
  const fine = new Fbm(64, 2, 23);
  const crackNoise = new Fbm(8, 4, 37);
  const base: Rgb = [62, 64, 68];

  for (let y = 0; y < size; y += 1) {
    for (let x = 0; x < size; x += 1) {
      const u = x / size;
      const v = y / size;
      const idx = y * size + x;
      const l = large.sample(u, v);
      const f = fine.sample(u, v);
      let col = scale(base, 0.82 + l * 0.32 + (f - 0.5) * 0.18);
      let hgt = 0.5 + (f - 0.5) * 0.6;
      const rough = 0.86 + (f - 0.5) * 0.12;

      // Thin dark cracks along noise iso-lines.
      const c = crackNoise.sample(u, v);
      const crack = 1 - smoothstep(0.0, 0.012, Math.abs(c - 0.5));
      if (crack > 0) {
        col = mix(col, [30, 31, 33], crack * 0.7 * smoothstep(0.45, 0.7, l));
        hgt -= crack * 0.35 * smoothstep(0.45, 0.7, l);
      }
      setPixel(field, idx, col, hgt, rough);
    }
  }

  // Granite aggregate stones: light grey, pinkish feldspar, dark mica.
  const stones: Rgb[] = [
    [104, 103, 100],
    [116, 106, 100],
    [88, 88, 90],
    [44, 44, 46],
    [128, 126, 122],
  ];
  const stoneCount = Math.floor(size * size * 0.022);
  for (let i = 0; i < stoneCount; i += 1) {
    const cx = Math.floor(rand() * size);
    const cy = Math.floor(rand() * size);
    const r = rand() < 0.82 ? 1 : 2;
    const tone = stones[Math.floor(rand() * stones.length)] ?? stones[0] ?? [120, 120, 120];
    const fade = 0.25 + rand() * 0.4;
    for (let oy = -r; oy <= r; oy += 1) {
      for (let ox = -r; ox <= r; ox += 1) {
        if (ox * ox + oy * oy > r * r + 0.5) {
          continue;
        }
        const px = (cx + ox + size) % size;
        const py = (cy + oy + size) % size;
        const idx = py * size + px;
        const o = idx * 4;
        const cur: Rgb = [field.albedo[o] ?? 0, field.albedo[o + 1] ?? 0, field.albedo[o + 2] ?? 0];
        const col = mix(cur, tone, fade);
        field.albedo[o] = col[0];
        field.albedo[o + 1] = col[1];
        field.albedo[o + 2] = col[2];
        field.heightField[idx] = (field.heightField[idx] ?? 0.5) + 0.25;
        field.roughness[idx] = 0.7 + rand() * 0.15;
      }
    }
  }

  return fieldToTextures(field, 3.2);
}

/** Concrete sidewalk slabs (*trottoarplattor*) — 4×4 grid of 35 cm slabs per tile with grit. */
export function createSidewalkTextures(size = 512): PbrTextureSet {
  const field = createField(size, size);
  const grit = new Fbm(64, 2, 101);
  const stain = new Fbm(4, 4, 131);
  const slabs = 4;
  const slabPx = size / slabs;
  const rand = mulberry32(151);
  const slabTint: number[] = [];
  for (let i = 0; i < slabs * slabs; i += 1) {
    slabTint.push(0.93 + rand() * 0.12);
  }

  for (let y = 0; y < size; y += 1) {
    for (let x = 0; x < size; x += 1) {
      const u = x / size;
      const v = y / size;
      const idx = y * size + x;
      const sx = Math.floor(x / slabPx);
      const sy = Math.floor(y / slabPx);
      const lx = x - sx * slabPx;
      const ly = y - sy * slabPx;
      const edge = Math.min(lx, ly, slabPx - 1 - lx, slabPx - 1 - ly);
      const seam = 1 - smoothstep(0.5, 2.5, edge);
      const g = grit.sample(u, v);
      const s = stain.sample(u, v);
      const tint = slabTint[sy * slabs + sx] ?? 1;
      let col: Rgb = scale([176, 175, 170], tint * (0.9 + (g - 0.5) * 0.25) * (0.9 + s * 0.16));
      col = mix(col, [92, 92, 90], seam * 0.85);
      const hgt = 0.6 + (g - 0.5) * 0.2 - seam * 0.5;
      setPixel(field, idx, col, hgt, 0.9 - (1 - seam) * 0.04);
    }
  }
  return fieldToTextures(field, 2.4);
}

/** Grey granite curb stone (*kantsten*) with feldspar speckle and joints every ~1 m. */
export function createGraniteTextures(size = 256): PbrTextureSet {
  const field = createField(size, size);
  const rand = mulberry32(211);
  const grain = new Fbm(32, 3, 223);
  for (let y = 0; y < size; y += 1) {
    for (let x = 0; x < size; x += 1) {
      const idx = y * size + x;
      const g = grain.sample(x / size, y / size);
      const r = rand();
      let col: Rgb = scale([150, 151, 152], 0.82 + g * 0.3);
      if (r < 0.07) {
        col = [58, 58, 60];
      } else if (r < 0.12) {
        col = [178, 158, 150];
      } else if (r < 0.2) {
        col = [196, 196, 194];
      }
      const joint = 1 - smoothstep(0.5, 1.6, Math.min(x, size - 1 - x));
      col = mix(col, [70, 70, 70], joint * 0.8);
      setPixel(field, idx, col, 0.5 + (g - 0.5) * 0.4 - joint * 0.5, 0.7 + g * 0.15);
    }
  }
  return fieldToTextures(field, 2.0);
}

/** Multi-scale Nordic meadow: grass blades, clover patches, soil peeks. Tinted further by vertex colours. */
export function createMeadowTextures(size = 512): PbrTextureSet {
  const field = createField(size, size);
  const rand = mulberry32(4242);
  const patch = new Fbm(4, 5, 4243);
  const clover = new Fbm(16, 3, 4244);
  const blade = new Fbm(128, 1, 4245);
  const grassA: Rgb = [92, 116, 64];
  const grassB: Rgb = [120, 132, 74];
  const cloverC: Rgb = [72, 102, 58];
  const soil: Rgb = [102, 86, 62];

  for (let y = 0; y < size; y += 1) {
    for (let x = 0; x < size; x += 1) {
      const u = x / size;
      const v = y / size;
      const idx = y * size + x;
      const p = patch.sample(u, v);
      const c = clover.sample(u, v);
      const b = blade.sample(u, v);
      let col = mix(grassA, grassB, smoothstep(0.35, 0.7, p));
      col = mix(col, cloverC, smoothstep(0.6, 0.75, c) * 0.7);
      col = mix(col, soil, smoothstep(0.72, 0.85, 1 - p) * 0.55);
      col = scale(col, 0.78 + b * 0.38);
      setPixel(field, idx, col, b * 0.7 + p * 0.3, 0.92 + (b - 0.5) * 0.08);
    }
  }

  // Short directional grass strokes and tiny wildflower dots.
  const strokes = Math.floor(size * size * 0.06);
  for (let i = 0; i < strokes; i += 1) {
    const x0 = Math.floor(rand() * size);
    const y0 = Math.floor(rand() * size);
    const len = 2 + Math.floor(rand() * 4);
    const lean = rand() - 0.5;
    const bright = 0.75 + rand() * 0.6;
    for (let k = 0; k < len; k += 1) {
      const px = (x0 + Math.round(lean * k) + size) % size;
      const py = (y0 - k + size) % size;
      const idx = py * size + px;
      const o = idx * 4;
      field.albedo[o] = (field.albedo[o] ?? 0) * bright;
      field.albedo[o + 1] = (field.albedo[o + 1] ?? 0) * bright;
      field.albedo[o + 2] = (field.albedo[o + 2] ?? 0) * bright;
      field.heightField[idx] = (field.heightField[idx] ?? 0) + 0.2 * (bright - 0.75);
    }
  }
  const flowers: Rgb[] = [
    [235, 232, 220],
    [236, 206, 70],
    [150, 120, 200],
  ];
  for (let i = 0; i < size * 0.6; i += 1) {
    const px = Math.floor(rand() * size);
    const py = Math.floor(rand() * size);
    const col = flowers[Math.floor(rand() * flowers.length)] ?? [235, 232, 220];
    const o = (py * size + px) * 4;
    field.albedo[o] = col[0];
    field.albedo[o + 1] = col[1];
    field.albedo[o + 2] = col[2];
  }
  return fieldToTextures(field, 2.0);
}

/**
 * Faluröd vertical board-and-batten timber siding (one tile ≈ 1.6 m wide, 8 boards).
 * The red is baked into the albedo so walls use `color: white`.
 */
export function createFaluSidingTextures(size = 256): PbrTextureSet {
  const field = createField(size, size);
  const grain = new Fbm(4, 4, 3011);
  const weather = new Fbm(2, 4, 3013);
  const boards = 8;
  const boardPx = size / boards;
  const rand = mulberry32(3017);
  const tints: number[] = [];
  for (let i = 0; i < boards; i += 1) {
    tints.push(0.9 + rand() * 0.18);
  }
  const falu: Rgb = [128, 40, 34];
  for (let y = 0; y < size; y += 1) {
    for (let x = 0; x < size; x += 1) {
      const idx = y * size + x;
      const b = Math.floor(x / boardPx);
      const lx = x - b * boardPx;
      const batten = lx < boardPx * 0.22;
      const groove = 1 - smoothstep(0, 1.5, Math.min(Math.abs(lx - boardPx * 0.22), lx));
      // Stretched noise for wood grain along the vertical boards.
      const g = grain.sample(x / size * 6, y / size * 0.5);
      const w = weather.sample(x / size, y / size);
      let col = scale(falu, (tints[b] ?? 1) * (0.86 + g * 0.24) * (0.92 + w * 0.14));
      if (batten) {
        col = scale(col, 1.08);
      }
      col = mix(col, [52, 16, 14], groove * 0.8);
      const hgt = (batten ? 0.85 : 0.5) + (g - 0.5) * 0.08 - groove * 0.4;
      setPixel(field, idx, col, hgt, 0.86 + w * 0.1);
    }
  }
  return fieldToTextures(field, 4.0);
}

/** Fine Swedish stucco render (*puts*), neutral white so walls are tinted via material colour. */
export function createPlasterTextures(size = 256): PbrTextureSet {
  const field = createField(size, size);
  const fine = new Fbm(64, 2, 5011);
  const blotch = new Fbm(4, 4, 5013);
  for (let y = 0; y < size; y += 1) {
    for (let x = 0; x < size; x += 1) {
      const idx = y * size + x;
      const f = fine.sample(x / size, y / size);
      const b = blotch.sample(x / size, y / size);
      // Slight grime streaks running down from sills.
      const streak = blotch.sample(x / size * 3, y / size * 0.15);
      const shade = 0.9 + (f - 0.5) * 0.12 + (b - 0.5) * 0.1 - smoothstep(0.62, 0.8, streak) * 0.08;
      const v = 235 * shade;
      setPixel(field, idx, [v, v * 0.99, v * 0.97], f, 0.9);
    }
  }
  return fieldToTextures(field, 2.5);
}

/** Dark concrete roof tiles (*betongpannor*), rows of curved tiles. Tile ≈ 2 m × 2 m. */
export function createRoofTileTextures(size = 256): PbrTextureSet {
  const field = createField(size, size);
  const grain = new Fbm(16, 3, 7011);
  const moss = new Fbm(4, 4, 7013);
  const cols = 6;
  const rows = 6;
  const cw = size / cols;
  const rh = size / rows;
  for (let y = 0; y < size; y += 1) {
    for (let x = 0; x < size; x += 1) {
      const idx = y * size + x;
      const row = Math.floor(y / rh);
      const ly = (y - row * rh) / rh;
      const offset = row % 2 === 0 ? 0 : cw / 2;
      const lx = (((x + offset) % cw) + cw) % cw / cw;
      const wave = Math.sin(lx * Math.PI);
      const lip = smoothstep(0.82, 1.0, ly);
      const g = grain.sample(x / size, y / size);
      const m = moss.sample(x / size, y / size);
      let col: Rgb = scale([62, 64, 68], 0.75 + wave * 0.35 + (g - 0.5) * 0.15);
      col = scale(col, 1 - lip * 0.5);
      col = mix(col, [74, 82, 56], smoothstep(0.65, 0.85, m) * 0.5);
      setPixel(field, idx, col, wave * 0.6 + ly * 0.3 - lip * 0.6, 0.75 + g * 0.15);
    }
  }
  return fieldToTextures(field, 3.5);
}

/** Silver birch bark (*björk*): chalk white with black horizontal lenticels and dark base. Wraps around U. */
export function createBirchBarkTexture(): THREE.CanvasTexture {
  const { canvas, ctx } = makeCanvas(128, 512);
  if (ctx) {
    const rand = mulberry32(881);
    const grad = ctx.createLinearGradient(0, 0, 0, 512);
    grad.addColorStop(0, "#ecebe6");
    grad.addColorStop(0.75, "#e2ded4");
    grad.addColorStop(0.9, "#9b958a");
    grad.addColorStop(1, "#3e3a35");
    ctx.fillStyle = grad;
    ctx.fillRect(0, 0, 128, 512);
    for (let i = 0; i < 140; i += 1) {
      const y = rand() * 460;
      const w = 6 + rand() * 34;
      const x = rand() * 128;
      const h = 1 + rand() * 3.5;
      ctx.fillStyle = `rgba(28, 26, 24, ${0.6 + rand() * 0.4})`;
      ctx.beginPath();
      ctx.ellipse(x, y, w / 2, h / 2, 0, 0, Math.PI * 2);
      ctx.fill();
      // Wrap seam.
      if (x + w / 2 > 128) {
        ctx.beginPath();
        ctx.ellipse(x - 128, y, w / 2, h / 2, 0, 0, Math.PI * 2);
        ctx.fill();
      }
    }
    for (let i = 0; i < 40; i += 1) {
      ctx.fillStyle = `rgba(160, 150, 130, ${0.15 + rand() * 0.2})`;
      ctx.fillRect(rand() * 128, rand() * 512, 2 + rand() * 6, 10 + rand() * 40);
    }
  }
  const tex = toTexture(canvas, true);
  return tex;
}

/** Rough brown-grey conifer bark with vertical fissures. */
export function createConiferBarkTexture(): THREE.CanvasTexture {
  const { canvas, ctx } = makeCanvas(64, 256);
  if (ctx) {
    const rand = mulberry32(991);
    ctx.fillStyle = "#4a3b2f";
    ctx.fillRect(0, 0, 64, 256);
    for (let i = 0; i < 220; i += 1) {
      const shade = 40 + Math.floor(rand() * 50);
      ctx.fillStyle = `rgb(${shade + 20}, ${shade + 8}, ${shade})`;
      ctx.fillRect(rand() * 64, rand() * 256, 2 + rand() * 5, 6 + rand() * 30);
    }
    for (let i = 0; i < 18; i += 1) {
      ctx.fillStyle = "rgba(20, 14, 10, 0.7)";
      ctx.fillRect(rand() * 64, 0, 1 + rand() * 1.5, 256);
    }
  }
  return toTexture(canvas, true);
}

/**
 * Alpha-tested spruce bough card: drooping central twig with dense short needle strokes.
 * Rendered on crossed quads around each tier of the tree.
 */
export function createSpruceBoughTexture(): THREE.Texture {
  const w = 256;
  const h = 256;
  const { canvas, ctx } = makeCanvas(w, h);
  if (ctx) {
    const rand = mulberry32(1201);
    ctx.clearRect(0, 0, w, h);
    ctx.lineCap = "round";
    const drawBranch = (x0: number, y0: number, len: number, angle: number, droop: number, depth: number): void => {
      const steps = 14;
      let x = x0;
      let y = y0;
      let a = angle;
      for (let i = 0; i < steps; i += 1) {
        const seg = len / steps;
        const nx = x + Math.cos(a) * seg;
        const ny = y + Math.sin(a) * seg;
        ctx.strokeStyle = depth === 0 ? "#3a2c20" : "#2c3b26";
        ctx.lineWidth = depth === 0 ? 3 - i * 0.15 : 1.4;
        ctx.beginPath();
        ctx.moveTo(x, y);
        ctx.lineTo(nx, ny);
        ctx.stroke();
        // Needles.
        const needleLen = (depth === 0 ? 12 : 8) * (1 - i / (steps * 1.4));
        for (let n = 0; n < 6; n += 1) {
          const side = n % 2 === 0 ? 1 : -1;
          const na = a + side * (0.9 + rand() * 0.5) + 0.25;
          const g = 50 + Math.floor(rand() * 45);
          ctx.strokeStyle = `rgb(${Math.floor(g * 0.45)}, ${g + 20}, ${Math.floor(g * 0.5)})`;
          ctx.lineWidth = 1.2;
          const sx = x + (nx - x) * (n / 6);
          const sy = y + (ny - y) * (n / 6);
          ctx.beginPath();
          ctx.moveTo(sx, sy);
          ctx.lineTo(sx + Math.cos(na) * needleLen, sy + Math.sin(na) * needleLen);
          ctx.stroke();
        }
        if (depth === 0 && i % 3 === 1 && i < steps - 2) {
          drawBranch(nx, ny, len * 0.38 * (1 - i / steps), a - 0.7, droop, 1);
          drawBranch(nx, ny, len * 0.38 * (1 - i / steps), a + 0.7, droop, 1);
        }
        x = nx;
        y = ny;
        a += droop;
      }
    };
    // Main bough runs left-to-right across the card, drooping downward at the tip.
    drawBranch(4, h * 0.38, w * 0.95, -0.12, 0.028, 0);
    drawBranch(10, h * 0.55, w * 0.7, 0.05, 0.03, 0);
  }
  return toAlphaCardTexture(canvas, ctx);
}

/** Alpha-tested birch leaf cluster card: dozens of small serrated leaves on thin hanging twigs. */
export function createBirchLeafTexture(): THREE.Texture {
  const size = 256;
  const { canvas, ctx } = makeCanvas(size, size);
  if (ctx) {
    const rand = mulberry32(1301);
    ctx.clearRect(0, 0, size, size);
    const leafColors = ["#5f8a3c", "#6e9a45", "#4f7a33", "#7aa64e", "#577f37"];
    for (let i = 0; i < 12; i += 1) {
      const x0 = size * (0.15 + rand() * 0.7);
      const y0 = size * (0.05 + rand() * 0.2);
      const len = size * (0.5 + rand() * 0.4);
      ctx.strokeStyle = "rgba(70, 55, 40, 0.9)";
      ctx.lineWidth = 1;
      ctx.beginPath();
      ctx.moveTo(x0, y0);
      const x1 = x0 + (rand() - 0.5) * 50;
      ctx.quadraticCurveTo(x0 + (rand() - 0.5) * 40, y0 + len * 0.5, x1, y0 + len);
      ctx.stroke();
      for (let k = 0; k < 16; k += 1) {
        const t = k / 16;
        const lx = x0 + (x1 - x0) * t + (rand() - 0.5) * 30;
        const ly = y0 + len * t + (rand() - 0.5) * 14;
        const r = 8 + rand() * 6;
        ctx.save();
        ctx.translate(lx, ly);
        ctx.rotate((rand() - 0.5) * 1.8 + Math.PI / 2);
        ctx.fillStyle = leafColors[Math.floor(rand() * leafColors.length)] ?? "#5f8a3c";
        ctx.beginPath();
        ctx.moveTo(0, -r);
        ctx.quadraticCurveTo(r * 0.75, -r * 0.1, 0, r);
        ctx.quadraticCurveTo(-r * 0.75, -r * 0.1, 0, -r);
        ctx.fill();
        ctx.restore();
      }
    }
  }
  return toAlphaCardTexture(canvas, ctx);
}

/** Alpha grass tuft card (a fan of blades) for roadside instanced tufts. */
export function createGrassTuftTexture(): THREE.Texture {
  const w = 128;
  const h = 128;
  const { canvas, ctx } = makeCanvas(w, h);
  if (ctx) {
    const rand = mulberry32(1401);
    ctx.clearRect(0, 0, w, h);
    for (let i = 0; i < 46; i += 1) {
      const x0 = w * (0.3 + rand() * 0.4);
      const lean = (rand() - 0.5) * 70;
      const top = h * (0.05 + rand() * 0.45);
      const g = 90 + Math.floor(rand() * 60);
      ctx.strokeStyle = `rgb(${Math.floor(g * 0.62 + rand() * 30)}, ${g}, ${Math.floor(g * 0.42)})`;
      ctx.lineWidth = 1.5 + rand() * 1.5;
      ctx.beginPath();
      ctx.moveTo(x0, h);
      ctx.quadraticCurveTo(x0 + lean * 0.3, (h + top) / 2, x0 + lean, top);
      ctx.stroke();
    }
    // A couple of yellow/white wildflowers.
    for (let i = 0; i < 3; i += 1) {
      ctx.fillStyle = i === 0 ? "#f2f0e6" : "#e8c640";
      ctx.beginPath();
      ctx.arc(w * (0.25 + rand() * 0.5), h * (0.1 + rand() * 0.3), 3, 0, Math.PI * 2);
      ctx.fill();
    }
  }
  return toAlphaCardTexture(canvas, ctx);
}

/** Soft radial dark blob used as a contact / ambient-occlusion shadow under vehicles. */
export function createContactShadowTexture(): THREE.CanvasTexture {
  const size = 128;
  const { canvas, ctx } = makeCanvas(size, size);
  if (ctx) {
    const grad = ctx.createRadialGradient(size / 2, size / 2, size * 0.08, size / 2, size / 2, size / 2);
    grad.addColorStop(0, "rgba(0, 0, 0, 0.85)");
    grad.addColorStop(0.45, "rgba(0, 0, 0, 0.6)");
    grad.addColorStop(0.8, "rgba(0, 0, 0, 0.18)");
    grad.addColorStop(1, "rgba(0, 0, 0, 0)");
    ctx.fillStyle = grad;
    ctx.fillRect(0, 0, size, size);
  }
  return toTexture(canvas, true, false);
}

/**
 * Creates a ground-hugging contact shadow mesh (a stretched radial gradient on a plane, lying in XZ).
 * `width`/`length` are the footprint in metres; the caller positions it ~2 cm above the ground.
 */
export function createContactShadowMaterial(texture: THREE.Texture, opacity = 0.75): THREE.MeshBasicMaterial {
  return new THREE.MeshBasicMaterial({
    map: texture,
    transparent: true,
    opacity,
    depthWrite: false,
    color: 0x000000,
    polygonOffset: true,
    polygonOffsetFactor: -4,
    polygonOffsetUnits: -4,
    toneMapped: false,
  });
}

/** Fine pebbled leather / soft-touch grain as a tiling normal map (for dash pads, wheel rims, bolsters). */
export function createLeatherGrainNormalTexture(size = 256): THREE.CanvasTexture {
  const field = createField(size, size);
  const cells = new Fbm(48, 2, 9011);
  const micro = new Fbm(128, 1, 9013);
  for (let i = 0; i < size * size; i += 1) {
    const x = i % size;
    const y = Math.floor(i / size);
    const c = cells.sample(x / size, y / size);
    const m = micro.sample(x / size, y / size);
    const pebble = Math.abs(c - 0.5) * 2;
    setPixel(field, i, [128, 128, 128], pebble * 0.8 + m * 0.2, 0.7);
  }
  return fieldToTextures(field, 1.6).normalMap;
}

/**
 * Multi-pane window: sky/interior reflection gradient with white mullions. Used as `map` on window glass
 * so façades get believable recessed windows without extra geometry.
 */
export function createWindowTexture(): THREE.CanvasTexture {
  const w = 128;
  const h = 160;
  const { canvas, ctx } = makeCanvas(w, h);
  if (ctx) {
    const grad = ctx.createLinearGradient(0, 0, w * 0.3, h);
    grad.addColorStop(0, "#9fb6c8");
    grad.addColorStop(0.35, "#5d7387");
    grad.addColorStop(0.55, "#2a3440");
    grad.addColorStop(1, "#1c232b");
    ctx.fillStyle = grad;
    ctx.fillRect(0, 0, w, h);
    // Curtain hint on one side.
    ctx.fillStyle = "rgba(220, 210, 190, 0.35)";
    ctx.fillRect(4, 4, 18, h - 8);
    // Mullions: two-by-two panes (classic Swedish *spröjsat* window).
    ctx.fillStyle = "#f1eee7";
    ctx.fillRect(0, 0, w, 6);
    ctx.fillRect(0, h - 6, w, 6);
    ctx.fillRect(0, 0, 6, h);
    ctx.fillRect(w - 6, 0, 6, h);
    ctx.fillRect(w / 2 - 3, 0, 6, h);
    ctx.fillRect(0, h * 0.42, w, 5);
  }
  return toTexture(canvas, true, false);
}
