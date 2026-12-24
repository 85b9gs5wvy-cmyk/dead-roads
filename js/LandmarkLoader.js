// LandmarkLoader.js – v1.7 true distance streaming for the outer landmarks (farmhouse_base.glb, red_barn.glb, and
// Pine Creek's diner / hardware store). Unlike the downtown towers (LandmarkStreamer: always parsed, GPU memory comes and
// goes), these are not even downloaded until you come within renderDistance + 50 m:
//   load   → fetch + parse the GLB (ModelLoader), place it, InteriorSystem.add (doors, nav, colliders tagged with the id),
//            loot fixtures + crates registered by key (ScavengeSystem.addKeyed – saved by name), sleepers the first time,
//            the proxy collision boxes removed
//   unload → beyond renderDistance + 90 m: InteriorSystem.remove (door states cached), colliders untagged, crates and
//            loot detached (searched state kept), the root removed and ModelLoader.release(url) frees its GPU data;
//            lightweight proxy boxes keep the footprint solid and the map keeps its marker.
import * as THREE from 'three';

export class LandmarkLoader {
  /**
   * @param {object} o { scene, loader, interior, controller, scavenge, zombies, heightAt, world: [] (weapon raycast list),
   *                     labels: { bias: label }, onLoaded(id, root), onUnloaded(id) }
   */
  constructor(o) {
    Object.assign(this, o);
    this.items = [];
    this.busy = false;
  }

  /** spec: { id, model, name, x, z, ry, body: [{ x0, x1, z0, z1, h }] (local proxy boxes) } */
  add(spec) {
    const it = { ...spec, url: `./models/${spec.model}.glb`, state: 'out', root: null, crates: [], spawned: false };
    it.y = this.heightAt(spec.x - Math.sin(spec.ry) * 4, spec.z - Math.cos(spec.ry) * 4);   // middle of the footprint
    this.#proxy(it, true);
    this.items.push(it);
    return it;
  }

