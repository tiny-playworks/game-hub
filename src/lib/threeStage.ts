import * as THREE from 'three';

let cachedWebGL: boolean | null = null;

export function supportsWebGL(): boolean {
  if (typeof window === 'undefined') return false;
  if (cachedWebGL !== null) return cachedWebGL;
  try {
    const canvas = document.createElement('canvas');
    cachedWebGL = Boolean(
      window.WebGLRenderingContext &&
        (canvas.getContext('webgl2') || canvas.getContext('webgl')),
    );
  } catch {
    cachedWebGL = false;
  }
  return cachedWebGL;
}

export interface ThreeStageOptions {
  alpha?: boolean;
  antialias?: boolean;
  maxDpr?: number;
  shadows?: boolean;
  shadowMapSize?: number;
  toneMappingExposure?: number;
}

export interface ThreeStage {
  renderer: THREE.WebGLRenderer;
  scene: THREE.Scene;
  resize: () => { width: number; height: number };
  dispose: () => void;
}

export function createThreeStage(
  container: HTMLElement,
  options: ThreeStageOptions = {},
): ThreeStage {
  const maxDpr = options.maxDpr ?? 2;
  const renderer = new THREE.WebGLRenderer({
    antialias: options.antialias ?? true,
    alpha: options.alpha ?? true,
    powerPreference: 'high-performance',
  });
  renderer.setPixelRatio(Math.min(maxDpr, window.devicePixelRatio || 1));
  renderer.outputColorSpace = THREE.SRGBColorSpace;
  renderer.toneMapping = THREE.ACESFilmicToneMapping;
  renderer.toneMappingExposure = options.toneMappingExposure ?? 1.05;
  if (options.shadows) {
    renderer.shadowMap.enabled = true;
    renderer.shadowMap.type = THREE.PCFSoftShadowMap;
  }

  const width = Math.max(1, container.clientWidth);
  const height = Math.max(1, container.clientHeight);
  renderer.setSize(width, height, false);
  renderer.domElement.style.width = '100%';
  renderer.domElement.style.height = '100%';
  renderer.domElement.style.display = 'block';
  container.appendChild(renderer.domElement);

  const scene = new THREE.Scene();

  const resize = () => {
    const w = Math.max(1, container.clientWidth);
    const h = Math.max(1, container.clientHeight);
    renderer.setPixelRatio(Math.min(maxDpr, window.devicePixelRatio || 1));
    renderer.setSize(w, h, false);
    return { width: w, height: h };
  };

  const dispose = () => {
    scene.traverse((obj) => {
      if (obj instanceof THREE.Mesh || obj instanceof THREE.InstancedMesh) {
        obj.geometry?.dispose();
        const mats = Array.isArray(obj.material) ? obj.material : [obj.material];
        for (const m of mats) m?.dispose();
      }
    });
    renderer.dispose();
    if (renderer.domElement.parentNode === container) {
      container.removeChild(renderer.domElement);
    }
  };

  return { renderer, scene, resize, dispose };
}
