// QuestSystem.js – v1.8 Survivor Personal Quests & Morale.
//   One personal quest at a time. A survivor resting at base asks for it (talk to them in the base menu), or a
//   community member radios one in (RadioSystem calls offerByRadio()). Three kinds:
//     • clear  – "a pack of walkers has settled at <place>": a cluster spawns there; kill every one of them
//     • fetch  – "I stashed something at <place>": a marked supply crate in the suburbs or Pine Creek; search it
//     • meds   – "bring Meds home": come back to base with enough Meds in the stockpile; they're handed over
//   Done: Morale up, Influence + Materials. Morale (0–100) drifts back to 50 each dawn; high morale eases fatigue and
//   trauma for everyone resting at base, low morale wears them down. All state is plain JSON (serialize / restore).
import * as THREE from 'three';

const CLEAR_SPOTS = [
  { x: -100, z: 22, where: 'the Maple Heights back yards' }, { x: 104, z: -112, where: 'Elm Park' },
  { x: -64, z: 362, where: 'the edge of the corn field' }, { x: 60, z: 476, where: 'the east pasture road' },
  { x: 44, z: 728, where: 'Creek Street in Pine Creek' }, { x: -96, z: 604, where: 'a clearing in the Deep Woods' },
];
const FETCH_SPOTS = [
  { x: -70, z: 10.6, where: 'Maple Street', what: 'my go-bag' }, { x: 64, z: -127.4, where: 'Elm Street', what: 'the spare medkit' },
  { x: -118, z: 1.6, where: 'the end of Maple Street', what: 'a box of shells' }, { x: -40, z: 722.4, where: 'Creek Street, Pine Creek', what: 'a tool roll' },
  { x: 6.6, z: 744, where: 'the Pine Creek main street', what: 'a cooler of canned food' },
];
const LINES = {
  clear: (w) => `Something's nesting at ${w}. I can't stop thinking about it. Clear them out — all of them.`,
  fetch: (w, what) => `I left ${what} at ${w} when we ran. Marked it for you. Please bring it home.`,
  meds: (n) => `We're running dry. Bring ${n} Meds back to base — I'll feel better knowing we have them.`,
};
const CSS = `#questpill { position: fixed; left: 12px; top: 92px; z-index: 7; pointer-events: none; max-width: min(300px, 60vw);
  font: 600 12px "Segoe UI", system-ui, sans-serif; color: #f0e6cc; background: rgba(18,16,12,.62); border: 1px solid rgba(220,190,120,.45);
  border-radius: 4px; padding: 6px 9px; text-shadow: 0 1px 2px #000; opacity: 0; transition: opacity .3s; }
#questpill.show { opacity: 1; } #questpill b { color: #ffd98a; } #questpill small { display: block; opacity: .75; font-weight: 500; margin-top: 2px; }`;
const rnd = (a) => a[Math.floor(Math.random() * a.length)];

export class QuestSystem extends EventTarget {
  /**
   * @param {object} o { scene, loader, zombies, scavenge, community, game, base, hud, audio, map, controller, heightAt, addColliders }
   * Events: 'changed' (save)
   */
  constructor(o) {
    super();
    Object.assign(this, o);
    this.active = null; this.morale = 50; this.influence = 0; this.done = 0; this.n = 0;
    this.pack = new Set(); this.crate = null;
    if (typeof document !== 'undefined') {
      const st = document.createElement('style'); st.textContent = CSS; document.head.appendChild(st);
      this.pill = document.createElement('div'); this.pill.id = 'questpill'; document.body.appendChild(this.pill);
    }
  }

  // ------------------------------------------------------------------ offering
  /** survivors resting at base who could ask for something */
  givers() { return this.community.survivors.map((s, i) => ({ s, i })).filter(({ s }) => s.status === 'base'); }
  canOffer() { return !this.active && this.givers().length > 0; }

