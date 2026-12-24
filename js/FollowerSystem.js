// FollowerSystem.js – Phase 6: your community, in the flesh.
//
//   • Every living survivor you are not playing stands guard at the safehouse (porch / yard posts) using
//     survivor.glb. Guards shoot zombies that come within ~13 m of their post and duck inside when hurt.
//   • Enlist ONE survivor as a follower (Tab menu "Take along", or E while looking at a guard). A follower:
//       – walks / runs after you, hops into the truck's passenger seat when you drive and climbs out with you
//       – fights: pistol at range (own 12-round magazine, refilled from the Ammo stockpile), melee up close
//       – carries a SECOND rucksack (ScavengeSystem.altCarrier) and drops it in the locker when you get home
//       – takes real damage and can die for good (God Mode protects them too); patches up with Meds when hurt
//   • Zombies see followers and guards as targets (ZombieManager.npcs).
//
// Also exports NpcActor – a small survivor.glb puppet (animation, steering, collision, tinting) that
// RadioSystem reuses for stranded survivors and the wandering trader.
import * as THREE from 'three';
import { JOBS } from './Survivors.js';   // v2.9.2 (B3): base jobs – where each worker stands

export const SURVIVOR_URL = './models/survivor.glb';

/** v2.9.8: basic outdoor pathing round the home building. box = its footprint { x0, x1, z0, z1 } (world, axis-aligned).
 *  If the straight line a → b crosses the box (grown by 0.8 m), returns the next corner to walk to (the box grown by 1.6 m),
 *  going round the shorter side; else null (walk straight). A goal inside the grown box (a porch post) → null. Pure. */
export function routeAround(box, ax, az, bx, bz) {
  if (!box) return null;
  const g = (m) => ({ x0: box.x0 - m, x1: box.x1 + m, z0: box.z0 - m, z1: box.z1 + m }), A = g(0.8), C = g(1.6);
  const inside = (r, x, z) => x > r.x0 && x < r.x1 && z > r.z0 && z < r.z1;
  if (inside(A, bx, bz) || inside(A, ax, az)) return null;
  const hits = (r, x0, z0, x1, z1) => {   // Liang–Barsky: does the segment enter the rect?
    let t0 = 0, t1 = 1; const dx = x1 - x0, dz = z1 - z0;
    for (const [p, q] of [[-dx, x0 - r.x0], [dx, r.x1 - x0], [-dz, z0 - r.z0], [dz, r.z1 - z0]]) {
      if (p === 0) { if (q < 0) return false; continue; }
      const t = q / p; if (p < 0) { if (t > t1) return false; if (t > t0) t0 = t; } else { if (t < t0) return false; if (t < t1) t1 = t; }
    }
    return t0 < t1;
  };
  if (!hits(A, ax, az, bx, bz)) return null;
  const K = [[C.x0, C.z0], [C.x1, C.z0], [C.x1, C.z1], [C.x0, C.z1]], d = (p, x, z) => Math.hypot(p[0] - x, p[1] - z);
  let best = null;
  for (const dir of [1, -1]) {   // walk the corners one way round, then the other: the shorter visible route wins
    let i = K.reduce((bi, p, k) => (!hits(A, ax, az, p[0], p[1]) && (bi < 0 || d(p, ax, az) < d(K[bi], ax, az)) ? k : bi), -1);
    if (i < 0) return null;
    const first = K[i]; let len = d(first, ax, az), cur = first;
    for (let n = 0; n < 4 && hits(A, cur[0], cur[1], bx, bz); n++) { const nx = K[(i + dir + 4) % 4]; len += d(nx, cur[0], cur[1]); cur = nx; i = (i + dir + 4) % 4; }
    len += d(cur, bx, bz);
    if (!best || len < best.len) best = { len, x: first[0], z: first[1] };
  }
  // already standing at that corner: take the next one toward the goal
  return best && Math.hypot(best.x - ax, best.z - az) > 0.4 ? { x: best.x, z: best.z } : null;
}

// per-survivor clothing so people are recognisable at a glance (colours multiply the neutral textures)
const LOOKS = {
  marcus: { jacket: 0x9a6236, cap: 0x45512f, hair: 0x2b2017, skin: 0xc79a80, capOn: true },
  lena:   { jacket: 0x557a95, cap: 0x333333, hair: 0x120d0b, skin: 0xd9b49c, capOn: false },
  jesse:  { jacket: 0xa8382a, cap: 0x2c2c33, hair: 0x5a3b22, skin: 0xe0bba0, capOn: true },
};
const RECRUIT_LOOKS = [
  { jacket: 0x6d7a4a, cap: 0x5c4630, hair: 0x3a2a1c, skin: 0xa8765a, capOn: true },
  { jacket: 0x8b8b92, cap: 0x2a3550, hair: 0x7a6a55, skin: 0xe2c2aa, capOn: false },
  { jacket: 0x3f4f6b, cap: 0x8a2c22, hair: 0x15100c, skin: 0x8a5e45, capOn: true },
  { jacket: 0xb08a3c, cap: 0x2b2b2b, hair: 0x2a1d14, skin: 0xcfa58a, capOn: false },
  { jacket: 0x7a3f5c, cap: 0x3c3c3c, hair: 0xa58a5c, skin: 0xe6c8b4, capOn: true },
];
export function lookFor(id = '') {
  if (LOOKS[id]) return LOOKS[id];
  let h = 0; for (const ch of String(id)) h = (h * 31 + ch.charCodeAt(0)) >>> 0;
  return RECRUIT_LOOKS[h % RECRUIT_LOOKS.length];
}

