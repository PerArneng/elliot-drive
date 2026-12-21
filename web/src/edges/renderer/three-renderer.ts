import * as THREE from "three";
import { EffectComposer } from "three/examples/jsm/postprocessing/EffectComposer.js";
import { OutputPass } from "three/examples/jsm/postprocessing/OutputPass.js";
import { RenderPass } from "three/examples/jsm/postprocessing/RenderPass.js";
import { UnrealBloomPass } from "three/examples/jsm/postprocessing/UnrealBloomPass.js";
import { createInitialCameraState, stepCameraRig, type CameraRigState } from "../../core/camera";
import type { WorldRenderer } from "../../core/edges";
import type { DriveSnapshot, WorldLayout } from "../../types/drive";
import {
  FOG_DENSITY,
  HORIZON_FOG_COLOR,
  createNordicSky,
  createSkyEnvironment,
  type NordicSky,
} from "./atmosphere";
import { createCarMesh, type CarMeshRig } from "./car-mesh";
import { createTrafficFleetMesh, type TrafficFleetMeshRig } from "./traffic-mesh";
import { createWorldMesh, type WorldMeshRig } from "./world-mesh";

const MAX_DEVICE_PIXEL_RATIO = 2;
const ENVIRONMENT_INTENSITY = 0.9;
const TONE_MAPPING_EXPOSURE = 1.05;
const MSAA_SAMPLES = 4;
// Bloom only catches HDR emissives (lamps, brake/tail lights, gauge backlights), never the daytime sky.
const BLOOM_STRENGTH = 0.28;
const BLOOM_RADIUS = 0.35;
const BLOOM_THRESHOLD = 0.92;

export class ThreeWorldRenderer implements WorldRenderer {
  private renderer: THREE.WebGLRenderer | null = null;
  private scene: THREE.Scene | null = null;
  private camera: THREE.PerspectiveCamera | null = null;
  private envRenderTarget: THREE.WebGLRenderTarget | null = null;
  private sky: NordicSky | null = null;
  private composer: EffectComposer | null = null;
  private car: CarMeshRig | null = null;
  private trafficFleet: TrafficFleetMeshRig | null = null;
  private world: WorldMeshRig | null = null;
  private pendingLayout: WorldLayout | null = null;
  private cameraState: CameraRigState = createInitialCameraState();

  mount(canvas: HTMLCanvasElement): void {
    this.dispose();

    const renderer = new THREE.WebGLRenderer({
      canvas,
      antialias: true,
      powerPreference: "high-performance",
    });
    renderer.setPixelRatio(Math.min(window.devicePixelRatio || 1, MAX_DEVICE_PIXEL_RATIO));
    renderer.shadowMap.enabled = true;
    renderer.shadowMap.type = THREE.PCFSoftShadowMap;
    renderer.toneMapping = THREE.ACESFilmicToneMapping;
    renderer.toneMappingExposure = TONE_MAPPING_EXPOSURE;
    renderer.outputColorSpace = THREE.SRGBColorSpace;

    const scene = new THREE.Scene();
    scene.background = new THREE.Color(HORIZON_FOG_COLOR);
    scene.fog = new THREE.FogExp2(HORIZON_FOG_COLOR, FOG_DENSITY);

    // Preetham daylight sky; it follows the camera so it always surrounds the view.
    const sky = createNordicSky(450);
    scene.add(sky.mesh);

    // Image-based lighting generated from the same sky so the black Volvo V70 reflects real sky and horizon.
    const envRenderTarget = createSkyEnvironment(renderer);
    scene.environment = envRenderTarget.texture;
    scene.environmentIntensity = ENVIRONMENT_INTENSITY;

    const width = canvas.clientWidth || window.innerWidth || 1280;
    const height = canvas.clientHeight || window.innerHeight || 720;
    const camera = new THREE.PerspectiveCamera(68, width / Math.max(1, height), 0.15, 650);
    renderer.setSize(width, height, false);

    // HDR post chain: MSAA scene render -> subtle bloom -> ACES tone mapping + sRGB output.
    const pixelRatio = renderer.getPixelRatio();
    const composerTarget = new THREE.WebGLRenderTarget(width * pixelRatio, height * pixelRatio, {
      type: THREE.HalfFloatType,
      samples: MSAA_SAMPLES,
    });
    const composer = new EffectComposer(renderer, composerTarget);
    composer.setPixelRatio(pixelRatio);
    composer.setSize(width, height);
    composer.addPass(new RenderPass(scene, camera));
    const bloomPass = new UnrealBloomPass(
      new THREE.Vector2(width, height),
      BLOOM_STRENGTH,
      BLOOM_RADIUS,
      BLOOM_THRESHOLD,
    );
    composer.addPass(bloomPass);
    composer.addPass(new OutputPass());

    const car = createCarMesh();
    scene.add(car.group);

    const trafficFleet = createTrafficFleetMesh();
    scene.add(trafficFleet.group);

    this.renderer = renderer;
    this.scene = scene;
    this.camera = camera;
    this.envRenderTarget = envRenderTarget;
    this.sky = sky;
    this.composer = composer;
    this.car = car;
    this.trafficFleet = trafficFleet;
    this.cameraState = createInitialCameraState();

    if (this.pendingLayout) {
      this.attachWorld(this.pendingLayout);
      this.pendingLayout = null;
    }
  }

