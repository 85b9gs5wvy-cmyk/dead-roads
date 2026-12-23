// CommunityManager.js – State of Decay–style roster of 3 survivors with traits, dual-cap stats and permadeath.
//
//   Health cap  = 100 − Trauma   (Trauma builds from damage taken, heals at base / Infirmary)
//   Stamina cap = base − Fatigue (Fatigue builds over time in the field + sprinting, recovers at base / Sleeping Area)
//
// Events: 'switched' (detail = survivor), 'kia' (detail = survivor), 'gameover', 'recruited' (detail = survivor)
// Phase 6 statuses: 'active' (you) · 'base' (resting / on guard) · 'follower' (out with you) · 'kia'
// v2.9 (Phase B1): every survivor has skills + a quirk (Survivors.js); beds set how many can live here (bedsFn); a survivor
// who leaves at rock-bottom morale is 'kia' with left = true (gone for good, but not dead – no death banner).

import { ensureProfile, addXP, skillMods, communityLimit, CEILING, SKILLS, jobPower, JOBS } from './Survivors.js';


export const TRAITS = {
  Mechanic: { desc: 'Workshop repairs twice as fast · crowbar wears 50% slower · +10% melee damage', damage: 1.1, wear: 0.5, repair: 2 },
  Medic:    { desc: 'Meds heal 60% more · recovers Trauma twice as fast at base', heal: 1.6, traumaRecovery: 2 },
  Runner:   { desc: '+20% max stamina · sprinting drains 25% less · moves a little faster', staminaBase: 120, drain: 0.75, speed: 1.06 },
  // v2.9.1 (Phase B2): specialists – what they do from day one (their base jobs come in B3)
  // v2.9.2 (B3): a specialist on their own base job counts double (Survivors.JOBS)
  Cook:       { desc: 'Counts double on the Cook job (−2 Food upkeep a day)' },
  Gardener:   { desc: 'Counts double on the Gardener job (+2 Food a dawn from the plots)' },
  Builder:    { desc: 'Counts double on the Builder job (two extra pairs of hands)' },
  'Radio Ham': { desc: 'Counts double on the Radio operator job (calls 50% sooner)' },
  Marksman:   { desc: '−10% gun spread · on guard or following, hits 15% more often' },
  Scrapper:   { desc: 'Searches 15% faster' },
  Lookout:    { desc: 'On guard: spots and shoots zombies 6 m further out' },
};

const ROSTER = [
  { id: 'marcus', name: 'Marcus Reyes', trait: 'Mechanic', bio: 'Ran the tow yard out on Route 9.' },
  { id: 'lena',   name: 'Dr. Lena Park', trait: 'Medic',    bio: 'ER resident at Harlow General, until there was no ER.' },
  { id: 'jesse',  name: 'Jesse Cole',    trait: 'Runner',   bio: 'Cross-country coach. Still faster than most of them.' },
];

export const MAX_COMMUNITY = CEILING;   // v2.9: the absolute ceiling (14) – the real limit is beds (limit())
const CAP_FLOOR = 40;          // caps never drop below this
const MAX_TRAUMA = 60, MAX_FATIGUE = 60;