  /** talk to survivor `i` at base – they ask for a personal quest */
  offer(i, source = 'talk') {
    if (this.active) return { ok: false, why: 'Finish the current personal quest first' };
    const s = this.community.survivors[i];
    if (!s || s.status !== 'base') return { ok: false, why: 'They are not at base' };
    const kind = this.#pickKind();
    const q = { id: ++this.n, kind, giver: s.name, giverId: s.id ?? s.name, have: 0 };
    if (kind === 'clear') { const p = rnd(CLEAR_SPOTS); Object.assign(q, { x: p.x, z: p.z, where: p.where, need: 4 + Math.floor(Math.random() * 3), text: LINES.clear(p.where), title: `Clear the walkers at ${p.where}` }); }
    else if (kind === 'fetch') { const p = rnd(FETCH_SPOTS); Object.assign(q, { x: p.x, z: p.z, where: p.where, need: 1, text: LINES.fetch(p.where, p.what), title: `Recover ${p.what} from ${p.where}` }); }
    else { const n = 3 + Math.floor(Math.random() * 3); Object.assign(q, { need: n, text: LINES.meds(n), title: `Bring ${n} Meds back to base` }); }
    q.reward = { morale: 15, influence: 10 + Math.floor(Math.random() * 11), materials: 4 + Math.floor(Math.random() * 5) };
    this.active = q;
    this.#begin(q, true);
    if (source === 'radio') { this.audio?.radio?.(4); this.hud.subtitle(`Radio · ${s.name}`, `“${q.text}”`, 9); }
    else this.hud.subtitle(s.name, `“${q.text}”`, 8);
    this.hud.toast(`Personal quest: ${q.title}`);
    this.dispatchEvent(new CustomEvent('changed'));
    return { ok: true, quest: q };
  }
  /** RadioSystem: a resting survivor calls in */
  offerByRadio() { const g = this.givers(); if (this.active || !g.length) return false; return this.offer(rnd(g).i, 'radio').ok; }
  abandon() {
    if (!this.active) return;
    this.#cleanup(); this.hud.toast(`${this.active.giver} looks away. Morale drops.`);
    this.active = null; this.#morale(-6); this.dispatchEvent(new CustomEvent('changed'));
  }

