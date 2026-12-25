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
import { HERO_SITES, heroToWorld, heroToLocal, heroBox, WORLD } from './HeroSites.js';
import { instanceProps, sawhorseParts, servicePoleParts } from './DHProps.js';
import { cullInstanced } from './Culling.js';
import { porchLocal } from './PorchLights.js';   // v2.8

// v2.7 step 2: a city building's furnished inside (S.inside, a second GLB in the same frame) is fetched within `load` m and
// drawn within `show` m – from further out the windows show nothing you could make out. Once fetched it stays cached, like
// the shells (all 15 insides together are smaller than the old single-file buildings were).
export const INSIDE = { load: 140, show: 90, unload: 260 };   // v2.7.4: an inside is freed again past 260 m
// v2.7 step 5: the city buildings are ENTERABLE. Their Dead Harvest colliders (models/dh_<name>.json: walls floor by floor,
// floor slabs with the stairwell left open, stair ramps, a walkable roof where there is one) are built as invisible boxes
// within `on` m and taken away past `off` m (their solid hull box stands in while they are away). Doorways are open – the
// re-baked shells carry no door leaves (door_mode 'live'). Each building has its own main breaker and fuse box at Dead
// Harvest's meter spot (UtilitySystem 'switch' / 'fuses' → GridSystem puts it on the feeder like every other building).
export const ENTER = { on: 120, off: 170 };
const FH = 4;

// front-door spots (plot frame) of the Dead Harvest houses – used for 'Boarded up / Locked' prompts where a building can't be entered
const SEALED_DOORS = {
  birch: [0, 7.86], hawthorne: [0, 8.85], maple: [0, 7.86], willow: [0, 5.86], cornerstore: [0, 5.86],
  hospital: [0, 8.86], school: [0, 10.86], police: [0, 7.86], depot: [0, 8.86], apartments: [0, 7.86],
};

export class HeroPlotSystem {
  /** @param {object} o { scene, loader, controller, heightAt, quality } */
  constructor(o) {
    Object.assign(this, o);
    this.plots = Object.values(HERO_SITES).map((S) => ({ S, obj: null, loading: false, inObj: null, inLoading: false, meta: null, cols: null, colsOn: false, y: this.heightAt?.(S.x, S.z) ?? 0 }));
    this.group = new THREE.Group(); this.group.name = 'HeroPlots'; this.scene.add(this.group);
    this.dress = [];
    this.cam = { x: 1e9, z: 1e9, far: 300 };
  }

  build() {
    // colliders: Dead Harvest boxes, lowest terrain - 1 m to P.y + 6 m, as invisible boxes the controller (and zombies) collide with
    const hAt = this.heightAt;
    for (const P of this.plots) {
      const g = new THREE.Group(); g.name = `HeroCols_${P.S.id}`;
      const hullG = new THREE.Group(); hullG.name = `HeroHull_${P.S.id}`;   // v2.7: an enterable building's hull box, swapped for its real walls up close
      P.S.cols.forEach((c, ci) => {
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
        m.position.set(b.x, (bottom + top) * 0.5, b.z); m.visible = false; m.name = 'HeroCollider';
        (P.S.inside && ci === 0 ? hullG : g).add(m);
      });
      this.group.add(g, hullG); g.updateMatrixWorld(true); hullG.updateMatrixWorld(true);
      this.controller?.addColliders?.(g, `hero:${P.S.id}`);
      this.controller?.addColliders?.(hullG, `herohull:${P.S.id}`);
      if (P.S.inside) this.#loadMeta(P);   // v2.7: doors, stairs, floor colliders, breaker
    }
    // dressing: every sawhorse / pole of every plot in one instanced set per material
    const horses = [], poles = [];
    for (const P of this.plots) {
      for (const [lx, lz, r] of P.S.dress.sawhorse) { const w = heroToWorld(P.S, lx, lz); horses.push({ x: w.x, y: this.heightAt?.(w.x, w.z) ?? P.y, z: w.z, ry: P.S.ry + r }); }
      for (const [lx, lz, r] of P.S.dress.pole) { const w = heroToWorld(P.S, lx, lz); if (this.avoidPoles?.some((q) => Math.hypot(q.x - w.x, q.z - w.z) < 10)) continue;   /* v3.0.8b: a Random city's own lamp pole stands here – no second pole beside it */ poles.push({ x: w.x, y: this.heightAt?.(w.x, w.z) ?? P.y, z: w.z, ry: P.S.ry + r }); }
    }
    if (WORLD) for (const q of WORLD.poles) poles.push({ x: q.x, y: this.heightAt?.(q.x, q.z) ?? 0, z: q.z, ry: q.ry });   // v2.7: the new city's power line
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
      this.#tint(o);   // v2.6.2.1 glass tint (v2.7: shared with the insides)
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

  /** v2.6.2.1: tint unlit pitch-black [0,0,0] DH Glass materials into lit dark-slate glass (GridVisuals swaps still work) */
  #tint(o) {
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
        rep.userData.heroTint = true;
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
  }

