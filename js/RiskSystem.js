// RiskSystem.js – v2.9.5 (Phase B6): injuries, infection, cures, scavenging runs and Heat from forced entry.
//
//   Injury     a heavy hit (over 35 damage, or a Juggernaut) → −20 % speed until treated: 2 Meds anywhere, or it mends on
//              its own after 4 in-game hours at home with an Infirmary (sooner with Medics).
//   Infection  bites from specials (Sprinter / Screamer +30, Juggernaut +35) and 1 in 10 ordinary bites (+15) fill a meter.
//              Latrine & Water cuts every bite's share by 10 % a level. At home with an Infirmary it slowly drops below 100.
//              At 100 the survivor turns 24 in-game hours later unless cured – radio + HUD warnings at 100, 12 h and 3 h.
//              Cures: 3 Meds at home with an Infirmary level 2+, or a Plague Cure (brewed from a Plague Heart sample +
//              2 Meds, Infirmary 1+). The clock is in-game hours: sleep / skips / the cheat clock count, it never runs back.
//              Turning: you → control passes to your follower, else someone at home (main.js); anyone else → a zombie
//              where they are; the last survivor → the existing game over.
//   Runs       send someone at home out for 6–12 in-game hours after a point (Food, Meds, Materials or Ammo); the confirm
//              card shows the exact injury / infection / death chances and what lowers them (Cardio, Wits, Fighting,
//              taking 3 Ammo + 1 Meds as gear). No hidden rolls: the same numbers are rolled when they come back.
//   Heat       forced entry (a smashed padlock, a fast search knocking things over), gunfire indoors and a running
//              generator heat the 120 m area you are in (0–100, −10 a minute). Above 60 a few extra walkers turn up there
//              (at most every 90 s), above 80 one may be a Screamer. Heat near home feeds the base's siege noise.
//   Saved per survivor in `cm` (a: { i, t, n, r }) – delta-only (Survivors.serializeCM).
import * as THREE from 'three';
import { skillMods, shortName } from './Survivors.js';

export const RISK = { injuryHit: 35, injurySlow: 0.8, injuryMendH: 4, turnH: 24, runMinH: 6, runMaxH: 12, heatCell: 120, heatDecay: 10 / 60, heatWave: 90 };
const SPECIAL = { sprinter: 30, screamer: 30, juggernaut: 35 };

/** infection a hit adds: specials always, ordinary bites 1 in 10 (roll 0..1); Latrine level cuts it 10 % a level */
export function infectionFrom(type, roll = Math.random(), latrine = 0, boss = false) {
  const base = boss ? SPECIAL.juggernaut : SPECIAL[type] ?? (roll < 0.1 ? 15 : 0);
  return Math.round(base * (1 - 0.1 * Math.max(0, Math.min(3, latrine))));
}
/** a scavenging run's odds for survivor s (gear = 3 Ammo + 1 Meds taken along) – the numbers on the confirm card */
export function runOdds(s, gear = false) {
  const k = s?.sk ?? { c: 0, w: 0, f: 0, s: 0 }, pct = (x) => Math.round(x * 1000) / 10;
  const injury = Math.max(0.10, 0.25 - 0.02 * (k.w + k.c) - (gear ? 0.05 : 0));
  const infection = Math.max(0.03, 0.08 - 0.01 * k.c - (gear ? 0.02 : 0));
  const death = Math.max(0.01, 0.05 - 0.005 * (k.f + k.c) - (gear ? 0.015 : 0));
  const safe = (1 - injury) * (1 - infection) * (1 - death);   // v2.9.7: comes home unhurt
  return { injury: pct(injury), infection: pct(infection), death: pct(death), back: pct(1 - death), safe: pct(safe), hours: Math.max(RISK.runMinH, RISK.runMaxH - 0.5 * k.c) };
}
/** what a run brings back (focus: food / meds / materials / ammo; extra roll 0..1) */
export function runLoot(s, focus, extra = 0.5) {
  const w = s?.sk?.w ?? 0, x = Math.floor(extra * 3);
  return { food: { food: 4 + w + x }, meds: { meds: 2 + Math.floor(w / 2) + Math.floor(x / 2) }, materials: { materials: 4 + w + x }, ammo: { ammo: 8 + 2 * w + 2 * x } }[focus] ?? { food: 4 };
}
/** a run's outcome from three rolls against its odds */
export function runOutcome(odds, rolls) {
  return { dead: rolls[0] * 100 < odds.death, injured: rolls[1] * 100 < odds.injury, infected: rolls[2] * 100 < odds.infection };
}