  #proxy(it, on) {
    const tag = `${it.id}#proxy`;
    if (!on) { this.controller.removeColliders(tag); it.proxy?.forEach((m) => this.scene.remove(m)); it.proxy = null; return; }
    const g = new THREE.Group(); g.position.set(it.x, it.y, it.z); g.rotation.y = it.ry;
    for (const b of it.body ?? []) {
      const m = new THREE.Mesh(new THREE.BoxGeometry(b.x1 - b.x0, b.h, b.z1 - b.z0), new THREE.MeshBasicMaterial());
      m.position.set((b.x0 + b.x1) / 2, b.h / 2, (b.z0 + b.z1) / 2); m.visible = false; m.name = 'LandmarkProxy'; g.add(m);
    }
    this.scene.add(g); g.updateMatrixWorld(true);
    this.controller.addColliders(g, tag);
    it.proxy = [g];
  }

  /** (x, z) = camera; radius = renderDistance + 50; v2.5: (vx, vz) camera velocity (m/s) – a landmark you are driving
   *  toward starts loading ~3 s early (the nearer of now / ahead counts both ways, so a pre-warmed landmark is not dropped again before you arrive) */
  update(x, z, radius, vx = 0, vz = 0) {
    const sp = Math.hypot(vx, vz), look = sp > 4 ? Math.min(3, 220 / sp) : 0, ax = x + vx * look, az = z + vz * look;
    let swapIn = 0, want = null, wantD = Infinity;
    for (const it of this.items) {
      const dNow = Math.hypot(x - it.x, z - it.z) - 15, d = look ? Math.min(dNow, Math.hypot(ax - it.x, az - it.z) - 15) : dNow;
      // v2.9.9: a swap-in building (its shell is instanced far away) loads only within it.near, unloads 30 m further out, and
      // only the nearest `swapCap` are in at once – the rest stay instanced shells (no extra draw calls on Low)
      const r = it.swap ? Math.min(radius, it.near ?? radius) : radius, out = it.swap ? r + 30 : radius + 40;
      if (it.state === 'in' && d > out) { this.#unload(it); continue; }   // (d: ahead counts, so nothing thrashes)
      if (it.swap) { if (it.state === 'in' || it.state === 'loading') swapIn++; else if (it.state === 'out' && d <= r && dNow < wantD) { want = it; wantD = dNow; } continue; }
      if (it.state === 'out' && d <= radius && !this.busy) this.#load(it);
    }
    if (want && !this.busy) {
      if (swapIn < (this.swapCap ?? 3)) this.#load(want);
      else {   // full: swap out the furthest one if the new one is clearly nearer
        let far = null, farD = -1; for (const it of this.items) if (it.swap && it.state === 'in') { const dd = Math.hypot(x - it.x, z - it.z) - 15; if (dd > farD) { farD = dd; far = it; } }
        if (far && farD > wantD + 20) this.#unload(far);
      }
    }
  }
  /** v2.9.9: how many swap-in buildings are loaded right now (perf overlay / tests) */
  get swapLoaded() { return this.items.filter((i) => i.swap && (i.state === 'in' || i.state === 'loading')).length; }

  async #load(it) {
    this.busy = true; it.state = 'loading';
    try {
      const inst = await this.loader.load(it.url);
      const r = inst.scene;
      r.position.set(it.x, it.y, it.z); r.rotation.y = it.ry;
      this.scene.add(r); r.updateMatrixWorld(true);
      this.#proxy(it, false);
      const b = this.interior.add(it.id, r);
      it.root = r; it.state = 'in';
      this.world?.push(r);
      // loot fixtures + crates, saved by key
      for (const l of b?.loot ?? []) this.scavenge?.addKeyed(`${it.id}:${l.node.name}`, l.node, { bias: l.bias, label: this.labels?.[l.bias] });
      let k = 0;
      for (const sp of this.interior.crateSpots(it.id)) {
        const c = await this.loader.load('./models/supply_crate.glb');
        c.scene.position.copy(sp.pos); c.scene.rotation.y = sp.yaw; this.scene.add(c.scene); c.scene.updateMatrixWorld(true);
        this.controller.addColliders(c.scene, `${it.id}#crate`);
        this.scavenge?.addKeyed(`${it.id}:crate${k++}`, c.scene, { premium: true });
        it.crates.push(c.scene);
      }
      if (!it.spawned && this.zombies) {   // the residents only move in once
        it.spawned = true;
        const sp = this.interior.spawns(it.id);
        const sl = this.sleeperFilter ? this.sleeperFilter(it, sp.sleepers) : sp.sleepers;   // v2.2: optional density budget (main.js)
        if (sl.length) await this.zombies.addSleepers(sl);
        if (sp.walker && this.extraZombies && (!this.walkerFilter || this.walkerFilter(it))) await this.zombies.addSpecial('walker', sp.walker);
      }
      this.onLoaded?.(it.id, r);
    } catch (e) {
      console.warn(`landmark ${it.id} failed to load`, e);
      it.state = 'failed';
    } finally { this.busy = false; }
  }

  #unload(it) {
    it.state = 'out';
    this.interior.remove(it.id);                     // doors cached, colliders tagged with the id dropped
    this.scavenge?.detachKeyed(`${it.id}:`);
    this.controller.removeColliders(`${it.id}#crate`);
    for (const c of it.crates) this.scene.remove(c);
    it.crates = [];
    if (it.root) {
      this.scene.remove(it.root);
      if (this.world) { const i = this.world.indexOf(it.root); if (i >= 0) this.world.splice(i, 1); }
      it.root = null;
    }
    // GPU geometry + textures freed – unless downtown uses the model too (keep), or another streamed building still holds it (v2.0)
    if (!it.keep && !this.items.some((o) => o !== it && o.url === it.url && (o.state === 'in' || o.state === 'loading'))) this.loader.release?.(it.url);
    this.#proxy(it, true);
    this.onUnloaded?.(it.id);
  }

  /** debug / perf overlay */
  get summary() { return this.items.map((i) => `${i.id}:${i.state[0]}`).join(' '); }
  isLoaded(id) { return this.items.some((i) => i.id === id && i.state === 'in'); }
}
