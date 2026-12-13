// ScavengeSystem.js – look at a supply crate and hold E to search it.
//   Hold E            : slow & silent, 4 s
//   Hold Shift + E    : fast, 1.5 s, 35 % chance of a loud crash -> NoiseEvent that makes zombies rush the crate
// Phase 3: crates can hold a heavy Rucksack (carry it home to the safehouse locker), and a crash can
//          trigger an immediate close-range ambush (onCrash hook -> ZombieManager.ambush).
import * as THREE from 'three';

const LOOT_TABLE = [
  { type: 'food', label: 'Food', weight: 40 },
  { type: 'meds', label: 'Meds', weight: 20 },
  { type: 'materials', label: 'Materials', weight: 30 },
  { type: 'fuel', label: 'Fuel', weight: 12 },        // Phase 4: for the pickup
];

export class ScavengeSystem {
  /**
   * @param {object} o
   * @param {THREE.Camera} o.camera
   * @param {FirstPersonController} o.controller
   * @param {GameState} o.game
   * @param {HUD} o.hud
   * @param {THREE.Object3D[]} o.crates
   * @param {WeaponSystem} [o.weapon]   for screen shake + blocking swings while searching
   */
  constructor({ camera, controller, game, hud, crates, weapon = null }) {
    Object.assign(this, { camera, controller, game, hud, weapon });
    this.reach = 2.6;
    this.slowTime = 4.0;
    this.fastTime = 1.5;
    this.crashChance = 0.35;
    this.crashRadius = 32;
    this.rucksackChance = 0.4;     // Phase 3
    this.ambushChance = 0.55;      // Phase 3: chance a crash also springs an ambush
    this.onCrash = null;           // (container, ambush:boolean) => void
    this.onLoot = null;            // (kind) => void   – audio hooks
    this._ePrev = false;
    this.containers = [];
    this.meshes = [];
    this._ray = new THREE.Raycaster();
    this._org = new THREE.Vector3(); this._dir = new THREE.Vector3();
    this.active = null; this.mode = null; this.progress = 0;
    for (const c of crates) this.add(c);
    if (weapon) weapon.busy = () => this.progress > 0;
  }

  add(object) {
    const box = new THREE.Box3().setFromObject(object);
    const c = { object, searched: false, center: box.getCenter(new THREE.Vector3()), lid: object.getObjectByName('Lid'), rucksack: null };
    c.id = this.containers.length;
    // primitives only in userData (Object3D.clone JSON-copies it); look the crate up by index
    object.traverse((o) => { if (o.isMesh) { o.userData.containerId = c.id; this.meshes.push(o); } });
    this.containers.push(c);
    return c;
  }

