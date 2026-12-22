import * as THREE from "three";
import { terrainHeight } from "../../core/terrain";
import type { ResourceTracker } from "./swedish-signs";
import type { PbrTextureSet } from "./textures";

export interface PlazaExclusionBounds {
  readonly minX: number;
  readonly maxX: number;
  readonly minZ: number;
  readonly maxZ: number;
}

/** World-space bounds where procedural grass tufts and delineator posts are suppressed. */
export const PLAZA_EXCLUSION_BOUNDS: PlazaExclusionBounds = {
  minX: 70.0,
  maxX: 116.0,
  minZ: -42.0,
  maxZ: 32.0,
};

export function isInPlazaExclusion(x: number, z: number): boolean {
  return (
    x >= PLAZA_EXCLUSION_BOUNDS.minX &&
    x <= PLAZA_EXCLUSION_BOUNDS.maxX &&
    z >= PLAZA_EXCLUSION_BOUNDS.minZ &&
    z <= PLAZA_EXCLUSION_BOUNDS.maxZ
  );
}

export interface CommercialPlazaDependencies {
  readonly tracker: ResourceTracker;
  readonly asphaltSet: PbrTextureSet;
  readonly sidewalkSet: PbrTextureSet;
  readonly graniteSet: PbrTextureSet;
}

const PARKING_STALL_COUNT_PER_ROW = 15;
const PARKING_STALL_WIDTH = 2.6;
const PARKING_STALL_DEPTH = 5.0;
const PARKING_FIRST_STALL_Z = -11.7;
const PARKING_WEST_ROW_CENTER_X = 79.0;
const PARKING_EAST_ROW_CENTER_X = 91.0;
const PARKING_AISLE_CENTER_X = 85.0;
const PARKING_ACCESSIBLE_INDICES = new Set([4, 5]);

const ICA_RED = "#e30613";
const MCD_YELLOW = "#ffbc0d";
const MCD_RED = "#da291c";
const SWEDISH_BLUE = "#00529b";

function makeCanvasTexture(
  width: number,
  height: number,
  draw: (ctx: CanvasRenderingContext2D, w: number, h: number) => void,
  options?: { readonly repeatX?: number; readonly repeatY?: number },
): THREE.CanvasTexture {
  const canvas = document.createElement("canvas");
  canvas.width = width;
  canvas.height = height;
  const ctx = canvas.getContext("2d");
  if (ctx) {
    draw(ctx, width, height);
  }
  const tex = new THREE.CanvasTexture(canvas);
  tex.colorSpace = THREE.SRGBColorSpace;
  tex.anisotropy = 4;
  if (options?.repeatX || options?.repeatY) {
    tex.wrapS = THREE.RepeatWrapping;
    tex.wrapT = THREE.RepeatWrapping;
    tex.repeat.set(options.repeatX ?? 1, options.repeatY ?? 1);
  }
  return tex;
}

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

function createTimberSlatTexture(): THREE.CanvasTexture {
  return makeCanvasTexture(
    256,
    256,
    (ctx, w, h) => {
      ctx.fillStyle = "#3a2515";
      ctx.fillRect(0, 0, w, h);
      const slats = 12;
      const slatW = w / slats;
      for (let i = 0; i < slats; i += 1) {
        const shade = ((i * 37) % 18) - 9;
        ctx.fillStyle = `rgb(${158 + shade}, ${108 + Math.round(shade * 0.7)}, ${64 + Math.round(shade * 0.5)})`;
        ctx.fillRect(i * slatW + 2, 0, slatW - 4, h);
        // Subtle vertical wood grain streaks.
        ctx.fillStyle = "rgba(80, 48, 22, 0.16)";
        ctx.fillRect(i * slatW + slatW * 0.35, 0, 2, h);
        ctx.fillStyle = "rgba(220, 175, 120, 0.12)";
        ctx.fillRect(i * slatW + 3, 0, 2, h);
      }
    },
    { repeatX: 1, repeatY: 1 },
  );
}

function createMcDInteriorWindowTexture(): THREE.CanvasTexture {
  return makeCanvasTexture(512, 256, (ctx, w, h) => {
    const bg = ctx.createLinearGradient(0, 0, 0, h);
    bg.addColorStop(0, "#4a3828");
    bg.addColorStop(0.55, "#7d5b37");
    bg.addColorStop(1, "#3b2c20");
    ctx.fillStyle = bg;
    ctx.fillRect(0, 0, w, h);

    // Warm recessed ceiling pendant glows.
    for (let i = 0; i < 5; i += 1) {
      const px = 56 + i * 100;
      const grad = ctx.createRadialGradient(px, 46, 6, px, 70, 74);
      grad.addColorStop(0, "rgba(255, 244, 210, 0.92)");
      grad.addColorStop(0.4, "rgba(255, 206, 120, 0.42)");
      grad.addColorStop(1, "rgba(255, 190, 90, 0)");
      ctx.fillStyle = grad;
      ctx.fillRect(px - 80, 0, 160, 160);
      ctx.fillStyle = "#26201c";
      ctx.fillRect(px - 1.5, 0, 3, 36);
      ctx.fillStyle = "#ffdf9a";
      ctx.beginPath();
      ctx.ellipse(px, 40, 14, 7, 0, 0, Math.PI * 2);
      ctx.fill();
    }

    // Back counter digital menu glow strip.
    ctx.fillStyle = "#242220";
    ctx.fillRect(140, 86, 232, 34);
    for (let i = 0; i < 4; i += 1) {
      ctx.fillStyle = i % 2 === 0 ? "#f2b830" : "#e8e4da";
      ctx.fillRect(148 + i * 56, 92, 48, 22);
    }

    // Warm café booths & tables silhouettes.
    ctx.fillStyle = "#2e241d";
    for (let i = 0; i < 4; i += 1) {
      const bx = 26 + i * 124;
      ctx.fillRect(bx, h - 78, 72, 10);
      ctx.fillRect(bx + 32, h - 68, 8, 68);
      ctx.fillStyle = "#5f3e26";
      ctx.fillRect(bx - 12, h - 98, 16, 98);
      ctx.fillRect(bx + 68, h - 98, 16, 98);
      ctx.fillStyle = "#2e241d";
    }

    // Subtle glass reflection diagonal sweep.
    const sheen = ctx.createLinearGradient(0, 0, w, h);
    sheen.addColorStop(0.25, "rgba(210, 230, 250, 0.0)");
    sheen.addColorStop(0.42, "rgba(220, 236, 252, 0.16)");
    sheen.addColorStop(0.56, "rgba(210, 230, 250, 0.0)");
    ctx.fillStyle = sheen;
    ctx.fillRect(0, 0, w, h);

    // Dark aluminum mullions.
    ctx.fillStyle = "#1d2124";
    ctx.fillRect(0, 0, w, 8);
    ctx.fillRect(0, h - 8, w, 8);
    for (let x = 0; x <= w; x += 128) {
      ctx.fillRect(x - 4, 0, 8, h);
    }
  });
}

function createMcDMenuBoardTexture(): THREE.CanvasTexture {
  return makeCanvasTexture(512, 256, (ctx, w, h) => {
    ctx.fillStyle = "#1a1f1c";
    ctx.fillRect(0, 0, w, h);

    // Top yellow accent header.
    ctx.fillStyle = MCD_YELLOW;
    ctx.fillRect(0, 0, w, 34);
    ctx.fillStyle = "#1a1f1c";
    ctx.font = "bold 20px 'Helvetica Neue', Arial, sans-serif";
    ctx.textBaseline = "middle";
    ctx.fillText("McDRIVE  •  MENY", 18, 18);
    ctx.textAlign = "right";
    ctx.fillText("ALLA DAGAR 07–24", w - 16, 18);
    ctx.textAlign = "left";

    const cards = [
      { title: "Big Mac & Co", price: "99 kr", color: "#d67b35" },
      { title: "McFeast Meny", price: "109 kr", color: "#b9492c" },
      { title: "McNuggets 9 st", price: "95 kr", color: "#d9a23b" },
      { title: "Happy Meal", price: "55 kr", color: "#c8232c" },
      { title: "Pommes L", price: "35 kr", color: "#e8b41c" },
      { title: "McFlurry Daim", price: "42 kr", color: "#80a8c8" },
    ];

    cards.forEach((card, idx) => {
      const col = idx % 3;
      const row = Math.floor(idx / 3);
      const cx = 14 + col * 164;
      const cy = 48 + row * 98;
      ctx.fillStyle = "#262d29";
      ctx.beginPath();
      ctx.roundRect(cx, cy, 152, 86, 8);
      ctx.fill();

      // Simple food photo emblem.
      ctx.fillStyle = card.color;
      ctx.beginPath();
      ctx.roundRect(cx + 8, cy + 8, 52, 46, 6);
      ctx.fill();
      ctx.fillStyle = "#f2c14e";
      ctx.beginPath();
      ctx.arc(cx + 34, cy + 31, 14, 0, Math.PI * 2);
      ctx.fill();

      ctx.fillStyle = "#f5f6f2";
      ctx.font = "bold 13px 'Helvetica Neue', Arial, sans-serif";
      ctx.fillText(card.title, cx + 66, cy + 28);
      ctx.fillStyle = MCD_YELLOW;
      ctx.font = "bold 18px 'Helvetica Neue', Arial, sans-serif";
      ctx.fillText(card.price, cx + 66, cy + 54);
      ctx.fillStyle = "#9aa49c";
      ctx.font = "10px 'Helvetica Neue', Arial, sans-serif";
      ctx.fillText("inkl. dryck & pommes", cx + 10, cy + 74);
    });
  });
}