// guard posts in safehouse-local space (porch faces local +Z)
// v1.2: the enterable safehouse – two guards watch through the boarded front windows from inside, two hold the porch,
// the rest cover the side and back yards (clear of the barricades)
const POSTS = [[2.8, 0.6, 3.25], [-2.8, 0.6, 3.25], [3.8, 0.56, 5.3], [-3.8, 0.56, 5.3], [7.0, 0, 1.0], [6.2, 0, -5.4], [-5.9, 0, -5.2]];
const ONCE = new Set(['Melee', 'Hit', 'Death']);
const _v = new THREE.Vector3(), _w = new THREE.Vector3();

// =====================================================================================
export class NpcActor {
  /**
   * @param {{scene:THREE.Object3D, mixer:THREE.AnimationMixer, actions:object}} inst  from ModelLoader.load(SURVIVOR_URL)
   * @param {object} o { scene, zombies, look, name }
   */
  constructor(inst, { scene, zombies, look = RECRUIT_LOOKS[0], name = '' }) {
    Object.assign(this, { root: inst.scene, mixer: inst.mixer, actions: inst.actions, zombies, name });
    this.pos = new THREE.Vector3(); this.yaw = 0; this.speed = 0; this.anim = null;
    this.health = 100; this.dead = false; this.stuckT = 0; this.sideT = 0;
    this.meshes = [];
    this.root.traverse((o) => { if (o.isMesh) { this.meshes.push(o); o.castShadow = true; o.receiveShadow = true; } });
    this.gun = this.root.getObjectByName('Gun');
    this.pack = this.root.getObjectByName('Backpack');
    this.capNode = this.root.getObjectByName('Cap');
    this.head = this.root.getObjectByName('Head');
    // what ZombieManager sees (plain object: no back-reference needed by zombies)
    this.npc = { pos: this.pos, alive: true, hidden: false, riding: false, hurt: (amount, z) => this.onHurt?.(amount, z) };
    this.onHurt = null;
    this.applyLook(look);
    if (this.pack) this.pack.visible = false;
    scene.add(this.root);
  }

  applyLook(look) {
    const tint = { Jacket: look.jacket, Cap: look.cap, Hair: look.hair, Skin: look.skin, Backpack: look.pack ?? 0xb8b09a };
    const done = new Map();
    for (const m of this.meshes) {
      const name = m.material?.name; if (!(name in tint)) continue;
      if (!done.has(name)) { const c = m.material.clone(); c.color = new THREE.Color(tint[name]); done.set(name, c); (this._ownMats ??= []).push(c); }
      m.material = done.get(name);
    }
    if (this.capNode) this.capNode.visible = look.capOn !== false;
  }

  play(name, fade = 0.25, once = ONCE.has(name)) {
    const next = this.actions?.[name]; if (!next) return;
    if (this.anim === name && !once) return;
    const prev = this.anim ? this.actions[this.anim] : null;
    next.reset(); next.enabled = true; next.setEffectiveTimeScale(1); next.setEffectiveWeight(1);
    if (once) { next.setLoop(THREE.LoopOnce, 1); next.clampWhenFinished = true; }
    if (prev && prev !== next && fade > 0) { next.play(); prev.crossFadeTo(next, fade, false); }
    else { if (prev && prev !== next) prev.stop(); next.play(); }
    this.anim = name; this.animT = 0;
  }

  /** pick the locomotion clip for the current speed (unless a one-shot is playing) */
  locomote(idle = 'Idle') {
    if (this.busyT > 0 || this.dead) return;
    const name = this.speed > 3.2 ? 'Run' : this.speed > 0.2 ? 'Walk' : idle;
    this.play(name, 0.25, false);
    const a = this.actions?.[this.anim];
    if (a && name === 'Walk') a.setEffectiveTimeScale(THREE.MathUtils.clamp(this.speed / 1.35, 0.6, 1.8));
    if (a && name === 'Run') a.setEffectiveTimeScale(THREE.MathUtils.clamp(this.speed / 4.6, 0.7, 1.4));
  }

  face(target, dt, rate = 6) {
    const want = Math.atan2(target.x - this.pos.x, target.z - this.pos.z);
    let d = want - this.yaw; d = Math.atan2(Math.sin(d), Math.cos(d));
    this.yaw += THREE.MathUtils.clamp(d, -rate * dt, rate * dt);
    return Math.abs(d);
  }

