import * as THREE from "three";

export interface ResourceTracker {
  geo<T extends THREE.BufferGeometry>(geometry: T): T;
  mat<T extends THREE.Material>(material: T): T;
  tex<T extends THREE.Texture>(texture: T): T;
}

export type TrafficPhase = "boulevard" | "avenue";

interface SignalLampMeshes {
  readonly redMat: THREE.MeshStandardMaterial;
  readonly amberMat: THREE.MeshStandardMaterial;
  readonly greenMat: THREE.MeshStandardMaterial;
  readonly redGlow: THREE.MeshBasicMaterial;
  readonly amberGlow: THREE.MeshBasicMaterial;
  readonly greenGlow: THREE.MeshBasicMaterial;
}

export interface TrafficLightController {
  readonly group: THREE.Group;
  update(dtSecs: number): void;
  setCycleTime(cycleTimeSecs: number): void;
}

export interface SignalState {
  readonly red: boolean;
  readonly amber: boolean;
  readonly green: boolean;
}

/**
 * Total Swedish traffic light cycle duration in seconds:
 * - 0.0 ->  9.0: Phase A Green,  Phase B Red
 * - 9.0 -> 11.0: Phase A Amber,  Phase B Red (2.0s)
 * - 11.0 -> 12.5: Phase A Red,   Phase B Red + Amber (1.5s)
 * - 12.5 -> 21.5: Phase A Red,   Phase B Green (9.0s)
 * - 21.5 -> 23.5: Phase A Red,   Phase B Amber (2.0s)
 * - 23.5 -> 25.0: Phase A Red + Amber, Phase B Red (1.5s)
 */
const SIGNAL_CYCLE_SECS = 25.0;
const INITIAL_CYCLE_TIME_SECS = 22.8;

const SWEDISH_YELLOW = "#f2c200";
const SWEDISH_RED = "#c8102e";
const SWEDISH_BLUE = "#00529b";
const SWEDISH_WHITE = "#f2f3f0";
const SIGN_BLACK = "#16181c";

