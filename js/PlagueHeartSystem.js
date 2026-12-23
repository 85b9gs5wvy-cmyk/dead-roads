// PlagueHeartSystem.js – Phase 7 endgame.
//
//   Three pulsing Plague Hearts (plague_heart.glb) sit in high-risk spots: behind the Gas Station, in an Eastside lot (v2.5c: was beside the Route 9
//   Garage – SafeZones.js), and far down the road to the south. Each has 700 HP, a crimson PointLight that beats like a heart and
//   a few guards. Hurting one (any weapon, Molotov fire) makes it SHRIEK – a massive NoiseEvent – and every 25 % of
//   health lost it sends a defensive wave (walkers + Sprinters) after you. Destroy all three and the valley is clear:
//   the "Legacy Complete" screen offers Endless Mode (keep playing) or a New Game.
//
//   WeaponSystem.extraTargets = hearts (meshes(), hitObject()) · ThrowableSystem.hearts = hearts (near(), damageArea())
import * as THREE from 'three';
import { pushOut, SAFE } from './SafeZones.js';   // v2.5c: waves stay out of claimable bases

const MAX_HP = 700;
/** v2.6: a heart (1.1 m body + its guards' spawn ring) keeps this far from every doorway – nobody is walled in by one */
export const HEART_DOOR_CLEAR = 2.6;
/**
 * v2.6 (Step 6 reserved hook): room-socketed hearts. A spot may say `room: '<interior id>'` – a heart grown inside a
 * building. Whatever the spot, the heart is slid straight away from any doorway closer than HEART_DOOR_CLEAR, so a door
 * always opens onto clear floor (the hearts of today are all outdoors and already clear; this keeps future sockets honest).
 * Mutates and returns `pos`. doors: [{ x, z }]
 */
export function socketHeart(pos, doors = [], clear = HEART_DOOR_CLEAR) {
  for (let pass = 0; pass < 4; pass++) {
    let moved = false;
    for (const d of doors) {
      const dx = pos.x - d.x, dz = pos.z - d.z, L = Math.hypot(dx, dz);
      if (L >= clear) continue;
      const ux = L > 1e-6 ? dx / L : 1, uz = L > 1e-6 ? dz / L : 0;
      pos.x = d.x + ux * clear; pos.z = d.z + uz * clear; moved = true;
    }
    if (!moved) break;
  }
  return pos;
}
/**
 * v2.9.6 (Phase B7): explicit `plague_heart_room` sockets inside Dead Harvest buildings (plot frame: lx, lz on the ground
 * floor). A socket only counts if it passes both checks against the building's own metadata (models/dh_<name>.json):
 *   clearance – at least HEART_ROOM_CLEAR m from every ground-floor wall / fitting (cols with lv null or 0) and
 *               HEART_DOOR_CLEAR from every door;
 *   nav       – reachable on foot from inside the front door over a 0.5 m grid of free floor (0.45 m body radius).
 * findRoomSocket() searches the whole floor for the roomiest spot (tests check the shipped socket against it).
 */