  /** walk toward `target` at `speed` with obstacle push-out + simple unstick sidestep */
  moveToward(target, speed, dt) {
    // v1.2: walk round furniture and through doorways (opening closed doors on the way)
    const nav = this.zombies.nav;
    if (nav) {
      this.navT = (this.navT ?? 0) - dt;
      if (this.navT <= 0 || !this._wp || Math.hypot(target.x - this._goal.x, target.z - this._goal.z) > 0.6 || Math.abs((target.y ?? 0) - this._goal.y) > 1.2) {
        const r = nav.route(this.pos, target, { opener: true });
        this._wp = (this._wp ?? new THREE.Vector3()).copy(r.point); this._goal = (this._goal ?? new THREE.Vector3()).copy(target);
        this.navT = 0.3; this._waitDoor = r.blocked; this._stair = r.stair ?? null;
        if (r.teleport) { this.placeAt(r.teleport); this._wp = null; this._stair = null; return; }   // v1.5: through a stairwell door
      }
      target = this._wp;
      if (this._waitDoor && Math.hypot(target.x - this.pos.x, target.z - this.pos.z) < 0.5) { this.speed = 0; this.place(); return; }   // door swinging open
    }
    // v1.5.1 anti-stuck failsafe (same as the zombies): no progress toward another floor for 1.2 s → onto the stair lane
    const goalY = this._goal?.y ?? target.y;
    if (nav?.unstick && Math.abs(goalY - this.pos.y) > 1.2 && !this._stair) {
      const w = this._prog ??= { t: 0, x: this.pos.x, z: this.pos.z };
      w.t += dt;
      if (w.t >= 1.2) { if (Math.hypot(this.pos.x - w.x, this.pos.z - w.z) < 0.25) { const info = nav.unstick(this.pos, goalY); if (info) { this._stair = info; this._wp = null; } } w.t = 0; w.x = this.pos.x; w.z = this.pos.z; }
    } else this._prog = null;
    if (this._stair && nav?.stairAssist) {   // v1.5: on a staircase – straight up / down the centre line, no wall snags
      this.yaw = Math.atan2(target.x - this.pos.x, target.z - this.pos.z); this.speed = Math.min(speed, 2.6); this.sideT = 0;
      this.pos.x += Math.sin(this.yaw) * this.speed * dt; this.pos.z += Math.cos(this.yaw) * this.speed * dt;
      const y = nav.stairAssist(this.pos, this._stair, dt);
      if (y !== null) { this.pos.y = y; this.stuckT = 0; if (!this.riding) { this.root.position.copy(this.pos); this.root.rotation.set(0, this.yaw, 0); } return; }
      this._stair = null;
    }
    if (this.sideT > 0) { this.sideT -= dt; this.yaw += this.sideDir * dt * 1.6; }
    else this.face(target, dt, 7);
    this.speed = speed;
    const bx = this.pos.x, bz = this.pos.z;
    this.pos.x += Math.sin(this.yaw) * speed * dt; this.pos.z += Math.cos(this.yaw) * speed * dt;
    this.zombies.collide(this.pos);
    const moved = Math.hypot(this.pos.x - bx, this.pos.z - bz);
    if (speed > 0.5 && moved < speed * dt * 0.3) this.stuckT += dt; else this.stuckT = Math.max(0, this.stuckT - dt);
    if (this.stuckT > 0.9) { this.stuckT = 0; this.sideT = 0.7; this.sideDir = Math.random() < 0.5 ? -1 : 1; }
    this.place();
  }

  placeAt(p, yaw = this.yaw) { this.pos.set(p.x, p.y ?? 0, p.z); this.yaw = yaw; this.place(true); }

  place(snap = false) {
    const g = this.zombies.groundAt(this.pos.x, this.pos.z, snap ? this.pos.y + 0.2 : this.pos.y);
    if (snap || g > this.pos.y) this.pos.y = g; else this.pos.y += (g - this.pos.y) * 0.5;   // step up at once, settle down smoothly
    if (!this.riding) {
      this.root.position.copy(this.pos);
      this.root.rotation.set(0, this.yaw, 0);
    }
  }

  /** world position of the muzzle (gun hand), for flashes */
  muzzle(out) {
    const h = this.gun ?? this.root;
    return h.localToWorld(out.set(0, -0.2, 0.04));
  }

  setVisible(v) { this.root.visible = v; this.npc.hidden = !v; }

  update(dt) {
    this.mixer?.update(dt);
    this.animT = (this.animT ?? 0) + dt;
    if (this.busyT > 0) { this.busyT -= dt; if (this.busyT <= 0 && !this.dead) this.anim = null; }
  }

  /** Phase 8: free everything this actor owns (traders / rescued survivors come and go all session) */
  dispose() {
    this.root.parent?.remove(this.root);
    this.mixer?.stopAllAction(); this.mixer?.uncacheRoot?.(this.root);
    for (const m of this._ownMats ?? []) m.dispose?.();
    this._ownMats = [];
  }
}

