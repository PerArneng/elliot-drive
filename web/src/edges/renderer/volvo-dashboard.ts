import * as THREE from "three";
import { DRIVER_SEAT_OFFSET_X, MAX_REFERENCE_SPEED_MPS } from "../../core/camera";
import type { DriveGear, DriveSnapshot } from "../../types/drive";
import { createLeatherGrainNormalTexture } from "./textures";

export interface VolvoDashboardRig {
  readonly group: THREE.Group;
  readonly bodyPaintMaterial: THREE.MeshStandardMaterial;
  update(snapshot: DriveSnapshot): void;
  dispose(): void;
}

export interface VolvoDashboardOptions {
  readonly bodyPaintMaterial?: THREE.MeshStandardMaterial;
}

const MAX_SPEEDO_KMH = 220;
const SPEEDO_MIN_ANGLE_RAD = (Math.PI * 3) / 4; // 7:30 o'clock (0 km/h)
const SPEEDO_SWEEP_RAD = Math.PI * 1.5; // 270 deg clockwise sweep
const TACH_MIN_ANGLE_RAD = (Math.PI * 3) / 4;
const TACH_SWEEP_RAD = Math.PI * 1.42;

const STEERING_WHEEL_RATIO = 2.6;
const MAX_STEERING_WHEEL_RAD = 2.2;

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

function makeCanvasTexture(
  width: number,
  height: number,
  draw: (ctx: CanvasRenderingContext2D, w: number, h: number) => void,
  textures: THREE.Texture[],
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
  textures.push(texture);
  return texture;
}

/**
 * Light-grey woven headliner / pillar fabric with a soft top-to-bottom light falloff so the
 * A-pillars and header read as shaded cloth instead of flat cream plastic.
 */
function createHeadlinerFabricTexture(textures: THREE.Texture[]): THREE.CanvasTexture {
  const size = 128;
  const canvas = document.createElement("canvas");
  canvas.width = size;
  canvas.height = size;
  const ctx = canvas.getContext("2d");
  if (ctx) {
    const grad = ctx.createLinearGradient(0, 0, 0, size);
    grad.addColorStop(0, "#8c8a86");
    grad.addColorStop(0.5, "#7d7b77");
    grad.addColorStop(1, "#66645f");
    ctx.fillStyle = grad;
    ctx.fillRect(0, 0, size, size);
    let seed = 7177;
    const rand = (): number => {
      seed = (seed * 16807) % 2147483647;
      return (seed - 1) / 2147483646;
    };
    // Fine woven cross-hatch.
    for (let y = 0; y < size; y += 2) {
      ctx.fillStyle = `rgba(40, 38, 36, ${0.05 + rand() * 0.05})`;
      ctx.fillRect(0, y, size, 1);
    }
    for (let x = 0; x < size; x += 2) {
      ctx.fillStyle = `rgba(255, 252, 245, ${0.03 + rand() * 0.04})`;
      ctx.fillRect(x, 0, 1, size);
    }
    // Fibre speckle.
    for (let i = 0; i < 900; i += 1) {
      const shade = rand() > 0.5 ? "rgba(255,255,255,0.08)" : "rgba(0,0,0,0.1)";
      ctx.fillStyle = shade;
      ctx.fillRect(Math.floor(rand() * size), Math.floor(rand() * size), 1, 1);
    }
  }
  const texture = new THREE.CanvasTexture(canvas);
  texture.colorSpace = THREE.SRGBColorSpace;
  texture.wrapS = THREE.RepeatWrapping;
  texture.wrapT = THREE.RepeatWrapping;
  textures.push(texture);
  return texture;
}

function createWalnutTexture(textures: THREE.Texture[]): THREE.CanvasTexture {
  return makeCanvasTexture(
    256,
    128,
    (ctx, w, h) => {
      const base = ctx.createLinearGradient(0, 0, w, h);
      base.addColorStop(0, "#3b1b10");
      base.addColorStop(0.5, "#4c2415");
      base.addColorStop(1, "#2f140b");
      ctx.fillStyle = base;
      ctx.fillRect(0, 0, w, h);

      // Soft horizontal dark burl/walnut wood grain waves.
      for (let i = 0; i < 42; i += 1) {
        const yBase = (i / 42) * h;
        const alpha = 0.08 + (i % 5) * 0.03;
        ctx.strokeStyle = i % 3 === 0 ? `rgba(22, 8, 4, ${alpha})` : `rgba(116, 62, 34, ${alpha})`;
        ctx.lineWidth = 1.5 + (i % 4) * 0.8;
        ctx.beginPath();
        for (let x = 0; x <= w; x += 8) {
          const wave = Math.sin(x * 0.035 + i * 0.7) * 4.5 + Math.cos(x * 0.015 + i * 0.3) * 2.5;
          if (x === 0) {
            ctx.moveTo(x, yBase + wave);
          } else {
            ctx.lineTo(x, yBase + wave);
          }
        }
        ctx.stroke();
      }
      // Subtle glossy horizontal burl band.
      const sheen = ctx.createLinearGradient(0, 0, 0, h);
      sheen.addColorStop(0, "rgba(255,215,180,0.08)");
      sheen.addColorStop(0.45, "rgba(255,215,180,0.0)");
      sheen.addColorStop(1, "rgba(0,0,0,0.2)");
      ctx.fillStyle = sheen;
      ctx.fillRect(0, 0, w, h);
    },
    textures,
  );
}

function createBrushedAluminumTexture(textures: THREE.Texture[]): THREE.CanvasTexture {
  return makeCanvasTexture(
    256,
    128,
    (ctx, w, h) => {
      const grad = ctx.createLinearGradient(0, 0, 0, h);
      grad.addColorStop(0, "#c8cdd3");
      grad.addColorStop(0.5, "#b3b8be");
      grad.addColorStop(1, "#a2a7ae");
      ctx.fillStyle = grad;
      ctx.fillRect(0, 0, w, h);
      for (let y = 0; y < h; y += 2) {
        const shade = (y * 17) % 10 < 5 ? "rgba(255,255,255,0.06)" : "rgba(0,0,0,0.045)";
        ctx.fillStyle = shade;
        ctx.fillRect(0, y, w, 1);
      }
    },
    textures,
  );
}

function createSpeedometerFaceTexture(textures: THREE.Texture[]): THREE.CanvasTexture {
  return makeCanvasTexture(
    256,
    256,
    (ctx, w, h) => {
      const cx = w / 2;
      const cy = h / 2;
      const r = w * 0.48;

      const bg = ctx.createRadialGradient(cx, cy, r * 0.1, cx, cy, r);
      bg.addColorStop(0, "#1c2026");
      bg.addColorStop(0.82, "#12151a");
      bg.addColorStop(1, "#2a2f36");
      ctx.fillStyle = bg;
      ctx.beginPath();
      ctx.arc(cx, cy, r, 0, Math.PI * 2);
      ctx.fill();

      // Subtle inner metallic ring characteristic of 2008 Volvo V70 cluster.
      ctx.strokeStyle = "rgba(195,205,215,0.35)";
      ctx.lineWidth = 2;
      ctx.beginPath();
      ctx.arc(cx, cy, r * 0.68, 0, Math.PI * 2);
      ctx.stroke();

      // Tick marks & numbers 0..220 km/h.
      const totalMajor = 11;
      for (let i = 0; i <= totalMajor * 2; i += 1) {
        const frac = i / (totalMajor * 2);
        const angle = (Math.PI * 3) / 4 + frac * Math.PI * 1.5;
        const isMajor = i % 2 === 0;
        const inner = isMajor ? r * 0.72 : r * 0.8;
        const outer = r * 0.89;
        ctx.strokeStyle = isMajor ? "#f2f6fa" : "rgba(220,228,236,0.65)";
        ctx.lineWidth = isMajor ? 3.5 : 1.8;
        ctx.beginPath();
        ctx.moveTo(cx + Math.cos(angle) * inner, cy + Math.sin(angle) * inner);
        ctx.lineTo(cx + Math.cos(angle) * outer, cy + Math.sin(angle) * outer);
        ctx.stroke();

        if (isMajor && i % 4 === 0) {
          const val = i * 10;
          const tr = r * 0.54;
          ctx.fillStyle = "#eaf0f6";
          ctx.font = "bold 20px sans-serif";
          ctx.textAlign = "center";
          ctx.textBaseline = "middle";
          ctx.fillText(String(val), cx + Math.cos(angle) * tr, cy + Math.sin(angle) * tr);
        }
      }

      ctx.fillStyle = "#9aa7b4";
      ctx.font = "600 16px sans-serif";
      ctx.textAlign = "center";
      ctx.fillText("km/h", cx, cy + r * 0.38);
    },
    textures,
  );
}

