// Culling.js – v1.5.7 shared helpers for distance culling and the near-only shadow split.
//
// An InstancedMesh is one draw call with one bounding volume, so the GPU cannot skip the far copies on its own.
// packInstances() remembers every copy's matrix / colour once; cullInstanced() then rewrites the mesh so only the
// copies inside the radius are drawn (`count` shrinks, `visible = false` when none are left – the renderer skips it
// before the vertex stage).
//
// Shadow split (Low / Medium): makeShadowTwin() adds a second InstancedMesh with the same geometry and material
// that holds only the copies within `near` metres and is the only one that casts shadows. The original keeps the
// copies between `near` and `far` with castShadow = false. Every copy is still drawn exactly once in the colour
// pass, and the shadow pass only sees the handful of nearby copies instead of the whole city.
import * as THREE from 'three';

const _m = new THREE.Matrix4(), _c = new THREE.Color();

/** Snapshot the current instances of `im` (first `im.count`) into im.userData.cull. */
export function packInstances(im) {
  if (im.userData.cull) return im.userData.cull;
  const n = im.count, mats = [], origins = [];
  let colors = null;
  for (let i = 0; i < n; i++) {
    im.getMatrixAt(i, _m);
    mats.push(_m.clone());
    origins.push(new THREE.Vector3().setFromMatrixPosition(_m));
  }
  if (im.instanceColor) {
    colors = [];
    for (let i = 0; i < n; i++) { im.getColorAt(i, _c); colors.push(_c.clone()); }
  }
  im.userData.cull = { mats, origins, colors };
  im.frustumCulled = false;   // `count` changes; the original city-wide bounds would be wrong anyway
  return im.userData.cull;
}

/**
 * Shadow-only-near twin (see header). Returns the twin (caller adds it to the scene next to `im`).
 * Does nothing (returns null) for meshes that never cast shadows.
 */
export function makeShadowTwin(im) {
  if (!im.castShadow || im.userData.twin) return im.userData.twin ?? null;
  const pack = packInstances(im);
  const twin = new THREE.InstancedMesh(im.geometry, im.material, Math.max(1, pack.mats.length));
  twin.name = `${im.name}_NearShadow`;
  twin.castShadow = true; twin.receiveShadow = im.receiveShadow;
  twin.frustumCulled = false; twin.count = 0; twin.visible = false;
  twin.renderOrder = im.renderOrder;
  twin.userData.cull = pack;
  if (pack.colors) { twin.setColorAt(0, pack.colors[0] ?? _c.setRGB(1, 1, 1)); }
  im.castShadow = false;
  im.userData.twin = twin;
  return twin;
}

/**
 * Draw only the copies within `far` metres of (px, pz). With a shadow twin, copies within `near` go to the twin.
 * far = Infinity keeps every copy (shadow split only). Returns the number of copies drawn.
 */
export function cullInstanced(im, px, pz, far, near = 0) {
  const pack = im.userData.cull; if (!pack) return im.count;
  const twin = im.userData.twin ?? null;
  const { mats, origins, colors } = pack;
  const f2 = far === Infinity ? Infinity : far * far;
  const n2 = twin ? Math.min(near, far) ** 2 : -1;
  let n = 0, k = 0;
  for (let i = 0; i < origins.length; i++) {
    const o = origins[i], dx = o.x - px, dz = o.z - pz, d2 = dx * dx + dz * dz;
    if (d2 > f2) continue;
    if (d2 <= n2) {
      twin.setMatrixAt(k, mats[i]);
      if (colors) twin.setColorAt(k, colors[i]);
      k++;
    } else {
      im.setMatrixAt(n, mats[i]);
      if (colors) im.setColorAt(n, colors[i]);
      n++;
    }
  }
  im.count = n; im.visible = n > 0;
  im.instanceMatrix.needsUpdate = true;
  if (im.instanceColor) im.instanceColor.needsUpdate = true;
  if (twin) {
    twin.count = k; twin.visible = k > 0;
    twin.instanceMatrix.needsUpdate = true;
    if (twin.instanceColor) twin.instanceColor.needsUpdate = true;
  }
  return n + k;
}

/**
 * v2.5e (county grid visuals): an emissive overlay that rides on an instanced building / lamp part – same geometry and
 * matrices, its own shared material, and ONLY the copies `setLitInstances` keeps (lit windows, live bulbs). It goes
 * through cullInstanced() with the same distance rules as the part it overlays, never casts or receives shadows, and is
 * one extra draw call for the whole set (zero while nothing in range is lit). `src` may be an InstancedMesh (its cull
 * pack is used) or a plain { mats, origins } list.
 */
export function glowTwin(src, geometry, material, name) {
  const pack = src.isInstancedMesh ? packInstances(src) : src;
  const twin = new THREE.InstancedMesh(geometry ?? src.geometry, material, Math.max(1, pack.mats.length));
  twin.name = name; twin.castShadow = false; twin.receiveShadow = false;
  twin.frustumCulled = false; twin.count = 0; twin.visible = false;
  twin.userData.src = pack; twin.userData.cull = { mats: [], origins: [], colors: [] };
  twin.setColorAt(0, _c.setRGB(0, 0, 0));   // allocates instanceColor (per-copy tint / brightness)
  return twin;
}
/** keep(i) → a THREE.Color (that copy is drawn with it) or null (not drawn). Returns how many are kept. */
export function setLitInstances(twin, keep) {
  const src = twin.userData.src, mats = [], origins = [], colors = [];
  for (let i = 0; i < src.mats.length; i++) { const c = keep(i); if (!c) continue; mats.push(src.mats[i]); origins.push(src.origins[i]); colors.push(c.clone ? c.clone() : c); }
  twin.userData.cull = { mats, origins, colors };
  return mats.length;
}

