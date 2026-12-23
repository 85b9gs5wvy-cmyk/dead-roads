// ModelLoader.js
// Reusable async .glb loader: lazy Draco support, shadow flags on every mesh, texture quality,
// AnimationMixer when clips exist, and a cache so repeated props are cheap clones.
// v1.5.5: Supports Ultra-Low ("Potato") slider mode (256px albedo-only textures, strips heavy PBR data maps on the fly).
// v1.5.6: mobile touch devices strip normal/ORM maps on character rigs (zombie_shambler, survivor, any SkinnedMesh)
// and can release a cached GLB's GPU buffers when a landmark streams out.
// v1.5.7: `stripMaps` (mobile Low / Medium) drops normal + ORM data maps on every model, not just characters, so
// resident GPU textures stay ~200 and iOS Safari stops reloading the tab. Albedo, shadows and IBL are unchanged.
// The mobile flag comes from main.js (a touchscreen laptop is not a phone).
import * as THREE from 'three';
import { isMobileDevice } from './Settings.js';
import { GLTFLoader } from 'three/addons/loaders/GLTFLoader.js';
import { DRACOLoader } from 'three/addons/loaders/DRACOLoader.js';
import * as SkeletonUtils from 'three/addons/utils/SkeletonUtils.js';

export const TEX_KEYS = [   // v1.7: exported for the landmark streamer

  'map', 'normalMap', 'roughnessMap', 'metalnessMap', 'aoMap',
  'emissiveMap', 'clearcoatMap', 'clearcoatRoughnessMap', 'clearcoatNormalMap'
];
const PBR_DATA_KEYS = [
  'normalMap', 'roughnessMap', 'metalnessMap', 'aoMap',
  'clearcoatMap', 'clearcoatRoughnessMap', 'clearcoatNormalMap'
];
const SRGB_KEYS = new Set(['map', 'emissiveMap']);

const DEVICE_MOBILE = isMobileDevice();

const CHARACTER_URL = /(?:zombie_shambler|survivor)\.glb/;
// v2.3 asset polish: bump a model's revision here when its .glb changes (the cache key stays the plain URL)
const MODEL_REV = { 'zombie_shambler.glb': 'p2' };
// v2.3 stage 2: the 29 arsenal guns gained UVs + wear colours (tools/gun_polish.py)
for (const g of ['glock17_pistol', 'm1911_pistol', 'luger_p08', 'usp45_silenced', 'deagle_pistol', 'revolver', 'mp5k_smg', 'p90_smg', 'uzi_smg', 'kriss_vector', 'ppsh_smg', 'sten_smg',
  'spas12_shotgun', 'aa12_shotgun', 'sawed_off_shotgun', 'ak47_rifle', 'm16a4_rifle', 'scar_h', 'g36_rifle', 'famas_rifle', 'fn2000_rifle', 'xm8_rifle', 'm1_garand', 'vss_sniper',
  'm249_lmg', 'm60_lmg', 'l115_awp', 'barrett_m82', 'minigun']) MODEL_REV[`${g}.glb`] = 'e2';   // v2.3e finishes