  #target() {
    this.camera.getWorldPosition(this._org); this.camera.getWorldDirection(this._dir);
    this._ray.set(this._org, this._dir); this._ray.far = this.reach;
    const hit = this._ray.intersectObjects(this.meshes, false)[0];
    return hit ? this.containers[hit.object.userData.containerId] ?? null : null;
  }

  update(dt) {
    const k = this.controller.keys;
    const ok = this.controller.enabled && !this.game.dead && !(this.weapon?.swinging);
    const target = ok ? this.#target() : null;

    const holdingE = k.has('KeyE');
    const pressedE = holdingE && !this._ePrev; this._ePrev = holdingE;
    if (!target) { this.#cancel(); this.hud.prompt(null); return; }
    if (target.searched) {
      this.#cancel();
      if (target.rucksack) {   // a rucksack left behind because your hands were full
        const r = target.rucksack, label = `${r.label} rucksack ×${r.amount}`;
        if (this.game.rucksack) this.hud.prompt(label, 'Hands full — drop your rucksack at the safehouse first');
        else { this.hud.prompt(`<kbd>E</kbd> — take ${label}`, 'Heavy: slows you down until deposited at the safehouse', 'interact'); if (pressedE) this.#takeRucksack(target); }
      } else this.hud.prompt('Empty', 'Already searched');
      return;
    }

    const shift = k.has('ShiftLeft') || k.has('ShiftRight');
    if (!holdingE) {
      this.#cancel();
      this.hud.prompt('<kbd>E</kbd> hold — search quietly', '<kbd>Shift</kbd>+<kbd>E</kbd> — fast search (noisy)', 'crate');
      return;
    }
    if (this.active !== target) { this.active = target; this.progress = 0; this.mode = shift ? 'fast' : 'slow'; }
    this.controller.movementLocked = true;           // stand still while rummaging
    const dur = this.mode === 'fast' ? this.fastTime : this.slowTime;
    this.progress += dt / dur;
    this.hud.progress(this.progress, this.mode === 'fast');
    this.hud.prompt(this.mode === 'fast' ? 'Searching fast…' : 'Searching quietly…', this.mode === 'fast' ? 'careful — you might knock something over' : 'release E to stop', 'crate');
    if (this.progress >= 1) this.#complete(target, this.mode);
  }

  #cancel() {
    if (this.progress > 0 || this.active) this.hud.progress(0);
    this.active = null; this.mode = null; this.progress = 0;
    this.controller.movementLocked = false;
  }

  #complete(c, mode) {
    c.searched = true;
    this.#cancel();
    // loot: 1-3 rolls; fast search grabs a bit less
    const rolls = 1 + Math.floor(Math.random() * (mode === 'fast' ? 2 : 3));
    const found = {};
    for (let i = 0; i < rolls; i++) {
      const pick = this.#roll();
      const n = pick.type === 'meds' ? 1 : 1 + Math.floor(Math.random() * 2);
      found[pick.type] = (found[pick.type] ?? 0) + n;
    }
    for (const [type, n] of Object.entries(found)) {
      this.game.addResource(type, n);
      this.hud.toast(`+${n} ${LOOT_TABLE.find((l) => l.type === type).label}`);
    }
    // pop the lid open so searched crates read at a glance
    if (c.lid) { c.lid.rotation.x = -0.55; c.lid.position.set(0, 0.12, -0.02); }
    this.onLoot?.('items');

    // Phase 3: a heavy rucksack of one resource type
    if (Math.random() < this.rucksackChance) {
      const pick = this.#roll();
      const small = pick.type === 'meds' || pick.type === 'fuel';
      c.rucksack = { type: pick.type, label: pick.label, amount: small ? 3 + Math.floor(Math.random() * 2) : 5 + Math.floor(Math.random() * 4) };
      if (!this.game.rucksack) this.#takeRucksack(c);
      else this.hud.toast(`Found a ${pick.label} rucksack — hands full, come back for it`);
    }

    if (mode === 'fast' && Math.random() < this.crashChance) {
      this.game.emitNoise(c.center, this.crashRadius, { loudness: 1, source: 'crash' });
      this.hud.toast('CRASH! That was loud…', true);
      this.weapon?.addShake(0.6);
      const ambush = Math.random() < this.ambushChance;
      this.onCrash?.(c, ambush);
    }
  }

  #takeRucksack(c) {
    const r = c.rucksack; c.rucksack = null;
    this.game.setRucksack({ type: r.type, label: r.label, amount: r.amount });
    this.hud.toast(`Picked up ${r.label} rucksack ×${r.amount} — get it home`);
    this.onLoot?.('rucksack');
  }

  /** Phase 4 save/load: [{s: searched(0|1), r: rucksack|null}] in container order */
  serialize() { return this.containers.map((c) => ({ s: c.searched ? 1 : 0, r: c.rucksack })); }
  restore(list = []) {
    list.forEach((d, i) => {
      const c = this.containers[i]; if (!c || !d) return;
      c.searched = !!d.s; c.rucksack = d.r ?? null;
      if (c.searched && c.lid) { c.lid.rotation.x = -0.55; c.lid.position.set(0, 0.12, -0.02); }
    });
  }

  #roll() {
    const total = LOOT_TABLE.reduce((s, l) => s + l.weight, 0);
    let r = Math.random() * total;
    for (const l of LOOT_TABLE) { if ((r -= l.weight) < 0) return l; }
    return LOOT_TABLE[0];
  }
}
