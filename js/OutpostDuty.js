// OutpostDuty.js – v2.9.3 (Phase B4): survivors stationed at claimed outposts.
//
//   Slots: 1 at utility tier 0–1, 2 at tier 2–3. A stationed survivor (job 'outpost', post = the outpost's index):
//     • guards the shed (FollowerSystem: an actor near it – only drawn within 120 m of you, data beyond that)
//     • brings in +1 of the outpost's produce at dawn (the Route 9 Garage: Materials · the rural sheds: Food)
//     • widens its safe zone by 10 m (OutpostSystem.setGarrison)
//     • sleeps there: an outpost with utility tier 1+ gives its stationed people up to 2 beds (community beds)
//     • eats from the shared Food like everyone else
//   Raids: each dawn a staffed outpost has a 10 % chance of being attacked. Within 120 m of it you get a real wave (join
//   in); otherwise it is settled from its defence – 3 per defender + their Shooting stars (+2 Marksman) + 2 per utility
//   tier – against the raid (4 + day / 3, ≤ 14, + up to 6): held · damaged (utility −1, defenders hurt) · fallen (one
//   defender dies, the rest come home, the claim is lost). Raids spend Ammo from the stockpile, and they are NOT sieges:
//   the radio says "Outpost raid" and nothing here touches the base's noise or siege clock.
//   Saved on each outpost as `a` (stationed ids, delta) – reconcile() turns them back into jobs after a load.
import { shortName } from './Survivors.js';   // v2.9.7
import * as THREE from 'three';

export const DUTY = { raidChance: 0.1, liveRange: 120, liveTime: 180, ring: 4.5 };   // liveRange = the defenders' draw distance, so you always see them fight
export const slotsFor = (utility = 0) => (utility >= 2 ? 2 : 1);
/** defence of an outpost: its defenders + its upgrades */
export function defenseOf(stationed, utility = 0) { return stationed.reduce((a, s) => a + 3 + (s.sk?.s ?? 0) + (s.trait === 'Marksman' ? 2 : 0), 0) + 2 * utility; }
/** how hard a raid hits (roll 0..1) */
export function raidThreat(day = 1, roll = 0.5) { return 4 + Math.min(10, day / 3) + roll * 6; }
export function resolveRaid(def, threat) { return def >= threat ? 'held' : def >= threat * 0.6 ? 'damaged' : 'fallen'; }
/** beds an outpost gives its stationed people */
export function bedsAt(op, stationedCount) { return op?.claimed && (op.utility ?? 0) >= 1 ? Math.min(2, stationedCount) : 0; }

export class OutpostDuty extends EventTarget {
  /** @param {object} o { community, outposts: () => [OutpostSystem], zombies, game, hud, radio, quests, controller, heightAt, rng } */
  constructor(o) {
    super();
    Object.assign(this, { rng: Math.random, ...o });
    this.live = null;   // a raid you can see: { op, zs, t }
  }
  list() { return (this.outposts?.() ?? []).filter(Boolean); }
  /** survivors stationed at outpost i (at their post: not you, not following you) */
  stationed(i) { return this.community.survivors.filter((s) => s.job === 'outpost' && s.post === i && s.status === 'base'); }
  produceOf(op) { return op?.produce ?? (op?.isMain ? 'materials' : 'food'); }
  extraBeds() { return this.list().reduce((a, op, i) => a + bedsAt(op, this.stationed(i).length), 0); }

