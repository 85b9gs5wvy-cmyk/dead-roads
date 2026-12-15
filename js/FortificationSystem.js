// FortificationSystem.js – v1.6 base fortifications around the safehouse:
//   • Front door: 3 reinforcement tiers (InteriorSystem.setDoorArmor – durability × and blow soak). Bought in the Workshop
//     menu or with Shift+E at the door (mobile: the "Fix" button).
//   • 8 windows: boards → planks → sheet metal → steel shutters. Each has hit points; during a Base Siege some of the horde
//     claws at a window (SiegeManager) and climbs in when it breaks. E at a window repairs / reinforces it.
//   • 10 perimeter spike barricades (wooden, then metal): zombies wading through are slowed and bleed; each blow wears
//     the stakes down. A Juggernaut smashes straight through them.
//   • A watchtower behind the house with a stair ramp; one survivor posted up top shoots at anything coming (32 m).
// All visuals are three InstancedMeshes (wood boxes, metal boxes, stakes) – 3 draw calls however much is built.
// serialize() / restore() are plain JSON (numbers, booleans, one id string).
import * as THREE from 'three';
import * as PT from './ProceduralTextures.js';
import { FORTS } from './BaseManager.js';

// safehouse-local anchors (see safehouse.glb Col_win_*): [x, z, nx, nz]; sill 1.49, top 2.86 → centre y 2.18
const WINDOWS = [[-2.8, 3.93, 0, 1], [2.8, 3.93, 0, 1], [-2.6, -3.93, 0, -1], [2.6, -3.93, 0, -1],
  [-4.93, 1.4, -1, 0], [-4.93, -1.4, -1, 0], [4.93, 3.0, 1, 0], [4.93, -1.4, 1, 0]];
const WIN_Y = 2.18, WIN_W = 1.12, WIN_H = 1.37;
// spike barricade slots: [x, z, outward nx, nz] – outside the fence / around the yard, 2.6 m long
const SPIKES = [[-6.2, 10.2, 0, 1], [-2.0, 10.2, 0, 1], [2.4, 10.2, 0, 1], [6.6, 10.2, 0, 1],
  [-9.3, -2.5, -1, 0], [-9.3, 2.5, -1, 0], [9.3, -2.5, 1, 0], [9.3, 2.5, 1, 0], [-3.0, -8.3, 0, -1], [3.0, -8.3, 0, -1]];
const SPIKE_LEN = 2.6;
const TOWER = { x: 7.6, z: -6.6, top: 3.3, size: 2.6, rampLen: 3.6 };   // ramp climbs from +x down to the platform

const _m = new THREE.Matrix4(), _q = new THREE.Quaternion(), _e = new THREE.Euler(), _p = new THREE.Vector3(), _s = new THREE.Vector3();
const _v = new THREE.Vector3(), _w = new THREE.Vector3();

class Batch {
  constructor(geo, mat, cap, name) {
    this.mesh = new THREE.InstancedMesh(geo, mat, cap); this.mesh.name = name; this.cap = cap;
    this.mesh.castShadow = true; this.mesh.receiveShadow = true; this.mesh.count = 0; this.mesh.visible = false;
    this.mesh.setColorAt(0, new THREE.Color(1, 1, 1));
    this.n = 0;
  }
  begin() { this.n = 0; }
  add(m, c) { if (this.n >= this.cap) return; this.mesh.setMatrixAt(this.n, m); this.mesh.setColorAt(this.n, c); this.n++; }
  end() {
    const im = this.mesh; im.count = this.n; im.visible = this.n > 0;
    im.instanceMatrix.needsUpdate = true; if (im.instanceColor) im.instanceColor.needsUpdate = true;
    if (this.n) im.computeBoundingSphere();
  }
}