  #pickKind() {
    const r = Math.random();
    return r < 0.4 ? 'clear' : r < 0.75 ? 'fetch' : 'meds';
  }

  /** spawn what the quest needs (fresh = just offered; otherwise restoring a save) */
  async #begin(q, fresh) {
    if (q.x !== undefined) this.map?.setWaypoint?.({ x: q.x, z: q.z }, { silent: true });
    if (q.kind === 'clear') {
      const left = q.need - q.have;
      for (let k = 0; k < left; k++) {
        const a = (k / Math.max(1, left)) * Math.PI * 2, at = new THREE.Vector3(q.x + Math.cos(a) * 3.5, 0, q.z + Math.sin(a) * 3.5);
        at.y = this.heightAt(at.x, at.z);
        try { const z = await this.zombies.addSpecial('walker', at); if (this.active !== q) return; z.questId = q.id; this.pack.add(z); } catch { /* model failed */ }
      }
    } else if (q.kind === 'fetch' && !q.have) {
      try {
        const inst = await this.loader.load('./models/supply_crate.glb');
        if (this.active !== q) return;
        const o = inst.scene; o.position.set(q.x, this.heightAt(q.x, q.z), q.z); o.rotation.y = Math.random() * 6.28;
        this.scene.add(o); o.updateMatrixWorld(true); this.addColliders?.(o, `quest${q.id}`);
        this.crate = { obj: o, key: `quest:${q.id}` };
        this.scavenge.addKeyed(this.crate.key, o, { premium: true, label: `${q.giver}'s stash` });
      } catch { /* no crate model */ }
    }
    this.#pill();
  }

  #cleanup() {
    for (const z of this.pack) z.questId = undefined;
    this.pack.clear();
    if (this.crate) {
      this.scavenge.detachKeyed?.(this.crate.key); this.scene.remove(this.crate.obj);
      this.removeColliders?.(`quest${this.active?.id}`); this.crate = null;
    }
    if (this.map?.waypoint && this.active?.x !== undefined && Math.hypot(this.map.waypoint.x - this.active.x, this.map.waypoint.z - this.active.z) < 1) this.map.setWaypoint(null, { silent: true });
  }

  // ------------------------------------------------------------------ progress
  /** ZombieManager.onKill */
  onKill(z) {
    const q = this.active; if (!q || q.kind !== 'clear' || !z || !this.pack.has(z)) return;
    this.pack.delete(z); z.questId = undefined; q.have++;
    this.hud.toast(`${q.have}/${q.need} cleared`);
    if (q.have >= q.need) this.#complete(); else { this.#pill(); this.dispatchEvent(new CustomEvent('changed')); }
  }
  /** ScavengeSystem.onSearched */
  onSearched(c) {
    const q = this.active; if (!q || q.kind !== 'fetch' || !this.crate || c?.key !== this.crate.key) return;
    q.have = 1; this.#complete();
  }
  update(dt) {
    const q = this.active; if (!q) return;
    this._t = (this._t ?? 0) - dt; if (this._t > 0) return; this._t = 0.5;
    if (!this.community.survivors.some((s) => (s.id ?? s.name) === q.giverId && s.status !== 'kia')) {   // the one who asked is gone
      this.#cleanup(); this.active = null; this.hud.toast(`${q.giver}'s request dies with them`); this.#pill(); this.dispatchEvent(new CustomEvent('changed')); return;
    }
    if (q.kind === 'meds' && this.base.atBase && (this.game.resources.meds ?? 0) >= q.need) {
      this.game.addResource('meds', -q.need); q.have = q.need; this.#complete();
    }
  }

  #complete() {
    const q = this.active, R = q.reward;
    this.#cleanup(); this.active = null; this.done++;
    this.#morale(R.morale); this.influence += R.influence; this.game.addResource('materials', R.materials);
    this.audio?.upgrade?.();
    this.hud.banner?.('Personal quest complete', [`${q.giver}: “${q.kind === 'meds' ? 'That takes a weight off. Thank you.' : 'I owe you one. Really.'}”`, `+${R.morale} Morale · +${R.influence} Influence · +${R.materials} Materials`]);
    this.#pill();
    this.dispatchEvent(new CustomEvent('changed'));
  }

  #morale(d) { this.morale = Math.max(0, Math.min(100, this.morale + d)); }
  /** v2.9 (Phase B1): change morale for a reason the Community menu lists (deaths, rescues, crowding, food …) */
  adjustMorale(d, why) {
    if (!d) return; this.#morale(d);
    (this.log ??= []).push({ n: Math.round(d), why }); if (this.log.length > 8) this.log.shift();
  }

  /** dawn: morale settles toward 50, and colours how everyone at base recovers. Returns a report line or null. */
  onNewDay() {
    const m = this.morale; let line = null;
    const rest = this.community.survivors.filter((s) => s.status === 'base');
    if (m >= 70) { for (const s of rest) { s.fatigue = Math.max(0, s.fatigue - 4); s.trauma = Math.max(0, s.trauma - 2); } line = 'High morale — everyone at base slept a little better'; }
    else if (m <= 30) { for (const s of rest) s.fatigue = Math.min(60, s.fatigue + 3); line = 'Morale is low — people are short-tempered and restless'; }
    const drift = Math.sign(50 - m) * Math.min(3, Math.abs(50 - m));
    this.morale += drift;
    if (drift) (this.log ??= []).push({ n: drift, why: 'settling back toward 50' });
    if (this.log?.length > 8) this.log.splice(0, this.log.length - 8);
    if (!this.active && this.givers().length && Math.random() < 0.5) setTimeout(() => this.offerByRadio(), 9000);   // someone calls in after dawn
    return line;
  }
  /** v1.6+ sieges: survived = +morale, lost = −morale */
  siegeResult(won) { this.adjustMorale(won ? 6 : -10, won ? 'held the base against a siege' : 'the base was overrun'); }

  // ------------------------------------------------------------------ HUD / menu / map
  #pill() {
    if (!this.pill) return;
    const q = this.active;
    this.pill.classList.toggle('show', !!q);
    if (q) this.pill.innerHTML = `<b>★ ${q.giver}</b> · ${q.title}${q.kind === 'clear' ? ` <b>${q.have}/${q.need}</b>` : ''}<small>${q.kind === 'meds' ? `Stockpile: ${this.game.resources.meds ?? 0}/${q.need} Meds · return to base` : 'Marked on your map (M)'}</small>`;
  }
  /** base menu model */
  menuModel() {
    return { active: this.active ? { ...this.active } : null, morale: Math.round(this.morale), influence: this.influence, done: this.done, log: [...(this.log ?? [])].reverse(),   // v2.9: why it moved, newest first
      givers: this.givers().map(({ s, i }) => ({ i, name: s.name, trait: s.trait })) };
  }
  marker() { const q = this.active; return q && q.x !== undefined ? { x: q.x, z: q.z, name: q.title } : null; }

  // ------------------------------------------------------------------ save / load (plain JSON)
  serialize() { return { active: this.active ? { ...this.active, reward: { ...this.active.reward } } : null, morale: this.morale, influence: this.influence, done: this.done, n: this.n }; }
  restore(d) {
    if (!d) return;
    if (this.active) this.#cleanup();
    this.morale = Number.isFinite(d.morale) ? d.morale : 50; this.influence = d.influence ?? 0; this.done = d.done ?? 0; this.n = d.n ?? 0;
    this.active = d.active && d.active.kind ? { ...d.active } : null;
    if (this.active) this.#begin(this.active, false); else this.#pill();
  }
}