// v2.3 stage 3: the five stylized cars gained part materials, interiors, UVs + grime colours (tools/vehicle_polish.py)
for (const c of ['car2', 'sedan1', 'sportcar2', 'jeep2', 'microbus4']) MODEL_REV[`stylized_${c}.glb`] = 'v1';
// v2.3b: survivor.glb lost its floating collar / chest plates / belt / brows / box nose, pickup_truck.glb its stray mirrors
MODEL_REV['survivor.glb'] = 'b1'; MODEL_REV['pickup_truck.glb'] = 'b1';
// v2.3c: the Juggernaut rebuilt (joint caps, moulded plates, ground contact, new skin texture, PBR factors)
MODEL_REV['juggernaut.glb'] = 'c1';
// v2.3d: the starting crowbar / 9mm / pump shotgun moved onto the shared gun skins (tools/viewmodel_polish.py)
for (const g of ['crowbar', 'pistol_9mm', 'shotgun_pump']) MODEL_REV[`${g}.glb`] = 'd1';
// v2.5: shambler – livid skin under the shirt's back / shoulder tears (COLOR_0 only); sports car – deep red clear-coated
// paint (was salmon); pickup – tinted, glossy windscreen; rusted car – the missing A / B / C pillars + roof rails;
// corner store – the CORNER MARKET fascia redrawn at the board's real aspect; luger – the polished v2.3e file restored
// (the repo had the unpolished source back under the same name)
Object.assign(MODEL_REV, { 'zombie_shambler.glb': 'p3', 'stylized_sportcar2.glb': 'v2', 'pickup_truck.glb': 'b2', 'rusted_car.glb': 'r1', 'corner_store.glb': 's1', 'luger_p08.glb': 'e3' });
// v2.7 step 2: the 15 city buildings were re-baked as shell + inside under their old shell names – phones must not keep
// the old v2.5f / v2.6.2 files (the *_in.glb insides are new paths and need no revision)
for (const k of ['rusty_anchor', 'riverside_power', 'school', 'fire', 'redline', 'police', 'hospital', 'apartments', 'birch', 'hawthorne', 'maple', 'depot', 'northgate', 'cornerstore', 'willow']) MODEL_REV[`dh_${k}.glb`] = 'c2';
const revUrl = (url) => { const f = url.split('/').pop(), r = MODEL_REV[f]; return r ? `${url}${url.includes('?') ? '&' : '?'}rev=${r}` : url; };
// v2.3 polish: when a phone strips a character's ORM map, its roughness falls back to the material factor (1.0 =
// chalky). Use the texture's average instead, per material, and no metal at all (the old floor was 20 % metal).
const CHAR_ROUGH = { Skin: 0.72, Shirt: 0.9, Pants: 0.88, Flesh: 0.42, Cavity: 0.85, Hair: 0.8, Shoe: 0.65, Teeth: 0.5, Bone: 0.6, Eye: 0.25, Metal: 0.5 };
// v2.3c: the Juggernaut (rigid boss, not a CHARACTER_URL – it keeps its shadow on phones) gets the same per-material
// fallbacks when a phone drops its ORM map; only its scrap plates stay metallic
const BOSS_URL = /juggernaut\.glb/;
const CHAR_METAL = { Metal: 0.55 };

export class ModelLoader {
  constructor({ manager, renderer, dracoPath, maxTextureSize = 0, lite = false, stripPBR = false, stripMaps = false, mobile = DEVICE_MOBILE } = {}) {
    this.manager = manager ?? THREE.DefaultLoadingManager;
    this.mobile = !!mobile;
    this.stripMaps = !!stripMaps;     // v1.5.7: normal / ORM off on every model (mobile Low & Medium)
    this.stats = { stripped: 0, kept: 0 };
    const IS_MOBILE = this.mobile;

    const rawAniso = renderer ? renderer.capabilities.getMaxAnisotropy() : 4;
    this.anisotropy = stripPBR ? 1 : (IS_MOBILE ? Math.min(4, rawAniso) : rawAniso);
    this.maxTextureSize = maxTextureSize;
    this.lite = lite;
    this.stripPBR = stripPBR;
    this._scaled = new WeakSet();
    this._canvasOf = new WeakMap();

    const draco = new DRACOLoader(this.manager);
    draco.setDecoderPath(dracoPath ?? 'https://cdn.jsdelivr.net/npm/three@0.170.0/examples/jsm/libs/draco/gltf/');

    this.gltf = new GLTFLoader(this.manager);
    this.gltf.setDRACOLoader(draco);

    this.cache = new Map();
    this.mixers = new Set();

    // Decode 2 models at a time on mobile so peak PNG-unpack RAM never spikes
    this._activeLoads = 0;
    this._maxConcurrent = IS_MOBILE ? 2 : 6;
    this._queue = [];
  }

  async load(url, { castShadow = true, receiveShadow = true, envMapIntensity = 1.0, onProgress } = {}) {
    if (!this.cache.has(url)) {
      const promise = this.#enqueueLoad(url, { castShadow, receiveShadow, envMapIntensity, onProgress });
      this.cache.set(url, promise);
    }
    const gltf = await this.cache.get(url);
    return this.#instantiate(gltf);
  }

  async instance(url) {
    return this.load(url);
  }

  update(dt) {
    for (const m of this.mixers) m.update(dt);
  }

