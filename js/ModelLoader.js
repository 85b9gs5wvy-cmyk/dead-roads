// ModelLoader.js
// Reusable async .glb loader: lazy Draco support, shadow flags on every mesh, texture quality,
// AnimationMixer when clips exist, and a cache so repeated props are cheap clones.
// v1.5.4 mobile-safe PBR pipeline: automatic 512x512 VRAM cap on touch devices across all presets,
// queued concurrent loading (max 3) with frame yields to prevent WebGL context loss, and lazy Draco.
import * as THREE from 'three';
import { GLTFLoader } from 'three/addons/loaders/GLTFLoader.js';
import { DRACOLoader } from 'three/addons/loaders/DRACOLoader.js';
import * as SkeletonUtils from 'three/addons/utils/SkeletonUtils.js';

const TEX_KEYS = [
  'map', 'normalMap', 'roughnessMap', 'metalnessMap', 'aoMap',
  'emissiveMap', 'clearcoatMap', 'clearcoatRoughnessMap', 'clearcoatNormalMap'
];
const SRGB_KEYS = new Set(['map', 'emissiveMap']);

const IS_MOBILE = typeof navigator !== 'undefined' && (
  navigator.maxTouchPoints > 0 || /iPhone|iPad|iPod|Android/i.test(navigator.userAgent)
);

export class ModelLoader {
  /**
   * @param {object} opts
   * @param {THREE.LoadingManager} [opts.manager]
   * @param {THREE.WebGLRenderer}  [opts.renderer]   used to pick max anisotropy
   * @param {string} [opts.dracoPath]                 Draco decoder folder (CDN by default)
   * @param {number} [opts.maxTextureSize]            downscale any model texture larger than this
   * @param {boolean} [opts.lite]                     Low quality: drop clearcoat layers
   */
  constructor({ manager, renderer, dracoPath, maxTextureSize = 0, lite = false } = {}) {
    this.manager = manager ?? THREE.DefaultLoadingManager;

    const rawAniso = renderer ? renderer.capabilities.getMaxAnisotropy() : 4;
    this.anisotropy = IS_MOBILE ? Math.min(4, rawAniso) : rawAniso;

    // On mobile devices, cap textures at 512x512 even on Medium/High so WebGL VRAM never overflows
    this.maxTextureSize = IS_MOBILE
      ? (maxTextureSize > 0 ? Math.min(512, maxTextureSize) : 512)
      : maxTextureSize;

    this.lite = lite;
    this._scaled = new WeakSet();
    this._canvasOf = new WeakMap();

    // Attach Draco without calling preload() so boot isn't slowed by unnecessary WASM downloads
    const draco = new DRACOLoader(this.manager);
    draco.setDecoderPath(dracoPath ?? 'https://cdn.jsdelivr.net/npm/three@0.170.0/examples/jsm/libs/draco/gltf/');

    this.gltf = new GLTFLoader(this.manager);
    this.gltf.setDRACOLoader(draco);

    this.cache = new Map();   // url -> Promise<gltf>
    this.mixers = new Set();  // live AnimationMixers, ticked by update()

    // Concurrency queue (max 3 models decoding at once) to prevent mobile RAM/VRAM spikes
    this._activeLoads = 0;
    this._maxConcurrent = IS_MOBILE ? 3 : 6;
    this._queue = [];
  }

  /**
   * Load a .glb and return a ready-to-add instance.
   * @returns {Promise<{scene: THREE.Object3D, animations: THREE.AnimationClip[], mixer: THREE.AnimationMixer|null, actions: Object<string,THREE.AnimationAction>}>}
   */
  async load(url, { castShadow = true, receiveShadow = true, envMapIntensity = 1.0, onProgress } = {}) {
    if (!this.cache.has(url)) {
      const promise = this.#enqueueLoad(url, { castShadow, receiveShadow, envMapIntensity, onProgress });
      this.cache.set(url, promise);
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
    if (instance?.mixer) {
      instance.mixer.stopAllAction();
      this.mixers.delete(instance.mixer);
    }
  }

  // ---------------------------------------------------------------------------------
  #enqueueLoad(url, opts) {
    return new Promise((resolve, reject) => {
      const run = () => {
        this._activeLoads++;
        this.gltf.load(
          url,
          (g) => {
            // Yield one tick so mobile browser watchdogs and GC can breathe between heavy models
            setTimeout(() => {
              try {
                this.#prepare(g.scene, opts);
                resolve(g);
              } catch (err) {
                reject(err);
              } finally {
                this._activeLoads--;
                this.#drainQueue();
              }
            }, 0);
          },
          opts.onProgress,
          (err) => {
            this._activeLoads--;
            this.#drainQueue();
            reject(err);
          }
        );
      };

      if (this._activeLoads < this._maxConcurrent) {
        run();
      } else {
        this._queue.push(run);
      }
    });
  }

  #drainQueue() {
    while (this._activeLoads < this._maxConcurrent && this._queue.length > 0) {
      const next = this._queue.shift();
      next();
    }
  }

  #instantiate(gltf) {
    const scene = SkeletonUtils.clone(gltf.scene);

    let mixer = null;
    const actions = {};
    if (gltf.animations?.length) {
      mixer = new THREE.AnimationMixer(scene);
      for (const clip of gltf.animations) actions[clip.name] = mixer.clipAction(clip);
      this.mixers.add(mixer);
    }
    return { scene, animations: gltf.animations ?? [], mixer, actions };
  }

  /** Downscale oversized textures via standard HTMLCanvasElement (most reliable on mobile WebKit). */
  #downscale(t, closeLater) {
    const img = t.image;
    const max = this.maxTextureSize;
    if (!img || this._scaled.has(t) || !(img.width > max || img.height > max)) return;
    this._scaled.add(t);

    try {
      let c = this._canvasOf.get(img);
      if (!c) {
        const scale = max / Math.max(img.width, img.height);
        const w = Math.max(1, Math.round(img.width * scale));
        const h = Math.max(1, Math.round(img.height * scale));
        c = document.createElement('canvas');
        c.width = w;
        c.height = h;
        const g = c.getContext('2d');
        g.imageSmoothingEnabled = true;
        g.imageSmoothingQuality = 'high';
        g.drawImage(img, 0, 0, w, h);
        this._canvasOf.set(img, c);
        closeLater.add(img);
      }
      t.image = c;
      t.needsUpdate = true;
    } catch (e) {
      console.warn('texture downscale skipped', e);
    }
  }

  #prepare(root, { castShadow, receiveShadow, envMapIntensity }) {
    const closeLater = new Set();
    root.traverse((o) => {
      if (!o.isMesh) return;
      o.castShadow = castShadow;
      o.receiveShadow = receiveShadow;
      const mats = Array.isArray(o.material) ? o.material : [o.material];
      for (const m of mats) {
        if (!m) continue;
        for (const key of TEX_KEYS) {
          const t = m[key];
          if (!t) continue;
          t.anisotropy = this.anisotropy;
          const cs = SRGB_KEYS.has(key) ? THREE.SRGBColorSpace : THREE.NoColorSpace;
          if (t.colorSpace !== cs) {
            t.colorSpace = cs;
            t.needsUpdate = true;
          }
          if (this.maxTextureSize) this.#downscale(t, closeLater);
        }
        if (this.lite && m.clearcoat) m.clearcoat = 0;
        if ('envMapIntensity' in m) m.envMapIntensity = envMapIntensity;
        if (/glass/i.test(m.name)) o.castShadow = false;
        m.needsUpdate = true;
      }
    });
    for (const img of closeLater) img.close?.();
  }
}