export const HEART_ROOM_CLEAR = 2.6;
const groundCols = (M) => (M.cols ?? []).filter((c) => c.lv === null || c.lv === undefined || c.lv === 0);
const boxDist = (c, x, z) => Math.hypot(Math.max(0, Math.abs(x - c.x) - c.hw), Math.max(0, Math.abs(z - c.z) - c.hd));
export function roomClearance(M, x, z) { let d = Infinity; for (const c of groundCols(M)) d = Math.min(d, boxDist(c, x, z)); return d; }
function doorSpots(M) { return (M.doors ?? []).filter((d) => (d.lv ?? 0) === 0).map((d) => ({ x: d.col.x, z: d.col.z })); }
/** cells of free floor reachable from just inside the front door (key "i,j" → [x, z]) */
export function reachableFloor(M, step = 0.5, body = 0.45) {
  const D = M.door; if (!D) return new Map();
  const start = [(D.a + D.b) / 2, (D.pi ?? D.po - 0.3) - 0.6], cols = groundCols(M), free = (x, z) => Math.abs(x) < M.hw - 0.2 && Math.abs(z) < M.hd - 0.2 && cols.every((c) => boxDist(c, x, z) >= body);
  const key = (i, j) => `${i},${j}`, out = new Map(), q = [];
  const i0 = Math.round(start[0] / step), j0 = Math.round(start[1] / step);
  if (!free(i0 * step, j0 * step)) return out;
  out.set(key(i0, j0), [i0 * step, j0 * step]); q.push([i0, j0]);
  while (q.length) {
    const [i, j] = q.shift();
    for (const [di, dj] of [[1, 0], [-1, 0], [0, 1], [0, -1]]) {
      const a = i + di, b = j + dj, k = key(a, b); if (out.has(k)) continue;
      const x = a * step, z = b * step; if (!free(x, z)) continue;
      out.set(k, [x, z]); q.push([a, b]);
    }
  }
  return out;
}
/** does a socket pass both checks? → { ok, clear, reach, door } */
export function checkRoomSocket(M, lx, lz, clear = HEART_ROOM_CLEAR) {
  const c = roomClearance(M, lx, lz), door = Math.min(Infinity, ...doorSpots(M).map((d) => Math.hypot(d.x - lx, d.z - lz)));
  const R = reachableFloor(M); let reach = false; for (const [x, z] of R.values()) if (Math.hypot(x - lx, z - lz) < 0.36) { reach = true; break; }
  return { ok: c >= clear && door >= HEART_DOOR_CLEAR && reach, clear: c, reach, door };
}
/** the roomiest reachable spot on the ground floor (or null) */
export function findRoomSocket(M, clear = HEART_ROOM_CLEAR) {
  let best = null;
  for (const [x, z] of reachableFloor(M).values()) {
    const c = roomClearance(M, x, z); if (c < clear) continue;
    if (doorSpots(M).some((d) => Math.hypot(d.x - x, d.z - z) < HEART_DOOR_CLEAR)) continue;
    if (!best || c > best.clear + 1e-9) best = { lx: x, lz: z, clear: c };
  }
  return best;
}
const CSS = `
#p7win { position: fixed; inset: 0; z-index: 40; display: none; place-items: center; text-align: center; font-family: "Segoe UI", system-ui, sans-serif; color: #e9e1d2;
  background: radial-gradient(ellipse at center, rgba(34,24,14,.97), rgba(6,5,4,1)); }
#p7win.show { display: grid; animation: p7fade 1.6s ease both; }
@keyframes p7fade { from { opacity: 0; } to { opacity: 1; } }
#p7win .tag { font-size: 11px; letter-spacing: .5em; text-transform: uppercase; color: #c9a25c; }
#p7win h1 { margin: 10px 0 6px; font: 300 clamp(30px, 6vw, 64px)/1.05 Georgia, "Times New Roman", serif; letter-spacing: .04em; }
#p7win .sub { font-size: 14px; color: rgba(233,225,210,.7); max-width: 560px; margin: 0 auto; line-height: 1.5; padding: 0 16px; }
#p7win .stats { display: flex; gap: 26px; justify-content: center; flex-wrap: wrap; margin: 22px 0 26px; }
#p7win .stats div { font-size: 10px; letter-spacing: .25em; text-transform: uppercase; color: rgba(233,225,210,.5); }
#p7win .stats b { display: block; font: 600 26px Georgia, serif; color: #e9e1d2; letter-spacing: 0; margin-top: 4px; }
#p7win .names { font-size: 12px; color: rgba(233,225,210,.55); margin-bottom: 22px; }
#p7win button { cursor: pointer; margin: 0 6px 8px; padding: 12px 22px; background: rgba(233,225,210,.06); border: 1px solid rgba(233,225,210,.3); color: #e9e1d2;
  font: 600 11px "Segoe UI", system-ui, sans-serif; letter-spacing: .2em; text-transform: uppercase; }
#p7win button.main { border-color: #c9a25c; background: rgba(201,162,92,.16); }
#p7win button:hover { border-color: #e3c98c; }
@media (max-height: 500px) { #p7win h1 { margin: 4px 0; } #p7win .stats { margin: 10px 0 12px; } #p7win .stats b { font-size: 20px; } #p7win .names { margin-bottom: 10px; } }
.p7-heartbar { position: absolute; left: 50%; bottom: 74px; transform: translateX(-50%); width: min(360px, 60vw); display: none; text-align: center; pointer-events: none;
  font-size: 10px; letter-spacing: .35em; text-transform: uppercase; color: #ff8a7a; text-shadow: 0 1px 3px #000; }
.p7-heartbar.show { display: block; }
.p7-heartbar .t { height: 5px; background: rgba(0,0,0,.5); margin-top: 5px; border: 1px solid rgba(255,90,70,.35); }
.p7-heartbar .t i { display: block; height: 100%; background: linear-gradient(90deg, #7a0d0d, #ff3b2a); transform-origin: left; }
body.touch .p7-heartbar { bottom: auto; top: 108px; width: 34vw; }
`;