function createMcDPylonFaceTexture(): THREE.CanvasTexture {
  return makeCanvasTexture(256, 512, (ctx, w, h) => {
    ctx.fillStyle = "#202528";
    ctx.fillRect(0, 0, w, h);

    // Subtle brushed border.
    ctx.strokeStyle = "#3a4044";
    ctx.lineWidth = 8;
    ctx.strokeRect(6, 6, w - 12, h - 12);

    // Bold Golden Arches M drawn cleanly on dark green/charcoal panel.
    ctx.fillStyle = "#163b2a";
    ctx.beginPath();
    ctx.roundRect(22, 24, w - 44, 236, 20);
    ctx.fill();

    ctx.strokeStyle = MCD_YELLOW;
    ctx.lineWidth = 26;
    ctx.lineCap = "round";
    ctx.lineJoin = "round";
    ctx.beginPath();
    ctx.moveTo(58, 224);
    ctx.bezierCurveTo(64, 56, 122, 56, 128, 198);
    ctx.bezierCurveTo(134, 56, 192, 56, 198, 224);
    ctx.stroke();

    // Red/yellow DRIVE-THRU badge.
    ctx.fillStyle = MCD_RED;
    ctx.beginPath();
    ctx.roundRect(22, 286, w - 44, 82, 12);
    ctx.fill();
    ctx.fillStyle = "#ffffff";
    ctx.font = "bold 30px 'Helvetica Neue', Arial, sans-serif";
    ctx.textAlign = "center";
    ctx.textBaseline = "middle";
    ctx.fillText("DRIVE-THRU", w / 2, 328);

    // Opening hours panel.
    ctx.fillStyle = "#f4f4ee";
    ctx.beginPath();
    ctx.roundRect(22, 392, w - 44, 88, 12);
    ctx.fill();
    ctx.fillStyle = "#1e2326";
    ctx.font = "bold 22px 'Helvetica Neue', Arial, sans-serif";
    ctx.fillText("ÖPPET", w / 2, 422);
    ctx.fillStyle = MCD_RED;
    ctx.font = "bold 32px 'Helvetica Neue', Arial, sans-serif";
    ctx.fillText("07–24", w / 2, 458);
  });
}

function createClearanceBannerTexture(): THREE.CanvasTexture {
  return makeCanvasTexture(1024, 160, (ctx, w, h) => {
    // Yellow/black diagonal hazard border stripes on left & right.
    ctx.fillStyle = MCD_YELLOW;
    ctx.fillRect(0, 0, w, h);

    ctx.fillStyle = "#17191c";
    for (let x = -h; x < w + h; x += 64) {
      if (x < 130 || x > w - 130) {
        ctx.beginPath();
        ctx.moveTo(x, h);
        ctx.lineTo(x + 32, h);
        ctx.lineTo(x + h * 0.6 + 32, 0);
        ctx.lineTo(x + h * 0.6, 0);
        ctx.closePath();
        ctx.fill();
      }
    }

    // Center high-contrast black plate.
    ctx.fillStyle = "#17191c";
    ctx.beginPath();
    ctx.roundRect(140, 14, w - 280, h - 28, 14);
    ctx.fill();

    ctx.strokeStyle = MCD_YELLOW;
    ctx.lineWidth = 6;
    ctx.strokeRect(150, 24, w - 300, h - 48);

    ctx.fillStyle = MCD_YELLOW;
    ctx.font = "bold 56px 'Helvetica Neue', Arial, sans-serif";
    ctx.textAlign = "center";
    ctx.textBaseline = "middle";
    ctx.fillText("DRIVE-THRU  •  MAX 2.8m", w / 2, h / 2 + 2);
  });
}

function createWindowBadgeTexture(num: string, label: string): THREE.CanvasTexture {
  return makeCanvasTexture(256, 96, (ctx, w, h) => {
    ctx.fillStyle = "#1b211f";
    ctx.fillRect(0, 0, w, h);
    ctx.fillStyle = MCD_YELLOW;
    ctx.beginPath();
    ctx.arc(48, h / 2, 32, 0, Math.PI * 2);
    ctx.fill();
    ctx.fillStyle = "#1b211f";
    ctx.font = "bold 42px 'Helvetica Neue', Arial, sans-serif";
    ctx.textAlign = "center";
    ctx.textBaseline = "middle";
    ctx.fillText(num, 48, h / 2 + 2);

    ctx.fillStyle = "#f5f6f2";
    ctx.font = "bold 30px 'Helvetica Neue', Arial, sans-serif";
    ctx.textAlign = "left";
    ctx.fillText(label, 96, h / 2 + 2);
  });
}

function createIcaFacadeTexture(): THREE.CanvasTexture {
  return makeCanvasTexture(
    256,
    256,
    (ctx, w, h) => {
      ctx.fillStyle = "#e4e6e5";
      ctx.fillRect(0, 0, w, h);
      // Clean vertical ribbed metal cladding panels.
      for (let x = 0; x < w; x += 16) {
        ctx.fillStyle = "rgba(0,0,0,0.045)";
        ctx.fillRect(x, 0, 2, h);
        ctx.fillStyle = "rgba(255,255,255,0.22)";
        ctx.fillRect(x + 2, 0, 2, h);
      }
      // Horizontal panel seam.
      ctx.fillStyle = "rgba(0,0,0,0.06)";
      ctx.fillRect(0, h / 2, w, 2);
    },
    { repeatX: 6, repeatY: 1 },
  );
}

function createIcaServettSignTexture(): THREE.CanvasTexture {
  return makeCanvasTexture(1024, 256, (ctx, w, h) => {
    // Crisp illuminated white sign box backing.
    ctx.fillStyle = "#fcfcfa";
    ctx.fillRect(0, 0, w, h);

    // Subtle red accent border.
    ctx.strokeStyle = ICA_RED;
    ctx.lineWidth = 10;
    ctx.strokeRect(5, 5, w - 10, h - 10);

    // Iconic Swedish ICA rounded red emblem block on the left.
    ctx.fillStyle = ICA_RED;
    ctx.beginPath();
    ctx.roundRect(44, 34, 316, 188, 30);
    ctx.fill();

    // Bold white ICA wordmark with crisp modern geometry.
    ctx.fillStyle = "#ffffff";
    ctx.font = "900 italic 138px 'Helvetica Neue', Arial, sans-serif";
    ctx.textAlign = "center";
    ctx.textBaseline = "middle";
    ctx.fillText("ICA", 202, 134);

    // Crisp Swedish supermarket sub-brand "Servett" in signature ICA red.
    ctx.fillStyle = ICA_RED;
    ctx.font = "800 132px 'Helvetica Neue', 'Trebuchet MS', Arial, sans-serif";
    ctx.textAlign = "left";
    ctx.textBaseline = "middle";
    ctx.fillText("Servett", 398, 136);
  });
}

function createIcaEntranceHeaderTexture(): THREE.CanvasTexture {
  return makeCanvasTexture(512, 128, (ctx, w, h) => {
    ctx.fillStyle = ICA_RED;
    ctx.fillRect(0, 0, w, h);
    ctx.fillStyle = "#ffffff";
    ctx.font = "bold 62px 'Helvetica Neue', Arial, sans-serif";
    ctx.textAlign = "center";
    ctx.textBaseline = "middle";
    ctx.fillText("Entré  •  ICA Servett", w / 2, h / 2 + 2);
  });
}

function createIcaHoursSignTexture(): THREE.CanvasTexture {
  return makeCanvasTexture(256, 192, (ctx, w, h) => {
    ctx.fillStyle = "#fcfcfa";
    ctx.fillRect(0, 0, w, h);
    ctx.fillStyle = ICA_RED;
    ctx.fillRect(0, 0, w, 58);
    ctx.fillStyle = "#ffffff";
    ctx.font = "bold 34px 'Helvetica Neue', Arial, sans-serif";
    ctx.textAlign = "center";
    ctx.textBaseline = "middle";
    ctx.fillText("ÖPPET", w / 2, 30);

    ctx.fillStyle = "#1c2023";
    ctx.font = "bold 24px 'Helvetica Neue', Arial, sans-serif";
    ctx.fillText("ALLA DAGAR", w / 2, 94);
    ctx.fillStyle = ICA_RED;
    ctx.font = "900 54px 'Helvetica Neue', Arial, sans-serif";
    ctx.fillText("07–22", w / 2, 146);
  });
}

function createIcaInteriorTexture(): THREE.CanvasTexture {
  return makeCanvasTexture(512, 256, (ctx, w, h) => {
    ctx.fillStyle = "#d9ded8";
    ctx.fillRect(0, 0, w, h);

    // Bright overhead supermarket LED strip lights.
    ctx.fillStyle = "#fffef5";
    for (let x = 24; x < w; x += 96) {
      ctx.fillRect(x, 18, 66, 14);
    }

    // Distant produce & grocery aisles.
    const aisleColors = ["#d94e34", "#6ba14d", "#f0c846", "#e8eef2", "#d87c3b"];
    for (let i = 0; i < 5; i += 1) {
      const ax = 20 + i * 96;
      ctx.fillStyle = "#f2f3ef";
      ctx.fillRect(ax, 76, 78, 128);
      ctx.fillStyle = aisleColors[i % aisleColors.length] ?? "#6ba14d";
      for (let shelf = 0; shelf < 4; shelf += 1) {
        ctx.fillRect(ax + 6, 92 + shelf * 26, 66, 14);
      }
      // Subtle ICA red aisle header.
      ctx.fillStyle = ICA_RED;
      ctx.fillRect(ax + 12, 58, 54, 14);
    }

    // Floor reflection.
    ctx.fillStyle = "#c8cec8";
    ctx.fillRect(0, 204, w, 52);

    // Subtle glass door vertical sheen & frame.
    const sheen = ctx.createLinearGradient(0, 0, w, h);
    sheen.addColorStop(0.28, "rgba(215, 232, 248, 0.0)");
    sheen.addColorStop(0.45, "rgba(215, 232, 248, 0.24)");
    sheen.addColorStop(0.62, "rgba(215, 232, 248, 0.0)");
    ctx.fillStyle = sheen;
    ctx.fillRect(0, 0, w, h);

    ctx.fillStyle = "#8a9299";
    for (let x = 0; x <= w; x += 128) {
      ctx.fillRect(x - 3, 0, 6, h);
    }
    ctx.fillRect(0, 0, w, 8);
  });
}