function createTachometerFaceTexture(textures: THREE.Texture[]): THREE.CanvasTexture {
  return makeCanvasTexture(
    256,
    256,
    (ctx, w, h) => {
      const cx = w / 2;
      const cy = h / 2;
      const r = w * 0.48;

      const bg = ctx.createRadialGradient(cx, cy, r * 0.1, cx, cy, r);
      bg.addColorStop(0, "#1c2026");
      bg.addColorStop(0.82, "#12151a");
      bg.addColorStop(1, "#2a2f36");
      ctx.fillStyle = bg;
      ctx.beginPath();
      ctx.arc(cx, cy, r, 0, Math.PI * 2);
      ctx.fill();

      // Redline arc (6..7 x1000 RPM).
      ctx.strokeStyle = "#e03131";
      ctx.lineWidth = 6;
      ctx.beginPath();
      ctx.arc(cx, cy, r * 0.86, (Math.PI * 3) / 4 + (6 / 7) * Math.PI * 1.42, (Math.PI * 3) / 4 + Math.PI * 1.42);
      ctx.stroke();

      ctx.strokeStyle = "rgba(195,205,215,0.35)";
      ctx.lineWidth = 2;
      ctx.beginPath();
      ctx.arc(cx, cy, r * 0.68, 0, Math.PI * 2);
      ctx.stroke();

      for (let i = 0; i <= 14; i += 1) {
        const frac = i / 14;
        const angle = (Math.PI * 3) / 4 + frac * Math.PI * 1.42;
        const isMajor = i % 2 === 0;
        const inner = isMajor ? r * 0.72 : r * 0.8;
        const outer = r * 0.89;
        const inRed = i >= 12;
        ctx.strokeStyle = inRed ? "#ff4d4f" : isMajor ? "#f2f6fa" : "rgba(220,228,236,0.65)";
        ctx.lineWidth = isMajor ? 3.5 : 1.8;
        ctx.beginPath();
        ctx.moveTo(cx + Math.cos(angle) * inner, cy + Math.sin(angle) * inner);
        ctx.lineTo(cx + Math.cos(angle) * outer, cy + Math.sin(angle) * outer);
        ctx.stroke();

        if (isMajor) {
          const val = i / 2;
          const tr = r * 0.54;
          ctx.fillStyle = inRed ? "#ff6b6b" : "#eaf0f6";
          ctx.font = "bold 20px sans-serif";
          ctx.textAlign = "center";
          ctx.textBaseline = "middle";
          ctx.fillText(String(val), cx + Math.cos(angle) * tr, cy + Math.sin(angle) * tr);
        }
      }

      // Dark inset digital gear window box.
      ctx.fillStyle = "#0a0e12";
      ctx.fillRect(cx - 28, cy + 28, 56, 40);
      ctx.strokeStyle = "rgba(180,195,205,0.4)";
      ctx.lineWidth = 1.5;
      ctx.strokeRect(cx - 28, cy + 28, 56, 40);

      ctx.fillStyle = "#9aa7b4";
      ctx.font = "600 13px sans-serif";
      ctx.textAlign = "center";
      ctx.fillText("x1000 r/min", cx, cy - r * 0.24);
    },
    textures,
  );
}

function createRadioLcdTexture(textures: THREE.Texture[]): THREE.CanvasTexture {
  return makeCanvasTexture(
    256,
    96,
    (ctx, w, h) => {
      ctx.fillStyle = "#0d1a14";
      ctx.fillRect(0, 0, w, h);
      ctx.strokeStyle = "#2b4236";
      ctx.lineWidth = 4;
      ctx.strokeRect(2, 2, w - 4, h - 4);

      ctx.fillStyle = "#8ce0a8";
      ctx.font = "bold 18px monospace";
      ctx.textAlign = "center";
      ctx.fillText("VOLVO AUDIO", w / 2, 34);
      ctx.fillStyle = "#c8f5d6";
      ctx.font = "600 16px monospace";
      ctx.fillText("FM1  104.3 MHz", w / 2, 62);
      ctx.fillStyle = "#5aa878";
      ctx.font = "12px monospace";
      ctx.fillText("20°C        AUTO", w / 2, 82);
    },
    textures,
  );
}

function createClimateDiagramTexture(textures: THREE.Texture[]): THREE.CanvasTexture {
  return makeCanvasTexture(
    128,
    96,
    (ctx, w, h) => {
      ctx.fillStyle = "#181a1e";
      ctx.fillRect(0, 0, w, h);
      // Simple seated figure airflow icon like the 2008 V70 center panel.
      ctx.strokeStyle = "#dce4ec";
      ctx.lineWidth = 4;
      ctx.lineCap = "round";
      // Head
      ctx.beginPath();
      ctx.arc(68, 26, 7, 0, Math.PI * 2);
      ctx.stroke();
      // Torso & legs
      ctx.beginPath();
      ctx.moveTo(64, 38);
      ctx.lineTo(54, 62);
      ctx.lineTo(36, 62);
      ctx.lineTo(30, 80);
      ctx.stroke();
      // Green airflow arrows
      ctx.fillStyle = "#48d178";
      ctx.fillRect(14, 18, 26, 6);
      ctx.fillRect(14, 42, 22, 6);
      ctx.fillRect(14, 70, 20, 6);
    },
    textures,
  );
}

function createVolvoIronMarkTexture(textures: THREE.Texture[]): THREE.CanvasTexture {
  return makeCanvasTexture(
    128,
    128,
    (ctx, w, h) => {
      const cx = w / 2;
      const cy = h / 2;
      ctx.fillStyle = "#25282c";
      ctx.fillRect(0, 0, w, h);

      // Diagonal silver slash (bottom-left to top-right).
      ctx.strokeStyle = "#d9dfe6";
      ctx.lineWidth = 8;
      ctx.beginPath();
      ctx.moveTo(cx - 44, cy + 44);
      ctx.lineTo(cx + 42, cy - 42);
      ctx.stroke();

      // Top-right arrow tip.
      ctx.fillStyle = "#e6ecf2";
      ctx.beginPath();
      ctx.moveTo(cx + 50, cy - 50);
      ctx.lineTo(cx + 28, cy - 46);
      ctx.lineTo(cx + 46, cy - 28);
      ctx.closePath();
      ctx.fill();

      // Silver circular iron-mark ring.
      ctx.strokeStyle = "#dce2e8";
      ctx.lineWidth = 10;
      ctx.beginPath();
      ctx.arc(cx, cy, 40, 0, Math.PI * 2);
      ctx.stroke();

      // Dark blue horizontal VOLVO crossbar.
      ctx.fillStyle = "#163b70";
      ctx.fillRect(cx - 46, cy - 11, 92, 22);
      ctx.strokeStyle = "#d9dfe6";
      ctx.lineWidth = 2;
      ctx.strokeRect(cx - 46, cy - 11, 92, 22);

      ctx.fillStyle = "#f2f6fb";
      ctx.font = "bold 16px sans-serif";
      ctx.textAlign = "center";
      ctx.textBaseline = "middle";
      ctx.fillText("VOLVO", cx, cy + 1);
    },
    textures,
  );
}

function drawGearWindowCanvas(
  ctx: CanvasRenderingContext2D,
  w: number,
  h: number,
  gear: DriveGear,
): void {
  ctx.fillStyle = "#080c10";
  ctx.fillRect(0, 0, w, h);

  const label = gear === "drive" ? "D" : gear === "reverse" ? "R" : "P";
  const color = gear === "drive" ? "#2cf070" : gear === "reverse" ? "#ffb020" : "#ff6b6b";

  ctx.fillStyle = color;
  ctx.font = "bold 46px monospace";
  ctx.textAlign = "center";
  ctx.textBaseline = "middle";
  ctx.fillText(label, w / 2, h / 2 + 2);
}

function createAirVentGroup(
  width: number,
  height: number,
  chromeMat: THREE.Material,
  darkRecessMat: THREE.Material,
  slatMat: THREE.Material,
  trackGeo: <T extends THREE.BufferGeometry>(geo: T) => T,
): THREE.Group {
  const vent = new THREE.Group();

  const outerBezel = new THREE.Mesh(
    trackGeo(new THREE.BoxGeometry(width + 0.018, height + 0.014, 0.018)),
    chromeMat,
  );
  vent.add(outerBezel);

  const recess = new THREE.Mesh(
    trackGeo(new THREE.BoxGeometry(width, height, 0.022)),
    darkRecessMat,
  );
  recess.position.z = 0.002;
  vent.add(recess);

  const slatCount = 3;
  const slatGeo = trackGeo(new THREE.BoxGeometry(width - 0.008, 0.0045, 0.024));
  for (let i = 0; i < slatCount; i += 1) {
    const t = i / (slatCount - 1) - 0.5;
    const slat = new THREE.Mesh(slatGeo, slatMat);
    slat.position.set(0, t * (height - 0.016), 0.004);
    vent.add(slat);
  }

  // Tiny center thumb adjuster tab.
  const tab = new THREE.Mesh(trackGeo(new THREE.BoxGeometry(0.018, 0.009, 0.028)), chromeMat);
  tab.position.z = 0.006;
  vent.add(tab);

  return vent;
}

