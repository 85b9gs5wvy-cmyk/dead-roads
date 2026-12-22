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
    // colliders: Dead Harvest boxes, lowest terrain - 1 m to P.y + 6 m, as invisible boxes the controller (and zombies) collide with
    const hAt = this.heightAt;
    for (const P of this.plots) {
      const g = new THREE.Group(); g.name = `HeroCols_${P.S.id}`;
      for (const c of P.S.cols) {
        const b = heroBox(P.S, c);
        let minY = P.y;
        if (hAt) {
          for (const [sx, sz] of [[0, 0], [-1, -1], [1, -1], [-1, 1], [1, 1]]) {
            const y = hAt(b.x + sx * b.hw, b.z + sz * b.hd);
            if (Number.isFinite(y) && y < minY) minY = y;
          }
        }
        const bottom = Math.min(P.y, minY) - 1, top = P.y + 6, h = top - bottom;
        const m = new THREE.Mesh(new THREE.BoxGeometry(b.hw * 2, h, b.hd * 2), new THREE.MeshBasicMaterial());
        m.position.set(b.x, (bottom + top) * 0.5, b.z); m.visible = false; m.name = 'HeroCollider'; g.add(m);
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
      // v2.6.2.1: tint unlit pitch-black [0,0,0] DH Glass materials into lit dark-slate glass (GridVisuals swaps still work)
      const glassFix = new Map();
      const fixGlass = (mat) => {
        if (!mat || mat.name !== 'Glass' || !mat.isMeshBasicMaterial) return mat;
        const c = mat.color;
        if (!c || (c.r >= 0.05 || c.g >= 0.05 || c.b >= 0.05)) return mat;
        let rep = glassFix.get(mat);
        if (!rep) {
          rep = new THREE.MeshStandardMaterial({
            name: 'Glass', color: 0x263848, roughness: 0.15, metalness: 0.25,
            transparent: true, opacity: Math.max(mat.opacity ?? 0.38, 0.55), depthWrite: false, side: mat.side,
          });
          glassFix.set(mat, rep);
        }
        return rep;
      };
      o.traverse((m) => {
        if (!m.isMesh) return;
        m.frustumCulled = true;
        if (Array.isArray(m.material)) m.material = m.material.map(fixGlass);
        else m.material = fixGlass(m.material);
      });
      // v2.6.2.1: ground the floating Fort Harvest main-gate sign (local x = -1.6..1.6, y = 2.05..2.75, z = 23.40)
      if (P.S.id === 'fort') {
        const postGeo = new THREE.BoxGeometry(0.12, 2.25, 0.12);
        const postMat = new THREE.MeshStandardMaterial({ color: 0x3b3530, roughness: 0.85, metalness: 0.25 });
        for (const px of [-1.35, 1.35]) {
          const post = new THREE.Mesh(postGeo, postMat);
          post.name = 'FortSignPost'; post.position.set(px, 0.975, 23.4);
          post.castShadow = !this.quality?.mobile && (this.quality?.shadow ?? 0) >= 2048;
          post.receiveShadow = true; o.add(post);
        }
      }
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
  /** v2.6.2.1: exterior door spots on sealed DH buildings for InteriorSystem #sealedHint prompts */
  sealedDoors() {
    const DOORS = {
      birch: [0, 7.86], hawthorne: [0, 8.85], maple: [0, 7.86], willow: [0, 5.86], cornerstore: [0, 5.86],
      hospital: [0, 8.86], school: [0, 10.86], police: [0, 7.86], depot: [0, 8.86], apartments: [0, 7.86],
    };
    const out = [];
    for (const P of this.plots) {
      const d = DOORS[P.S.id]; if (!d) continue;
      const w = heroToWorld(P.S, d[0], d[1]);
      out.push({ x: w.x, y: P.y, z: w.z, key: `hero:${P.S.id}`, label: P.S.name });
    }
    return out;
  }
  /** map pins */
  pins() { return this.plots.map((P) => ({ x: P.S.x, z: P.S.z, name: P.S.name, sub: P.S.sub, kind: 'hero' })); }
}