  /** v2.7 step 2: the furnished inside of a city building – same frame as the shell, no shadows (it is indoors) */
  async #loadInside(P) {
    if (P.inObj || P.inLoading || !this.loader || !P.S.inside) return;
    P.inLoading = true;
    try {
      const inst = await this.loader.load(P.S.inside, { castShadow: false });
      const o = inst.scene; o.name = `HeroIn_${P.S.id}_NoCol`;
      o.position.set(P.S.x, P.y, P.S.z); o.rotation.y = P.S.ry;
      this.#tint(o);
      const d = Math.hypot(P.S.x - this.cam.x, P.S.z - this.cam.z);   // drawn only once you are close (cull keeps it in step)
      o.visible = !!P.obj?.visible && d < Math.min(this.cam.far + 60, P.S.view + 60, INSIDE.show);   // v3.0.8b: never before its shell
      this.group.add(o); o.updateMatrixWorld(true); P.inObj = o;
    } catch (e) { console.warn(`HeroPlots: ${P.S.inside} failed`, e); }
    P.inLoading = false;
  }

  /** v2.7 step 5: models/dh_<name>.json → the building's collider boxes (built once, added / removed by distance) and its
   *  breaker + fuse box. Fetched at start-up; until it arrives (or if it never does) the hull box keeps the building solid. */
  async #loadMeta(P) {
    const url = P.S.model.replace(/\.glb$/, '.json');
    try {
      const M = await (this.fetchJSON ? this.fetchJSON(url) : fetch(url).then((r) => { if (!r.ok) throw new Error(r.status); return r.json(); }));
      P.meta = M; P.cols = buildingColliders(M, P.S.id);
      const pos = new THREE.Group(); pos.name = `HeroIn_${P.S.id}_Cols`; pos.position.set(P.S.x, P.y, P.S.z); pos.rotation.y = P.S.ry; pos.add(P.cols); P.cols = pos;
      this.#breaker(P, M);
      this.#loot(P, M);
      this.#doors(P, M);
      this.#porch(P, M);
    } catch (e) {
      console.warn(`HeroPlots: ${url} failed – ${P.S.name} stays sealed`, e);
      this.onSealed?.(this.#frontDoor(P));   // v2.7.4: no metadata (e.g. a missing .json) → a 'Boarded up / Locked' prompt, not a silent door
    }
  }
  #walls(P, on) {
    const C = this.controller; if (!C) return;
    if (on) { this.group.add(P.cols); P.cols.updateMatrixWorld(true); C.addColliders?.(P.cols, `heroin:${P.S.id}`); C.removeColliders?.(`herohull:${P.S.id}`); }
    else { C.removeColliders?.(`heroin:${P.S.id}`); this.group.remove(P.cols); const h = this.group.getObjectByName(`HeroHull_${P.S.id}`); if (h) C.addColliders?.(h, `herohull:${P.S.id}`); }
    P.colsOn = on;
    for (const D of P.doors ?? []) this.#doorCol(D, on && !D.open);   // v2.7: closed doors block you (and zombies) only while the walls are up
    if (this.utility && P.doors?.length) { if (on) for (const D of P.doors) this.utility.register(`herodoor:${P.S.id}`, D.key, D.marker, 'custom', { custom: D.custom }); else this.utility.unregister(`herodoor:${P.S.id}`); }
  }
  /** the main breaker (knife switch) and fuse box at Dead Harvest's meter spot – invisible markers UtilitySystem aims at */
  #breaker(P, M) {
    const h = M.breakers?.[0]?.handle; if (!h || !this.utility) return;
    const id = `hero:${P.S.id}`;
    for (const [key, use, dx] of [[`${id}:brk`, 'switch', 0], [`${id}:fuse`, 'fuses', 0.9]]) {
      const o = new THREE.Object3D(); o.name = `HeroBreaker_${P.S.id}_${use}_NoCol`;
      const w = heroToWorld(P.S, h[0] + dx, h[2]); o.position.set(w.x, P.y + h[1], w.z);
      this.group.add(o); o.updateMatrixWorld(true);
      this.utility.register(id, key, o, use);
    }
    P.brkId = id;
  }
  /** v2.7: a few supply boxes on the floors of a city building, under its room lamps (Dead Harvest's lamp spots), searched
   *  like any crate and saved by key (hero:<site>:loot<n>) – what is inside follows the building */
  #loot(P, M) {
    if (!this.scavenge || !M.lamps?.length) return;
    const BIAS = { hospital: 'meds', fire: 'materials', police: 'materials', redline: 'materials', depot: 'materials', plant: 'materials', cornerstore: 'food', anchor: 'food' };
    const LABEL = { meds: 'Medical supplies', materials: 'Tool locker', food: 'Pantry box', mixed: 'Supply box' };
    const bias = BIAS[P.S.id] ?? 'mixed', n = Math.max(2, Math.min(5, Math.round(M.lamps.length / 4))), step = M.lamps.length / n;
    HeroPlotSystem._lootMat ??= new THREE.MeshStandardMaterial({ color: 0x6b5236, roughness: 0.85 });
    HeroPlotSystem._lootGeo ??= new THREE.BoxGeometry(0.62, 0.42, 0.42);   // shared – drawn only near the building (cull)
    P.loot = [];
    for (let i = 0; i < n; i++) {
      const [lx, , lz, l] = M.lamps[Math.floor(i * step + step / 2)], fy = (l ?? 0) < 0 ? -FH : (l ?? 0) * FH;
      const box = new THREE.Mesh(HeroPlotSystem._lootGeo, HeroPlotSystem._lootMat); P.loot.push(box);
      const w = heroToWorld(P.S, lx + 0.7, lz); box.position.set(w.x, P.y + fy + 0.27, w.z); box.rotation.y = P.S.ry;
      box.name = `HeroLoot_${P.S.id}_${i}_NoCol`; this.group.add(box); box.updateMatrixWorld(true);
      this.scavenge.addKeyed(`hero:${P.S.id}:loot${i}`, box, { bias, label: LABEL[bias] });
    }
  }
  /** v2.7: working doors from Dead Harvest's door list – hinged leaves (double for a wide entrance) that swing 90° inward,
   *  roller shutters / garage doors that slide up. E opens / closes (a UtilitySystem 'custom' item at the door, registered
   *  while you are close); a closed door is a collider (its own tag, so one door can open without touching the walls).
   *  Doors start closed on every load (their state is not saved). */
  #doors(P, M) {
    const mats = HeroPlotSystem._doorMats ??= { wood: new THREE.MeshStandardMaterial({ color: 0x5a3f2a, roughness: 0.8 }), glass: new THREE.MeshStandardMaterial({ color: 0x9fb4bd, roughness: 0.15, metalness: 0.3, transparent: true, opacity: 0.5 }), roll: new THREE.MeshStandardMaterial({ color: 0x7c8287, roughness: 0.55, metalness: 0.6 }) };
    const unit = HeroPlotSystem._doorGeo ??= new THREE.BoxGeometry(1, 1, 1);
    const G = new THREE.Group(); G.name = `HeroDoors_${P.S.id}_NoCol`; G.position.set(P.S.x, P.y, P.S.z); G.rotation.y = P.S.ry; this.group.add(G); P.doorG = G; P.doors = [];
    M.doors.forEach((d, n) => {
      const c = d.col, alongX = c.hw >= c.hd, W = 2 * Math.max(c.hw, c.hd), y0 = (d.lv ?? 0) * FH;
      const bay = /garage door/.test(d.name), entrance = !d.idoor && !bay;
      const style = bay ? 'roll' : entrance ? (M.door?.style ?? 'wood') : 'wood', H = d.idoor ? 2.29 : bay ? (M.bayDoors?.[0]?.dh ?? 3.2) : (M.door?.dh ?? 2.4);
      const D = { n, key: `herodoor:${P.S.id}:${n}`, open: false, t: 0, slide: style === 'roll' || style === 'garage', leaves: [], name: d.idoor ? 'door' : bay ? 'garage door' : 'front door' };
      const leafCount = !D.slide && W > 1.6 ? 2 : 1;
      for (let k = 0; k < leafCount; k++) {
        const w = W / leafCount, pivot = new THREE.Group(), sign = k === 0 ? 1 : -1;   // k 0 hinged at the low end, k 1 at the high end
        const hx = alongX ? c.x + (k === 0 ? -W / 2 : W / 2) : c.x, hz = alongX ? c.z : c.z + (k === 0 ? -W / 2 : W / 2);
        pivot.position.set(D.slide ? c.x : hx, y0, D.slide ? c.z : hz);
        const leaf = new THREE.Mesh(unit, mats[style === 'glass' ? 'glass' : style === 'roll' || style === 'garage' ? 'roll' : 'wood']);
        leaf.scale.set(alongX ? (D.slide ? W : w) - 0.04 : 0.06, H - 0.04, alongX ? 0.06 : (D.slide ? W : w) - 0.04);
        leaf.position.set(D.slide ? 0 : alongX ? sign * w / 2 : 0, H / 2, D.slide ? 0 : alongX ? 0 : sign * w / 2);
        pivot.add(leaf); G.add(pivot); D.leaves.push({ pivot, sign, H });
      }
      // the closed door's collider (unscaled box – the controller expects unscaled models)
      const cg = new THREE.Group(); cg.name = `HeroDoorCol_${P.S.id}_${n}`; cg.position.set(G.position.x, G.position.y, G.position.z); cg.rotation.y = G.rotation.y;
      const cm = new THREE.Mesh(new THREE.BoxGeometry(alongX ? W : 0.2, H, alongX ? 0.2 : W), new THREE.MeshBasicMaterial()); cm.visible = false; cm.position.set(c.x, y0 + H / 2, c.z); cg.add(cm);
      D.colG = cg; D.colOn = false;
      const mk = new THREE.Object3D(); mk.name = `HeroDoorUse_${P.S.id}_${n}_NoCol`; mk.position.set(c.x, y0 + 1.1, c.z); G.add(mk); D.marker = mk;
      D.custom = { dy: 0, door: true, say: () => [`<kbd>E</kbd> — ${D.open ? 'close' : 'open'} the ${D.name}`, `${P.S.name}${this.powerTag?.(P.S.id) ?? ''}`], act: () => this.#toggleDoor(P, D) };   // v2.8: · Powered / · No power
      P.doors.push(D);
    });
    G.updateMatrixWorld(true);
  }
  /** v2.8: the porch light beside the front door (PorchLights) – on this building's own breaker, drawn only while its shell is */
  #porch(P, M) {
    const dr = M.door; if (!this.porch || !dr || !Number.isFinite(dr.po)) return;
    const L = porchLocal([(dr.a + dr.b) / 2, dr.po], [0, 1], (dr.b - dr.a) / 2, dr.dh ?? 3), w = heroToWorld(P.S, L.lx, L.lz);
    this.porch.set(`porch:${P.S.id}`, { x: w.x, y: P.y + L.ly, z: w.z, ry: P.S.ry, id: P.brkId ?? null, always: !P.brkId, hx: P.S.x, hz: P.S.z, shown: () => !!P.obj?.visible });
  }
  #doorCol(D, on) {
    const C = this.controller; if (!C || D.colOn === on) return;
    if (on) { this.group.add(D.colG); D.colG.updateMatrixWorld(true); C.addColliders?.(D.colG, D.key); } else { C.removeColliders?.(D.key); this.group.remove(D.colG); }
    D.colOn = on;
  }
  #toggleDoor(P, D) {
    D.open = !D.open;
    this.#doorCol(D, P.colsOn && !D.open);
    const w = D.marker.getWorldPosition(new THREE.Vector3()), me = this.controller?.position;
    this.audio?.doorCreak?.(D.open, me ? Math.hypot(me.x - w.x, me.z - w.z) : 0);
  }
  /** v2.9.8: every frame (main.js) – only plots whose doors are drawn and still moving */
  swingDoors() { for (const P of this.plots) if (P.doorG?.visible && P.doors?.some((D) => D.t !== (D.open ? 1 : 0))) this.#swing(P); else if (P.doorG) P._swingT = undefined; }
  /** ease every door toward open / shut (0.35 s) */
  #swing(P) {
    const now = performance.now(), dt = Math.min(0.1, (now - (P._swingT ?? now)) / 1000); P._swingT = now;
    for (const D of P.doors) {
      const goal = D.open ? 1 : 0; if (D.t === goal) continue;
      D.t = goal > D.t ? Math.min(1, D.t + dt / 0.35) : Math.max(0, D.t - dt / 0.35);
      for (const L of D.leaves) { if (D.slide) L.pivot.position.y = (L.pivot.userData.y0 ??= L.pivot.position.y) + D.t * (L.H - 0.3); else L.pivot.rotation.y = L.sign * D.t * Math.PI / 2; }
    }
  }
  /** v2.9.1 (B2): city buildings a survivor can be holed up in (metadata loaded, px/pz within [min, max] m): inside at the
   *  ground-floor lamp spot furthest from the door, the pack 4 m outside the front door → RadioSystem distress sites */
  holdoutSites(px, pz, min = 120, max = 420) {
    const out = [];
    for (const P of this.plots) {
      const M = P.meta; if (!M?.lamps?.length || !M.door || !P.S.inside) continue;
      const d = Math.hypot(P.S.x - px, P.S.z - pz); if (d < min || d > max) continue;
      const g = M.lamps.filter((q) => (q[3] ?? 0) === 0); if (!g.length) continue;
      const far = g.reduce((a, q) => ((q[2] - M.door.po) ** 2 + q[0] ** 2 > (a[2] - M.door.po) ** 2 + a[0] ** 2 ? q : a));
      const w = heroToWorld(P.S, far[0], far[2]), o = heroToWorld(P.S, (M.door.a + M.door.b) / 2, M.door.po + 4);
      out.push({ holdout: true, name: P.S.name, survivor: new THREE.Vector3(w.x, P.y + 0.05, w.z), pack: new THREE.Vector3(o.x, P.y, o.z), yaw: P.S.ry + Math.PI });
    }
    return out;
  }
  /** v2.8: the nearest of building `id`'s Dead Harvest lamp spots on the floor (x, y, z) is on → { key, x, y, z } (world) */
  lampNear(id, x, y, z) {
    const P = this.plots.find((q) => q.brkId === id), M = P?.meta; if (!M?.lamps?.length) return null;
    const lv = y - P.y < -0.5 ? -1 : Math.max(0, Math.floor((y - P.y + 0.5) / FH)), { lx, lz } = heroToLocal(P.S, x, z);
    let best = -1, bd = Infinity;
    M.lamps.forEach(([ax, , az, l], i) => { if ((l ?? 0) !== lv) return; const d = (ax - lx) ** 2 + (az - lz) ** 2; if (d < bd) { bd = d; best = i; } });
    if (best < 0) return null;
    const [ax, ay, az, l] = M.lamps[best], w = heroToWorld(P.S, ax, az);
    return { key: `${id}:${best}`, x: w.x, y: P.y + ((l ?? 0) < 0 ? -FH : (l ?? 0) * FH) + ay - 0.4, z: w.z };
  }
  /** v2.7: the breaker id of the city building (x, y, z) stands in, or null – InteriorSystem dims the light there */
  insideId(x, y, z) { for (const P of this.plots) if (P.brkId && this.isInside(P.brkId, x, y, z)) return P.brkId; return null; }
  /** v2.7: is (x, y, z) inside building `id` ('hero:<site>')? – GridSystem plays the breaker cue when it trips there */
  isInside(id, x, y, z) {
    const P = this.plots.find((q) => q.brkId === id); if (!P?.meta) return false;
    const { lx, lz } = heroToLocal(P.S, x, z), M = P.meta;
    return Math.abs(lx) < M.hw && Math.abs(lz) < M.hd && y - P.y > -FH - 1 && y - P.y < (M.roofY ?? M.lv * FH) + 1;
  }

  /** distance rule – call from main.js cull() with the camera and view distance */
  cull(px, pz, view) {
    this.cam = { x: px, z: pz, far: view };
    for (const P of this.plots) {
      const d = Math.hypot(P.S.x - px, P.S.z - pz), far = Math.min(view + 60, P.S.view + 60);
      if (d < far + 150) this.#load(P);
      if (P.obj) { const v = d < far; if (P.obj.visible !== v) P.obj.visible = v; }
      if (P.S.inside && d < INSIDE.load) this.#loadInside(P);   // v2.7 step 2
      if (P.cols && !P.colsOn && d < ENTER.on) this.#walls(P, true);   // v2.7 step 5: walk in …
      else if (P.colsOn && d > ENTER.off) this.#walls(P, false);       // … and the hull box back once you are well away
      // v3.0.8b: the inside, its doors and loot are drawn only while the SHELL is loaded and shown – an inside that loaded
      // first (or whose shell failed / was freed) left its window panes and door leaves floating in the fog with no building
      const shell = !!P.obj?.visible;
      if (P.loot) { const v = shell && d < INSIDE.show; if (P.loot[0].visible !== v) for (const b of P.loot) b.visible = v; }
      if (P.doorG) { const v = shell && d < INSIDE.show; if (P.doorG.visible !== v) P.doorG.visible = v; }   // v2.9.8: the swing runs per frame (swingDoors)
      if (P.inObj) { const v = shell && d < Math.min(far, INSIDE.show); if (P.inObj.visible !== v) P.inObj.visible = v; }
      if (P.inObj && d > INSIDE.unload) this.#free(P, 'inObj', P.S.inside);           // v2.7.4: free the GPU data of insides …
      if (P.obj && d > far + 400) this.#free(P, 'obj', P.S.model);                       // … and of shells well out of sight
    }
    for (const m of this.dress) cullInstanced(m, px, pz, Math.min(view, 220));
  }

  /** v2.7.4: take a loaded shell / inside out of the scene and let ModelLoader free its geometry and textures (it reloads
   *  from the HTTP cache when you come back). Colliders, doors, loot and the breaker are separate and stay. */
  #free(P, key, url) {
    const o = P[key]; P[key] = null; this.group.remove(o);
    o.traverse((m) => { for (const mat of Array.isArray(m.material) ? m.material : [m.material]) if (mat?.name === 'Glass' && mat.isMeshStandardMaterial && mat.userData?.heroTint) mat.dispose(); });
    this.loader?.release?.(url);
  }

  /** for GridVisuals: the plots in the scene, as buildings with no breaker of their own (lit whenever mains reach them) */
  buildings() {
    // v2.7: a building with its own breaker is lit only while ITS breaker is closed and power reaches it (GridSystem id);
    // the outlying compounds (no breaker) stay lit whenever the mains reach them
    const as = (P) => (P.brkId ? { id: P.brkId, always: false } : { id: null, always: true });
    const out = this.plots.filter((P) => P.obj).map((P) => ({ ...as(P), hero: P.S.id, root: P.obj }));
    for (const P of this.plots) if (P.inObj) out.push({ ...as(P), hero: P.S.id, root: P.inObj, inside: true });   // v2.7: the inside's windows / bulbs too
    return out;
  }
  /** v2.6.2.1: exterior door spots on sealed DH buildings for InteriorSystem #sealedHint prompts */
  sealedDoors() {
    const out = [];
    for (const P of this.plots) if (SEALED_DOORS[P.S.id] && !P.S.inside) out.push(this.#frontDoor(P));   // v2.7: the city buildings are enterable now – no 'sealed' prompt
    return out;
  }
  /** a building's front door spot (the table above, else the middle of its hull box's front face) as a sealed-door entry */
  #frontDoor(P) {
    const h = P.S.cols[0], d = SEALED_DOORS[P.S.id] ?? [h[0], h[1] + h[3] + 0.3];
    const w = heroToWorld(P.S, d[0], d[1]);
    return { x: w.x, y: P.y, z: w.z, key: `hero:${P.S.id}`, label: P.S.name };
  }
  /** map pins */
  pins() { return this.plots.map((P) => ({ x: P.S.x, z: P.S.z, name: P.S.name, sub: P.S.sub, kind: 'hero' })); }
}