// =====================================================================================
export class FollowerSystem extends EventTarget {
  /**
   * @param {object} o { scene, loader, community, zombies, controller, camera, game, hud, audio, particles, base, vehicle, house, dayNight }
   * Events: 'changed' (enlisted / dismissed / died / deposited – a good moment to save), 'shot' (detail: position)
   */
  constructor(o) {
    super();
    Object.assign(this, o);
    this.actors = new Map();          // survivor.id -> NpcActor
    this.pending = new Set();
    this.ruck = null;                 // the follower's (second) rucksack
    this.mag = 12;
    this._ePrev = false; this._ray = new THREE.Raycaster();
    this.posts = POSTS.map(([x, y, z]) => (this.house ? this.house.localToWorld(new THREE.Vector3(x, y, z)) : new THREE.Vector3(x, y, z)));
    this.foot = this.#footOf(this.house);   // v2.9.8: walk round the home, not through it
    this.flash = new THREE.PointLight(0xffc27a, 0, 9, 2); this.scene.add(this.flash);
    this.#buildPanel();
    // second rucksack hook for ScavengeSystem
    const self = this;
    this.carrier = {
      get name() { return self.followerSurvivor?.name.split(' ').pop() ?? 'Your follower'; },
      canTake: () => { const a = self.followerActor; return !!a && !a.dead && !self.ruck && a.pos.distanceTo(self.controller.position) < 14; },
      take: (r) => { self.ruck = r; self.#packVisible(); self.dispatchEvent(new CustomEvent('changed')); },
    };
  }

  // ------------------------------------------------------------------ queries
  get followerSurvivor() { return this.community.survivors.find((s) => s.status === 'follower') ?? null; }
  get followerActor() { const s = this.followerSurvivor; return s ? this.actors.get(s.id) ?? null : null; }
  get npcs() { return [...this.actors.values()].map((a) => a.npc); }

  canEnlist(s) {
    if (!s || s.status !== 'base') return { ok: false, why: '' };
    if (s.job === 'run') return { ok: false, why: 'Away on a scavenging run' };   // v2.9.5
    if (this.followerSurvivor) return { ok: false, why: 'You already have a follower' };
    if (!this.base.atBase) return { ok: false, why: 'Go back to the safehouse to pick someone up' };
    const a = this.actors.get(s.id); if (a && !a.root.visible) return { ok: false, why: `${s.name.split(' ')[0]} is resting inside — too hurt` };
    return { ok: true };
  }

  enlist(s) {
    if (!this.canEnlist(s).ok) return false;
    s.status = 'follower';
    this.mag = 12;
    const a = this.actors.get(s.id); if (a) a.mode = 'follow';
    this.hud.toast(`${s.name} is coming with you`);
    this.audio?.ui();
    this.dispatchEvent(new CustomEvent('changed'));
    return true;
  }

  dismiss() {
    const s = this.followerSurvivor; if (!s) return false;
    s.status = 'base';
    if (this.ruck) { this.game.addResource(this.ruck.type, this.ruck.amount); this.hud.toast(`${s.name.split(' ')[0]} takes the ${this.ruck.label} rucksack home (+${this.ruck.amount})`); this.ruck = null; }
    else this.hud.toast(`${s.name} heads back to the safehouse`);
    const a = this.actors.get(s.id);
    if (a) {
      this.#unride(a);
      a.mode = 'guard';
      if (a.pos.distanceTo(this.base.center) > 40) this.#toPost(a, s, true);   // far away: they make their own way home
    }
    this.#packVisible();
    this.dispatchEvent(new CustomEvent('changed'));
    return true;
  }

  // ------------------------------------------------------------------ vehicle hooks
  onVehicleEnter() {
    const a = this.followerActor; if (!a || a.dead) return;
    if (a.pos.distanceTo(this.controller.position) > 40) { this.hud.toast(`${this.followerSurvivor.name.split(' ')[0]} is too far away to get in`); return; }
    const truck = this.vehicle.root;
    a.riding = true; a.npc.riding = true; a.mode = 'ride';
    truck.add(a.root);
    const seat = this.vehicle.cfg?.passenger ?? [-0.3, -0.14, 0.42];   // v1.5: the cruiser's passenger seat sits elsewhere
    a.root.position.set(seat[0], seat[1], seat[2]); a.root.rotation.set(0, Math.PI / 2, 0);
    a.busyT = 0; a.play('Sit', 0.2, false);
  }

  onVehicleExit() {
    const a = this.followerActor; if (!a || !a.riding) return;
    this.#unride(a);
    const p = this.vehicle.root.localToWorld(new THREE.Vector3(0.25, 0, 2.0));
    this.zombies.collide(p);
    a.placeAt(p, this.vehicle.yaw); a.mode = 'follow'; a.play('Idle', 0.2, false);
  }

  #unride(a) {
    if (!a.riding) return;
    a.riding = false; a.npc.riding = false;
    this.scene.add(a.root);
  }

  // ------------------------------------------------------------------ actors
  async #spawnActor(s) {
    this.pending.add(s.id);
    try {
      const inst = await this.loader.load(SURVIVOR_URL);
      if (!inst) return;
      if (inst.mixer) this.loader.mixers?.delete(inst.mixer);   // ticked here (freezes with the world)
      const a = new NpcActor(inst, { scene: this.scene, zombies: this.zombies, look: lookFor(s.id), name: s.name });
      a.sid = s.id; a.npc.sid = s.id; a.mode = s.status === 'follower' ? 'follow' : 'guard';   // v2.9: kill credit → Shooting
      a.onHurt = (amount, z) => this.#hurt(a, amount, z);
      if (a.mode === 'follow') { a.placeAt(this.#behindPlayer(3)); a.yaw = this.controller.yaw + Math.PI; }
      else this.#toPost(a, s, true);
      a.play(a.mode === 'follow' ? 'Idle' : 'Guard', 0);
      this.actors.set(s.id, a);
      this.zombies.npcs.push(a.npc);
    } catch (err) {
      if (!this.failed) { console.warn('survivor.glb could not be loaded – survivors stay off-screen', err); this.hud.toast('models/survivor.glb missing — upload it to see your survivors'); }
      this.failed = true;
    } finally { this.pending.delete(s.id); }
  }

  #removeActor(id) {
    const a = this.actors.get(id); if (!a) return;
    a.dispose(); this.actors.delete(id);
    const i = this.zombies.npcs.indexOf(a.npc); if (i >= 0) this.zombies.npcs.splice(i, 1);
  }