  setWorld(layout: WorldLayout): void {
    if (!this.scene) {
      this.pendingLayout = layout;
      return;
    }
    this.attachWorld(layout);
  }

  render(snapshot: DriveSnapshot, dtSecs: number): void {
    if (!this.renderer || !this.scene || !this.camera || !this.car) {
      return;
    }

    this.car.update(snapshot);
    this.world?.update(dtSecs, snapshot.x, snapshot.z, snapshot.trafficTimeSecs, snapshot.headingRad);
    this.trafficFleet?.update(snapshot.traffic);

    const step = stepCameraRig(this.cameraState, snapshot, dtSecs);
    this.cameraState = step.state;

    this.camera.position.set(step.pose.position.x, step.pose.position.y, step.pose.position.z);
    this.camera.up.set(step.pose.up.x, step.pose.up.y, step.pose.up.z);
    this.camera.lookAt(step.pose.lookAt.x, step.pose.lookAt.y, step.pose.lookAt.z);
    if (Math.abs(this.camera.fov - step.pose.fovDeg) > 0.05) {
      this.camera.fov = step.pose.fovDeg;
      this.camera.updateProjectionMatrix();
    }

    this.sky?.mesh.position.copy(this.camera.position);

    if (this.composer) {
      this.composer.render(dtSecs);
    } else {
      this.renderer.render(this.scene, this.camera);
    }
  }

  resize(width: number, height: number): void {
    if (!this.renderer || !this.camera) {
      return;
    }
    const safeWidth = Math.max(1, Number.isFinite(width) ? width : 1);
    const safeHeight = Math.max(1, Number.isFinite(height) ? height : 1);
    this.renderer.setPixelRatio(Math.min(window.devicePixelRatio || 1, MAX_DEVICE_PIXEL_RATIO));
    this.renderer.setSize(safeWidth, safeHeight, false);
    if (this.composer) {
      this.composer.setPixelRatio(this.renderer.getPixelRatio());
      this.composer.setSize(safeWidth, safeHeight);
    }
    this.camera.aspect = safeWidth / safeHeight;
    this.camera.updateProjectionMatrix();
  }

  dispose(): void {
    if (this.trafficFleet) {
      this.scene?.remove(this.trafficFleet.group);
      this.trafficFleet.dispose();
      this.trafficFleet = null;
    }
    if (this.world) {
      this.scene?.remove(this.world.group);
      this.world.dispose();
      this.world = null;
    }
    if (this.car) {
      this.scene?.remove(this.car.group);
      this.car.dispose();
      this.car = null;
    }
    if (this.composer) {
      for (const pass of this.composer.passes) {
        pass.dispose();
      }
      this.composer.dispose();
      this.composer = null;
    }
    if (this.sky) {
      this.scene?.remove(this.sky.mesh);
      this.sky.dispose();
      this.sky = null;
    }
    if (this.envRenderTarget) {
      if (this.scene) {
        this.scene.environment = null;
      }
      this.envRenderTarget.dispose();
      this.envRenderTarget = null;
    }
    if (this.renderer) {
      this.renderer.dispose();
      this.renderer = null;
    }
    this.scene = null;
    this.camera = null;
    this.cameraState = createInitialCameraState();
  }

  private attachWorld(layout: WorldLayout): void {
    if (!this.scene) {
      return;
    }
    if (this.world) {
      this.scene.remove(this.world.group);
      this.world.dispose();
      this.world = null;
    }
    const world = createWorldMesh(layout);
    this.scene.add(world.group);
    this.world = world;
  }
}
