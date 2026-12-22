// ElevatorSystem.js – v1.4 working elevators for the downtown high-rises.
//
//   • A cab rides the static shaft in each tower model (tools/build_models_v14.py): Lobby → upper floor → Rooftop.
//     Its floor is a moving collider, so the player (and any follower in follow mode who's close) is carried smoothly –
//     nobody falls through or clips the cab floor. Movement is locked while riding.
//   • Exterior call buttons beside every landing door, a floor-selector panel inside the cab (E / mobile Use).
//   • Unpowered towers: flip the Breaker Switch in the lobby first (it also lights the tower).
//   • Mechanical hum while moving; a loud DING on arrival that emits a NoiseEvent – sleepers on that floor wake up.
//   • Landing doors are real colliders, switched off ("c.off") while open.
//   • The office tower's emergency stairwell is a fade "transition" door between the lobby and the executive floor.
//   • Save / load: { id: { f: stop, p: power } } (plain JSON); restored before the player so his Y lands on the cab.
import * as THREE from 'three';

/** building-local numbers – must match tools/build_models_v14.py (shaft interior, landing openings, panel spots) */
export const ELEVATOR_SPECS = {
  apartmentTower: {
    stops: [0.15, 10.35, 13.75], labels: ['Lobby', '4th Floor', 'Roof'], short: ['L', '4', 'R'],
    breaker: { x: 2.6, y: 1.35, z: -12.66 },
    transit: [{ x: -5.2, z: -8.5, f: 0, blocked: 'The stairwell is choked with rubble — the elevator is the only way up' }],
  },
  officeTower: {
    stops: [0.15, 18.15, 21.75], labels: ['Lobby', '6th Floor', 'Roof'], short: ['L', '6', 'R'],
    breaker: { x: -2.6, y: 1.35, z: -12.66 },
    transit: [{ x: 5.4, z: -9.0, f: 0, to: 1, label: 'Take the emergency stairs up to the 6th floor' },
      { x: 5.4, z: -9.0, f: 1, to: 0, label: 'Take the emergency stairs down to the lobby' }],
  },
};
const SH = { x0: -1.0, x1: 1.0, z0: -12.72, z1: -10.6, face: -10.4, door: 1.2, doorH: 2.2 };   // shaft interior + landing wall face
const VMAX = 3.0, ACC = 1.6, DOOR_T = 0.9, CARRY = 10;

const _v = new THREE.Vector3(), _w = new THREE.Vector3(), _q = new THREE.Vector3();

export class ElevatorSystem extends EventTarget {
  /** @param {object} o { scene, controller, camera, hud, audio, game, interior, zombies, followers?, touch } */
  constructor(o) {
    super();
    Object.assign(this, o);
    this.list = [];
    this._ray = new THREE.Raycaster(); this._ePrev = false; this.riding = null;
    this.mats = {
      steel: new THREE.MeshStandardMaterial({ color: 0x8b8f92, roughness: 0.45, metalness: 0.8 }),
      wall: new THREE.MeshStandardMaterial({ color: 0x6d6a62, roughness: 0.7, metalness: 0.4 }),
      floor: new THREE.MeshStandardMaterial({ color: 0x2c2b29, roughness: 0.9, metalness: 0.2 }),
      rail: new THREE.MeshStandardMaterial({ color: 0x9c7a4a, roughness: 0.5, metalness: 0.6 }),
      plate: new THREE.MeshStandardMaterial({ color: 0x3a3c3e, roughness: 0.5, metalness: 0.7 }),
      box: new THREE.MeshStandardMaterial({ color: 0x55605a, roughness: 0.6, metalness: 0.5 }),
      hazard: new THREE.MeshStandardMaterial({ color: 0xc89a2a, roughness: 0.7, metalness: 0.2 }),
    };
    this.fade = typeof document !== 'undefined' && document.createElement ? document.createElement('div') : { style: {} };
    Object.assign(this.fade.style, { position: 'fixed', inset: '0', background: '#000', opacity: '0', pointerEvents: 'none', transition: 'opacity .35s ease', zIndex: '40' });
    if (typeof document !== 'undefined') document.body?.appendChild?.(this.fade);
  }

