// SideQuestSystem.js – v2.5f Step 4: the Dead Harvest weapon side quests in the world (rules: SideQuestRules.js).
//
//   board     every ContractSystem Quest Board has a "Side jobs" tab: accept (one at a time, as in Dead Harvest), track,
//             drop, and turn in a fetched item (any board takes it).
//   fetch     a glowing marker on the item; E picks it up; any Quest Board turns it in.
//   search    the clue first (E), then the steel locker at the gun spot (E opens it once you hold the clue).
//   clear     the pack (quest `need`, less what you already killed) gathers on the spot when you come within 70 m; each
//             of THEIR kills counts (ZombieManager.onKill → z.sq). If they wander off / despawn, the rest re-gather.
//   hold      a painted ring (terrain-hugging, Dead Harvest sawhorses round it); progress only counts while you stand in it
//             (on foot); `wave` walkers come when you first step in, `wave2` at the half-way mark.
//   award     Arsenal gun DR_GUN[id] (weapon.grantArm) – or, if you already own it, DUPLICATE_PAY.
// No extra lights; the markers use two shared materials and are only in the scene while their quest is active.
// Save: SaveSystem key `sq` (Dead Harvest shape, delta – omitted until a side quest is touched).
import * as THREE from 'three';
import { makeSideQuestRules, DR_SQ_DEFS, DR_GUN, DUPLICATE_PAY } from './SideQuestRules.js';
import { instanceProps, sawhorseParts } from './DHProps.js';
import { ARSENAL } from './Arsenal.js';

