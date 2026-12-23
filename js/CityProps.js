// CityProps.js – v1.1: lines the city blocks with the urban .glb props using THREE.InstancedMesh, so every
// copy of a model costs one draw call per mesh part no matter how many there are (mobile-friendly):
//   storefront.glb (≈75 building slots, brick / awning tinted per instance) · police_car.glb · dumpster.glb ·
//   street_barricade.glb (Jersey barriers, cones, sawhorses)
// Each solid prop gets an invisible box collider (player, truck, zombies, line-of-sight, bullet sparks).
// v1.5.7: cull() is now driven by main.js every few metres (it was never called in v1.5.6, so all ~2M prop triangles
// were drawn from anywhere). Indoors it is called with the short indoor radius. On Low / Medium (`shadowSplit`) each
// instanced part gets a near-shadow twin: only copies within ~25 m cast shadows.
import * as THREE from 'three';
import * as CITY from './CityLayout.js';
import { cullInstanced, makeShadowTwin } from './Culling.js';

const _m = new THREE.Matrix4(), _q = new THREE.Quaternion(), _p = new THREE.Vector3(), _s = new THREE.Vector3(), _up = new THREE.Vector3(0, 1, 0);

/**
 * Turn every mesh of a loaded model (optionally only under node `only`) into an InstancedMesh.
 * @returns {THREE.InstancedMesh[]}
 */
function instanceModel(root, matrices, { only = null, castShadow = true, receiveShadow = true, colorFor = null, name = 'Prop' } = {}) {
  root.updateMatrixWorld(true);
  const out = [];
  root.traverse((o) => {
    if (!o.isMesh) return;
    if (only) { let ok = false; for (let p = o; p; p = p.parent) if (p.name === only) { ok = true; break; } if (!ok) return; }
    const base = o.matrixWorld.clone();               // part transform inside the model (root sits at the origin)
    const im = new THREE.InstancedMesh(o.geometry, o.material, matrices.length);
    const finals = [];
    const origins = [];
    matrices.forEach((M, i) => {
      const final = new THREE.Matrix4().multiplyMatrices(M, base);
      finals.push(final);
      origins.push(new THREE.Vector3().setFromMatrixPosition(M));
      im.setMatrixAt(i, final);
    });
    let storedColors = null;
    if (colorFor) {
      const c = new THREE.Color(); let any = false;
      storedColors = [];
      matrices.forEach((M, i) => {
        const v = colorFor(o.material?.name, i, c);
        const copy = c.clone();
        if (!v) copy.setRGB(1, 1, 1);
        storedColors.push(copy);
        im.setColorAt(i, copy);
        if (v) any = true;
      });
      if (!any) { im.instanceColor = null; storedColors = null; }
    }
    im.instanceMatrix.needsUpdate = true; if (im.instanceColor) im.instanceColor.needsUpdate = true;
    im.computeBoundingSphere();
    im.castShadow = castShadow; im.receiveShadow = receiveShadow;
    im.name = `${name}_${o.material?.name ?? 'part'}_NoCol`;
    im.userData.cull = { mats: finals, origins, colors: storedColors };
    im.frustumCulled = false;   // v1.5.6: distance cull rewrites `count`; the city-wide bounds would hide the rest
    out.push(im);
  });
  return out;
}

const mat4 = (x, y, z, ry = 0, sx = 1, sy = 1, sz = 1) => new THREE.Matrix4().compose(_p.set(x, y, z), _q.setFromAxisAngle(_up, ry), _s.set(sx, sy, sz));

export class CityProps {
  /**
   * @param {object} o { scene, loader, quality, heightAt(x,z), addCollider(mesh) }
   */
  constructor({ scene, loader, quality, heightAt, addCollider, shadowSplit = false, shadowNear = 25 }) {
    Object.assign(this, { scene, loader, quality, heightAt, addCollider, shadowSplit, shadowNear });
    this.colliders = [];        // invisible collider meshes (also blockers / bullet world)
    this.lightMats = [];        // police lightbar materials (blink)
    this.cullables = [];        // instanced visuals distance-culled in update()
    this.cullDist = 240;
    this.low = quality.post === false;
    // v1.5.7: with the near-only split, props may cast again on Low (only the few within shadowNear do)
    this.propShadow = this.shadowSplit || !this.low;
  }