export class PlagueHeartSystem extends EventTarget {
  /**
   * @param {object} o { scene, loader, zombies, game, hud, audio, controller, particles, community, dayNight,
   *                     spots: [{ id, name, pos: Vector3, yaw }], onOpen(), onClose(), onNewGame() }
   * Events: 'damaged', 'destroyed' (detail: heart), 'victory'
   */
  constructor(o) {
    super();
    Object.assign(this, o);
    this.hearts = [];
    this.victory = false;           // shown once; Endless Mode afterwards
    this.pool = null;
    const st = document.createElement('style'); st.textContent = CSS; document.head.appendChild(st);
    this.winEl = document.createElement('div'); this.winEl.id = 'p7win'; document.body.appendChild(this.winEl);
    this.bar = document.createElement('div'); this.bar.className = 'p7-heartbar';
    this.bar.innerHTML = '<span class="n">Plague Heart</span><div class="t"><i></i></div>';
    (this.hud.root ?? document.body).appendChild(this.bar);
    this.barFill = this.bar.querySelector('i'); this.barName = this.bar.querySelector('.n');
  }

  get alive() { return this.hearts.filter((h) => !h.dead); }
  get remaining() { return this.alive.length; }
  get isVictoryOpen() { return this.winEl.classList.contains('show'); }

  async init() {
    for (const s of this.spots) {
      let inst = null;
      try { inst = await this.loader.load('./models/plague_heart.glb'); } catch (e) { console.warn('plague_heart.glb missing', e); }
      const root = inst?.scene ?? new THREE.Group();
      socketHeart(s.pos, this.doors?.() ?? []);   // v2.6: never in a doorway (room-socketed spots included)
      root.position.copy(s.pos); root.rotation.y = s.yaw ?? 0;
      this.scene.add(root);
      const meshes = []; const veinMats = new Map();
      root.traverse((o) => {
        if (!o.isMesh) return;
        o.castShadow = true; o.receiveShadow = true;
        if (o.material?.name === 'Veins' || o.material?.name === 'Pustule') {   // own copies so each heart pulses on its own
          if (!veinMats.has(o.material.name)) { const m = o.material.clone(); m.emissive = m.emissive ?? new THREE.Color(1, 0.15, 0.08); veinMats.set(o.material.name, m); }
          o.material = veinMats.get(o.material.name);
        }
        meshes.push(o);
      });
      const light = new THREE.PointLight(0xff2a1a, 30, 18, 1.6); light.position.set(0, 1.6, 0); root.add(light);
      const h = { id: s.id, name: s.name, pos: s.pos.clone(), root, meshes, light, veinMats: [...veinMats.values()],
        heart: root.getObjectByName('Heart'), hp: MAX_HP, dead: false, phase: Math.random() * 6, nextWave: 0.75, shriekCd: 0, beatT: 0, dying: 0 };
      this.hearts.push(h);
      // a few guards around each heart
      for (let k = 0; k < (s.guards ?? 2); k++) {
        const a = (k / (s.guards ?? 2)) * Math.PI * 2 + 0.6, r = 5 + Math.random() * 2;
        const gp = new THREE.Vector3(s.pos.x + Math.cos(a) * r, 0, s.pos.z + Math.sin(a) * r); this.zombies.snap?.(gp);   // v1.1: keep guards out of buildings
        await this.zombies.addSpecial(k === 0 && s.sprinter ? 'sprinter' : 'walker', gp);
      }
    }
  }

  // ------------------------------------------------------------------ targeting API (weapons / throwables / map)
  meshes() {
    const out = []; for (const h of this.hearts) if (!h.dead) out.push(...h.meshes);
    return out;
  }
  #ofMesh(obj) { return this.hearts.find((h) => !h.dead && h.meshes.includes(obj)) ?? null; }

  /** WeaponSystem: returns true if `obj` belonged to a living heart */
  hitObject(obj, amount, point, dir, kind = 'gun') {
    const h = this.#ofMesh(obj); if (!h) return false;
    this.particles?.bloodBurst(point, dir ?? new THREE.Vector3(0, 1, 0), kind === 'shotgun' ? 6 : 18);
    this.damage(h, kind === 'shotgun' ? amount * 1.15 : amount, kind);
    return true;
  }

  near(p, r) { return this.hearts.some((h) => !h.dead && Math.hypot(h.pos.x - p.x, h.pos.z - p.z) < 1.1 + r && p.y < h.pos.y + 2.6); }

  /** Molotov fire etc. */
  damageArea(p, r, amount, kind = 'fire') {
    for (const h of this.hearts) if (!h.dead && Math.hypot(h.pos.x - p.x, h.pos.z - p.z) < r + 1.0) this.damage(h, amount, kind);
  }

