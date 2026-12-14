// ModelLoader.js
// Reusable async .glb loader: Draco support, shadow flags on every mesh, texture quality,
// AnimationMixer when clips exist, and a cache so repeated props are cheap clones.
// v1.5.2 PBR pipeline: colour data (base colour / emissive) in sRGB, data maps (normal, ORM, clearcoat) linear,
// full hardware anisotropy on every map, and a quality cap - on Low every model texture is downscaled to
// 512 x 512 once at load (mobile Safari VRAM stays lean) and clearcoat layers are switched off.
import * as THREE from 'three';
import { GLTFLoader } from 'three/addons/loaders/GLTFLoader.js';
import { DRACOLoader } from 'three/addons/loaders/DRACOLoader.js';
import * as SkeletonUtils from 'three/addons/utils/SkeletonUtils.js';

const TEX_KEYS = ['map', 'normalMap', 'roughnessMap', 'metalnessMap', 'aoMap', 'emissiveMap', 'clearcoatMap', 'clearcoatRoughnessMap', 'clearcoatNormalMap'];
const SRGB_KEYS = new Set(['map', 'emissiveMap']);

export class ModelLoader {
  /**
   * @param {object} opts
   * @param {THREE.LoadingManager} [opts.manager]
   * @param {THREE.WebGLRenderer}  [opts.renderer]   used to pick max anisotropy
   * @param {string} [opts.dracoPath]                 Draco decoder folder (CDN by default)
   * @param {number} [opts.maxTextureSize]            downscale any model texture larger than this (Low: 512)
   * @param {boolean} [opts.lite]                     Low quality: drop clearcoat layers
   */
  constructor({ manager, renderer, dracoPath, maxTextureSize = 0, lite = false } = {}) {
    this.manager = manager ?? THREE.DefaultLoadingManager;
    this.anisotropy = renderer ? renderer.capabilities.getMaxAnisotropy() : 4;
    this.maxTextureSize = maxTextureSize; this.lite = lite;
    this._scaled = new WeakSet(); this._canvasOf = new WeakMap();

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

  /** draw an oversized texture into a canvas at maxTextureSize (keeps glTF orientation: flipY stays false).
   *  Textures that share one decoded image share one canvas; the full-size bitmaps are closed after the pass. */
  #downscale(t, closeLater) {
    const img = t.image, max = this.maxTextureSize;
    if (!img || this._scaled.has(t) || !(img.width > max || img.height > max)) return;
    this._scaled.add(t);
    try {
      let c = this._canvasOf.get(img);
      if (!c) {
        const w = Math.min(max, img.width), h = Math.min(max, img.height);
        c = typeof OffscreenCanvas !== 'undefined' ? new OffscreenCanvas(w, h) : Object.assign(document.createElement('canvas'), { width: w, height: h });
        const g = c.getContext('2d'); g.imageSmoothingQuality = 'high'; g.drawImage(img, 0, 0, w, h);
        this._canvasOf.set(img, c); closeLater.add(img);
      }
      t.image = c; t.needsUpdate = true;
    } catch (e) { console.warn('texture downscale skipped', e); }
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
          const t = m[key]; if (!t) continue;
          t.anisotropy = this.anisotropy;
          const cs = SRGB_KEYS.has(key) ? THREE.SRGBColorSpace : THREE.NoColorSpace;
          if (t.colorSpace !== cs) { t.colorSpace = cs; t.needsUpdate = true; }
          if (this.maxTextureSize) this.#downscale(t, closeLater);
        }
        if (this.lite && m.clearcoat) m.clearcoat = 0;
        if ('envMapIntensity' in m) m.envMapIntensity = envMapIntensity;
        // glass-like materials should not self-shadow into black
        if (/glass/i.test(m.name)) o.castShadow = false;
        m.needsUpdate = true;
      }
    });
    for (const img of closeLater) img.close?.();          // free the full-size decoded bitmaps
  }
}
