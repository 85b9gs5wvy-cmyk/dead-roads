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
