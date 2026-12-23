// OutpostSystem.js – a claimable building down the road (outpost_shed.glb).
// Clear every zombie within `radius`, then press E at the shed to claim it for Materials.
// A claimed outpost: safe-zone bubble (no zombie spawns/respawns inside), +1 Food every dawn,
// a lantern and a flag so you can find it at night.
// v2.5c Step 2: a claimed outpost can be upgraded (OUTPOST_UTILITY): rain barrels & stove → workbench (craft ammo here) →
// generator & radio mast. E at a claimed outpost opens its panel (onMenu). Saved as { claimed, u } – u only when > 0.
import * as THREE from 'three';
import { OUTPOST_UTILITY, utilityCheck } from './BaseUpgrades.js';   // v2.5c Step 2

function flagTexture() {
  const c = document.createElement('canvas'); c.width = 128; c.height = 80;
  const x = c.getContext('2d');
  x.fillStyle = '#7a1c14'; x.fillRect(0, 0, 128, 80);
  x.fillStyle = 'rgba(0,0,0,.25)'; for (let i = 0; i < 6; i++) x.fillRect(0, i * 14, 128, 2);
  x.strokeStyle = '#e9e1d2'; x.lineWidth = 7; x.beginPath(); x.arc(64, 40, 22, 0, Math.PI * 2); x.stroke();
  x.beginPath(); x.moveTo(64, 14); x.lineTo(64, 66); x.moveTo(38, 40); x.lineTo(90, 40); x.stroke();
  const t = new THREE.CanvasTexture(c); t.colorSpace = THREE.SRGBColorSpace; return t;
}

export class OutpostSystem extends EventTarget {
  /**
   * @param {object} o { model, name, position, yaw, cost, radius, foodPerDay, game, hud, zombies, controller, camera, base, audio, scene }
   */
  constructor(o) {
    super();
    Object.assign(this, { cost: 6, radius: 22, safeRadius: 30, foodPerDay: 1, name: 'Route 9 Garage', ...o });
    this.claimed = false;
    this.utility = 0;          // v2.5c
    this.onMenu = null;        // v2.5c: (outpost) – main.js opens the outpost panel
    this.zone = null;
    this.center = new THREE.Vector3().copy(this.model.position);
    // v1.3: only the shed's outside shell offers "claim" – the door and the room inside have their own prompts
    this.meshes = []; (this.model.getObjectByName('Shell_NoCol') ?? this.model).traverse((m) => { if (m.isMesh) this.meshes.push(m); });
    this._ray = new THREE.Raycaster(); this._o = new THREE.Vector3(); this._d = new THREE.Vector3(); this._ePrev = false;
    this.flag = null;
    this.garrison = 0;         // v2.9.3 (B4): survivors stationed here (OutpostDuty) – each widens the safe zone by 10 m
    this.assigned = [];        // v2.9.3: their ids, saved as `a` (restored before OutpostDuty reconciles)
  }

  hostiles() {
    let n = 0;
    for (const z of this.zombies.zombies) {
      if (z.state === 'Dead' || z.hp <= 0) continue;                       // v2.6.2.1: corpses don't count
      if (z.pooled && !z.root?.visible) continue;                          // hidden siege reserve / retired
      if (z.calm) continue;                                               // v2.5g: a calm (non-hostile) faction raider isn't a threat to clear
      if (Math.abs(z.pos.y - this.center.y) > 4) continue;                 // another floor / storey, not this clearing
      if (Math.hypot(z.pos.x - this.center.x, z.pos.z - this.center.z) < this.radius) n++;
    }
    return n;
  }

