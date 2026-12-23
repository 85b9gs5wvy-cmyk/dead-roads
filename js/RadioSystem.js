// RadioSystem.js – Phase 6: the hand-held radio.
//
//   Every few minutes of play the radio crackles (AudioDirector.radio) and a transmission is subtitled on the HUD:
//   • Survivor distress call – someone is cornered at the Gas Station or the Outpost with zombies around them.
//     Get there (the call marks itself on the map + compass), kill every zombie in the pack, then talk to them
//     (E) to invite them into your community – the way to replace survivors you have lost.
//     If you take too long, or the zombies get them, the channel goes quiet.
//   • Wandering trader – sets up at the Gas Station or the Outpost for a while. Talk (E) to swap surplus
//     Food / Materials (and other goods) for Ammo, Meds or Fuel.
//   trigger(type?) starts a call immediately (Cheat Menu "Trigger radio call").
//   v2.5b: gridHook (GridSystem) – while the county grid is down and nobody has said where the substation is, the next
//   transmission is the line crew (type 'grid'); its ⚡ marker joins mapMarkers(). broadcast() lets the grid (surges,
//   energising) speak on the radio without starting an event.
import * as THREE from 'three';
import { NpcActor, SURVIVOR_URL, lookFor } from './FollowerSystem.js';
import { QUIRKS, nextPerson } from './Survivors.js';   // v2.9

// v2.9.1: the radio regulars + generated people live in Survivors.js (PEOPLE, nextPerson) – nobody is offered twice
const TRADERS = ['Old Mercer', 'Sal “Two-Cans” Ruiz', 'Birdie Hollis', 'The Deacon'];
const RES = { food: 'Food', meds: 'Meds', materials: 'Materials', fuel: 'Fuel', ammo: 'Ammo' };
const OFFERS = [
  { give: { food: 3 }, get: { ammo: 8 } },
  { give: { materials: 4 }, get: { ammo: 10 } },
  { give: { food: 4 }, get: { meds: 2 } },
  { give: { materials: 3 }, get: { meds: 1 } },
  { give: { food: 2, materials: 2 }, get: { fuel: 2 } },
  { give: { materials: 5 }, get: { fuel: 2 } },
  { give: { ammo: 10 }, get: { food: 4 } },
  { give: { meds: 2 }, get: { materials: 5 } },
  { give: { fuel: 2 }, get: { food: 4, ammo: 4 } },
];
const CALL = { first: 150, min: 210, max: 330 };     // seconds of (unpaused) play between transmissions
const DISTRESS_TIME = 420, TRADER_TIME = 360;

const CSS = `
#p6trade { position: fixed; inset: 0; z-index: 33; display: none; place-items: center; background: rgba(8,7,6,.6); font-family: "Segoe UI", system-ui, sans-serif; color: #e9e1d2; }
#p6trade.show { display: grid; }
#p6trade .panel { width: min(440px, 94vw); max-height: 92vh; overflow: auto; background: rgba(18,16,13,.97); border: 1px solid rgba(233,225,210,.18); border-top: 3px solid #f0c35a; padding: 16px 18px; }
#p6trade h3 { margin: 0; font-size: 18px; font-weight: 600; } #p6trade h3 small { display: block; font-size: 10px; letter-spacing: .25em; text-transform: uppercase; color: #f0c35a; margin-top: 3px; }
#p6trade .quote { font-style: italic; color: rgba(233,225,210,.6); font-size: 12px; margin: 10px 0 12px; }
#p6trade .offer { display: grid; grid-template-columns: 1fr auto; align-items: center; gap: 10px; padding: 9px 0; border-top: 1px solid rgba(233,225,210,.08); font-size: 13px; }
#p6trade .offer small { display: block; color: rgba(233,225,210,.45); font-size: 10px; letter-spacing: .1em; }
#p6trade .give { color: #e3a07a; } #p6trade .get { color: #9fd9a8; }
#p6trade button { cursor: pointer; padding: 8px 14px; background: rgba(233,225,210,.06); border: 1px solid rgba(233,225,210,.25); color: #e9e1d2;
  font: 600 10px "Segoe UI", system-ui, sans-serif; letter-spacing: .14em; text-transform: uppercase; }
#p6trade button:not(:disabled):hover { border-color: #f0c35a; background: rgba(240,195,90,.12); } #p6trade button:disabled { opacity: .35; cursor: default; }
#p6trade .stock { display: flex; flex-wrap: wrap; gap: 4px 14px; font-size: 11px; color: rgba(233,225,210,.55); margin: 12px 0 10px; }
#p6trade .stock b { color: #e9e1d2; margin-left: 4px; }
#p6trade .foot { display: flex; justify-content: flex-end; margin-top: 6px; }
`;