export class RiskSystem extends EventTarget {
  /** @param {object} o { community, game, base, hud, radio, quests, zombies, controller, interior, siege, clock(), onTurn(s, where), rng } */
  constructor(o) {
    super();
    Object.assign(this, { rng: Math.random, ...o });
    this.heat = new Map();   // "cx,cz" → 0..100
    this._waveT = 0;
  }
  #now() { const n = this.clock?.(); return Number.isFinite(n) ? n : 0; }
  #lvl(id) { return this.base?.levels?.[id] ?? 0; }
  /** someone you control or command got hit: amount + who did it (a zombie, or null) */
  onHit(s, amount, z = null) {
    if (!s || s.status === 'kia') return;
    const boss = !!z?.cfg?.boss;
    if ((amount >= RISK.injuryHit || boss) && !s.injured) { s.injured = true; s.injT = 0; this.#say(s, 'is injured — slowed until treated (2 Meds, or rest at an Infirmary)'); this.dispatchEvent(new CustomEvent('changed')); }
    const add = z ? infectionFrom(z.type, this.rng(), this.#lvl('latrine'), boss) : 0;
    if (add > 0) this.#infect(s, add);
  }
  #infect(s, add) {
    const was = s.inf ?? 0; s.inf = Math.min(100, was + add);
    if (was < 50 && s.inf >= 50 && s.inf < 100) this.#say(s, 'is running a fever (infection 50 %)');
    if (s.inf >= 100 && !Number.isFinite(s.turnAt)) {
      s.turnAt = this.#now() + RISK.turnH;
      this.#say(s, `is turning — 24 hours to cure them (3 Meds at an Infirmary 2+, or a Plague Cure)`, true);
      this.radio?.broadcast?.('Community', `“${shortName(s.name)}'s got the sickness bad. We've got a day — find a cure.”`, 7);
    }
    this.dispatchEvent(new CustomEvent('changed'));
  }
  #say(s, what, danger = false) { this.hud?.toast?.(`${shortName(s.name)} ${what}`, danger); }

  /** speed multiplier for the survivor you play (an injury slows you) */
  speedOf(s) { return s?.injured ? RISK.injurySlow : 1; }

  // ------------------------------------------------------------------------------------------------ treatment
  canTreat(s, what) {
    const r = this.game.resources, inv = this.game.inventory ?? {};
    if (!s || s.status === 'kia') return { ok: false, why: '' };
    if (what === 'injury') { if (!s.injured) return { ok: false, why: 'Not injured' }; return (r.meds ?? 0) >= 2 ? { ok: true } : { ok: false, why: 'Needs 2 Meds' }; }
    if (what === 'infection') {
      if (!(s.inf > 0)) return { ok: false, why: 'Not infected' };
      if (this.#lvl('infirmary') < 2) return { ok: false, why: 'Needs an Infirmary level 2' };
      if (!this.atHome(s)) return { ok: false, why: 'Bring them home first' };
      return (r.meds ?? 0) >= 3 ? { ok: true } : { ok: false, why: 'Needs 3 Meds' };
    }
    if (what === 'cure') { if (!(s.inf > 0)) return { ok: false, why: 'Not infected' }; return (inv.cure ?? 0) > 0 ? { ok: true } : { ok: false, why: 'No Plague Cure' }; }
    return { ok: false, why: '' };
  }
  treat(s, what) {
    const c = this.canTreat(s, what); if (!c.ok) return c;
    if (what === 'injury') { this.game.addResource('meds', -2); s.injured = false; }
    else if (what === 'infection') { this.game.addResource('meds', -3); s.inf = 0; s.turnAt = undefined; }
    else { this.game.inventory.cure--; s.inf = 0; s.turnAt = undefined; }
    if (what !== 'injury') { s._w12 = false; s._w3 = false; }   // v2.9.7: a second infection warns again
    this.dispatchEvent(new CustomEvent('changed'));
    return { ok: true };
  }
  canBrew() {
    const r = this.game.resources, inv = this.game.inventory ?? {};
    if (this.#lvl('infirmary') < 1) return { ok: false, why: 'Needs an Infirmary' };
    if (!((inv.samples ?? 0) > 0)) return { ok: false, why: 'Needs a Plague Heart sample' };
    return (r.meds ?? 0) >= 2 ? { ok: true } : { ok: false, why: 'Needs 2 Meds' };
  }
  brew() { const c = this.canBrew(); if (!c.ok) return c; this.game.inventory.samples--; this.game.addResource('meds', -2); this.game.inventory.cure = (this.game.inventory.cure ?? 0) + 1; this.dispatchEvent(new CustomEvent('changed')); return { ok: true }; }
  /** a destroyed Plague Heart leaves a sample to brew a cure from */
  onHeartDestroyed() { this.game.inventory.samples = (this.game.inventory.samples ?? 0) + 1; this.hud?.toast?.('You cut a tissue sample from the heart — brew a Plague Cure at the Infirmary'); this.dispatchEvent(new CustomEvent('changed')); }
  atHome(s) { return s.status === 'base' && s.job !== 'run' && (s.job !== 'outpost') || (s.status === 'active' && !!this.base?.atBase); }

  // ------------------------------------------------------------------------------------------------ runs
  canSend(s) {
    if (!s || s.status !== 'base' || s.job === 'outpost' || s.job === 'run') return { ok: false, why: 'Only someone resting at home' };
    if (s.injured) return { ok: false, why: 'Injured — treat them first' };
    if ((s.inf ?? 0) >= 100) return { ok: false, why: 'Turning — they can\'t go' };
    return { ok: true };
  }
  /** gear is only possible with 3 Ammo + 1 Meds in the stockpile */
  gearOk() { return (this.game.resources.ammo ?? 0) >= 3 && (this.game.resources.meds ?? 0) >= 1; }
  send(s, focus = 'food', gear = false) {
    const c = this.canSend(s); if (!c.ok) return c;
    const g = gear && this.gearOk();
    if (g) { this.game.addResource('ammo', -3); this.game.addResource('meds', -1); }
    const odds = runOdds(s, g);
    s.run = { f: focus, u: this.#now() + odds.hours, g: g ? 1 : 0, prev: s.job === 'run' ? 'guard' : (s.job ?? 'guard') };
    s.job = 'run';
    this.dispatchEvent(new CustomEvent('changed'));
    return { ok: true, hours: odds.hours, odds };
  }
  #back(s) {
    const R = s.run; if (!R) return;
    const odds = runOdds(s, !!R.g), out = runOutcome(odds, [this.rng(), this.rng(), this.rng()]), first = shortName(s.name);
    s.job = R.prev && R.prev !== 'run' ? R.prev : 'guard'; s.run = undefined;
    if (out.dead) {
      this.community.markDead?.(s, this.day?.() ?? 1);
      this.radio?.broadcast?.('Community', `“${first} never came back. We waited till dark.”`, 8);
      this.dispatchEvent(new CustomEvent('changed'));
      return;
    }
    const loot = runLoot(s, R.f, this.rng());
    for (const [k, n] of Object.entries(loot)) this.game.addResource(k, n);
    if (out.injured) { s.injured = true; s.injT = 0; s.trauma = Math.min(60, (s.trauma ?? 0) + 10); }
    if (out.infected) this.#infect(s, 35);
    const got = Object.entries(loot).map(([k, n]) => `+${n} ${k[0].toUpperCase()}${k.slice(1)}`).join(', ');
    this.radio?.broadcast?.('Community', `“${first}'s back${out.injured ? ' — limping' : ''}${out.infected ? ', and running a fever' : ''}. ${got}.”`, 7);
    this.dispatchEvent(new CustomEvent('changed'));
  }

  // ------------------------------------------------------------------------------------------------ clock
  /** in-game hours since the last call (never negative, ≤ 48 a call) */
  #hours() { const n = this.#now(), last = this._clock ?? n; this._clock = n; return Math.max(0, Math.min(48, n - last)); }
  tick() {
    const dh = this.#hours(), now = this.#now(), inf = this.#lvl('infirmary'), medic = Math.min(3, this.community.jobPower?.('medic') ?? 0);
    for (const s of [...this.community.survivors]) {
      if (s.status === 'kia') continue;
      if (s.job === 'run' && s.run && now >= s.run.u) { this.#back(s); continue; }
      if (dh <= 0) continue;
      const home = this.atHome(s);
      if (s.injured && home && inf > 0) { s.injT = (s.injT ?? 0) + dh * (1 + 0.5 * medic); if (s.injT >= RISK.injuryMendH) { s.injured = false; this.#say(s, 'is back on their feet (injury mended)'); this.dispatchEvent(new CustomEvent('changed')); } }
      if ((s.inf ?? 0) > 0 && s.inf < 100 && home && inf > 0) s.inf = Math.max(0, s.inf - dh * (2 + medic));
      if (Number.isFinite(s.turnAt)) {
        const left = s.turnAt - now;
        if (left <= 12 && !s._w12) { s._w12 = true; this.#say(s, 'has 12 hours before they turn', true); }
        if (left <= 3 && !s._w3) { s._w3 = true; this.#say(s, 'has 3 hours left — cure them now', true); this.radio?.broadcast?.('Community', `“${shortName(s.name)} is going grey. It's now or never.”`, 6); }
        if (left <= 0) this.#turn(s);
      }
    }
  }
  #turn(s) {
    s.turnAt = undefined; s._w12 = false; s._w3 = false;   // v2.9.7
    this.radio?.broadcast?.('Community', `“${shortName(s.name)} turned. God help us.”`, 7);
    this.quests?.adjustMorale?.(-10, `${shortName(s.name)} turned`);
    this.onTurn?.(s);   // main.js: you → hand over control; anyone else → a zombie where they are + permadeath
    this.dispatchEvent(new CustomEvent('changed'));
  }

  // ------------------------------------------------------------------------------------------------ heat
  #cell(x, z) { return `${Math.floor(x / RISK.heatCell)},${Math.floor(z / RISK.heatCell)}`; }
  heatAt(x, z) { return this.heat.get(this.#cell(x, z)) ?? 0; }
  addHeat(n, pos) {
    if (!pos || !(n > 0)) return;
    const k = this.#cell(pos.x, pos.z), v = Math.min(100, (this.heat.get(k) ?? 0) + n); this.heat.set(k, v);
    const c = this.base?.center; if (c && Math.hypot(pos.x - c.x, pos.z - c.z) < 60) this.siege?.addNoise?.(n * 0.5, 'heat');
  }
  /** what a noise adds: forced entry, a fast search knocking things over, gunfire indoors, a generator */
  heatFromNoise(source, indoors) { return source === 'impact' ? 0 : source === 'crash' ? 8 : source === 'padlock' ? 12 : source === 'gunshot' ? (indoors ? 5 : 0) : source === 'generator' ? 1 : 0; }
  /** per frame (real seconds): heat fades; a hot area sends a few more walkers */
  update(dt) {
    for (const [k, v] of this.heat) { const n = v - RISK.heatDecay * dt; if (n <= 0) this.heat.delete(k); else this.heat.set(k, n); }
    this._waveT -= dt;
    const p = this.controller?.position; if (!p || this._waveT > 0) return;
    const h = this.heatAt(p.x, p.z); if (h < 60) return;
    this._waveT = RISK.heatWave;
    const n = 2 + (h > 80 ? 1 : 0);
    for (let i = 0; i < n; i++) {
      const a = this.rng() * Math.PI * 2, at = new THREE.Vector3(p.x + Math.sin(a) * 38, 0, p.z + Math.cos(a) * 38);
      this.zombies?.addSpecial?.(i === 0 && h > 80 && this.rng() < 0.5 ? 'screamer' : 'walker', at);
    }
    this.hud?.toast?.(h > 80 ? 'This place is crawling — the noise has drawn them in' : 'All the noise is drawing more of them here', true);
  }
}