function createSpeakerGrilleTexture(textures: THREE.Texture[]): THREE.CanvasTexture {
  return makeCanvasTexture(
    128,
    128,
    (ctx, w, h) => {
      const cx = w / 2;
      const cy = h / 2;
      const r = w * 0.48;

      ctx.fillStyle = "#121417";
      ctx.fillRect(0, 0, w, h);

      const bg = ctx.createRadialGradient(cx, cy, r * 0.1, cx, cy, r);
      bg.addColorStop(0, "#1c1f24");
      bg.addColorStop(0.85, "#15171b");
      bg.addColorStop(1, "#0d0f12");
      ctx.fillStyle = bg;
      ctx.beginPath();
      ctx.arc(cx, cy, r, 0, Math.PI * 2);
      ctx.fill();

      // Perforated Volvo door speaker mesh pattern.
      ctx.fillStyle = "#08090b";
      const step = 6;
      for (let y = step; y < h; y += step) {
        for (let x = step; x < w; x += step) {
          const dx = x - cx;
          const dy = y - cy;
          if (dx * dx + dy * dy < (r - 6) * (r - 6)) {
            ctx.beginPath();
            ctx.arc(x + ((Math.round(y / step) % 2) * step) / 2, y, 1.5, 0, Math.PI * 2);
            ctx.fill();
          }
        }
      }

      // Subtle inner speaker cone shadow behind mesh.
      const cone = ctx.createRadialGradient(cx, cy, r * 0.05, cx, cy, r * 0.42);
      cone.addColorStop(0, "rgba(255,255,255,0.06)");
      cone.addColorStop(1, "rgba(0,0,0,0)");
      ctx.fillStyle = cone;
      ctx.beginPath();
      ctx.arc(cx, cy, r * 0.42, 0, Math.PI * 2);
      ctx.fill();
    },
    textures,
  );
}

function createWingMirrorGlassTexture(textures: THREE.Texture[]): THREE.CanvasTexture {
  return makeCanvasTexture(
    128,
    96,
    (ctx, w, h) => {
      // Soft Nordic sky-to-road mirror reflection tint.
      const sky = ctx.createLinearGradient(0, 0, 0, h * 0.56);
      sky.addColorStop(0, "#5e83a6");
      sky.addColorStop(0.65, "#94b5d1");
      sky.addColorStop(1, "#c2d4e2");
      ctx.fillStyle = sky;
      ctx.fillRect(0, 0, w, h * 0.56);

      // Distant muted pine horizon band.
      ctx.fillStyle = "#485c52";
      ctx.fillRect(0, h * 0.52, w, h * 0.07);

      // Reflected dark asphalt road receding toward horizon.
      const road = ctx.createLinearGradient(0, h * 0.58, 0, h);
      road.addColorStop(0, "#4c5056");
      road.addColorStop(1, "#2a2d32");
      ctx.fillStyle = road;
      ctx.fillRect(0, h * 0.58, w, h * 0.42);

      // Faint lane edge line in reflection.
      ctx.strokeStyle = "rgba(220,226,232,0.45)";
      ctx.lineWidth = 2;
      ctx.beginPath();
      ctx.moveTo(w * 0.3, h);
      ctx.lineTo(w * 0.58, h * 0.59);
      ctx.stroke();

      // Subtle diagonal glass specular sheen.
      const sheen = ctx.createLinearGradient(0, 0, w, h);
      sheen.addColorStop(0, "rgba(255,255,255,0.22)");
      sheen.addColorStop(0.35, "rgba(255,255,255,0.03)");
      sheen.addColorStop(1, "rgba(255,255,255,0.08)");
      ctx.fillStyle = sheen;
      ctx.fillRect(0, 0, w, h);
    },
    textures,
  );
}

function createWingMirrorHousingGeometry(): THREE.ExtrudeGeometry {
  const shape = new THREE.Shape();
  shape.moveTo(-0.082, -0.044);
  shape.quadraticCurveTo(0, -0.058, 0.082, -0.046);
  shape.quadraticCurveTo(0.098, 0, 0.08, 0.044);
  shape.quadraticCurveTo(0, 0.06, -0.078, 0.048);
  shape.quadraticCurveTo(-0.096, 0.008, -0.082, -0.044);

  const geo = new THREE.ExtrudeGeometry(shape, {
    depth: 0.055,
    bevelEnabled: true,
    bevelThickness: 0.02,
    bevelSize: 0.012,
    bevelSegments: 3,
  });
  geo.center();
  return geo;
}

interface DoorPanelMaterials {
  readonly dashMat: THREE.Material;
  readonly dashLowerMat: THREE.Material;
  readonly leatherMat: THREE.Material;
  readonly insertMat: THREE.Material;
  readonly walnutMat: THREE.Material;
  readonly chromeMat: THREE.Material;
  readonly brushedAluminumMat: THREE.Material;
  readonly darkRecessMat: THREE.Material;
  readonly buttonMat: THREE.Material;
  readonly switchDotMat: THREE.Material;
  readonly headlinerMat: THREE.Material;
  readonly speakerGrilleMat: THREE.Material;
  readonly bodyPaintMaterial: THREE.Material;
  readonly mirrorGlassMat: THREE.Material;
}