  #collider(cx, cy, cz, w, h, d, ry = 0) {
    const m = new THREE.Mesh(new THREE.BoxGeometry(w, h, d), new THREE.MeshBasicMaterial());
    m.position.set(cx, cy, cz); m.rotation.y = ry; m.visible = false; m.name = 'CityCollider';
    this.scene.add(m); m.updateMatrixWorld(true); (this._added ??= []).push(m);
    this.addCollider?.(m); this.colliders.push(m);
    return m;
  }

  async #load(url) { try { return await this.loader.load(url); } catch (e) { console.warn(`${url} missing – skipped`, e); return null; } }

  async build() {
    const [sf, pc, dm, bar, car] = await Promise.all(['storefront', 'police_car', 'dumpster', 'street_barricade', 'rusted_car'].map((n) => this.#load(`./models/${n}.glb`)));
    const add = (list) => {
      for (const m of list) {
        this.scene.add(m); (this._added ??= []).push(m);
        if (m.userData?.cull) this.cullables.push(m);
      }
      return list;
    };

    // ---- storefront blocks ----------------------------------------------------------------
    const slots = CITY.buildingSlots();
    const BRICK = [[1, 1, 1], [0.8, 0.62, 0.55], [0.72, 0.72, 0.74], [1.05, 0.86, 0.7], [0.6, 0.5, 0.46], [0.9, 0.95, 1.0]];
    const AWN = [[0.55, 0.12, 0.1], [0.14, 0.3, 0.2], [0.18, 0.24, 0.42], [0.6, 0.5, 0.2], [0.35, 0.32, 0.3], [0.48, 0.2, 0.3]];
    let seed = 7; const rnd = () => ((seed = (seed * 16807) % 2147483647) / 2147483647);
    const tint = slots.map((sl) => ({ b: BRICK[Math.floor(rnd() * BRICK.length)], a: AWN[Math.floor(rnd() * AWN.length)], h: 0.9 + rnd() * 0.35 + (sl.dt ? 0.12 + rnd() * 0.25 : 0) }));   // v1.4: downtown blocks run taller
    if (sf) {
      const M = slots.map((s, i) => mat4(s.x, this.heightAt(s.x, s.z) - 0.02, s.z, s.ry, s.w / 10, tint[i].h, 1));
      this.storefronts = add(instanceModel(sf.scene, M, {
        name: 'Storefront', castShadow: true,
        colorFor: (mat, i, c) => (mat === 'Brick' ? c.setRGB(...tint[i].b) : mat === 'Awning' ? c.setRGB(...tint[i].a) : null),
      }));
    }
    for (const [i, s] of slots.entries()) {   // one solid box per building
      const r = CITY.slotRect(s), h = 9.6 * tint[i].h;
      this.#collider((r.x0 + r.x1) / 2, h / 2, (r.z0 + r.z1) / 2, r.x1 - r.x0, h, r.z1 - r.z0);
    }

    // ---- barricades, cones, sawhorses ----------------------------------------------------------
    if (bar) {
      const jb = CITY.barricadeSpots();
      add(instanceModel(bar.scene, jb.map((b) => mat4(b.x, this.heightAt(b.x, b.z), b.z, b.ry)), { only: 'Jersey', name: 'Jersey', castShadow: this.propShadow }));
      for (const b of jb) this.#collider(b.x, 0.5, b.z, 3.0, 1.0, 0.62, b.ry);
      const cones = CITY.coneSpots();
      add(instanceModel(bar.scene, cones.map(([x, z], i) => mat4(x, this.heightAt(x, z), z, i * 1.3, 1, 1, 1)), { only: 'Cone', name: 'Cone', castShadow: false }));
      const saws = CITY.sawhorseSpots();
      add(instanceModel(bar.scene, saws.map((b) => mat4(b.x, this.heightAt(b.x, b.z), b.z, b.ry)), { only: 'Sawhorse', name: 'Sawhorse', castShadow: this.propShadow }));
      for (const b of saws) this.#collider(b.x, 0.55, b.z, 1.8, 1.1, 0.4, b.ry);
    }

    // ---- dumpsters ----------------------------------------------------------------------------
    if (dm) {
      const ds = CITY.dumpsterSpots();
      add(instanceModel(dm.scene, ds.map((d) => mat4(d.x, this.heightAt(d.x, d.z), d.z, d.ry)), { name: 'Dumpster', castShadow: this.propShadow }));
      for (const d of ds) this.#collider(d.x, 0.65, d.z, 2.0, 1.3, 1.3, d.ry);
    }

    // ---- police cruisers (lightbars blink red/blue on Medium/High) ------------------------------
    if (pc) {
      pc.scene.traverse((o) => {
        if (!o.isMesh) return;
        if (o.material?.name === 'LightRed' || o.material?.name === 'LightBlue') {
          o.material = o.material.clone(); o.material.emissiveIntensity = this.low ? 0.6 : 0; this.lightMats.push(o.material);
        }
      });
      const ps = CITY.policeCarSpots();
      add(instanceModel(pc.scene, ps.map((c) => mat4(c.x, this.heightAt(c.x, c.z), c.z, c.ry)), { name: 'Police', castShadow: this.propShadow }));
      for (const c of ps) this.#collider(c.x, 0.8, c.z, 5.2, 1.6, 2.1, c.ry);
    }

    // ---- v1.4: rusted wrecks parked along the downtown curbs (one draw call per car part) ----------------
    if (car) {
      const cs = CITY.parkedCarSpots();
      const PAINT = [[1, 0.55, 0.5], [0.6, 0.75, 1], [1, 1, 0.95], [0.7, 0.85, 0.6], [0.55, 0.55, 0.6], [1, 0.85, 0.55]];   // multiplies the rusty paint texture
      const paint = cs.map((c, i) => PAINT[(i * 7 + Math.floor(Math.abs(c.z))) % PAINT.length]);
      this.parkedCars = add(instanceModel(car.scene, cs.map((c) => mat4(c.x, this.heightAt(c.x, c.z), c.z, c.ry)), {
        name: 'ParkedCar', castShadow: this.propShadow, colorFor: (mat, i, c) => (mat === 'CarPaint' ? c.setRGB(...paint[i]) : null),
      }));
      for (const c of cs) this.#collider(c.x, 0.8, c.z, 5.1, 1.6, 2.05, c.ry);
    }

    // ---- v1.7 suburban yards: picket fences, hedges, driveways, front walks, mailboxes -------------------
    this.#suburbs(add);

    // ---- district boundary (invisible walls behind the barricades) ---------------------------------
    for (const w of CITY.boundaryWalls()) this.#collider((w.x0 + w.x1) / 2, 4, (w.z0 + w.z1) / 2, w.x1 - w.x0, 8, w.z1 - w.z0);
    if (this.shadowSplit) for (const im of this.cullables) { const tw = makeShadowTwin(im); if (tw) { this.scene.add(tw); (this._added ??= []).push(tw); } }
    return this;
  }

  /**
   * v1.7: three InstancedMeshes for every suburban yard (wood: posts / rails / pickets / mailbox posts, hedge, concrete:
   * driveways, walks, mailboxes). Back yards get a picket fence on three sides with a gate gap by the driveway; the front
   * yard a hedge either side of the walk. One box collider per fence run / hedge / mailbox.
   */
  #suburbs(add) {
    const wood = [], hedge = [], slab = [], wc = [], hc = [], sc = [];
    const W = (x, y, z, sx, sy, sz, ry = 0, k = 0) => { wood.push(mat4(x, y, z, ry, sx, sy, sz)); wc.push([0.92 - k * 0.05, 0.9 - k * 0.05, 0.86 - k * 0.05]); };
    const fenceRun = (ax, az, bx, bz) => {   // posts every 2 m, two rails, pickets every 0.25 m
      const L = Math.hypot(bx - ax, bz - az); if (L < 0.3) return;
      const ry = Math.atan2(-(bz - az), bx - ax), ux = (bx - ax) / L, uz = (bz - az) / L;
      for (let t = 0; t <= L + 0.01; t += Math.min(2, L)) W(ax + ux * t, 0.6, az + uz * t, 0.1, 1.2, 0.1, ry, 1);
      for (const y of [0.35, 0.9]) W((ax + bx) / 2, y, (az + bz) / 2, L, 0.07, 0.04, ry, 2);
      for (let t = 0.12; t < L - 0.05; t += 0.25) W(ax + ux * t, 0.55, az + uz * t, 0.08, 1.0 + (Math.round(t * 4) % 2) * 0.06, 0.025, ry, 0);
      this.#collider((ax + bx) / 2, 0.6, (az + bz) / 2, L, 1.2, 0.14, ry);
    };
    for (const h of CITY.HOUSES) {
      const north = h.ry !== 0, back = north ? h.z + 10 : h.z - 10, far = north ? h.yard.z1 : h.yard.z0;
      const gateLeft = h.drive.x < h.x;                       // gate on the driveway side, at the house end
      const sx0 = h.yard.x0, sx1 = h.yard.x1, gz = back + (north ? 1.3 : -1.3);
      fenceRun(sx0, far, sx1, far);                           // back line
      fenceRun(sx0, gateLeft ? gz : back, sx0, far);          // left side
      fenceRun(sx1, gateLeft ? back : gz, sx1, far);          // right side
      fenceRun(h.x - 6, back, sx0, back); fenceRun(h.x + 6, back, sx1, back);   // short returns to the house corners
      // driveway + front walk (thin concrete slabs just above the lot)
      const d = h.drive, dl = d.z1 - d.z0;
      slab.push(mat4(d.x, 0.035, (d.z0 + d.z1) / 2, 0, 2.8, 0.07, dl)); sc.push([0.62, 0.6, 0.57]);
      slab.push(mat4(h.walk.x, 0.03, (h.walk.z0 + h.walk.z1) / 2, 0, 1.2, 0.06, h.walk.z1 - h.walk.z0)); sc.push([0.66, 0.64, 0.6]);
      // hedges either side of the walk, 0.8 m behind the sidewalk
      const hz = h.sidewalk + (north ? 0.9 : -0.9);
      for (const [a, b] of [[h.x - 6, h.walk.x - 0.9], [h.walk.x + 0.9, h.x + 6]]) {
        if (b - a < 0.5) continue;
        hedge.push(mat4((a + b) / 2, 0.5, hz, 0, b - a, 1.0, 0.8)); hc.push([0.75 + (h.x % 3) * 0.05, 0.9, 0.7]);
        this.#collider((a + b) / 2, 0.5, hz, b - a, 1.0, 0.8, 0);
      }
      // mailbox at the curb beside the driveway
      const mx = d.x + (d.x < h.x ? -1.9 : 1.9), mz = h.sidewalk + (north ? 0.35 : -0.35);
      W(mx, 0.55, mz, 0.09, 1.1, 0.09, 0, 1);
      slab.push(mat4(mx, 1.18, mz, 0, 0.24, 0.26, 0.48)); sc.push(h.tint.map((v) => v * 0.45));
      this.#collider(mx, 0.6, mz, 0.3, 1.3, 0.5, 0);
    }
    const mk = (list, cols, geo, mat, name, cast) => {
      if (!list.length) return;
      const im = new THREE.InstancedMesh(geo, mat, list.length);
      list.forEach((m, i) => { im.setMatrixAt(i, m); im.setColorAt(i, new THREE.Color(...cols[i])); });
      im.instanceMatrix.needsUpdate = true; im.instanceColor.needsUpdate = true; im.computeBoundingSphere();
      im.castShadow = cast; im.receiveShadow = true; im.name = `${name}_NoCol`; im.frustumCulled = false;
      im.userData.cull = { mats: list, origins: list.map((m) => new THREE.Vector3().setFromMatrixPosition(m)), colors: cols.map((c) => new THREE.Color(...c)) };
      add([im]);
    };
    const box = new THREE.BoxGeometry(1, 1, 1);
    mk(wood, wc, box, new THREE.MeshStandardMaterial({ color: 0xffffff, roughness: 0.85, name: 'PicketWood' }), 'SuburbFence', this.propShadow);
    mk(hedge, hc, new THREE.BoxGeometry(1, 1, 1, 3, 2, 1), new THREE.MeshStandardMaterial({ color: 0x3f5a2c, roughness: 0.95, name: 'Hedge' }), 'SuburbHedge', this.propShadow);
    mk(slab, sc, box, new THREE.MeshStandardMaterial({ color: 0xffffff, roughness: 0.9, name: 'SuburbConcrete' }), 'SuburbSlab', false);
  }

  /** v1.5.6: hide prop instances past the render-distance slider (colliders stay). */
  setCullDistance(d) { this.cullDist = Math.max(20, d); }

  /**
   * v1.5.7: draw only the copies within `far` m of (px, pz) (default: the slider). With the shadow split, copies
   * within shadowNear go to the casting twin. Returns the number of instances left on screen.
   */
  /** v2.7: a Random world has no old downtown – take every prop out of the scene (main.js also drops their colliders) */
  hide() { for (const o of this._added ?? []) this.scene.remove(o); this.cullables = []; this.colliders = []; this.lightMats = []; this.hidden = true; }
  cull(px, pz, far = this.cullDist) {
    let total = 0;
    for (const im of this.cullables) total += cullInstanced(im, px, pz, far, this.shadowSplit ? this.shadowNear : 0);
    this.drawn = total;
    return total;
  }

  /** blink the cruisers' lightbars (cheap: two shared materials) */
  update(dt, t, focus = null) {
    if (focus) this.cull(focus.x, focus.z);
    if (this.low || !this.lightMats.length) return;
    const phase = Math.floor(t * 3.2) % 4;   // red, off, blue, off – a dying battery's slow strobe
    for (const m of this.lightMats) {
      const red = m.name === 'LightRed';
      m.emissiveIntensity = (red ? phase === 0 : phase === 2) ? 3.2 : 0.15;
    }
  }

  /** exclusion rects for grass etc. */
  footprints() { return CITY.buildingSlots().map((s) => CITY.slotRect(s)); }
}