function createAccessibleStallTexture(): THREE.CanvasTexture {
  return makeCanvasTexture(256, 256, (ctx, w, h) => {
    ctx.fillStyle = "#195ca8";
    ctx.fillRect(0, 0, w, h);

    ctx.strokeStyle = "#f2f4f6";
    ctx.lineWidth = 10;
    ctx.strokeRect(12, 12, w - 24, h - 24);

    // Crisp international wheelchair symbol facing right.
    ctx.strokeStyle = "#ffffff";
    ctx.fillStyle = "#ffffff";
    ctx.lineCap = "round";
    ctx.lineJoin = "round";

    // Head.
    ctx.beginPath();
    ctx.arc(118, 62, 18, 0, Math.PI * 2);
    ctx.fill();

    // Torso, seat & lower leg.
    ctx.lineWidth = 18;
    ctx.beginPath();
    ctx.moveTo(116, 86);
    ctx.lineTo(116, 138);
    ctx.lineTo(164, 138);
    ctx.lineTo(180, 184);
    ctx.lineTo(196, 180);
    ctx.stroke();

    // Arm.
    ctx.lineWidth = 14;
    ctx.beginPath();
    ctx.moveTo(116, 112);
    ctx.lineTo(154, 112);
    ctx.stroke();

    // Wheel arc.
    ctx.lineWidth = 16;
    ctx.beginPath();
    ctx.arc(108, 154, 40, Math.PI * 0.78, Math.PI * 1.92, true);
    ctx.stroke();
  });
}

function createParkingSignTexture(): THREE.CanvasTexture {
  return makeCanvasTexture(128, 128, (ctx, w, h) => {
    ctx.fillStyle = SWEDISH_BLUE;
    ctx.beginPath();
    ctx.roundRect(4, 4, w - 8, h - 8, 14);
    ctx.fill();
    ctx.strokeStyle = "#f4f5f2";
    ctx.lineWidth = 8;
    ctx.beginPath();
    ctx.roundRect(10, 10, w - 20, h - 20, 10);
    ctx.stroke();
    ctx.fillStyle = "#f4f5f2";
    ctx.font = "bold 88px 'Helvetica Neue', Arial, sans-serif";
    ctx.textAlign = "center";
    ctx.textBaseline = "middle";
    ctx.fillText("P", w / 2, h / 2 + 4);
  });
}

function createCartBaySignTexture(): THREE.CanvasTexture {
  return makeCanvasTexture(256, 64, (ctx, w, h) => {
    ctx.fillStyle = ICA_RED;
    ctx.fillRect(0, 0, w, h);
    ctx.fillStyle = "#ffffff";
    ctx.font = "bold 34px 'Helvetica Neue', Arial, sans-serif";
    ctx.textAlign = "center";
    ctx.textBaseline = "middle";
    ctx.fillText("KUNDVAGNAR", w / 2, h / 2 + 2);
  });
}

function createRoadArrowShape(): THREE.Shape {
  const s = new THREE.Shape();
  s.moveTo(-0.18, -1.1);
  s.lineTo(0.18, -1.1);
  s.lineTo(0.18, 0.25);
  s.lineTo(0.55, 0.25);
  s.lineTo(0, 1.15);
  s.lineTo(-0.55, 0.25);
  s.lineTo(-0.18, 0.25);
  s.closePath();
  return s;
}

function createDriveThruStencilTexture(): THREE.CanvasTexture {
  return makeCanvasTexture(512, 128, (ctx, w, h) => {
    ctx.clearRect(0, 0, w, h);
    ctx.fillStyle = "rgba(235, 237, 240, 0.92)";
    ctx.font = "900 66px 'Helvetica Neue', Arial, sans-serif";
    ctx.textAlign = "center";
    ctx.textBaseline = "middle";
    ctx.fillText("DRIVE-THRU", w / 2, h / 2);
  });
}

/**
 * Builds the NE commercial plaza (`x ∈ [72, 114], z ∈ [-40, +29]`, flat terrace at `y = 0`):
 * - Two 10m connecting driveways off the outer ring boulevard (`z = -24`, `z = +10`)
 * - Modern Swedish McDonald's with drivable Drive-Through loop, menu board, clearance arch,
 *   pay/pickup windows, Golden Arches rooftop sign, and roadside pylon sign
 * - ICA Servett grocery store with crisp rooftop signage, Entré sliding doors, Öppet 07–22 sign,
 *   and covered Kundvagnar cart bay
 * - 30-car parking lot (15 West + 15 East stalls, 2 accessible stalls, central 7m aisle, walkway)
 */