/**
 * v2.7 step 5: a Dead Harvest building's collider boxes, in its own frame (origin on the ground at the plot centre), from
 * its metadata. Same rules as Dead Harvest's own collision / floor code (Index.HTML.txt: makeModel2 cols, floorAt):
 *   walls     col.lv undefined → full height (top or the roof line); lv = k → that floor only (k·FH … top or (k+1)·FH);
 *             lv −1 → the basement (−FH … 0)
 *   floors    a slab at every storey k ≥ 1 (and the ground floor's 6 cm), the stairwell rect ramps[k−1] left open
 *   roof      a walkable slab at roofY where the building has one (its stair hole = ramps[lv−1])
 *   stairs    each ramp → a Col_ramp_x(p|n) box the controller walks up (rising toward −x when dir < 0)
 * Box meshes are invisible; the controller turns each into an oriented collider.
 */
export function buildingColliders(M, name = 'b') {
  const g = new THREE.Group(); g.name = `HeroIn_${name}_Colliders`;
  const mat = new THREE.MeshBasicMaterial(); mat.visible = false;
  const box = (x0, x1, y0, y1, z0, z1, nm = 'HeroWall') => {
    const w = Math.max(0.05, x1 - x0), h = Math.max(0.05, y1 - y0), d = Math.max(0.05, z1 - z0);
    const m = new THREE.Mesh(new THREE.BoxGeometry(w, h, d), mat); m.position.set((x0 + x1) / 2, (y0 + y1) / 2, (z0 + z1) / 2); m.name = nm; m.visible = false; m.userData.size = [w, h, d]; g.add(m); return m;
  };
  const H = M.roofY ?? M.lv * FH;
  for (const c of M.cols ?? []) {
    let y0, y1;
    if (c.lv === undefined || c.lv === null) { y0 = 0; y1 = c.top ?? H; }
    else if (c.lv < 0) { y0 = -FH; y1 = c.top ?? 0; }
    else { y0 = c.lv * FH; y1 = c.top ?? (c.lv + 1) * FH; }
    if (y1 - y0 < 0.05) continue;
    box(c.x - c.hw, c.x + c.hw, y0, y1, c.z - c.hd, c.z + c.hd);
  }
  const hw = M.hw - 0.1, hd = M.hd - 0.1;
  const slab = (y0, y1, hole, nm) => {
    if (!hole) { box(-hw, hw, y0, y1, -hd, hd, nm); return; }
    box(-hw, hole.x0, y0, y1, -hd, hd, nm); box(hole.x1, hw, y0, y1, -hd, hd, nm);
    box(hole.x0, hole.x1, y0, y1, -hd, hole.z0, nm); box(hole.x0, hole.x1, y0, y1, hole.z1, hd, nm);
  };
  const ramps = M.ramps ?? [];
  slab(-0.02, 0.06, null, 'HeroFloor');
  for (let k = 1; k < M.lv; k++) slab(k * FH - 0.3, k * FH, ramps[k - 1] ?? null, 'HeroFloor');
  if (M.roofY !== undefined && M.roofY !== null) slab(M.roofY - 0.3, M.roofY, ramps[M.lv - 1] ?? null, 'HeroRoof');
  for (const r of ramps) {
    if (r.hole) continue;
    const y0 = r.y0 ?? r.k * FH, h = r.h ?? FH;
    const holder = new THREE.Group(); holder.name = `Col_ramp_x${r.dir < 0 ? 'n' : 'p'}`; g.add(holder);
    const m = new THREE.Mesh(new THREE.BoxGeometry(Math.max(0.05, r.x1 - r.x0), h, Math.max(0.05, r.z1 - r.z0)), mat);
    m.position.set((r.x0 + r.x1) / 2, y0 + h / 2, (r.z0 + r.z1) / 2); m.visible = false; m.name = 'HeroStair'; holder.add(m);
  }
  return g;
}
