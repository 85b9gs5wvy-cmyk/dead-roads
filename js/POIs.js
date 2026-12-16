// POIs.js – v2.1: the 14 countryside points of interest (CityLayout.POIS) – the always-resident, light layer.
//   farm       hay bales + a fence line + 2 crates (food / mixed); the barn and house stream via LandmarkLoader
//   gas        2 crates (fuel / mixed) by the pumps; the station streams via LandmarkLoader
//   roadblock  2 police cruisers (static), 4 barricades, cones, an armoury crate (premium) + a crate – across the highway,
//              with a gap you can squeeze a car through
//   shed       an outpost_shed (ModelLoader clone – shared geometry) + a crate; each one is a claimable Outpost
// Each POI is one group culled by distance; crates are keyed (`poi:<id>:<n>`) so they save like every other container.
import * as THREE from 'three';
import * as CITY from './CityLayout.js';

export class POIs {
  /** @param {object} o { scene, loader, heightAt, addCollider(obj) } */
  constructor(o) { Object.assign(this, o); this.groups = []; this.crates = []; this.sheds = []; this.spawns = []; }

  async build() {
    for (const P of CITY.POIS) {
      const g = new THREE.Group(); g.name = `POI_${P.id}`; const y = this.heightAt(P.x, P.z);
      if (P.kind === 'roadblock') await this.#roadblock(P, g);
      else if (P.kind === 'farm') await this.#farm(P, g);
      else if (P.kind === 'gas') { await this.#crate(P, 0, P.x + 10 * Math.cos(P.ry ?? 0), P.z + 6, { bias: 'fuel', label: 'the fuel cans' }); await this.#crate(P, 1, P.x - 9, P.z - 4, { bias: 'mixed' }); }
      else if (P.kind === 'shed') await this.#shed(P, g);
      this.scene.add(g); this.groups.push({ obj: g, x: P.x, z: P.z, r: 60 });
      this.spawns.push([P.x + 18, P.z + 12]);
    }
    return this;
  }

  async #clone(url, x, z, ry, g, solid = true) {
    try {
      const { scene } = await this.loader.load(url);
      scene.position.set(x, this.heightAt(x, z), z); scene.rotation.y = ry; g.add(scene); scene.updateMatrixWorld(true);
      if (solid) this.addCollider?.(scene);
      return scene;
    } catch { return null; }
  }
  async #crate(P, n, x, z, opts) {
    const c = await this.#clone('./models/supply_crate.glb', x, z, (n * 1.7) % 6.28, this.scene);
    if (c) this.crates.push({ key: `poi:${P.id}:${n}`, obj: c, opts });
  }

  async #roadblock(P, g) {
    const ry = P.ry ?? 0, c = Math.cos(ry), s = Math.sin(ry);
    const at = (along, across) => [P.x + along * c + across * s, P.z - along * s + across * c];   // along the road / across it
    for (const [a, b, r] of [[-3, -2.4, 0.5], [3.5, 2.3, -0.4]]) { const [x, z] = at(a, b); await this.#clone('./models/police_car.glb', x, z, ry + Math.PI / 2 + r, g); }
    for (const [a, b] of [[-0.5, -5.2], [0.5, 5.4], [-6, 0.5], [6.5, -0.4]]) { const [x, z] = at(a, b); await this.#clone('./models/street_barricade.glb', x, z, ry + Math.PI / 2, g); }
    const cone = new THREE.ConeGeometry(0.22, 0.7, 10); cone.translate(0, 0.35, 0);
    const cones = new THREE.InstancedMesh(cone, new THREE.MeshStandardMaterial({ color: 0xd8572a, roughness: 0.6 }), 8);
    for (let k = 0; k < 8; k++) { const [x, z] = at(-12 + k * 1.2, -4 + (k % 2) * 0.6); cones.setMatrixAt(k, new THREE.Matrix4().makeTranslation(x, this.heightAt(x, z), z)); }
    cones.computeBoundingSphere(); cones.name = 'Cones_NoCol'; g.add(cones);
    { const [x, z] = at(0, 8); await this.#crate(P, 0, x, z, { premium: true, label: 'the roadblock armoury' }); }
    { const [x, z] = at(-8, 7); await this.#crate(P, 1, x, z, { bias: 'meds', label: 'the medic bag' }); }
  }

  async #farm(P, g) {
    const bale = new THREE.CylinderGeometry(0.75, 0.75, 1.3, 14); bale.rotateZ(Math.PI / 2);
    const bales = new THREE.InstancedMesh(bale, new THREE.MeshStandardMaterial({ color: 0xd2b066, roughness: 0.95 }), 6);
    for (let k = 0; k < 6; k++) {
      const x = P.x - 8 + (k % 3) * 2.4, z = P.z + 34 + Math.floor(k / 3) * 2.2;
      bales.setMatrixAt(k, new THREE.Matrix4().compose(new THREE.Vector3(x, this.heightAt(x, z) + 0.75, z), new THREE.Quaternion().setFromEuler(new THREE.Euler(0, k * 0.7, 0)), new THREE.Vector3(1, 1, 1)));
      const col = new THREE.Mesh(new THREE.BoxGeometry(1.5, 1.5, 1.5), new THREE.MeshBasicMaterial()); col.visible = false; col.position.set(x, this.heightAt(x, z) + 0.75, z); this.scene.add(col); col.updateMatrixWorld(true); this.addCollider?.(col);
    }
    bales.computeBoundingSphere(); bales.name = 'Hay_NoCol'; bales.castShadow = true; g.add(bales);
    // a split-rail fence along the yard's back
    const post = new THREE.BoxGeometry(0.14, 1.2, 0.14), rail = new THREE.BoxGeometry(3.0, 0.1, 0.08);
    const mat = new THREE.MeshStandardMaterial({ color: 0x75603f, roughness: 0.92 });
    const posts = new THREE.InstancedMesh(post, mat, 14), rails = new THREE.InstancedMesh(rail, mat, 26);
    for (let k = 0; k < 14; k++) { const x = P.x - 20 + k * 3, z = P.z - 30, h = this.heightAt(x, z); posts.setMatrixAt(k, new THREE.Matrix4().makeTranslation(x, h + 0.6, z));
      if (k < 13) for (const [r, yy] of [[0, 0.45], [1, 0.95]]) rails.setMatrixAt(k * 2 + r, new THREE.Matrix4().makeTranslation(x + 1.5, h + yy, z)); }
    for (const m of [posts, rails]) { m.computeBoundingSphere(); m.name = 'Fence_NoCol'; g.add(m); }
    await this.#crate(P, 0, P.x - 2, P.z + 30, { bias: 'food', label: 'the feed store' });
    await this.#crate(P, 1, P.x + 6, P.z + 4, { bias: 'mixed' });
  }

  async #shed(P, g) {
    const s = await this.#clone('./models/outpost_shed.glb', P.x, P.z, P.ry ?? 0, this.scene, false);
    if (s) { s.name = `Shed_${P.id}`; this.sheds.push({ P, model: s }); }
    const c = Math.cos(P.ry ?? 0), sn = Math.sin(P.ry ?? 0);
    await this.#crate(P, 0, P.x + 6 * c, P.z - 6 * sn + 2, { bias: P.id === 'shed_pump' ? 'fuel' : 'materials', label: 'the shed stores' });
  }

  cull(px, pz, view) { for (const g of this.groups) { const v = Math.hypot(px - g.x, pz - g.z) - g.r <= view + 20; if (g.obj.visible !== v) g.obj.visible = v; } }
}