const fmt = (o) => Object.entries(o).map(([k, n]) => `${n} ${RES[k]}`).join(' + ');
const pick = (a) => a[Math.floor(Math.random() * a.length)];

export class RadioSystem extends EventTarget {
  /**
   * @param {object} o { scene, loader, zombies, community, game, hud, audio, controller, camera, map, dayNight,
   *                     sites: { gas: {name, center, survivor, trader, yaw}, outpost: {...} }, onOpen(), onClose() }
   * Events: 'changed' (event started / ended / recruited / traded – save moment)
   */
  constructor(o) {
    super();
    Object.assign(this, o);
    this.timer = CALL.first;
    this.count = 0;
    this.ev = null;               // active event
    this.pool = null;             // hidden zombies reused for distress calls
    this._ePrev = false;
    const st = document.createElement('style'); st.textContent = CSS; document.head.appendChild(st);
    this.panel = document.createElement('div'); this.panel.id = 'p6trade'; document.body.appendChild(this.panel);
    this.panel.addEventListener('pointerdown', (e) => { if (e.target === this.panel) this.closeTrade(); });
  }

  get isTrading() { return this.panel.classList.contains('show'); }

  /** markers for MapSystem / the compass */
  mapMarkers() {
    const out = [...(this.gridHook?.markers?.() ?? []), ...(this.eventsHook?.markers?.() ?? [])];   // v2.5b: the substation while the grid is down · v2.6: world events
    const e = this.ev; if (!e || e.phase === 'done') return out;
    const p = e.actor?.pos ?? e.site.survivor;
    out.push({ x: p.x, z: p.z, kind: e.type === 'trader' ? 'trader' : 'sos', label: e.type === 'trader' ? e.trader : e.person.name.split(' ')[0] });
    return out;
  }

  /** v2.5b: a one-off transmission (crackle + subtitle) that is not an event – the grid's surge / energising news */
  broadcast(speaker, text, seconds = 7) { this.audio?.radio(Math.min(5, seconds * 0.6)); this.hud.subtitle(speaker, text, seconds); }

  // ------------------------------------------------------------------ starting calls
  async trigger(type = null) {
    // v2.5b: the county grid is down and nobody has told you where the substation is → the line crew comes on
    if (type === 'grid' || (!type && this.gridHook?.wantsCall())) {
      if (!this.gridHook) return null;
      this.timer = CALL.min + Math.random() * (CALL.max - CALL.min);
      this.gridHook.call(this); return 'grid';
    }
    // v1.8: some calls are a community member radioing in with a personal request (QuestSystem)
    if (type === 'quest' || (!type && this.questHook?.canOffer() && Math.random() < 0.35)) {
      this.timer = CALL.min + Math.random() * (CALL.max - CALL.min);
      if (this.questHook?.offerByRadio()) return 'quest';
      if (type === 'quest') return null;
    }
    if (this.ev) this.#end(true);
    type ??= this.count % 3 === 1 ? 'trader' : (Math.random() < 0.6 + (this.distressBias?.() ?? 0) ? 'distress' : 'trader');   // v2.9.4: a Radio Room hears more distress calls
    this.count++;
    this.timer = CALL.min + Math.random() * (CALL.max - CALL.min);
    const siteKey = pick(Object.keys(this.sites));
    // v2.9.1 (B2): some distress calls come from someone holed up inside a house or a city building (holdouts())
    const hold = type === 'distress' && Math.random() < 0.45 ? pick(this.holdouts?.() ?? []) ?? null : null;
    if (hold) await this.#startDistress('holdout', null, hold);
    else if (type === 'distress') await this.#startDistress(siteKey);
    else await this.#startTrader(siteKey);
    return type;
  }