  claim(free = false) {
    if (this.claimed) return { ok: false };
    if (!free) {
      if (this.hostiles() > 0) return { ok: false, why: 'Zombies nearby' };
      if (this.game.resources.materials < this.cost) return { ok: false, why: `Needs ${this.cost} Materials` };
      this.game.addResource('materials', -this.cost);
    }
    this.claimed = true;
    this.zone = { x: this.center.x, z: this.center.z, r: this.safeRadius + OUTPOST_UTILITY.safe[this.utility] + 10 * this.garrison };
    this.zombies.safeZones.push(this.zone);
    if (!free) this.#shooLingerers();   // v2.6.2.1: walkers left between the clear radius and the safe radius leave
    this.base.bonusFood += this.foodPerDay;
    this.#decorate();
    if (!free) { this.audio?.upgrade(); this.hud.banner('Outpost claimed', [this.name, `+${this.foodPerDay} Food every dawn · no zombies will spawn here`, 'The lantern is lit inside – rest there to recover']); }
    this.dispatchEvent(new CustomEvent('claimed'));
    return { ok: true };
  }

  // ---- v2.5c Step 2: utility upgrades --------------------------------------------------------------------------------
  benchTier() { return this.claimed ? OUTPOST_UTILITY.bench[this.utility] : 0; }
  playerNear() { const p = this.controller.position; return Math.hypot(p.x - this.center.x, p.z - this.center.z) < 12; }
  utilityCheck(crew) { return utilityCheck(this.utility, { claimed: this.claimed, materials: this.game.resources.materials, crew, hostiles: this.hostiles() }); }
  upgradeUtility(crew) {
    const c = this.utilityCheck(crew); if (!c.ok) return c;
    this.game.addResource('materials', -c.cost);
    this.#setUtility(this.utility + 1);
    this.audio?.upgrade();
    this.dispatchEvent(new CustomEvent('upgraded', { detail: this.utility }));
    return { ok: true, tier: this.utility };
  }
  #setUtility(t) {
    this.utility = Math.max(0, Math.min(3, t | 0));
    if (this.zone) this.zone.r = this.safeRadius + OUTPOST_UTILITY.safe[this.utility] + 10 * this.garrison;
    // a bench you can see by the door (tier 2+), a radio mast with a blinking red light (tier 3)
    if (this.utility >= 2 && !this.bench && this.scene) {
      const b = new THREE.Group(); b.name = 'OutpostBench_NoCol';
      const wood = new THREE.MeshStandardMaterial({ color: 0x7a5c3a, roughness: 0.85 }), steel = new THREE.MeshStandardMaterial({ color: 0x5d5f60, roughness: 0.5, metalness: 0.7 });
      const top = new THREE.Mesh(new THREE.BoxGeometry(1.6, 0.08, 0.7), wood); top.position.y = 0.9; b.add(top);
      for (const [x, z] of [[-0.72, -0.28], [0.72, -0.28], [-0.72, 0.28], [0.72, 0.28]]) { const l = new THREE.Mesh(new THREE.BoxGeometry(0.07, 0.9, 0.07), wood); l.position.set(x, 0.45, z); b.add(l); }
      const press = new THREE.Mesh(new THREE.CylinderGeometry(0.06, 0.08, 0.45, 8), steel); press.position.set(-0.4, 1.16, 0); b.add(press);
      b.position.copy(this.model.localToWorld(new THREE.Vector3(-1.8, 0.1, 3.4))); b.rotation.y = this.model.rotation.y;
      this.scene.add(b); this.bench = b;
    }
    if (this.utility >= 3 && !this.mast && this.scene) {
      const m = new THREE.Group(); m.name = 'OutpostMast_NoCol';
      const pole = new THREE.Mesh(new THREE.CylinderGeometry(0.05, 0.08, 8, 6), new THREE.MeshStandardMaterial({ color: 0x8a8d90, metalness: 0.7, roughness: 0.4 })); pole.position.y = 4; m.add(pole);
      const red = new THREE.Mesh(new THREE.SphereGeometry(0.09, 8, 6), new THREE.MeshBasicMaterial({ color: new THREE.Color(3, 0.3, 0.2) })); red.position.y = 8.1; m.add(red);
      m.position.copy(this.model.localToWorld(new THREE.Vector3(-3.4, 0, -2.6)));
      this.scene.add(m); this.mast = m; this.mastLight = red;
    }
  }

  #decorate() {
    // pole + cloth flag + warm lantern by the door
    const g = new THREE.Group(); g.name = 'OutpostFlag_NoCol';
    const pole = new THREE.Mesh(new THREE.CylinderGeometry(0.04, 0.05, 5, 8), new THREE.MeshStandardMaterial({ color: 0x5a5650, roughness: 0.6, metalness: 0.6 }));
    pole.position.y = 2.5; pole.castShadow = true; g.add(pole);
    const geo = new THREE.PlaneGeometry(1.4, 0.85, 12, 4); geo.translate(0.7, 0, 0);
    this.flagGeo = geo; this.flagBase = geo.attributes.position.array.slice();
    const cloth = new THREE.Mesh(geo, new THREE.MeshStandardMaterial({ map: flagTexture(), side: THREE.DoubleSide, roughness: 0.9 }));
    cloth.position.y = 4.5; cloth.castShadow = true; g.add(cloth);
    const local = new THREE.Vector3(3.6, 0.15, 3.2);
    g.position.copy(this.model.localToWorld(local.clone()));
    this.scene.add(g);
    const lamp = new THREE.PointLight(0xffb066, 6, 14, 1.8);
    lamp.position.copy(this.model.localToWorld(new THREE.Vector3(1.6, 2.4, 2.9)));
    this.scene.add(lamp);
    const bulb = new THREE.Mesh(new THREE.SphereGeometry(0.07, 10, 8), new THREE.MeshBasicMaterial({ color: new THREE.Color(4, 2.4, 1.1) }));
    bulb.position.copy(lamp.position); this.scene.add(bulb);
    this.flag = g; this.lamp = lamp; this.bulb = bulb;
  }

  update(dt, t, interact = true) {
    if (this.flagGeo) {   // flutter
      const p = this.flagGeo.attributes.position, b = this.flagBase;
      for (let i = 0; i < p.count; i++) {
        const x = b[i * 3], y = b[i * 3 + 1];
        p.setZ(i, Math.sin(x * 4 - t * 6 + y) * 0.08 * x);
      }
      p.needsUpdate = true;
      if (this.lamp) this.lamp.intensity = 5.5 + Math.sin(t * 9) * 0.3 + (Math.random() < 0.02 ? -3 : 0);
    }
    if (this.mastLight) this.mastLight.visible = (t % 1.6) < 0.8;   // v2.5c: the mast blinks
    const c = this.controller;
    const e = c.keys.has('KeyE'), pressed = e && !this._ePrev; this._ePrev = e;
    if (!c.enabled || !interact) { this.#clearOwnPrompt(); return; }
    this.camera.getWorldPosition(this._o); this.camera.getWorldDirection(this._d);
    this._ray.set(this._o, this._d); this._ray.far = 4;
    // v2.6.2.1: the claim prompt only while actually looking at the shed within E range (ray ≤ 4 m) – clear ours when stepping / looking away
    if (!this._ray.intersectObjects(this.meshes, false).length) { this.#clearOwnPrompt(); return; }
    if (this.claimed) {   // v2.5c: E opens the outpost panel (utility upgrades, the workbench)
      const U = OUTPOST_UTILITY, u = this.utility;
      this.#prompt(`<kbd>E</kbd> — ${this.name} · ${U.tiers[u]}`, `${u >= 2 ? 'Workbench: craft ammo here · ' : ''}${u < 3 ? `upgrade for ${U.costs[u]} Materials` : 'fully upgraded'}`, 'interact');
      if (pressed) this.onMenu?.(this);
      return;
    }
    const n = this.hostiles();
    if (n > 0) { this.#prompt(`${this.name} — clear the area`, `${n} zombie${n === 1 ? '' : 's'} still within ${this.radius} m`, null); return; }
    if (this.game.resources.materials < this.cost) { this.#prompt(`Claim ${this.name}`, `Needs ${this.cost} Materials (you have ${this.game.resources.materials})`, null); return; }
    this.#prompt(`<kbd>E</kbd> — claim outpost (${this.cost} Materials)`, `+${this.foodPerDay} Food every dawn · blocks zombie spawns`, 'interact');
    if (pressed) this.claim();
  }

  /** v2.6.2.1: claim() only requires the clearing (radius, 22 m) empty, but the safe zone reaches safeRadius (≥ 30 m),
   *  so idle / investigating walkers in that ring can still be seen right after claiming. Send those to a point just
   *  outside the safe zone. Chasing / attacking ones, sleepers, bosses, calm raiders and other floors are left alone. */
  #shooLingerers() {
    const r = this.zone?.r ?? 0; if (!(r > 0) || !this.zombies?.sendTo) return;
    for (const z of this.zombies.zombies ?? []) {
      if (z.state !== 'Idle' && z.state !== 'Investigate') continue;
      if (z.pooled || z.calm || z.cfg?.boss || z.sleeper || !z.pos) continue;
      if (Math.abs(z.pos.y - this.center.y) > 4) continue;
      let dx = z.pos.x - this.center.x, dz = z.pos.z - this.center.z; const d = Math.hypot(dx, dz);
      if (d >= r) continue;
      if (d < 0.01) { dx = 1; dz = 0; } else { dx /= d; dz /= d; }
      this.zombies.sendTo(z, z.pos.clone().set(this.center.x + dx * (r + 6), z.pos.y, this.center.z + dz * (r + 6)), false);
    }
  }

  /** v2.6.2.1: show one of our prompts and remember it, so we only clear our own later */
  #prompt(main, sub = '', kind = undefined) {
    this.hud.prompt(main, sub, kind);
    this._prompted = true; this._promptKind = this.hud.promptKind; this._promptMain = this.hud.el.promptMain.innerHTML;
  }
  #clearOwnPrompt() {
    if (this._prompted && this.hud.promptKind === this._promptKind && this.hud.el.promptMain.innerHTML === this._promptMain) this.hud.prompt(null);
    this._prompted = false;
  }

  /** v2.9.3 (B4): stationed survivors – each one widens the safe zone by 10 m */
  setGarrison(n) { this.garrison = Math.max(0, n | 0); if (this.zone) this.zone.r = this.safeRadius + OUTPOST_UTILITY.safe[this.utility] + 10 * this.garrison; }
  /** v2.9.3: a raid did damage – one utility tier lost (its bench / mast come down with it) */
  damage() {
    if (!this.claimed || this.utility <= 0) return false;
    this.#setUtility(this.utility - 1);
    if (this.utility < 3 && this.mast) { this.scene?.remove(this.mast); this.mast = null; this.mastLight = null; }
    if (this.utility < 2 && this.bench) { this.scene?.remove(this.bench); this.bench = null; }
    return true;
  }
  /** v2.9.3: the outpost fell to a raid – the claim, its safe zone, the dawn food, the flag, lantern and upgrades go */
  unclaim() {
    if (!this.claimed) return false;
    this.claimed = false; this.garrison = 0; this.assigned = [];
    const i = this.zombies?.safeZones?.indexOf(this.zone); if (i >= 0) this.zombies.safeZones.splice(i, 1);
    this.zone = null;
    if (this.base) this.base.bonusFood = Math.max(0, (this.base.bonusFood ?? 0) - this.foodPerDay);
    for (const k of ['flag', 'lamp', 'bulb', 'bench', 'mast']) { const o = this[k]; if (o) { this.scene?.remove(o); this[k] = null; } }
    this.flagGeo = null; this.mastLight = null; this.utility = 0;
    this.dispatchEvent(new CustomEvent('lost'));
    return true;
  }
  serialize() {
    const a = this.claimed && this.assigned.length ? { a: [...this.assigned] } : {};   // v2.9.3: who is stationed here (delta)
    return this.utility > 0 ? { claimed: this.claimed, u: this.utility, ...a } : { claimed: this.claimed, ...a };   // v2.5c: u only when built
  }
  restore(d) {
    if (d?.claimed) this.claim(true);
    if (this.claimed && d?.u) this.#setUtility(Number(d.u) || 0);   // older saves have no u → a bare shed
    this.assigned = this.claimed && Array.isArray(d?.a) ? d.a.filter((x) => typeof x === 'string') : [];   // v2.9.3
  }
}
