// ModelLoader.js
// Reusable async .glb loader: Draco support, shadow flags on every mesh, texture
// caching, AnimationMixer support, and clone helpers.

import * as THREE from 'three';
import { GLTFLoader } from 'three/addons/loaders/GLTFLoader.js';
import { DRACOLoader } from 'three/addons/loaders/DRACOLoader.js';

const draco = new DRACOLoader();
draco.setDecoderPath('https://www.gstatic.com/draco/versioned/decoders/1.5.7/');

const loader = new GLTFLoader();
loader.setDRACOLoader(draco);

const cache = new Map();

export async function loadModel(url, { castShadow = true, receiveShadow = true } = {}) {
  if (cache.has(url)) {
    return cloneGltf(cache.get(url), { castShadow, receiveShadow });
  }
  const gltf = await loader.loadAsync(url);
  cache.set(url, gltf);
  prepareGltf(gltf, { castShadow, receiveShadow });
  return gltf;
}

function prepareGltf(gltf, { castShadow, receiveShadow }) {
  gltf.scene.traverse((obj) => {
    if (obj.isMesh) {
      obj.castShadow = castShadow;
      obj.receiveShadow = receiveShadow;
      if (obj.material) {
        if (Array.isArray(obj.material)) {
          obj.material.forEach((m) => { m.side = THREE.FrontSide; });
        } else {
          obj.material.side = THREE.FrontSide;
        }
      }
    }
  });
}

export function cloneGltf(gltf, opts = {}) {
  const clone = {
    scene: gltf.scene.clone(true),
    animations: gltf.animations.slice(),
    cameras: gltf.cameras.slice(),
    asset: gltf.asset,
    parser: gltf.parser,
    userData: { ...gltf.userData },
  };
  prepareGltf(clone, opts);
  return clone;
}

export function createMixer(gltf) {
  if (!gltf.animations || gltf.animations.length === 0) return null;
  return new THREE.AnimationMixer(gltf.scene);
}