export class FortificationSystem extends EventTarget {
  /**
   * @param {object} o { scene, house, controller, camera, game, hud, audio, interior, zombies, base, community, particles, touch }
   * Events: 'changed' (anything built / repaired / destroyed – save), 'window' (detail: { i, broken })
   */
  constructor(o) {
    super();
    Object.assign(this, o);
    this.door = 0;
    this.windows = WINDOWS.map(() => ({ t: 0, hp: FORTS.window.hp[0] }));
    this.spikes = SPIKES.map(() => ({ t: 0, hp: 0 }));
    this.tower = false; this.guardId = null;
    this._ePrev = false; this._dirty = true; this._doorAngle = null;
    this.group = new THREE.Group(); this.group.name = 'Fortifications';
    // materials: one wood (grain texture), one rusty metal, stakes take either colour via instanceColor
    const grain = PT.bark(128, 61, { tint: [0.5, 0.4, 0.3] });
    const wood = new THREE.MeshStandardMaterial({ map: grain.map, roughness: 0.88, metalness: 0, name: 'FortWood' });
    const metal = new THREE.MeshStandardMaterial({ color: 0xffffff, roughness: 0.48, metalness: 0.7, name: 'FortMetal' });
    const stakeMat = new THREE.MeshStandardMaterial({ color: 0xffffff, roughness: 0.6, metalness: 0.35, name: 'FortStake' });
    const unit = new THREE.BoxGeometry(1, 1, 1);
    const stake = new THREE.ConeGeometry(0.055, 1, 6); stake.translate(0, 0.5, 0);
    this.wood = new Batch(unit, wood, 200, 'FortWood_NoCol');
    this.metal = new Batch(unit, metal, 110, 'FortMetal_NoCol');
    this.stakes = new Batch(stake, stakeMat, 90, 'FortStakes_NoCol');
    this.group.add(this.wood.mesh, this.metal.mesh, this.stakes.mesh);
    this.scene.add(this.group);
    // world-space anchors
    const H = this.house; H.updateMatrixWorld(true);
    this.ry = H.rotation.y;
    this.win = WINDOWS.map(([x, z, nx, nz]) => {
      const c = H.localToWorld(new THREE.Vector3(x, WIN_Y, z));
      const out = H.localToWorld(new THREE.Vector3(x + nx * 0.95, 0.6, z + nz * 0.95));
      const inn = H.localToWorld(new THREE.Vector3(x - nx * 1.0, 0.6, z - nz * 1.0));
      return { c, out, in: inn, nl: [nx, nz], local: [x, z] };
    });
    this.slots = SPIKES.map(([x, z, nx, nz]) => {
      const tx = -nz, tz = nx;   // tangent
      const a = H.localToWorld(new THREE.Vector3(x - tx * SPIKE_LEN / 2, 0, z - tz * SPIKE_LEN / 2));
      const b = H.localToWorld(new THREE.Vector3(x + tx * SPIKE_LEN / 2, 0, z + tz * SPIKE_LEN / 2));
      return { a, b, c: H.localToWorld(new THREE.Vector3(x, 0, z)), local: [x, z, nx, nz] };
    });
    this.post = H.localToWorld(new THREE.Vector3(TOWER.x, TOWER.top, TOWER.z));   // guard post on the platform
    this.center = H.getWorldPosition(new THREE.Vector3());
    this._towerCols = false;
    this.#rebuild();
  }

  // ------------------------------------------------------------------ queries
  get doorTier() { return this.door; }
  windowPoints(i) { return this.win[i]; }
  windowOk(i) { return this.windows[i].hp > 0; }
  get guard() { return this.guardId ? this.community.survivors.find((s) => s.id === this.guardId && s.status === 'base') ?? null : null; }

  /** cheapest-first list of window indices a siege should try (weakest first) */
  weakWindows() { return this.windows.map((w, i) => ({ i, hp: w.hp })).sort((a, b) => a.hp - b.hp).map((x) => x.i); }

  menuModel() {
    const F = FORTS, res = this.game.resources.materials;
    const winNext = this.windows.reduce((m, w) => Math.min(m, w.t), 3);
    const winCost = winNext < 3 ? this.windows.filter((w) => w.t === winNext).length * F.window.costs[winNext] : 0;
    const broken = this.windows.filter((w) => w.hp < F.window.hp[w.t]).length;
    const built = this.spikes.filter((s) => s.t > 0 && s.hp > 0).length, metal = this.spikes.filter((s) => s.t === 2 && s.hp > 0).length;
    const needs = this.spikes.some((s) => s.t === 0 || s.hp <= 0);
    const g = this.guard;
    return {
      atBase: this.base.atBase, materials: res,
      door: { tier: this.door, name: F.door.tiers[this.door], next: F.door.tiers[this.door + 1] ?? null, cost: F.door.costs[this.door] ?? null, desc: F.door.desc[this.door] },
      windows: { minTier: winNext, name: F.window.tiers[winNext], next: F.window.tiers[winNext + 1] ?? null, cost: winCost, damaged: broken, repairCost: broken * F.window.repair },
      spikes: { built, metal, total: SPIKES.length, buildCost: F.spikes.costs[0], metalCost: F.spikes.costs[1], canBuild: needs, canMetal: this.spikes.some((s) => s.t === 1 && s.hp > 0) },
      tower: { built: this.tower, cost: F.tower.cost, guard: g?.name ?? null, candidates: this.community.survivors.filter((s) => s.status === 'base').length },
    };
  }