export class CommunityManager extends EventTarget {
  constructor({ game, controller, weapon = null }) {
    super();
    Object.assign(this, { game, controller, weapon });
    this.survivors = ROSTER.map((r) => ensureProfile({ ...r, health: 100, stamina: 100, trauma: 0, fatigue: 0, status: 'base', kills: 0, diedDay: null }));
    this.env = { night: 0, morale: 50 };   // v2.9: main.js keeps it current (quirks, morale bands)
    this.bedsFn = null;                     // v2.9: () => beds at home (BaseManager)
    this.playerCap = null;                  // v2.9: the player's own cap (≤ beds + 1)
    this.offered = new Set();               // v2.9.1: names already offered (nobody is offered twice)
    this.activeIndex = 0;
    this.survivors[0].status = 'active';
    game.addEventListener('damaged', (e) => this.#onDamaged(e.detail.amount));
    this.applyActive();
  }

  get active() { return this.survivors[this.activeIndex]; }
  get living() { return this.survivors.filter((s) => s.status !== 'kia'); }
  /** v2.5c Step 2: hands for a build or the garden – you plus everyone resting at home (followers are out with you) */
  workforce() { return this.survivors.filter((s) => (s.status === 'active' || s.status === 'base') && s.job !== 'run' && s.job !== 'outpost').length + Math.floor(this.jobPower('builder')); }   // v2.9.5: not those away   // v2.9.2: + the Builder job
  /** v2.9.2: how hard a base job is being worked (workers, specialists ×2, Unhappy ×0.75) */
  jobPower(job) { return jobPower(this.survivors, job, this.env.morale); }
  /** v2.9.2: set someone's job at home (anything unknown → guard) */
  setJob(s, job) { if (s) s.job = JOBS[job] ? job : 'guard'; this.dispatchEvent(new CustomEvent('jobs')); }   // s = null: just announce a bulk change
  /** v2.9.1: living members at home (not out following you) with this trait */
  atHome(trait) { return this.survivors.filter((s) => (s.status === 'active' || s.status === 'base') && s.trait === trait).length; }
  /** v2.5c: who is at home to do a job (names, for the menus) */
  crewNames() { return this.survivors.filter((s) => s.status === 'active' || s.status === 'base').map((s) => s.name.split(' ')[0]); }
  traitOf(s = this.active) { return TRAITS[s.trait] ?? {}; }
  staminaBase(s) { return Math.round((this.traitOf(s).staminaBase ?? 100) * skillMods(s, this.env).stamina); }   // v2.9: + Cardio
  maxHealth(s) { return Math.max(CAP_FLOOR, 100 - s.trauma); }
  maxStamina(s) { return Math.max(CAP_FLOOR, this.staminaBase(s) - s.fatigue); }

  /** multipliers for movement / combat that come from the active survivor's trait */
  mods() {
    const t = this.traitOf(), k = skillMods(this.active, this.env);   // v2.9: × skills + quirk
    const tr = this.active?.trait;   // v2.9.1: Scrapper searches faster, Marksman shoots tighter
    return { damage: (t.damage ?? 1) * k.damage, drain: (t.drain ?? 1) * k.drain, speed: (t.speed ?? 1) * (this.active?.injured ? 0.8 : 1),   /* v2.9.5: an injury slows you */ wear: (t.wear ?? 1) * k.wear, repair: t.repair ?? 1, search: k.search * (tr === 'Scrapper' ? 1.15 : 1), spread: k.spread * (tr === 'Marksman' ? 0.9 : 1) };
  }
  /** v2.9: a guard's / follower's hit-chance multiplier – Shooting, and an Unhappy community shoots worse */
  aimOf(s) { return s ? skillMods(s).aim * (s.trait === 'Marksman' ? 1.15 : 1) * (this.env.morale < 40 ? 0.9 : 1) : 1; }
  /** v2.9: skill progress for survivor s (morale ≥ 75: +10 %); a new star is announced (event 'skillup') */
  gainXP(s, skill, amount = 1) {
    if (!s || s.status === 'kia') return 0;
    const up = addXP(s, skill, amount * (this.env.morale >= 75 ? 1.1 : 1));
    if (up) { if (s === this.active) this.applyActive(); this.dispatchEvent(new CustomEvent('skillup', { detail: { s, skill, stars: s.sk[skill], name: SKILLS[skill].name } })); }
    return up;
  }
  /** v2.9: beds at home, and how many living survivors fit (beds + 1 overcrowded, ≤ 14, ≤ the player's cap) */
  beds() { return this.bedsFn?.() ?? 4; }
  limit() { return communityLimit(this.beds(), this.playerCap); }
  canRecruit() { return this.living.length < this.limit(); }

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
      if (c.sprinting && c.stamina > 1) { this._runT = (this._runT ?? 0) + dt; if (this._runT >= 10) { this._runT -= 10; this.gainXP(a, 'c', 1); } }   // v2.9: Cardio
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
    const train = levels.training ?? 0;   // v2.9.4: the Training Area – people at home slowly work on their weakest skill (≤ 4 stars)
    for (const s of this.survivors) {
      if (train > 0 && s.status === 'base' && s.job !== 'outpost' && s.sk) {
        s._trainT = (s._trainT ?? 0) + dt;
        if (s._trainT >= 240 / train) { s._trainT = 0; const k = ['c', 'w', 'f', 's'].filter((id) => s.sk[id] < 4).sort((a, b) => s.sk[a] - s.sk[b])[0]; if (k) this.gainXP(s, k, 1); }
      }
      if (s.status === 'follower') { s.fatigue = Math.min(MAX_FATIGUE, s.fatigue + dt / 40); continue; }   // Phase 6: out in the field too
      if (s.status !== 'base') continue;
      const t = this.traitOf(s), rest = s.job === 'rest' ? 2 : 1, med = levels.infirmary > 0 ? 1 + 0.5 * Math.min(3, this.jobPower('medic')) : 1;   // v2.9.2: Rest ×2 · Medic job
      s.fatigue = Math.max(0, s.fatigue - (dt / 12) * (1 + 0.75 * levels.sleeping) * skillMods(s).rest * (this.env.morale >= 75 ? 1.25 : 1) * rest);   // v2.9: Insomniac · Thriving
      s.trauma = Math.max(0, s.trauma - (dt / 35) * (1 + levels.infirmary) * (t.traumaRecovery ?? 1) * rest * med);
      s.health = Math.min(this.maxHealth(s), s.health + dt * (0.5 + 0.5 * levels.infirmary));
      s.stamina = this.maxStamina(s);
    }
  }