  /** after a load: the ids saved on each outpost become jobs again; anything stale goes home */
  reconcile() {
    for (const s of this.community.survivors) if (s.job === 'outpost') { s.job = 'guard'; s.post = null; }
    this.list().forEach((op, i) => {
      if (!op.claimed) return;
      for (const id of op.assigned ?? []) { const s = this.community.survivors.find((q) => q.id === id && q.status !== 'kia'); if (s && this.stationed(i).length < slotsFor(op.utility)) { s.job = 'outpost'; s.post = i; } }
    });
    this.sync();
  }
  /** keep every outpost's garrison + saved list in step with the jobs */
  sync() {
    this.list().forEach((op, i) => {
      const st = op.claimed ? this.stationed(i) : [];
      op.assigned = this.community.survivors.filter((s) => s.job === 'outpost' && s.post === i && s.status !== 'kia').map((s) => s.id);
      op.setGarrison?.(st.length);
    });
  }
  canAssign(s, i) {
    const op = this.list()[i];
    if (!op?.claimed) return { ok: false, why: 'Claim the outpost first' };
    if (!s || s.status !== 'base') return { ok: false, why: 'Only someone resting at home' };
    if (s.job === 'outpost' && s.post === i) return { ok: false, why: 'Already there' };
    if (this.stationed(i).length >= slotsFor(op.utility)) return { ok: false, why: op.utility >= 2 ? 'Both slots taken' : 'One slot – upgrade to tier 2 for a second' };
    return { ok: true };
  }
  assign(s, i) {
    const c = this.canAssign(s, i); if (!c.ok) return c;
    s.job = 'outpost'; s.post = i; this.sync();
    this.dispatchEvent(new CustomEvent('changed'));
    return { ok: true };
  }
  recall(s) { if (!s || s.job !== 'outpost') return false; s.job = 'guard'; s.post = null; this.sync(); this.dispatchEvent(new CustomEvent('changed')); return true; }
  recallAll() { let n = 0; for (const s of this.community.survivors) if (s.job === 'outpost') { s.job = 'guard'; s.post = null; n++; } this.sync(); if (n) this.dispatchEvent(new CustomEvent('changed')); return n; }

  /** where a stationed survivor stands: round the shed, facing out (FollowerSystem) */
  spotOf(s) {
    const op = this.list()[s.post]; if (!op?.claimed) return null;
    const k = this.stationed(s.post).indexOf(s), a = (Math.max(0, k) * 2.3) + (op.model?.rotation?.y ?? 0) + 0.8;
    const x = op.center.x + Math.sin(a) * DUTY.ring, z = op.center.z + Math.cos(a) * DUTY.ring;
    return new THREE.Vector3(x, this.heightAt?.(x, z) ?? op.center.y, z);
  }