const esc = (s) => String(s).replace(/[&<>"]/g, (c) => ({ '&': '&amp;', '<': '&lt;', '>': '&gt;', '"': '&quot;' })[c]);
const TYPE_LABEL = { fetch: 'Fetch', search: 'Search', clear: 'Clear', hold: 'Hold the ring' };
export const SQ_RT = { gather: 70, take: 2.4, locker: 2.4, waveR: [16, 21] };

export class SideQuestSystem extends EventTarget {
  /** @param {object} o { scene, zombies, weapon, game, hud, map, controller, heightAt, audio, contracts } — events: 'changed' */
  constructor(o) {
    super();
    Object.assign(this, o);
    this.rules = makeSideQuestRules(DR_SQ_DEFS, () => this.#nearestBoard());
    this.state = this.rules.sqBlank();
    this.rt = { pack: new Set(), w1: false, w2: false, id: '' };
    this.group = new THREE.Group(); this.group.name = 'SideQuests'; this.scene?.add(this.group);
    this.mats = {
      glow: new THREE.MeshBasicMaterial({ color: new THREE.Color(2.4, 1.6, 0.5), toneMapped: true }),
      paper: new THREE.MeshStandardMaterial({ color: 0xe4dec8, roughness: 0.85 }),
      steel: new THREE.MeshStandardMaterial({ color: 0x5c6166, roughness: 0.5, metalness: 0.6 }),
      paint: new THREE.MeshBasicMaterial({ color: 0xc8402a, transparent: true, opacity: 0.85, depthWrite: false, polygonOffset: true, polygonOffsetFactor: -2 }),
    };
    this._ePrev = false; this._pillT = 0;
    this.pill = typeof document !== 'undefined' ? Object.assign(document.createElement('div'), { id: 'sqpill' }) : null;
    if (!this.pill?.classList) this.pill = null;   // (no DOM in node tests)
    if (this.pill) { document.body.appendChild(this.pill); if (!document.getElementById('sqcss')) document.head.appendChild(Object.assign(document.createElement('style'), { id: 'sqcss', textContent: CSS })); }
  }

  get defs() { return this.rules.SQ_DEFS; }
  get active() { return this.state.active ? this.rules.sqById(this.state.active) : null; }

  // ------------------------------------------------------------------------------------------------ board (ContractSystem tab)
  boardHtml() {
    const s = this.state, act = this.state.active, p = this.controller?.position ?? { x: 0, z: 0 };
    const cards = this.defs.map((q) => {
      const st = s.quests[q.id], gun = ARSENAL[DR_GUN[q.id]], own = this.weapon?.owned?.has?.(DR_GUN[q.id]);
      const at = q.spot ?? q.clue, dist = Math.round(Math.hypot(at.x - p.x, at.z - p.z));
      let btns = '';
      if (st.st === 'available') btns = `<button class="go" data-sq="accept" data-id="${q.id}" ${act ? 'disabled' : ''}>Accept</button>`;
      else if (st.st === 'active') btns = `${q.type === 'fetch' && st.item ? `<button class="go" data-sq="turnin" data-id="${q.id}">Turn in</button>` : ''}<button data-sq="track" data-id="${q.id}">Track</button><button data-sq="drop" data-id="${q.id}">Drop</button>`;
      const line = st.st === 'active' ? this.rules.sqLine(s) : st.st === 'complete' ? 'Complete' : `${dist} m · ${esc(q.where)}`;
      return `<div class="card ${st.st === 'complete' ? 'done' : ''}"><div class="k">${TYPE_LABEL[q.type]} · ${esc(q.landmark)}</div><div class="t">${st.st === 'complete' ? '✓ ' : ''}${esc(q.name)}</div>
        <p>${esc(q.hook)}</p><div class="rw">Reward: ${esc(gun?.name ?? DR_GUN[q.id])}${own && st.st !== 'complete' ? ` (you have one – pays ${DUPLICATE_PAY.ammo} Ammo + ${DUPLICATE_PAY.materials} Materials)` : ''}</div>
        <div class="st ${st.st === 'complete' ? 'ready' : ''}">${esc(line)}</div><div class="row">${btns}</div></div>`;
    }).join('');
    const done = this.defs.filter((q) => s.quests[q.id].st === 'complete').length;
    return `<div class="empty" style="padding-top:4px">Side jobs: one at a time. Each one unlocks its gun for good – a second way into the Arsenal beside Trust. ${done}/${this.defs.length} done.</div>${cards}`;
  }
  /** a board button: accept / drop / track / turnin → the flash text */
  boardAction(kind, id) {
    const q = this.rules.sqById(id); if (!q) return '';
    if (kind === 'track') { const m = this.rules.sqMarker(this.state); if (m) this.map?.setWaypoint?.(m, { silent: true }); return 'Waypoint set — follow the compass'; }
    const r = this.#do({ type: kind, id });
    if (kind === 'accept') {
      if (!r.ok) return r.why === 'busy' ? `Finish or drop “${this.active?.name}” first` : r.why === 'done' ? 'Already done' : 'Can’t take that';
      const m = this.rules.sqMarker(this.state); if (m) this.map?.setWaypoint?.(m, { silent: true });
      return `Accepted: ${q.name} — waypoint set`;
    }
    if (kind === 'drop') return r.ok ? `Dropped: ${q.name}` : '';
    if (kind === 'turnin') return r.ok ? `${q.name} — done` : 'You don’t have it';
    return '';
  }

  // ------------------------------------------------------------------------------------------------ reduce + award
  #do(ev) {
    const r = this.rules.sqReduce(this.state, ev);
    if (!r.ok) return r;
    const was = this.state.active;
    this.state = r.state;
    if (ev.type === 'accept' || ev.type === 'drop' || r.award) this.#teardown();
    if (r.award) this.#award(r.award);
    if (ev.type === 'take') { const q = this.rules.sqById(ev.id); this.hud?.toast?.(`Picked up ${q.item ?? 'it'} — ${q.type === 'fetch' ? 'take it to any Quest Board' : 'now open the locker'}`); const m = this.rules.sqMarker(this.state); if (m) this.map?.setWaypoint?.(m, { silent: true }); }
    if (ev.type !== 'hold' || r.award) this.dispatchEvent(new CustomEvent('changed'));
    void was;
    return r;
  }
  #award(id) {
    const gun = DR_GUN[id], q = this.rules.sqById(id);
    const fresh = this.weapon?.grantArm?.(gun);
    if (fresh) this.hud?.toast?.(`${q.name} — done. The ${ARSENAL[gun]?.name ?? gun} is yours (Arsenal slot 4).`);
    else { for (const [k, n] of Object.entries(DUPLICATE_PAY)) this.game?.addResource?.(k, n); this.hud?.toast?.(`${q.name} — done. You already have that gun: +${DUPLICATE_PAY.ammo} Ammo, +${DUPLICATE_PAY.materials} Materials.`); }
    this.audio?.pickup?.(); this.hud?.progress?.(0);
    const w = this.map?.waypoint, m = q.spot ?? q.gun; if (w && m && Math.hypot(w.x - m.x, w.z - m.z) < 40) this.map.setWaypoint(null, { silent: true });
  }

  // ------------------------------------------------------------------------------------------------ world
  onKill(z) {
    if (!z?.sq) return;
    const id = z.sq; z.sq = undefined; this.rt.pack.delete(z);
    if (this.state.active !== id) return;
    const r = this.#do({ type: 'kill', id });
    if (r.ok && !r.award) { const q = this.rules.sqById(id); this.hud?.toast?.(`${this.state.quests[id].prog}/${q.need} cleared`); }
  }
  #nearestBoard() {
    const p = this.controller?.position ?? { x: 0, z: 0 }; let best = null, d = Infinity;
    for (const B of this.contracts?.boards ?? []) if (B.pos) { const k = Math.hypot(B.pos.x - p.x, B.pos.z - p.z); if (k < d) { d = k; best = { x: B.pos.x, z: B.pos.z }; } }
    return best;
  }
  #y(x, z) { return this.heightAt?.(x, z) ?? 0; }
  #teardown() {
    for (const z of this.rt.pack) z.sq = undefined;
    this.rt = { pack: new Set(), w1: false, w2: false, id: '' };
    for (const o of [...this.group.children]) { this.group.remove(o); o.traverse?.((m) => { if (m.geometry && !m.userData.shared) m.geometry.dispose?.(); }); }
  }
  /** the active quest's props (built when it becomes active / after a load) */
  #props(q) {
    this.rt.id = q.id;
    const st = this.state.quests[q.id];
    if ((q.type === 'fetch' || q.type === 'search') && !st.item) {
      const g = new THREE.Group(); g.name = 'SQClue_NoCol';
      const paper = new THREE.Mesh(new THREE.BoxGeometry(0.32, 0.03, 0.24), this.mats.paper); paper.position.y = 0.95; paper.rotation.y = 0.4; g.add(paper);
      const post = new THREE.Mesh(new THREE.CylinderGeometry(0.03, 0.04, 0.95, 6), this.mats.steel); post.position.y = 0.47; g.add(post);
      const glow = new THREE.Mesh(new THREE.SphereGeometry(0.07, 8, 6), this.mats.glow); glow.position.y = 1.12; g.add(glow);
      g.position.set(q.clue.x, this.#y(q.clue.x, q.clue.z), q.clue.z); this.group.add(g); this.rt.clue = g;
    }
    if (q.type === 'search') {
      const L = new THREE.Group(); L.name = 'SQLocker_NoCol';
      const box = new THREE.Mesh(new THREE.BoxGeometry(0.62, 1.8, 0.5), this.mats.steel); box.position.y = 0.9; L.add(box);
      const lamp = new THREE.Mesh(new THREE.BoxGeometry(0.08, 0.08, 0.02), this.mats.glow); lamp.position.set(0.2, 1.25, 0.26); L.add(lamp);
      L.position.set(q.gun.x, this.#y(q.gun.x, q.gun.z), q.gun.z); this.group.add(L); this.rt.locker = L;
    }
    if (q.type === 'hold' || q.type === 'clear') {
      if (q.type === 'hold') this.group.add(this.#ring(q.spot.x, q.spot.z, q.radius));
      const r = (q.radius ?? 4) + 2.2, horses = [0, 1, 2, 3].map((k) => { const a = k * Math.PI / 2 + 0.6, x = q.spot.x + Math.cos(a) * r, z = q.spot.z + Math.sin(a) * r; return { x, y: this.#y(x, z), z, ry: -a }; });
      const set = instanceProps(sawhorseParts(), horses, 'SQSawhorse'); for (const m of set.meshes) { m.count = horses.length; } this.group.add(set.group);
    }
  }
  #ring(cx, cz, R) {
    const seg = 64, P = [], I = [];
    for (let i = 0; i <= seg; i++) { const a = (i / seg) * Math.PI * 2; for (const r of [R - 0.28, R]) { const x = cx + Math.cos(a) * r, z = cz + Math.sin(a) * r; P.push(x, this.#y(x, z) + 0.04, z); } }
    for (let i = 0; i < seg; i++) { const a = i * 2; I.push(a, a + 2, a + 1, a + 1, a + 2, a + 3); }
    const g = new THREE.BufferGeometry(); g.setAttribute('position', new THREE.Float32BufferAttribute(P, 3)); g.setIndex(I); g.computeVertexNormals?.();
    const m = new THREE.Mesh(g, this.mats.paint); m.name = 'SQRing_NoCol'; m.renderOrder = 3; return m;
  }
  async #spawn(q, n, rMin, rMax) {
    const p = this.controller.position;
    for (let k = 0; k < n; k++) {
      const a = (k / Math.max(1, n)) * Math.PI * 2 + Math.atan2(p.z - q.spot.z, p.x - q.spot.x) + Math.PI * 0.6, d = rMin + ((k * 37) % 10) / 10 * (rMax - rMin);
      const at = new THREE.Vector3(q.spot.x + Math.cos(a) * d, 0, q.spot.z + Math.sin(a) * d); at.y = this.#y(at.x, at.z);
      try { const z = await this.zombies.addSpecial('walker', at); if (this.state.active !== q.id) return; z.sq = q.id; this.rt.pack.add(z); } catch { /* model failed */ }
    }
  }

  update(dt, { paused = false, driving = false } = {}) {
    const q = this.active;
    if (this.pill) { const line = this.rules.sqLine(this.state); this.pill.classList.toggle('show', !!line); if (line && this.pill.textContent !== line) this.pill.textContent = line; }
    if (!q || paused) { this._ePrev = !!this.controller?.keys?.has('KeyE'); return; }
    if (this.rt.id !== q.id) { this.#teardown(); this.#props(q); }
    const p = this.controller.position, st = this.state.quests[q.id];
    const k = !!this.controller.keys?.has('KeyE'), pressed = k && !this._ePrev; this._ePrev = k;
    if (driving) return;
    if (this.rt.clue) this.rt.clue.children[2].position.y = 1.12 + Math.sin(performance.now() / 300) * 0.04;
    if ((q.type === 'fetch' || q.type === 'search') && !st.item && Math.hypot(p.x - q.clue.x, p.z - q.clue.z) < SQ_RT.take) {
      this.hud?.prompt?.(`<kbd>E</kbd> — pick up ${esc(q.item ?? 'it')}`, q.name, 'interact');
      if (pressed) { this.#do({ type: 'take', id: q.id }); if (this.rt.clue) { this.group.remove(this.rt.clue); this.rt.clue = null; } }
    }
    if (q.type === 'search' && Math.hypot(p.x - q.gun.x, p.z - q.gun.z) < SQ_RT.locker) {
      const can = this.rules.sqCanOpen(this.state, q.id);
      this.hud?.prompt?.(can ? '<kbd>E</kbd> — open the locker' : 'Locked — side quest', can ? q.name : `Find ${q.item ?? 'the clue'} first`, can ? 'interact' : null);
      if (pressed && can) this.#do({ type: 'open', id: q.id });
    }
    if (q.type === 'clear') {
      for (const z of this.rt.pack) if (z.dead || (this.zombies.zombies && !this.zombies.zombies.includes(z))) { this.rt.pack.delete(z); z.sq = undefined; }
      const left = q.need - st.prog, near = Math.hypot(p.x - q.spot.x, p.z - q.spot.z) < SQ_RT.gather;
      if (near && left > 0 && this.rt.pack.size === 0 && !this.rt.spawning) { this.rt.spawning = true; this.#spawn(q, left, 2.5, 5).finally(() => { this.rt.spawning = false; }); }
    }
    if (q.type === 'hold') {
      const inside = Math.hypot(p.x - q.spot.x, p.z - q.spot.z) <= q.radius;
      if (inside && !this.rt.w1) { this.rt.w1 = true; this.#spawn(q, q.wave, ...SQ_RT.waveR); this.hud?.toast?.(`${q.name}: hold the ring — ${q.need} s`); }
      if (inside && !this.rt.w2 && st.prog >= q.need / 2) { this.rt.w2 = true; this.#spawn(q, q.wave2, ...SQ_RT.waveR); }
      this.#do({ type: 'hold', id: q.id, dt, inside });
      if (inside) this.hud?.progress?.(Math.min(1, this.state.quests[q.id]?.prog / q.need || 0)); else if (this.rt.in) this.hud?.progress?.(0);
      this.rt.in = inside;
    }
  }

  // ------------------------------------------------------------------------------------------------ save
  serialize() { return this.rules.sqSave(this.state) ?? undefined; }
  restore(d) { this.#teardown(); this.state = this.rules.sqLoad(d); }
}

const CSS = `#sqpill { position: fixed; left: 12px; top: 156px; z-index: 7; pointer-events: none; max-width: min(300px, 60vw); font: 600 11px "Segoe UI", system-ui, sans-serif;
  color: #f0e6cc; background: rgba(18,16,12,.62); border: 1px solid rgba(201,162,92,.55); border-radius: 4px; padding: 5px 8px; text-shadow: 0 1px 2px #000; display: none; }
#sqpill.show { display: block; } body.touch #sqpill { top: 176px; font-size: 10px; } body.driving #sqpill { display: none; }
#drq .card.done { opacity: .6; }`;