function createDoorPanelAndMirror(
  side: -1 | 1,
  mats: DoorPanelMaterials,
  trackGeo: <T extends THREE.BufferGeometry>(geo: T) => T,
): THREE.Group {
  const doorGroup = new THREE.Group();
  // Positive inward direction points toward the cabin center (x = 0).
  const inward = -side;
  const doorFaceX = side * 0.94;

  // Main structural door card panel (from dash edge z=-0.74 back to z=+0.55, floor y=0.35 to sill y=1.01).
  const doorCard = new THREE.Mesh(trackGeo(new THREE.BoxGeometry(0.06, 0.66, 1.29)), mats.dashMat);
  doorCard.position.set(side * 0.97, 0.68, -0.095);
  doorGroup.add(doorCard);

  // Lower door panel fascia (slightly darker charcoal plastic).
  const lowerPanel = new THREE.Mesh(
    trackGeo(new THREE.BoxGeometry(0.024, 0.34, 1.29)),
    mats.dashLowerMat,
  );
  lowerPanel.position.set(doorFaceX + inward * 0.008, 0.52, -0.095);
  doorGroup.add(lowerPanel);

  // Recessed middle leatherette door insert between walnut trim and armrest.
  const insertPanel = new THREE.Mesh(
    trackGeo(new THREE.BoxGeometry(0.018, 0.19, 1.2)),
    mats.insertMat,
  );
  insertPanel.position.set(doorFaceX + inward * 0.006, 0.805, -0.08);
  doorGroup.add(insertPanel);

  // Front footwell kick panel closing the gap between lower dash and door bottom.
  const kickPanel = new THREE.Mesh(
    trackGeo(new THREE.BoxGeometry(0.08, 0.24, 0.24)),
    mats.dashLowerMat,
  );
  kickPanel.position.set(side * 0.955, 0.45, -0.82);
  doorGroup.add(kickPanel);

  // Sculpted upper door rail / bolster meeting the dashboard smoothly at the front.
  const upperBolster = new THREE.Mesh(
    trackGeo(new THREE.BoxGeometry(0.09, 0.06, 1.29)),
    mats.dashMat,
  );
  upperBolster.position.set(doorFaceX + inward * 0.018, 0.982, -0.095);
  doorGroup.add(upperBolster);

  // Soft rounded windowsill cap lip along the top edge of the bolster.
  const sillRollGeo = trackGeo(new THREE.CylinderGeometry(0.02, 0.02, 1.29, 14));
  sillRollGeo.rotateX(Math.PI / 2);
  const sillRoll = new THREE.Mesh(sillRollGeo, mats.dashMat);
  sillRoll.position.set(doorFaceX + inward * 0.042, 1.004, -0.095);
  doorGroup.add(sillRoll);

  // Dark rubber exterior windowsill weatherstrip.
  const sillWeatherstrip = new THREE.Mesh(
    trackGeo(new THREE.BoxGeometry(0.028, 0.022, 1.22)),
    mats.darkRecessMat,
  );
  sillWeatherstrip.position.set(side * 0.985, 1.022, -0.08);
  doorGroup.add(sillWeatherstrip);

  // Front transition shoulder wrapping smoothly into the outer corner of the dash.
  const frontShoulder = new THREE.Mesh(
    trackGeo(new THREE.BoxGeometry(0.115, 0.085, 0.14)),
    mats.dashMat,
  );
  frontShoulder.position.set(doorFaceX + inward * 0.03, 0.935, -0.71);
  doorGroup.add(frontShoulder);

  // Glossy dark walnut wood trim strip matching the dashboard walnut inlay (slopes gently upward toward B-pillar).
  const walnutBacking = new THREE.Mesh(
    trackGeo(new THREE.BoxGeometry(0.016, 0.064, 1.19)),
    mats.dashLowerMat,
  );
  walnutBacking.position.set(doorFaceX + inward * 0.028, 0.902, -0.09);
  walnutBacking.rotation.x = -0.024;
  doorGroup.add(walnutBacking);

  const walnutDoorStrip = new THREE.Mesh(
    trackGeo(new THREE.BoxGeometry(0.02, 0.05, 1.17)),
    mats.walnutMat,
  );
  walnutDoorStrip.position.set(doorFaceX + inward * 0.034, 0.902, -0.09);
  walnutDoorStrip.rotation.x = -0.024;
  doorGroup.add(walnutDoorStrip);

  // Chrome inner door release handle inside a dark recessed bezel.
  const handleBezel = new THREE.Mesh(
    trackGeo(new THREE.BoxGeometry(0.018, 0.048, 0.125)),
    mats.darkRecessMat,
  );
  handleBezel.position.set(doorFaceX + inward * 0.02, 0.836, -0.32);
  doorGroup.add(handleBezel);

  const releaseLever = new THREE.Mesh(
    trackGeo(new THREE.BoxGeometry(0.014, 0.022, 0.092)),
    mats.chromeMat,
  );
  releaseLever.position.set(doorFaceX + inward * 0.032, 0.836, -0.315);
  releaseLever.rotation.y = inward * -0.14;
  doorGroup.add(releaseLever);

  // Door lock pin near the rear of the upper bolster.
  const lockPin = new THREE.Mesh(
    trackGeo(new THREE.CylinderGeometry(0.007, 0.007, 0.024, 10)),
    mats.darkRecessMat,
  );
  lockPin.position.set(doorFaceX + inward * 0.01, 1.028, 0.4);
  doorGroup.add(lockPin);

  // Padded dark charcoal leather armrest protruding cleanly into cabin.
  const armrestPad = new THREE.Mesh(
    trackGeo(new THREE.BoxGeometry(0.088, 0.056, 0.96)),
    mats.leatherMat,
  );
  armrestPad.position.set(doorFaceX + inward * 0.044, 0.728, -0.04);
  doorGroup.add(armrestPad);

  // Soft front armrest bevel base connecting cleanly to door card.
  const armrestBase = new THREE.Mesh(
    trackGeo(new THREE.BoxGeometry(0.072, 0.045, 0.92)),
    mats.dashLowerMat,
  );
  armrestBase.position.set(doorFaceX + inward * 0.036, 0.688, -0.04);
  doorGroup.add(armrestBase);

  // Signature angled 2008 Volvo V70 grab handle with brushed aluminum top accent.
  const grabHandleGroup = new THREE.Group();
  grabHandleGroup.position.set(doorFaceX + inward * 0.05, 0.8, -0.505);
  grabHandleGroup.rotation.x = 0.745;
  doorGroup.add(grabHandleGroup);

  const grabBody = new THREE.Mesh(
    trackGeo(new THREE.BoxGeometry(0.046, 0.044, 0.18)),
    mats.leatherMat,
  );
  grabHandleGroup.add(grabBody);

  const grabAccent = new THREE.Mesh(
    trackGeo(new THREE.BoxGeometry(0.03, 0.012, 0.165)),
    mats.brushedAluminumMat,
  );
  grabAccent.position.set(inward * 0.004, 0.023, 0);
  grabHandleGroup.add(grabAccent);

  // Window switch pod on the armrest (4 switches + white dots on driver door, 2 on passenger).
  const isDriver = side === -1;
  const podLength = isDriver ? 0.145 : 0.095;
  const switchPod = new THREE.Mesh(
    trackGeo(new THREE.BoxGeometry(0.056, 0.016, podLength)),
    mats.darkRecessMat,
  );
  switchPod.position.set(doorFaceX + inward * 0.048, 0.76, -0.26);
  doorGroup.add(switchPod);

  const switchGeo = trackGeo(new THREE.BoxGeometry(0.018, 0.012, 0.028));
  const dotGeo = trackGeo(new THREE.BoxGeometry(0.006, 0.003, 0.006));
  if (isDriver) {
    for (let row = 0; row < 2; row += 1) {
      for (let col = 0; col < 2; col += 1) {
        const sx = doorFaceX + inward * (0.036 + col * 0.024);
        const sz = -0.282 + row * 0.042;
        const sw = new THREE.Mesh(switchGeo, mats.buttonMat);
        sw.position.set(sx, 0.769, sz);
        doorGroup.add(sw);
        const dot = new THREE.Mesh(dotGeo, mats.switchDotMat);
        dot.position.set(sx, 0.7765, sz);
        doorGroup.add(dot);
      }
    }
    // Small rear child-lock switch dot.
    const lockBtn = new THREE.Mesh(
      trackGeo(new THREE.BoxGeometry(0.026, 0.01, 0.016)),
      mats.buttonMat,
    );
    lockBtn.position.set(doorFaceX + inward * 0.048, 0.768, -0.205);
    doorGroup.add(lockBtn);
  } else {
    for (let row = 0; row < 2; row += 1) {
      const sz = -0.278 + row * 0.036;
      const sw = new THREE.Mesh(switchGeo, mats.buttonMat);
      sw.position.set(doorFaceX + inward * 0.048, 0.769, sz);
      doorGroup.add(sw);
      const dot = new THREE.Mesh(dotGeo, mats.switchDotMat);
      dot.position.set(doorFaceX + inward * 0.048, 0.7765, sz);
      doorGroup.add(dot);
    }
  }

  // Lower door map pocket (recessed interior + angled outer lip).
  const pocketRecess = new THREE.Mesh(
    trackGeo(new THREE.BoxGeometry(0.022, 0.145, 0.68)),
    mats.darkRecessMat,
  );
  pocketRecess.position.set(doorFaceX + inward * 0.018, 0.47, 0.0);
  doorGroup.add(pocketRecess);

  const pocketWall = new THREE.Mesh(
    trackGeo(new THREE.BoxGeometry(0.024, 0.135, 0.69)),
    mats.dashMat,
  );
  pocketWall.position.set(doorFaceX + inward * 0.048, 0.455, 0.0);
  pocketWall.rotation.z = inward * 0.14;
  doorGroup.add(pocketWall);

  const pocketFloor = new THREE.Mesh(
    trackGeo(new THREE.BoxGeometry(0.06, 0.02, 0.69)),
    mats.dashLowerMat,
  );
  pocketFloor.position.set(doorFaceX + inward * 0.032, 0.39, 0.0);
  doorGroup.add(pocketFloor);

  // Round dark door speaker grille with subtle brushed-chrome bezel ring.
  const speakerX = doorFaceX + inward * 0.022;
  const speakerY = 0.51;
  const speakerZ = -0.5;
  const speakerFace = new THREE.Mesh(
    trackGeo(new THREE.CircleGeometry(0.088, 28)),
    mats.speakerGrilleMat,
  );
  speakerFace.position.set(speakerX + inward * 0.004, speakerY, speakerZ);
  speakerFace.rotation.y = (inward * Math.PI) / 2;
  doorGroup.add(speakerFace);

  const speakerRing = new THREE.Mesh(
    trackGeo(new THREE.TorusGeometry(0.09, 0.008, 10, 28)),
    mats.brushedAluminumMat,
  );
  speakerRing.position.set(speakerX + inward * 0.002, speakerY, speakerZ);
  speakerRing.rotation.y = Math.PI / 2;
  doorGroup.add(speakerRing);

  // Dark sail triangle panel near the front lower corner of the side window (mirror mount base).
  const sailPanel = new THREE.Mesh(
    trackGeo(new THREE.BoxGeometry(0.034, 0.14, 0.15)),
    mats.darkRecessMat,
  );
  sailPanel.position.set(side * 0.945, 1.06, -0.62);
  sailPanel.rotation.x = 0.32;
  doorGroup.add(sailPanel);

  // Fabric-wrapped upper door window frame rail matching headliner/A-pillar.
  const upperWindowFrame = new THREE.Mesh(
    trackGeo(new THREE.BoxGeometry(0.072, 0.068, 0.96)),
    mats.headlinerMat,
  );
  upperWindowFrame.position.set(side * 0.825, 1.59, 0.08);
  doorGroup.add(upperWindowFrame);

  const upperFrameGasket = new THREE.Mesh(
    trackGeo(new THREE.BoxGeometry(0.026, 0.048, 0.96)),
    mats.dashLowerMat,
  );
  upperFrameGasket.position.set(side * 0.87, 1.582, 0.08);
  doorGroup.add(upperFrameGasket);

  // Lower & upper B-pillar trim behind the driver/passenger so wide views never show empty air.
  const bPillarLower = new THREE.Mesh(
    trackGeo(new THREE.BoxGeometry(0.11, 0.68, 0.16)),
    mats.dashLowerMat,
  );
  bPillarLower.position.set(side * 0.955, 0.69, 0.53);
  doorGroup.add(bPillarLower);

  const bPillarUpper = new THREE.Mesh(
    trackGeo(new THREE.BoxGeometry(0.095, 0.64, 0.145)),
    mats.headlinerMat,
  );
  bPillarUpper.position.set(side * 0.885, 1.3, 0.52);
  bPillarUpper.rotation.z = side * 0.18;
  doorGroup.add(bPillarUpper);

  const bPillarGasket = new THREE.Mesh(
    trackGeo(new THREE.BoxGeometry(0.028, 0.64, 0.042)),
    mats.dashLowerMat,
  );
  bPillarGasket.position.set(side * 0.935, 1.3, 0.458);
  bPillarGasket.rotation.z = side * 0.18;
  doorGroup.add(bPillarGasket);

  // ---- Sleek glossy black exterior wing mirror with reflective glass facing the driver ----
  const mirrorGroup = new THREE.Group();
  doorGroup.add(mirrorGroup);

  const mirrorStalk = new THREE.Mesh(
    trackGeo(new THREE.BoxGeometry(0.14, 0.046, 0.055)),
    mats.bodyPaintMaterial,
  );
  mirrorStalk.position.set(side * 0.995, 1.03, -0.575);
  mirrorStalk.rotation.z = side * 0.2;
  mirrorGroup.add(mirrorStalk);

  const mirrorHead = new THREE.Group();
  mirrorHead.position.set(side * 1.08, 1.06, -0.56);
  // Subtle toe-in angling the mirror glass toward the driver seat.
  mirrorHead.rotation.y = -side * 0.24;
  mirrorGroup.add(mirrorHead);

  const housingGeo = trackGeo(createWingMirrorHousingGeometry());
  const housing = new THREE.Mesh(housingGeo, mats.bodyPaintMaterial);
  mirrorHead.add(housing);

  const innerBezel = new THREE.Mesh(
    trackGeo(new THREE.BoxGeometry(0.172, 0.098, 0.014)),
    mats.darkRecessMat,
  );
  innerBezel.position.set(0, 0, 0.044);
  mirrorHead.add(innerBezel);

  const mirrorGlass = new THREE.Mesh(
    trackGeo(new THREE.PlaneGeometry(0.156, 0.084)),
    mats.mirrorGlassMat,
  );
  mirrorGlass.position.set(0, 0, 0.0525);
  mirrorHead.add(mirrorGlass);

  return doorGroup;
}