  /** dawn: produce, then maybe a raid. Returns report lines (before the base's upkeep, so the produce counts). */
  onDawn(day) {
    const lines = [];
    this.list().forEach((op, i) => {
      const st = op.claimed ? this.stationed(i) : []; if (!st.length) return;
      const kind = this.produceOf(op);
      this.game.addResource(kind, st.length);
      lines.push(`${op.name}: ${st.map((s) => shortName(s.name)).join(' & ')} brought in +${st.length} ${kind === 'food' ? 'Food' : 'Materials'}`);
      if (this.live || this.rng() >= DUTY.raidChance) return;
      const p = this.controller?.position;
      if (p && Math.hypot(p.x - op.center.x, p.z - op.center.z) < DUTY.liveRange) { this.#startLive(op, i, day); lines.push(`Outpost raid — ${op.name} is under attack!`); }
      else lines.push(this.#settle(op, i, day));
    });
    return lines;
  }

  /** an off-screen raid, settled from the outpost's defence */
  #settle(op, i, day, threat = raidThreat(day, this.rng())) {
    const st = this.stationed(i), def = defenseOf(st, op.utility), out = resolveRaid(def, threat), first = (s) => shortName(s.name);
    const ammo = Math.min(this.game.resources.ammo ?? 0, out === 'held' ? 2 : 3); if (ammo) this.game.addResource('ammo', -ammo);
    let line;
    if (out === 'held') {
      this.quests?.adjustMorale(3, `${op.name} held off a raid`);
      line = `Outpost raid at ${op.name} — held. ${st.map(first).join(' & ')} drove them off.`;
    } else if (out === 'damaged') {
      op.damage?.();
      for (const s of st) { s.trauma = Math.min(60, (s.trauma ?? 0) + 12); s.health = Math.max(1, (s.health ?? 100) - 25); }
      this.quests?.adjustMorale(-2, `${op.name} took a beating`);
      line = `Outpost raid at ${op.name} — they got in before they were beaten back. The outpost is damaged; ${st.map(first).join(' & ')} are hurt.`;
    } else {
      const dead = st[Math.floor(this.rng() * st.length) % st.length];
      if (dead) this.community.markDead?.(dead, day);
      for (const s of st) if (s !== dead) { s.job = 'guard'; s.post = null; s.trauma = Math.min(60, (s.trauma ?? 0) + 20); }
      op.unclaim?.();
      this.quests?.adjustMorale(-8, `${op.name} fell`);
      line = `Outpost raid at ${op.name} — it fell. ${dead ? `${dead.name} didn't make it.` : ''} ${st.length > 1 ? 'The others made it home.' : ''}`.trim();
    }
    this.radio?.broadcast?.('Outpost raid', `“${line}”`, 8);
    this.sync(); this.dispatchEvent(new CustomEvent('changed'));
    return line;
  }

  /** a raid you are close enough to see: a real wave runs at the shed */
  async #startLive(op, i, day) {
    this.pool ??= await this.zombies.addPool?.(8, ['walker', 'walker', 'sprinter', 'walker', 'walker', 'walker', 'walker', 'walker']);
    const free = (this.pool ?? []).filter((z) => z.state === 'Dead'), n = Math.min(free.length, 4 + Math.min(4, Math.floor(day / 3)));
    const zs = [];
    for (let k = 0; k < n; k++) {
      const a = (k / n) * Math.PI * 2 + this.rng(), x = op.center.x + Math.sin(a) * 34, z = op.center.z + Math.cos(a) * 34;
      const pos = new THREE.Vector3(x, this.heightAt?.(x, z) ?? 0, z);
      this.zombies.deploy(free[k], pos, op.center); this.zombies.sendTo?.(free[k], op.center.clone(), true); zs.push(free[k]);
    }
    this.live = { op, i, zs, t: DUTY.liveTime, day };
    this.hud?.toast?.(`Outpost raid — ${op.name} is under attack!`, true);
    this.radio?.broadcast?.('Outpost raid', `“They're coming at ${op.name} — anyone close, we need guns here!”`, 7);
    this.dispatchEvent(new CustomEvent('changed'));
  }
  update(dt) {
    const L = this.live; if (!L) return;
    L.t -= dt;
    const alive = L.zs.filter((z) => z.state !== 'Dead').length;
    if (!alive) {
      this.live = null;
      const ammo = Math.min(this.game.resources.ammo ?? 0, 2); if (ammo) this.game.addResource('ammo', -ammo);
      this.quests?.adjustMorale(4, `${L.op.name} held off a raid`);
      this.hud?.toast?.(`${L.op.name} held — the raid is over`);
      this.radio?.broadcast?.('Outpost raid', `“That's the last of them at ${L.op.name}. Thank you.”`, 6);
      this.dispatchEvent(new CustomEvent('changed'));
    } else if (L.t <= 0) {   // you walked off: settle what is left of it
      this.live = null;
      for (const z of L.zs) if (z.state !== 'Dead') this.zombies.retire?.(z);
      this.#settle(L.op, L.i, L.day, raidThreat(L.day, 0) * Math.min(1, alive / Math.max(1, L.zs.length)) + 2);
    }
  }

  /** cheat menu (v2.9.6): raid the first staffed outpost now – live if you're close, otherwise settled */
  testRaid(day = 5) {
    const i = this.list().findIndex((op, k) => op.claimed && this.stationed(k).length); if (i < 0) return null;
    const op = this.list()[i], p = this.controller?.position;
    if (p && Math.hypot(p.x - op.center.x, p.z - op.center.z) < DUTY.liveRange && !this.live) { this.#startLive(op, i, day); return `Outpost raid — ${op.name} (live)`; }
    return this.#settle(op, i, day);
  }
  /** for the Community menu */
  menuModel() {
    const S = this.community.survivors;
    return {
      list: this.list().map((op, i) => ({ i, name: op.name, claimed: op.claimed, utility: op.utility ?? 0, slots: slotsFor(op.utility), produce: this.produceOf(op),
        stationed: this.stationed(i).map((s) => ({ name: s.name, idx: S.indexOf(s) })), away: S.filter((s) => s.job === 'outpost' && s.post === i && s.status !== 'base' && s.status !== 'kia').map((s) => s.name),
        defense: defenseOf(this.stationed(i), op.utility), beds: bedsAt(op, this.stationed(i).length), raid: this.live?.op === op })),
      candidates: S.map((s, idx) => ({ s, idx })).filter(({ s }) => s.status === 'base' && s.job !== 'outpost').map(({ s, idx }) => ({ idx, name: s.name, trait: s.trait, shooting: s.sk?.s ?? 0 })),
      any: S.some((s) => s.job === 'outpost'),
    };
  }
}
