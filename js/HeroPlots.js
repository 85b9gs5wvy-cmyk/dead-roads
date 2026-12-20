// HeroPlots.js – v2.5f Step 4: the Dead Harvest hero plots (HeroSites.js) in the scene.
//
//   • each plot is ONE baked GLB (one primitive per look class + one texture atlas – 10 / 15 draw calls), loaded the first
//     time you come within `view + 150` m and then shown / hidden by distance (`cull`, same rule as the landmarks);
//     shadows only on desktop tiers;
//   • colliders are built at start-up from the plot's Dead Harvest boxes (so nothing walks through it before the model
//     arrives); the flattened pad is registered by main.js (addFlatPad) before the terrain is built;
//   • dressing: Dead Harvest sawhorses and service poles (DHProps) – one InstancedMesh per material for every plot;
//   • grid: buildings() hands GridVisuals each loaded plot – its 'Glass' windows light and its 'GridNeon' (signs, bulbs)
//     burns only while mains power reaches it (fedAt), dips in the surge warning, goes dark when the grid is down.
import * as THREE from 'three';
import { HERO_SITES, heroToWorld, heroBox } from './HeroSites.js';
import { instanceProps, sawhorseParts, servicePoleParts } from './DHProps.js';
import { cullInstanced } from './Culling.js';

export class HeroPlotSystem {
  /** @param {object} o { scene, loader, controller, heightAt, quality } */
  constructor(o) {
    Object.assign(this, o);
    this.plots = Object.values(HERO_SITES).map((S) => ({ S, obj: null, loading: false, y: this.heightAt?.(S.x, S.z) ?? 0 }));
    this.group = new THREE.Group(); this.group.name = 'HeroPlots'; this.scene.add(this.group);
    this.dress = [];
    this.cam = { x: 1e9, z: 1e9, far: 300 };
  }

  build() {
    // colliders: Dead Harvest boxes, ground to 6 m (the hull), as invisible boxes the controller (and zombies) collide with
    for (const P of this.plots) {
      const g = new THREE.Group(); g.name = `HeroCols_${P.S.id}`;
      for (const c of P.S.cols) {
        const b = heroBox(P.S, c), m = new THREE.Mesh(new THREE.BoxGeometry(b.hw * 2, 6, b.hd * 2), new THREE.MeshBasicMaterial());
        m.position.set(b.x, P.y + 3, b.z); m.visible = false; m.name = 'HeroCollider'; g.add(m);
      }
      this.group.add(g); g.updateMatrixWorld(true);
      this.controller?.addColliders?.(g, `hero:${P.S.id}`);
    }
    // dressing: every sawhorse / pole of every plot in one instanced set per material
    const horses = [], poles = [];
    for (const P of this.plots) {
      for (const [lx, lz, r] of P.S.dress.sawhorse) { const w = heroToWorld(P.S, lx, lz); horses.push({ x: w.x, y: this.heightAt?.(w.x, w.z) ?? P.y, z: w.z, ry: P.S.ry + r }); }
      for (const [lx, lz, r] of P.S.dress.pole) { const w = heroToWorld(P.S, lx, lz); poles.push({ x: w.x, y: this.heightAt?.(w.x, w.z) ?? P.y, z: w.z, ry: P.S.ry + r }); }
    }
    for (const set of [instanceProps(sawhorseParts(), horses, 'DHSawhorse'), instanceProps(servicePoleParts(), poles, 'DHServicePole')]) { this.group.add(set.group); this.dress.push(...set.meshes); }
    return this;
  }

  async #load(P) {
    if (P.obj || P.loading || !this.loader) return;
    P.loading = true;
    try {
      const inst = await this.loader.load(P.S.model, { castShadow: !this.quality?.mobile && (this.quality?.shadow ?? 0) >= 2048 });
      const o = inst.scene; o.name = `Hero_${P.S.id}_NoCol`;
      o.position.set(P.S.x, P.y, P.S.z); o.rotation.y = P.S.ry;
      o.traverse((m) => { if (m.isMesh) m.frustumCulled = true; });
      this.group.add(o); o.updateMatrixWorld(true); P.obj = o;
      this.onLoaded?.(P);
    } catch (e) { console.warn(`HeroPlots: ${P.S.model} failed`, e); }
    P.loading = false;
  }

  /** distance rule – call from main.js cull() with the camera and view distance */
  cull(px, pz, view) {
    this.cam = { x: px, z: pz, far: view };
    for (const P of this.plots) {
      const d = Math.hypot(P.S.x - px, P.S.z - pz), far = Math.min(view + 60, P.S.view + 60);
      if (d < far + 150) this.#load(P);
      if (P.obj) { const v = d < far; if (P.obj.visible !== v) P.obj.visible = v; }
    }
    for (const m of this.dress) cullInstanced(m, px, pz, Math.min(view, 220));
  }

  /** for GridVisuals: the plots in the scene, as buildings with no breaker of their own (lit whenever mains reach them) */
  buildings() { return this.plots.filter((P) => P.obj).map((P) => ({ id: null, hero: P.S.id, root: P.obj, always: true })); }
  /** map pins */
  pins() { return this.plots.map((P) => ({ x: P.S.x, z: P.S.z, name: P.S.name, sub: P.S.sub })); }
}
