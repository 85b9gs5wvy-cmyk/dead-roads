// FactionSystem.js – v2.5g (Step 5): Black Pine merge, pass B. Factions, named nemeses, hostile / traitor camps.
//   Rules: NemesisRules.js (Black Pine FX, ported line for line). Cover / line of sight: CoverAI.js. Camps: FactionSites.js.
//
//   • Nemeses. Whatever kills you gets a name, a rank (★) and two traits, and keeps them (save key `fx`). Infected
//     nemeses ride zombie_shambler.glb – a sprinter's body from ★4, a Juggernaut's from ★5 – a little bigger per rank,
//     eyes in their faction colour (shared materials per rank). A Juggernaut boss that kills you is promoted in place
//     (BossSystem hands its zombies over). Promotions: kill you again, get away after you hurt them, win a skirmish.
//     Killing one makes an heir who swears vengeance. Siege waves can be led by one (SiegeManager), and notoriety
//     (fury) makes sieges bigger and sends revenge parties after you.
//   • Camps. The Ash Reavers (hostile from the start), the Greenline Wardens' checkpoint and the Ironroad Traders' stop.
//     Garrisons are survivor.glb raiders tinted per faction (ZombieManager raider_<faction>), spawned within 200 m and
//     put away past 300 m. They shoot (Black Pine's guns), take cover behind real walls and cars when you shoot back,
//     and leave you alone while their faction is not hostile. Steal from a friendly camp's stores or shoot its people
//     and it turns TRAITOR on the map and the radio. A cleared camp is retaken two days later.
//   • SafeZones: camps are ≥ 90 m from every claimable base; revenge parties and faction siege fighters are pushed out
//     of SAFE.wave around every base, and nothing hunts you while you stand inside a claimed outpost's zone.
//   • Board (Quest Board "Factions" tab), radio broadcasts, map markers (camps once seen, live nemeses nearby).
import * as THREE from 'three';
import { makeNemesisRules, DR_TABLES, DR_GIFT, ATT_COL } from './NemesisRules.js';
import { coverDecide, underFire, wallCands, wallSpot, sees } from './CoverAI.js';
import { CAMPS, CAMP_LAYOUT, CAMP_R, STORES, RETAKE_DAYS, campToWorld, campState, STATE_COL, STATE_LABEL, isHostileState } from './FactionSites.js';
import { SAFE, pushOut } from './SafeZones.js';

