import * as THREE from "three";
import { Sky } from "three/examples/jsm/objects/Sky.js";

/**
 * Crisp Scandinavian late-morning daylight: sun ~35° above the horizon, south-east-ish, long soft shadows.
 * Shared by the procedural sky, the sun light and the environment map so highlights and shadows agree.
 */
export const SUN_ELEVATION_DEG = 35;
export const SUN_AZIMUTH_DEG = 38;

/** sRGB horizon haze colour used for distance fog so far hills melt into the sky. */
export const HORIZON_FOG_COLOR = 0xc4d3df;
export const FOG_DENSITY = 0.0032;

/** Overall gain on the Preetham sky radiance (keeps the sky below the bloom threshold). */
const SKY_GAIN = 0.62;

export function sunDirection(target = new THREE.Vector3()): THREE.Vector3 {
  const phi = THREE.MathUtils.degToRad(90 - SUN_ELEVATION_DEG);
  const theta = THREE.MathUtils.degToRad(SUN_AZIMUTH_DEG);
  return target.setFromSphericalCoords(1, phi, theta);
}

export interface NordicSky {
  readonly mesh: Sky;
  dispose(): void;
}

/** Physically inspired Preetham sky tuned for clean, slightly hazy Nordic air. */
export function createNordicSky(scale: number, sunDiskScale = 1): NordicSky {
  const sky = new Sky();
  sky.scale.setScalar(scale);
  sky.frustumCulled = false;
  sky.renderOrder = -1000;

  const material = sky.material;
  material.uniforms["skyGain"] = { value: SKY_GAIN };
  material.uniforms["sunDiskScale"] = { value: sunDiskScale };
  material.fragmentShader = `uniform float skyGain;\nuniform float sunDiskScale;\n${material.fragmentShader
    .replace("gl_FragColor = vec4( retColor, 1.0 );", "gl_FragColor = vec4( retColor * skyGain, 1.0 );")
    .replace("( vSunE * 19000.0 * Fex ) * sundisk", "( vSunE * 19000.0 * sunDiskScale * Fex ) * sundisk")}`;
  material.needsUpdate = true;

  const uniforms = material.uniforms;
  setUniform(uniforms, "turbidity", 3.2);
  setUniform(uniforms, "rayleigh", 1.9);
  setUniform(uniforms, "mieCoefficient", 0.0045);
  setUniform(uniforms, "mieDirectionalG", 0.82);
  const sunUniform = uniforms["sunPosition"];
  if (sunUniform && sunUniform.value instanceof THREE.Vector3) {
    sunDirection(sunUniform.value);
  }

  return {
    mesh: sky,
    dispose(): void {
      sky.geometry.dispose();
      material.dispose();
    },
  };
}

function setUniform(uniforms: Record<string, THREE.IUniform>, name: string, value: number): void {
  const uniform = uniforms[name];
  if (uniform) {
    uniform.value = value;
  }
}

/**
 * Builds a PMREM environment from the procedural sky plus a dark meadow/asphalt ground hemisphere,
 * so the glossy black Volvo reflects a real horizon, blue sky and a sun glint instead of studio boxes.
 */
export function createSkyEnvironment(renderer: THREE.WebGLRenderer): THREE.WebGLRenderTarget {
  const envScene = new THREE.Scene();
  // Dimmed sun disc: a crisp glint on the clearcoat without a blown-out bloom blob on every window.
  const envSky = createNordicSky(60, 0.004);
  envScene.add(envSky.mesh);

  const groundGeo = new THREE.CircleGeometry(80, 48);
  groundGeo.rotateX(-Math.PI / 2);
  const groundMat = new THREE.MeshBasicMaterial({ color: 0x3b4632, side: THREE.DoubleSide });
  const ground = new THREE.Mesh(groundGeo, groundMat);
  ground.position.y = -1.6;
  envScene.add(ground);

  // A soft distant treeline band just below the horizon.
  const bandGeo = new THREE.CylinderGeometry(55, 55, 4, 48, 1, true);
  const bandMat = new THREE.MeshBasicMaterial({ color: 0x2a3a2c, side: THREE.BackSide });
  const band = new THREE.Mesh(bandGeo, bandMat);
  band.position.y = 0.2;
  envScene.add(band);

  const pmrem = new THREE.PMREMGenerator(renderer);
  const target = pmrem.fromScene(envScene, 0.02, 0.1, 200);
  pmrem.dispose();
  envSky.dispose();
  groundGeo.dispose();
  groundMat.dispose();
  bandGeo.dispose();
  bandMat.dispose();
  return target;
}