export function createCommercialPlaza(deps: CommercialPlazaDependencies): THREE.Group {
  const { tracker, asphaltSet, sidewalkSet, graniteSet } = deps;
  const group = new THREE.Group();
  group.name = "commercial-plaza";

  const makeConformedPlane = (
    cx: number,
    cz: number,
    width: number,
    depth: number,
    segX: number,
    segZ: number,
    yOffset: number,
    uvTile: number,
  ): THREE.BufferGeometry => {
    const geo = new THREE.PlaneGeometry(width, depth, segX, segZ);
    geo.rotateX(-Math.PI / 2);
    geo.translate(cx, 0, cz);
    const pos = geo.getAttribute("position");
    if (pos instanceof THREE.BufferAttribute) {
      for (let i = 0; i < pos.count; i += 1) {
        const vx = pos.getX(i);
        const vz = pos.getZ(i);
        pos.setY(i, terrainHeight(vx, vz) + yOffset);
      }
      pos.needsUpdate = true;
    }
    geo.computeVertexNormals();
    applyWorldBoxUv(geo, uvTile);
    return tracker.geo(geo);
  };

  // ---- Shared PBR materials ----
  const plazaAsphaltMat = tracker.mat(
    new THREE.MeshStandardMaterial({
      color: 0xc2c5c8,
      map: asphaltSet.map,
      normalMap: asphaltSet.normalMap,
      normalScale: new THREE.Vector2(0.85, 0.85),
      roughnessMap: asphaltSet.roughnessMap,
      roughness: 1,
      metalness: 0.0,
      polygonOffset: true,
      polygonOffsetFactor: -1,
      polygonOffsetUnits: -1,
    }),
  );
  const driveThruAsphaltMat = tracker.mat(
    new THREE.MeshStandardMaterial({
      color: 0x9aa0a6,
      map: asphaltSet.map,
      normalMap: asphaltSet.normalMap,
      normalScale: new THREE.Vector2(0.75, 0.75),
      roughnessMap: asphaltSet.roughnessMap,
      roughness: 1,
      metalness: 0.0,
      polygonOffset: true,
      polygonOffsetFactor: -2,
      polygonOffsetUnits: -2,
    }),
  );
  const sidewalkMat = tracker.mat(
    new THREE.MeshStandardMaterial({
      color: 0xf0f1ee,
      map: sidewalkSet.map,
      normalMap: sidewalkSet.normalMap,
      normalScale: new THREE.Vector2(0.9, 0.9),
      roughnessMap: sidewalkSet.roughnessMap,
      roughness: 1,
      metalness: 0.0,
    }),
  );
  const curbMat = tracker.mat(
    new THREE.MeshStandardMaterial({
      color: 0xd9dcde,
      map: graniteSet.map,
      normalMap: graniteSet.normalMap,
      normalScale: new THREE.Vector2(0.85, 0.85),
      roughnessMap: graniteSet.roughnessMap,
      roughness: 1,
      metalness: 0.0,
    }),
  );
  const whitePaintMat = tracker.mat(
    new THREE.MeshStandardMaterial({
      color: 0xf0f2f4,
      roughness: 0.58,
      metalness: 0.0,
      polygonOffset: true,
      polygonOffsetFactor: -3,
      polygonOffsetUnits: -3,
    }),
  );
  const darkSteelMat = tracker.mat(
    new THREE.MeshStandardMaterial({ color: 0x262b30, roughness: 0.36, metalness: 0.72 }),
  );
  const galvSteelMat = tracker.mat(
    new THREE.MeshStandardMaterial({ color: 0xa4acb2, roughness: 0.32, metalness: 0.85 }),
  );
  const charcoalCladMat = tracker.mat(
    new THREE.MeshStandardMaterial({ color: 0x24282c, roughness: 0.48, metalness: 0.35 }),
  );
  const warmTimberTex = tracker.tex(createTimberSlatTexture());
  const warmTimberMat = tracker.mat(
    new THREE.MeshStandardMaterial({ map: warmTimberTex, roughness: 0.72, metalness: 0.0 }),
  );
  const goldenYellowMat = tracker.mat(
    new THREE.MeshStandardMaterial({
      color: 0xffbc0d,
      emissive: 0xffa600,
      emissiveIntensity: 0.72,
      roughness: 0.25,
      metalness: 0.15,
    }),
  );
  const icaRedMat = tracker.mat(
    new THREE.MeshStandardMaterial({ color: 0xe30613, roughness: 0.35, metalness: 0.08 }),
  );
  const icaFacadeTex = tracker.tex(createIcaFacadeTexture());
  const icaFacadeMat = tracker.mat(
    new THREE.MeshStandardMaterial({ map: icaFacadeTex, roughness: 0.56, metalness: 0.12 }),
  );
  const roofMembraneMat = tracker.mat(
    new THREE.MeshStandardMaterial({ color: 0x5c6064, roughness: 0.9, metalness: 0.05 }),
  );
  const lampGlowMat = tracker.mat(
    new THREE.MeshStandardMaterial({
      color: 0xfff8e6,
      emissive: 0xffe4aa,
      emissiveIntensity: 1.0,
      roughness: 0.2,
    }),
  );
  const planterSoilMat = tracker.mat(
    new THREE.MeshStandardMaterial({ color: 0x3b3126, roughness: 0.96 }),
  );
  const hedgeMat = tracker.mat(
    new THREE.MeshStandardMaterial({ color: 0x456334, roughness: 0.88 }),
  );

  // =========================================================================
  // 1. CONNECTING DRIVEWAYS & MAIN PLAZA ASPHALT PAD
  // =========================================================================
  // West apron joining outer ring boulevard (x = 71..76.5) seamlessly for shopper loop & driveways.
  const westApron = new THREE.Mesh(
    makeConformedPlane(73.75, -5.5, 5.5, 69.0, 10, 48, 0.041, 7),
    plazaAsphaltMat,
  );
  westApron.receiveShadow = true;
  group.add(westApron);

  // North driveway apron connecting boulevard (r = 68..76) at z = -24, width 10m.
  const northDriveway = new THREE.Mesh(
    makeConformedPlane(68.8, -24.0, 11.4, 10.2, 16, 8, 0.043, 7),
    plazaAsphaltMat,
  );
  northDriveway.receiveShadow = true;
  group.add(northDriveway);

  // South driveway apron connecting boulevard (r = 68..76) at z = +10, width 10m.
  const southDriveway = new THREE.Mesh(
    makeConformedPlane(70.5, 10.0, 8.2, 10.2, 14, 8, 0.043, 7),
    plazaAsphaltMat,
  );
  southDriveway.receiveShadow = true;
  group.add(southDriveway);

  // Main parking lot asphalt pad (x = 76..100, z = -14.5..+29.0).
  const lotPad = new THREE.Mesh(
    makeConformedPlane(88.0, 7.25, 24.0, 43.5, 4, 4, 0.042, 7),
    plazaAsphaltMat,
  );
  lotPad.receiveShadow = true;
  group.add(lotPad);

  // McDonald's yard asphalt pad (x = 76..108.5, z = -40.2..-14.5).
  const mcdPad = new THREE.Mesh(
    makeConformedPlane(92.25, -27.35, 32.5, 25.7, 4, 4, 0.042, 7),
    plazaAsphaltMat,
  );
  mcdPad.receiveShadow = true;
  group.add(mcdPad);

  // ICA rear/side service apron (x = 99.5..113.5, z = -13..+27).
  const icaPad = new THREE.Mesh(
    makeConformedPlane(106.5, 7.0, 14.0, 40.0, 2, 2, 0.04, 7),
    plazaAsphaltMat,
  );
  icaPad.receiveShadow = true;
  group.add(icaPad);

  // Curb helper (flat plaza at y = 0).
  const addCurb = (x: number, z: number, lenX: number, lenZ: number, h = 0.16): void => {
    const geo = tracker.geo(new THREE.BoxGeometry(lenX, h + 0.12, lenZ));
    applyWorldBoxUv(geo, 1.2);
    const mesh = new THREE.Mesh(geo, curbMat);
    mesh.position.set(x, (h - 0.12) / 2, z);
    mesh.castShadow = true;
    mesh.receiveShadow = true;
    group.add(mesh);
  };

  // Driveway flanking curbs.
  addCurb(72.0, -29.25, 5.2, 0.32);
  addCurb(72.0, -18.75, 5.2, 0.32);
  addCurb(73.2, 4.75, 3.6, 0.32);
  addCurb(73.2, 15.25, 3.6, 0.32);

  // Outer plaza perimeter curbs.
  addCurb(90.0, -40.2, 37.2, 0.34);
  addCurb(108.55, -26.5, 0.34, 27.6);
  addCurb(111.0, -12.85, 5.2, 0.34);
  addCurb(113.6, 7.0, 0.34, 40.0);
  addCurb(92.6, 29.0, 42.2, 0.34);
  addCurb(71.2, -34.8, 0.34, 11.2);
  addCurb(71.2, 22.2, 0.34, 13.8);

  // Painted directional arrows helper.
  const arrowGeo = tracker.geo(new THREE.ShapeGeometry(createRoadArrowShape()));
  arrowGeo.rotateX(-Math.PI / 2);
  const addArrow = (x: number, z: number, yawRad: number, scale = 1.0, y = 0.056): void => {
    const arrow = new THREE.Mesh(arrowGeo, whitePaintMat);
    arrow.position.set(x, y, z);
    arrow.rotation.y = yawRad;
    arrow.scale.setScalar(scale);
    group.add(arrow);
  };

  // North driveway entry/exit arrows (pointing East into plaza, West out).
  addArrow(71.5, -22.2, -Math.PI / 2, 1.05);
  addArrow(71.5, -25.8, Math.PI / 2, 1.05);
  // South driveway entry/exit arrows.
  addArrow(72.6, 11.8, -Math.PI / 2, 1.05);
  addArrow(72.6, 8.2, Math.PI / 2, 1.05);

  // =========================================================================
  // 2. MCDONALD'S WITH DRIVABLE DRIVE-THROUGH (x = 76..108, z = -40..-16)
  // =========================================================================
  const mcdGroup = new THREE.Group();
  mcdGroup.name = "mcdonalds-restaurant";
  group.add(mcdGroup);

  // Drive-through asphalt loop ribbon (4.5m wide dark asphalt around building).
  const dtLaneWidth = 4.5;
  const addDtStraight = (x: number, z: number, w: number, d: number): void => {
    const geo = tracker.geo(new THREE.PlaneGeometry(w, d));
    geo.rotateX(-Math.PI / 2);
    applyWorldBoxUv(geo, 5.5);
    const mesh = new THREE.Mesh(geo, driveThruAsphaltMat);
    mesh.position.set(x, 0.048, z);
    mesh.receiveShadow = true;
    mcdGroup.add(mesh);
  };
  const addDtCorner = (cx: number, cz: number, startAngle: number): void => {
    const geo = tracker.geo(
      new THREE.RingGeometry(0.4, dtLaneWidth + 0.4, 20, 1, startAngle, Math.PI / 2),
    );
    geo.rotateX(-Math.PI / 2);
    applyWorldBoxUv(geo, 5.5);
    const mesh = new THREE.Mesh(geo, driveThruAsphaltMat);
    mesh.position.set(cx, 0.048, cz);
    mesh.receiveShadow = true;
    mcdGroup.add(mesh);
  };

  // West lane (x = 77.95..82.45, center x = 80.2) heading North (-Z).
  addDtStraight(80.2, -26.5, dtLaneWidth, 16.0);
  // North lane (z = -38.75..-34.25, center z = -36.5) heading East (+X).
  addDtStraight(91.85, -36.5, 19.3, dtLaneWidth);
  // East lane (x = 101.25..105.75, center x = 103.5) heading South (+Z).
  addDtStraight(103.5, -27.5, dtLaneWidth, 14.0);
  // Exit return lane (z = -19.75..-15.25, center z = -17.5) heading West (-X) to plaza.
  addDtStraight(91.85, -17.5, 19.3, dtLaneWidth);

  // Smooth corner arcs tying the 4 straights together.
  addDtCorner(82.45, -34.25, Math.PI / 2);
  addDtCorner(101.25, -34.25, 0);
  addDtCorner(101.25, -19.75, -Math.PI / 2);
  addDtCorner(82.45, -19.75, Math.PI);

  // Drive-through painted directional arrows & "DRIVE-THRU" stencil.
  addArrow(80.2, -21.5, 0, 1.0, 0.058);
  addArrow(80.2, -31.5, 0, 1.0, 0.058);
  addArrow(86.5, -36.5, -Math.PI / 2, 1.0, 0.058);
  addArrow(98.0, -36.5, -Math.PI / 2, 1.0, 0.058);
  addArrow(103.5, -32.2, Math.PI, 1.0, 0.058);
  addArrow(103.5, -22.2, Math.PI, 1.0, 0.058);
  addArrow(93.5, -17.5, Math.PI / 2, 1.0, 0.058);

  const dtStencilTex = tracker.tex(createDriveThruStencilTexture());
  const dtStencil = new THREE.Mesh(
    tracker.geo(new THREE.PlaneGeometry(3.8, 0.95)),
    tracker.mat(
      new THREE.MeshStandardMaterial({
        map: dtStencilTex,
        transparent: true,
        roughness: 0.65,
        polygonOffset: true,
        polygonOffsetFactor: -3,
        polygonOffsetUnits: -3,
      }),
    ),
  );
  dtStencil.rotation.x = -Math.PI / 2;
  dtStencil.position.set(80.2, 0.059, -19.0);
  mcdGroup.add(dtStencil);

  // Subtle white drive-through lane edge lines.
  const addWhiteStrip = (x: number, z: number, w: number, d: number, y = 0.055): void => {
    const mesh = new THREE.Mesh(tracker.geo(new THREE.BoxGeometry(w, 0.014, d)), whitePaintMat);
    mesh.position.set(x, y, z);
    group.add(mesh);
  };
  addWhiteStrip(78.05, -26.5, 0.14, 15.8);
  addWhiteStrip(82.35, -26.5, 0.14, 15.8);
  addWhiteStrip(91.85, -38.65, 19.0, 0.14);
  addWhiteStrip(91.85, -34.35, 19.0, 0.14);
  addWhiteStrip(101.35, -27.5, 0.14, 13.8);
  addWhiteStrip(105.65, -27.5, 0.14, 13.8);

  // ---- McDonald's Building (x = 86..100, z = -33..-23, h = 4.6m) ----
  const mcdCenterX = 93.0;
  const mcdCenterZ = -28.0;
  const mcdW = 14.0;
  const mcdD = 10.0;
  const mcdH = 4.6;

  // Raised concrete building pad extending below y = 0 so it never floats.
  const mcdPadGeo = tracker.geo(new THREE.BoxGeometry(mcdW + 1.2, 0.52, mcdD + 1.2));
  applyWorldBoxUv(mcdPadGeo, 1.5);
  const mcdBasePad = new THREE.Mesh(mcdPadGeo, sidewalkMat);
  mcdBasePad.position.set(mcdCenterX, -0.14, mcdCenterZ);
  mcdBasePad.receiveShadow = true;
  mcdGroup.add(mcdBasePad);

  // Main charcoal body.
  const mcdBody = new THREE.Mesh(tracker.geo(new THREE.BoxGeometry(mcdW, mcdH, mcdD)), charcoalCladMat);
  mcdBody.position.set(mcdCenterX, mcdH / 2 + 0.12, mcdCenterZ);
  mcdBody.castShadow = true;
  mcdBody.receiveShadow = true;
  mcdGroup.add(mcdBody);

  // Warm timber vertical slat architectural accent bands on corners & front entrance bay.
  const timberLeft = new THREE.Mesh(tracker.geo(new THREE.BoxGeometry(3.4, mcdH - 0.1, 0.18)), warmTimberMat);
  timberLeft.position.set(88.2, mcdH / 2 + 0.12, -22.96);
  mcdGroup.add(timberLeft);
  const timberRight = new THREE.Mesh(tracker.geo(new THREE.BoxGeometry(2.6, mcdH - 0.1, 0.18)), warmTimberMat);
  timberRight.position.set(98.2, mcdH / 2 + 0.12, -22.96);
  mcdGroup.add(timberRight);
  const timberWest = new THREE.Mesh(tracker.geo(new THREE.BoxGeometry(0.18, mcdH - 0.1, 3.6)), warmTimberMat);
  timberWest.position.set(85.96, mcdH / 2 + 0.12, -25.2);
  mcdGroup.add(timberWest);
  const timberEast = new THREE.Mesh(tracker.geo(new THREE.BoxGeometry(0.18, mcdH - 0.1, 2.4)), warmTimberMat);
  timberEast.position.set(100.04, mcdH / 2 + 0.12, -27.5);
  mcdGroup.add(timberEast);

  // Overhanging flat modern roof + golden fascia accent stripe + parapet coping.
  const overhang = new THREE.Mesh(
    tracker.geo(new THREE.BoxGeometry(mcdW + 1.8, 0.52, mcdD + 1.6)),
    charcoalCladMat,
  );
  overhang.position.set(mcdCenterX, mcdH + 0.2, mcdCenterZ);
  overhang.castShadow = true;
  overhang.receiveShadow = true;
  mcdGroup.add(overhang);

  const mcdFasciaStripe = new THREE.Mesh(
    tracker.geo(new THREE.BoxGeometry(mcdW + 1.86, 0.14, mcdD + 1.66)),
    goldenYellowMat,
  );
  mcdFasciaStripe.position.set(mcdCenterX, mcdH + 0.04, mcdCenterZ);
  mcdGroup.add(mcdFasciaStripe);

  const mcdRoofDeck = new THREE.Mesh(
    tracker.geo(new THREE.BoxGeometry(mcdW + 0.8, 0.12, mcdD + 0.6)),
    roofMembraneMat,
  );
  mcdRoofDeck.position.set(mcdCenterX, mcdH + 0.48, mcdCenterZ);
  mcdRoofDeck.receiveShadow = true;
  mcdGroup.add(mcdRoofDeck);

  // Recessed warm soffit downlights under roof overhang.
  const soffitLightGeo = tracker.geo(new THREE.CircleGeometry(0.14, 12));
  soffitLightGeo.rotateX(Math.PI / 2);
  for (let lx = 87.5; lx <= 98.5; lx += 2.75) {
    for (const lz of [-22.6, -33.4]) {
      const bulb = new THREE.Mesh(soffitLightGeo, lampGlowMat);
      bulb.position.set(lx, mcdH - 0.07, lz);
      mcdGroup.add(bulb);
    }
  }

  // Rooftop HVAC units.
  const hvacA = new THREE.Mesh(tracker.geo(new THREE.BoxGeometry(2.0, 0.72, 1.4)), galvSteelMat);
  hvacA.position.set(95.5, mcdH + 0.88, -30.0);
  hvacA.castShadow = true;
  mcdGroup.add(hvacA);
  const hvacB = new THREE.Mesh(tracker.geo(new THREE.BoxGeometry(1.3, 0.55, 1.1)), galvSteelMat);
  hvacB.position.set(97.8, mcdH + 0.78, -26.4);
  hvacB.castShadow = true;
  mcdGroup.add(hvacB);

  // Warm illuminated interior café windows wrapping South, West, and North sides.
  const mcdWinTex = tracker.tex(createMcDInteriorWindowTexture());
  const mcdWinMat = tracker.mat(
    new THREE.MeshStandardMaterial({
      map: mcdWinTex,
      emissive: 0xffd59a,
      emissiveMap: mcdWinTex,
      emissiveIntensity: 0.55,
      roughness: 0.14,
      metalness: 0.18,
    }),
  );
  const southWin = new THREE.Mesh(tracker.geo(new THREE.PlaneGeometry(7.0, 3.1)), mcdWinMat);
  southWin.position.set(93.4, 1.95, -22.94);
  mcdGroup.add(southWin);

  const westWin = new THREE.Mesh(tracker.geo(new THREE.PlaneGeometry(5.0, 3.1)), mcdWinMat);
  westWin.rotation.y = -Math.PI / 2;
  westWin.position.set(85.94, 1.95, -29.8);
  mcdGroup.add(westWin);

  const northWin = new THREE.Mesh(tracker.geo(new THREE.PlaneGeometry(6.8, 2.7)), mcdWinMat);
  northWin.rotation.y = Math.PI;
  northWin.position.set(92.0, 2.1, -33.06);
  mcdGroup.add(northWin);

  // Small entrance door frame on South side.
  const mcdDoor = new THREE.Mesh(tracker.geo(new THREE.BoxGeometry(1.9, 2.45, 0.12)), darkSteelMat);
  mcdDoor.position.set(91.0, 1.35, -22.91);
  mcdGroup.add(mcdDoor);
  const mcdDoorGlass = new THREE.Mesh(tracker.geo(new THREE.PlaneGeometry(1.55, 2.15)), mcdWinMat);
  mcdDoorGlass.position.set(91.0, 1.35, -22.84);
  mcdGroup.add(mcdDoorGlass);

  // ---- Pay Window (z = -30) & Pickup Window (z = -25) on East wall ----
  const payBadgeTex = tracker.tex(createWindowBadgeTexture("1", "BETALA"));
  const pickupBadgeTex = tracker.tex(createWindowBadgeTexture("2", "HÄMTA"));
  const windows: readonly { readonly z: number; readonly badge: THREE.CanvasTexture }[] = [
    { z: -30.0, badge: payBadgeTex },
    { z: -25.0, badge: pickupBadgeTex },
  ];
  for (const win of windows) {
    const frame = new THREE.Mesh(tracker.geo(new THREE.BoxGeometry(0.24, 1.55, 1.85)), darkSteelMat);
    frame.position.set(100.06, 1.55, win.z);
    mcdGroup.add(frame);

    const glass = new THREE.Mesh(tracker.geo(new THREE.PlaneGeometry(1.55, 1.25)), mcdWinMat);
    glass.rotation.y = Math.PI / 2;
    glass.position.set(100.19, 1.55, win.z);
    mcdGroup.add(glass);

    // Service sill counter.
    const counter = new THREE.Mesh(tracker.geo(new THREE.BoxGeometry(0.42, 0.12, 1.95)), darkSteelMat);
    counter.position.set(100.24, 0.92, win.z);
    mcdGroup.add(counter);

    // Sleek cantilevered metal canopy above window (reaches x = 101.25, clear of lane at 103.5).
    const canopy = new THREE.Mesh(tracker.geo(new THREE.BoxGeometry(1.3, 0.16, 2.7)), charcoalCladMat);
    canopy.position.set(100.62, 2.9, win.z);
    canopy.castShadow = true;
    mcdGroup.add(canopy);

    const badgeMat = tracker.mat(
      new THREE.MeshStandardMaterial({
        map: win.badge,
        emissive: 0xffffff,
        emissiveMap: win.badge,
        emissiveIntensity: 0.4,
        roughness: 0.35,
      }),
    );
    const badge = new THREE.Mesh(tracker.geo(new THREE.PlaneGeometry(1.75, 0.65)), badgeMat);
    badge.rotation.y = Math.PI / 2;
    badge.position.set(101.28, 3.25, win.z);
    mcdGroup.add(badge);
  }

  // ---- Sculpted 3D Golden Arches "M" Rooftop Sign ----
  const createGoldenArches3D = (scale: number): THREE.Group => {
    const arches = new THREE.Group();
    const leftCurve = new THREE.CubicBezierCurve3(
      new THREE.Vector3(-0.98 * scale, 0, 0),
      new THREE.Vector3(-0.92 * scale, 2.35 * scale, 0),
      new THREE.Vector3(-0.08 * scale, 2.35 * scale, 0),
      new THREE.Vector3(0, 0.48 * scale, 0),
    );
    const rightCurve = new THREE.CubicBezierCurve3(
      new THREE.Vector3(0, 0.48 * scale, 0),
      new THREE.Vector3(0.08 * scale, 2.35 * scale, 0),
      new THREE.Vector3(0.92 * scale, 2.35 * scale, 0),
      new THREE.Vector3(0.98 * scale, 0, 0),
    );
    const tubeR = 0.17 * scale;
    const leftMesh = new THREE.Mesh(
      tracker.geo(new THREE.TubeGeometry(leftCurve, 22, tubeR, 12, false)),
      goldenYellowMat,
    );
    const rightMesh = new THREE.Mesh(
      tracker.geo(new THREE.TubeGeometry(rightCurve, 22, tubeR, 12, false)),
      goldenYellowMat,
    );
    leftMesh.castShadow = true;
    rightMesh.castShadow = true;
    arches.add(leftMesh, rightMesh);
    return arches;
  };

  // Roof-mounted Golden Arches facing West (boulevard) and South (parking lot).
  const roofArchBase = new THREE.Mesh(tracker.geo(new THREE.BoxGeometry(0.45, 0.5, 3.2)), darkSteelMat);
  roofArchBase.position.set(87.2, mcdH + 0.72, -28.0);
  mcdGroup.add(roofArchBase);
  const roofArchWest = createGoldenArches3D(1.38);
  roofArchWest.position.set(87.2, mcdH + 0.92, -28.0);
  roofArchWest.rotation.y = Math.PI / 2;
  mcdGroup.add(roofArchWest);

  const roofArchSouthBase = new THREE.Mesh(tracker.geo(new THREE.BoxGeometry(2.8, 0.35, 0.35)), darkSteelMat);
  roofArchSouthBase.position.set(93.0, mcdH + 0.68, -23.6);
  mcdGroup.add(roofArchSouthBase);
  const roofArchSouth = createGoldenArches3D(1.05);
  roofArchSouth.position.set(93.0, mcdH + 0.85, -23.6);
  mcdGroup.add(roofArchSouth);

  // ---- Tall Roadside McDonald's Pylon Sign at (75.5, -36) ----
  const pylon = new THREE.Group();
  pylon.position.set(75.5, 0, -36.0);
  // Slightly angled toward boulevard traffic approaching from South/North.
  pylon.rotation.y = 0.28;
  const pylonPlinth = new THREE.Mesh(tracker.geo(new THREE.BoxGeometry(1.7, 0.7, 1.7)), curbMat);
  pylonPlinth.position.y = 0.22;
  pylonPlinth.castShadow = true;
  pylon.add(pylonPlinth);
  const pylonMast = new THREE.Mesh(tracker.geo(new THREE.CylinderGeometry(0.28, 0.42, 10.6, 16)), darkSteelMat);
  pylonMast.position.y = 5.6;
  pylonMast.castShadow = true;
  pylon.add(pylonMast);

  const pylonFaceTex = tracker.tex(createMcDPylonFaceTexture());
  const pylonFaceMat = tracker.mat(
    new THREE.MeshStandardMaterial({
      map: pylonFaceTex,
      emissive: 0xffffff,
      emissiveMap: pylonFaceTex,
      emissiveIntensity: 0.48,
      roughness: 0.28,
    }),
  );
  const pylonBox = new THREE.Mesh(tracker.geo(new THREE.BoxGeometry(2.35, 4.7, 0.52)), [
    darkSteelMat,
    darkSteelMat,
    darkSteelMat,
    darkSteelMat,
    pylonFaceMat,
    pylonFaceMat,
  ]);
  pylonBox.position.y = 9.0;
  pylonBox.castShadow = true;
  pylon.add(pylonBox);
  mcdGroup.add(pylon);

  // ---- Glowing Menu Board & Order Speaker Post at (83.5, -28) ----
  const menuIsland = new THREE.Mesh(tracker.geo(new THREE.BoxGeometry(1.35, 0.24, 5.2)), curbMat);
  menuIsland.position.set(84.0, 0.06, -28.0);
  menuIsland.receiveShadow = true;
  mcdGroup.add(menuIsland);

  const menuTex = tracker.tex(createMcDMenuBoardTexture());
  const menuFaceMat = tracker.mat(
    new THREE.MeshStandardMaterial({
      map: menuTex,
      emissive: 0xffffff,
      emissiveMap: menuTex,
      emissiveIntensity: 0.65,
      roughness: 0.25,
    }),
  );
  const menuBoard = new THREE.Mesh(tracker.geo(new THREE.BoxGeometry(0.28, 1.85, 3.3)), [
    menuFaceMat,
    menuFaceMat,
    darkSteelMat,
    darkSteelMat,
    darkSteelMat,
    darkSteelMat,
  ]);
  menuBoard.position.set(83.65, 1.55, -28.7);
  menuBoard.castShadow = true;
  mcdGroup.add(menuBoard);

  const menuPost = new THREE.Mesh(tracker.geo(new THREE.BoxGeometry(0.18, 0.85, 0.18)), darkSteelMat);
  menuPost.position.set(83.65, 0.45, -27.5);
  mcdGroup.add(menuPost);
  const menuPost2 = new THREE.Mesh(tracker.geo(new THREE.BoxGeometry(0.18, 0.85, 0.18)), darkSteelMat);
  menuPost2.position.set(83.65, 0.45, -29.9);
  mcdGroup.add(menuPost2);

  // Sleek order speaker bollard.
  const speakerStand = new THREE.Mesh(tracker.geo(new THREE.BoxGeometry(0.22, 1.35, 0.36)), darkSteelMat);
  speakerStand.position.set(83.5, 0.72, -26.3);
  speakerStand.castShadow = true;
  mcdGroup.add(speakerStand);
  const speakerGrill = new THREE.Mesh(tracker.geo(new THREE.PlaneGeometry(0.24, 0.34)), lampGlowMat);
  speakerGrill.rotation.y = -Math.PI / 2;
  speakerGrill.position.set(83.38, 1.15, -26.3);
  mcdGroup.add(speakerGrill);

  // ---- DRIVE-THRU • MAX 2.8m Clearance Arch across North lane (x = 93, z = -36.5) ----
  const archX = 93.0;
  const archPostGeo = tracker.geo(new THREE.BoxGeometry(0.26, 3.9, 0.26));
  for (const pz of [-39.15, -33.85]) {
    const post = new THREE.Mesh(archPostGeo, darkSteelMat);
    post.position.set(archX, 1.95, pz);
    post.castShadow = true;
    mcdGroup.add(post);

    const yellowCollar = new THREE.Mesh(
      tracker.geo(new THREE.BoxGeometry(0.32, 0.9, 0.32)),
      goldenYellowMat,
    );
    yellowCollar.position.set(archX, 0.65, pz);
    mcdGroup.add(yellowCollar);
  }
  const clearanceTex = tracker.tex(createClearanceBannerTexture());
  const clearanceMat = tracker.mat(
    new THREE.MeshStandardMaterial({
      map: clearanceTex,
      emissive: 0xffe066,
      emissiveMap: clearanceTex,
      emissiveIntensity: 0.22,
      roughness: 0.35,
    }),
  );
  // Bottom of beam sits at y = 3.25m so cars pass cleanly underneath!
  const archBeam = new THREE.Mesh(tracker.geo(new THREE.BoxGeometry(0.38, 0.78, 5.56)), [
    clearanceMat,
    clearanceMat,
    darkSteelMat,
    darkSteelMat,
    darkSteelMat,
    darkSteelMat,
  ]);
  archBeam.position.set(archX, 3.64, -36.5);
  archBeam.castShadow = true;
  mcdGroup.add(archBeam);

  // Small planters flanking McDonald's South patio edge (well outside lane).
  const addPlanter = (x: number, z: number, w: number, d: number): void => {
    const box = new THREE.Mesh(tracker.geo(new THREE.BoxGeometry(w, 0.42, d)), curbMat);
    box.position.set(x, 0.21, z);
    box.castShadow = true;
    box.receiveShadow = true;
    group.add(box);
    const soil = new THREE.Mesh(tracker.geo(new THREE.BoxGeometry(w - 0.22, 0.08, d - 0.22)), planterSoilMat);
    soil.position.set(x, 0.41, z);
    group.add(soil);
    const bush = new THREE.Mesh(tracker.geo(new THREE.BoxGeometry(w - 0.35, 0.55, d - 0.35)), hedgeMat);
    bush.position.set(x, 0.68, z);
    bush.castShadow = true;
    group.add(bush);
  };
  addPlanter(88.2, -21.2, 2.8, 0.9);
  addPlanter(97.8, -21.2, 2.8, 0.9);

  // =========================================================================
  // 3. ICA SERVETT GROCERY STORE (x = 100..113, z = -12..+26, h = 5.4m)
  // =========================================================================
  const icaGroup = new THREE.Group();
  icaGroup.name = "ica-servett-store";
  group.add(icaGroup);

  const icaW = 13.0;
  const icaD = 38.0;
  const icaH = 5.4;
  const icaCenterX = 106.5;
  const icaCenterZ = 7.0;

  // Dark granite base plinth extending below y = 0.
  const icaPlinthGeo = tracker.geo(new THREE.BoxGeometry(icaW + 0.16, 0.85, icaD + 0.16));
  applyWorldBoxUv(icaPlinthGeo, 1.4);
  const icaPlinth = new THREE.Mesh(icaPlinthGeo, darkSteelMat);
  icaPlinth.position.set(icaCenterX, 0.05, icaCenterZ);
  icaPlinth.receiveShadow = true;
  icaGroup.add(icaPlinth);

  // Main ribbed off-white commercial facade.
  const icaBodyGeo = tracker.geo(new THREE.BoxGeometry(icaW, icaH - 0.4, icaD));
  applyWorldBoxUv(icaBodyGeo, 4.0);
  const icaBody = new THREE.Mesh(icaBodyGeo, icaFacadeMat);
  icaBody.position.set(icaCenterX, 0.42 + (icaH - 0.4) / 2, icaCenterZ);
  icaBody.castShadow = true;
  icaBody.receiveShadow = true;
  icaGroup.add(icaBody);

  // Iconic ICA Red accent fascia stripe wrapping the top parapet.
  const icaRedBand = new THREE.Mesh(
    tracker.geo(new THREE.BoxGeometry(icaW + 0.18, 0.62, icaD + 0.18)),
    icaRedMat,
  );
  icaRedBand.position.set(icaCenterX, icaH - 0.45, icaCenterZ);
  icaRedBand.castShadow = true;
  icaGroup.add(icaRedBand);

  // Dark aluminum parapet coping cap.
  const icaCoping = new THREE.Mesh(
    tracker.geo(new THREE.BoxGeometry(icaW + 0.28, 0.2, icaD + 0.28)),
    darkSteelMat,
  );
  icaCoping.position.set(icaCenterX, icaH + 0.02, icaCenterZ);
  icaGroup.add(icaCoping);

  const icaRoof = new THREE.Mesh(
    tracker.geo(new THREE.BoxGeometry(icaW - 0.3, 0.1, icaD - 0.3)),
    roofMembraneMat,
  );
  icaRoof.position.set(icaCenterX, icaH - 0.02, icaCenterZ);
  icaRoof.receiveShadow = true;
  icaGroup.add(icaRoof);

  // Rooftop HVAC & skylight units for realistic supermarket silhouette.
  for (const hz of [-6.0, 12.0, 21.0]) {
    const unit = new THREE.Mesh(tracker.geo(new THREE.BoxGeometry(2.4, 0.9, 2.2)), galvSteelMat);
    unit.position.set(108.5, icaH + 0.45, hz);
    unit.castShadow = true;
    icaGroup.add(unit);
  }

  // ---- Prominent Rooftop Sign: "ICA Servett" ----
  const icaSignTex = tracker.tex(createIcaServettSignTexture());
  const icaSignMat = tracker.mat(
    new THREE.MeshStandardMaterial({
      map: icaSignTex,
      emissive: 0xffffff,
      emissiveMap: icaSignTex,
      emissiveIntensity: 0.52,
      roughness: 0.22,
    }),
  );
  // Placed proudly along the West parapet facing the parking lot & boulevard.
  const signW = 16.5;
  const signH = 3.8;
  const signX = 101.2;
  const signZ = 6.0;
  const signY = icaH + 2.15;
  const icaRooftopSign = new THREE.Mesh(tracker.geo(new THREE.BoxGeometry(0.68, signH, signW)), [
    icaSignMat,
    icaSignMat,
    darkSteelMat,
    darkSteelMat,
    darkSteelMat,
    darkSteelMat,
  ]);
  icaRooftopSign.position.set(signX, signY, signZ);
  icaRooftopSign.castShadow = true;
  icaGroup.add(icaRooftopSign);

  // Rear steel A-frame support struts holding the rooftop sign.
  for (const sz of [-1.0, 6.0, 13.0]) {
    const leg = new THREE.Mesh(tracker.geo(new THREE.BoxGeometry(0.22, 3.6, 0.22)), darkSteelMat);
    leg.position.set(signX + 1.0, icaH + 1.6, sz);
    leg.rotation.z = 0.48;
    icaGroup.add(leg);
  }

  // ---- Wide Sliding Glass Entrance Doors ("Entré") at z = 0.0 (opposite accessible stalls i = 4, 5!) ----
  const icaInteriorTex = tracker.tex(createIcaInteriorTexture());
  const icaInteriorMat = tracker.mat(
    new THREE.MeshStandardMaterial({
      map: icaInteriorTex,
      emissive: 0xfff5e0,
      emissiveMap: icaInteriorTex,
      emissiveIntensity: 0.45,
      roughness: 0.12,
      metalness: 0.14,
    }),
  );
  const entranceGlass = new THREE.Mesh(tracker.geo(new THREE.PlaneGeometry(6.6, 3.15)), icaInteriorMat);
  entranceGlass.rotation.y = -Math.PI / 2;
  entranceGlass.position.set(99.94, 1.72, 0.0);
  icaGroup.add(entranceGlass);

  // Stainless doorway frame & glass sliding seam.
  const doorFrameTop = new THREE.Mesh(tracker.geo(new THREE.BoxGeometry(0.22, 0.2, 6.9)), galvSteelMat);
  doorFrameTop.position.set(99.92, 3.35, 0.0);
  icaGroup.add(doorFrameTop);

  // Storefront display windows South of entrance.
  for (const wz of [8.5, 16.5]) {
    const winGlass = new THREE.Mesh(tracker.geo(new THREE.PlaneGeometry(5.6, 2.2)), icaInteriorMat);
    winGlass.rotation.y = -Math.PI / 2;
    winGlass.position.set(99.94, 2.15, wz);
    icaGroup.add(winGlass);
    const frame = new THREE.Mesh(tracker.geo(new THREE.BoxGeometry(0.14, 2.38, 5.82)), darkSteelMat);
    frame.position.set(99.98, 2.15, wz);
    icaGroup.add(frame);
  }

  // Cantilevered Entré canopy projecting over the walkway (x = 97.4..100.0).
  const entryCanopy = new THREE.Mesh(tracker.geo(new THREE.BoxGeometry(2.8, 0.48, 8.6)), charcoalCladMat);
  entryCanopy.position.set(98.6, 3.68, 0.0);
  entryCanopy.castShadow = true;
  icaGroup.add(entryCanopy);

  const entryHeaderTex = tracker.tex(createIcaEntranceHeaderTexture());
  const entryHeaderMat = tracker.mat(
    new THREE.MeshStandardMaterial({
      map: entryHeaderTex,
      emissive: 0xffffff,
      emissiveMap: entryHeaderTex,
      emissiveIntensity: 0.42,
      roughness: 0.3,
    }),
  );
  const entryHeader = new THREE.Mesh(tracker.geo(new THREE.PlaneGeometry(8.4, 0.9)), entryHeaderMat);
  entryHeader.rotation.y = -Math.PI / 2;
  entryHeader.position.set(97.18, 3.85, 0.0);
  icaGroup.add(entryHeader);

  // Canopy recessed warm lights.
  for (const lz of [-2.8, 0.0, 2.8]) {
    const bulb = new THREE.Mesh(soffitLightGeo, lampGlowMat);
    bulb.position.set(98.6, 3.43, lz);
    icaGroup.add(bulb);
  }

  // "Öppet 07–22" illuminated wall sign next to entrance.
  const hoursTex = tracker.tex(createIcaHoursSignTexture());
  const hoursMat = tracker.mat(
    new THREE.MeshStandardMaterial({
      map: hoursTex,
      emissive: 0xffffff,
      emissiveMap: hoursTex,
      emissiveIntensity: 0.36,
      roughness: 0.3,
    }),
  );
  const hoursSign = new THREE.Mesh(tracker.geo(new THREE.BoxGeometry(0.16, 1.15, 1.5)), [
    hoursMat,
    hoursMat,
    darkSteelMat,
    darkSteelMat,
    darkSteelMat,
    darkSteelMat,
  ]);
  hoursSign.position.set(99.84, 2.55, 4.4);
  icaGroup.add(hoursSign);

  // ---- Covered Shopping Cart Bay ("Kundvagnar") beside entrance (z = -7.6..-3.8) ----
  const cartBay = new THREE.Group();
  cartBay.position.set(98.55, 0.14, -6.2);
  const bayPostGeo = tracker.geo(new THREE.BoxGeometry(0.08, 2.25, 0.08));
  for (const bx of [-0.95, 0.95]) {
    for (const bz of [-1.75, 1.75]) {
      const post = new THREE.Mesh(bayPostGeo, galvSteelMat);
      post.position.set(bx, 1.12, bz);
      post.castShadow = true;
      cartBay.add(post);
    }
  }
  const bayGlassMat = tracker.mat(
    new THREE.MeshPhysicalMaterial({
      color: 0xd8e8f2,
      transparent: true,
      opacity: 0.32,
      roughness: 0.08,
      metalness: 0.0,
      side: THREE.DoubleSide,
    }),
  );
  const bayRoof = new THREE.Mesh(tracker.geo(new THREE.BoxGeometry(2.1, 0.08, 3.7)), bayGlassMat);
  bayRoof.position.set(0, 2.26, 0);
  cartBay.add(bayRoof);
  const bayBack = new THREE.Mesh(tracker.geo(new THREE.BoxGeometry(0.05, 1.85, 3.5)), bayGlassMat);
  bayBack.position.set(0.95, 1.1, 0);
  cartBay.add(bayBack);
  const baySide = new THREE.Mesh(tracker.geo(new THREE.BoxGeometry(1.9, 1.85, 0.05)), bayGlassMat);
  baySide.position.set(0, 1.1, -1.75);
  cartBay.add(baySide);

  const baySignTex = tracker.tex(createCartBaySignTexture());
  const baySignMat = tracker.mat(
    new THREE.MeshStandardMaterial({ map: baySignTex, roughness: 0.35 }),
  );
  const baySign = new THREE.Mesh(tracker.geo(new THREE.PlaneGeometry(2.4, 0.48)), baySignMat);
  baySign.rotation.y = -Math.PI / 2;
  baySign.position.set(-1.02, 2.48, 0);
  cartBay.add(baySign);

  // Nested chrome shopping carts inside the bay.
  const cartBasketGeo = tracker.geo(new THREE.BoxGeometry(0.55, 0.42, 0.72));
  const cartFrameGeo = tracker.geo(new THREE.BoxGeometry(0.52, 0.08, 0.65));
  const cartHandleGeo = tracker.geo(new THREE.CylinderGeometry(0.025, 0.025, 0.56, 8));
  cartHandleGeo.rotateX(Math.PI / 2);
  for (let row = 0; row < 2; row += 1) {
    for (let c = 0; c < 4; c += 1) {
      const cx = -0.4 + row * 0.75;
      const cz = -1.1 + c * 0.52;
      const basket = new THREE.Mesh(cartBasketGeo, galvSteelMat);
      basket.position.set(cx, 0.72, cz);
      cartBay.add(basket);
      const base = new THREE.Mesh(cartFrameGeo, darkSteelMat);
      base.position.set(cx, 0.22, cz);
      cartBay.add(base);
      const handle = new THREE.Mesh(cartHandleGeo, icaRedMat);
      handle.position.set(cx, 0.96, cz + 0.36);
      cartBay.add(handle);
    }
  }
  icaGroup.add(cartBay);

  // Yellow/blue Swedish parcel locker (*Paketbox*) against storefront wall.
  const lockerMat = tracker.mat(new THREE.MeshStandardMaterial({ color: 0xf2c200, roughness: 0.45 }));
  const locker = new THREE.Mesh(tracker.geo(new THREE.BoxGeometry(0.65, 2.05, 2.8)), lockerMat);
  locker.position.set(99.55, 1.15, 21.5);
  locker.castShadow = true;
  icaGroup.add(locker);
  const lockerTop = new THREE.Mesh(tracker.geo(new THREE.BoxGeometry(0.68, 0.24, 2.84)), darkSteelMat);
  lockerTop.position.set(99.55, 2.28, 21.5);
  icaGroup.add(lockerTop);

  // =========================================================================
  // 4. BIG 30-CAR PARKING LOT (x = 76..100, z = -14..+28)
  // =========================================================================
  const lotGroup = new THREE.Group();
  lotGroup.name = "ica-parking-lot";
  group.add(lotGroup);

  const stallLineW = 0.14;
  const accessibleTex = tracker.tex(createAccessibleStallTexture());
  const accessibleMat = tracker.mat(
    new THREE.MeshStandardMaterial({
      map: accessibleTex,
      roughness: 0.68,
      polygonOffset: true,
      polygonOffsetFactor: -3,
      polygonOffsetUnits: -3,
    }),
  );
  const wheelStopGeo = tracker.geo(new THREE.BoxGeometry(0.2, 0.13, 1.85));

  // Paint 15 West stalls (x = 76.5..81.5) & 15 East stalls (x = 88.5..93.5) = EXACTLY 30 stalls!
  const rowConfigs: readonly {
    readonly centerX: number;
    readonly isEast: boolean;
    readonly stopOffsetX: number;
  }[] = [
    { centerX: PARKING_WEST_ROW_CENTER_X, isEast: false, stopOffsetX: -1.85 },
    { centerX: PARKING_EAST_ROW_CENTER_X, isEast: true, stopOffsetX: 1.85 },
  ];

  const firstDividerZ = PARKING_FIRST_STALL_Z - PARKING_STALL_WIDTH / 2; // -13.0
  const totalRowDepth = PARKING_STALL_COUNT_PER_ROW * PARKING_STALL_WIDTH; // 39.0

  for (const row of rowConfigs) {
    // 16 horizontal white stall lines creating exactly 15 stalls.
    for (let i = 0; i <= PARKING_STALL_COUNT_PER_ROW; i += 1) {
      const lz = firstDividerZ + i * PARKING_STALL_WIDTH;
      addWhiteStrip(row.centerX, lz, PARKING_STALL_DEPTH, stallLineW, 0.056);
    }
    // Outer continuous backstop line tying the row together.
    const backX = row.isEast
      ? row.centerX + PARKING_STALL_DEPTH / 2
      : row.centerX - PARKING_STALL_DEPTH / 2;
    addWhiteStrip(backX, firstDividerZ + totalRowDepth / 2, stallLineW, totalRowDepth + stallLineW, 0.056);

    // Individual stall wheel stops + blue accessible symbols on East stalls closest to Entré.
    for (let i = 0; i < PARKING_STALL_COUNT_PER_ROW; i += 1) {
      const cz = PARKING_FIRST_STALL_Z + i * PARKING_STALL_WIDTH;
      const stop = new THREE.Mesh(wheelStopGeo, curbMat);
      stop.position.set(row.centerX + row.stopOffsetX, 0.095, cz);
      stop.castShadow = true;
      stop.receiveShadow = true;
      lotGroup.add(stop);

      if (row.isEast && PARKING_ACCESSIBLE_INDICES.has(i)) {
        const decal = new THREE.Mesh(
          tracker.geo(new THREE.PlaneGeometry(2.2, 2.2)),
          accessibleMat,
        );
        decal.rotation.x = -Math.PI / 2;
        decal.rotation.z = Math.PI / 2;
        decal.position.set(row.centerX - 0.55, 0.057, cz);
        lotGroup.add(decal);
      }
    }
  }

  // Painted directional arrows along the 7m central driving aisle (x = 85.0).
  addArrow(PARKING_AISLE_CENTER_X, -8.5, Math.PI, 0.95);
  addArrow(PARKING_AISLE_CENTER_X, 6.5, Math.PI, 0.95);
  addArrow(PARKING_AISLE_CENTER_X, 19.5, Math.PI, 0.95);

  // Small painted pedestrian crosswalk across central aisle toward ICA Entré (z = 0.0),
  // keeping both blue accessible stalls on the East row clean and unobstructed.
  for (let i = 0; i < 4; i += 1) {
    addWhiteStrip(PARKING_AISLE_CENTER_X, -1.35 + i * 0.9, 4.6, 0.44, 0.059);
  }

  // Storefront pedestrian walkway (x = 94.0..100.0, z = -13.0..+27.0) with granite curb.
  const walkwayGeo = tracker.geo(new THREE.BoxGeometry(6.0, 0.28, 40.0));
  applyWorldBoxUv(walkwayGeo, 1.5);
  const walkway = new THREE.Mesh(walkwayGeo, sidewalkMat);
  walkway.position.set(97.0, 0.0, 7.0);
  walkway.receiveShadow = true;
  lotGroup.add(walkway);
  addCurb(94.15, 7.0, 0.3, 40.0, 0.16);

  // Protective steel bollards along walkway curb (leaving Entré crosswalk clear).
  const bollardGeo = tracker.geo(new THREE.CylinderGeometry(0.08, 0.09, 0.92, 10));
  const bollardCapGeo = tracker.geo(new THREE.CylinderGeometry(0.082, 0.082, 0.1, 10));
  for (let bz = -11.5; bz <= 25.5; bz += 3.2) {
    if (bz > -2.4 && bz < 2.4) {
      continue;
    }
    const post = new THREE.Mesh(bollardGeo, darkSteelMat);
    post.position.set(94.55, 0.56, bz);
    post.castShadow = true;
    lotGroup.add(post);
    const cap = new THREE.Mesh(bollardCapGeo, galvSteelMat);
    cap.position.set(94.55, 0.98, bz);
    lotGroup.add(cap);
  }

  // Modern Swedish parking lot LED lamp posts.
  const addParkingLamp = (x: number, z: number, doubleHead: boolean): void => {
    const lamp = new THREE.Group();
    lamp.position.set(x, 0, z);
    const base = new THREE.Mesh(tracker.geo(new THREE.CylinderGeometry(0.18, 0.22, 0.55, 10)), curbMat);
    base.position.y = 0.24;
    lamp.add(base);
    const pole = new THREE.Mesh(tracker.geo(new THREE.CylinderGeometry(0.065, 0.1, 6.2, 10)), darkSteelMat);
    pole.position.y = 3.25;
    pole.castShadow = true;
    lamp.add(pole);
    const sides = doubleHead ? [-1, 1] : [-1];
    for (const side of sides) {
      const arm = new THREE.Mesh(tracker.geo(new THREE.BoxGeometry(0.85, 0.09, 0.12)), darkSteelMat);
      arm.position.set(side * 0.42, 6.25, 0);
      lamp.add(arm);
      const head = new THREE.Mesh(tracker.geo(new THREE.BoxGeometry(0.56, 0.12, 0.34)), darkSteelMat);
      head.position.set(side * 0.78, 6.25, 0);
      head.castShadow = true;
      lamp.add(head);
      const lens = new THREE.Mesh(tracker.geo(new THREE.PlaneGeometry(0.46, 0.24)), lampGlowMat);
      lens.rotation.x = Math.PI / 2;
      lens.position.set(side * 0.78, 6.18, 0);
      lamp.add(lens);
    }
    lotGroup.add(lamp);
  };

  addParkingLamp(94.6, -9.0, true);
  addParkingLamp(94.6, 12.0, true);
  addParkingLamp(94.6, 23.0, true);
  addParkingLamp(75.8, -4.0, false);
  addParkingLamp(75.8, 16.0, false);

  // Swedish blue "P" parking sign at North entrance to the lot.
  const pSignTex = tracker.tex(createParkingSignTexture());
  const pSignMat = tracker.mat(new THREE.MeshStandardMaterial({ map: pSignTex, roughness: 0.3 }));
  const pPole = new THREE.Mesh(tracker.geo(new THREE.CylinderGeometry(0.045, 0.055, 2.9, 8)), galvSteelMat);
  pPole.position.set(76.1, 1.45, -13.9);
  pPole.castShadow = true;
  lotGroup.add(pPole);
  const pPlate = new THREE.Mesh(tracker.geo(new THREE.BoxGeometry(0.06, 0.68, 0.68)), [
    pSignMat,
    pSignMat,
    galvSteelMat,
    galvSteelMat,
    galvSteelMat,
    galvSteelMat,
  ]);
  pPlate.position.set(76.1, 2.68, -13.9);
  lotGroup.add(pPlate);

  return group;
}
