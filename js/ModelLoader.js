// ModelLoader.js
// Reusable async .glb loader: Draco support, shadow flags on every mesh, texture quality,
// AnimationMixer when clips exist, and a cache so repeated props are cheap clones.
import * as THREE from 'three';
import { GLTFLoader } from 'three/addons/loaders/GLTFLoader.js';
import { DRACOLoader } from 'three/addons/loaders/DRACOLoader.js';
import * as SkeletonUtils from 'three/addons/utils/SkeletonUtils.js';

export class ModelLoader {
  /**
   * @param {object} opts
   * @param {THREE.LoadingManager} [opts.manager]
   * @param {THREE.WebGLRenderer}  [opts.renderer]   used to pick max anisotropy
   * @param {string} [opts.dracoPath]                 Draco decoder folder (CDN by default)
   */
  constructor({ manager, renderer, dracoPath } = {}) {
    this.manager = manager ?? THREE.DefaultLoadingManager;
    this.anisotropy = renderer ? Math.min(8, renderer.capabilities.getMaxAnisotropy()) : 4;

    const draco = new DRACOLoader(this.manager);
    draco.setDecoderPath(dracoPath ?? 'https://cdn.jsdelivr.net/npm/three@0.170.0/examples/jsm/libs/draco/gltf/');
    draco.preload();

    this.gltf = new GLTFLoader(this.manager);
    this.gltf.setDRACOLoader(draco);

    this.cache = new Map();   // url -> Promise<gltf>
    this.mixers = new Set();  // live AnimationMixers, ticked by update()
  }

  /**
   * Load a .glb and return a ready-to-add instance.
   * @returns {Promise<{scene: THREE.Object3D, animations: THREE.AnimationClip[], mixer: THREE.AnimationMixer|null, actions: Object<string,THREE.AnimationAction>}>}
   */
  async load(url, { castShadow = true, receiveShadow = true, envMapIntensity = 1.0, onProgress } = {}) {
    if (!this.cache.has(url)) {
      this.cache.set(url, new Promise((resolve, reject) => {
        this.gltf.load(url, (g) => { this.#prepare(g.scene, { castShadow, receiveShadow, envMapIntensity }); resolve(g); }, onProgress, reject);
      }));
    }
    const gltf = await this.cache.get(url);
    return this.#instantiate(gltf);
  }

  /** Another copy of an already-loaded model (shares geometry + materials). */
  async instance(url) {
    return this.load(url);
  }

  update(dt) {
    for (const m of this.mixers) m.update(dt);
  }

  dispose(instance) {
    if (instance?.mixer) { instance.mixer.stopAllAction(); this.mixers.delete(instance.mixer); }
  }

  // ---------------------------------------------------------------------------------
  #instantiate(gltf) {
    // Every request gets its own skeleton-safe clone. The loaded gltf.scene stays a pristine,
    // never-added template, so game code can never write into it (Object3D.clone() deep-copies
    // userData with JSON.stringify, which would fail on anything circular stored there).
    const scene = SkeletonUtils.clone(gltf.scene);

    let mixer = null; const actions = {};
    if (gltf.animations?.length) {
      mixer = new THREE.AnimationMixer(scene);
      for (const clip of gltf.animations) actions[clip.name] = mixer.clipAction(clip);
      this.mixers.add(mixer);
    }
    return { scene, animations: gltf.animations ?? [], mixer, actions };
  }

  #prepare(root, { castShadow, receiveShadow, envMapIntensity }) {
    root.traverse((o) => {
      if (!o.isMesh) return;
      o.castShadow = castShadow;
      o.receiveShadow = receiveShadow;
      const mats = Array.isArray(o.material) ? o.material : [o.material];
      for (const m of mats) {
        if (!m) continue;
        for (const key of ['map', 'normalMap', 'roughnessMap', 'metalnessMap', 'aoMap', 'emissiveMap']) {
          if (m[key]) m[key].anisotropy = this.anisotropy;
        }
        if ('envMapIntensity' in m) m.envMapIntensity = envMapIntensity;
        // glass-like materials should not self-shadow into black
        if (/glass/i.test(m.name)) o.castShadow = false;
        m.needsUpdate = true;
      }
    });
  }
}
