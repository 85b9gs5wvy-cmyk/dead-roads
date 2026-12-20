// CommunityManager.js – State of Decay–style roster of 3 survivors with traits, dual-cap stats and permadeath.
//
//   Health cap  = 100 − Trauma   (Trauma builds from damage taken, heals at base / Infirmary)
//   Stamina cap = base − Fatigue (Fatigue builds over time in the field + sprinting, recovers at base / Sleeping Area)
//
// Events: 'switched' (detail = survivor), 'kia' (detail = survivor), 'gameover', 'recruited' (detail = survivor)
// Phase 6 statuses: 'active' (you) · 'base' (resting / on guard) · 'follower' (out with you) · 'kia'

export const TRAITS = {
  Mechanic: { desc: 'Workshop repairs twice as fast · crowbar wears 50% slower · +10% melee damage', damage: 1.1, wear: 0.5, repair: 2 },
  Medic:    { desc: 'Meds heal 60% more · recovers Trauma twice as fast at base', heal: 1.6, traumaRecovery: 2 },
  Runner:   { desc: '+20% max stamina · sprinting drains 25% less · moves a little faster', staminaBase: 120, drain: 0.75, speed: 1.06 },
};

const ROSTER = [
  { id: 'marcus', name: 'Marcus Reyes', trait: 'Mechanic', bio: 'Ran the tow yard out on Route 9.' },
  { id: 'lena',   name: 'Dr. Lena Park', trait: 'Medic',    bio: 'ER resident at Harlow General, until there was no ER.' },
  { id: 'jesse',  name: 'Jesse Cole',    trait: 'Runner',   bio: 'Cross-country coach. Still faster than most of them.' },
];

export const MAX_COMMUNITY = 8;   // Phase 6: living members (radio recruits included)
const CAP_FLOOR = 40;          // caps never drop below this
const MAX_TRAUMA = 60, MAX_FATIGUE = 60;

export class CommunityManager extends EventTarget {
  constructor({ game, controller, weapon = null }) {
    super();
    Object.assign(this, { game, controller, weapon });
    this.survivors = ROSTER.map((r) => ({ ...r, health: 100, stamina: 100, trauma: 0, fatigue: 0, status: 'base', kills: 0, diedDay: null }));
    this.activeIndex = 0;
    this.survivors[0].status = 'active';
    game.addEventListener('damaged', (e) => this.#onDamaged(e.detail.amount));
    this.applyActive();
  }

  get active() { return this.survivors[this.activeIndex]; }
  get living() { return this.survivors.filter((s) => s.status !== 'kia'); }
  /** v2.5c Step 2: hands for a build or the garden – you plus everyone resting at home (followers are out with you) */
  workforce() { return this.survivors.filter((s) => s.status === 'active' || s.status === 'base').length; }
  /** v2.5c: who is at home to do a job (names, for the menus) */
  crewNames() { return this.survivors.filter((s) => s.status === 'active' || s.status === 'base').map((s) => s.name.split(' ')[0]); }
  traitOf(s = this.active) { return TRAITS[s.trait] ?? {}; }
  staminaBase(s) { return this.traitOf(s).staminaBase ?? 100; }
  maxHealth(s) { return Math.max(CAP_FLOOR, 100 - s.trauma); }
  maxStamina(s) { return Math.max(CAP_FLOOR, this.staminaBase(s) - s.fatigue); }

  /** multipliers for movement / combat that come from the active survivor's trait */
  mods() {
    const t = this.traitOf();
    return { damage: t.damage ?? 1, drain: t.drain ?? 1, speed: t.speed ?? 1, wear: t.wear ?? 1, repair: t.repair ?? 1 };
  }

  /** v2.5: clamp every survivor to their caps (after a save is loaded or the roster changes). */
  clampAll() {
    for (const s of this.survivors) {
      if (s.status === 'kia') continue;
      s.trauma = Math.max(0, Math.min(MAX_TRAUMA, Number(s.trauma) || 0)); s.fatigue = Math.max(0, Math.min(MAX_FATIGUE, Number(s.fatigue) || 0));
      s.health = Math.max(1, Math.min(this.maxHealth(s), Number(s.health) || this.maxHealth(s)));
      s.stamina = Math.max(0, Math.min(this.maxStamina(s), Number(s.stamina) || 0));
    }
  }

  /** Push the active survivor's stats into GameState / controller / weapon. */
  applyActive() {
    const a = this.active, g = this.game, c = this.controller, t = this.traitOf(a);
    g.setMaxHealth(this.maxHealth(a));
    g.health = Math.min(a.health, g.maxHealth);
    c.staminaBase = this.staminaBase(a);
    c.maxStamina = this.maxStamina(a);
    c.stamina = Math.min(a.stamina, c.maxStamina);
    c.exhausted = false;
    g.healMul = t.heal ?? 1;
    if (this.weapon) this.weapon.wearPerHit = 1.6 * (t.wear ?? 1);
  }

  /**
   * @param {number} dt
   * @param {object} o
   * @param {boolean} o.atBase     active survivor is inside the safehouse perimeter
   * @param {{sleeping:number, infirmary:number}} o.levels  facility levels
   */
  update(dt, { atBase = false, levels = { sleeping: 0, infirmary: 0 } } = {}) {
    const a = this.active, g = this.game, c = this.controller;
    if (a.status === 'active' && !g.dead) {
      a.health = g.health; a.stamina = c.stamina;
      // fatigue builds while out in the field; sprinting is exhausting
      const gain = (atBase ? 0.25 : 1) * (dt / 30) + (c.sprinting ? dt / 9 : 0);
      a.fatigue = Math.min(MAX_FATIGUE, a.fatigue + gain);
      // caps follow trauma / fatigue
      g.setMaxHealth(this.maxHealth(a));
      a.health = g.health;   // v2.5: re-read after the cap moved, so the roster never shows 97/96
      c.maxStamina = this.maxStamina(a);
      if (c.stamina > c.maxStamina) c.stamina = c.maxStamina;
    }
    // v2.5: nobody holds more health than their Trauma cap allows (old saves, perks, radio recruits)
    for (const s of this.survivors) if (s.status !== 'kia' && s.health > this.maxHealth(s)) s.health = this.maxHealth(s);
    // everyone resting at base recovers
    for (const s of this.survivors) {
      if (s.status === 'follower') { s.fatigue = Math.min(MAX_FATIGUE, s.fatigue + dt / 40); continue; }   // Phase 6: out in the field too
      if (s.status !== 'base') continue;
      const t = this.traitOf(s);
      s.fatigue = Math.max(0, s.fatigue - (dt / 12) * (1 + 0.75 * levels.sleeping));
      s.trauma = Math.max(0, s.trauma - (dt / 35) * (1 + levels.infirmary) * (t.traumaRecovery ?? 1));
      s.health = Math.min(this.maxHealth(s), s.health + dt * (0.5 + 0.5 * levels.infirmary));
      s.stamina = this.maxStamina(s);
    }
  }

  #onDamaged(amount) {
    const a = this.active;
    a.trauma = Math.min(MAX_TRAUMA, a.trauma + amount * 0.3);
  }

