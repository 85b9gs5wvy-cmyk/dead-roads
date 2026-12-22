// SiegeManager.js – Base Noise and Base Sieges.
//   Base Noise (0..100) rises from facility upgrades, gunshots near home and engine noise around the safehouse.
//   At 100 – or on the 2nd+ night since the last siege – a siege is announced with a 60 s countdown.
//   A wave (incl. a Sprinter or Screamer) rushes the safehouse. Kill them all before 3 reach the house.
//   Win: morale (less fatigue/trauma for everyone) + bonus loot.  Lose: a facility breaks or a resting survivor is hurt.
//   v1.6: with a FortificationSystem (`fort`), part of the wave goes for the windows instead of the door: they claw at the
//   weakest window until it breaks, then climb in (a breach). Reinforced windows / doors, spike barricades and the
//   watchtower guard are how you hold.
import * as THREE from 'three';
import { FACILITIES } from './BaseManager.js';

export class SiegeManager extends EventTarget {
  /**
   * @param {object} o { game, zombies, base, community, dayNight, hud, audio, quality: { siegeMax } }
   */
  constructor({ game, zombies, base, community, dayNight, hud, audio = null, quality = {} }) {
    super();
    Object.assign(this, { game, zombies, base, community, dayNight, hud, audio });
    this.noise = 0; this.threshold = 100;
    this.nightsSince = 0;
    this.state = 'idle';           // idle | warning | active
    this.countdown = 0; this.elapsed = 0;
    this.breaches = 0; this.maxBreaches = 3; this.breachRadius = 7.5;
    this.wave = []; this.counted = new Set();
    this.maxWave = quality.siegeMax ?? 8;
    this.pool = null; this._poolLoading = null; this.siegeCount = 0;
    this.isInside = null;          // v1.2: (pos) => bool – a breach is a zombie that gets INSIDE the safehouse
    this.fort = null;              // v1.6: FortificationSystem – window raiders
    this.nemesis = null;           // v2.5g: FactionSystem – notoriety makes waves bigger, a named captain can lead one,
                                   //        a hostile faction can join one (Black Pine fxWave / fxRaidMul / raidBroken)
    dayNight.addEventListener('phase', (e) => {
      if (e.detail !== 'Night') return;
      this.nightsSince++;
      if (this.state === 'idle' && this.nightsSince >= 2 && Math.random() < 0.7) this.warn('night');
    });
  }

  get center() { return this.base.center; }

  addNoise(amount, reason = '') {
    if (this.state !== 'idle') return;
    this.noise = Math.min(this.threshold, this.noise + amount);
    this.lastReason = reason;
  }

