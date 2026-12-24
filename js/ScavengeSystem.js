// ScavengeSystem.js – look at a supply crate and hold E to search it.
//   Hold E            : slow & silent, 4 s
//   Hold Shift + E    : fast, 1.5 s, 35 % chance of a loud crash -> NoiseEvent that makes zombies rush the crate
// Phase 3: crates can hold a heavy Rucksack (carry it home to the safehouse locker), and a crash can
//          trigger an immediate close-range ambush (onCrash hook -> ZombieManager.ambush).
import * as THREE from 'three';
import { lockedCrate, LOCK } from './TripCosts.js';   // v3.0.5: padlocked crates

const LOOT_TABLE = [
  { type: 'food', label: 'Food', weight: 40 },
  { type: 'meds', label: 'Meds', weight: 20 },
  { type: 'materials', label: 'Materials', weight: 30 },
  { type: 'fuel', label: 'Fuel', weight: 12 },        // Phase 4: for the pickup
  { type: 'ammo', label: 'Ammo', weight: 10 },        // Phase 5: 9mm rounds
];

// v1.2: shelves, coolers and cabinets inside buildings lean hard toward one kind of loot
const BIAS = {
  food: { food: 70, materials: 18, meds: 4, fuel: 0, ammo: 4 },
  materials: { food: 18, materials: 66, meds: 4, fuel: 4, ammo: 8 },
  meds: { food: 6, materials: 8, meds: 78, fuel: 0, ammo: 4 },
  mixed: { food: 42, materials: 40, meds: 8, fuel: 2, ammo: 8 },
  fuel: { food: 10, materials: 22, meds: 2, fuel: 60, ammo: 6 },   // v1.7: farm fuel cans, barn drums, tractors
};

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
    this.altCarrier = null;        // Phase 6: { name, canTake(), take(r) } – a follower with a free back
    this.occluded = null;          // v1.2: (eye, point) => true when a wall / closed door is in the way
    this._ePrev = false;
    this.containers = [];
    this.meshes = [];
    this._ray = new THREE.Raycaster();
    this._org = new THREE.Vector3(); this._dir = new THREE.Vector3();
    this.active = null; this.mode = null; this.progress = 0;
    for (const c of crates) this.add(c);
    if (weapon) weapon.busy = () => this.progress > 0;
  }

  /**
   * @param {object} [opts] { premium: true } – Phase 5 gas-station crates: fuel & ammo, bigger hauls
   *                        { bias: 'food'|'meds'|'materials'|'mixed', label } – v1.2 shelves / cabinets inside buildings
   */
  add(object, opts = {}) {
    const box = new THREE.Box3().setFromObject(object);
    const c = { object, searched: false, center: box.getCenter(new THREE.Vector3()), lid: object.getObjectByName('Lid'), rucksack: null, premium: !!opts.premium, bias: opts.bias ?? null, label: opts.label ?? null };
    c.id = this.containers.length;
    // primitives only in userData (Object3D.clone JSON-copies it); look the crate up by index
    object.traverse((o) => { if (o.isMesh) { o.userData.containerId = c.id; this.meshes.push(o); } });
    this.containers.push(c);
    return c;
  }

  /** v1.5.6: drop loot fixtures that belonged to a landmark which just streamed out. */
  forget(object) {
    if (!object) return;
    const ids = new Set();
    const take = (o) => { if (o?.userData?.containerId != null) ids.add(o.userData.containerId); };
    take(object);
    object.traverse?.(take);
    if (!ids.size) return;
    this.containers = this.containers.filter((c) => !ids.has(c.id));
    this.meshes = this.meshes.filter((m) => !ids.has(m.userData?.containerId));
    if (this.active && ids.has(this.active.id)) { this.active = null; this.progress = 0; this.hud?.progress?.(0); }
  }

  #target() {
    this.camera.getWorldPosition(this._org); this.camera.getWorldDirection(this._dir);
    this._ray.set(this._org, this._dir); this._ray.far = this.reach;
    const hit = this._ray.intersectObjects(this.meshes, false)[0];
    if (hit && this.occluded?.(this._org, hit.point)) return null;     // no looting through walls
    return hit ? this.containers[hit.object.userData.containerId] ?? null : null;
  }

  update(dt) {
    const k = this.controller.keys;
    const ok = this.controller.enabled && !this.game.dead && !(this.weapon?.swinging);
    const target = ok ? this.#target() : null;

    const holdingE = k.has('KeyE');
    const pressedE = holdingE && !this._ePrev; this._ePrev = holdingE;
    if (!target) {   // v2.6.2.1: only clear a prompt this system put up (door / outpost / sealed / vehicle prompts stay)
      this.#cancel();
      if (this._prompted && this.hud.promptKind === this._promptKind && this.hud.el.promptMain.innerHTML === this._promptMain) this.hud.prompt(null);
      this._prompted = false;
      return;
    }
    if (target.searched) {
      this.#cancel();
      if (target.rucksack) {   // a rucksack left behind because your hands were full
        const r = target.rucksack, label = `${r.label} rucksack ×${r.amount}`;
        const alt = this.game.rucksack && this.altCarrier?.canTake?.();   // Phase 6: your follower carries a second rucksack
        if (alt) { this.#prompt(`<kbd>E</kbd> — hand ${label} to ${this.altCarrier.name}`, 'Your follower carries a second rucksack', 'interact'); if (pressedE) this.#giveAlt(target); }
        else if (this.game.rucksack) this.#prompt(label, 'Hands full — drop your rucksack at the safehouse first');
        else { this.#prompt(`<kbd>E</kbd> — take ${label}`, 'Heavy: slows you down until deposited at the safehouse', 'interact'); if (pressedE) this.#takeRucksack(target); }
      } else this.#prompt('Empty', 'Already searched');
      return;
    }

    // v3.0.5: padlocked premium / armoury crates – pry the lock off with the crowbar first (loud)
    if (target.locked === undefined) target.locked = lockedCrate(target.center.x, target.center.z, target);
    if (target.locked) {
      if (!holdingE) { this.#cancel(); this.#prompt('<kbd>E</kbd> hold — pry the padlock off', 'Locked · the crowbar will do it, but it is loud', 'crate'); return; }
      if (this.active !== target || this.mode !== 'pry') { this.active = target; this.progress = 0; this.mode = 'pry'; this._pryNoise = 0; }
      this.controller.movementLocked = true;
      this.progress += (dt * (this.searchMul ?? 1)) / LOCK.pry;
      this.hud.progress(this.progress, true);
      this.#prompt('Prying the lock…', 'loud — anything close will hear it', 'crate');
      if ((this._pryNoise -= dt) <= 0) { this._pryNoise = 0.6; this.game.emitNoise?.(target.center, LOCK.noise, { loudness: 0.5, source: 'pry' }); this.onPry?.(); }
      if (this.progress >= 1) { target.locked = false; this.#cancel(); this.hud.toast('The padlock snaps off'); this.onPried?.(target); }
      return;
    }
    const shift = k.has('ShiftLeft') || k.has('ShiftRight');
    if (!holdingE) {
      this.#cancel();
      this.#prompt(`<kbd>E</kbd> hold — search ${target.label ?? 'quietly'}`, '<kbd>Shift</kbd>+<kbd>E</kbd> — fast search (noisy)', 'crate');
      return;
    }
    if (this.active !== target) { this.active = target; this.progress = 0; this.mode = shift ? 'fast' : 'slow'; }
    this.controller.movementLocked = true;           // stand still while rummaging
    const dur = this.mode === 'fast' ? this.fastTime : this.slowTime;
    this.progress += (dt * (this.searchMul ?? 1)) / dur;   // v2.9: × Wits (and quirks)
    this.hud.progress(this.progress, this.mode === 'fast');
    this.#prompt(this.mode === 'fast' ? 'Searching fast…' : 'Searching quietly…', this.mode === 'fast' ? 'careful — you might knock something over' : 'release E to stop', 'crate');
    if (this.progress >= 1) this.#complete(target, this.mode);
  }

  /** v2.6.2.1: show one of our prompts and remember it, so we only clear our own later */
  #prompt(main, sub = '', kind = undefined) {
    this.hud.prompt(main, sub, kind);
    this._prompted = true; this._promptKind = this.hud.promptKind; this._promptMain = this.hud.el.promptMain.innerHTML;
  }

  #cancel() {
    if (this.progress > 0 || this.active) this.hud.progress(0);
    this.active = null; this.mode = null; this.progress = 0;
    this.controller.movementLocked = false;
  }

  #complete(c, mode) {
    c.searched = true;
    this.onSearched?.(c);   // v1.8: QuestSystem watches for its marked crate
    this.#cancel();
    if (c.bias === 'armory') return this.#armory(c, mode);   // v1.5: precinct armory / evidence lockers
    // loot: 1-3 rolls; fast search grabs a bit less
    const rolls = 1 + Math.floor(Math.random() * (mode === 'fast' ? 2 : 3)) + (c.premium || c.bias ? 1 : 0);
    const found = {};
    for (let i = 0; i < rolls; i++) {
      const pick = this.#roll(c.premium, c.bias);
      const n = pick.type === 'meds' ? 1 : pick.type === 'ammo' ? 4 + Math.floor(Math.random() * 6) : 1 + Math.floor(Math.random() * 2);
      found[pick.type] = (found[pick.type] ?? 0) + n;
    }
    for (const [type, n] of Object.entries(found)) {
      this.game.addResource(type, n);
      this.hud.toast(`+${n} ${LOOT_TABLE.find((l) => l.type === type).label}`);
    }
    // Phase 7: gear – the shotgun waits in a premium (gas station) crate, throwables turn up anywhere
    const inv = this.game.inventory;
    // v2.1: the arsenal – premium crates sometimes hold a gun (rarer ones from the yard / farms), ordinary crates rarely
    if (this.arsenal) {
      const g = this.arsenal.lootRoll({ chance: c.premium ? 0.38 : 0.05, boost: c.premium ? 0.5 : 0 });
      if (g) { this.hud.toast(`Found a ${g.name.toUpperCase()} — press 4 (or Swap) · ${g.cost} Ammo a round`); this.onLoot?.('arsenal'); }
    }
    if (inv && c.premium && !inv.shotgun && (Math.random() < 0.5 || this.containers.filter((x) => x.premium && !x.searched).length === 0)) {
      this.game.addItem('shotgun', 1); this.hud.toast('Found a 12-gauge PUMP SHOTGUN — press 3 (or Swap)'); this.onLoot?.('shotgun');
    }
    if (inv && Math.random() < (c.premium ? 0.55 : 0.22)) {
      const t = Math.random() < 0.55 ? 'molotov' : 'firecracker', n = this.game.addItem(t, 1);
      if (n) this.hud.toast(`+1 ${t === 'molotov' ? 'Molotov Cocktail' : 'Firecrackers'} (G to throw)`);
    }
    // pop the lid open so searched crates read at a glance
    if (c.lid) { c.lid.rotation.x = -0.55; c.lid.position.set(0, 0.12, -0.02); }
    this.onLoot?.('items');

    // Phase 3: a heavy rucksack of one resource type
    if (Math.random() < (c.premium ? 0.75 : c.bias ? 0.45 : this.rucksackChance)) {
      const pick = this.#roll(c.premium, c.bias);
      const small = pick.type === 'meds' || pick.type === 'fuel';
      const amount = pick.type === 'ammo' ? 18 + Math.floor(Math.random() * 13) : small ? 3 + Math.floor(Math.random() * 2) : 5 + Math.floor(Math.random() * 4);
      c.rucksack = { type: pick.type, label: pick.label, amount: c.premium && pick.type === 'fuel' ? amount + 2 : amount };
      if (!this.game.rucksack) this.#takeRucksack(c);
      else if (this.altCarrier?.canTake?.()) this.#giveAlt(c);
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

  #giveAlt(c) {
    const r = c.rucksack; c.rucksack = null;
    this.altCarrier.take({ type: r.type, label: r.label, amount: r.amount });
    this.hud.toast(`${this.altCarrier.name} shoulders the ${r.label} rucksack ×${r.amount}`);
    this.onLoot?.('rucksack');
  }

  #takeRucksack(c) {
    const r = c.rucksack; c.rucksack = null;
    this.game.setRucksack({ type: r.type, label: r.label, amount: r.amount });
    this.hud.toast(`Picked up ${r.label} rucksack ×${r.amount} — get it home`);
    this.onLoot?.('rucksack');
  }

  /** Phase 4 save/load: [{s: searched(0|1), r: rucksack|null}] in container order */
  /** v1.5: police armory – 9mm rounds, 12-gauge shells (3 Ammo each), guaranteed throwables, maybe the shotgun */
  #armory(c, mode) {
    const fast = mode === 'fast';
    const rounds = (fast ? 10 : 14) + Math.floor(Math.random() * 12);
    const shells = 3 + Math.floor(Math.random() * (fast ? 3 : 5));
    this.game.addResource('ammo', rounds + shells * 3);
    this.hud.toast(`+${rounds} 9mm rounds`);
    this.hud.toast(`+${shells} shotgun shells (${shells * 3} Ammo)`);
    const inv = this.game.inventory;
    if (inv) {
      const n = 1 + (Math.random() < (fast ? 0.3 : 0.6) ? 1 : 0);
      for (let i = 0; i < n; i++) {
        const t = Math.random() < 0.5 ? 'molotov' : 'firecracker';
        if (this.game.addItem(t, 1)) this.hud.toast(`+1 ${t === 'molotov' ? 'Molotov Cocktail' : 'Firecrackers'} (G to throw)`);
      }
      { const g = this.arsenal?.lootRoll({ chance: 0.7, boost: 1.4 }); if (g) this.hud.toast(`The armoury rack: a ${g.name.toUpperCase()} — press 4`); }   // v2.1
      if (!inv.shotgun && Math.random() < 0.5) { this.game.addItem('shotgun', 1); this.hud.toast('Found a 12-gauge PUMP SHOTGUN — press 3 (or Swap)'); this.onLoot?.('shotgun'); }
    }
    this.onLoot?.('items');
    if (Math.random() < 0.55) {
      c.rucksack = { type: 'ammo', label: 'Ammo', amount: 20 + Math.floor(Math.random() * 14) };
      if (!this.game.rucksack) this.#takeRucksack(c);
      else if (this.altCarrier?.canTake?.()) this.#giveAlt(c);
      else this.hud.toast('Found an Ammo rucksack — hands full, come back for it');
    }
    if (fast && Math.random() < this.crashChance) this.game.emitNoise(c.center, this.crashRadius, { loudness: 1, source: 'crash' });
  }

  // ---- v1.7 keyed containers: streamed landmarks / the countryside come and go, so they are saved by name, not index
  /** register (or re-attach after a reload) a container under a stable key; returns the container */
  addKeyed(key, object, opts = {}) {
    this.keyed ??= new Map();
    let c = this.keyed.get(key);
    if (!c) {
      c = this.add(object, opts); c.key = key; this.keyed.set(key, c);
      const p = this._pendingKeyed?.[key];
      if (p) { c.searched = !!p.s; c.rucksack = p.r ?? null; delete this._pendingKeyed[key]; }
    } else {
      this.#unbind(c);
      c.object = object; c.detached = false; c.lid = object.getObjectByName('Lid');
      c.center = new THREE.Box3().setFromObject(object).getCenter(new THREE.Vector3());
      object.traverse((o) => { if (o.isMesh) { o.userData.containerId = c.id; this.meshes.push(o); } });
    }
    if (c.searched && c.lid) { c.lid.rotation.x = -0.55; c.lid.position.set(0, 0.12, -0.02); }
    return c;
  }
  /** a streamed landmark left: forget its meshes (the searched state stays) */
  detachKeyed(prefix) { for (const [k, c] of this.keyed ?? []) if (k.startsWith(prefix) && !c.detached) { this.#unbind(c); c.detached = true; } }
  #unbind(c) { const mine = new Set(); c.object?.traverse((o) => { if (o.isMesh) mine.add(o); }); this.meshes = this.meshes.filter((m) => !mine.has(m)); }
  serializeKeyed() {
    const out = { ...(this._pendingKeyed ?? {}) };
    for (const [k, c] of this.keyed ?? []) if (c.searched || c.rucksack) out[k] = { s: c.searched ? 1 : 0, r: c.rucksack ?? null };
    return out;
  }
  restoreKeyed(d) {
    this._pendingKeyed = {};
    for (const [k, v] of Object.entries(d ?? {})) {
      const c = this.keyed?.get(k);
      if (c) { c.searched = !!v.s; c.rucksack = v.r ?? null; if (c.searched && c.lid) { c.lid.rotation.x = -0.55; c.lid.position.set(0, 0.12, -0.02); } }
      else this._pendingKeyed[k] = { s: v.s ? 1 : 0, r: v.r ?? null };
    }
  }

  /** index-based (v1.0–v1.6 containers registered at boot); keyed ones go through serializeKeyed */
  // v2.5: delta-only – { d: 1, n: <how many index-based containers>, c: { <index>: [searched 0|1, rucksack|null] } } with
  // only the touched ones (a fresh county used to write ~120 "{s:0,r:null}" entries every autosave). restore() still
  // reads the old full array, so saves from v1.0–v2.4 load unchanged.
  serialize() {
    const plain = this.containers.filter((c) => !c.key), c = {};
    plain.forEach((k, i) => { if (k.searched || k.rucksack) c[i] = [k.searched ? 1 : 0, k.rucksack ?? null]; });
    return { d: 1, n: plain.length, c };
  }
  restore(list = []) {
    const plain = this.containers.filter((c) => !c.key);   // v1.7: keyed containers are restored by name
    if (list && !Array.isArray(list) && list.d === 1) list = Object.entries(list.c ?? {}).reduce((a, [i, v]) => { a[+i] = { s: v?.[0] ? 1 : 0, r: v?.[1] ?? null }; return a; }, []);
    if (!Array.isArray(list)) return;
    list.forEach((d, i) => {
      const c = plain[i]; if (!c || !d) return;
      c.searched = !!d.s; c.rucksack = d.r ?? null;
      if (c.searched && c.lid) { c.lid.rotation.x = -0.55; c.lid.position.set(0, 0.12, -0.02); }
    });
  }

  #roll(premium = false, bias = null) {
    const table = premium ? LOOT_TABLE.map((l) => ({ ...l, weight: l.type === 'fuel' || l.type === 'ammo' ? 45 : 5 }))
      : bias ? LOOT_TABLE.map((l) => ({ ...l, weight: (BIAS[bias] ?? BIAS.mixed)[l.type] ?? 0 })) : LOOT_TABLE;
    const total = table.reduce((s, l) => s + l.weight, 0);
    let r = Math.random() * total;
    for (const l of table) { if ((r -= l.weight) < 0) return l; }
    return table[0];
  }
}