  /** keep one actor per living, non-active survivor */
  #sync() {
    const want = new Set();
    for (const s of this.community.survivors) {
      if (s.status === 'base' || s.status === 'follower') {
        want.add(s.id);
        if (!this.actors.has(s.id) && !this.pending.has(s.id) && !this.failed) this.#spawnActor(s);
      }
    }
    for (const [id, a] of this.actors) {
      if (want.has(id)) continue;
      if (a.dead && a.deadT < 25) continue;          // corpse lingers a while
      this.#removeActor(id);
    }
  }

  /** v2.9.7: the community moved home – guard posts and job stations follow it. home = { center, ry, r } (r = the
   *  building's half-size); null = back at the safehouse (its hand-placed posts). Elsewhere posts ring the building
   *  r + 3 m out and each job works its own spot r + 1.5 m out, so nobody walks back to the old safehouse. */
  #footOf(obj) {
    if (!obj) return null;
    const b = new THREE.Box3().setFromObject(obj); if (!Number.isFinite(b.min.x) || b.max.x - b.min.x < 1) return null;
    return { x0: b.min.x, x1: b.max.x, z0: b.min.z, z1: b.max.z };
  }
  /** v2.9.8: next point to walk to – round the home building when it is in the way */
  #via(a, to) { const w = routeAround(this.foot, a.pos.x, a.pos.z, to.x, to.z); return w ? (this._via ??= new THREE.Vector3()).set(w.x, to.y ?? a.pos.y, w.z) : to; }
  setHome(home) {
    this.home = home ?? null;
    this.foot = home?.box ?? (home ? null : this.#footOf(this.house));
    if (!this.home) { this.posts = POSTS.map(([x, y, z]) => (this.house ? this.house.localToWorld(new THREE.Vector3(x, y, z)) : new THREE.Vector3(x, y, z))); return; }
    const { center: c, ry = 0, r = 8 } = this.home, y = (x, z) => this.heightAt?.(x, z) ?? c.y;
    this.posts = [0, 1, 2, 3, 4, 5, 6].map((i) => { const a = ry + (i / 7) * Math.PI * 2 + 0.2, x = c.x + Math.sin(a) * (r + 3), z = c.z + Math.cos(a) * (r + 3); return new THREE.Vector3(x, y(x, z), z); });
  }
  #postOf(s) {
    if (this.tower?.tower && this.tower.guardId === s.id) return this.tower.post;   // v1.6: watchtower duty
    const guards = this.community.survivors.filter((x) => x.status === 'base' && (x.job ?? 'guard') === 'guard' && !(this.tower?.tower && this.tower.guardId === x.id));   // v2.9.2: only those on guard share the posts
    return this.posts[Math.max(0, guards.indexOf(s)) % this.posts.length];
  }

  #toPost(a, s, snap = false) {
    const p = this.#postOf(s);
    if (snap) a.placeAt(_v.copy(p).setY(p.y + 0.3));
    a.yaw = Math.atan2(p.x - this.base.center.x, p.z - this.base.center.z);   // look away from the house
  }

  #behindPlayer(dist = 2.2, side = 0.9) {
    const c = this.controller, sin = Math.sin(c.yaw), cos = Math.cos(c.yaw);
    // forward = (-sin, -cos), right = (cos, -sin)
    return _w.set(c.position.x + sin * dist + cos * side, c.position.y, c.position.z + cos * dist - sin * side);
  }

  // ------------------------------------------------------------------ combat
  #ammoLeft() { return this.game.cheats.infAmmo || this.mag > 0 || this.game.resources.ammo > 0; }

  #shoot(a, z, accuracy, guard = false) {
    if (!guard && !this.game.cheats.infAmmo) {
      if (this.mag <= 0) {    // reload from the stockpile
        const n = Math.min(12, this.game.resources.ammo); if (n <= 0) return false;
        this.game.addResource('ammo', -n); this.mag = n; a.cd = 1.6; return true;
      }
      this.mag--;
    }
    a.muzzle(this.flash.position); this.flash.intensity = 30; this._flashT = 0.06;
    const d = this.controller.position.distanceTo(a.pos);
    this.audio?.gunshotAt(Math.min(1, d / 70));
    this.game.emitNoise(a.pos, 55, { loudness: 0.9, source: 'npc' });
    this.dispatchEvent(new CustomEvent('shot', { detail: a.pos }));
    if (Math.random() < accuracy) {
      const head = Math.random() < 0.2;
      const point = _v.set(z.pos.x, z.pos.y + (head ? 1.6 : 1.2), z.pos.z);
      const dir = _w.subVectors(point, a.pos).setY(0).normalize();
      this.particles?.bloodBurst(point, dir, head ? 22 : 12);
      this.zombies.damage(z, head ? 150 : 45, point, dir, head, a.npc);
    }
    return true;
  }

  #melee(a, z) {
    a.play('Melee', 0.1); a.busyT = 0.7; a.cd = 1.05;
    setTimeout(() => {
      if (a.dead || z.state === 'Dead') return;
      if (Math.hypot(z.pos.x - a.pos.x, z.pos.z - a.pos.z) > 2.2) return;
      const dir = new THREE.Vector3(z.pos.x - a.pos.x, 0, z.pos.z - a.pos.z).normalize();
      const point = new THREE.Vector3(z.pos.x, z.pos.y + 1.3, z.pos.z);
      this.particles?.bloodBurst(point, dir, 10);
      this.audio?.hitFlesh(false);
      this.zombies.damage(z, 40, point, dir, false, a.npc);
    }, 300);
  }

  /** returns true while engaging (so movement code holds position) */
  #fight(a, dt, { range, accuracy, guard }) {
    a.cd = Math.max(0, (a.cd ?? 0) - dt);
    const t = this.zombies.nearestThreat(a.pos, range);
    if (!t) { a.engaged = Math.max(0, (a.engaged ?? 0) - dt); return false; }
    const z = t.zombie;
    const hunting = z.state === 'Chase' || z.state === 'Attack' || (z.state === 'Investigate' && z.rush) || z.state === 'Scream';
    if (!hunting && t.dist > 7) { a.engaged = Math.max(0, (a.engaged ?? 0) - dt); return false; }
    a.engaged = 3;
    a.speed = 0;
    const off = a.face(z.pos, dt, 8);
    if (t.dist < 1.9) { if (a.cd <= 0 && off < 0.5) this.#melee(a, z); else if (a.busyT <= 0) a.play('Aim', 0.15, false); return true; }
    if (guard || this.#ammoLeft()) {
      if (a.busyT <= 0) a.play('Aim', 0.15, false);
      if (a.cd <= 0 && off < 0.25 && a.animT > 0.25) { if (this.#shoot(a, z, Math.min(0.95, accuracy * (t.dist < 8 ? 1.15 : 1) * (this.aimOf?.(a.sid) ?? 1)), guard)) a.cd = a.cd || (guard ? 1.15 : 0.62); }
      return true;
    }
    // out of ammo: close in for melee
    a.moveToward(z.pos, 3.0, dt); a.locomote();
    return true;
  }

  #hurt(a, amount, z) {
    if (a.dead || a.riding) return;
    const s = this.community.survivors.find((x) => x.id === a.sid); if (!s) return;
    if (this.game.cheats.god) return;                       // God Mode covers your people too
    this.onSurvivorHit?.(s, amount, z);                     // v2.9.5: injuries + infection (RiskSystem)
    s.health = Math.max(0, s.health - amount * 0.8);
    s.trauma = Math.min(60, s.trauma + amount * 0.3);
    if (a.busyT <= 0) { a.play('Hit', 0.05); a.busyT = 0.35; }
    this.particles?.bloodBurst(_v.set(a.pos.x, a.pos.y + 1.3, a.pos.z), _w.set(a.pos.x - z.pos.x, 0, a.pos.z - z.pos.z).normalize(), 10);
    if (s.status === 'base') {                               // guards retreat indoors before it gets fatal
      if (s.health < (this.retreatAt?.(s) ?? 30)) { a.setVisible(false); this.hud.toast(`${s.name.split(' ')[0]} is hurt and falls back inside`, true); }
      return;
    }
    if (s.health <= 0) return this.#die(a, s);
    if (s.health < 35 && !a.warned) { a.warned = true; this.hud.toast(`${s.name.split(' ')[0]} is badly hurt!`, true); }
  }

  #die(a, s) {
    this.zombies?.addFeedSpot?.(a.pos.x, a.pos.z);   // v3.0.0: the dead draw the dead
    a.dead = true; a.deadT = 0; a.npc.alive = false; a.speed = 0;
    a.play('Death', 0.1); a.busyT = 99;
    const lost = this.ruck; this.ruck = null;
    this.community.markDead(s, this.dayNight?.day ?? 1);
    this.audio?.stinger();
    this.hud.banner(`${s.name} is dead`, [`${s.trait} · killed in action on day ${this.dayNight?.day ?? 1}`, lost ? `The ${lost.label} rucksack is lost with them` : 'Permadeath — they are gone for good']);
    this.dispatchEvent(new CustomEvent('changed', { detail: 'died' }));
  }

  // ------------------------------------------------------------------ update
  update(dt, { paused = false, driving = false } = {}) {
    this.#sync();
    if (this._flashT > 0) { this._flashT -= dt; if (this._flashT <= 0) this.flash.intensity = 0; }
    if (paused) return;
    const s = this.followerSurvivor;
    for (const a of this.actors.values()) {
      a.update(dt);
      if (a.dead) { a.deadT += dt; continue; }
      const sv = this.community.survivors.find((x) => x.id === a.sid);
      if (!sv) continue;
      if (sv.status === 'follower') this.#updateFollower(a, sv, dt, driving);
      else this.#updateGuard(a, sv, dt);
    }
    this.#interact(driving);
    this.#updatePanel(s);
  }

  /** v2.9.2: where someone's base job puts them – null (guard post / watchtower), 'hidden' (resting indoors) or a point.
   *  Several on one job stand side by side; the gardener works the plots (gardenSpot() – main.js) */
  #stationOf(s) {
    if (this.tower?.tower && this.tower.guardId === s.id) return null;
    const J = JOBS[s.job]; if (!J?.at || s.job === 'guard') return null;
    if (J.at === 'hidden') return 'hidden';
    const k = Math.max(0, this.community.survivors.filter((x) => x.status === 'base' && x.job === s.job).indexOf(s));
    if (this.home) {   // v2.9.7: away from the safehouse – each job has its own side of the building
      const { center: c, ry = 0, r = 8 } = this.home, ji = Math.max(0, Object.keys(JOBS).indexOf(s.job)), a = ry + Math.PI + (ji - 3) * 0.55 + k * 0.12;
      const x = c.x + Math.sin(a) * (r + 1.5), z = c.z + Math.cos(a) * (r + 1.5); return new THREE.Vector3(x, this.heightAt?.(x, z) ?? c.y, z);
    }
    if (J.at === 'garden') { const g = this.gardenSpot?.(); return g ? new THREE.Vector3(g.x + ((k % 3) - 1) * 1.6, 0, g.z + Math.floor(k / 3) * 1.6) : null; }
    return this.house ? this.house.localToWorld(new THREE.Vector3(J.at[0] + k * 1.1, J.at[1], J.at[2])) : null;
  }
  /** v2.9.2: at work – walk to the station and get on with it; only fights back when something is right on them */
  #work(a, s, st, dt) {
    if (this.#fight(a, dt, { range: 6, accuracy: 0.45, guard: true })) return;
    const d = Math.hypot(st.x - a.pos.x, st.z - a.pos.z);
    if (d > 60) { a.placeAt(_v.copy(st).setY(st.y + 0.3)); return; }
    if (d > 0.5) { a.moveToward(this.#via(a, st), d > 6 ? 3.6 : 1.4, dt); a.locomote('Idle'); this.#unstick(a, st, d, dt); }
    else { a.speed = 0; a.face(this.base.center, dt, 2); a.locomote('Idle'); a.place(); }
  }

  /** v2.9.7: there is no path-finding – someone walking into a wall for 2 s (less than 0.4 m closer) and out of your
   *  sight line (or 25 m+ away) simply arrives; in plain view they keep trying, so nobody pops in front of you */
  #unstick(a, to, d, dt) {
    const k = a._stk ??= { t: 0, d };
    k.t += dt; if (k.t < 2) return;
    const stuck = k.d - d < 0.4; k.t = 0; k.d = d; if (!stuck) return;
    const me = this.controller?.position, far = !me || Math.hypot(me.x - a.pos.x, me.z - a.pos.z) > 25;
    let unseen = far;
    if (!unseen && me && this.controller?.yaw !== undefined) { const fx = -Math.sin(this.controller.yaw), fz = -Math.cos(this.controller.yaw), dx = a.pos.x - me.x, dz = a.pos.z - me.z; unseen = (fx * dx + fz * dz) / (Math.hypot(dx, dz) || 1) < 0.2; }
    if (unseen) { a.placeAt(_v.copy(to).setY((to.y ?? a.pos.y) + 0.3)); k.d = 0; }
  }
  /** v2.9.3 (B4): stationed at an outpost – guards the shed; beyond 120 m of you it is data only (hidden, parked at its spot) */
  #updateOutpost(a, s, dt, p) {
    const me = this.controller.position;
    if (Math.hypot(p.x - me.x, p.z - me.z) > 120) { if (a.root.visible) a.setVisible(false); if (Math.hypot(a.pos.x - p.x, a.pos.z - p.z) > 2) { a.pos.copy(p); } return; }
    if (!a.root.visible) { if (s.health < 60) return; a.setVisible(true); a.placeAt(_v.copy(p).setY(p.y + 0.3)); }
    if (this.#fight(a, dt, { range: 15 + (this.rangeOf?.(s) ?? 0), accuracy: 0.55, guard: true })) return;
    const d = Math.hypot(p.x - a.pos.x, p.z - a.pos.z);
    if (d > 0.5) { a.moveToward(p, d > 6 ? 3.6 : 1.4, dt); a.locomote('Guard'); }
    else { a.speed = 0; a.face(_w.set(p.x * 2 - this.outpostCenter(s).x, 0, p.z * 2 - this.outpostCenter(s).z), dt, 2); a.locomote('Guard'); a.place(); }
  }
  outpostCenter(s) { return this.outpostOf?.(s)?.center ?? this.base.center; }

  #updateGuard(a, s, dt) {
    if (a.mode !== 'guard') { a.mode = 'guard'; }
    if (s.job === 'outpost') { const p = this.outpostSpot?.(s); if (p) { this.#updateOutpost(a, s, dt, p); return; } }   // v2.9.3
    if (s.job === 'run') { if (a.root.visible) a.setVisible(false); return; }   // v2.9.5: away on a scavenging run
    const st = this.#stationOf(s);                       // v2.9.2: a base job other than guard
    if (st === 'hidden') { if (a.root.visible) a.setVisible(false); return; }   // resting indoors
    if (!a.root.visible) {                               // recovering inside
      if (s.health >= 60) { a.setVisible(true); this.#toPost(a, s, true); }
      return;
    }
    if (st) { this.#work(a, s, st, dt); return; }
    const post = this.#postOf(s);
    const watch = post === this.tower?.post;                // v1.6: up the watchtower – long sight lines, steadier aim
    if (watch && (Math.hypot(post.x - a.pos.x, post.z - a.pos.z) > 0.6 || Math.abs(post.y - a.pos.y) > 0.8)) { a.placeAt(post); a.play('Guard', 0.2, false); }
    const far = this.rangeOf?.(s) ?? 0;   // v2.9.1: a Lookout sees 6 m further
    if (this.#fight(a, dt, watch ? { range: 32 + far, accuracy: 0.72, guard: true } : { range: 13 + far, accuracy: 0.55, guard: true })) return;
    const d = Math.hypot(post.x - a.pos.x, post.z - a.pos.z);
    if (d > 0.5) {
      if (d > 60) { this.#toPost(a, s, true); return; }
      a.moveToward(this.#via(a, post), d > 6 ? 3.6 : 1.4, dt); a.locomote('Guard'); this.#unstick(a, post, d, dt);
    } else {
      a.speed = 0;
      a.face(_v.set(post.x * 2 - this.base.center.x, 0, post.z * 2 - this.base.center.z), dt, 2);
      a.locomote('Guard'); a.place();
    }
  }

  #updateFollower(a, s, dt, driving) {
    if (a.mode === 'ride') { a.locomote('Sit'); return; }
    if (a.lift) { a.speed = 0; a.locomote('Idle'); return; }          // v1.4: riding an elevator with you
    if (driving) {                                       // left behind on foot: wait where they are
      if (!this.#fight(a, dt, { range: 14, accuracy: 0.7 })) { a.speed = 0; a.locomote('Guard'); }
      return;
    }
    const p = this.controller.position;
    const far = Math.hypot(p.x - a.pos.x, p.z - a.pos.z);
    // v1.4: left on another floor of a tower (stairs-less) for a while → catches up off-screen
    a.vertT = Math.abs(p.y - a.pos.y) > 2.5 ? (a.vertT ?? 0) + dt : 0;
    if (far > 50 || a.vertT > 8) {                       // caught up off-screen
      const up = a.vertT > 8; a.vertT = 0;
      a.placeAt(this.#behindPlayer(up ? 1.6 : 7, up ? 0.6 : 1.5)); a.yaw = this.controller.yaw + Math.PI;
      return;
    }
    // patch up with Meds when hurt and things are quiet
    if (s.health < 40 && (a.engaged ?? 0) <= 0 && this.game.resources.meds > 0) {
      this.game.addResource('meds', -1); s.health = Math.min(100 - s.trauma, s.health + 35); a.warned = false;
      this.hud.toast(`${s.name.split(' ')[0]} used Meds (+35)`);
    }
    if (this.#fight(a, dt, { range: 15, accuracy: 0.68 })) { a.place(); return; }
    const target = this.#behindPlayer(2.2, 0.9);
    const d = Math.hypot(target.x - a.pos.x, target.z - a.pos.z) + (Math.abs(target.y - a.pos.y) > 1.2 ? 9 : 0);   // v1.5: other floor = far
    if (d > 1.0) {
      const speed = d > 7 ? 5.0 : d > 3 ? 2.8 : 1.5;
      a.moveToward(target, speed, dt);
    } else {
      a.speed = 0; a.face(_v.set(a.pos.x - Math.sin(this.controller.yaw), 0, a.pos.z - Math.cos(this.controller.yaw)), dt, 2.5); a.place();
    }
    a.locomote(this.dayNight?.night ? 'Guard' : 'Idle');
    // home with a rucksack: drop it in the locker
    if (this.ruck && Math.hypot(a.pos.x - this.base.center.x, a.pos.z - this.base.center.z) < this.base.radius) {
      const r = this.ruck; this.ruck = null;
      this.game.addResource(r.type, r.amount); this.audio?.rucksack(false);
      this.hud.toast(`${s.name.split(' ')[0]} stored ${r.amount} ${r.label} in the locker`);
      this.#packVisible();
      this.dispatchEvent(new CustomEvent('changed', { detail: 'deposit' }));
    }
  }

  #packVisible() {
    const a = this.followerActor; if (a?.pack) a.pack.visible = !!this.ruck;
  }

  // ------------------------------------------------------------------ E on a survivor
  #interact(driving) {
    const c = this.controller, e = c.keys.has('KeyE'), pressed = e && !this._ePrev; this._ePrev = e;
    if (driving || !c.enabled || this.game.dead) return;
    const meshes = []; for (const a of this.actors.values()) if (!a.dead && !a.riding && a.root.visible) meshes.push(...a.meshes);
    if (!meshes.length) return;
    this.camera.getWorldPosition(_v); this.camera.getWorldDirection(_w);
    this._ray.set(_v, _w); this._ray.far = 3.2;
    const hit = this._ray.intersectObjects(meshes, false)[0]; if (!hit) return;
    let actor = null; for (const a of this.actors.values()) if (a.meshes.includes(hit.object)) { actor = a; break; }
    const s = actor && this.community.survivors.find((x) => x.id === actor.sid); if (!s) return;
    const first = s.name.split(' ')[0];
    if (s.status === 'follower') {
      this.hud.prompt(`<kbd>E</kbd> — send ${first} home`, `${Math.ceil(s.health)} health · 9mm ${this.game.cheats.infAmmo ? '∞' : this.mag}${this.ruck ? ` · carrying ${this.ruck.label} ×${this.ruck.amount}` : ''}`, 'interact');
      if (pressed) this.dismiss();
      return;
    }
    const ok = this.canEnlist(s);
    if (ok.ok) {
      this.hud.prompt(`<kbd>E</kbd> — ask ${first} to come with you`, `${s.trait} · fights beside you and carries a second rucksack`, 'interact');
      if (pressed) this.enlist(s);
    } else this.hud.prompt(`${s.name} · on guard`, ok.why, null);
  }

  // ------------------------------------------------------------------ HUD panel
  #buildPanel() {
    const st = document.createElement('style');
    st.textContent = `
      .p6-fol { position: absolute; left: 22px; bottom: 150px; width: 230px; font-size: 10px; letter-spacing: .18em; text-transform: uppercase; color: rgba(233,225,210,.6); display: none; text-shadow: 0 1px 3px #000; }
      .p6-fol.show { display: block; }
      .p6-fol b { color: #e9e1d2; font-weight: 600; letter-spacing: .06em; }
      .p6-fol .bar { height: 3px; background: rgba(255,255,255,.12); margin: 4px 0 3px; } .p6-fol .bar i { display: block; height: 100%; background: #6fae7b; }
      .p6-fol.hurt .bar i { background: #c8432f; } .p6-fol .sub { letter-spacing: .1em; }
      body.touch .p6-fol { left: 14px; bottom: auto; top: 136px; width: 170px; font-size: 9px; letter-spacing: .1em; }`;
    document.head.appendChild(st);
    this.panel = document.createElement('div'); this.panel.className = 'p6-fol';
    this.panel.innerHTML = '<div>Follower · <b class="n"></b></div><div class="bar"><i></i></div><div class="sub"></div>';
    (this.hud.root ?? document.body).appendChild(this.panel);
    this.pEl = { n: this.panel.querySelector('.n'), bar: this.panel.querySelector('.bar i'), sub: this.panel.querySelector('.sub') };
  }

  #updatePanel(s) {
    const a = s && this.actors.get(s.id);
    this.panel.classList.toggle('show', !!a);
    if (!a) return;
    const name = s.name; if (this.pEl.n.textContent !== name) this.pEl.n.textContent = name;
    this.pEl.bar.style.width = `${Math.max(0, s.health)}%`;
    this.panel.classList.toggle('hurt', s.health < 35);
    const sub = a.riding ? 'riding with you' : `9mm ${this.game.cheats.infAmmo ? '∞' : this.mag}${this.ruck ? ` · ${this.ruck.label} ×${this.ruck.amount}` : ' · free hands'}`;
    if (this.pEl.sub.textContent !== sub) this.pEl.sub.textContent = sub;
  }

  // ------------------------------------------------------------------ save / load (plain JSON)
  serialize() { return { ruck: this.ruck ? { ...this.ruck } : null, mag: this.mag }; }
  restore(d) {
    if (!d) return;
    this.ruck = d.ruck ?? null; this.mag = d.mag ?? 12;
    if (!this.followerSurvivor) this.ruck = null;
    this.#packVisible();
  }
}