  canSwitch(i) {
    const s = this.survivors[i];
    if (!s || i === this.activeIndex || s.status === 'kia') return { ok: false, why: '' };
    if (s.status === 'follower') return { ok: false, why: 'Send them home first' };
    if (this.game.rucksack) return { ok: false, why: 'Deposit your rucksack first' };
    return { ok: true };
  }

  /** Swap control. The previous survivor goes home to rest. */
  switchTo(i, { force = false } = {}) {
    if (!force && !this.canSwitch(i).ok) return false;
    const prev = this.active;
    if (prev.status === 'active') { prev.health = this.game.health; prev.stamina = this.controller.stamina; prev.status = 'base'; }
    this.activeIndex = i;
    this.survivors[i].status = 'active';
    this.applyActive();
    this.dispatchEvent(new CustomEvent('switched', { detail: this.survivors[i] }));
    return true;
  }

  /** Permadeath: mark the active survivor KIA. Returns the survivors still alive. */
  markKIA(day) {
    const a = this.active;
    a.status = 'kia'; a.health = 0; a.diedDay = day;
    this.dispatchEvent(new CustomEvent('kia', { detail: a }));
    const left = this.living;
    if (!left.length) this.dispatchEvent(new CustomEvent('gameover'));
    return left;
  }

  addKill() { this.active.kills++; }

  // ---- Phase 6 -------------------------------------------------------------------------
  /** Radio recruit joins the community (rests at base). Returns the survivor, or null if there is no room. */
  addSurvivor({ name, trait, bio }) {
    if (this.living.length >= MAX_COMMUNITY) return null;
    const s = { id: `r${Date.now().toString(36)}${Math.floor(Math.random() * 1e4)}`, name, trait: TRAITS[trait] ? trait : 'Runner', bio,
      health: 100, stamina: 100, trauma: 0, fatigue: 10, status: 'base', kills: 0, diedDay: null, recruited: true };
    this.survivors.push(s);
    this.dispatchEvent(new CustomEvent('recruited', { detail: s }));
    return s;
  }

  /** Permadeath for someone who is not the active survivor (a follower or a guard). */
  markDead(s, day) {
    if (!s || s.status === 'kia') return;
    if (s === this.active) { this.markKIA(day); return; }
    s.status = 'kia'; s.health = 0; s.diedDay = day;
    this.dispatchEvent(new CustomEvent('kia', { detail: s }));
    if (!this.living.length) this.dispatchEvent(new CustomEvent('gameover'));
  }
}
