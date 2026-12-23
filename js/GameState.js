// GameState.js – player health, resources and the noise-event bus shared by all Phase 2 systems.
//
//   game.emitNoise(position, radius, { loudness, source })  -> every listener gets a NoiseEvent
//   game.addEventListener('noise' | 'damaged' | 'died' | 'healed' | 'resources', e => e.detail)

export class NoiseEvent {
  /**
   * @param {THREE.Vector3} position world position of the sound
   * @param {number} radius      metres – zombies inside this radius hear it
   * @param {object} [opts]
   * @param {number} [opts.loudness] 0..1, drives HUD meter and whether zombies "rush" (>= 0.7)
   * @param {string} [opts.source]   'footsteps' | 'crash' | 'melee' | 'impact' ...
   */
  constructor(position, radius, { loudness = Math.min(1, radius / 30), source = 'unknown', wake = undefined, floors = false } = {}) {
    this.position = position.clone();
    this.radius = radius;
    this.floors = floors; // v1.4: muffled by floors (vertical distance counts 8×)
    this.wake = wake;   // v1.4: sleepers within this distance wake (elevator ding) – default ZombieManager.sleeperNoiseDist
    this.loudness = loudness;
    this.source = source;
    this.time = performance.now() / 1000;
  }
}

export class GameState extends EventTarget {
  constructor() {
    super();
    this.maxHealth = 100;          // Phase 3: lowered by the active survivor's Trauma (CommunityManager)
    this.resources = { food: 0, meds: 0, materials: 0, fuel: 0, ammo: 0 };   // community stockpile (fuel: P4, ammo: P5)
    // Phase 5: dev / cheat toggles (session only, never saved)
    this.cheats = { god: false, infStamina: false, ghost: false, infAmmo: false };
    this.noiseMul = 1;             // Phase 5: heavy rain masks sound a little
    // Phase 3
    this.rucksack = null;          // { type, amount } while carrying a heavy rucksack
    this.weaponDurability = 100;   // crowbar condition, repaired by the Workshop
    this.day = 1;
    this.healMul = 1;              // Medic trait boosts meds
    // Phase 7: carried gear (not part of the community stockpile)
    this.inventory = { shotgun: false, molotov: 0, firecracker: 0, toolkit: 0, samples: 0, cure: 0 };   // v2.9.5: Plague Heart samples + Plague Cures
    this.reset();
  }

  reset() {
    this.health = this.maxHealth;
    this.dead = false;
    this.noise = 0;          // 0..1, decays – drives the HUD noise meter
    this.noiseSource = '';
    this.lastDamage = -99;
  }

  emitNoise(position, radius, opts = {}) {
    const e = new NoiseEvent(position, radius * this.noiseMul, opts);
    if (e.loudness >= this.noise) { this.noise = Math.min(1, e.loudness); this.noiseSource = e.source; }
    this.dispatchEvent(new CustomEvent('noise', { detail: e }));
    return e;
  }

  damage(amount, from = null) {
    if (this.dead || this.cheats.god) return;   // Phase 5: God Mode
    this.health = Math.max(0, this.health - amount);
    this.lastDamage = performance.now() / 1000;
    this.dispatchEvent(new CustomEvent('damaged', { detail: { amount, from, health: this.health } }));
    if (this.health <= 0) { this.dead = true; this.dispatchEvent(new CustomEvent('died')); }
  }

  heal(amount) {
    if (this.dead) return;
    this.health = Math.min(this.maxHealth, this.health + amount);
    this.dispatchEvent(new CustomEvent('healed', { detail: { amount, health: this.health } }));
  }

  addResource(type, n = 1) {
    this.resources[type] = (this.resources[type] ?? 0) + n;
    this.dispatchEvent(new CustomEvent('resources', { detail: { type, n, resources: { ...this.resources } } }));
  }

  /** Spend one Meds to heal. Returns true if used. */
  useMeds() {
    if (this.dead || this.resources.meds <= 0 || this.health >= this.maxHealth) return false;
    this.resources.meds--; this.heal(35 * this.healMul);
    this.dispatchEvent(new CustomEvent('resources', { detail: { type: 'meds', n: -1, resources: { ...this.resources } } }));
    return true;
  }

  // ---- Phase 3 ----------------------------------------------------------------------
  setRucksack(r) {
    this.rucksack = r;
    this.dispatchEvent(new CustomEvent('rucksack', { detail: r }));
  }

  /** Phase 4: replace the whole stockpile (save/load) and refresh listeners. */
  setResources(r) {
    for (const k of Object.keys(this.resources)) {
      this.resources[k] = r?.[k] ?? 0;
      this.dispatchEvent(new CustomEvent('resources', { detail: { type: k, n: 0, resources: { ...this.resources } } }));
    }
  }

  // ---- Phase 7 ----------------------------------------------------------------------
  static ITEM_CAP = { molotov: 5, firecracker: 5, toolkit: 2 };
  /** add (or remove, n < 0) carried gear. Returns how many were actually added. */
  addItem(type, n = 1) {
    const inv = this.inventory;
    if (type === 'shotgun') { const had = inv.shotgun; inv.shotgun = n > 0; this.dispatchEvent(new CustomEvent('inventory', { detail: { type, n } })); return had ? 0 : 1; }
    const cap = GameState.ITEM_CAP[type] ?? 99, before = inv[type] ?? 0;
    inv[type] = Math.max(0, Math.min(cap, before + n));
    const d = inv[type] - before;
    if (d) this.dispatchEvent(new CustomEvent('inventory', { detail: { type, n: d } }));
    return d;
  }
  setInventory(d) { for (const k of Object.keys(this.inventory)) if (d && k in d) this.inventory[k] = k === 'shotgun' ? !!d[k] : Math.max(0, d[k] | 0); this.dispatchEvent(new CustomEvent('inventory', { detail: {} })); }

  /** Raise or lower the health cap (Trauma). Health never exceeds the cap. */
  setMaxHealth(v) {
    this.maxHealth = v;
    if (this.health > v) this.health = v;
  }

  update(dt) {
    this.noise = Math.max(0, this.noise - dt * 0.55);
  }
}
