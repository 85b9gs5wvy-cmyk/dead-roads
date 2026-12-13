// ScavengeSystem.js – look at a supply crate and hold E to search it.
//   Hold E            : slow & silent, 4 s
//   Hold Shift + E    : fast, 1.5 s, 35 % chance of a loud crash -> NoiseEvent that makes zombies rush the crate
import * as THREE from 'three';

const LOOT_TABLE = [
  { type: 'food', label: 'Food', weight: 45 },
  { type: 'meds', label: 'Meds', weight: 22 },
  { type: 'materials', label: 'Materials', weight: 33 },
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
    const c = { object, searched: false, center: box.getCenter(new THREE.Vector3()), lid: object.getObjectByName('Lid') };
    object.traverse((o) => { if (o.isMesh) { o.userData.container = c; this.meshes.push(o); } });
    this.containers.push(c);
    return c;
  }

  #target() {
    this.camera.getWorldPosition(this._org); this.camera.getWorldDirection(this._dir);
    this._ray.set(this._org, this._dir); this._ray.far = this.reach;
    const hit = this._ray.intersectObjects(this.meshes, false)[0];
    return hit ? hit.object.userData.container : null;
  }

  update(dt) {
    const k = this.controller.keys;
    const ok = this.controller.enabled && !this.game.dead && !(this.weapon?.swinging);
    const target = ok ? this.#target() : null;

    if (!target) { this.#cancel(); this.hud.prompt(null); return; }
    if (target.searched) { this.#cancel(); this.hud.prompt('Empty', 'Already searched'); return; }

    const holdingE = k.has('KeyE');
    const shift = k.has('ShiftLeft') || k.has('ShiftRight');
    if (!holdingE) {
      this.#cancel();
      this.hud.prompt('<kbd>E</kbd> hold — search quietly', '<kbd>Shift</kbd>+<kbd>E</kbd> — fast search (noisy)');
      return;
    }
    if (this.active !== target) { this.active = target; this.progress = 0; this.mode = shift ? 'fast' : 'slow'; }
    this.controller.movementLocked = true;           // stand still while rummaging
    const dur = this.mode === 'fast' ? this.fastTime : this.slowTime;
    this.progress += dt / dur;
    this.hud.progress(this.progress, this.mode === 'fast');
    this.hud.prompt(this.mode === 'fast' ? 'Searching fast…' : 'Searching quietly…', this.mode === 'fast' ? 'careful — you might knock something over' : 'release E to stop');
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

    if (mode === 'fast' && Math.random() < this.crashChance) {
      this.game.emitNoise(c.center, this.crashRadius, { loudness: 1, source: 'crash' });
      this.hud.toast('CRASH! That was loud…', true);
      this.weapon?.addShake(0.6);
    }
  }

  #roll() {
    const total = LOOT_TABLE.reduce((s, l) => s + l.weight, 0);
    let r = Math.random() * total;
    for (const l of LOOT_TABLE) { if ((r -= l.weight) < 0) return l; }
    return LOOT_TABLE[0];
  }
}