  /** Drop a cached model and free its GPU buffers. Safe after its clones leave the scene. */
  release(url) {
    const pending = this.cache.get(url);
    this.cache.delete(url);
    if (!pending) return Promise.resolve();
    return pending.then((gltf) => { this.#disposeTree(gltf?.scene); }).catch(() => {});
  }

  #disposeTree(root) {
    if (!root) return;
    const geos = new Set(), mats = new Set(), texs = new Set();
    root.traverse((o) => {
      if (o.geometry) geos.add(o.geometry);
      const list = Array.isArray(o.material) ? o.material : [o.material];
      for (const m of list) if (m) mats.add(m);
    });
    for (const g of geos) g.dispose?.();
    for (const m of mats) {
      for (const key of TEX_KEYS) if (m[key]) texs.add(m[key]);
      m.dispose?.();
    }
    for (const t of texs) t.dispose?.();
  }

  // ---------------------------------------------------------------------------------
  #enqueueLoad(url, opts) {
    return new Promise((resolve, reject) => {
      const run = () => {
        this._activeLoads++;
        this.gltf.load(
          revUrl(url),   // v2.3: re-polished models carry a revision so phones don't keep the old file cached
          (g) => {
            setTimeout(() => {
              try {
                this.#prepare(g.scene, opts, url);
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
        g.imageSmoothingQuality = this.maxTextureSize <= 256 ? 'low' : 'high';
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

  #prepare(root, { castShadow, receiveShadow, envMapIntensity }, url = '') {
    const closeLater = new Set();
    const disposedTex = new Set();
    const IS_MOBILE = this.mobile;
    const mobileCharacter = IS_MOBILE && CHARACTER_URL.test(url);
    const boss = BOSS_URL.test(url);
    const keptTex = new Set();

    root.traverse((o) => {
      if (!o.isMesh) return;
      let skinned = !!o.isSkinnedMesh;
      if (!skinned) for (let p = o.parent; p; p = p.parent) if (p.isSkinnedMesh) { skinned = true; break; }
      const stripChar = IS_MOBILE && (mobileCharacter || skinned);
      o.castShadow = !(this.stripPBR || stripChar) && castShadow;
      o.receiveShadow = !(this.stripPBR || stripChar) && receiveShadow;
      const mats = Array.isArray(o.material) ? o.material : [o.material];

      for (const m of mats) {
        if (!m) continue;

        // Ultra-Low strips every heavy map. Mobile characters drop normal + ORM even on Low/Medium
        // so a horde of skinned (or rigid-rig) clones cannot blow the iOS tab when you turn around.
        // v1.5.7: mobile Low / Medium (stripMaps) do the same for buildings, vehicles and props.
        if (this.stripPBR || this.stripMaps || stripChar) {
          for (const key of PBR_DATA_KEYS) {
            const t = m[key];
            if (t) {
              if (!disposedTex.has(t)) {
                t.dispose?.();
                disposedTex.add(t);
              }
              m[key] = null;
            }
          }
          const named = (stripChar || boss) && CHAR_ROUGH[m.name] !== undefined;
          if ('roughness' in m) m.roughness = named ? CHAR_ROUGH[m.name] : Math.max(m.roughness ?? 0.75, 0.7);
          const isMetal = /metal|steel|iron|chrome|brass|alum|copper|gold|silver/i.test(m.name ?? '');
          if ('metalness' in m) m.metalness = stripChar ? 0 : boss ? (CHAR_METAL[m.name] ?? 0) : isMetal ? Math.min(m.metalness ?? 0.1, 0.2) : 0;
          if ('clearcoat' in m) m.clearcoat = 0;
        }

        for (const key of TEX_KEYS) {
          const t = m[key];
          if (!t) continue;
          keptTex.add(t);
          t.anisotropy = this.anisotropy;
          const cs = SRGB_KEYS.has(key) ? THREE.SRGBColorSpace : THREE.NoColorSpace;
          if (t.colorSpace !== cs) {
            t.colorSpace = cs;
            t.needsUpdate = true;
          }
          if (this.maxTextureSize) this.#downscale(t, closeLater);
        }

        if (this.lite && m.clearcoat) m.clearcoat = 0;
        if ('envMapIntensity' in m) m.envMapIntensity = this.stripPBR ? 0.25 : envMapIntensity;
        if (/glass/i.test(m.name)) {
          o.castShadow = false;
          // v2.5: clear glass stays clear – the phone tiers' roughness floor (0.7, above) and a rough ORM turned
          // windscreens milky white. Cracked / frosted glass keeps its own look.
          if (!/crack|frost|dirty/i.test(m.name) && m.transparent) {
            if ('roughness' in m) m.roughness = Math.min(m.roughness ?? 0.1, 0.1);
            if (m.roughnessMap) m.roughnessMap = null;
            if ('metalness' in m) { m.metalness = 0; m.metalnessMap = null; }
            m.depthWrite = false;
          }
        }
        m.needsUpdate = true;
      }
    });

    for (const img of closeLater) img.close?.();
    this.stats.stripped += disposedTex.size;
    this.stats.kept += keptTex.size;
  }
}