function createTrapezoidalHubGeometry(): THREE.ExtrudeGeometry {
  const shape = new THREE.Shape();
  shape.moveTo(-0.088, 0.056);
  shape.lineTo(0.088, 0.056);
  shape.quadraticCurveTo(0.098, 0.018, 0.072, -0.042);
  shape.lineTo(0.056, -0.068);
  shape.quadraticCurveTo(0, -0.08, -0.056, -0.068);
  shape.lineTo(-0.072, -0.042);
  shape.quadraticCurveTo(-0.098, 0.018, -0.088, 0.056);

  const geo = new THREE.ExtrudeGeometry(shape, {
    depth: 0.028,
    bevelEnabled: true,
    bevelThickness: 0.012,
    bevelSize: 0.008,
    bevelSegments: 3,
  });
  geo.center();
  return geo;
}

export function createVolvoDashboard(options: VolvoDashboardOptions = {}): VolvoDashboardRig {
  const geometries: THREE.BufferGeometry[] = [];
  const ownMaterials: THREE.Material[] = [];
  const textures: THREE.Texture[] = [];

  const trackGeo = <T extends THREE.BufferGeometry>(geo: T): T => {
    geometries.push(geo);
    return geo;
  };
  const trackMat = <T extends THREE.Material>(mat: T): T => {
    ownMaterials.push(mat);
    return mat;
  };

  const bodyPaintMaterial =
    options.bodyPaintMaterial ??
    trackMat(
      new THREE.MeshPhysicalMaterial({
        color: 0x0e1014,
        roughness: 0.3,
        metalness: 0.6,
        clearcoat: 1.0,
        clearcoatRoughness: 0.08,
        envMapIntensity: 1.35,
      }),
    );

  // Fine pebbled leather / soft-touch grain shared by the dash pad, door bolsters and wheel rim.
  const leatherGrainTex = createLeatherGrainNormalTexture();
  leatherGrainTex.wrapS = THREE.RepeatWrapping;
  leatherGrainTex.wrapT = THREE.RepeatWrapping;
  leatherGrainTex.repeat.set(10, 4);
  textures.push(leatherGrainTex);
  const rimGrainTex = leatherGrainTex.clone();
  rimGrainTex.repeat.set(36, 3);
  textures.push(rimGrainTex);
  const leatherNormalScale = new THREE.Vector2(0.35, 0.35);

  // Authentic 2008 Volvo V70 interior materials.
  const dashMat = trackMat(
    new THREE.MeshStandardMaterial({
      color: 0x2b2d30,
      roughness: 0.8,
      metalness: 0.05,
      normalMap: leatherGrainTex,
      normalScale: leatherNormalScale,
    }),
  );
  const binnacleMat = trackMat(
    new THREE.MeshStandardMaterial({
      color: 0x2b2d30,
      roughness: 0.88,
      metalness: 0.05,
      side: THREE.DoubleSide,
    }),
  );
  const dashLowerMat = trackMat(
    new THREE.MeshStandardMaterial({
      color: 0x222428,
      roughness: 0.9,
      metalness: 0.04,
    }),
  );
  // Light-grey woven fabric headliner & pillar trim (2008 V70 "quartz" interior), softly shaded.
  const headlinerMat = trackMat(
    new THREE.MeshStandardMaterial({
      // Toned down: the cabin has no roof shadow, so a pure white fabric reads as a glaring slab.
      color: 0x8a8884,
      map: createHeadlinerFabricTexture(textures),
      envMapIntensity: 0.55,
      roughness: 0.97,
      metalness: 0.0,
    }),
  );
  const wheelRimMat = trackMat(
    new THREE.MeshStandardMaterial({
      color: 0x232528,
      roughness: 0.6,
      metalness: 0.08,
      normalMap: rimGrainTex,
      normalScale: leatherNormalScale,
    }),
  );
  const wheelHubMat = trackMat(
    new THREE.MeshStandardMaterial({
      color: 0x2a2d31,
      roughness: 0.72,
      metalness: 0.08,
    }),
  );
  const chromeMat = trackMat(
    new THREE.MeshStandardMaterial({
      color: 0xd6dce4,
      roughness: 0.2,
      metalness: 0.88,
      envMapIntensity: 1.25,
    }),
  );
  const brushedAluminumMat = trackMat(
    new THREE.MeshStandardMaterial({
      color: 0xffffff,
      map: createBrushedAluminumTexture(textures),
      roughness: 0.3,
      metalness: 0.72,
      envMapIntensity: 1.1,
    }),
  );
  // Lacquered walnut: satin wood base under a glossy clearcoat.
  const walnutMat = trackMat(
    new THREE.MeshPhysicalMaterial({
      color: 0xffffff,
      map: createWalnutTexture(textures),
      roughness: 0.42,
      metalness: 0.0,
      clearcoat: 0.85,
      clearcoatRoughness: 0.14,
      envMapIntensity: 1.1,
    }),
  );
  const darkRecessMat = trackMat(
    new THREE.MeshStandardMaterial({
      color: 0x101215,
      roughness: 0.92,
      metalness: 0.05,
    }),
  );
  const hazardMat = trackMat(
    new THREE.MeshStandardMaterial({
      color: 0xc92a2a,
      emissive: 0xff2b2b,
      emissiveIntensity: 0.95,
      roughness: 0.25,
    }),
  );
  const needleMat = trackMat(
    new THREE.MeshStandardMaterial({
      color: 0xff5a1f,
      emissive: 0xff4510,
      emissiveIntensity: 1.65,
      roughness: 0.2,
    }),
  );
  const brakeClusterDotMat = trackMat(
    new THREE.MeshStandardMaterial({
      color: 0x5c181d,
      emissive: 0xff2222,
      emissiveIntensity: 0.08,
      roughness: 0.25,
    }),
  );
  // Radio/climate/switch caps with a faint warm amber backlight bleeding through the legends.
  const buttonMat = trackMat(
    new THREE.MeshStandardMaterial({
      color: 0x35393f,
      roughness: 0.5,
      metalness: 0.2,
      emissive: 0xff9a48,
      emissiveIntensity: 0.05,
    }),
  );
  const radioLcdTex = createRadioLcdTexture(textures);
  const radioLcdMat = trackMat(
    new THREE.MeshStandardMaterial({
      color: 0xffffff,
      map: radioLcdTex,
      emissive: 0x4ca870,
      emissiveMap: radioLcdTex,
      emissiveIntensity: 0.45,
      roughness: 0.3,
    }),
  );
  const climateDiagramMat = trackMat(
    new THREE.MeshStandardMaterial({
      color: 0xffffff,
      map: createClimateDiagramTexture(textures),
      emissive: 0xffb070,
      emissiveIntensity: 0.12,
      roughness: 0.45,
    }),
  );
  const ironMarkMat = trackMat(
    new THREE.MeshStandardMaterial({
      color: 0xffffff,
      map: createVolvoIronMarkTexture(textures),
      roughness: 0.25,
      metalness: 0.65,
    }),
  );
  const doorInsertMat = trackMat(
    new THREE.MeshStandardMaterial({
      color: 0x313438,
      roughness: 0.82,
      metalness: 0.04,
    }),
  );
  const switchDotMat = trackMat(
    new THREE.MeshStandardMaterial({
      color: 0xe6ecf2,
      emissive: 0xd0dce8,
      emissiveIntensity: 0.45,
      roughness: 0.4,
    }),
  );
  const speakerGrilleMat = trackMat(
    new THREE.MeshStandardMaterial({
      color: 0xffffff,
      map: createSpeakerGrilleTexture(textures),
      roughness: 0.88,
      metalness: 0.12,
    }),
  );
  const mirrorGlassMat = trackMat(
    new THREE.MeshStandardMaterial({
      color: 0xe8f0f6,
      map: createWingMirrorGlassTexture(textures),
      roughness: 0.08,
      metalness: 0.78,
      envMapIntensity: 1.5,
    }),
  );

  // Dynamic gear display canvas texture inside the tachometer dial.
  const gearCanvas = document.createElement("canvas");
  gearCanvas.width = 64;
  gearCanvas.height = 64;
  const gearCtx = gearCanvas.getContext("2d");
  let lastGearRendered: DriveGear | null = null;
  if (gearCtx) {
    drawGearWindowCanvas(gearCtx, 64, 64, "stopped");
  }
  const gearTexture = new THREE.CanvasTexture(gearCanvas);
  gearTexture.colorSpace = THREE.SRGBColorSpace;
  textures.push(gearTexture);
  const gearDisplayMat = trackMat(
    new THREE.MeshBasicMaterial({
      map: gearTexture,
    }),
  );

  const group = new THREE.Group();

  // ---- 1. Fabric-wrapped A-pillars & top rearview mirror ----
  const aPillarGeo = trackGeo(new THREE.BoxGeometry(0.088, 0.86, 0.095));
  const gasketGeo = trackGeo(new THREE.BoxGeometry(0.024, 0.86, 0.04));
  for (const side of [-1, 1]) {
    const aPillar = new THREE.Mesh(aPillarGeo, headlinerMat);
    aPillar.position.set(side * 0.89, 1.24, -0.57);
    aPillar.rotation.x = 0.46;
    aPillar.rotation.z = side * 0.16;
    group.add(aPillar);

    const outerGasket = new THREE.Mesh(gasketGeo, dashLowerMat);
    outerGasket.position.set(side * 0.935, 1.24, -0.56);
    outerGasket.rotation.x = 0.46;
    outerGasket.rotation.z = side * 0.16;
    group.add(outerGasket);
  }

  // Upper windshield headliner bar (high enough to never block the sky or road).
  const headerBar = new THREE.Mesh(trackGeo(new THREE.BoxGeometry(1.74, 0.07, 0.13)), headlinerMat);
  headerBar.position.set(0, 1.59, -0.38);
  group.add(headerBar);

  // Sleek dark rearview mirror centered near the top edge of the windshield.
  const mirrorStalk = new THREE.Mesh(trackGeo(new THREE.BoxGeometry(0.032, 0.09, 0.036)), dashLowerMat);
  mirrorStalk.position.set(0, 1.535, -0.4);
  group.add(mirrorStalk);
  const mirrorBody = new THREE.Mesh(trackGeo(new THREE.BoxGeometry(0.24, 0.068, 0.038)), dashLowerMat);
  mirrorBody.position.set(0, 1.485, -0.4);
  group.add(mirrorBody);
  const mirrorGlassFrame = new THREE.Mesh(trackGeo(new THREE.BoxGeometry(0.22, 0.052, 0.01)), chromeMat);
  mirrorGlassFrame.position.set(0, 1.485, -0.379);
  group.add(mirrorGlassFrame);
  const mirrorInner = new THREE.Mesh(trackGeo(new THREE.BoxGeometry(0.21, 0.045, 0.012)), darkRecessMat);
  mirrorInner.position.set(0, 1.485, -0.377);
  group.add(mirrorInner);

  // ---- 2. Sculpted dark charcoal upper & lower dash ----
  // Wide flat-sweeping upper dashboard deck (keeps horizon wide open).
  const dashDeck = new THREE.Mesh(trackGeo(new THREE.BoxGeometry(1.88, 0.09, 0.56)), dashMat);
  dashDeck.position.set(0, 0.925, -0.96);
  dashDeck.rotation.x = 0.04;
  group.add(dashDeck);

  // Soft front dashboard fascia across cabin width.
  const dashFascia = new THREE.Mesh(trackGeo(new THREE.BoxGeometry(1.88, 0.145, 0.22)), dashMat);
  dashFascia.position.set(0, 0.855, -0.82);
  group.add(dashFascia);

  // Lower dashboard knee bolster & glovebox panel.
  const dashLower = new THREE.Mesh(trackGeo(new THREE.BoxGeometry(1.88, 0.26, 0.28)), dashLowerMat);
  dashLower.position.set(0, 0.655, -0.88);
  group.add(dashLower);

  // Subtle glovebox door seam on passenger side.
  const glovebox = new THREE.Mesh(trackGeo(new THREE.BoxGeometry(0.56, 0.16, 0.02)), dashMat);
  glovebox.position.set(0.56, 0.72, -0.735);
  group.add(glovebox);
  const gloveHandle = new THREE.Mesh(trackGeo(new THREE.BoxGeometry(0.08, 0.018, 0.016)), chromeMat);
  gloveHandle.position.set(0.36, 0.785, -0.724);
  group.add(gloveHandle);

  // Passenger-side top defroster vent bezel (visible in reference photo on far right).
  const defrostVent = new THREE.Mesh(trackGeo(new THREE.BoxGeometry(0.16, 0.014, 0.038)), darkRecessMat);
  defrostVent.position.set(0.68, 0.965, -0.86);
  group.add(defrostVent);

  // Curved driver instrument binnacle hood arching cleanly over the twin dials.
  const binnacleHoodGeo = trackGeo(
    new THREE.CylinderGeometry(0.205, 0.215, 0.34, 24, 1, true, -Math.PI * 0.48, Math.PI * 0.96),
  );
  binnacleHoodGeo.rotateX(-Math.PI / 2);
  const binnacleHood = new THREE.Mesh(binnacleHoodGeo, binnacleMat);
  binnacleHood.scale.set(0.96, 0.42, 0.9);
  binnacleHood.position.set(DRIVER_SEAT_OFFSET_X, 0.903, -0.782);
  group.add(binnacleHood);

  // Smooth sweeping shoulder connecting binnacle arch down to center/passenger dash.
  const binnacleSweep = new THREE.Mesh(trackGeo(new THREE.BoxGeometry(0.32, 0.085, 0.3)), dashMat);
  binnacleSweep.position.set(DRIVER_SEAT_OFFSET_X + 0.26, 0.955, -0.83);
  binnacleSweep.rotation.z = -0.24;
  group.add(binnacleSweep);

  // ---- 3. Rich dark walnut wood trim strip + vents + hazard button ----
  const walnutStrip = new THREE.Mesh(trackGeo(new THREE.BoxGeometry(0.98, 0.082, 0.026)), walnutMat);
  walnutStrip.position.set(0.39, 0.898, -0.718);
  group.add(walnutStrip);

  // Thin dark/chrome border trim framing the walnut inlay.
  const walnutBorder = new THREE.Mesh(trackGeo(new THREE.BoxGeometry(0.995, 0.094, 0.018)), dashLowerMat);
  walnutBorder.position.set(0.39, 0.898, -0.722);
  group.add(walnutBorder);

  // Left-side driver dark walnut accent corner next to binnacle.
  const leftWalnutEdge = new THREE.Mesh(trackGeo(new THREE.BoxGeometry(0.18, 0.068, 0.026)), walnutMat);
  leftWalnutEdge.position.set(-0.74, 0.885, -0.722);
  group.add(leftWalnutEdge);

  // Twin chrome-bezeled rectangular center air vents flanking the glowing red hazard button.
  const centerVentLeft = createAirVentGroup(0.155, 0.044, chromeMat, darkRecessMat, buttonMat, trackGeo);
  centerVentLeft.position.set(0.0, 0.898, -0.706);
  group.add(centerVentLeft);

  const centerVentRight = createAirVentGroup(0.155, 0.044, chromeMat, darkRecessMat, buttonMat, trackGeo);
  centerVentRight.position.set(0.21, 0.898, -0.706);
  group.add(centerVentRight);

  // Hazard button bezel & glowing red triangle right between the two center vents.
  const hazardBezel = new THREE.Mesh(trackGeo(new THREE.BoxGeometry(0.036, 0.052, 0.022)), darkRecessMat);
  hazardBezel.position.set(0.105, 0.898, -0.706);
  group.add(hazardBezel);
  const hazardButton = new THREE.Mesh(trackGeo(new THREE.BoxGeometry(0.026, 0.034, 0.026)), hazardMat);
  hazardButton.position.set(0.105, 0.898, -0.704);
  group.add(hazardButton);

  // Passenger-side chrome-bezeled rectangular air vent.
  const passengerVent = createAirVentGroup(0.165, 0.044, chromeMat, darkRecessMat, buttonMat, trackGeo);
  passengerVent.position.set(0.74, 0.898, -0.706);
  group.add(passengerVent);

  // ---- 4. Iconic Volvo floating center console stack ----
  const consoleStack = new THREE.Group();
  consoleStack.position.set(0.105, 0.785, -0.705);
  consoleStack.rotation.x = -0.32;
  group.add(consoleStack);

  // Brushed silver/aluminum outer spine wrapping the floating stack.
  const stackEdge = new THREE.Mesh(trackGeo(new THREE.BoxGeometry(0.268, 0.285, 0.024)), brushedAluminumMat);
  stackEdge.position.set(0, -0.025, -0.008);
  consoleStack.add(stackEdge);

  // Upper brushed aluminum radio faceplate.
  const radioPlate = new THREE.Mesh(trackGeo(new THREE.BoxGeometry(0.252, 0.088, 0.026)), brushedAluminumMat);
  radioPlate.position.set(0, 0.068, 0.002);
  consoleStack.add(radioPlate);

  // Thin CD slot above LCD screen.
  const cdSlot = new THREE.Mesh(trackGeo(new THREE.BoxGeometry(0.15, 0.007, 0.01)), darkRecessMat);
  cdSlot.position.set(0, 0.098, 0.014);
  consoleStack.add(cdSlot);

  // Monochrome dark LCD screen.
  const radioLcd = new THREE.Mesh(trackGeo(new THREE.PlaneGeometry(0.135, 0.046)), radioLcdMat);
  radioLcd.position.set(0, 0.064, 0.0165);
  consoleStack.add(radioLcd);

  // Vertical columns of radio buttons flanking the LCD.
  const sideBtnGeo = trackGeo(new THREE.BoxGeometry(0.026, 0.012, 0.01));
  for (const side of [-1, 1]) {
    for (let row = 0; row < 3; row += 1) {
      const btn = new THREE.Mesh(sideBtnGeo, buttonMat);
      btn.position.set(side * 0.094, 0.08 - row * 0.018, 0.015);
      consoleStack.add(btn);
    }
  }

  // Dark charcoal climate control panel beneath radio.
  const climatePanel = new THREE.Mesh(trackGeo(new THREE.BoxGeometry(0.244, 0.118, 0.026)), dashLowerMat);
  climatePanel.position.set(0, -0.036, 0.002);
  consoleStack.add(climatePanel);

  // 4 chrome-ringed rotary dials (2 left, 2 right).
  const dialRingGeo = trackGeo(new THREE.TorusGeometry(0.016, 0.0038, 10, 20));
  const dialCapGeo = trackGeo(new THREE.CylinderGeometry(0.0145, 0.0145, 0.014, 18));
  dialCapGeo.rotateX(Math.PI / 2);
  for (const sx of [-0.088, 0.088]) {
    for (const sy of [-0.008, -0.062]) {
      const ring = new THREE.Mesh(dialRingGeo, chromeMat);
      ring.position.set(sx, sy, 0.017);
      consoleStack.add(ring);
      const cap = new THREE.Mesh(dialCapGeo, buttonMat);
      cap.position.set(sx, sy, 0.014);
      consoleStack.add(cap);
    }
  }

  // Center button grid above the airflow diagram.
  const gridBtnGeo = trackGeo(new THREE.BoxGeometry(0.018, 0.012, 0.008));
  for (let r = 0; r < 2; r += 1) {
    for (let c = 0; c < 4; c += 1) {
      const btn = new THREE.Mesh(gridBtnGeo, buttonMat);
      btn.position.set(-0.036 + c * 0.024, 0.002 - r * 0.018, 0.016);
      consoleStack.add(btn);
    }
  }

  // Seated-figure airflow diagram graphic.
  const diagram = new THREE.Mesh(trackGeo(new THREE.PlaneGeometry(0.072, 0.048)), climateDiagramMat);
  diagram.position.set(0, -0.058, 0.0165);
  consoleStack.add(diagram);

  // Dark walnut surround & chrome-gated automatic gear selector extending into view.
  const shifterDeck = new THREE.Group();
  shifterDeck.position.set(0.105, 0.635, -0.635);
  shifterDeck.rotation.x = -1.12;
  group.add(shifterDeck);

  const walnutBase = new THREE.Mesh(trackGeo(new THREE.BoxGeometry(0.24, 0.2, 0.026)), walnutMat);
  shifterDeck.add(walnutBase);

  const gateFrame = new THREE.Mesh(trackGeo(new THREE.BoxGeometry(0.088, 0.135, 0.03)), chromeMat);
  gateFrame.position.set(0, 0.0, 0.003);
  shifterDeck.add(gateFrame);

  const gateSlot = new THREE.Mesh(trackGeo(new THREE.BoxGeometry(0.064, 0.11, 0.032)), darkRecessMat);
  gateSlot.position.set(0, 0.0, 0.005);
  shifterDeck.add(gateSlot);

  // Automatic leather/chrome gear selector knob that tilts gently for P / R / D.
  const shifterPivot = new THREE.Group();
  shifterPivot.position.set(0, 0.0, 0.015);
  shifterDeck.add(shifterPivot);

  const shiftStalk = new THREE.Mesh(
    trackGeo(new THREE.CylinderGeometry(0.008, 0.01, 0.088, 12)),
    chromeMat,
  );
  shiftStalk.rotation.x = Math.PI / 2;
  shiftStalk.position.z = 0.044;
  shifterPivot.add(shiftStalk);

  const shiftKnob = new THREE.Mesh(trackGeo(new THREE.BoxGeometry(0.036, 0.046, 0.066)), wheelRimMat);
  shiftKnob.position.set(0, 0.0, 0.095);
  shifterPivot.add(shiftKnob);

  const shiftKnobTop = new THREE.Mesh(trackGeo(new THREE.BoxGeometry(0.026, 0.032, 0.012)), chromeMat);
  shiftKnobTop.position.set(0, 0.004, 0.129);
  shifterPivot.add(shiftKnobTop);

  // ---- 5. Twin chrome-ringed analog instrument dials inside binnacle ----
  // Positioned cleanly in front of dashDeck/dashFascia and framed through the
  // upper steering wheel opening from the driver's eye (y = 1.25).
  const clusterGroup = new THREE.Group();
  clusterGroup.position.set(DRIVER_SEAT_OFFSET_X, 0.895, -0.662);
  clusterGroup.rotation.x = -0.22;
  group.add(clusterGroup);

  // Dark recessed instrument cluster backing cavity behind the twin dials.
  const clusterBack = new THREE.Mesh(trackGeo(new THREE.BoxGeometry(0.3, 0.142, 0.024)), darkRecessMat);
  clusterBack.position.set(0, 0, -0.016);
  clusterGroup.add(clusterBack);

  const dialRadius = 0.056;
  const dialOffsetX = 0.07;
  const dialFaceGeo = trackGeo(new THREE.CircleGeometry(dialRadius, 36));
  const dialRingGeo2 = trackGeo(new THREE.TorusGeometry(dialRadius + 0.0025, 0.0055, 12, 36));
  const needleGeo = trackGeo(new THREE.BoxGeometry(0.004, dialRadius * 0.78, 0.004));
  needleGeo.translate(0, dialRadius * 0.28, 0);
  const needleCapGeo = trackGeo(new THREE.CylinderGeometry(0.0085, 0.0085, 0.007, 16));
  needleCapGeo.rotateX(Math.PI / 2);

  // Left dial: Speedometer.
  const speedoFaceMat = trackMat(
    new THREE.MeshBasicMaterial({
      map: createSpeedometerFaceTexture(textures),
    }),
  );
  const speedoDial = new THREE.Mesh(dialFaceGeo, speedoFaceMat);
  speedoDial.position.set(-dialOffsetX, 0, 0.001);
  clusterGroup.add(speedoDial);

  const speedoRing = new THREE.Mesh(dialRingGeo2, chromeMat);
  speedoRing.position.set(-dialOffsetX, 0, 0.004);
  clusterGroup.add(speedoRing);

  const speedNeedlePivot = new THREE.Group();
  speedNeedlePivot.position.set(-dialOffsetX, 0, 0.007);
  clusterGroup.add(speedNeedlePivot);
  speedNeedlePivot.add(new THREE.Mesh(needleGeo, needleMat));
  speedNeedlePivot.add(new THREE.Mesh(needleCapGeo, darkRecessMat));

  // Right dial: Tachometer / RPM + glowing digital gear indicator window.
  const tachFaceMat = trackMat(
    new THREE.MeshBasicMaterial({
      map: createTachometerFaceTexture(textures),
    }),
  );
  const tachDial = new THREE.Mesh(dialFaceGeo, tachFaceMat);
  tachDial.position.set(dialOffsetX, 0, 0.001);
  clusterGroup.add(tachDial);

  const tachRing = new THREE.Mesh(dialRingGeo2, chromeMat);
  tachRing.position.set(dialOffsetX, 0, 0.004);
  clusterGroup.add(tachRing);

  const gearWindowPlane = new THREE.Mesh(
    trackGeo(new THREE.PlaneGeometry(0.024, 0.019)),
    gearDisplayMat,
  );
  gearWindowPlane.position.set(dialOffsetX, -0.022, 0.003);
  clusterGroup.add(gearWindowPlane);

  const tachNeedlePivot = new THREE.Group();
  tachNeedlePivot.position.set(dialOffsetX, 0, 0.007);
  clusterGroup.add(tachNeedlePivot);
  tachNeedlePivot.add(new THREE.Mesh(needleGeo, needleMat));
  tachNeedlePivot.add(new THREE.Mesh(needleCapGeo, darkRecessMat));

  // Tiny glowing brake warning dot centered between the twin chrome rings.
  const brakeDot = new THREE.Mesh(
    trackGeo(new THREE.CircleGeometry(0.0068, 16)),
    brakeClusterDotMat,
  );
  brakeDot.position.set(0, -0.036, 0.004);
  clusterGroup.add(brakeDot);

  // Subtle glass covers over the twin dials: additive blending adds only the sky/cabin reflection
  // and specular glint, so the needles and markings underneath are never dimmed or hidden.
  const gaugeGlassMat = trackMat(
    new THREE.MeshPhysicalMaterial({
      color: 0x000000,
      roughness: 0.04,
      metalness: 0.0,
      clearcoat: 1.0,
      clearcoatRoughness: 0.03,
      specularIntensity: 1.0,
      envMapIntensity: 2.2,
      transparent: true,
      depthWrite: false,
      blending: THREE.AdditiveBlending,
    }),
  );
  const gaugeGlassGeo = trackGeo(new THREE.CircleGeometry(dialRadius + 0.002, 36));
  for (const gx of [-dialOffsetX, dialOffsetX]) {
    const gaugeGlass = new THREE.Mesh(gaugeGlassGeo, gaugeGlassMat);
    gaugeGlass.position.set(gx, 0, 0.0125);
    gaugeGlass.renderOrder = 2;
    clusterGroup.add(gaugeGlass);
  }

  // ---- 6. Volvo 3-spoke steering wheel ----
  const steeringMount = new THREE.Group();
  steeringMount.position.set(DRIVER_SEAT_OFFSET_X, 0.878, -0.44);
  steeringMount.rotation.x = -0.34;
  group.add(steeringMount);

  const column = new THREE.Mesh(
    trackGeo(new THREE.CylinderGeometry(0.042, 0.048, 0.24, 14)),
    dashLowerMat,
  );
  column.rotation.x = Math.PI / 2;
  column.position.set(0, 0, -0.12);
  steeringMount.add(column);

  // Subtle stationary brushed-metal paddle shifters behind wheel (T80 gas/brake cues).
  const paddleGeo = trackGeo(new THREE.BoxGeometry(0.028, 0.11, 0.012));
  for (const side of [-1, 1]) {
    const paddle = new THREE.Mesh(paddleGeo, chromeMat);
    paddle.position.set(side * 0.128, 0.015, -0.048);
    steeringMount.add(paddle);
  }

  const steeringWheelPivot = new THREE.Group();
  steeringMount.add(steeringWheelPivot);

  // Thick dark charcoal leather rim.
  const rim = new THREE.Mesh(
    trackGeo(new THREE.TorusGeometry(0.182, 0.02, 16, 44)),
    wheelRimMat,
  );
  steeringWheelPivot.add(rim);

  // Sculpted 10-and-2 thumb contour pads on the rim.
  const thumbPadGeo = trackGeo(new THREE.SphereGeometry(0.022, 12, 10));
  for (const side of [-1, 1]) {
    const pad = new THREE.Mesh(thumbPadGeo, wheelRimMat);
    pad.scale.set(0.8, 1.35, 0.85);
    pad.position.set(side * 0.16, 0.072, 0.006);
    pad.rotation.z = side * -0.45;
    steeringWheelPivot.add(pad);
  }

  // Broad trapezoidal center airbag hub (unmistakable 2008 Volvo V70 wheel).
  const hubGeo = trackGeo(createTrapezoidalHubGeometry());
  const hubMesh = new THREE.Mesh(hubGeo, wheelHubMat);
  hubMesh.position.set(0, -0.008, 0.006);
  steeringWheelPivot.add(hubMesh);

  // Silver circular Volvo iron-mark badge at center of hub.
  const emblemBacking = new THREE.Mesh(
    trackGeo(new THREE.CylinderGeometry(0.032, 0.032, 0.008, 24)),
    chromeMat,
  );
  emblemBacking.rotation.x = Math.PI / 2;
  emblemBacking.position.set(0, 0.0, 0.03);
  steeringWheelPivot.add(emblemBacking);

  const emblemFace = new THREE.Mesh(trackGeo(new THREE.CircleGeometry(0.029, 24)), ironMarkMat);
  emblemFace.position.set(0, 0.0, 0.035);
  steeringWheelPivot.add(emblemFace);

  // Wide left & right horizontal spokes with thumb button pods.
  const spokeGeo = trackGeo(new THREE.BoxGeometry(0.115, 0.056, 0.024));
  const podGeo = trackGeo(new THREE.BoxGeometry(0.044, 0.038, 0.012));
  const microBtnGeo = trackGeo(new THREE.BoxGeometry(0.01, 0.008, 0.008));
  for (const side of [-1, 1]) {
    const spoke = new THREE.Mesh(spokeGeo, wheelHubMat);
    spoke.position.set(side * 0.115, 0.004, 0.004);
    spoke.rotation.z = side * -0.06;
    steeringWheelPivot.add(spoke);

    const pod = new THREE.Mesh(podGeo, dashLowerMat);
    pod.position.set(side * 0.116, 0.004, 0.016);
    pod.rotation.z = side * -0.06;
    steeringWheelPivot.add(pod);

    for (let r = 0; r < 2; r += 1) {
      for (let c = 0; c < 2; c += 1) {
        const b = new THREE.Mesh(microBtnGeo, buttonMat);
        b.position.set(side * 0.116 + (c - 0.5) * 0.018, 0.004 + (r - 0.5) * 0.014, 0.022);
        steeringWheelPivot.add(b);
      }
    }
  }

  // Sculpted double-cheek bottom spoke framing the characteristic Volvo lower opening.
  const lowerLegGeo = trackGeo(new THREE.BoxGeometry(0.036, 0.095, 0.024));
  for (const side of [-1, 1]) {
    const leg = new THREE.Mesh(lowerLegGeo, wheelHubMat);
    leg.position.set(side * 0.046, -0.105, 0.004);
    leg.rotation.z = side * 0.16;
    steeringWheelPivot.add(leg);
  }
  const lowerBridge = new THREE.Mesh(trackGeo(new THREE.BoxGeometry(0.11, 0.026, 0.022)), wheelHubMat);
  lowerBridge.position.set(0, -0.155, 0.004);
  steeringWheelPivot.add(lowerBridge);

  // ---- 7. Authentic 2008 Volvo V70 left & right interior door panels + wing mirrors ----
  const doorMaterials: DoorPanelMaterials = {
    dashMat,
    dashLowerMat,
    leatherMat: wheelRimMat,
    insertMat: doorInsertMat,
    walnutMat,
    chromeMat,
    brushedAluminumMat,
    darkRecessMat,
    buttonMat,
    switchDotMat,
    headlinerMat,
    speakerGrilleMat,
    bodyPaintMaterial,
    mirrorGlassMat,
  };
  for (const side of [-1, 1] as const) {
    group.add(createDoorPanelAndMirror(side, doorMaterials, trackGeo));
  }

  return {
    group,
    bodyPaintMaterial,
    update(snapshot: DriveSnapshot): void {
      const steerRad = finiteOrZero(snapshot.steeringAngleRad);
      const speedMps = finiteOrZero(snapshot.speedMps);
      const throttle = clamp(finiteOrZero(snapshot.throttle), 0, 1);
      const brake = finiteOrZero(snapshot.brake);

      // Rotate steering wheel clockwise on right turns (negative Z rotation).
      const wheelVisualAngle = clamp(
        steerRad * STEERING_WHEEL_RATIO,
        -MAX_STEERING_WHEEL_RAD,
        MAX_STEERING_WHEEL_RAD,
      );
      steeringWheelPivot.rotation.z = -wheelVisualAngle;

      // Speedometer needle (canvas angle starts at 7:30 o'clock and sweeps clockwise).
      const speedKmh = Math.abs(speedMps) * 3.6;
      const speedRatio = clamp(speedKmh / MAX_SPEEDO_KMH, 0, 1);
      // Needle mesh points along +Y (angle 0); negative Z rotation rotates clockwise.
      speedNeedlePivot.rotation.z = SPEEDO_MIN_ANGLE_RAD - speedRatio * SPEEDO_SWEEP_RAD;

      // Tachometer needle responds smoothly to throttle load and speed.
      const speedLoad = clamp(Math.abs(speedMps) / MAX_REFERENCE_SPEED_MPS, 0, 1);
      const idleRpmRatio = 0.11;
      const simulatedRpmRatio = clamp(
        idleRpmRatio + throttle * 0.45 + speedLoad * 0.42 + (snapshot.gear === "reverse" ? 0.08 : 0),
        idleRpmRatio,
        0.95,
      );
      tachNeedlePivot.rotation.z = TACH_MIN_ANGLE_RAD - simulatedRpmRatio * TACH_SWEEP_RAD;

      // Digital gear indicator window inside the tachometer dial.
      if (gearCtx && lastGearRendered !== snapshot.gear) {
        drawGearWindowCanvas(gearCtx, 64, 64, snapshot.gear);
        gearTexture.needsUpdate = true;
        lastGearRendered = snapshot.gear;
      }

      // Brake warning dot between the twin rings.
      brakeClusterDotMat.emissiveIntensity = brake > 0.05 ? 2.6 : 0.08;

      // Subtle shift knob tilt reflecting automatic gear selection (P forward, R mid, D back).
      const targetShiftTilt =
        snapshot.gear === "stopped" ? 0.2 : snapshot.gear === "reverse" ? 0.04 : -0.16;
      shifterPivot.rotation.x = targetShiftTilt;
    },
    dispose(): void {
      for (const tex of textures) {
        tex.dispose();
      }
      for (const mat of ownMaterials) {
        mat.dispose();
      }
      for (const geo of geometries) {
        geo.dispose();
      }
    },
  };
}