function computeSignalState(cycleTimeSecs: number, phase: TrafficPhase): SignalState {
  const raw = ((cycleTimeSecs % SIGNAL_CYCLE_SECS) + SIGNAL_CYCLE_SECS) % SIGNAL_CYCLE_SECS;
  if (phase === "boulevard") {
    if (raw < 9.0) return { red: false, amber: false, green: true };
    if (raw < 11.0) return { red: false, amber: true, green: false };
    if (raw < 23.5) return { red: true, amber: false, green: false };
    return { red: true, amber: true, green: false };
  }
  if (raw < 11.0) return { red: true, amber: false, green: false };
  if (raw < 12.5) return { red: true, amber: true, green: false };
  if (raw < 21.5) return { red: false, amber: false, green: true };
  if (raw < 23.5) return { red: false, amber: true, green: false };
  return { red: true, amber: false, green: false };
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

function createSpeedLimitTexture(limit: 30 | 50): THREE.CanvasTexture {
  return makeCanvasTexture(256, 256, (ctx, w, h) => {
    const cx = w / 2;
    const cy = h / 2;
    const outerR = w * 0.48;
    const innerR = w * 0.37;

    ctx.clearRect(0, 0, w, h);

    // Outer thin yellow lip used on real Swedish C31 signs.
    ctx.beginPath();
    ctx.arc(cx, cy, outerR, 0, Math.PI * 2);
    ctx.fillStyle = SWEDISH_YELLOW;
    ctx.fill();

    // Bold red ring.
    ctx.beginPath();
    ctx.arc(cx, cy, outerR * 0.96, 0, Math.PI * 2);
    ctx.fillStyle = SWEDISH_RED;
    ctx.fill();

    // Authentic Swedish yellow inner circle.
    ctx.beginPath();
    ctx.arc(cx, cy, innerR, 0, Math.PI * 2);
    ctx.fillStyle = SWEDISH_YELLOW;
    ctx.fill();

    ctx.fillStyle = SIGN_BLACK;
    ctx.font = "bold 124px 'Helvetica Neue', Arial, sans-serif";
    ctx.textAlign = "center";
    ctx.textBaseline = "middle";
    ctx.fillText(String(limit), cx, cy + 6);
  });
}

function createGiveWayTexture(): THREE.CanvasTexture {
  return makeCanvasTexture(256, 256, (ctx, w, h) => {
    ctx.clearRect(0, 0, w, h);

    const drawTriangle = (inset: number, fill: string): void => {
      ctx.beginPath();
      ctx.moveTo(w * 0.06 + inset, h * 0.1 + inset * 0.6);
      ctx.lineTo(w * 0.94 - inset, h * 0.1 + inset * 0.6);
      ctx.lineTo(w * 0.5, h * 0.92 - inset * 1.1);
      ctx.closePath();
      ctx.lineJoin = "round";
      ctx.lineWidth = 10;
      ctx.strokeStyle = fill;
      ctx.stroke();
      ctx.fillStyle = fill;
      ctx.fill();
    };

    // Authentic Swedish B1 Väjningsplikt: inverted triangle, red border, yellow fill.
    drawTriangle(0, SWEDISH_RED);
    drawTriangle(30, SWEDISH_YELLOW);
  });
}

function createRoundaboutTexture(): THREE.CanvasTexture {
  return makeCanvasTexture(256, 256, (ctx, w, h) => {
    const cx = w / 2;
    const cy = h / 2;
    ctx.clearRect(0, 0, w, h);

    // Blue D3 circle with thin white border.
    ctx.beginPath();
    ctx.arc(cx, cy, w * 0.48, 0, Math.PI * 2);
    ctx.fillStyle = SWEDISH_WHITE;
    ctx.fill();

    ctx.beginPath();
    ctx.arc(cx, cy, w * 0.445, 0, Math.PI * 2);
    ctx.fillStyle = SWEDISH_BLUE;
    ctx.fill();

    // Three curved counterclockwise white arrows.
    ctx.strokeStyle = SWEDISH_WHITE;
    ctx.fillStyle = SWEDISH_WHITE;
    ctx.lineWidth = 18;
    ctx.lineCap = "butt";

    const arrowR = w * 0.285;
    for (let i = 0; i < 3; i += 1) {
      const start = -Math.PI / 2 - i * ((Math.PI * 2) / 3) - 0.18;
      const end = start - 1.32;
      ctx.beginPath();
      ctx.arc(cx, cy, arrowR, start, end, true);
      ctx.stroke();

      // Arrowhead at `end`, pointing counterclockwise (tangent of decreasing angle).
      const tipX = cx + Math.cos(end - 0.14) * arrowR;
      const tipY = cy + Math.sin(end - 0.14) * arrowR;
      const tx = Math.sin(end);
      const ty = -Math.cos(end);
      const nx = Math.cos(end);
      const ny = Math.sin(end);

      ctx.beginPath();
      ctx.moveTo(tipX, tipY);
      ctx.lineTo(tipX - tx * 34 + nx * 22, tipY - ty * 34 + ny * 22);
      ctx.lineTo(tipX - tx * 34 - nx * 22, tipY - ty * 34 - ny * 22);
      ctx.closePath();
      ctx.fill();
    }
  });
}

function createPedestrianCrossingTexture(): THREE.CanvasTexture {
  return makeCanvasTexture(256, 256, (ctx, w, h) => {
    ctx.clearRect(0, 0, w, h);

    // Blue B3 square with rounded white border.
    ctx.fillStyle = SWEDISH_BLUE;
    ctx.beginPath();
    ctx.roundRect(4, 4, w - 8, h - 8, 22);
    ctx.fill();

    ctx.strokeStyle = SWEDISH_WHITE;
    ctx.lineWidth = 10;
    ctx.beginPath();
    ctx.roundRect(14, 14, w - 28, h - 28, 16);
    ctx.stroke();

    // Inner white triangle.
    ctx.fillStyle = SWEDISH_WHITE;
    ctx.beginPath();
    ctx.moveTo(w * 0.5, h * 0.16);
    ctx.lineTo(w * 0.87, h * 0.82);
    ctx.lineTo(w * 0.13, h * 0.82);
    ctx.closePath();
    ctx.fill();

    // Black zebra stripes.
    ctx.fillStyle = SIGN_BLACK;
    for (let i = 0; i < 4; i += 1) {
      const sx = w * 0.25 + i * w * 0.135;
      ctx.fillRect(sx, h * 0.72, w * 0.085, h * 0.065);
    }

    // Simplified Herr Gårman walking pedestrian figure.
    ctx.fillStyle = SIGN_BLACK;
    ctx.beginPath();
    ctx.arc(w * 0.49, h * 0.36, w * 0.048, 0, Math.PI * 2);
    ctx.fill();

    ctx.strokeStyle = SIGN_BLACK;
    ctx.lineCap = "round";
    // Torso.
    ctx.lineWidth = 18;
    ctx.beginPath();
    ctx.moveTo(w * 0.49, h * 0.43);
    ctx.lineTo(w * 0.48, h * 0.57);
    ctx.stroke();
    // Legs.
    ctx.lineWidth = 13;
    ctx.beginPath();
    ctx.moveTo(w * 0.48, h * 0.56);
    ctx.lineTo(w * 0.38, h * 0.71);
    ctx.moveTo(w * 0.48, h * 0.56);
    ctx.lineTo(w * 0.6, h * 0.71);
    ctx.stroke();
    // Arms.
    ctx.lineWidth = 11;
    ctx.beginPath();
    ctx.moveTo(w * 0.485, h * 0.46);
    ctx.lineTo(w * 0.39, h * 0.56);
    ctx.moveTo(w * 0.485, h * 0.46);
    ctx.lineTo(w * 0.61, h * 0.53);
    ctx.stroke();
  });
}

function createStopSignTexture(): THREE.CanvasTexture {
  return makeCanvasTexture(256, 256, (ctx, w, h) => {
    const cx = w / 2;
    const cy = h / 2;
    ctx.clearRect(0, 0, w, h);

    const drawOctagon = (radius: number, fill: string): void => {
      ctx.beginPath();
      for (let i = 0; i < 8; i += 1) {
        const angle = (i / 8) * Math.PI * 2 + Math.PI / 8;
        const x = cx + Math.cos(angle) * radius;
        const y = cy + Math.sin(angle) * radius;
        if (i === 0) ctx.moveTo(x, y);
        else ctx.lineTo(x, y);
      }
      ctx.closePath();
      ctx.fillStyle = fill;
      ctx.fill();
    };

    drawOctagon(w * 0.48, SWEDISH_WHITE);
    drawOctagon(w * 0.44, SWEDISH_RED);

    ctx.fillStyle = SWEDISH_WHITE;
    ctx.font = "bold 76px 'Helvetica Neue', Arial, sans-serif";
    ctx.textAlign = "center";
    ctx.textBaseline = "middle";
    ctx.fillText("STOP", cx, cy + 4);
  });
}

function createDirectionalTexture(label: string, arrow: "left" | "right" | "up"): THREE.CanvasTexture {
  return makeCanvasTexture(512, 160, (ctx, w, h) => {
    ctx.clearRect(0, 0, w, h);

    // Classic Swedish blue vägvisare board with crisp white border.
    ctx.fillStyle = SWEDISH_BLUE;
    ctx.fillRect(0, 0, w, h);

    ctx.strokeStyle = SWEDISH_WHITE;
    ctx.lineWidth = 10;
    ctx.strokeRect(8, 8, w - 16, h - 16);

    ctx.fillStyle = SWEDISH_WHITE;
    ctx.font = "bold 72px 'Helvetica Neue', Arial, sans-serif";
    ctx.textBaseline = "middle";

    if (arrow === "left") {
      ctx.textAlign = "left";
      ctx.fillText("←", 30, h / 2 + 2);
      ctx.fillText(label, 120, h / 2 + 4);
    } else if (arrow === "right") {
      ctx.textAlign = "left";
      ctx.fillText(label, 38, h / 2 + 4);
      ctx.textAlign = "right";
      ctx.fillText("→", w - 30, h / 2 + 2);
    } else {
      ctx.textAlign = "left";
      ctx.fillText("↑", 36, h / 2 + 2);
      ctx.fillText(label, 118, h / 2 + 4);
    }
  });
}

function createStreetNameTexture(name: string): THREE.CanvasTexture {
  return makeCanvasTexture(512, 112, (ctx, w, h) => {
    ctx.fillStyle = SWEDISH_WHITE;
    ctx.fillRect(0, 0, w, h);

    ctx.strokeStyle = SIGN_BLACK;
    ctx.lineWidth = 10;
    ctx.strokeRect(7, 7, w - 14, h - 14);

    ctx.fillStyle = SIGN_BLACK;
    ctx.font = "bold 62px 'Helvetica Neue', Arial, sans-serif";
    ctx.textAlign = "center";
    ctx.textBaseline = "middle";
    ctx.fillText(name, w / 2, h / 2 + 3);
  });
}

function createBusStopFlagTexture(): THREE.CanvasTexture {
  return makeCanvasTexture(128, 128, (ctx, w, h) => {
    ctx.fillStyle = SWEDISH_YELLOW;
    ctx.fillRect(0, 0, w, h);
    ctx.fillStyle = SWEDISH_BLUE;
    ctx.fillRect(0, 0, w, h * 0.28);
    ctx.strokeStyle = SIGN_BLACK;
    ctx.lineWidth = 6;
    ctx.strokeRect(3, 3, w - 6, h - 6);

    ctx.fillStyle = SWEDISH_WHITE;
    ctx.font = "bold 26px 'Helvetica Neue', Arial, sans-serif";
    ctx.textAlign = "center";
    ctx.textBaseline = "middle";
    ctx.fillText("BUSS", w / 2, h * 0.15);

    ctx.fillStyle = SIGN_BLACK;
    ctx.font = "bold 46px 'Helvetica Neue', Arial, sans-serif";
    ctx.fillText("H", w / 2, h * 0.65);
  });
}

export interface SwedishSignLibrary {
  readonly postMat: THREE.MeshStandardMaterial;
  readonly backMat: THREE.MeshStandardMaterial;
  readonly speed50Mat: THREE.MeshStandardMaterial;
  readonly speed30Mat: THREE.MeshStandardMaterial;
  readonly giveWayMat: THREE.MeshStandardMaterial;
  readonly roundaboutMat: THREE.MeshStandardMaterial;
  readonly pedestrianMat: THREE.MeshStandardMaterial;
  readonly stopMat: THREE.MeshStandardMaterial;
  readonly busFlagMat: THREE.MeshStandardMaterial;
  readonly centrumLeftMat: THREE.MeshStandardMaterial;
  readonly e4UpMat: THREE.MeshStandardMaterial;
  readonly streetMaterials: Readonly<Record<string, THREE.MeshStandardMaterial>>;
}

export function createSwedishSignLibrary(tracker: ResourceTracker): SwedishSignLibrary {
  const plateMat = (tex: THREE.CanvasTexture): THREE.MeshStandardMaterial =>
    tracker.mat(
      new THREE.MeshStandardMaterial({
        map: tracker.tex(tex),
        transparent: true,
        alphaTest: 0.25,
        roughness: 0.42,
        metalness: 0.12,
      }),
    );

  const solidPlateMat = (tex: THREE.CanvasTexture): THREE.MeshStandardMaterial =>
    tracker.mat(
      new THREE.MeshStandardMaterial({
        map: tracker.tex(tex),
        roughness: 0.42,
        metalness: 0.12,
      }),
    );

  return {
    postMat: tracker.mat(
      new THREE.MeshStandardMaterial({
        color: 0x858b92,
        roughness: 0.42,
        metalness: 0.68,
      }),
    ),
    backMat: tracker.mat(
      new THREE.MeshStandardMaterial({
        color: 0x62676e,
        roughness: 0.55,
        metalness: 0.45,
      }),
    ),
    speed50Mat: plateMat(createSpeedLimitTexture(50)),
    speed30Mat: plateMat(createSpeedLimitTexture(30)),
    giveWayMat: plateMat(createGiveWayTexture()),
    roundaboutMat: plateMat(createRoundaboutTexture()),
    pedestrianMat: plateMat(createPedestrianCrossingTexture()),
    stopMat: plateMat(createStopSignTexture()),
    busFlagMat: solidPlateMat(createBusStopFlagTexture()),
    centrumLeftMat: solidPlateMat(createDirectionalTexture("Centrum", "left")),
    e4UpMat: solidPlateMat(createDirectionalTexture("E4 Norr", "up")),
    streetMaterials: {
      Storgatan: solidPlateMat(createStreetNameTexture("Storgatan")),
      Björkvägen: solidPlateMat(createStreetNameTexture("Björkvägen")),
      Parkgatan: solidPlateMat(createStreetNameTexture("Parkgatan")),
      Kyrkogatan: solidPlateMat(createStreetNameTexture("Kyrkogatan")),
    },
  };
}

function addSignPlate(
  parent: THREE.Group,
  tracker: ResourceTracker,
  frontMat: THREE.MeshStandardMaterial,
  backMat: THREE.MeshStandardMaterial,
  width: number,
  height: number,
  y: number,
  zOffset: number,
): void {
  const plateGeo = tracker.geo(new THREE.PlaneGeometry(width, height));
  const front = new THREE.Mesh(plateGeo, frontMat);
  front.position.set(0, y, zOffset);
  front.castShadow = true;
  parent.add(front);

  const back = new THREE.Mesh(plateGeo, backMat);
  back.rotation.y = Math.PI;
  back.position.set(0, y, zOffset - 0.03);
  parent.add(back);
}

export function createSignPost(
  tracker: ResourceTracker,
  lib: SwedishSignLibrary,
  height: number,
  plates: readonly { mat: THREE.MeshStandardMaterial; width: number; height: number; y: number }[],
): THREE.Group {
  const group = new THREE.Group();
  const pole = new THREE.Mesh(
    tracker.geo(new THREE.CylinderGeometry(0.05, 0.06, height, 10)),
    lib.postMat,
  );
  pole.position.y = height / 2;
  pole.castShadow = true;
  group.add(pole);

  const base = new THREE.Mesh(
    tracker.geo(new THREE.CylinderGeometry(0.11, 0.14, 0.18, 10)),
    lib.backMat,
  );
  base.position.y = 0.09;
  group.add(base);

  for (const plate of plates) {
    addSignPlate(group, tracker, plate.mat, lib.backMat, plate.width, plate.height, plate.y, 0.075);
  }
  return group;
}

export function createDirectionalGantryPost(
  tracker: ResourceTracker,
  lib: SwedishSignLibrary,
  streetName: string,
): THREE.Group {
  const group = new THREE.Group();
  const pole = new THREE.Mesh(
    tracker.geo(new THREE.CylinderGeometry(0.055, 0.068, 3.6, 10)),
    lib.postMat,
  );
  pole.position.y = 1.8;
  pole.castShadow = true;
  group.add(pole);

  addSignPlate(group, tracker, lib.e4UpMat, lib.backMat, 2.1, 0.65, 3.05, 0.08);
  addSignPlate(group, tracker, lib.centrumLeftMat, lib.backMat, 2.1, 0.65, 2.35, 0.08);

  const streetMat = lib.streetMaterials[streetName];
  if (streetMat) {
    addSignPlate(group, tracker, streetMat, lib.backMat, 1.8, 0.4, 3.58, 0.08);
  }
  return group;
}

function buildSignalHead(
  tracker: ResourceTracker,
  housingMat: THREE.MeshStandardMaterial,
  backingMat: THREE.MeshStandardMaterial,
): { head: THREE.Group; lamps: SignalLampMeshes } {
  const head = new THREE.Group();

  // Authentic Swedish white reflective backing border behind the dark signal box.
  const backing = new THREE.Mesh(
    tracker.geo(new THREE.BoxGeometry(0.56, 1.48, 0.05)),
    backingMat,
  );
  backing.position.z = -0.17;
  head.add(backing);

  const body = new THREE.Mesh(
    tracker.geo(new THREE.BoxGeometry(0.44, 1.36, 0.34)),
    housingMat,
  );
  body.castShadow = true;
  head.add(body);

  const lensGeo = tracker.geo(new THREE.CircleGeometry(0.145, 20));
  const visorGeo = tracker.geo(
    new THREE.CylinderGeometry(0.155, 0.155, 0.22, 16, 1, true, Math.PI * 0.6, Math.PI * 0.8),
  );
  const glowGeo = tracker.geo(new THREE.PlaneGeometry(0.62, 0.62));

  const createLamp = (
    y: number,
    onColor: number,
    offColor: number,
  ): { mat: THREE.MeshStandardMaterial; glow: THREE.MeshBasicMaterial } => {
    const mat = tracker.mat(
      new THREE.MeshStandardMaterial({
        color: offColor,
        emissive: onColor,
        emissiveIntensity: 0.0,
        roughness: 0.25,
        metalness: 0.1,
      }),
    );
    const lens = new THREE.Mesh(lensGeo, mat);
    lens.position.set(0, y, 0.175);
    head.add(lens);

    const visor = new THREE.Mesh(visorGeo, housingMat);
    visor.rotation.x = Math.PI / 2;
    visor.position.set(0, y + 0.02, 0.27);
    head.add(visor);

    const glow = tracker.mat(
      new THREE.MeshBasicMaterial({
        color: onColor,
        transparent: true,
        opacity: 0.0,
        depthWrite: false,
        blending: THREE.AdditiveBlending,
      }),
    );
    const glowPlane = new THREE.Mesh(glowGeo, glow);
    glowPlane.position.set(0, y, 0.2);
    head.add(glowPlane);

    return { mat, glow };
  };

  const red = createLamp(0.42, 0xff2222, 0x3b0f0f);
  const amber = createLamp(0.0, 0xffb700, 0x3d2e08);
  const green = createLamp(-0.42, 0x16d964, 0x0a341b);

  return {
    head,
    lamps: {
      redMat: red.mat,
      amberMat: amber.mat,
      greenMat: green.mat,
      redGlow: red.glow,
      amberGlow: amber.glow,
      greenGlow: green.glow,
    },
  };
}

function applyLampState(lamps: SignalLampMeshes, state: SignalState): void {
  lamps.redMat.emissiveIntensity = state.red ? 2.6 : 0.05;
  lamps.redMat.color.setHex(state.red ? 0xff4545 : 0x361212);
  lamps.redGlow.opacity = state.red ? 0.34 : 0.0;

  lamps.amberMat.emissiveIntensity = state.amber ? 2.4 : 0.05;
  lamps.amberMat.color.setHex(state.amber ? 0xffcf33 : 0x382b0c);
  lamps.amberGlow.opacity = state.amber ? 0.32 : 0.0;

  lamps.greenMat.emissiveIntensity = state.green ? 2.4 : 0.05;
  lamps.greenMat.color.setHex(state.green ? 0x3ef285 : 0x0d2f1c);
  lamps.greenGlow.opacity = state.green ? 0.32 : 0.0;
}

/**
 * Builds all 4 synchronized Swedish cantilevered intersection traffic light rigs
 * around the outer ring boulevard.
 */
export function createSwedishTrafficLights(
  tracker: ResourceTracker,
  roadRadius: number,
  roadWidth: number,
): TrafficLightController {
  const group = new THREE.Group();
  const boulevardLamps: SignalLampMeshes[] = [];
  const avenueLamps: SignalLampMeshes[] = [];

  const poleMat = tracker.mat(
    new THREE.MeshStandardMaterial({
      color: 0x5c636b,
      roughness: 0.4,
      metalness: 0.72,
    }),
  );
  const housingMat = tracker.mat(
    new THREE.MeshStandardMaterial({
      color: 0x202327,
      roughness: 0.65,
      metalness: 0.35,
    }),
  );
  const backingMat = tracker.mat(
    new THREE.MeshStandardMaterial({
      color: 0xe6e8e4,
      roughness: 0.55,
      metalness: 0.1,
    }),
  );

  const buildCantileverPole = (
    armReach: number,
    phase: TrafficPhase,
    includeSideHead: boolean,
  ): THREE.Group => {
    const rig = new THREE.Group();
    const poleHeight = 6.0;
    const armHeight = 5.45;

    const mast = new THREE.Mesh(
      tracker.geo(new THREE.CylinderGeometry(0.11, 0.15, poleHeight, 12)),
      poleMat,
    );
    mast.position.y = poleHeight / 2;
    mast.castShadow = true;
    rig.add(mast);

    const footing = new THREE.Mesh(
      tracker.geo(new THREE.CylinderGeometry(0.22, 0.28, 0.25, 10)),
      housingMat,
    );
    footing.position.y = 0.125;
    rig.add(footing);

    // Overhead cantilever arm extending in local -X direction.
    const arm = new THREE.Mesh(
      tracker.geo(new THREE.CylinderGeometry(0.065, 0.085, armReach, 10)),
      poleMat,
    );
    arm.rotation.z = Math.PI / 2;
    arm.position.set(-armReach / 2, armHeight, 0);
    arm.castShadow = true;
    rig.add(arm);

    const strut = new THREE.Mesh(
      tracker.geo(new THREE.CylinderGeometry(0.04, 0.04, armReach * 0.48, 8)),
      poleMat,
    );
    strut.rotation.z = Math.PI / 2 + 0.36;
    strut.position.set(-armReach * 0.22, armHeight - 0.38, 0);
    rig.add(strut);

    const targetList = phase === "boulevard" ? boulevardLamps : avenueLamps;

    // Overhead primary signal head facing +Z toward approaching traffic.
    const overhead = buildSignalHead(tracker, housingMat, backingMat);
    overhead.head.position.set(-armReach + 0.5, armHeight - 0.85, 0.18);
    rig.add(overhead.head);
    targetList.push(overhead.lamps);

    if (includeSideHead) {
      // Lower roadside repeater signal head at driver eye level.
      const side = buildSignalHead(tracker, housingMat, backingMat);
      side.head.scale.setScalar(0.78);
      side.head.position.set(0.0, 2.75, 0.22);
      rig.add(side.head);
      targetList.push(side.lamps);
    }

    return rig;
  };

  const halfW = roadWidth / 2;

  for (let i = 0; i < 4; i += 1) {
    const intersection = new THREE.Group();
    intersection.rotation.y = i * (Math.PI / 2);

    // Boulevard northbound far-side cantilever pole (right ahead from East spawn!).
    const blvdNorth = buildCantileverPole(4.4, "boulevard", true);
    blvdNorth.position.set(roadRadius + halfW + 1.2, 0, -12.6);
    intersection.add(blvdNorth);

    // Boulevard southbound far-side cantilever pole.
    const blvdSouth = buildCantileverPole(4.4, "boulevard", true);
    blvdSouth.position.set(roadRadius - halfW - 1.2, 0, 12.6);
    blvdSouth.rotation.y = Math.PI;
    intersection.add(blvdSouth);

    // Avenue eastbound traffic light (approaching intersection from roundabout).
    const aveEast = buildCantileverPole(3.8, "avenue", true);
    aveEast.position.set(roadRadius - halfW - 1.4, 0, 7.6);
    aveEast.rotation.y = -Math.PI / 2;
    intersection.add(aveEast);

    // Outer neighborhood westbound side-street traffic light.
    const aveWest = buildCantileverPole(3.4, "avenue", true);
    aveWest.position.set(roadRadius + halfW + 1.4, 0, -7.6);
    aveWest.rotation.y = Math.PI / 2;
    intersection.add(aveWest);

    group.add(intersection);
  }

  let cycleTime = INITIAL_CYCLE_TIME_SECS;

  const syncAll = (): void => {
    const blvdState = computeSignalState(cycleTime, "boulevard");
    const aveState = computeSignalState(cycleTime, "avenue");
    for (const lamp of boulevardLamps) {
      applyLampState(lamp, blvdState);
    }
    for (const lamp of avenueLamps) {
      applyLampState(lamp, aveState);
    }
  };
  syncAll();

  return {
    group,
    update(dtSecs: number): void {
      if (!Number.isFinite(dtSecs) || dtSecs <= 0) {
        return;
      }
      cycleTime = (cycleTime + Math.min(dtSecs, 0.5)) % SIGNAL_CYCLE_SECS;
      syncAll();
    },
    setCycleTime(cycleTimeSecs: number): void {
      if (!Number.isFinite(cycleTimeSecs)) {
        return;
      }
      cycleTime = ((cycleTimeSecs % SIGNAL_CYCLE_SECS) + SIGNAL_CYCLE_SECS) % SIGNAL_CYCLE_SECS;
      syncAll();
    },
  };
}