/**
 * Plain scene objects (crates, parked props, vehicles): remember which meshes cast shadows so a shadow LOD can switch
 * them off past `near` metres and back on – without touching meshes another system toggles.
 * @param {THREE.Object3D} root
 * @param {(mesh) => boolean} [skip] meshes to leave alone (e.g. sacks / headlight beams that VehicleSystem shows & hides)
 */
export function collectMeshes(root, skip = null) {
  const meshes = [], casters = [];
  root.traverse((o) => {
    if (!o.isMesh || (skip && skip(o))) return;
    meshes.push(o);
    if (o.castShadow) casters.push(o);
  });
  return { meshes, casters };
}

// =====================================================================================
// v1.7 landmark streaming (GPU residency)
// =====================================================================================
// Heavy landmarks (the downtown towers, the precinct, v1.7's outer landmarks) keep their scene graph – colliders, doors,
// loot, nav and map markers stay live – but their GPU copies come and go with distance:
//   • past `radius + hysteresis` m: hidden, and every geometry / texture ONLY that landmark uses is disposed (VRAM freed;
//     three keeps the CPU-side arrays / images, so nothing has to be re-downloaded or re-parsed);
//   • back within `radius` m: its textures are re-uploaded a few per frame (renderer.initTexture) before it is shown, so
//     walking back downtown doesn't stall on 50 texture uploads in one frame. Geometry re-uploads on first draw (cheap).
// Resources shared with anything else in the scene (a material used by every crate, the elevator cab kit …) are never touched.
export class LandmarkStreamer {
  constructor(renderer, { texKeys = [], perFrame = 4, hysteresis = 30 } = {}) {
    Object.assign(this, { renderer, texKeys, perFrame, hysteresis });
    this.items = [];
  }

  #resources(root) {
    const geos = new Set(), texs = new Set();
    root.traverse((o) => {
      if (!o.isMesh) return;
      if (o.geometry) geos.add(o.geometry);
      for (const m of Array.isArray(o.material) ? o.material : [o.material]) if (m) for (const k of this.texKeys) if (m[k]?.isTexture) texs.add(m[k]);
    });
    return { geos, texs };
  }

  /**
   * @param {string} id
   * @param {THREE.Object3D} root            the landmark (hidden + released together)
   * @param {THREE.Vector3} center           world position used for the distance test
   * @param {object} [o] { extent: footprint half-size (m), scene: to find resources shared with others, onState(state) }
   */
  add(id, root, center, { extent = 15, scene = null, onState = null } = {}) {
    if (!root) return null;
    const own = this.#resources(root);
    if (scene) {   // drop anything that is also used outside this landmark
      const outside = { geos: new Set(), texs: new Set() };
      scene.traverse((o) => {
        if (!o.isMesh) return;
        for (let p = o; p; p = p.parent) if (p === root) return;
        if (o.geometry) outside.geos.add(o.geometry);
        for (const m of Array.isArray(o.material) ? o.material : [o.material]) if (m) for (const k of this.texKeys) if (m[k]?.isTexture) outside.texs.add(m[k]);
      });
      for (const g of [...own.geos]) if (outside.geos.has(g)) own.geos.delete(g);
      for (const t of [...own.texs]) if (outside.texs.has(t)) own.texs.delete(t);
    }
    const it = { id, root, center: center.clone(), extent, geos: [...own.geos], texs: [...own.texs], state: 'resident', queue: [], onState };
    this.items.push(it);
    return it;
  }

  get(id) { return this.items.find((i) => i.id === id) ?? null; }
  isOut(root) { return this.items.some((i) => i.root === root && i.state !== 'resident'); }

  /** call every frame: (x, z) = camera, radius = renderDistance + 50; v2.5: (vx, vz) camera velocity – textures of a
   *  landmark ~2 s ahead start re-uploading before you reach it (the nearer of now / ahead counts both ways – no thrash) */
  update(x, z, radius, vx = 0, vz = 0) {
    let uploads = this.perFrame;
    const sp = Math.hypot(vx, vz), look = sp > 4 ? Math.min(2, 160 / sp) : 0, ax = x + vx * look, az = z + vz * look;
    for (const it of this.items) {
      const dNow = Math.max(0, Math.hypot(x - it.center.x, z - it.center.z) - it.extent);
      const d = look ? Math.min(dNow, Math.max(0, Math.hypot(ax - it.center.x, az - it.center.z) - it.extent)) : dNow;
      if (it.state === 'resident' && d > radius + this.hysteresis) this.#evict(it);
      else if (it.state === 'evicted' && d <= radius) { it.state = 'loading'; it.queue = it.texs.slice(); it.onState?.('loading'); }
      if (it.state === 'loading') {
        if (d > radius + this.hysteresis) { this.#evict(it); continue; }
        while (uploads > 0 && it.queue.length) {
          const t = it.queue.pop(); uploads--;
          try { this.renderer.initTexture?.(t); } catch { /* uploads on first draw instead */ }
        }
        if (!it.queue.length) { it.state = 'resident'; it.root.visible = true; it.onState?.('resident'); }
      }
    }
  }

  #evict(it) {
    it.state = 'evicted'; it.queue = [];
    it.root.visible = false;
    for (const g of it.geos) g.dispose();
    for (const t of it.texs) t.dispose();
    it.onState?.('evicted');
  }

  /** debug / perf overlay */
  get summary() { return this.items.map((i) => `${i.id}:${i.state[0]}`).join(' '); }
}