  #onDamaged(amount) {
    const a = this.active;
    a.trauma = Math.min(MAX_TRAUMA, a.trauma + amount * 0.3 * skillMods(a).trauma);   // v2.9: Tough
  }

  canSwitch(i) {
    const s = this.survivors[i];
    if (!s || i === this.activeIndex || s.status === 'kia') return { ok: false, why: '' };
    if (s.status === 'follower') return { ok: false, why: 'Send them home first' };
    if (s.job === 'run') return { ok: false, why: 'Away on a scavenging run' };   // v2.9.5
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
  addSurvivor({ name, trait, bio, id = null }) {
    if (!this.canRecruit()) return null;   // v2.9: beds (+1 overcrowded), the ceiling and the player's cap
    const s = ensureProfile({ id: id ?? `r${Date.now().toString(36)}${Math.floor(Math.random() * 1e4)}`, name, trait: TRAITS[trait] ? trait : 'Runner', bio,   // v2.9.1: the offer's id – the card showed this person's quirk + skills
      health: 100, stamina: 100, trauma: 0, fatigue: 10, status: 'base', kills: 0, diedDay: null, recruited: true });
    this.survivors.push(s);
    this.dispatchEvent(new CustomEvent('recruited', { detail: s }));
    return s;
  }

  /** v2.9: morale broke – someone at base (never you or your follower) packs up and leaves for good. Returns them or null. */
  markLeft(day, pick = Math.random) {
    const pool = this.survivors.filter((s) => s.status === 'base' && s !== this.active);
    if (!pool.length || this.living.length <= 1) return null;
    const s = pool[Math.floor(pick() * pool.length) % pool.length];
    s.status = 'kia'; s.left = true; s.diedDay = day;
    this.dispatchEvent(new CustomEvent('left', { detail: s }));
    return s;
  }

  /** v2.9.1: ask someone at base to leave – they take a small share (≤ 2 Food, ≤ 1 Meds). Returns the share or null. */
  dismiss(s, day) {
    if (!s || s === this.active || s.status !== 'base' || this.living.length <= 1) return null;
    const r = this.game.resources, take = { food: Math.min(2, r.food ?? 0), meds: Math.min(1, r.meds ?? 0) };
    for (const [k, n] of Object.entries(take)) if (n) this.game.addResource?.(k, -n);
    s.status = 'kia'; s.left = true; s.diedDay = day;
    this.dispatchEvent(new CustomEvent('left', { detail: s }));
    return take;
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