export const FX_RT = { spawn: 200, despawn: 300, nemNear: 45, nemFar: 120, nemGone: 200, plate: 46, revengeEvery: 420, revengeChance: 0.55, revengeTime: 260, corpse: 45, props: 350 };
const FCOL = Object.fromEntries(Object.entries(DR_TABLES.defs).map(([k, v]) => [k, v.col]));
const esc = (s) => String(s).replace(/[&<>"]/g, (c) => ({ '&': '&amp;', '<': '&lt;', '>': '&gt;', '"': '&quot;' }[c]));
const stars = (r) => '★'.repeat(r) + '☆'.repeat(5 - r);
const CSS = `
#drq .fxboard .lede { margin: 4px 0 8px; opacity: .8; font-size: 12px; }
#drq .fxboard .row { padding: 4px 0; border-top: 1px solid rgba(233,225,210,.07); font-size: 13px; line-height: 1.4; }
#drq .fxboard .row:first-of-type { border-top: 0; }
#drq .fxboard .row.dead { opacity: .5; }
#drq .fxboard .row em { opacity: .7; font-style: normal; }
#drq .fxboard .row small { opacity: .75; }
#drq .fxboard .pill { display: inline-block; padding: 1px 8px; border-radius: 9px; font-size: 11px; font-weight: 700; color: #101214; }
`;

export class FactionSystem extends EventTarget {
  /** o: { scene, loader, zombies, game, hud, radio, audio, controller, heightAt, dayNight, bases, rng } – events: 'changed' */
  constructor(o) {
    super();
    Object.assign(this, o);
    this.rng ??= Math.random;
    this.t = 0; this._acc = 0; this._secAcc = 0; this._revT = FX_RT.revengeEvery; this._tauntT = 0; this.touched = false;
    this.M = makeNemesisRules(DR_TABLES, { rng: this.rng, clock: () => ({ day: Math.max(0, (this.dayNight?.day ?? 1) - 1), age: this.t }) });
    this.camps = CAMPS.map((c) => ({ ...c, r: CAMP_R, seen: false, cd: null, turned: false, looted: false, live: [], props: null, loading: false, raiders: [] }));
    this.M.roster(this.camps);
    this.M.drain();                              // the opening roster is not news
    this.bossZ = {};                             // BossSystem id → zombie
    this.ents = new Set();                       // live entities (zombies we track)
    this.retired = [];                           // reusable zombies
    this.revenge = [];
    this.plates = new Map();                     // nemesis id → sprite
    this.zombies.cover = (z, dt) => this.#cover(z, dt);
    this.zombies.losOk = (z, p) => this.#los(z, p);
    this.zombies.onShot = (z) => this.#shot(z);
    this.zombies.onGunfire = (z) => this.#gunfire(z);
    this.game.addEventListener?.('died', () => this.#playerDied());
    try {
      const st = document.createElement('style'); st.textContent = CSS; document.head.appendChild(st);
    } catch { /* tests */ }
  }

  // ------------------------------------------------------------------ entities: a zombie seen through Black Pine's eyes
  #ent(z) {
    if (z.fxE) return z.fxE;
    const e = { z, k: z.cfg.human ? 'raider' : 'zombie', fid: z.cfg.faction ?? 'horde', hp: z.hp, maxHp: z.cfg.health, dmgK: 1, accK: 1, armorK: 1, nades: 0, meds: 0, kit: 'melee', atk0: z.cfg.attackDamage, camp: z.fxCamp ?? null };
    z.fxE = e; this.ents.add(e); return e;
  }
  #sync(e) { e.hp = Math.max(0, e.z.hp); }
  /** push the entity's numbers (and the look / name plate) onto its zombie */
  #apply(e) {
    const z = e.z; if (!z) return;
    z.cfg.health = e.maxHp; if (z.state !== 'Dead') z.hp = Math.min(e.maxHp, Math.max(1, e.hp));
    z.cfg.attackDamage = e.atk0 * (e.dmgK || 1); z.dmgK = e.dmgK; z.accK = e.accK; z.nemArmor = e.armorK && e.armorK !== 1 ? e.armorK : 0; z.meds = e.meds || 0;
    this.zombies.setLook(z, e.cap ? { rank: e.cap.rank, col: FCOL[e.cap.f] ?? '#ffffff' } : null);
    if (e.cap) this.#plate(e); else this.#unplate(e);
  }

  // ------------------------------------------------------------------ rule events → the game
  #events() {
    const ev = this.M.drain(); if (!ev.length) return;
    this.touched = true;
    for (const x of ev) {
      if (x.type === 'adopt' || x.type === 'promote') { const e = x.type === 'adopt' ? x.e : x.n._live; if (e) this.#apply(e); }
      if (x.type === 'promote' && x.n.f === 'horde' && x.n.st === 'alive') this.radio?.broadcast?.('Survivor radio', `Someone saw ${x.n.n} ${x.n.ep} again. Bigger. ${stars(x.n.rank)}`, 6);
      else if (x.type === 'note' && !/^Word on the road/.test(x.text)) this.hud.toast(x.text, x.ico === '☠');
      else if (x.type === 'news') this.radio?.broadcast?.('Word on the road', x.t, 7);
      else if (x.type === 'gift') { const [k, n] = DR_GIFT[x.id] ?? ['meds', 1]; this.game.addResource(k, n); }
      else if (x.type === 'bounty') { this.game.addResource('materials', 2 * x.rank); if (x.medkit) this.game.addResource('meds', 1); this.hud.toast(`Bounty: +${2 * x.rank} Materials${x.medkit ? ' · +1 Meds' : ''}`); }
      else if (x.type === 'capdead' && x.heir) this.radio?.broadcast?.(DR_TABLES.defs[x.heir.f].n, `${x.heir.n} ${x.heir.ep} swears vengeance for ${x.n.n}.`, 6);
    }
    this._dirty = true;   // saved by update() at most every 4 s
  }
  /** a camp whose faction was not hostile to begin with and now is (provoked or fallen below −25) has turned traitor */
  #turns() {
    for (const c of this.camps) {
      const st = campState(c, c, this.M);
      if (st === 'traitor' && !c.turned) {
        c.turned = true; this.touched = true; this._dirty = true;
        this.radio?.broadcast?.(DR_TABLES.defs[c.fid].n, `That's it. ${c.n} is closed to you — our people shoot on sight.`, 7);
        this.hud.toast(`${c.n} has turned on you (traitor camp)`, true);
      } else if (c.turned && st !== 'traitor' && st !== 'cleared') {
        c.turned = false; this._dirty = true;
        this.radio?.broadcast?.(DR_TABLES.defs[c.fid].n, `${c.n}: we'll let you pass again. Don't make us regret it.`, 6);
      }
    }
  }

  // ------------------------------------------------------------------ hooks from ZombieManager
  #shot(z) {
    if (z.stranger) return;   // v3.0.6: a stranger on the road (WorldEvents) wears a Trader's coat but isn't one of them
    const e = z.fxE ?? (z.cfg.human || z.cfg.boss ? this.#ent(z) : null); if (!e) return;
    this.#sync(e);
    const p = this.controller.position;
    if (e.k === 'raider') {
      const was = this.M.hostile(e.fid);
      if (this.M.hit(e)) this.#alert(e.camp);
      if (!was && this.M.hostile(e.fid)) { this.#calm(); this.#turns(); }
      z.cvE ??= {}; underFire(z.cvE, p.x, p.z, p.y - 1.6, this.t, this.heightAt);
    } else e._ph = this.t;
    this.#events();
  }
  #gunfire(z) {
    const p = this.controller.position, d = Math.hypot(z.pos.x - p.x, z.pos.z - p.z);
    if (d < 140) this.audio?.gunshotAt?.(Math.min(1, d / 140));
    this.game.emitNoise?.(z.pos.clone(), 45, { loudness: 0.7, source: 'raider' });
  }
  /** aiCover through CoverAI, against the real colliders around the raider */
  #cover(z, dt) {
    const c = z.cvE; if (!c || !(c.fireT > this.t || c.cvHold > this.t)) return null;
    c.x = z.pos.x; c.z = z.pos.z; c.y = z.pos.y;
    if (!c.cands || this.t > (c.candT ?? 0)) { c.cands = wallCands(c, this.controller.colliders, 16); c.candT = this.t + 2; }
    return coverDecide(c, c.cands, { boxes: c.cands, H: this.heightAt }, this.t, this.rng, { spotOf: wallSpot });
  }
  #los(z, p) {
    const mid = { x: (z.pos.x + p.x) / 2, z: (z.pos.z + p.z) / 2 }, r = Math.hypot(z.pos.x - p.x, z.pos.z - p.z) / 2 + 2;
    const boxes = wallCands(mid, this.controller.colliders, r);
    return sees({ x: z.pos.x, y: z.pos.y + 0.3, z: z.pos.z }, { x: p.x, y: p.y - 1.6, z: p.z }, { boxes });
  }
  /** ZombieManager.onKill chain */
  onKill(z) {
    const e = z.fxE; if (!e) return;
    this.#sync(e); e.hp = 0;
    const p = this.controller.position, near = Math.hypot(z.pos.x - p.x, z.pos.z - p.z) < 55;
    const camp = e.camp, rem = camp ? camp.live.filter((q) => q !== z && q.state !== 'Dead').length : 0;
    const m = this.M.msg(e, rem);
    if (this.M.died(e, near) === 'alert') this.#alert(camp);
    this.#calm();
    if (m) this.hud.toast(m);
    z.fxDeadT = this.t;
    this.#events();
    if (camp) this.#checkCleared(camp);
  }
  #alert(camp) { if (!camp) return; const p = this.controller.position; for (const z of camp.live) if (z.state !== 'Dead') { z.calm = false; this.zombies.sendTo(z, p.clone(), true); } }
  /** raiders hold fire while their faction is not hostile */
  #calm() { for (const c of this.camps) { const h = this.M.hostile(c.fid); for (const z of c.live) z.calm = !h; } for (const r of this.revenge) if (r.z.cfg.human) r.z.calm = false; }

  #playerDied() {
    const Z = this.zombies, p = this.controller.position;
    let k = Z.lastAttacker && performance.now() - (Z.lastAttackT ?? 0) < 5000 && Z.lastAttacker.state !== 'Dead' ? Z.lastAttacker : null;
    if (!k) { let bd = 60; for (const z of Z.zombies) { if (z.state === 'Dead' || z.state === 'Sleep' || z.calm || (z.pooled && !z.root.visible)) continue; const d = Math.hypot(z.pos.x - p.x, z.pos.z - p.z); if (d < bd && (z.state === 'Chase' || z.state === 'Attack')) { bd = d; k = z; } } }
    if (k?.calm) k = null;
    const e = k ? this.#ent(k) : null; if (e) this.#sync(e);
    const n = this.M.playerDied(e);
    if (n) {
      if (k.bossId) n.boss = k.bossId;
      n.px = Math.round(k.pos.x); n.pz = Math.round(k.pos.z);
      this.radio?.broadcast?.('Survivor radio', `${n.n} ${n.ep} got one of us. It has a name now — ${stars(n.rank)}. It will remember.`, 8);
    }
    this.#events();
  }

  // ------------------------------------------------------------------ bosses and sieges
  /** BossSystem: a Juggernaut exists (re-applies its nemesis, if it has one) */
  bossSpawned(id, z) {
    this.bossZ[id] = z; const e = this.#ent(z); e.bossId = id; z.bossId = id;
    const n = this.M.FS.nem.find((q) => q.boss === id && q.st === 'alive');
    if (n && !e.cap) { this.M.adopt(e, n); this.#events(); }
  }
  bossName(z) { const n = z?.fxE?.cap; return n ? `${n.n} ${n.ep} ${stars(n.rank)}` : null; }
  /** SiegeManager: how much bigger notoriety makes the wave */
  raidMul() { return this.M.raidMul(); }
  /** SiegeManager.#begin: pick the wave's faction (Black Pine fxWave), put a captain at its head; returns the fighters to add */
  async siegeBegin(picks, siegeNo, center) {
    const f = this.M.waveFaction(), extra = [];
    let pool = picks.filter((z) => z.type === 'walker');
    if (f !== 'horde') {          // a hostile human faction joins the horde for this one
      const n = 2 + (siegeNo >= 3 ? 1 : 0);
      for (let i = 0; i < n; i++) {
        const a = this.rng() * Math.PI * 2, P = pushOut(center.x + Math.sin(a) * 46, center.z + Math.cos(a) * 46, this.bases ?? [], SAFE.wave);
        const z = await this.#body(`raider_${f}`, P); if (!z) continue;
        z.calm = false; z.gun = ['smg', 'sar', 'pump'][i % 3]; z.fxWave = true; this.zombies.sendTo(z, new THREE.Vector3(center.x, 0, center.z), true); extra.push(z);
      }
      pool = extra;
    }
    const caps = this.M.waveCaps(f, siegeNo), lead = [];
    caps.forEach((n, i) => { if (pool[i]) { const e = this.#ent(pool[i]); this.#sync(e); this.M.adopt(e, n); pool[i].fxWave = true; lead.push(n); } });
    this.#events();
    const D = DR_TABLES.defs[f];
    if (f !== 'horde' || lead[0]) this.hud.toast(`The ${D.n} are in this wave${lead[0] ? `, led by ${lead[0].n} ${lead[0].ep}` : ''}.`, true);
    return extra;
  }
  /** SiegeManager.#resolve: captains who are still standing got away (promotion); a won siege calms notoriety */
  siegeEnd(won, wave) {
    for (const z of wave) {
      const e = z.fxE;
      if (e?.cap) {   // standing at the end: they got away (and come back scarred); either way the body goes back to the pool plain
        const n = e.cap; this.#sync(e);
        if (z.state !== 'Dead' && n.st === 'alive') this.M.survived(n);
        this.M.unadopt(e); this.#apply(e);
      }
      if (z.cfg.human && z.fxWave) { this.#retire(z); continue; }
      z.fxWave = false; if (z.fxE && !z.fxE.cap && !z.fxE.bossId) { this.ents.delete(z.fxE); z.fxE = null; }
    }
    if (won) this.M.raidBroken();
    this.#events();
  }

  // ------------------------------------------------------------------ bodies (spawn / reuse / put away)
  async #body(type, at) {
    const i = this.retired.findIndex((z) => z.type === type);
    const pos = new THREE.Vector3(at.x, 0, at.z); this.zombies.snap?.(pos); pos.y = this.heightAt(pos.x, pos.z);   // never inside a building
    if (i >= 0) { const z = this.retired.splice(i, 1)[0]; z.pooled = false; z.fxDeadT = null; z.fxBody = true; this.zombies.deploy(z, pos, pos); z.spawn.copy(pos);   /* v2.6: deploy() starts the walk clip – never overwrite its state */ z.home.copy(pos); return z; }
    try { const z = await this.zombies.addSpecial(type, pos); z.spawn.copy(pos); z.fxBody = true; return z; } catch (err) { console.warn('FactionSystem: no body for', type, err); return null; }
  }
  #retire(z) {
    const e = z.fxE;
    if (e) { if (e.cap) { this.#sync(e); this.M.unadopt(e); } this.zombies.setLook(z, null); this.#unplate(e); z.cfg.health = e.maxHp; z.cfg.attackDamage = e.atk0; z.dmgK = z.accK = 1; z.nemArmor = 0; this.ents.delete(e); z.fxE = null; }
    z.calm = false; z.gun = null; z.cvE = null; z.fxCamp = null; z.fxWave = false; z.fxRev = false; z.fxBody = false;
    this.zombies.retire(z);
    if (!this.retired.includes(z)) this.retired.push(z);
  }

  // ------------------------------------------------------------------ camps
  async #props(c) {
    if (c.props || c.loading) return; c.loading = true;
    const g = new THREE.Group(); g.name = `FactionCamp_${c.id}`;
    const put = async (spec) => {
      try {
        const m = (await this.loader.load(spec.url)).scene, w = campToWorld(c, spec.at[0], spec.at[1]);
        m.position.set(w.x, this.heightAt(w.x, w.z), w.z); m.rotation.y = c.ry + (spec.ry ?? 0); g.add(m); return m;
      } catch { return null; }
    };
    const L = CAMP_LAYOUT;
    await put(L.shed); for (const s of L.cover) await put(s); c.crate = await put(L.crate);
    // banner: a pole and a flag in the faction colour (one material per faction)
    const w = campToWorld(c, ...L.banner.at), y = this.heightAt(w.x, w.z);
    this._poleGeo ??= new THREE.CylinderGeometry(0.06, 0.07, 4.2, 6); this._poleMat ??= new THREE.MeshStandardMaterial({ color: 0x2a2420, roughness: 0.9 });
    (this._flagMat ??= {})[c.fid] ??= new THREE.MeshStandardMaterial({ color: FCOL[c.fid], emissive: FCOL[c.fid], emissiveIntensity: 0.15, roughness: 0.8, side: THREE.DoubleSide });
    this._flagGeo ??= new THREE.PlaneGeometry(1.4, 0.9);
    const pole = new THREE.Mesh(this._poleGeo, this._poleMat); pole.name = 'BannerPole_NoCol'; pole.position.set(w.x, y + 2.1, w.z);
    const flag = new THREE.Mesh(this._flagGeo, this._flagMat[c.fid]); flag.name = 'BannerFlag_NoCol'; flag.position.set(w.x + Math.cos(c.ry) * 0.72, y + 3.7, w.z - Math.sin(c.ry) * 0.72); flag.rotation.y = c.ry;
    g.add(pole, flag); c.bannerAt = { x: w.x, z: w.z };
    this.scene.add(g); c.props = g;
    this.controller.addColliders(g, `camp:${c.id}`);
    c.loading = false;
  }
  async #garrison(c) {
    if (c.spawning || c.live.length) return; c.spawning = true;
    const hostile = this.M.hostile(c.fid);
    const caps = this.M.FS.nem.filter((n) => n.f === c.fid && n.st === 'alive' && n.home === c.n && !(n._live && n._live.hp > 0));
    for (const post of c.posts) {
      const w = campToWorld(c, ...post.at);
      const z = await this.#body(`raider_${c.fid}`, w); if (!z) continue;
      z.gun = post.gun; z.role = post.role; z.fxCamp = c; z.calm = !hostile; z.yaw = c.ry;
      c.live.push(z); c.raiders = c.live;
      const e = this.#ent(z); e.camp = c; e.warlord = post.role === 'captain';
      if (post.role === 'captain' && caps[0]) { this.M.adopt(e, caps.shift()); }
    }
    this.#events();
    c.spawning = false;
  }
  #putAway(c) { for (const z of c.live) this.#retire(z); c.live = []; c.raiders = c.live; }
  #checkCleared(c) {
    if (c.cd != null || !c.live.length || c.live.some((z) => z.state !== 'Dead')) return;
    c.cd = Math.max(0, (this.dayNight?.day ?? 1) - 1); c.looted = false;
    this.M.cleared(c); const m = this.M.clearMsg(c);
    this.hud.banner(`${c.n} cleared`, [m ?? 'Nobody left standing', 'Their stores are yours (E at the crate)']);
    this.radio?.broadcast?.('Survivor radio', `Heard the shooting out at ${c.n}. Sounds like nobody's home anymore.`, 6);
    this.#events();
  }

  // ------------------------------------------------------------------ nemesis plates
  #plate(e) {
    const n = e.cap, z = e.z; if (!n || !z) return;
    let sp = this.plates.get(n.id);
    if (!sp) {
      const cv = document.createElement('canvas'); cv.width = 256; cv.height = 72;
      const tx = new THREE.CanvasTexture(cv);
      sp = new THREE.Sprite(new THREE.SpriteMaterial({ map: tx, transparent: true, depthTest: false, depthWrite: false }));
      sp.userData = { cv, tx, key: '' }; sp.scale.set(2.7, 0.76, 1); sp.renderOrder = 999; sp.visible = false; sp.raycast = () => {};
      sp.name = 'NemesisPlate_NoCol';
      this.plates.set(n.id, sp);
    }
    const key = `${n.n}|${n.ep}|${n.rank}`;
    if (sp.userData.key !== key) {
      const g = sp.userData.cv.getContext('2d'); if (g) {
        const col = FCOL[n.f]; g.clearRect(0, 0, 256, 72); g.fillStyle = 'rgba(10,12,14,.82)'; g.fillRect(2, 2, 252, 68); g.strokeStyle = col; g.lineWidth = 3; g.strokeRect(2, 2, 252, 68); g.fillStyle = col; g.fillRect(2, 2, 8, 68);
        g.textAlign = 'center'; g.textBaseline = 'middle'; let s = 25; const full = n.n + ' ' + n.ep; g.font = `700 ${s}px sans-serif`;
        while (g.measureText(full).width > 228 && s > 13) { s--; g.font = `700 ${s}px sans-serif`; }
        g.fillStyle = '#fff'; g.fillText(full, 133, 24); g.font = '700 20px sans-serif'; g.fillStyle = col; g.fillText(stars(n.rank) + '  ' + DR_TABLES.defs[n.f].n, 133, 52);
      }
      sp.userData.tx.needsUpdate = true; sp.userData.key = key;
    }
    sp.userData.z = z;
  }
  #unplate(e) { const n = e.cap ?? e._lastCap; if (!n) return; const sp = this.plates.get(n.id); if (sp) { sp.parent?.remove(sp); this.plates.delete(n.id); sp.material.map.dispose(); sp.material.dispose(); } }
  #platesTick() {
    const p = this.controller.position;
    for (const [id, sp] of this.plates) {
      const z = sp.userData.z; if (!z) continue;
      if (z.fxE?.cap?.id !== id) { sp.parent?.remove(sp); this.plates.delete(id); continue; }
      if (sp.parent !== z.root) { sp.parent?.remove(sp); z.root.add(sp); sp.position.set(0, 2.55 * (z.cfg.size ?? 1) / (z.root.scale.y || 1), 0); }
      sp.visible = z.state !== 'Dead' && z.root.visible !== false && Math.hypot(p.x - z.pos.x, p.z - z.pos.z) < FX_RT.plate;
    }
  }

  // ------------------------------------------------------------------ per frame
  update(dt, { paused = false, driving = false } = {}) {
    if (paused) return;
    this.t += dt; this._acc += dt; this._secAcc += dt;
    this.#platesTick();
    this.#prompts(driving);
    if (this._acc < 0.5) return; this._acc = 0;
    this.M.tickDay(); this.#events(); this.#turns(); this.#calm();
    const p = this.controller.position, day = Math.max(0, (this.dayNight?.day ?? 1) - 1);
    // camps
    for (const c of this.camps) {
      const d = Math.hypot(p.x - c.x, p.z - c.z);
      if (d < FX_RT.props) this.#props(c);
      if (!c.seen && d < 120) {
        c.seen = true; this.touched = true;
        const st = campState(c, c, this.M), D = DR_TABLES.defs[c.fid];
        this.hud.toast(`Found ${c.n} (${D.n}) — they regard you as ${STATE_LABEL[st]}`, isHostileState(st));
        this.dispatchEvent(new CustomEvent('changed'));
      }
      if (c.cd != null && day - c.cd >= RETAKE_DAYS && d > 150) {
        c.cd = null; c.looted = false; this.#putAway(c);
        this.radio?.broadcast?.('Survivor radio', this.M.retakeMsg(c), 6);
        this.dispatchEvent(new CustomEvent('changed'));
      }
      const fighting = c.live.some((z) => z.state === 'Chase' || z.state === 'Attack');
      if (c.cd == null && d < FX_RT.spawn && !c.live.length) this.#garrison(c);
      else if (c.live.length && d > FX_RT.despawn && !fighting && c.cd == null) this.#putAway(c);
      else if (c.cd != null && c.live.length && d > FX_RT.despawn) this.#putAway(c);
      for (const z of c.live) if (z.state === 'Dead' && z.fxDeadT != null && this.t - z.fxDeadT > FX_RT.corpse && Math.hypot(p.x - z.pos.x, p.z - z.pos.z) > 30) z.root.visible = false;
      for (const z of c.live) if (z.state !== 'Dead' && (z.meds ?? 0) > 0 && z.hp < z.cfg.health * 0.35) { z.meds--; z.hp = Math.min(z.cfg.health, z.hp + 22); }
    }
    // entities: a fallen nemesis's body that respawned is a plain zombie again; untracked ones are let go;
    // the bodies we raised for nemeses are put away once their corpse is out of sight
    for (const e of [...this.ents]) {
      const z = e.z;
      if (e.cap?.st === 'dead' && z.state !== 'Dead') { this.M.unadopt(e); this.#apply(e); }
      if (z.fxBody && z.state === 'Dead' && z.fxDeadT != null && this.t - z.fxDeadT > FX_RT.corpse && Math.hypot(p.x - z.pos.x, p.z - z.pos.z) > 30) { this.#retire(z); continue; }
      if (!e.cap && !e.bossId && !z.fxCamp && !z.fxWave && !z.fxRev && !z.fxBody && z.state !== 'Dead') { this.#apply(e); this.ents.delete(e); z.fxE = null; }
    }
    if (this._dirty && this.t - (this._savedT ?? -99) > 4) { this._dirty = false; this._savedT = this.t; this.dispatchEvent(new CustomEvent('changed')); }
    if (this._secAcc >= 1) { this._secAcc = 0; this.#nemeses(p); this.#revengeTick(p); this.#taunts(p); }
  }

  /** wandering infected nemeses: they come back where you left them, and walk off scarred if you hurt them and leave */
  async #nemeses(p) {
    if (this._nemBusy) return; this._nemBusy = true;
    try {
      for (const n of this.M.FS.nem) {
        if (n.f !== 'horde' || n.st !== 'alive' || n.boss) continue;
        if (n.home !== 'wander' && !(n.home === 'wave' && n.k > 0)) continue;
        const e = n._live;
        if (e?.z) {
          const z = e.z, d = Math.hypot(p.x - z.pos.x, p.z - z.pos.z);
          if (z.state === 'Dead') continue;
          n.px = Math.round(z.pos.x); n.pz = Math.round(z.pos.z);
          if (d > FX_RT.nemGone && z.state !== 'Chase' && z.state !== 'Attack') {
            const hurt = e._ph != null && z.hp < z.cfg.health * 0.75;
            this.#retire(z);
            if (hurt && !this.game.dead) { this.M.survived(n); this.hud.toast(`${n.n} ${n.ep} got away. It will be back, scarred.`); }
            this.#events();
          }
          continue;
        }
        if (n.px == null) {   // a fresh roster nemesis: somewhere out in the county, away from you and your bases
          const sp = this.zombies.spawnPoints?.filter((q) => Math.hypot(q.x - p.x, q.z - p.z) > 150) ?? [];
          const q = sp[(this.rng() * sp.length) | 0]; if (!q) continue;
          n.px = Math.round(q.x); n.pz = Math.round(q.z); this.touched = true;
        }
        if (this.#inSafe(n.px, n.pz)) { const q = pushOut(n.px, n.pz, [...(this.bases ?? []).map((b) => ({ ...b })), ...(this.zombies.safeZones ?? [])], SAFE.wave); n.px = Math.round(q.x); n.pz = Math.round(q.z); }   // never inside a base's zone
        const d = Math.hypot(p.x - n.px, p.z - n.pz);
        if (d < FX_RT.nemNear || d > FX_RT.nemFar || this.game.dead || this.#inSafe(n.px, n.pz)) continue;
        const z = await this.#body(n.rank >= 5 ? 'juggernaut' : n.rank >= 4 ? 'sprinter' : 'walker', { x: n.px, z: n.pz }); if (!z) continue;
        const e2 = this.#ent(z); this.#sync(e2); this.M.adopt(e2, n); this.#events();
      }
    } finally { this._nemBusy = false; }
  }
  #inSafe(x, z) { return (this.bases ?? []).some((b) => Math.hypot(b.x - x, b.z - z) < SAFE.wave) || (this.zombies.safeZones ?? []).some((s) => Math.hypot(s.x - x, s.z - z) < s.r); }

  async #revengeTick(p) {
    for (const r of [...this.revenge]) {
      const z = r.z, d = Math.hypot(p.x - z.pos.x, p.z - z.pos.z);
      if (z.state === 'Dead' ? this.t - (z.fxDeadT ?? this.t) > FX_RT.corpse && d > 40 : this.t > r.until && d > 70) { this.revenge.splice(this.revenge.indexOf(r), 1); this.#retire(z); }
    }
    if (this.t < this._revT) return; this._revT = this.t + FX_RT.revengeEvery;
    if (this.rng() >= FX_RT.revengeChance || this.game.dead || this.siege?.state !== 'idle' || this.revenge.length || this.#inSafe(p.x, p.z)) return;
    const f = this.M.revengePick(); if (!f) return;
    const n = this.M.revengeSize(), a0 = this.rng() * Math.PI * 2, made = [];
    for (let i = 0; i < n; i++) {
      const a = a0 + (i - n / 2) * 0.18, P = pushOut(p.x + Math.sin(a) * 80, p.z + Math.cos(a) * 80, this.bases ?? [], SAFE.wave);
      const z = await this.#body(f === 'horde' ? 'walker' : `raider_${f}`, P); if (!z) continue;
      if (z.cfg.human) { z.gun = ['smg', 'sar', 'pump', 'ak'][i % 4]; z.calm = false; }
      z.fxRev = true; this.#ent(z); this.zombies.sendTo(z, p.clone(), true); made.push(z); this.revenge.push({ z, until: this.t + FX_RT.revengeTime });
    }
    if (!made.length) return;
    const cap = this.M.revengeCap(f); if (cap) { const e = made[0].fxE; this.#sync(e); this.M.adopt(e, cap); }
    this.M.revengeSent(f, cap, made.length);
    this.radio?.broadcast?.('Survivor radio', `${cap ? `${cap.n} ${cap.ep}` : `A ${DR_TABLES.defs[f].n} party`} is out hunting you. ${made.length} of them.`, 7);
    this.#events();
  }
  #taunts(p) {
    if (this.game.dead || this.t < this._tauntT) return;
    let best = null, bd = 30;
    for (const e of this.ents) {
      const n = e.cap, z = e.z; if (!n || z.state === 'Dead' || !z.root.visible || (n.tauntT ?? 0) > this.t) continue;
      const d = Math.hypot(p.x - z.pos.x, p.z - z.pos.z); if (d >= bd || !z.canSee) continue;
      if (!this.M.hostile(n.f) && d > 14) continue;
      bd = d; best = n;
    }
    if (!best) return;
    best.tauntT = this.t + 90; this._tauntT = this.t + 14;
    this.hud.subtitle?.(`${best.n} ${best.ep}`, this.M.line(best, best.f), 5);
  }

  /** E prompts: the stores crate (loot – or steal: that turns a friendly camp) and the banner (where you stand with them) */
  #prompts(driving) {
    if (driving || this.game.dead || !this.controller.enabled) { this._ePrev = this.controller.keys?.has('KeyE'); return; }
    const k = this.controller.keys.has('KeyE'), pressed = k && !this._ePrev; this._ePrev = k;
    if (this.hud.promptKind && !this._ours) return;
    const p = this.controller.position; let shown = false;
    for (const c of this.camps) {
      if (Math.hypot(p.x - c.x, p.z - c.z) > CAMP_R + 4) continue;
      const st = campState(c, c, this.M), D = DR_TABLES.defs[c.fid];
      if (c.crate && !c.looted && Math.hypot(p.x - c.crate.position.x, p.z - c.crate.position.z) < 2.4) {
        const steal = !isHostileState(st) && st !== 'cleared';
        this.hud.prompt(steal ? `<kbd>E</kbd> — steal from the ${esc(D.n)} stores` : '<kbd>E</kbd> — search the stores', steal ? 'They will see. The camp turns on you.' : `+${STORES.ammo} Ammo · +${STORES.materials} Materials · +${STORES.meds} Meds`, 'interact');
        shown = true;
        if (pressed) {
          for (const [r, n] of Object.entries(STORES)) this.game.addResource(r, n);
          c.looted = true;
          if (this.M.crate({ x: c.crate.position.x, z: c.crate.position.z }, this.camps) === 'alert') { this.#calm(); this.#alert(c); this.#turns(); }
          this.hud.toast(`Stores: +${STORES.ammo} Ammo · +${STORES.materials} Materials · +${STORES.meds} Meds`);
          this.#events(); this.dispatchEvent(new CustomEvent('changed'));
        }
      } else if (c.bannerAt && Math.hypot(p.x - c.bannerAt.x, p.z - c.bannerAt.z) < 2.6) {
        const cap = c.live.find((z) => z.fxE?.cap && z.state !== 'Dead')?.fxE?.cap;
        this.hud.prompt(`${esc(c.n)} · <b style="color:${STATE_COL[st]}">${esc(STATE_LABEL[st])}</b>`, `${esc(D.n)} — ${Math.round(this.M.FS.rep[c.fid])} / 100${cap ? ` · led by ${esc(cap.n + ' ' + cap.ep)}` : ''}`, null);
        shown = true;
      }
    }
    if (!shown && this._ours) this.hud.prompt(null);
    this._ours = shown;
  }

  // ------------------------------------------------------------------ map, board, save
  markers() {
    const out = [], p = this.controller.position;
    for (const c of this.camps) if (c.seen) { const st = campState(c, c, this.M); out.push({ kind: 'camp', x: c.x, z: c.z, name: c.n, state: st, label: STATE_LABEL[st], col: STATE_COL[st], fcol: FCOL[c.fid] }); }
    for (const e of this.ents) {
      const n = e.cap, z = e.z; if (!n || z.state === 'Dead' || z.bossId) continue;
      if (Math.hypot(p.x - z.pos.x, p.z - z.pos.z) > 150) continue;
      out.push({ kind: 'nemesis', x: z.pos.x, z: z.pos.z, name: `${n.n} ${n.ep}`, rank: n.rank, col: FCOL[n.f] });
    }
    return out;
  }
  boardHtml() {
    const FS = this.M.FS, D = DR_TABLES.defs, fury = Math.min(5, Math.round(FS.fury / 8));
    let h = `<p class="lede">Notoriety ${stars(fury)} · sieges ${Math.round((this.M.raidMul() - 1) * 100)}% bigger${FS.fury >= 8 ? ' · revenge parties are hunting you' : ''}</p>`;
    h += '<div class="card"><b>Standing</b>';
    for (const f of this.M.ids) { if (f === 'horde') continue; const a = this.M.att(f); h += `<div class="row"><span style="color:${D[f].col}">${esc(D[f].n)}</span> <span class="pill" style="background:${ATT_COL[a]}">${this.M.hostile(f) && a !== 'hostile' ? 'provoked' : a}</span> <em>${Math.round(FS.rep[f])}</em></div>`; }
    h += '</div><div class="card"><b>Camps</b>';
    for (const c of this.camps) { const st = campState(c, c, this.M); h += `<div class="row">${esc(c.n)} <span class="pill" style="background:${STATE_COL[st]}">${c.seen ? esc(STATE_LABEL[st]) : 'not found yet'}</span></div>`; }
    h += '</div><div class="card"><b>Nemeses</b>';
    const caps = [...FS.nem].sort((x, y) => (x.st === 'dead') - (y.st === 'dead') || y.rank - x.rank).slice(0, 12);
    for (const n of caps) {
      const tr = n.tr.map((t) => DR_TABLES.traits[t][0]).join(', '), dead = n.st === 'dead';
      h += `<div class="row${dead ? ' dead' : ''}"><b style="color:${D[n.f].col}">${esc(n.n + ' ' + n.ep)}</b> ${stars(n.rank)} <em>${dead ? `dead${n.by === 'you' ? `, you killed him on day ${n.dd}` : ''}` : esc(D[n.f].n)}</em><br><small>${esc(tr)}${n.k ? ` · killed you ×${n.k}` : ''}${n.sv ? ` · got away ×${n.sv}` : ''}${n.heir ? ` · heir of ${esc(n.heir)}` : ''}${n.mem.length ? ` · “${esc(n.mem[0])}”` : ''}</small></div>`;
    }
    if (!caps.length) h += '<p><em>No names yet.</em></p>';
    h += '</div>';
    if (FS.news.length) { h += '<div class="card"><b>Word on the road</b>'; for (const m of FS.news.slice(0, 4)) h += `<div class="row"><em>Day ${m.d}</em> — ${esc(m.t)}</div>`; h += '</div>'; }
    return h;
  }
  serialize() {
    if (!this.touched) return undefined;
    for (const e of this.ents) { const n = e.cap; if (n && e.z && n.f === 'horde' && !n.boss) { n.px = Math.round(e.z.pos.x); n.pz = Math.round(e.z.pos.z); } }
    const camps = {};
    for (const c of this.camps) if (c.seen || c.cd != null || c.turned || c.looted) camps[c.id] = { s: c.seen ? 1 : 0, cd: c.cd, t: c.turned ? 1 : 0, l: c.looted ? 1 : 0 };
    return { v: 1, r: this.M.save(), camps };
  }
  restore(d) {
    if (!d || typeof d !== 'object') return;
    for (const e of [...this.ents]) if (e.cap) { this.M.unadopt(e); this.#apply(e); }
    if (this.M.load(d.r, this.camps)) this.touched = true;
    this.M.drain();
    for (const c of this.camps) { const s = d.camps?.[c.id]; if (!s) continue; c.seen = !!s.s; c.cd = Number.isFinite(s.cd) ? s.cd : null; c.turned = !!s.t; c.looted = !!s.l; }
    for (const [id, z] of Object.entries(this.bossZ)) { if (z.fxE) z.fxE.cap = null; this.bossSpawned(id, z); }
    this.#calm();
  }
}