  #ensurePool() {
    if (this.pool || this._poolLoading) return this._poolLoading;
    const types = Array.from({ length: this.maxWave + 2 }, (_, i) => (i === 0 ? 'sprinter' : i === 1 ? 'screamer' : 'walker'));
    this._poolLoading = this.zombies.addPool(types.length, types).then((p) => { this.pool = p; return p; });
    return this._poolLoading;
  }

  /** Announce a siege: 60 s to get ready. */
  warn(reason = 'noise') {
    if (this.state !== 'idle') return false;
    this.state = 'warning'; this.countdown = 60; this.noise = 0; this.nightsSince = 0;
    this.audio?.siegeDrums(6);
    this.hud.banner('Base siege', [reason === 'night' ? 'Something is moving in the dark — a horde is coming' : `All that noise drew a horde to the ${(this.base.homeName ?? 'safehouse').toLowerCase()}`, 'Shut the front door — they will try to smash it in · 60 seconds']);
    this.#ensurePool();
    this.dispatchEvent(new CustomEvent('warning'));
    return true;
  }

  async #begin() {
    const pool = this.pool ?? await this.#ensurePool();
    const day = this.dayNight.day;
    const n = Math.min(this.maxWave, Math.round((3 + day) * (this.nemesis?.raidMul?.() ?? 1)));
    const special = this.siegeCount % 2 === 0 ? 'sprinter' : 'screamer';
    const picks = [pool.find((z) => z.type === special), ...pool.filter((z) => z.type === 'walker').slice(0, n)].filter(Boolean);
    const c = this.center;
    this.wave = []; this.counted.clear(); this.breaches = 0; this.elapsed = 0;
    // v1.6: every third walker heads for a window (weakest first) instead of the door
    const wins = this.fort ? this.fort.weakWindows() : [];
    let raid = 0;
    picks.forEach((z, i) => {
      // come from the road side mostly (+X), fanned out
      const a = -Math.PI / 2 + (i / Math.max(1, picks.length - 1) - 0.5) * Math.PI * 1.3 + (Math.random() - 0.5) * 0.3;
      const r = 38 + Math.random() * 10;
      const pos = new THREE.Vector3(c.x + Math.sin(-a) * r, 0, c.z + Math.cos(-a) * r * 0.9);
      z.raidWin = undefined; z.hold = null;
      if (wins.length && z.type === 'walker' && i % 3 === 2) {
        z.raidWin = wins[raid++ % Math.min(3, wins.length)];
        this.zombies.deploy(z, pos, this.fort.windowPoints(z.raidWin).out);
      } else this.zombies.deploy(z, pos, c);
      this.wave.push(z);
    });
    this.state = 'active'; this.siegeCount++;
    try { const extra = await this.nemesis?.siegeBegin?.(this.wave, this.siegeCount, c); if (extra?.length) this.wave.push(...extra); } catch (e) { console.warn('siege captain', e); }
    this.audio?.siegeDrums(3);
    this.hud.toast(`The horde is here — ${this.wave.length} incoming`, true);
    this.dispatchEvent(new CustomEvent('begin'));
  }

  update(dt) {
    if (this.state === 'idle') {
      if (this.noise >= this.threshold) { this.warn('noise'); return; }
      this.noise = Math.max(0, this.noise - dt * 0.05);   // slowly forgotten
    } else if (this.state === 'warning') {
      this.countdown -= dt;
      if (this.countdown <= 0) { this.state = 'starting'; this.#begin(); }
    } else if (this.state === 'active') {
      this.elapsed += dt;
      const c = this.center;
      if (this.fort) this.#raiders(dt);
      for (const z of this.wave) {
        if (z.state === 'Dead' || this.counted.has(z)) continue;
        const inside = this.isInside ? this.isInside(z.pos) : Math.hypot(z.pos.x - c.x, z.pos.z - c.z) < this.breachRadius;
        if (inside) {
          this.counted.add(z); this.breaches++;
          this.hud.toast(`They're inside the house! (${this.breaches}/${this.maxBreaches})`, true);
        }
      }
      const alive = this.wave.filter((z) => z.state !== 'Dead').length;
      if (alive === 0 || this.elapsed > 200 || this.breaches >= this.maxBreaches) this.#resolve(alive);
    }
  }

  /** v1.6: window raiders – walk up, claw at the boards, climb in once they give */
  #raiders(dt) {
    for (const z of this.wave) {
      if (z.raidWin === undefined) continue;
      if (z.state === 'Dead' || this.counted.has(z)) { z.raidWin = undefined; z.hold = null; continue; }
      if (z.state === 'Chase' || z.state === 'Attack') { z.hold = null; continue; }     // spotted someone – forget the window for now
      const w = this.fort.windowPoints(z.raidWin);
      const d = Math.hypot(z.pos.x - w.out.x, z.pos.z - w.out.z);
      if (!z.hold) {
        if (d < 2.4) z.hold = { x: w.out.x, z: w.out.z, face: w.c };
        else if (z.state === 'Idle') this.zombies.sendTo(z, w.out, true);      // lost interest / searched the wrong spot
        continue;
      }
      if (this.fort.windowOk(z.raidWin) && !this.fort.damageWindow(z.raidWin, dt * 8)) continue;
      this.zombies.warp(z, w.in);                // through the window
      z.raidWin = undefined;
      this.zombies.sendTo(z, this.center, true);
    }
  }

  get status() {
    if (this.state === 'warning') return { phase: 'warning', text: `Siege in ${Math.ceil(this.countdown)} s` };
    if (this.state === 'active') {
      const alive = this.wave.filter((z) => z.state !== 'Dead').length;
      return { phase: 'active', text: `Siege · ${alive} left · breaches ${this.breaches}/${this.maxBreaches}` };
    }
    return null;
  }

  #resolve(alive) {
    const won = this.breaches < this.maxBreaches && (alive === 0 || this.elapsed > 200);   // v2.6.2.1: a timeout with fewer than maxBreaches breaches is survived
    const res = this.game, living = this.community.living;
    if (won) {
      for (const s of living) { s.fatigue = Math.max(0, s.fatigue - 15); s.trauma = Math.max(0, s.trauma - 10); }
      const loot = { ammo: 8, materials: 3, food: 2, meds: 1 };
      for (const [k, v] of Object.entries(loot)) res.addResource(k, v);
      this.hud.banner('Siege survived', ['Morale is up: everyone feels a little less beaten down', '+8 Ammo · +3 Materials · +2 Food · +1 Meds scavenged from the horde']);
    } else {
      const upgraded = Object.entries(this.base.levels).filter(([, l]) => l > 0);
      const resting = living.filter((s) => s.status === 'base');
      if (upgraded.length && (Math.random() < 0.5 || !resting.length)) {
        const [id] = upgraded[(Math.random() * upgraded.length) | 0];
        this.base.levels[id]--;
        this.hud.banner('The base was overrun', [`They tore through the ${FACILITIES[id].name}`, 'It lost a level']);
      } else if (resting.length) {
        const s = resting[(Math.random() * resting.length) | 0];
        s.trauma = Math.min(60, s.trauma + 25); s.health = Math.max(10, s.health - 40);
        this.hud.banner('The base was overrun', [`${s.name} was hurt defending the house`, 'Heavy trauma — let them rest']);
      } else this.hud.banner('The base was overrun', ['They smashed what they could and moved on']);
    }
    for (const z of this.wave) { z.raidWin = undefined; z.hold = null; z.banging = null; }
    this.nemesis?.siegeEnd?.(won, this.wave);   // v2.5g: captains still standing got away (promoted); a won siege calms notoriety
    this.state = 'idle'; this.wave = [];
    this.dispatchEvent(new CustomEvent('ended', { detail: { won } }));
  }

  serialize() { return { noise: this.noise, nightsSince: this.nightsSince, siegeCount: this.siegeCount }; }
  restore(d) { if (!d) return; this.noise = d.noise ?? 0; this.nightsSince = d.nightsSince ?? 0; this.siegeCount = d.siegeCount ?? 0; }
}
