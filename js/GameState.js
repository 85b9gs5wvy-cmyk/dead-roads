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
  constructor(position, radius, { loudness = Math.min(1, radius / 30), source = 'unknown' } = {}) {
    this.position = position.clone();
    this.radius = radius;
    this.loudness = loudness;
    this.source = source;
    this.time = performance.now() / 1000;
  }
}

export class GameState extends EventTarget {
  constructor() {
    super();
    this.maxHealth = 100;
    this.resources = { food: 0, meds: 0, materials: 0 };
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
    const e = new NoiseEvent(position, radius, opts);
    if (e.loudness >= this.noise) { this.noise = Math.min(1, e.loudness); this.noiseSource = e.source; }
    this.dispatchEvent(new CustomEvent('noise', { detail: e }));
    return e;
  }

  damage(amount, from = null) {
    if (this.dead) return;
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
    this.resources.meds--; this.heal(35);
    this.dispatchEvent(new CustomEvent('resources', { detail: { type: 'meds', n: -1, resources: { ...this.resources } } }));
    return true;
  }

  update(dt) {
    this.noise = Math.max(0, this.noise - dt * 0.55);
  }
}