  damage(h, amount, kind = 'gun') {
    if (h.dead || amount <= 0) return;
    h.hp = Math.max(0, h.hp - amount);
    h.hurtT = 0.25; h.lastHit = performance.now();
    if (h.shriekCd <= 0) {
      h.shriekCd = 9;
      const d = this.#dist(h.pos);
      this.audio?.heartShriek(Math.min(1, d / 80));
      this.game.emitNoise(h.pos, 110, { loudness: 1, source: 'heart' });   // the whole valley hears it
      this.hud.screamFx?.(THREE.MathUtils.clamp(1 - d / 50, 0.2, 0.8));
    }
    const frac = h.hp / MAX_HP;
    if (frac <= h.nextWave && h.hp > 0) { h.nextWave -= 0.25; this.#wave(h); }
    this.dispatchEvent(new CustomEvent('damaged', { detail: h }));
    if (h.hp <= 0) this.#destroy(h);
  }

  async #wave(h) {
    this.pool ??= await this.zombies.addPool(12, ['sprinter', 'walker', 'walker', 'sprinter', 'walker', 'walker', 'walker', 'sprinter', 'walker', 'walker', 'walker', 'walker']);
    const free = this.pool.filter((z) => z.state === 'Dead' && !z.root.visible);
    const day = this.dayNight?.day ?? 1;
    const n = Math.min(free.length, 3 + Math.min(4, Math.floor(day / 2)) + (h.hp < MAX_HP * 0.3 ? 2 : 0));
    const sprinters = free.filter((z) => z.type === 'sprinter'), walkers = free.filter((z) => z.type !== 'sprinter');
    const pick = [...sprinters.slice(0, 1 + Math.floor(n / 4)), ...walkers].slice(0, n);
    const target = this.controller.position.clone();
    pick.forEach((z, i) => {
      const a = (i / pick.length) * Math.PI * 2 + Math.random() * 0.4, r = 9 + Math.random() * 6;
      // v2.5c: never inside a claimable base's wave exclusion – they arrive from outside it
      const q = pushOut(h.pos.x + Math.cos(a) * r, h.pos.z + Math.sin(a) * r, this.safeBases ?? [], SAFE.wave);
      this.zombies.deploy(z, new THREE.Vector3(q.x, 0, q.z), target);
    });
    this.hud.toast(`The ${h.name} heart calls its children — ${pick.length} coming`, true);
  }