  // ------------------------------------------------------------------ building
  #pay(n) {
    if (this.game.resources.materials < n) return { ok: false, why: `Needs ${n} Materials` };
    this.game.addResource('materials', -n); return { ok: true };
  }
  #done(msg) { this.audio?.upgrade?.(); this._dirty = true; this.dispatchEvent(new CustomEvent('changed')); if (msg) this.hud.toast(msg); return { ok: true }; }

  /** Workshop menu actions: 'door' | 'windows' | 'repairWindows' | 'spikes' | 'spikesMetal' | 'tower' | 'guard' */
  act(what, { here = false } = {}) {
    const F = FORTS;
    if (!here && !this.base.atBase) return { ok: false, why: 'Only at the safehouse Workshop' };
    if (what === 'door') {
      if (this.door >= 3) return { ok: false, why: 'The door is fully reinforced' };
      const r = this.#pay(F.door.costs[this.door]); if (!r.ok) return r;
      this.door++; this.interior.setDoorArmor('safehouse', this.door);
      return this.#done(`Front door: ${F.door.tiers[this.door]}`);
    }
    if (what === 'windows') {
      const t = this.windows.reduce((m, w) => Math.min(m, w.t), 3); if (t >= 3) return { ok: false, why: 'Every window is fully reinforced' };
      const list = this.windows.filter((w) => w.t === t), cost = list.length * F.window.costs[t];
      const r = this.#pay(cost); if (!r.ok) return r;
      for (const w of list) { w.t = t + 1; w.hp = F.window.hp[w.t]; }
      return this.#done(`${list.length} window${list.length > 1 ? 's' : ''}: ${F.window.tiers[t + 1]}`);
    }
    if (what === 'repairWindows') {
      const list = this.windows.filter((w) => w.hp < F.window.hp[w.t]); if (!list.length) return { ok: false, why: 'No damaged windows' };
      const r = this.#pay(list.length * F.window.repair); if (!r.ok) return r;
      for (const w of list) w.hp = F.window.hp[w.t];
      return this.#done('Windows patched up');
    }
    if (what === 'spikes') {
      const i = this.spikes.findIndex((s) => s.t === 0 || s.hp <= 0); if (i < 0) return { ok: false, why: 'Every spike barricade is up' };
      const s = this.spikes[i], tier = Math.max(1, s.t);
      const r = this.#pay(tier === 2 ? F.spikes.costs[0] + F.spikes.costs[1] : F.spikes.costs[0]); if (!r.ok) return r;
      s.t = tier; s.hp = F.spikes.hp[tier];
      return this.#done(`Spike barricade ${i + 1}/${SPIKES.length} up`);
    }
    if (what === 'spikesMetal') {
      const i = this.spikes.findIndex((s) => s.t === 1 && s.hp > 0); if (i < 0) return { ok: false, why: 'Build wooden stakes first' };
      const r = this.#pay(F.spikes.costs[1]); if (!r.ok) return r;
      this.spikes[i].t = 2; this.spikes[i].hp = F.spikes.hp[2];
      return this.#done('Metal spikes bolted on');
    }
    if (what === 'tower') {
      if (this.tower) return { ok: false, why: 'Already built' };
      const r = this.#pay(F.tower.cost); if (!r.ok) return r;
      this.tower = true; this.#towerColliders();
      if (!this.guard) this.#nextGuard();
      return this.#done(this.guard ? `Watchtower built — ${this.guard.name.split(' ')[0]} takes the first watch` : 'Watchtower built — post a guard from the base menu');
    }
    if (what === 'guard') {
      if (!this.tower) return { ok: false, why: 'Build the watchtower first' };
      if (!this.#nextGuard()) return { ok: false, why: 'Nobody is resting at the safehouse to post' };
      this.dispatchEvent(new CustomEvent('changed'));
      return { ok: true };
    }
    return { ok: false, why: '' };
  }

  #nextGuard() {
    const pool = this.community.survivors.filter((s) => s.status === 'base'); if (!pool.length) { this.guardId = null; return false; }
    const i = pool.findIndex((s) => s.id === this.guardId);
    this.guardId = pool[(i + 1) % pool.length].id;
    this.hud.toast(`${pool[(i + 1) % pool.length].name.split(' ')[0]} is on the watchtower`);
    return true;
  }

  /** Cheat: everything at the top tier, the tower up and manned. */
  maxAll() {
    this.door = 3; this.interior.setDoorArmor('safehouse', 3);
    for (const w of this.windows) { w.t = 3; w.hp = FORTS.window.hp[3]; }
    for (const s of this.spikes) { s.t = 2; s.hp = FORTS.spikes.hp[2]; }
    if (!this.tower) { this.tower = true; this.#towerColliders(); }
    if (!this.guard) this.#nextGuard();
    this._dirty = true; this.dispatchEvent(new CustomEvent('changed'));
  }

  /** InteriorSystem hooks for the safehouse door (Shift+E) */
  reinforceInfo() {
    if (this.door >= 3) return null;
    return { text: `reinforce → ${FORTS.door.tiers[this.door + 1]} (${FORTS.door.costs[this.door]} mats)` };
  }
  reinforceDoor() { const r = this.act('door', { here: true }); if (!r.ok) this.hud.toast(r.why); }

  // ------------------------------------------------------------------ siege / traps
  /** a zombie clawing at window i for `dt` seconds. Returns true when it breaks. */
  damageWindow(i, amount) {
    const w = this.windows[i]; if (w.hp <= 0) return true;
    w.hp = Math.max(0, w.hp - amount);
    const d = this.win[i].c.distanceTo(this.controller.position);
    w._bangT = (w._bangT ?? 0) - amount / 8;
    if (w._bangT <= 0) { w._bangT = 1; this.audio?.windowBash?.(Math.min(1, d / 45), w.hp / FORTS.window.hp[w.t], w.t >= 2); }
    if (w.hp <= 0) {
      this.audio?.doorBreak?.(Math.min(1, d / 45));
      if (d < 40) this.hud.toast('They smashed through a window!', true);
      this._dirty = true; this.dispatchEvent(new CustomEvent('window', { detail: { i, broken: true } })); this.dispatchEvent(new CustomEvent('changed'));
      return true;
    }
    return false;
  }

  /** ZombieManager.hazard – called per living zombie per frame; returns a speed multiplier */
  hazard(z, dt) {
    const p = z.pos;
    if (Math.abs(p.x - this.center.x) > 22 || Math.abs(p.z - this.center.z) > 22) return 1;
    let slow = 1;
    for (let i = 0; i < this.slots.length; i++) {
      const s = this.spikes[i]; if (s.t === 0 || s.hp <= 0) continue;
      const { a, b } = this.slots[i];
      const abx = b.x - a.x, abz = b.z - a.z, L2 = abx * abx + abz * abz;
      const t = Math.max(0, Math.min(1, ((p.x - a.x) * abx + (p.z - a.z) * abz) / L2));
      const dx = p.x - (a.x + abx * t), dz = p.z - (a.z + abz * t);
      if (dx * dx + dz * dz > 0.8 * 0.8) continue;
      const dist = Math.min(1, this.controller.position.distanceTo(p) / 50);
      if (z.cfg.boss) {                                   // a Juggernaut just walks through it
        s.hp = 0; this._dirty = true;
        this.audio?.crash?.(); this.audio?.spikeHit?.(dist);
        if (dist < 1) this.hud.toast('The Juggernaut tore through a spike barricade!', true);
        this.dispatchEvent(new CustomEvent('changed'));
        slow = Math.min(slow, 0.75); continue;
      }
      const F = FORTS.spikes;
      this.zombies.damage(z, F.dps[s.t] * dt, _v.set(p.x, p.y + 0.6, p.z), _w.set(dx, 0, dz).normalize(), false, null, 'trap');
      s.hp -= dt * 5;
      z._spikeT = (z._spikeT ?? 0) + dt;
      if (z._spikeT > 0.7) { z._spikeT = 0; this.particles?.bloodBurst(_v.set(p.x, p.y + 0.5, p.z), _w.set(0, 1, 0), 6); this.audio?.spikeHit?.(dist); }
      if (s.hp <= 0) { this._dirty = true; this.dispatchEvent(new CustomEvent('changed')); }
      slow = Math.min(slow, F.slow[s.t]);
    }
    return slow;
  }

  // ------------------------------------------------------------------ frame
  update(dt, { paused = false, driving = false, view = Infinity, focus = null } = {}) {
    // follow the door leaf as it swings
    const d = this.interior.doorOf?.('safehouse');
    if (d && this.door > 0 && d.angle !== this._doorAngle) { this._doorAngle = d.angle; this._dirty = true; }
    if (this._dirty) { this._dirty = false; this.#rebuild(); }
    if (focus) { const far = focus.distanceTo(this.center) - 20 > view; if (this.group.visible === far) this.group.visible = !far; }
    if (paused || driving || !this.controller.enabled || this.game.dead) { this._ePrev = this.controller.keys.has('KeyE'); return; }
    // look at a window within reach → E repairs / reinforces it
    const e = this.controller.keys.has('KeyE'), pressed = e && !this._ePrev; this._ePrev = e;
    if (this.hud.promptKind) return;                       // someone else (door, locker, crate) owns the prompt this frame
    const i = this.#lookWindow(); if (i < 0) return;
    const w = this.windows[i], F = FORTS.window, max = F.hp[w.t];
    let text, act = null;
    if (w.hp < max) { text = `repair window (${F.repair} mats)`; act = () => { const r = this.#pay(F.repair); if (!r.ok) return r; w.hp = max; return this.#done('Window patched up'); }; }
    else if (w.t < 3) { text = `reinforce window → ${F.tiers[w.t + 1]} (${F.costs[w.t]} mats)`; act = () => { const r = this.#pay(F.costs[w.t]); if (!r.ok) return r; w.t++; w.hp = F.hp[w.t]; return this.#done(`Window: ${F.tiers[w.t]}`); }; }
    const cond = w.hp <= 0 ? 'smashed in' : `${Math.round((100 * w.hp) / max)}%`;
    if (!act) { this.hud.prompt(`Window — ${F.tiers[w.t]}`, `Fully reinforced · ${cond}`, null); return; }
    this.hud.prompt(`<kbd>E</kbd> — ${text}`, `Window · ${F.tiers[w.t]} · ${cond} · you have ${this.game.resources.materials} Materials`, 'interact');
    if (pressed) { const r = act(); if (!r.ok) this.hud.toast(r.why); }
  }

  #lookWindow() {
    const p = this.controller.position;
    if (Math.hypot(p.x - this.center.x, p.z - this.center.z) > 12) return -1;
    this.camera.getWorldPosition(_v); this.camera.getWorldDirection(_w);
    let best = -1, bc = 0.8;
    this.win.forEach((w, i) => {
      const dx = w.c.x - _v.x, dy = w.c.y - _v.y, dz = w.c.z - _v.z, d = Math.hypot(dx, dy, dz);
      if (d > 2.3 || Math.abs(p.y - (w.out.y - 0.6) - 0.6) > 1.6) return;
      const cos = (dx * _w.x + dy * _w.y + dz * _w.z) / d;
      if (cos > bc) { bc = cos; best = i; }
    });
    return best;
  }

  // ------------------------------------------------------------------ visuals
  #put(batch, lx, ly, lz, sx, sy, sz, rx, ry, rz, col, parent = this.house.matrixWorld) {
    _e.set(rx, ry, rz, 'YXZ'); _q.setFromEuler(_e);
    _m.compose(_p.set(lx, ly, lz), _q, _s.set(sx, sy, sz)).premultiply(parent);
    batch.add(_m, col);
  }

  #rebuild() {
    const W = this.wood, M = this.metal, S = this.stakes;
    W.begin(); M.begin(); S.begin();
    const wc = (k) => new THREE.Color().setHSL(0.08, 0.35, 0.36 + k * 0.08);
    const mc = new THREE.Color(0.55, 0.5, 0.46), rust = new THREE.Color(0.5, 0.33, 0.22);
    // windows (in house space; yaw puts the boards on the outside of the wall)
    this.windows.forEach((w, i) => {
      if (w.hp <= 0 || w.t === 0) return;
      const [x, z] = WINDOWS[i], [nx, nz] = WINDOWS[i].slice(2), yaw = Math.atan2(nx, nz);
      const o = (k) => [x + nx * k, z + nz * k];
      if (w.t >= 2) { const [px, pz] = o(0.1); this.#put(M, px, WIN_Y, pz, WIN_W + 0.16, WIN_H + 0.12, 0.03, 0, yaw, 0, i % 2 ? mc : rust); }
      const [bx, bz] = o(w.t >= 2 ? 0.135 : 0.1);
      [-0.45, 0, 0.45].forEach((v, k) => this.#put(W, bx, WIN_Y + v, bz, WIN_W + 0.3, 0.15, 0.04, 0, yaw, (k - 1) * 0.1 + (i % 3 - 1) * 0.04, wc(k)));
      if (w.t >= 3) {
        const [sx, sz] = o(0.17);
        for (let k = 0; k < 5; k++) {
          const u = (k / 4 - 0.5) * (WIN_W - 0.1);
          this.#put(M, sx + Math.cos(yaw) * u, WIN_Y, sz - Math.sin(yaw) * u, 0.045, WIN_H + 0.2, 0.045, 0, yaw, 0, mc);
        }
      }
    });
    // front door (follows the leaf)
    const d = this.interior.doorOf?.('safehouse');
    if (d && this.door > 0) {
      d.leaf.updateMatrixWorld(true);
      const L = d.leaf.matrixWorld;
      for (const side of [0.115, -0.115]) {
        [0.35, 1.05, 1.75].forEach((y, k) => this.#put(W, 0.48, y, side, 0.9, 0.15, 0.035, 0, 0, (k - 1) * 0.06, wc(k), L));
      }
      if (this.door >= 2) {
        this.#put(M, 0.48, 1.05, 0.14, 0.08, 1.75, 0.02, 0, 0, 0.42, rust, L);        // Z brace
        for (const y of [0.25, 1.85]) this.#put(M, 0.3, y, 0.14, 0.55, 0.07, 0.02, 0, 0, 0, mc, L);   // straps
      }
      if (this.door >= 3) this.#put(M, 0.48, 1.04, 0.15, 0.92, 1.95, 0.018, 0, 0, 0, mc, L);
    }
    // spike barricades
    this.spikes.forEach((s, i) => {
      if (s.t === 0 || s.hp <= 0) return;
      const [x, z, nx, nz] = SPIKES[i], yaw = Math.atan2(nx, nz), metal = s.t === 2;
      // log / beam along the tangent (local x after yaw)
      this.#put(metal ? M : W, x, 0.42, z, SPIKE_LEN, 0.16, 0.16, 0, yaw, 0, metal ? rust : wc(1));
      for (const u of [-1.1, 1.1]) {   // X legs
        const lx = x + Math.cos(yaw) * u, lz = z - Math.sin(yaw) * u;
        this.#put(W, lx, 0.32, lz, 0.09, 0.75, 0.09, 0.6, yaw, 0, wc(0));
        this.#put(W, lx, 0.32, lz, 0.09, 0.75, 0.09, -0.6, yaw, 0, wc(0));
      }
      for (let k = 0; k < 7; k++) {   // stakes angled up and outward
        const u = (k / 6 - 0.5) * (SPIKE_LEN - 0.25), lx = x + Math.cos(yaw) * u, lz = z - Math.sin(yaw) * u;
        const len = k % 2 ? 0.95 : 1.15;
        this.#put(S, lx, 0.38, lz, 1, len, 1, 0.95 + (k % 3) * 0.08, yaw, 0, metal ? mc : wc(2));
      }
    });
    // watchtower
    if (this.tower) {
      const T = TOWER, h = T.size / 2, top = T.top;
      for (const [sx, sz] of [[-1, -1], [1, -1], [-1, 1], [1, 1]]) this.#put(W, T.x + sx * (h - 0.1), (top + 2.1) / 2, T.z + sz * (h - 0.1), 0.18, top + 2.1, 0.18, 0, 0, 0, wc(0));
      this.#put(W, T.x, top - 0.08, T.z, T.size, 0.16, T.size, 0, 0, 0, wc(1));                           // deck
      for (const [cx, cz, w2, d2] of [[0, -h, T.size, 0.08], [0, h, T.size, 0.08], [-h, 0, 0.08, T.size]]) {   // rails (open on +x: the stairs)
        for (const y of [0.55, 1.05]) this.#put(W, T.x + cx, top + y, T.z + cz, w2, 0.09, d2, 0, 0, 0, wc(2));
      }
      this.#put(W, T.x, top + 2.15, T.z, T.size + 0.5, 0.08, T.size + 0.5, 0, 0, 0.12, wc(0));          // roof
      this.#put(M, T.x, top + 2.22, T.z, T.size + 0.4, 0.03, T.size + 0.4, 0, 0, 0.12, rust);           // tin on the roof
      for (const y of [0.9, 2.0]) {                                                                         // cross bracing
        this.#put(W, T.x, y, T.z - h + 0.1, T.size, 0.08, 0.06, 0, 0, 0.5, wc(1));
        this.#put(W, T.x - h + 0.1, y, T.z, 0.06, 0.08, T.size, 0.5, 0, 0, wc(1));
      }
      // stairs on +x: 12 treads + 2 stringers
      const x0 = T.x + h, run = T.rampLen, ang = Math.atan2(top, run);
      for (let k = 0; k < 12; k++) {
        const f = (k + 0.5) / 12;
        this.#put(W, x0 + run * (1 - f), top * f - 0.04, T.z, 0.3, 0.06, 1.0, 0, 0, 0, wc(k % 3));
      }
      for (const sz of [-0.5, 0.5]) this.#put(W, x0 + run / 2, top / 2 - 0.1, T.z + sz, Math.hypot(run, top), 0.2, 0.06, 0, 0, -ang, wc(0));
    }
    W.end(); M.end(); S.end();
  }

  #towerColliders() {
    if (this._towerCols) return; this._towerCols = true;
    const T = TOWER, h = T.size / 2, H = this.house, g = new THREE.Group(); g.name = 'TowerColliders';
    const box = (name, x, y, z, sx, sy, sz) => { const m = new THREE.Mesh(new THREE.BoxGeometry(sx, sy, sz), new THREE.MeshBasicMaterial()); m.name = name; m.position.set(x, y, z); m.visible = false; g.add(m); };
    box('TowerDeck', T.x, T.top - 0.08, T.z, T.size, 0.16, T.size);
    for (const [sx, sz] of [[-1, -1], [1, -1], [-1, 1], [1, 1]]) box('TowerPost', T.x + sx * (h - 0.1), (T.top - 0.2) / 2, T.z + sz * (h - 0.1), 0.2, T.top - 0.2, 0.2);
    box('TowerRail', T.x, T.top + 0.55, T.z - h, T.size, 1.1, 0.1); box('TowerRail', T.x, T.top + 0.55, T.z + h, T.size, 1.1, 0.1); box('TowerRail', T.x - h, T.top + 0.55, T.z, 0.1, 1.1, T.size);
    // stairs: a walkable ramp rising toward −x (the deck)
    box('Col_ramp_xn_tower', T.x + h + T.rampLen / 2, T.top / 2, T.z, T.rampLen, T.top, 1.0);
    // the group lives in house space
    g.position.copy(H.position); g.quaternion.copy(H.quaternion); g.scale.copy(H.scale);
    this.scene.add(g); g.updateMatrixWorld(true);
    this.controller.addColliders(g);
    this.towerColliders = g;
  }

  // ------------------------------------------------------------------ save (plain JSON)
  serialize() {
    return {
      v: 1, door: this.door,
      win: this.windows.map((w) => [w.t, Math.round(w.hp)]),
      spk: this.spikes.map((s) => [s.t, Math.round(Math.max(0, s.hp))]),
      tower: this.tower ? 1 : 0, guard: this.guardId ?? null,
    };
  }

  restore(d) {
    if (!d || d.v !== 1) return;
    this.door = Math.max(0, Math.min(3, d.door | 0)); this.interior.setDoorArmor('safehouse', this.door);
    (d.win ?? []).forEach(([t, hp], i) => { const w = this.windows[i]; if (!w) return; w.t = Math.max(0, Math.min(3, t | 0)); w.hp = Math.max(0, Math.min(FORTS.window.hp[w.t], Number(hp) || 0)); });
    (d.spk ?? []).forEach(([t, hp], i) => { const s = this.spikes[i]; if (!s) return; s.t = Math.max(0, Math.min(2, t | 0)); s.hp = Math.max(0, Math.min(FORTS.spikes.hp[s.t], Number(hp) || 0)); });
    if (d.tower && !this.tower) { this.tower = true; this.#towerColliders(); }
    this.guardId = typeof d.guard === 'string' ? d.guard : null;
    this._dirty = true;
  }
}