  #btnMat(on) { return new THREE.MeshStandardMaterial({ color: 0x222222, emissive: on ? 0xffb347 : 0x000000, emissiveIntensity: on ? 1.6 : 0, roughness: 0.4 }); }

  // ======================================================================== setup
  /** build the moving parts for interior building `b` (InteriorSystem.add result) */
  add(id, b) {
    const spec = ELEVATOR_SPECS[id]; if (!spec || !b) return null;
    const root = b.root, F = spec.stops, M = this.mats;
    const e = { id, b, root, spec, stop: 0, y: F[0], target: null, v: 0, phase: 'idle', doorK: 1, power: false, riders: [], queued: null, buttons: [], doors: [], lit: new Set() };
    const w = SH.x1 - SH.x0 - 0.04, d = SH.z1 - SH.z0 - 0.04, zc = (SH.z0 + SH.z1) / 2;
    // --- the cab (child of the tower root: local coordinates) ---
    const cab = new THREE.Group(); cab.name = 'ElevatorCab_NoCol';
    const add = (geo, mat, x, y, z, parent = cab) => { const m = new THREE.Mesh(geo, mat); m.position.set(x, y, z); m.castShadow = false; m.receiveShadow = true; parent.add(m); return m; };
    const floor = add(new THREE.BoxGeometry(w, 0.12, d), M.floor, 0, -0.06, zc);
    add(new THREE.BoxGeometry(w, 0.05, d), M.wall, 0, 2.42, zc);                                  // ceiling
    add(new THREE.BoxGeometry(w * 0.6, 0.02, d * 0.5), new THREE.MeshBasicMaterial({ color: 0xfff1d6 }), 0, 2.39, zc).name = 'CabLight';
    add(new THREE.BoxGeometry(w, 2.4, 0.04), M.wall, 0, 1.2, SH.z0 + 0.04);                       // back
    for (const sx of [-1, 1]) {
      add(new THREE.BoxGeometry(0.04, 2.4, d), M.wall, sx * (w / 2 - 0.02), 1.2, zc);             // sides
      add(new THREE.BoxGeometry(0.04, 0.05, d - 0.3), M.rail, sx * (w / 2 - 0.07), 0.95, zc);      // hand rails
    }
    add(new THREE.BoxGeometry(w - 0.1, 0.05, 0.04), M.rail, 0, 0.95, SH.z0 + 0.1);
    add(new THREE.BoxGeometry(w, 0.1, 0.06), M.hazard, 0, 0.05, SH.z1 - 0.03);                    // sill edge
    // floor-selector panel on the right wall, near the door
    const px = w / 2 - 0.05, pz = SH.z1 - 0.32;
    add(new THREE.BoxGeometry(0.03, 0.62, 0.24), M.plate, px, 1.22, pz);
    F.forEach((_, k) => {
      const btn = add(new THREE.CylinderGeometry(0.035, 0.035, 0.03, 12), this.#btnMat(false), px - 0.025, 1.04 + k * 0.17, pz);
      btn.rotation.z = Math.PI / 2; btn.userData.elev = { e, kind: 'cab', stop: k };
      e.buttons.push(btn);
    });
    cab.position.y = e.y; root.add(cab); cab.updateMatrixWorld(true);
    e.cab = cab;
    e.floorCol = this.#collider(floor);                         // the moving floor
    // --- landing doors + call buttons, one set per stop ---
    F.forEach((y, k) => {
      const g = new THREE.Group(); g.position.set(0, y, SH.face + 0.035); root.add(g); g.updateMatrixWorld(true);
      const leaves = [-1, 1].map((sx) => add(new THREE.BoxGeometry(SH.door / 2, SH.doorH, 0.05), M.steel, sx * SH.door / 4, SH.doorH / 2, 0, g));
      const col = this.#collider(add(new THREE.BoxGeometry(SH.door + 0.04, SH.doorH, 0.12), M.steel, 0, SH.doorH / 2, -0.04, g));
      col.mesh.visible = false; col.mesh.layers?.set?.(31);   // invisible + off the raycast layer (bullets fly through an open door)
      add(new THREE.BoxGeometry(0.16, 0.26, 0.03), M.plate, 0.86, 1.15, 0.065, g);              // stands proud of the sliding leaves
      const call = add(new THREE.CylinderGeometry(0.04, 0.04, 0.03, 12), this.#btnMat(false), 0.86, 1.15, 0.09, g);
      call.rotation.x = Math.PI / 2; call.userData.elev = { e, kind: 'call', stop: k };
      e.buttons.push(call);
      e.doors.push({ g, leaves, col, open: k === e.stop ? 1 : 0, call });
    });
    // --- breaker box in the lobby ---
    const bk = spec.breaker;
    const bg = new THREE.Group(); bg.position.set(bk.x, F[0] + bk.y, bk.z); root.add(bg);
    add(new THREE.BoxGeometry(0.55, 0.75, 0.16), M.box, 0, 0, 0.08, bg);
    add(new THREE.BoxGeometry(0.4, 0.08, 0.02), M.hazard, 0, 0.27, 0.17, bg);
    const pivot = new THREE.Group(); pivot.position.set(0.16, -0.05, 0.18); bg.add(pivot);
    const lever = add(new THREE.BoxGeometry(0.05, 0.3, 0.05), M.hazard, 0, -0.12, 0.02, pivot);
    add(new THREE.BoxGeometry(0.12, 0.05, 0.05), M.plate, 0, -0.27, 0.02, pivot);
    lever.userData.elev = { e, kind: 'breaker' };
    const housing = bg.children[0]; housing.userData.elev = { e, kind: 'breaker' };
    e.breaker = { g: bg, pivot, meshes: [lever, housing] };
    // --- transition / blocked doors (proximity + facing, no meshes) ---
    e.transit = (spec.transit ?? []).map((t) => ({ ...t, world: root.localToWorld(new THREE.Vector3(t.x, F[t.f], t.z)) }));
    this.list.push(e);
    this.#applyPower(e, false, true);
    this.#syncDoors(e);
    return e;
  }

  /** v1.5.6: tear a tower's cab down before the landmark GLB is disposed. Shared materials stay. */
  remove(id) {
    const e = this.list.find((x) => x.id === id);
    if (!e) return;
    if (this.riding?.id === id) this.release?.();
    const drop = new Set();
    if (e.floorCol) drop.add(e.floorCol);
    for (const d of e.doors ?? []) if (d.col) drop.add(d.col);
    this.controller.colliders = this.controller.colliders.filter((c) => !drop.has(c));
    const toss = (obj) => obj?.traverse?.((o) => { if (o.isMesh && o.geometry) o.geometry.dispose(); });
    toss(e.cab); toss(e.breaker?.g);
    for (const d of e.doors ?? []) toss(d.g);
    e.cab?.removeFromParent();
    e.breaker?.g?.removeFromParent();
    for (const d of e.doors ?? []) d.g?.removeFromParent();
    this.list = this.list.filter((x) => x !== e);
  }

  /** a controller-style collider entry for a mesh (kept in sync while it moves) */
  #collider(mesh) {
    if (!mesh.geometry.boundingBox) mesh.geometry.computeBoundingBox();
    const c = { box: mesh.geometry.boundingBox.clone(), matrix: new THREE.Matrix4(), inverse: new THREE.Matrix4(), top: 0, bottom: 0, cx: 0, cz: 0, reach: 2.2, off: false, mesh, elevator: true };
    this.#syncCol(c);
    this.controller.colliders.push(c);
    return c;
  }
  #syncCol(c) {
    (c.mesh.parent ?? c.mesh).updateMatrixWorld(true);   // parent chain (cab / landing group) → mesh, from the tower root
    c.matrix.copy(c.mesh.matrixWorld); c.inverse.copy(c.matrix).invert();
    const box = new THREE.Box3().copy(c.box).applyMatrix4(c.matrix);
    c.top = box.max.y; c.bottom = box.min.y; c.cx = (box.min.x + box.max.x) / 2; c.cz = (box.min.z + box.max.z) / 2;
  }