  #destroy(h) {
    h.dead = true; h.dying = 2.2;
    this.audio?.heartDeath();
    this.particles?.bloodBurst(h.pos.clone().setY(h.pos.y + 1.2), new THREE.Vector3(0, 1, 0), 80);
    for (let k = 0; k < 6; k++) this.particles?.splat(h.pos.x + (Math.random() - 0.5) * 5, h.pos.z + (Math.random() - 0.5) * 5, 1.4);
    // the guards' hold on this place breaks: zombies nearby flee into the dark
    for (const z of this.zombies.zombies) if (z.state !== 'Dead' && z.state !== 'Sleep' && Math.hypot(z.pos.x - h.pos.x, z.pos.z - h.pos.z) < 25) this.zombies.damage(z, 25, z.pos.clone(), new THREE.Vector3(z.pos.x - h.pos.x, 0, z.pos.z - h.pos.z).normalize());
    this.zombies.safeZones.push({ x: h.pos.x, z: h.pos.z, r: 22 });
    const left = this.remaining;
    this.hud.banner(`${h.name} heart destroyed`, [left ? `${left} Plague Heart${left === 1 ? '' : 's'} left in the valley` : 'The valley falls silent…']);
    this.dispatchEvent(new CustomEvent('destroyed', { detail: h }));
    if (!left && !this.victory) setTimeout(() => this.showVictory(), 3500);
  }

  // ------------------------------------------------------------------ victory
  showVictory() {
    this.victory = true;
    const c = this.community, alive = c.living;
    const kills = c.survivors.reduce((s, x) => s + (x.kills ?? 0), 0);
    const fallen = c.survivors.filter((s) => s.status === 'kia');
    this.winEl.innerHTML = `
      <div><div class="tag">Legacy complete</div>
      <h1>The valley is clear</h1>
      <div class="sub">The last Plague Heart is ash. Route 9 is quiet for the first time since the fall — and the people at the safehouse lived to see it.</div>
      <div class="stats"><div>Days survived<b>${this.dayNight?.day ?? 1}</b></div><div>Survivors<b>${alive.length}</b></div><div>Zombies killed<b>${kills}</b></div><div>Fallen<b>${fallen.length}</b></div></div>
      <div class="names">${alive.map((s) => s.name).join(' · ')}${fallen.length ? `<br>Remembered: ${fallen.map((s) => s.name).join(' · ')}` : ''}</div>
      <button class="main" data-endless>Keep playing · Endless</button><button data-new>New game</button></div>`;
    this.winEl.classList.add('show');
    this.onOpen?.();
    this.winEl.querySelector('[data-endless]').addEventListener('click', () => { this.winEl.classList.remove('show'); this.onClose?.(); this.hud.toast('Endless Mode — the dead still walk, but the Hearts are gone'); });
    this.winEl.querySelector('[data-new]').addEventListener('click', () => this.onNewGame?.());
    this.dispatchEvent(new CustomEvent('victory'));
  }

  // ------------------------------------------------------------------ per frame
  update(dt, { paused = false } = {}) {
    if (paused) return;
    const p = this.controller.position;
    let focus = null, fd = 30;
    for (const h of this.hearts) {
      if (h.dying > 0) {                     // collapse + fade the glow
        h.dying -= dt; const k = Math.max(0, h.dying / 2.2);
        if (h.heart) h.heart.scale.set(1 + (1 - k) * 0.3, k * 0.9 + 0.1, 1 + (1 - k) * 0.3);
        h.light.intensity = 30 * k;
        for (const m of h.veinMats) m.emissiveIntensity = k;
        if (h.dying <= 0) { if (h.heart) h.heart.visible = false; h.light.intensity = 0; }
        continue;
      }
      if (h.dead) continue;
      h.shriekCd = Math.max(0, h.shriekCd - dt);
      h.hurtT = Math.max(0, (h.hurtT ?? 0) - dt);
      // heartbeat: faster as it weakens
      const rate = 0.9 + 1.4 * (1 - h.hp / MAX_HP);
      h.phase += dt * rate * Math.PI * 2;
      const beat = Math.max(0, Math.sin(h.phase)) ** 6 + 0.6 * Math.max(0, Math.sin(h.phase - 0.9)) ** 8;
      const s = 1 + 0.07 * beat + 0.05 * (h.hurtT > 0 ? Math.random() : 0);
      if (h.heart) h.heart.scale.set(s, s * 0.98, s);
      h.light.intensity = 14 + 46 * beat + (h.hurtT > 0 ? 40 : 0);
      for (const m of h.veinMats) m.emissiveIntensity = 0.8 + 2.6 * beat;
      const d = Math.hypot(p.x - h.pos.x, p.z - h.pos.z);
      h.beatT -= dt;
      if (h.beatT <= 0) { h.beatT = 1 / rate; if (d < 40) this.audio?.heartBeat(d / 40); }
      if (d < fd) { fd = d; focus = h; }
    }
    // health bar while you are close to a living heart
    this.bar.classList.toggle('show', !!focus);
    if (focus) {
      this.barFill.style.transform = `scaleX(${focus.hp / MAX_HP})`;
      const name = `Plague Heart · ${focus.name}`; if (this.barName.textContent !== name) this.barName.textContent = name;
    }
  }

  #dist(p) { const c = this.controller.position; return Math.hypot(c.x - p.x, c.z - p.z); }

  /** cheat / map helpers */
  nextAlive(from = this.controller.position) {
    let best = null, bd = Infinity;
    for (const h of this.alive) { const d = Math.hypot(h.pos.x - from.x, h.pos.z - from.z); if (d < bd) { bd = d; best = h; } }
    return best;
  }
  markers() { return this.hearts.map((h) => ({ x: h.pos.x, z: h.pos.z, dead: h.dead, name: h.name, frac: h.hp / MAX_HP })); }

  // ------------------------------------------------------------------ save / load (plain JSON)
  serialize() { return { hp: this.hearts.map((h) => Math.round(h.hp)), victory: this.victory }; }
  restore(d) {
    if (!d) return;
    this.victory = !!d.victory;
    (d.hp ?? []).forEach((hp, i) => {
      const h = this.hearts[i]; if (!h) return;
      h.hp = Math.max(0, Math.min(MAX_HP, hp));
      h.nextWave = Math.ceil((h.hp / MAX_HP) / 0.25 - 1e-6) * 0.25 - 0.25;   // next threshold strictly below current health
      if (h.hp <= 0) {
        h.dead = true; h.dying = 0; if (h.heart) h.heart.visible = false; h.light.intensity = 0;
        for (const m of h.veinMats) m.emissiveIntensity = 0;
        this.zombies.safeZones.push({ x: h.pos.x, z: h.pos.z, r: 22 });
      }
    });
  }
}