  async #startDistress(siteKey, saved = null, holdSite = null) {
    const site = holdSite ?? this.sites[siteKey];
    if (!site) return;
    const taken = new Set([...this.community.survivors.map((s) => s.name), ...(this.community.offered ?? [])]);
    const person = saved?.person ?? { ...(nextPerson(taken) ?? { name: 'A stranger', trait: 'Runner', bio: 'Won’t say much about before.' }), id: `d${Date.now().toString(36)}` };
    this.community.offered?.add(person.name);   // v2.9.1: offered once per game
    const ev = this.ev = { type: 'distress', siteKey, site, person, t: saved?.t ?? DISTRESS_TIME * (site.holdout ? 1.3 : 1), phase: saved?.phase ?? 'calling', zombies: [] };
    const first = person.name.split(' ')[0];
    if (!saved) {
      this.audio?.radio(5);
      this.hud.subtitle('Radio · distress call', site.holdout ? `“…anyone… this is ${first}. I'm holed up inside ${site.name} — they're at the door, I can hear them…”` : `“…anyone on this channel… this is ${first}. I'm stuck at the ${site.name} — they're all around me… please…”`, 8);
      this.#markMap(site.survivor);
    }
    const actor = await this.#actor(lookFor(person.id), person.name);
    if (this.ev !== ev) { actor?.dispose(); return; }
    ev.actor = actor;
    if (actor) {
      actor.placeAt(site.survivor, site.yaw); if (actor.gun) actor.gun.visible = false;
      actor.npc.hidden = true; actor.health = 100;
      actor.onHurt = (amount) => {
        if (ev.phase !== 'calling' || this.game.cheats.god) return;
        actor.health -= amount * 0.55;
        if (actor.busyT <= 0) { actor.play('Hit', 0.05); actor.busyT = 0.35; }
        if (actor.health <= 0) this.#distressLost('killed');
      };
      this.zombies.npcs.push(actor.npc);
      actor.play(ev.phase === 'rescued' ? 'Idle' : 'Wave', 0);
    }
    if (ev.phase === 'calling') {
      this.pool ??= await this.zombies.addPool(7, ['walker', 'walker', 'sprinter', 'walker', 'walker', 'walker', 'walker']);
      if (this.ev !== ev) return;
      const free = this.pool.filter((z) => z.state === 'Dead');
      const n = Math.min(free.length, 4 + Math.min(2, Math.floor((this.dayNight?.day ?? 1) / 2)));
      for (let i = 0; i < n; i++) {
        const a = (i / n) * Math.PI * 2 + Math.random() * 0.5, r = 5 + Math.random() * 3.5;
        const c = site.pack ?? site.survivor;   // v2.9.1: a holdout's pack crowds the door outside, not the room inside
        const pos = new THREE.Vector3(c.x + Math.sin(a) * r, 0, c.z + Math.cos(a) * r);
        this.zombies.deploy(free[i], pos, c);
        ev.zombies.push(free[i]);
      }
    }
    this.dispatchEvent(new CustomEvent('changed'));
  }

  async #startTrader(siteKey, saved = null) {
    const site = this.sites[siteKey];
    const offers = saved?.offers ?? [...OFFERS].sort(() => Math.random() - 0.5).slice(0, 4).map((o) => ({ ...o, left: 2 }));
    const ev = this.ev = { type: 'trader', siteKey, site, trader: saved?.trader ?? pick(TRADERS), offers, t: saved?.t ?? TRADER_TIME, phase: 'open' };
    if (!saved) {
      this.audio?.radio(4);
      this.hud.subtitle('Radio · open channel', `“This is ${ev.trader}. I'm set up at the ${site.name} for a spell. Got ammo, meds, gas — bring food or building stuff.”`, 8);
      this.#markMap(site.trader);
    }
    const actor = await this.#actor({ jacket: 0x4a5536, cap: 0x6e4a2a, hair: 0x6b6b6b, skin: 0xc49a7e, capOn: true, pack: 0x8a7650 }, ev.trader);
    if (this.ev !== ev) { actor?.dispose(); return; }
    ev.actor = actor;
    if (actor) { actor.placeAt(site.trader, site.yaw); if (actor.pack) actor.pack.visible = true; actor.play('Idle', 0); }
    this.dispatchEvent(new CustomEvent('changed'));
  }

  async #actor(look, name) {
    let inst = null;
    try { inst = await this.loader.load(SURVIVOR_URL); } catch { return null; }
    if (!inst) return null;
    if (inst.mixer) this.loader.mixers?.delete(inst.mixer);
    return new NpcActor(inst, { scene: this.scene, zombies: this.zombies, look, name });
  }

  #markMap(p) {
    if (this.map && !this.map.waypoint) { this.map.setWaypoint(p, { silent: true }); this.hud.toast('Radio contact marked on your map (M)'); }
    else this.hud.toast('Radio contact — check the map (M)');
  }

  #end(quiet = false) {
    const e = this.ev; if (!e) return;
    if (e.actor) {
      const i = this.zombies.npcs.indexOf(e.actor.npc); if (i >= 0) this.zombies.npcs.splice(i, 1);
      e.actor.dispose();
    }
    if (this.map?.waypoint && e.site && Math.hypot(this.map.waypoint.x - (e.type === 'trader' ? e.site.trader.x : e.site.survivor.x), this.map.waypoint.z - (e.type === 'trader' ? e.site.trader.z : e.site.survivor.z)) < 6) this.map.setWaypoint(null, { silent: true });
    if (this.isTrading) this.closeTrade();
    this.ev = null;
    if (!quiet) this.dispatchEvent(new CustomEvent('changed'));
  }

  #distressLost(why) {
    const e = this.ev; if (!e) return;
    const first = e.person.name.split(' ')[0];
    if (why === 'killed') { e.actor?.play('Death', 0.1); if (e.actor) { e.actor.dead = true; e.actor.busyT = 99; e.actor.npc.alive = false; } this.hud.subtitle('Radio', `…static. ${first} didn't make it.`, 6); }
    else { this.audio?.radio(1.5); this.hud.subtitle('Radio', `…the channel goes quiet. Whoever ${first} was, they're on their own now.`, 6); }
    e.phase = 'done';
    // leave the body for a moment, then clean up
    setTimeout(() => { if (this.ev === e) this.#end(); }, why === 'killed' ? 20000 : 0);
  }

  // ------------------------------------------------------------------ trading
  openTrade() {
    const e = this.ev; if (!e || e.type !== 'trader') return;
    const res = this.game.resources;
    const can = (o) => o.left > 0 && Object.entries(o.give).every(([k, n]) => (res[k] ?? 0) >= n);
    this.panel.innerHTML = `<div class="panel">
      <h3>${e.trader}<small>Wandering trader · ${e.site.name} · leaves in ${Math.ceil(e.t / 60)} min</small></h3>
      <div class="quote">“Fair trades only. Nobody's got time to haggle out here.”</div>
      ${e.offers.map((o, i) => `<div class="offer"><div><span class="give">${fmt(o.give)}</span> → <span class="get">${fmt(o.get)}</span>
        <small>${o.left > 0 ? `${o.left} left` : 'sold out'}</small></div><button data-i="${i}" ${can(o) ? '' : 'disabled'}>Trade</button></div>`).join('')}
      <div class="stock">Your stockpile:${Object.entries(RES).map(([k, l]) => `<span>${l}<b>${res[k] ?? 0}</b></span>`).join('')}</div>
      <div class="foot"><button data-close>Done</button></div></div>`;
    this.panel.querySelectorAll('[data-i]').forEach((b) => b.addEventListener('click', (ev) => { ev.stopPropagation(); this.#trade(+b.dataset.i); }));
    this.panel.querySelector('[data-close]').addEventListener('click', (ev) => { ev.stopPropagation(); this.closeTrade(); });
    if (!this.isTrading) { this.panel.classList.add('show'); this.onOpen?.(); }
  }

  closeTrade() { if (!this.isTrading) return; this.panel.classList.remove('show'); this.onClose?.(); }

  #trade(i) {
    const o = this.ev?.offers[i]; if (!o || o.left <= 0) return;
    for (const [k, n] of Object.entries(o.give)) if ((this.game.resources[k] ?? 0) < n) return;
    for (const [k, n] of Object.entries(o.give)) this.game.addResource(k, -n);
    for (const [k, n] of Object.entries(o.get)) this.game.addResource(k, n);
    o.left--;
    this.audio?.trade();
    this.hud.toast(`Traded ${fmt(o.give)} for ${fmt(o.get)}`);
    this.dispatchEvent(new CustomEvent('changed'));
    this.openTrade();
  }

  // ------------------------------------------------------------------ update
  update(dt, { paused = false, driving = false } = {}) {
    if (paused) return;
    if (!this.ev) {
      this.timer -= dt * (this.rateMul?.() ?? 1);   // v2.9.1: a Radio Ham at home → calls 25 % sooner
      if (this.timer <= 0) this.trigger();
      return;
    }
    const e = this.ev, a = e.actor;
    a?.update(dt);
    e.t -= dt;
    const p = this.controller.position;
    if (e.type === 'trader') {
      if (a) { a.face(p, dt, 1.5); a.place(); }
      if (e.t <= 60 && !e.warned) { e.warned = true; this.hud.toast(`${e.trader} is packing up — one minute left to trade`); }
      if (e.t <= 0) { this.hud.toast(`${e.trader} has moved on`); this.#end(); return; }
      this.#interact(driving, a, `<kbd>E</kbd> — trade with ${e.trader}`, `${e.offers.filter((o) => o.left > 0).length} offers · leaves in ${Math.ceil(e.t / 60)} min`, () => this.openTrade());
      return;
    }
    // ---- distress
    if (e.phase === 'done') return;
    if (!a) return;
    const near = Math.hypot(p.x - a.pos.x, p.z - a.pos.z);
    if (e.phase === 'calling') {
      if (near < 45) a.npc.hidden = false;               // the pack only turns on them once you are close
      const left = e.zombies.filter((z) => z.state !== 'Dead').length;
      const threat = this.zombies.nearestThreat(a.pos, 2.0);
      if (threat && !a.npc.hidden) {                     // fights back with bare hands
        a.face(threat.zombie.pos, dt, 8); a.cd = Math.max(0, (a.cd ?? 0) - dt);
        if (a.cd <= 0) { a.cd = 1.3; a.play('Melee', 0.1); a.busyT = 0.7; const z = threat.zombie;
          setTimeout(() => { if (z.state !== 'Dead' && !a.dead) this.zombies.damage(z, 22, new THREE.Vector3(z.pos.x, z.pos.y + 1.3, z.pos.z), new THREE.Vector3(z.pos.x - a.pos.x, 0, z.pos.z - a.pos.z).normalize(), false, a.npc); }, 300); }
      } else if (a.busyT <= 0) { a.play(near < 45 ? 'Guard' : 'Wave', 0.3, false); if (near < 60) a.face(p, dt, 2); }
      a.place();
      if (left === 0 && e.zombies.length && near < 45) {
        e.phase = 'rescued'; a.npc.hidden = true; a.busyT = 0; a.play('Idle', 0.3, false);
        this.hud.subtitle(e.person.name, '“They’re down? …God. Thank you. I didn’t think anyone was listening.”', 6);
        this.dispatchEvent(new CustomEvent('changed'));
      }
      if (e.t <= 0) this.#distressLost('timeout');
      return;
    }
    if (e.phase === 'rescued') {
      if (near > 2.5 && near < 12) { a.moveToward(p, 1.3, dt); a.locomote(); } else { a.speed = 0; a.face(p, dt, 3); a.locomote(); a.place(); }
      const first = e.person.name.split(' ')[0];
      this.#interact(driving, a, `<kbd>E</kbd> — invite ${first} to join the community`, `${e.person.trait} · ${e.person.bio}`, () => this.#recruit());
      if (e.t <= -180) this.#distressLost('timeout');      // wandered off
    }
  }

  #recruit() {
    const e = this.ev; if (!e || e.phase !== 'rescued') return;
    if (this.onOffer) {   // v2.9.1 (B2): the recruit card – Recruit / Give supplies / Turn away (main.js decides and acts)
      if (e.offering) return; e.offering = true;
      this.hud.prompt(null);
      this.onOffer(e.person, 'radio', () => { e.phase = 'done'; this.#end(); });
      return;
    }
    const s = this.community.addSurvivor(e.person);
    const first = e.person.name.split(' ')[0];
    if (!s) { this.hud.toast(`No bed for anyone else (${this.community.living.length} living · room for ${this.community.limit?.() ?? '—'}) — build a bigger Sleeping Area, move home or raise your cap`); this.hud.subtitle(e.person.name, '“I understand. Good luck out there.”', 5); }
    else {
      this.hud.banner(`${e.person.name} joined`, [`${e.person.trait}${s.quirk ? ` · ${QUIRKS[s.quirk]?.name}` : ''} · ${e.person.bio}`, `${first} heads to the safehouse — find them on guard there, or in the Tab menu`]);
      this.audio?.upgrade();
    }
    e.phase = 'done';
    this.#end();
  }

  #dropPrompt() { if (!this._said) return; const sh = this.hud.el?.promptMain?.innerHTML; if (sh === undefined || sh === this._said) this.hud.prompt(null); this._said = null; }
  #interact(driving, a, main, sub, act) {
    const c = this.controller, k = c.keys.has('KeyE'), pressed = k && !this._ePrev; this._ePrev = k;
    if (driving || !a || !c.enabled || this.game.dead) { this.#dropPrompt(); return; }
    if (Math.hypot(c.position.x - a.pos.x, c.position.z - a.pos.z) > 3.2) { this.#dropPrompt(); return; }   // v2.9.1: it stuck (a dead Use button)
    this.hud.prompt(main, sub, 'interact'); this._said = this.hud.el?.promptMain?.innerHTML ?? true;
    if (pressed) act();
  }

  // ------------------------------------------------------------------ save / load (plain JSON)
  serialize() {
    const e = this.ev;
    const ev = !e || e.phase === 'done' ? null : e.type === 'trader'
      ? { type: 'trader', site: e.siteKey, t: e.t, trader: e.trader, offers: e.offers.map((o) => ({ give: { ...o.give }, get: { ...o.get }, left: o.left })) }
      : { type: 'distress', site: e.siteKey, t: e.t, phase: e.phase, person: { ...e.person },
        ...(e.site.holdout ? { hs: { name: e.site.name, s: [e.site.survivor.x, e.site.survivor.y ?? 0, e.site.survivor.z], p: [e.site.pack.x, e.site.pack.z], yaw: e.site.yaw ?? 0 } } : {}) };   // v2.9.1: a holdout's spot
    return { timer: this.timer, count: this.count, ev };
  }

  async restore(d) {
    if (!d) return;
    this.timer = d.timer ?? CALL.first; this.count = d.count ?? 0;
    const e = d.ev; if (!e) return;
    if (e.site === 'holdout' && e.hs && e.type === 'distress') {   // v2.9.1
      const H = e.hs; return this.#startDistress('holdout', e, { holdout: true, name: H.name, survivor: new THREE.Vector3(H.s[0], H.s[1], H.s[2]), pack: new THREE.Vector3(H.p[0], 0, H.p[1]), yaw: H.yaw });
    }
    if (!this.sites[e.site]) return;
    if (e.type === 'trader') await this.#startTrader(e.site, e);
    else await this.#startDistress(e.site, e);
  }
}