  // ======================================================================== state helpers
  #local(e, p, out = _w) { return out.set(p.x, p.y ?? 0, p.z).applyMatrix4(e.b.inv); }
  #worldY(e, y) { return y + e.root.position.y; }
  /** is world point p standing in the cab (feet near the cab floor)? */
  #inCab(e, p, tol = 0.7) {
    const l = this.#local(e, p, _v);
    return l.x > SH.x0 - 0.05 && l.x < SH.x1 + 0.05 && l.z > SH.z0 - 0.05 && l.z < SH.z1 + 0.25 && Math.abs(l.y - e.y) < tol;
  }
  #levelOfY(e, ly) { const F = e.spec.stops; let L = 0; for (let i = 1; i < F.length; i++) if (ly > F[i] - 1.2) L = i; return L; }
  powered(id) { return !!this.list.find((e) => e.id === id)?.power; }

  #applyPower(e, on, silent = false) {
    e.power = on;
    e.breaker.pivot.rotation.x = on ? -1.1 : 0.9;
    const light = e.cab.getObjectByName('CabLight'); if (light) light.material.color.setHex(on ? 0xfff1d6 : 0x1a1a1a);
    for (const d of e.doors) d.call.material.emissive.setHex(on ? 0x331a00 : 0x000000), d.call.material.emissiveIntensity = on ? 1 : 0;
    if (!silent) this.dispatchEvent(new CustomEvent('power', { detail: { id: e.id, on } }));
  }
  setPower(id, on = true) { const e = this.list.find((x) => x.id === id); if (e && e.power !== on) this.#applyPower(e, on); }

  #light(btn, on) { if (!btn) return; btn.material.emissive.setHex(on ? 0xffb347 : (btn.userData.elev.kind === 'call' && btn.userData.elev.e.power ? 0x331a00 : 0x000000)); btn.material.emissiveIntensity = on ? 1.8 : (btn.userData.elev.e.power ? 1 : 0); }

  #syncDoors(e) {
    for (const [k, d] of e.doors.entries()) {
      const o = d.open;
      d.leaves[0].position.x = -SH.door / 4 - o * (SH.door / 2 - 0.04);
      d.leaves[1].position.x = SH.door / 4 + o * (SH.door / 2 - 0.04);
      const off = o > 0.55;
      if (d.col.off !== off) d.col.off = off;
      void k;
    }
  }

  #hearDist(e, k) {
    const p = this.controller.position, y = this.#worldY(e, e.spec.stops[k]);
    _v.set(0, 0, SH.face); e.root.localToWorld(_v);
    return Math.min(1, Math.hypot(_v.x - p.x, _v.z - p.z, (y - p.y) * 2) / 40);
  }

  // ======================================================================== actions
  /** request the cab at stop k (from a call button or the cab panel) */
  #request(e, k, from) {
    if (!e.power) { this.hud.toast('No power — find the breaker switch in the lobby', true); this.audio?.click?.(); return; }
    this.audio?.button?.();
    if (e.phase === 'moving' || e.phase === 'closing') { if (from === 'cab' && e.phase === 'closing') e.queued = k; return; }
    if (e.stop === k) {   // already here: open up
      if (e.doors[k].open < 1) { e.phase = 'opening'; }
      return;
    }
    if (from === 'call' && this.#playerInCab(e)) return;   // pressed a landing button while inside? ignore
    e.target = k; e.phase = 'closing'; e.closeT = 0;
    this.#light(e.buttons.find((b) => b.userData.elev.kind === (from === 'cab' ? 'cab' : 'call') && b.userData.elev.stop === k), true);
    e.lit.add(k);
  }
  #playerInCab(e) { return this.#inCab(e, this.controller.position); }

  #zombieInCab(e) {
    for (const z of this.zombies?.zombies ?? []) if (z.state !== 'Dead' && z.root?.visible !== false && this.#inCab(e, z.pos, 1.0)) return z;
    return null;
  }

  #depart(e) {
    if (this.#zombieInCab(e)) {   // something is standing in the doors
      e.phase = 'opening'; e.target = null; e.lit.clear();
      for (const b of e.buttons) this.#light(b, false);
      this.hud.toast('Something is blocking the elevator doors!', true);
      return;
    }
    e.riders = [];
    if (this.#playerInCab(e)) {
      e.riders.push({ kind: 'player' });
      this.controller.movementLocked = true; this.riding = e;
      // followers in follow mode who are close (same floor) come along: they step into the cab with you
      const p = this.controller.position;
      let n = 0;
      for (const a of this.followers?.actors?.values?.() ?? []) {
        if (a.dead || a.riding || a.mode !== 'follow' || !a.root.visible) continue;
        if (Math.hypot(a.pos.x - p.x, a.pos.z - p.z) > CARRY || Math.abs(a.pos.y - p.y) > 1.2) continue;
        const spot = e.root.localToWorld(new THREE.Vector3(n % 2 ? 0.45 : -0.45, e.y, SH.z0 + 0.55 + (n > 1 ? 0.6 : 0)));
        a.placeAt(spot, e.root.rotation.y); a.lift = e; a.speed = 0;   // facing the doors (local +z)
        e.riders.push({ kind: 'npc', a }); n++;
      }
    }
    e.phase = 'moving'; e.v = 0;
    this.audio?.elevatorHum?.(true, this.#hearDist(e, e.stop));
  }

  #arrive(e) {
    const k = e.target;
    e.stop = k; e.y = e.spec.stops[k]; e.target = null; e.v = 0;
    e.phase = 'opening'; e.lit.delete(k);
    for (const b of e.buttons) if (b.userData.elev.stop === k) this.#light(b, false);
    this.audio?.elevatorHum?.(false);
    const dist = this.#hearDist(e, k);
    this.audio?.elevatorDing?.(dist);
    // the DING is loud – zombies on that floor (and the street, from the lobby) hear it; sleepers there wake up
    _v.set(0, e.spec.stops[k], SH.face + 1.0); e.root.localToWorld(_v);
    this.game.emitNoise(_v.clone(), 16, { loudness: 0.6, source: 'elevator', wake: 13, floors: true });
    for (const r of e.riders) if (r.kind === 'npc') { r.a.lift = null; r.a._wp = null; }
    if (e.riders.some((r) => r.kind === 'player')) { this.controller.movementLocked = false; this.riding = null; }
    e.riders = [];
    this.dispatchEvent(new CustomEvent('arrive', { detail: { id: e.id, stop: k } }));
  }

  // ======================================================================== frame
  update(dt, { paused = false, driving = false } = {}) {
    if (!this.list.length) return;
    if (paused) return;   // v2.6.2.1: paused – cabs / doors don't advance
    for (const e of this.list) this.#step(e, dt);
    // interaction (look at a button / the breaker, E)
    const e_ = this.controller.keys.has('KeyE'), pressed = e_ && !this._ePrev; this._ePrev = e_;
    if (driving || !this.controller.enabled || this.game.dead) return;
    const p = this.controller.position;
    const meshes = [];
    for (const e of this.list) {
      _v.set(0, 0, -6); e.root.localToWorld(_v);
      if (Math.hypot(_v.x - p.x, _v.z - p.z) > 14) continue;
      for (const b of e.buttons) meshes.push(b);
      meshes.push(...e.breaker.meshes);
    }
    if (meshes.length) {
      this.camera.getWorldPosition(_v); this.camera.getWorldDirection(_w);
      this._ray.set(_v, _w); this._ray.far = 2.4;
      const hit = this._ray.intersectObjects(meshes, false)[0];
      if (hit && this.interior.lineClear(_v, hit.point)) {
        const u = hit.object.userData.elev, e = u.e;
        if (u.kind === 'breaker') {
          if (e.power) this.hud.prompt('Breaker — ON', `${e.b.name}: power restored`, null);
          else {
            this.hud.prompt('<kbd>E</kbd> — flip the breaker', `${e.b.name}: restore power to the elevator`, 'interact');
            if (pressed) {
              this.#applyPower(e, true);
              this.audio?.breaker?.();
              this.game.emitNoise(p.clone(), 9, { loudness: 0.35, source: 'breaker', floors: true });
              this.hud.toast(`Power restored — the ${e.b.name} elevator is running`);
            }
          }
          return;
        }
        const label = e.spec.labels[u.stop];
        const busy = e.phase === 'moving' ? ' · on its way' : '';
        if (u.kind === 'call') this.hud.prompt(`<kbd>E</kbd> — call elevator`, `${e.b.name} · ${e.power ? (e.stop === u.stop && e.phase !== 'moving' ? 'here' : `at ${e.spec.labels[e.stop]}`) : 'no power'}${busy}`, 'interact');
        else this.hud.prompt(`<kbd>E</kbd> — ${label}`, `${e.b.name} elevator${e.power ? '' : ' · no power'}`, 'interact');
        if (pressed) this.#request(e, u.stop, u.kind);
        return;
      }
    }
    // emergency stairwell / blocked stairwell doors
    for (const e of this.list) for (const t of e.transit) {
      if (Math.abs(p.y - t.world.y) > 1.2) continue;
      const dx = t.world.x - p.x, dz = t.world.z - p.z, d = Math.hypot(dx, dz);
      if (d > 1.9) continue;
      const fx = -Math.sin(this.controller.yaw), fz = -Math.cos(this.controller.yaw);   // controller forward
      if ((dx * fx + dz * fz) / Math.max(d, 1e-3) < 0.7) continue;
      if (t.blocked) { this.hud.prompt(`${e.b.name} stairwell`, t.blocked, null); return; }
      this.hud.prompt(`<kbd>E</kbd> — ${t.label}`, 'Emergency stairwell', 'interact');
      if (pressed && !this._transit) this.#transit(e, t);
      return;
    }
  }

  #step(e, dt) {
    const F = e.spec.stops;
    if (e.phase === 'closing') {
      let all = true;
      for (const d of e.doors) { if (d.open > 0) { d.open = Math.max(0, d.open - dt / DOOR_T); all = false; } }
      this.#syncDoors(e);
      if (all) { if (e.queued !== null && e.queued !== undefined && e.queued !== e.stop) { e.target = e.queued; } e.queued = null; this.#depart(e); }
    } else if (e.phase === 'opening') {
      const d = e.doors[e.stop];
      d.open = Math.min(1, d.open + dt / DOOR_T); this.#syncDoors(e);
      if (d.open >= 1) e.phase = 'idle';
    } else if (e.phase === 'moving' && e.target !== null) {
      const goal = F[e.target], dist = goal - e.y, dir = Math.sign(dist);
      const stopDist = (e.v * e.v) / (2 * ACC);
      if (Math.abs(dist) <= stopDist + 0.01) e.v = Math.max(0.25, e.v - ACC * dt);
      else e.v = Math.min(VMAX, e.v + ACC * dt);
      let step = dir * e.v * dt;
      if (Math.abs(step) >= Math.abs(dist)) step = dist;
      const prev = e.y;
      e.y += step;
      e.cab.position.y = e.y; this.#syncCol(e.floorCol);
      this.#carry(e, e.y - prev);
      if (Math.abs(goal - e.y) < 1e-4) { e.y = goal; e.cab.position.y = goal; this.#syncCol(e.floorCol); this.#arrive(e); }
    }
  }

  /** move the riders with the cab floor (no falling, no clipping) */
  #carry(e, dy) {
    const top = e.floorCol.top;
    for (const r of e.riders) {
      if (r.kind === 'player') {
        const c = this.controller;
        const l = this.#local(e, c.position, _v);   // teleported / respawned away mid-ride → let go
        if (l.x < SH.x0 - 0.6 || l.x > SH.x1 + 0.6 || l.z < SH.z0 - 0.6 || l.z > SH.z1 + 0.6 || Math.abs(l.y - e.y) > 3) { this.release(); continue; }
        c.position.y = top; c.velocity.y = 0; c.grounded = true;
        if (typeof c._eyeY === 'number') c._eyeY += dy;
        this.camera.position.y += dy;
      } else if (!r.a.dead) {
        r.a.pos.y = top; r.a.root.position.y = top;
      }
    }
  }

  #transit(e, t) {
    this._transit = true;
    this.audio?.doorCreak?.(true, 0);
    this.fade.style.opacity = '1';
    setTimeout(() => {
      const dst = e.spec.stops[t.to];
      const pos = e.root.localToWorld(new THREE.Vector3(t.x, dst + 0.05, t.z + 0.9));
      const c = this.controller;
      const from = c.position.clone();
      c.position.copy(pos); c.velocity.set(0, 0, 0);
      c.yaw = e.root.rotation.y + Math.PI;   // facing away from the stair door (local +z; controller forward = −sin, −cos)
      if (typeof c._eyeY === 'number') c._eyeY = pos.y + c.eyeHeight;
      for (const a of this.followers?.actors?.values?.() ?? []) {
        if (a.dead || a.riding || a.mode !== 'follow' || !a.root.visible) continue;
        if (Math.hypot(a.pos.x - from.x, a.pos.z - from.z) > 12 || Math.abs(a.pos.y - from.y) > 1.5) continue;
        a.placeAt(e.root.localToWorld(new THREE.Vector3(t.x - 0.9, dst + 0.05, t.z + 1.2)), e.root.rotation.y); a._wp = null;
      }
      this.audio?.doorShut?.(0);
      this.hud.toast(t.to > t.f ? `You climb the stairwell to the ${e.spec.labels[t.to]}` : 'You head down the stairwell to the lobby');
      setTimeout(() => { this.fade.style.opacity = '0'; this._transit = false; }, 250);
    }, 450);
  }

  // ======================================================================== save / load / cheats
  serialize() {
    const out = {};
    for (const e of this.list) out[e.id] = { f: e.target ?? e.stop, p: e.power ? 1 : 0 };
    return out;
  }
  restore(data) {
    if (!data || typeof data !== 'object') return;
    for (const e of this.list) {
      const s = data[e.id]; if (!s) continue;
      const k = Math.max(0, Math.min(e.spec.stops.length - 1, Math.round(Number(s.f) || 0)));
      this.#applyPower(e, !!s.p, true);
      this.#parkAt(e, k);
    }
  }
  #parkAt(e, k) {
    e.stop = k; e.target = null; e.y = e.spec.stops[k]; e.v = 0; e.phase = 'idle'; e.riders = []; e.lit.clear();
    for (const b of e.buttons) this.#light(b, false);
    e.cab.position.y = e.y; this.#syncCol(e.floorCol);
    e.doors.forEach((d, i) => { d.open = i === k ? 1 : 0; }); this.#syncDoors(e);
    if (this.riding === e) { this.riding = null; this.controller.movementLocked = false; }
  }
  /** after the player position is restored / teleported: if he's in a shaft, bring the cab to his floor */
  settlePlayer() {
    const p = this.controller.position;
    for (const e of this.list) {
      const l = this.#local(e, p, _v);
      if (l.x < SH.x0 - 0.1 || l.x > SH.x1 + 0.1 || l.z < SH.z0 - 0.1 || l.z > SH.z1 + 0.1) continue;
      const k = this.#levelOfY(e, l.y);
      this.#parkAt(e, k);
      p.y = this.#worldY(e, e.spec.stops[k]) + 0.02; this.controller.velocity.y = 0;
    }
  }
  /** the player leaves a ride (teleport / death): unlock movement, the cab carries on alone */
  release() {
    for (const e of this.list) e.riders = e.riders.filter((r) => r.kind !== 'player');
    if (this.riding) { this.riding = null; this.controller.movementLocked = false; }
  }
  /** cheat: power on (so a rooftop teleport never strands you) */
  ensurePower(id) { const e = this.list.find((x) => x.id === id); if (e && !e.power) this.#applyPower(e, true); }
}
