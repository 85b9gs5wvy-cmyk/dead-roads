// ZombieManager.js – spawns zombie_shambler.glb instances and drives each with a small FSM:
//   Idle (wander/shamble) → Investigate (walk/rush to a NoiseEvent) → Chase (line of sight, lunges)
//   → Attack (damages the player on contact) → Dead (collapses; respawns later out of sight)
// v1.6: the Juggernaut boss (its own juggernaut.glb on the same rig), crouch stealth (shorter sight / wake range,
// silent takedowns from behind), spike-trap hazards (slow + damage, no aggro) and siege window bashing (`hold`).
import * as THREE from 'three';
import { RGUN, gunAcc, gunPref, gunGap } from './CoverAI.js';
import { rampHeight } from './FirstPersonController.js';   // v1.3: staircases
import { SENSE, FEED, hearDistance, driftHome, searchSpots, feedSpotFor, makeFeedClip, BURST, KNOCK, knocksDown, inCloud, makeCrawlClip, makeDownClip } from './ZombieSense.js';   // v3.0.0 C2 · v3.0.2 types + knockdowns

export const STATE = { IDLE: 'Idle', INVESTIGATE: 'Investigate', CHASE: 'Chase', ATTACK: 'Attack', DEAD: 'Dead', SLEEP: 'Sleep', SCREAM: 'Scream', FEED: 'Feed' };   // v3.0.0: Feed

// Phase 3: slumped "sleeper" pose (sat against a car / railing, chin on chest), authored as a
// runtime AnimationClip so the zombie .glb doesn't need re-exporting.  Euler XYZ, degrees.
const SLUMP = {
  Hips: [-8, 0, 4], Spine: [18, 0, 0], Chest: [22, 6, 0], Neck: [28, 0, 0], Head: [32, 15, 24], Jaw: [22, 0, 0],
  UpperArm_L: [-18, 0, 22], Forearm_L: [-48, 0, 0], Hand_L: [25, 0, 0],
  UpperArm_R: [-8, 0, -14], Forearm_R: [-20, 0, 0], Hand_R: [20, 0, 0],
  Thigh_L: [-82, -8, 6], Shin_L: [72, 0, 0], Foot_L: [12, 0, 0],
  Thigh_R: [-70, 14, -10], Shin_R: [40, 0, 0], Foot_R: [5, 0, 0],
};
function makeSlumpClip() {
  const tracks = [];
  const e = new THREE.Euler(), q = new THREE.Quaternion(), D = Math.PI / 180;
  for (const [joint, [x, y, z]] of Object.entries(SLUMP)) {
    q.setFromEuler(e.set(x * D, y * D, z * D, 'XYZ'));
    // tiny breathing wobble on the chest so it is not perfectly frozen
    const q2 = joint === 'Chest' ? new THREE.Quaternion().setFromEuler(e.set((x + 2) * D, y * D, z * D, 'XYZ')) : q;
    tracks.push(new THREE.QuaternionKeyframeTrack(`${joint}.quaternion`, [0, 2, 4], [...q.toArray(), ...q2.toArray(), ...q.toArray()]));
  }
  tracks.push(new THREE.VectorKeyframeTrack('Hips.position', [0, 4], [0, 0.34, -0.12, 0, 0.34, -0.12]));
  return new THREE.AnimationClip('Sleep', 4, tracks);
}

const CFG = {
  health: 100,
  radius: 0.36,
  wanderSpeed: 0.55, investigateSpeed: 0.8, rushSpeed: 3.0, chaseSpeed: 3.3, lungeSpeed: 5.6,
  sightRange: 24, closeSense: 3.5, fovCos: Math.cos(THREE.MathUtils.degToRad(62)),
  loseSightAfter: 4.0,
  attackRange: 1.3, attackHitRange: 1.65, attackDamage: 15, attackCooldown: 0.5,
  lungeMin: 1.8, lungeMax: 3.4, lungeTime: 0.35, lungeCooldown: 3.0,
  respawnAfter: 50,
  sleeperWakeDist: 3.2, sleeperLightTime: 0.35, sleeperNoiseDist: 6,
  stepHeight: 0.45,
};
/** v3.0.2: which roamer is which – about one in ten a bloater, one in twelve a crawler, the rest walkers (fixed by index) */
export function roamerType(i) { const h = ((i * 2654435761) >>> 0) % 100; return h < 10 ? 'bloater' : h < 18 ? 'crawler' : 'walker'; }
const SHAMBLE_REF = 0.75, RUN_REF = 3.4; // clip speeds the animations were authored for

// Phase 4: special variants reuse zombie_shambler.glb (no extra download) with their own stats,
// posture, tint and glowing eyes.
const VARIANTS = {
  walker: {},
  // v3.0.2: the Bloater – swollen, slow, tough-ish; it bursts when it dies (a toxic cloud: shoot it from range)
  bloater: {
    health: 85, wanderSpeed: 0.4, investigateSpeed: 0.55, rushSpeed: 1.6, chaseSpeed: 1.9, lungeSpeed: 2.6, lungeCooldown: 5,
    attackDamage: 18, attackCooldown: 1.0, sightRange: 18, respawnAfter: 80, knock: 0.45, burst: true,
    scale: [1.38, 1.02, 1.38], skin: [0.52, 0.6, 0.36], shirt: [0.36, 0.38, 0.22], eye: 0xb8ff3a,
  },
  // v3.0.2: the Crawler – legs gone, dragging itself; low in the grass, slow, grabs your ankles
  crawler: {
    health: 45, wanderSpeed: 0.3, investigateSpeed: 0.45, rushSpeed: 0.9, chaseSpeed: 1.3, lungeSpeed: 3.0, lungeMin: 1.0, lungeMax: 2.4,
    lungeCooldown: 3.5, attackRange: 1.15, attackHitRange: 1.4, attackDamage: 9, attackCooldown: 0.9, sightRange: 14, closeSense: 2.5,
    respawnAfter: 70, knock: 0.6, crawl: true, skin: [0.6, 0.53, 0.48],
  },
  sprinter: {   // The Feral: low-slung, faster than a sprinting player, screeches when it locks on
    health: 70, chaseSpeed: 7.0, lungeSpeed: 9.5, lungeMin: 2.4, lungeMax: 5.5, lungeCooldown: 1.6, lungeTime: 0.4,
    attackDamage: 11, attackCooldown: 0.2, sightRange: 32, fovCos: Math.cos(THREE.MathUtils.degToRad(80)), loseSightAfter: 6,
    wanderSpeed: 0.9, runClamp: 2.2, scale: [1.0, 0.9, 1.0], eye: 0xff4a12, skin: [0.72, 0.55, 0.5],
  },
  riot: {       // v1.5 armoured SWAT / riot cop: helmet, vest and pads – body shots ricochet, heads / heavy swings / fire work
    health: 190, chaseSpeed: 2.7, lungeSpeed: 4.6, lungeCooldown: 4, attackDamage: 22, attackCooldown: 0.8, wanderSpeed: 0.45,
    investigateSpeed: 0.75, rushSpeed: 2.6, sightRange: 22, armor: 100, respawnAfter: 90, knock: 0.35,
    scale: [1.08, 1.04, 1.08], eye: 0xffc25a, skin: [0.66, 0.7, 0.72], shirt: [0.17, 0.2, 0.27], pants: [0.13, 0.14, 0.18],   // v2.5: navy / slate, not near-black
  },
  juggernaut: { // v1.6 boss: scrap-plated mutant – 9 mm body shots glance off; heads, buckshot and fire hurt; charges loud noises
    // size mirrors the ×1.38 scale baked into juggernaut.glb's root node (tools/build_juggernaut.py SCALE) – it only feeds
    // hit heights and stride length. Keep `scale` at [1, 1, 1]: putting 1.38 there as well would make it 1.9×.
    model: './models/juggernaut.glb', boss: true, size: 1.38, radius: 0.62,
    health: 1500, wanderSpeed: 0.6, investigateSpeed: 1.2, rushSpeed: 4.3, chaseSpeed: 2.9, lungeSpeed: 7.8,
    lungeMin: 3.5, lungeMax: 11, lungeTime: 0.85, lungeCooldown: 5.5, attackRange: 2.0, attackHitRange: 2.7,
    attackDamage: 40, attackCooldown: 1.3, sightRange: 30, fovCos: Math.cos(THREE.MathUtils.degToRad(70)), loseSightAfter: 8,
    respawnAfter: Infinity, knock: 0.04, doorMul: 5, hearMul: 1.7, runClamp: 1.2, scale: [1, 1, 1], eye: 0xff3a12,
    // damage taken by kind (body); headshots use `head`
    resist: { bullet: 0.12, buckshot: 0.85, melee: 0.3, heavy: 0.4, fire: 2.4, vehicle: 0.35, trap: 0, head: 1.7 },
  },
  // v2.5g (Step 5): Black Pine's human raiders on survivor.glb (same skeleton names as the shambler). They shoot
  // (CoverAI's RGUN table: accuracy falls off with distance), hold a preferred range, duck behind walls when shot at,
  // and butt-stroke at arm's length. One tint per faction, shared materials (no new downloads, flat draw calls).
  raider: {
    model: './models/survivor.glb', human: true, health: 80, wanderSpeed: 1.0, investigateSpeed: 1.6, rushSpeed: 3.4, chaseSpeed: 3.6,
    lungeMin: 99, lungeMax: 0, sightRange: 42, fovCos: Math.cos(THREE.MathUtils.degToRad(75)), loseSightAfter: 7,
    attackDamage: 10, attackCooldown: 1.1, respawnAfter: Infinity, knock: 0.6, runClamp: 1.5, scale: [1, 1, 1], eye: null,
  },
  screamer: {   // weak, never attacks – screams to pull the whole street onto you
    health: 40, sightRange: 28, fovCos: Math.cos(THREE.MathUtils.degToRad(70)), wanderSpeed: 0.45,
    screamCooldown: 16, screamRadius: 80, scale: [0.95, 1.12, 0.95], eye: 0xa8ff6a, skin: [0.86, 0.92, 1.0], noShirt: true,
  },
};
// faction tints (linear RGB, like the other variants): jacket / vest / cap / trousers
export const RAIDER_TINT = {
  reav:  { jacket: [0.30, 0.06, 0.04], vest: [0.08, 0.07, 0.07], cap: [0.45, 0.08, 0.05], pants: [0.10, 0.09, 0.08] },
  trade: { jacket: [0.45, 0.33, 0.08], vest: [0.22, 0.15, 0.06], cap: [0.55, 0.42, 0.12], pants: [0.16, 0.13, 0.09] },
  ward:  { jacket: [0.10, 0.24, 0.12], vest: [0.17, 0.20, 0.12], cap: [0.08, 0.18, 0.09], pants: [0.12, 0.14, 0.10] },
};
for (const [f, t] of Object.entries(RAIDER_TINT)) VARIANTS[`raider_${f}`] = { ...VARIANTS.raider, ...t, faction: f };
const CFG_OF = (type) => ({ ...CFG, runClamp: 1.6, ...(VARIANTS[type] ?? {}) });
const ZOMBIE_SPHERE = new THREE.Sphere(new THREE.Vector3(0, 0.9, 0), 2.1);
const ZOMBIE_BOX = new THREE.Box3(new THREE.Vector3(-1.2, -0.3, -2.0), new THREE.Vector3(1.2, 2.5, 2.0));
const POSTURE_JOINTS = ['Hips', 'Spine', 'Chest', 'Neck', 'Head', 'Jaw', 'UpperArm_L', 'UpperArm_R', 'Forearm_L', 'Forearm_R'];

const _hs = new THREE.Vector3(), _ht = new THREE.Vector3();   // v3.0.0 hearing line test
const _v = new THREE.Vector3(), _w = new THREE.Vector3(), _l = new THREE.Vector3(), _m3 = new THREE.Matrix3();
const _npcEye = new THREE.Vector3();

export class ZombieManager {
  /**
   * @param {object} o
   * @param {THREE.Scene} o.scene
   * @param {ModelLoader} o.loader
   * @param {GameState} o.game
   * @param {FirstPersonController} o.controller  (position, colliders)
   * @param {(x:number,z:number)=>number} o.heightAt
   * @param {THREE.Object3D[]} o.blockers        geometry that blocks line of sight
   */
  constructor({ scene, loader, game, controller, heightAt, blockers = [], mobileCap = 0 }) {
    Object.assign(this, { scene, loader, game, controller, heightAt, blockers });
    this.zombies = [];
    this.byId = new Map();     // zombie.id -> zombie (meshes carry only userData.zombieId)
    this.spawnPoints = [];
    this._ray = new THREE.Raycaster();
    this._hitMeshes = [];
    this._hitDirty = true;
    game.addEventListener('noise', (e) => this.#onNoise(e.detail));
    // Phase 3 hooks
    this.onJumpScare = null;   // (zombie, kind) => void   – stinger, camera jolt …
    this.onKill = null;        // (zombie) => void
    // Phase 4
    this.onScream = null;      // (screamer) => void   – blur/shake/audio
    this.onLockOn = null;      // (zombie) => void      – sprinter screech
    this.safeZones = [];       // [{x, z, r}] claimed outposts: no (re)spawns inside
    this.damageMul = 1;        // e.g. 0.5 while the player is inside the truck
    // Phase 5
    this.ignorePlayer = false; // Cheat: Ghost Mode – nobody sees, hears or attacks you
    this.onBreach = null;
    this._variantMats = {};
    this.isLit = null;         // (point) => bool          – flashlight beam test
    // Phase 6: other living targets (followers, base guards, stranded survivors).
    //   each: { pos: Vector3 (feet), alive: bool, hurt(amount, zombie) }  – zombies pick the nearest one they see
    this.npcs = [];
    // Phase 8 performance: zombies beyond cullDist are hidden and not animated; beyond shadowDist they cast no shadow
    this.cullDist = 150; this.shadowDist = 40;
    this.viewDist = Infinity;  // v1.5.7: main.js narrows this while the player is inside an enclosed building
    // v2.2 density budget: a respawn waits while `nearCap` zombies are already up within `nearR` m of the player, and
    // a spawn point is skipped while `stackMax` are standing within `stackR` m of it (no horde stacking on one corner).
    // Far, idle zombies (hidden past the cull distance, not hunting) think 4× less often.
    this.density = { nearR: 90, nearCap: 22, stackR: 28, stackMax: 4, retry: 1.5 };
    this._nearCount = 0; this._frame = 0;
    this.snap = null;          // v1.1: (Vector3) => void – moves a spawn point onto walkable city ground
    // v1.2: InteriorSystem – route(from, to) through doorways round furniture, canReach(a, b), bang(door, zombie)
    this.nav = null;
    this._slump = null;
    // v1.5.6: mobile keeps only this many skinned clones alive. Turning into a horde reuses them
    // instead of allocating another wave of geometries (the iOS Low/Medium reload).
    this.mobileCap = mobileCap | 0;
    this._visualLive = 0;
    this._spare = [];
    this._promoting = false;
  }

  async spawn(points, url = './models/zombie_shambler.glb') {
    this.url = url;
    this.spawnPoints = points.map((p) => new THREE.Vector3(p[0], 0, p[1]));
    if (this.mobileCap > 0) {
      this.spawnPoints.forEach((p, i) => { const z = this.#create(null, p, null, roamerType(i)); if (z) z.roam = true; });   // v3.0.0: roamers drift in loose packs · v3.0.2: a few bloaters / crawlers
      await this.#fillVisuals(this.controller.position);
      this._hitDirty = true;
      return;
    }
    const loads = this.spawnPoints.map(() => this.loader.load(url));
    const insts = await Promise.all(loads);
    insts.forEach((inst, i) => { const z = this.#create(inst, this.spawnPoints[i], null, roamerType(i)); if (z) z.roam = true; });
    this._hitDirty = true;
  }

  /**
   * Phase 3: motionless "sleeper" zombies that spring up when the player gets close,
   * shines the flashlight on them, makes noise right next to them or hits them.
   * @param {{pos: THREE.Vector3, yaw: number}[]} spots
   */
  async addSleepers(spots) {
    this._slump ??= makeSlumpClip();
    if (this.mobileCap > 0) {
      for (const s of spots) this.#create(null, s.pos, s);
      this._hitDirty = true;
      return;
    }
    const insts = await Promise.all(spots.map(() => this.loader.load(this.url ?? './models/zombie_shambler.glb')));
    insts.forEach((inst, i) => {
      inst.actions.Sleep = inst.mixer.clipAction(this._slump);
      this.#create(inst, spots[i].pos, spots[i]);
    });
    this._hitDirty = true;
  }

  /** Phase 4: spawn a special variant ('sprinter' | 'screamer') at a position. */
  async addSpecial(type, at) {
    if (this.mobileCap > 0 && !CFG_OF(type).model) {   // v1.6: bosses bring their own rig, never a pooled shambler
      const z = this.#create(null, at.clone(), null, type);
      this._hitDirty = true;
      this.#fillVisuals(this.controller.position);
      return z;
    }
    const inst = await this.loader.load(CFG_OF(type).model ?? this.url ?? './models/zombie_shambler.glb');
    const z = this.#create(inst, at.clone(), null, type);
    this._hitDirty = true;
    return z;
  }

  #create(inst, at, sleeper, type = 'walker') {
    const i = this.zombies.length;
    const z = {
      id: i, root: null, mixer: null, actions: {}, anim: null,
      pos: at.clone(), yaw: sleeper ? sleeper.yaw : Math.random() * Math.PI * 2, speed: 0,
      state: sleeper ? STATE.SLEEP : STATE.IDLE, hp: (CFG_OF(type)).health, home: at.clone(),
      type, cfg: CFG_OF(type), screamCd: 0.6, screamT: 0, bones: null,
      spawn: at.clone(), sleeper, litT: 0,
      target: null, timer: Math.random() * 3, rush: false, lastSeen: null, unseen: 0,
      attackT: 0, attackCd: 0, hitDone: false, lungeT: 0, lungeCd: Math.random() * 2,
      flinch: 0, deadT: 0, senseT: Math.random() * 0.2, canSee: false, distToPlayer: 99,
      stuckT: 0, meshes: [], variant: 0.9 + Math.random() * 0.2, visual: false,
    };
    this.byId.set(z.id, z);
    this.zombies.push(z);
    if (inst) this.#bindVisual(z, inst);
    else {
      z.root = new THREE.Group(); z.root.name = 'ZombieProxy';
      this.scene.add(z.root);
      this.#place(z, z.pos);
    }
    return z;
  }

  /** Attach a real rig (fresh load or a spare) so this zombie can be seen and shot. */
  #bindVisual(z, inst) {
    const bundle = inst._bundle ? inst : { scene: inst.scene, mixer: inst.mixer, actions: inst.actions, baked: inst.baked ?? null, _bundle: true };
    if (z.root?.name === 'ZombieProxy') this.scene.remove(z.root);
    if (bundle.mixer) this.loader.mixers.delete(bundle.mixer);
    const root = bundle.scene;
    z.root = root; z.mixer = bundle.mixer; z.actions = bundle.actions; z.visual = true; z._bundle = bundle;
    z.meshes = [];
    root.traverse((o) => {
      if (!o.isMesh) return;
      o.userData.zombieId = z.id;
      for (let p = o; p && p !== root; p = p.parent) if (/^(Head|Neck|Jaw)/.test(p.name)) { o.userData.isHead = true; break; }
      // v2.3 polish: the shambler is two rigid-skinned meshes (Head_skin / Body_skin, 14 draw calls instead of 50).
      // three.js computes a skinned mesh's bounds ONCE, in whatever pose it is in, and then reuses them for frustum
      // culling and raycasts – so give every zombie fixed bounds that cover all six clips (arms overhead, the corpse
      // lying 1.7 m long). Shared, read-only.
      if (o.isSkinnedMesh) { o.boundingSphere = ZOMBIE_SPHERE; o.boundingBox = ZOMBIE_BOX; }
      z.meshes.push(o);
    });
    if (!bundle.baked) root.scale.setScalar(z.variant);
    if (z.cfg.model && z.cfg.size) {   // v2.3c: the boss's size must match the scale baked into its .glb (applied once, there)
      const s = root.children[0]?.scale.x ?? 1;
      if (Math.abs(s - z.cfg.size) > 0.01) console.warn(`${z.type}: cfg.size ${z.cfg.size} ≠ model root scale ${s.toFixed(2)}`);
    }
    if (z.cfg.human) {   // v2.5g: survivor.glb clips → the names the zombie brain plays
      z.actions = { ...z.actions };
      if (!z.actions.Shamble && z.actions.Walk) z.actions.Shamble = z.actions.Walk;
      if (!z.actions.Attack && z.actions.Melee) z.actions.Attack = z.actions.Melee;
    }
    for (const a of Object.values(z.actions)) a.setEffectiveWeight(1);
    for (const n of ['Attack', 'Hit', 'Death']) {
      const a = z.actions[n]; if (!a) continue;
      a.setLoop(THREE.LoopOnce, 1); a.clampWhenFinished = true;
    }
    if (z.sleeper && z.mixer) {
      this._slump ??= makeSlumpClip();
      z.actions.Sleep = z.actions.Sleep ?? z.mixer.clipAction(this._slump);
    }
    if (z.mixer && !z.cfg?.boss && !z.cfg?.human) { this._feed ??= makeFeedClip(); z.actions.Feed = z.actions.Feed ?? z.mixer.clipAction(this._feed); }   // v3.0.0: kneel and feed
    if (z.mixer && !z.cfg?.boss) { this._down ??= makeDownClip(); z.actions.Down = z.actions.Down ?? z.mixer.clipAction(this._down); }   // v3.0.2: knocked down
    if (z.mixer && z.cfg?.crawl) {   // v3.0.2: a crawler crawls whatever it does; its hit meshes get a bounding sphere that covers it lying down
      this._crawl ??= makeCrawlClip(); z.actions.Crawl = z.actions.Crawl ?? z.mixer.clipAction(this._crawl);
      for (const m of z.meshes ?? []) {
        if (m.userData._crawlBS) continue; m.userData._crawlBS = true;
        if (m.isSkinnedMesh && m.computeBoundingSphere) { m.computeBoundingSphere(); if (m.boundingSphere) m.boundingSphere.radius += 1.6; }   // skinned: its own sphere (bind pose = standing)
        else if (m.geometry?.computeBoundingSphere) { m.geometry.computeBoundingSphere(); if (m.geometry.boundingSphere) m.geometry.boundingSphere.radius += 1.6; }
      }
    }
    if (z.type !== 'walker') this.#applyVariant(z);
    if (!z.cfg?.armor && root.userData._armorMeshes) for (const m of root.userData._armorMeshes) m.visible = false;
    bundle.baked = z.type;
    if (z.look) this.#applyLook(z, true);   // v2.5g nemesis
    this.scene.add(root);
    root.visible = !(z.pooled && z.state === STATE.DEAD);
    this.#place(z, z.pos);
    const anim = z.state === STATE.DEAD ? 'Death' : z.state === STATE.SLEEP ? 'Sleep' : (z.state === STATE.CHASE ? 'Run' : 'Idle');
    this.#play(z, anim, 0);
    this._hitDirty = true;
  }

  #releaseVisual(z) {
    if (!z.visual || !z._bundle) return;
    if (z.look) this.#applyLook(z, false);   // v2.5g: the spare rig goes back plain
    this.#unpose(z); z._pose = null;          // v2.6: the spare rig goes back without this zombie's posture
    z.mixer?.stopAllAction(); z.anim = null;
    this.scene.remove(z.root);
    z.root.visible = false;
    this._spare.push(z._bundle);
    z.visual = false; z.meshes = []; z.mixer = null; z.actions = {}; z.bones = null; z.armorMeshes = null; z._bundle = null;
    z.root = new THREE.Group(); z.root.name = 'ZombieProxy';
    if (z.pooled && z.state === STATE.DEAD) z.root.visible = false;
    this.scene.add(z.root);
    this.#place(z, z.pos);
    this._hitDirty = true;
  }

  /** Keep at most `mobileCap` rigs, always the ones near the player. Far rigs go back in the spare pool. */
  async #fillVisuals(playerPos) {
    if (!this.mobileCap || this._promoting || !playerPos) return;
    const ranked = [];
    for (const z of this.zombies) {
      if (z.cfg.model) continue;   // v1.6: bosses keep their own rig
      if (z.pooled && (z.state === STATE.DEAD || !z.root?.visible)) continue;
      ranked.push({ z, d: Math.hypot(playerPos.x - z.pos.x, playerPos.z - z.pos.z) });
    }
    ranked.sort((a, b) => a.d - b.d);
    const keep = new Set();
    const reach = this.cullDist + 18;
    for (const r of ranked) {
      if (r.d > reach || keep.size >= this.mobileCap) break;
      keep.add(r.z);
    }
    const release = [];
    for (const z of this.zombies) if (z.visual && !keep.has(z) && !z.cfg.model) release.push(z);
    const need = [];
    for (const z of keep) if (!z.visual) need.push(z);
    if (!release.length && !need.length) return;
    this._promoting = true;
    try {
      for (const z of release) this.#releaseVisual(z);
      for (const z of need) {
        if (z.visual) continue;
        if (!this._spare.length && this._visualLive >= this.mobileCap) break;
        let bundle = this._spare.pop();
        if (!bundle) {
          const inst = await this.loader.load(this.url ?? './models/zombie_shambler.glb');
          bundle = { scene: inst.scene, mixer: inst.mixer, actions: inst.actions, baked: null };
          this._visualLive++;
        }
        this.#bindVisual(z, bundle);
      }
    } finally {
      this._promoting = false;
    }
  }

  #applyVariant(z) {
    const v = z.cfg, root = z.root;
    if (Array.isArray(v.scale)) root.scale.set(v.scale[0] * z.variant, v.scale[1] * z.variant, v.scale[2] * z.variant);
    const cache = this._variantMats[z.type] ?? (this._variantMats[z.type] = {});
    root.traverse((o) => {
      if (!o.isMesh) return;
      const name = o.material?.name ?? '';
      if (name === 'Eye' && v.eye == null) { /* v2.5g: people keep their own eyes */ }
      else if (name === 'Eye') {
        cache.eye ??= Object.assign(o.material.clone(), { emissive: new THREE.Color(v.eye), emissiveIntensity: 6 });
        o.material = cache.eye;
      } else if (name === 'Skin' && v.skin) {
        cache.skin ??= (() => { const m = o.material.clone(); m.color.setRGB(...v.skin); return m; })();
        o.material = cache.skin;
      } else if (name === 'Shirt' && v.noShirt) o.visible = false;
      else if (name === 'Shirt' && v.shirt) { cache.shirt ??= (() => { const m = o.material.clone(); m.color.setRGB(...v.shirt); return m; })(); o.material = cache.shirt; }
      else if ((name === 'Jacket' || name === 'Vest' || name === 'Cap') && v[name.toLowerCase()]) {   // v2.5g raider tints
        const k = name.toLowerCase(); cache[k] ??= (() => { const m = o.material.clone(); m.color.setRGB(...v[k]); return m; })(); o.material = cache[k];
      }
      else if (name === 'Pants' && v.pants) { cache.pants ??= (() => { const m = o.material.clone(); m.color.setRGB(...v.pants); return m; })(); o.material = cache.pants; }
    });
    if (v.armor) this.#armorUp(z);
    z.bones = {}; for (const j of POSTURE_JOINTS) z.bones[j] = root.getObjectByName(j);
    z.variant = 1;
  }

  /** v1.5: riot gear on the rigid body parts – helmet + visor, vest, shoulder & shin guards (shared geometry / materials) */
  #armorUp(z) {
    if (z.root?.userData?._armorMeshes) {
      z.armorMeshes = z.root.userData._armorMeshes;
      for (const m of z.armorMeshes) m.visible = true;
      z.armor = z.cfg.armor;
      return;
    }
    const A = this._armorKit ??= (() => {
      // v2.5: the near-black kit read as a silhouette with one hard white stripe across the chest – armour is now a dull
      // charcoal-olive polymer and the stripe a worn, low-contrast reflective band that sits flush with the vest
      const shell = new THREE.MeshStandardMaterial({ color: 0x2b2f33, roughness: 0.62, metalness: 0.25, name: 'RiotArmor' });
      const visor = new THREE.MeshStandardMaterial({ color: 0x202a30, roughness: 0.08, metalness: 0.2, transparent: true, opacity: 0.55, name: 'RiotVisor' });
      const strip = new THREE.MeshStandardMaterial({ color: 0x6f6c60, roughness: 0.8, metalness: 0.05, name: 'RiotStrip' });
      const helmet = new THREE.SphereGeometry(0.155, 14, 8, 0, Math.PI * 2, 0, Math.PI * 0.58); helmet.scale(1, 0.95, 1.08);
      return { shell, visor, strip, helmet,
        visorG: new THREE.BoxGeometry(0.22, 0.1, 0.02), vest: new THREE.BoxGeometry(0.53, 0.31, 0.3), belly: new THREE.BoxGeometry(0.37, 0.2, 0.28),
        band: new THREE.BoxGeometry(0.534, 0.034, 0.302), pad: new THREE.SphereGeometry(0.095, 10, 6), shin: new THREE.BoxGeometry(0.15, 0.3, 0.155) };
    })();
    const put = (bone, geo, mat, x, y, zz, rx = 0, sx = 1, sy = 1, sz = 1) => {
      const b = z.root.getObjectByName(bone); if (!b) return null;
      const m = new THREE.Mesh(geo, mat); m.position.set(x, y, zz); m.rotation.x = rx; m.scale.set(sx, sy, sz);
      m.castShadow = true; m.name = 'Armor_NoCol'; b.add(m); return m;
    };
    z.armorMeshes = [
      put('Head', A.helmet, A.shell, 0, 0.085, -0.005), put('Head', A.visorG, A.visor, 0, 0.1, 0.13, -0.15),
      put('Chest', A.vest, A.shell, 0, 0.13, 0), put('Chest', A.band, A.strip, 0, 0.16, 0), put('Spine', A.belly, A.shell, 0, 0.12, 0),
      put('UpperArm_L', A.pad, A.shell, 0, -0.01, 0, 0, 1.15, 0.75, 1.15), put('UpperArm_R', A.pad, A.shell, 0, -0.01, 0, 0, 1.15, 0.75, 1.15),
      put('Shin_L', A.shin, A.shell, 0, -0.18, 0.015), put('Shin_R', A.shin, A.shell, 0, -0.18, 0.015),
    ].filter(Boolean);
    z.armor = z.cfg.armor;
    z.root.userData._armorMeshes = z.armorMeshes;
  }

  /** v1.5: the vest / pads come off (melted by fire or battered loose) – the helmet stays */
  #shedArmor(z) {
    if (z.armorGone) return;
    z.armorGone = true; z.armor = 0;
    for (const m of z.armorMeshes ?? []) if (m.parent?.name !== 'Head') m.visible = false;
    this.onArmorBreak?.(z);
  }

  /** layered on top of the animation clips each frame (mixer rewrites the joints every update) */
  /**
   * v2.6 (Step 6, the "spinning Juggernaut" fix): three.js' PropertyMixer only writes a bone when its animated value
   * CHANGED since the last frame. A clip that holds a joint still (the Juggernaut's Shamble keeps Neck and Forearm_R
   * constant, a clamped Attack / Hit holds every joint) therefore never resets that bone, and #posture's rotateX /
   * rotateZ piled up frame after frame – the neck and arms wound round and round while walking. Now #posture remembers
   * the animated pose it started from and #unpose puts it back before the next mixer update, so the posture is applied
   * to the clip's pose exactly once per frame whatever the mixer does.
   */
  #unpose(z) {
    const P = z._pose; if (!P || !P.n) return;
    for (let i = 0; i < P.n; i++) { const e = P.list[i]; e.o.quaternion.copy(e.q); e.o.position.copy(e.p); }
    P.n = 0;
  }
  #savePose(z) {
    const b = z.bones, P = (z._pose ??= { list: [], n: 0 }); P.n = 0;
    for (const j of POSTURE_JOINTS) {
      const o = b[j]; if (!o) continue;
      const e = (P.list[P.n] ??= { o: null, q: new THREE.Quaternion(), p: new THREE.Vector3() });
      e.o = o; e.q.copy(o.quaternion); e.p.copy(o.position); P.n++;
    }
  }
  #posture(z, t) {
    const b = z.bones; if (!b || z.state === STATE.DEAD || z.state === STATE.SLEEP) return;
    if (z.type !== 'sprinter' && z.type !== 'juggernaut' && z.type !== 'screamer') return;
    this.#savePose(z);
    if (z.type === 'sprinter') {
      b.Spine?.rotateX(0.45); b.Chest?.rotateX(0.18); b.Neck?.rotateX(-0.5); b.Head?.rotateX(-0.2);
      if (b.Hips) b.Hips.position.y -= 0.13;
      b.UpperArm_L?.rotateX(0.45); b.UpperArm_R?.rotateX(0.45); b.UpperArm_L?.rotateZ(0.3); b.UpperArm_R?.rotateZ(-0.3);
      b.Head?.rotateZ(Math.sin(t * 13 + z.id) * 0.06);   // twitchy
    } else if (z.type === 'juggernaut') {   // v1.6: hunched, arms hanging wide, head thrust forward
      b.Spine?.rotateX(0.22); b.Chest?.rotateX(0.12); b.Neck?.rotateX(-0.3); b.Head?.rotateX(-0.15);
      b.UpperArm_L?.rotateZ(0.32); b.UpperArm_R?.rotateZ(-0.42); b.Forearm_R?.rotateX(-0.25);
      if (z.state === STATE.CHASE && z.lungeT > 0) { b.Chest?.rotateX(0.25); b.Head?.rotateX(-0.25); }   // head-down charge
    } else if (z.type === 'screamer') {
      b.Neck?.rotateX(0.3); b.Head?.rotateZ(0.25); b.Jaw?.rotateX(0.3);
      if (z.state === STATE.SCREAM) {
        const k = Math.min(1, z.screamT / 0.35) * (z.screamT > 2.5 ? Math.max(0, 1 - (z.screamT - 2.5) / 0.4) : 1);
        b.Chest?.rotateX(-0.35 * k); b.Neck?.rotateX(-0.6 * k); b.Head?.rotateX(-0.55 * k); b.Jaw?.rotateX(0.75 * k);
        b.UpperArm_L?.rotateZ(1.2 * k); b.UpperArm_R?.rotateZ(-1.2 * k); b.UpperArm_L?.rotateX(-0.5 * k); b.UpperArm_R?.rotateX(-0.5 * k);
        b.Head?.rotateZ(Math.sin(t * 70) * 0.05 * k);   // shaking with the scream
      }
    }
  }

  // ---- v2.5g (Step 5) nemeses -----------------------------------------------------------------------------------
  /** Mark z as a named nemesis: { rank 1–5, col '#rrggbb' } → bigger, darker, eyes in the faction colour. null = plain. */
  setLook(z, look) {
    if (z.look && z.visual) this.#applyLook(z, false);
    z.look = look ?? null;
    if (z.look && z.visual) this.#applyLook(z, true);
  }
  /** one shared material set per (rank, colour): a handful of nemeses add no draw calls of their own */
  #applyLook(z, on) {
    const root = z.root; if (!root) return;
    if (!on) {
      root.traverse((o) => { if (o.isMesh && o.userData._nm0) { o.material = o.userData._nm0; o.userData._nm0 = null; } });
      if (root.userData._nmS) { root.scale.copy(root.userData._nmS); root.userData._nmS = null; }
      return;
    }
    const L = z.look, key = `${L.rank}|${L.col}`;
    const cache = (this._lookMats ??= {})[key] ?? (this._lookMats[key] = {});
    root.traverse((o) => {
      if (!o.isMesh || o.userData._nm0) return;
      const name = o.material?.name ?? '';
      if (name === 'Eye' && !z.cfg.human) {
        o.userData._nm0 = o.material;
        o.material = cache.eye ??= Object.assign(o.material.clone(), { emissive: new THREE.Color(L.col), emissiveIntensity: 4 + L.rank });
      } else if (name === 'Skin' && !z.cfg.human) {
        o.userData._nm0 = o.material;
        cache.skin ??= {}; o.material = cache.skin[o.material.uuid] ??= (() => { const m = o.material.clone(); m.color.multiplyScalar(1 - 0.07 * L.rank); return m; })();
      }
    });
    if (!z.cfg.model) { root.userData._nmS = root.scale.clone(); root.scale.multiplyScalar(1 + 0.05 * L.rank); }
  }
  /** Take a zombie out of the world for good (or until deploy()): hidden, never respawned, skipped by update(). */
  retire(z) {
    z.pooled = true; z.state = STATE.DEAD; z.hp = 0; z.deadT = 999; z.speed = 0; z.root.visible = false;
    z.target = null; z.lastSeen = null; z.hold = null; z.banging = null; z.fly = null;
    this._hitDirty = true;
  }

  // ---- Phase 5 -------------------------------------------------------------------------
  /** Hidden reserve of zombies for base sieges (cloned once, reused each siege). */
  async addPool(n, types = []) {
    if (this.mobileCap > 0) {
      const out = [];
      for (let i = 0; i < n; i++) {
        const z = this.#create(null, new THREE.Vector3(0, -50, 0), null, types[i] ?? 'walker');
        z.pooled = true; z.state = STATE.DEAD; z.hp = 0; z.deadT = 999; z.root.visible = false;
        out.push(z);
      }
      this._hitDirty = true;
      return out;
    }
    const out = [];
    for (let i = 0; i < n; i++) {
      const inst = await this.loader.load(this.url ?? './models/zombie_shambler.glb');
      const z = this.#create(inst, new THREE.Vector3(0, -50, 0), null, types[i] ?? 'walker');
      z.pooled = true; z.state = STATE.DEAD; z.hp = 0; z.deadT = 999; z.root.visible = false;
      out.push(z);
    }
    this._hitDirty = true;
    return out;
  }

  /** Bring a pooled zombie in at `pos`, rushing toward `target` (siege). */
  deploy(z, pos, target) {
    this.snap?.(pos);                 // v1.1: never inside a building / outside the district
    z.hp = z.cfg.health; z.flinch = 0; z.fly = null; z.deadT = 0; z.screamCd = 2; z.banging = null; z._nav = null;
    z.mixer?.stopAllAction(); z.anim = null; z.root.visible = true;
    z.state = STATE.IDLE; z.home.copy(target);
    z.pos.copy(pos); z.yaw = Math.atan2(target.x - pos.x, target.z - pos.z);
    this.#place(z, z.pos);
    this.#investigate(z, target, true);
    this._hitDirty = true;
  }

  /** Cheat: kill every living zombie within `radius` of `p`. Returns how many died. */
  killNearby(p, radius = 40) {
    let n = 0;
    for (const z of this.zombies) {
      if (z.state === STATE.DEAD) continue;
      if (Math.hypot(z.pos.x - p.x, z.pos.z - p.z) > radius) continue;
      const dir = new THREE.Vector3(z.pos.x - p.x, 0, z.pos.z - p.z).normalize();
      this.#kill(z, dir.lengthSq() ? dir : new THREE.Vector3(0, 0, 1)); n++;
    }
    return n;
  }

  /** Phase 4: thrown by a vehicle – dies and flies along `vel` until it lands. */
  launch(z, vel) {
    if (z.state === STATE.DEAD) return;
    if (z.cfg.boss) {   // v1.6: you bounce off a Juggernaut – it takes a hit and staggers
      const flat = new THREE.Vector3(vel.x, 0, vel.z); const sp = flat.length(); flat.normalize();
      this.damage(z, 60 + sp * 12, z.pos.clone().setY(z.pos.y + 1.4), flat, false, null, 'vehicle');
      return;
    }
    const flat = new THREE.Vector3(vel.x, 0, vel.z).normalize();
    this.#kill(z, flat);
    z.fly = vel.clone();
  }

  #spawnOk(p) {
    if (this.safeZones.some((s) => Math.hypot(p.x - s.x, p.z - s.z) < s.r)) return false;
    const D = this.density; let n = 0;   // v2.2: no stacking – leave a spot alone while a few are already standing there
    for (const o of this.zombies) if (o.state !== STATE.DEAD && !o.pooled && !o.cfg.boss && Math.abs(o.pos.x - p.x) < D.stackR && Math.abs(o.pos.z - p.z) < D.stackR && Math.hypot(o.pos.x - p.x, o.pos.z - p.z) < D.stackR && ++n >= D.stackMax) return false;
    return true;
  }

  /** Phase 6: shared physics for NPCs – ground height (terrain + walkable tops) and box push-out. */
  groundAt(x, z, y = 0) { return this.#ground(x, z, y); }
  collide(p) { this.#resolve({ pos: p }); return p; }

  /** Phase 6: nearest living, awake zombie to `p` within `range` (optionally only ones that are hunting). */
  nearestThreat(p, range, { awakeOnly = true } = {}) {
    let best = null, bd = range;
    for (const z of this.zombies) {
      if (z.state === STATE.DEAD || (z.pooled && !z.root.visible)) continue;
      if (awakeOnly && z.state === STATE.SLEEP) continue;
      if (z.calm) continue;   // v3.0.6: a calm human (a peaceful camp, a stranger by the road) is no threat – followers and turrets hold fire
      const d = Math.hypot(z.pos.x - p.x, z.pos.z - p.z);
      if (d < bd) { bd = d; best = z; }
    }
    return best ? { zombie: best, dist: bd } : null;
  }

  /** Zombie that owns a hit mesh (raycast result), or null. */
  zombieFromObject(obj) {
    for (let o = obj; o; o = o.parent) {
      const id = o.userData?.zombieId;
      if (id !== undefined) return this.byId.get(id) ?? null;
    }
    return null;
  }

  // ------------------------------------------------------------------- public queries
  get alive() { return this.zombies.filter((z) => z.state !== STATE.DEAD); }

  /** Meshes of living zombies, for the weapon raycast. */
  hitMeshes() {
    if (this._hitDirty) { this._hitMeshes = this.alive.flatMap((z) => z.meshes); this._hitDirty = false; }
    return this._hitMeshes;
  }

  /** Nearest living zombie whose chest is inside the melee cone. */
  findInCone(origin, dir, range, cosLimit) {
    let best = null;
    for (const z of this.zombies) {
      if (z.state === STATE.DEAD) continue;
      const chest = _v.set(z.pos.x, z.pos.y + (z.cfg.crawl || z.downT > 0 ? 0.3 : 1.25 * z.variant * (z.cfg.size ?? 1)), z.pos.z);   // v3.0.2: low ones
      const d = _w.subVectors(chest, origin); const dist = d.length();
      if (dist > range + (z.cfg.radius ?? CFG.radius)) continue;
      const cos = d.dot(dir) / (dist || 1);
      if (cos < cosLimit) continue;
      if (!best || dist < best.dist) best = { zombie: z, dist, point: chest.clone() };
    }
    return best;
  }

  /**
   * kind (v1.5): 'bullet' | 'buckshot' | 'melee' | 'heavy' (a full-strength crowbar swing) | 'fire' | 'vehicle'.
   * Riot armour: body hits from bullets / light melee mostly glance off (returns 'armor' – the caller shows sparks,
   * not blood); headshots, heavy swings, vehicles and fire get through, and fire / heavy blows strip the armour.
   */
  damage(z, amount, point, dir, head = false, byNpc = null, kind = 'bullet') {
    if (z.state === STATE.DEAD) return;
    let res = 'hit';
    if (kind === 'trap') {   // v1.6 spike traps: no flinch, no knockback, no idea who did it
      z.hp -= amount * (z.cfg.resist?.trap ?? 1);
      if (z.hp <= 0) this.#kill(z, dir);
      return res;
    }
    if (z.cfg.resist) {      // v1.6 boss: scrap plates turn 9 mm and light swings; heads, buckshot and fire get through
      const r = z.cfg.resist;
      amount *= head ? r.head : (r[kind] ?? 1);
      if (!head && (kind === 'bullet' || kind === 'melee')) { res = 'armor'; this.onArmorHit?.(z, point, dir, true); }
      if (kind === 'fire') z.burnT = 0.6;
    }
    if (z.nemArmor) amount *= z.nemArmor;            // v2.5g: an Armored nemesis takes 25 % less
    if (!byNpc) this.onShot?.(z, kind);              // v2.5g: factions (provoked / under fire → cover)
    if (z.cfg.armor && !z.armorGone && !head) {
      if (kind === 'fire') { amount *= 1.5; z.armor -= amount * 3; }
      else if (kind === 'heavy') { z.armor -= 34; this.onArmorHit?.(z, point, dir, false); }
      else if (kind !== 'vehicle') {
        amount *= kind === 'melee' ? 0.45 : kind === 'buckshot' ? 0.35 : 0.18;
        z.armor -= amount * 0.4; res = 'armor';
        this.onArmorHit?.(z, point, dir, true);          // ricochet sparks + ping
      }
      if (z.armor <= 0) this.#shedArmor(z);
    }
    z.hp -= amount;
    if (z.hp <= 0) { z.killKind = kind; z.killBy = byNpc; }   // v2.9: who / what finished it (skill progress)
    // knockback
    const kb = z.cfg.knock ?? 1;
    z.pos.addScaledVector(dir, (head ? 0.35 : 0.25) * kb);
    this.#resolve(z);
    if (z.hp <= 0) { this.#kill(z, dir); return res; }
    if (z.state === STATE.SLEEP) { this.wake(z); return res; }
    if (z.cfg.boss) {        // v1.6: only a big hit staggers the boss
      const big = head || kind === 'buckshot' || kind === 'vehicle' || amount > 60;
      if (big && z.flinch <= 0 && z.lungeT <= 0) { z.flinch = 0.3; this.#play(z, 'Hit', 0.08, true); }
    } else if (knocksDown(amount, z.cfg.health, kind, z.cfg) && z.actions.Down) {   // v3.0.2: a big hit puts it on the ground for a moment
      z.downT = KNOCK.time[0] + Math.random() * (KNOCK.time[1] - KNOCK.time[0]); z.flinch = 0; z.speed = 0; this.#play(z, 'Down', 0.08);
    } else {
      z.flinch = res === 'armor' ? 0.12 : 0.42;
      this.#play(z, 'Hit', 0.05, true);
    }
    // getting hit always makes it aggressive toward the player
    this.#setState(z, STATE.CHASE);
    if (byNpc?.alive) { z.npc = byNpc; z.lastSeen = byNpc.pos.clone(); }   // Phase 6: turns on the follower who hit it
    else { z.npc = null; z.lastSeen = this.controller.position.clone(); }
    return res;
  }

  /** Called when the player respawns. */
  resetAll() {
    for (const z of this.zombies) {
      if (z.pooled) { z.state = STATE.DEAD; z.deadT = 999; z.root.visible = false; continue; }   // siege reserve stays hidden
      if (z.cfg.boss) { if (z.state !== STATE.DEAD) this.#respawn(z, z.spawn); continue; }   // v1.6: a slain boss stays dead
      if (z.cfg.human && z.state === STATE.DEAD) continue;   // v2.5g: a dead raider stays dead (FactionSystem refills camps)
      if (this.#spawnOk(z.spawn)) { this.#respawn(z, z.spawn); continue; }
      const alt = this.spawnPoints.find((p) => this.#spawnOk(p));
      if (alt && !z.sleeper) this.#respawn(z, alt);
    }
  }

  /** Wake a sleeper (or any idle zombie) with a lunge + jump-scare callback. */
  wake(z, kind = 'sleeper') {
    if (z.state === STATE.DEAD) return;
    z.state = STATE.CHASE; z.timer = 0; z.unseen = 0;
    z.lastSeen = this.controller.position.clone();
    z.yaw = Math.atan2(this.controller.position.x - z.pos.x, this.controller.position.z - z.pos.z);
    z.lungeT = 0.6; z.lungeCd = z.cfg.lungeCooldown; z.flinch = 0;
    this.#play(z, 'Run', 0.12);
    this.onJumpScare?.(z, kind);
  }

  /**
   * Phase 3 scavenge ambush: drag the most suitable zombie to a spot just outside the
   * player's view, a few metres away, and have it lunge immediately.
   */
  ambush(playerPos, viewDir) {
    const pool = this.zombies.filter((z) => z.state !== STATE.CHASE && z.state !== STATE.ATTACK && !z.sleeper && !z.cfg.boss && !z.pooled);
    if (!pool.length) return null;
    pool.sort((a, b) => (a.state === STATE.DEAD ? -1 : 0) - (b.state === STATE.DEAD ? -1 : 0) ||
      Math.hypot(b.pos.x - playerPos.x, b.pos.z - playerPos.z) - Math.hypot(a.pos.x - playerPos.x, a.pos.z - playerPos.z));
    const z = pool[0];
    const base = Math.atan2(viewDir.x, viewDir.z);
    for (const side of [1, -1, 0.5, -0.5]) {   // try behind-left, behind-right, sides
      const a = base + side * THREE.MathUtils.degToRad(125);
      const p = new THREE.Vector3(playerPos.x + Math.sin(a) * 3.0, playerPos.y, playerPos.z + Math.cos(a) * 3.0);
      const before = p.clone(); z.pos.copy(p); this.#resolve(z);
      if (z.pos.distanceTo(before) < 0.3 && (this.nav?.lineClear(playerPos, z.pos) ?? true)) break;     // spot is free (and not behind a wall)
    }
    if (z.state === STATE.DEAD) { z.hp = z.cfg.health; z.mixer?.stopAllAction(); z.anim = null; }
    z.hp = Math.max(z.hp, z.cfg.health * 0.7);
    this.#place(z, z.pos);
    this._hitDirty = true;
    this.wake(z, 'ambush');
    return z;
  }

  // ------------------------------------------------------------------- v1.6 stealth / siege / boss API
  /**
   * Silent takedown candidate: a living, non-boss zombie within 1.9 m that is asleep, or awake but unaware of you and
   * facing away (you are behind it), roughly in front of the camera, on your floor. Call only while crouched.
   */
  takedownTarget(pos, look) {
    let best = null, bd = 1.9;
    for (const z of this.zombies) {
      if (z.state === STATE.DEAD || z.cfg.boss || (z.pooled && !z.root.visible) || z.culled) continue;
      if (z.calm || z.stranger) continue;   // v3.0.8b: a calm person (a stranger, a peaceful camp) is someone to talk to, not a takedown
      if (Math.abs(pos.y - z.pos.y) > 1.0) continue;
      const dx = pos.x - z.pos.x, dz = pos.z - z.pos.z, d = Math.hypot(dx, dz);
      if (d > bd || d < 0.05) continue;
      const lookCos = -(dx * look.x + dz * look.z) / (d * Math.hypot(look.x, look.z) || 1);
      if (lookCos < 0.55) continue;                                            // you're looking at it
      if (z.state !== STATE.SLEEP) {
        if (z.state === STATE.CHASE || z.state === STATE.ATTACK || z.state === STATE.SCREAM || z.canSee) continue;
        const behind = (dx * Math.sin(z.yaw) + dz * Math.cos(z.yaw)) / d;          // > 0: you're in front of it
        if (behind > -0.2) continue;
      }
      if (this.nav && !this.nav.lineClear(_v.set(pos.x, pos.y + 1, pos.z), _w.set(z.pos.x, z.pos.y + 1, z.pos.z))) continue;
      best = z; bd = d;
    }
    return best;
  }

  /** Kill without a sound: no NoiseEvent, nobody else wakes. */
  takedown(z, dir) {
    if (!z || z.state === STATE.DEAD || z.cfg.boss) return false;
    this.#kill(z, dir);
    return true;
  }

  /** v1.6 siege: walk / rush a living zombie to `pos` (no hp reset, unlike deploy). */
  sendTo(z, pos, rush = true) { if (z.state !== STATE.DEAD && z.state !== STATE.SLEEP) this.#investigate(z, pos, rush); }

  /** v3.0.8b: a herd member walks with its herd – (x, zz) is its place in the moving crowd (HerdSystem sets it every
   *  frame). Idle members march there instead of milling about; chasing / investigating ones rejoin when done.
   *  start = just deployed: drop the deploy rush and start walking at once. null x = back to normal wandering. */
  march(z, x, zz, start = false) {
    if (x == null) { z.march = null; return; }
    (z.march ??= { x: 0, z: 0 }); z.march.x = x; z.march.z = zz;
    if (start && z.state === STATE.INVESTIGATE) { z.state = STATE.IDLE; z.rush = false; z.search = null; z.target = null; z.timer = 0; }
  }

    /** Siege: move a zombie through a broken window (no collision push on the way). */
  warp(z, pos) { z.pos.copy(pos); z._nav = null; z.hold = null; z.banging = null; this.#place(z, z.pos); }

  /** Siege: stand at `point` clawing at what is in front of it until something better turns up. */
  #holdBash(z, dt) {
    const h = z.hold;
    z.speed = 0; z.state = STATE.INVESTIGATE; z.rush = false; z.banging = h;   // banging: keeps #move from resetting the clip
    const want = Math.atan2(h.face.x - z.pos.x, h.face.z - z.pos.z);
    let d = want - z.yaw; d = Math.atan2(Math.sin(d), Math.cos(d)); z.yaw += THREE.MathUtils.clamp(d, -4 * dt, 4 * dt);
    if (Math.hypot(h.x - z.pos.x, h.z - z.pos.z) > 0.35) { z.speed = 0.9; }  // shuffle onto the spot
    h.t = (h.t ?? 0.4) - dt;
    if (h.t <= 0) { h.t = 1.05 + Math.random() * 0.3; this.#play(z, 'Attack', 0.12, true); }
  }

  // ------------------------------------------------------------------- update
  update(dt, playerPos) {
    this.clock = (this.clock ?? 0) + dt;   // v3.0.0: drift epochs, fresh bodies
    this.#clouds(dt, playerPos);   // v3.0.2 bloater clouds
    if (this.mobileCap > 0) this.#fillVisuals(playerPos);
    const eye = _l.set(playerPos.x, playerPos.y + 1.6, playerPos.z).clone();
    const dt0 = dt, nr2 = this.density.nearR ** 2; let near = 0; this._frame++;
    for (let zi = 0; zi < this.zombies.length; zi++) {
      const z = this.zombies[zi]; dt = dt0;
      if (z.pooled && !z.root.visible) continue;    // hidden siege reserve
      // Phase 8: distance culling (lost in the fog anyway) + shadow LOD – each zombie is ~20 draw calls
      const ddx = playerPos.x - z.pos.x, ddz = playerPos.z - z.pos.z, d2 = ddx * ddx + ddz * ddz;
      const vd = Math.min(this.cullDist, this.viewDist ?? Infinity);   // v1.5.7: tighter indoors (rig pool still uses cullDist)
      const culled = d2 > vd * vd, shadow = d2 < this.shadowDist * this.shadowDist;
      if (culled !== !!z.culled) { z.culled = culled; for (const m of z.meshes) m.visible = !culled; }
      if (shadow !== z.shadowOn) { z.shadowOn = shadow; for (const m of z.meshes) m.castShadow = shadow; }
      if (d2 < nr2 && z.state !== STATE.DEAD && z.state !== STATE.SLEEP) near++;
      // v2.2: far + idle → every 4th frame, with the time it missed (hunting / attacking / siege / thrown ones never wait)
      if (culled && z.state !== STATE.CHASE && z.state !== STATE.ATTACK && !z.hold && !z.fly && !z.rush) {
        z._acc = (z._acc ?? 0) + dt0;
        if (((this._frame + zi) & 3) !== 0) continue;
        dt = Math.min(z._acc, 0.25); z._acc = 0;
      } else if (z._acc) { dt = Math.min(dt0 + z._acc, 0.25); z._acc = 0; }
      this._t = (this._t ?? 0) + dt0 / this.zombies.length;
      if (!culled) { this.#unpose(z); z.mixer?.update(dt); this.#posture(z, this._t); }   // v2.6: undo last frame's posture first (see #unpose)
      if (z.state === STATE.DEAD) { this.#updateDead(z, dt, playerPos); continue; }
      if (z.state === STATE.SLEEP) { this.#updateSleeper(z, dt, playerPos); continue; }

      z.distToPlayer = Math.hypot(playerPos.x - z.pos.x, playerPos.z - z.pos.z);
      z.senseT -= dt;
      if (z.senseT <= 0) { z.senseT = 0.2; this.#pickTarget(z, eye); }
      z.attackCd = Math.max(0, z.attackCd - dt);
      z.lungeCd = Math.max(0, z.lungeCd - dt);

      if (z.flinch > 0) {
        z.flinch -= dt; z.speed = 0;
        if (z.flinch <= 0) this.#syncAnim(z, 0.2);
      } else if (z.hold && !z.canSee) {
        this.#holdBash(z, dt);                                    // v1.6: siege – clawing at a boarded window
      } else {
        if (z.hold && z.canSee) { z.hold = null; z.banging = null; }
        this.#think(z, dt, playerPos);
      }
      z.slowMul = this.hazard ? this.hazard(z, dt) : 1;           // v1.6: spike traps
      if (z.state === STATE.DEAD) continue;
      this.#move(z, dt);
    }
    this._nearCount = near;
    this.#separate(playerPos);
  }

  /** Phase 6: choose between the player and the nearest visible NPC. Sets z.canSee / z.npc. */
  #pickTarget(z, eye) {
    const seesPlayer = !this.game.dead && !z.calm && this.#canSee(z, eye);   // v2.5g: a calm (non-hostile) raider lets you pass
    let best = null, bd = seesPlayer ? z.distToPlayer : Infinity;
    for (const n of this.npcs) {
      if (!n.alive || n.riding || n.hidden) continue;
      const d = Math.hypot(n.pos.x - z.pos.x, n.pos.z - z.pos.z);
      if (d >= bd || d > 16) continue;
      const sticky = z.npc === n && (z.state === STATE.CHASE || z.state === STATE.ATTACK) && d < 20;
      if (sticky || d < 3.5 || this.#canSee(z, _npcEye.set(n.pos.x, n.pos.y + 1.5, n.pos.z), true)) { best = n; bd = d; }
    }
    if (best !== z.npc && (z.state === STATE.CHASE || z.state === STATE.ATTACK) && !best && z.npc) z.lastSeen = z.npc.pos.clone();
    z.npc = best;
    z.canSee = seesPlayer || !!best;
  }

  #updateSleeper(z, dt, player) {
    if (this.game.dead || this.ignorePlayer) return;
    z.distToPlayer = Math.hypot(player.x - z.pos.x, player.z - z.pos.z);
    if (z.distToPlayer < CFG.sleeperWakeDist * (this.playerCrouched ? 0.32 : 1) && Math.abs(player.y - z.pos.y) < 1.5) return this.wake(z);   // v1.6: sneak right up
    const head = _v.set(z.pos.x, z.pos.y + 0.9, z.pos.z);
    if (this.isLit && z.distToPlayer < 16 && this.isLit(head)) {
      z.litT += dt;
      if (z.litT > CFG.sleeperLightTime) this.wake(z);
    } else z.litT = Math.max(0, z.litT - dt * 0.5);
  }

  // ------------------------------------------------------------------- FSM
  #setState(z, s) {
    if (z.state === s) return;
    if (z.state === STATE.FEED) this.#endFeed(z);   // v3.0.0: leaving a meal frees its place
    if (s === STATE.DEAD && z.cfg?.human) this.addFeedSpot(z.pos.x, z.pos.z);   // a dead raider draws the dead
    z.state = s; z.timer = 0;
    if (s === STATE.ATTACK) { z.attackT = 0; z.hitDone = false; }
    this.#syncAnim(z, 0.25);
  }

  #think(z, dt, playerPos) {
    if (z.npc && (!z.npc.alive || z.npc.riding || z.npc.hidden)) z.npc = null;
    const player = z.npc ? z.npc.pos : playerPos;          // Phase 6: current target (player or NPC)
    z.dist = (z.npc ? Math.hypot(player.x - z.pos.x, player.z - z.pos.z) : z.distToPlayer) + (Math.abs((player.y ?? 0) - z.pos.y) > 1.2 ? 9 : 0);   // v1.5: another floor is never 'close'
    if (this.ignorePlayer && !z.npc && (z.state === STATE.CHASE || z.state === STATE.ATTACK)) { z.state = STATE.IDLE; z.target = null; z.timer = 0; this.#syncAnim(z, 0.3); }
    if (z.type === 'screamer') return this.#thinkScreamer(z, dt, player);
    if (z.type === 'sprinter' && z.canSee && z.state !== STATE.CHASE && z.state !== STATE.ATTACK) this.onLockOn?.(z);
    z.timer += dt;
    if (z.downT > 0) { z.downT -= dt; z.speed = 0; if (z.downT <= 0) this.#syncAnim(z, 0.4); return; }   // v3.0.2: getting back up
    this.#thinkCommon(z, dt, player);
  }

  #thinkCommon(z, dt, player) {
    const sees = z.canSee;
    switch (z.state) {
      case STATE.IDLE: {
        if (sees) { this.#setState(z, STATE.CHASE); break; }
        if (z.march) {   // v3.0.8b: a herd on the move – walk to my place in the crowd, hurry if I've fallen behind
          z.target ??= new THREE.Vector3(); z.target.set(z.march.x, z.home.y, z.march.z);
          const lag = Math.hypot(z.march.x - z.pos.x, z.march.z - z.pos.z);
          z.speed = lag < 0.8 ? 0 : lag > 8 ? z.cfg.investigateSpeed : z.cfg.wanderSpeed * 1.35;
          if (z.speed) this.#steer(z, z.target, dt, 2.0);
          break;
        }
        // v3.0.0: a body nearby – sometimes they go and feed (and stop watching the street)
        if (!z.patrol?.length && !z.cfg.boss && !z.cfg.human && !z.pooled && z.actions.Feed && this.feedSpots?.length && (z.feedCheck = (z.feedCheck ?? Math.random() * FEED.checkEvery) - dt) <= 0) {
          z.feedCheck = FEED.checkEvery;
          const fs = Math.random() < FEED.chance ? feedSpotFor(z.pos, this.feedSpots, this.clock) : null;
          if (fs) { fs.n = (fs.n ?? 0) + 1; z.feed = fs; z.feeding = false; z.feedT = FEED.time[0] + Math.random() * (FEED.time[1] - FEED.time[0]); z.target = new THREE.Vector3(fs.x + (Math.random() - 0.5) * 1.4, z.pos.y, fs.z + (Math.random() - 0.5) * 1.4); this.#setState(z, STATE.FEED); break; }
        }
        // wander: alternate standing and shambling to random points near home
        if (z.patrol?.length && (!z.target || z.timer > 25 || this.#arrived(z, z.target, 1.5))) {   // v1.6: boss patrol route
          if (z.target && z.timer >= 0 && this.#arrived(z, z.target, 1.5)) { z.target = null; z.timer = -3 - Math.random() * 3; }   // look around a moment
          else if (z.timer >= 0) { z.patrolI = ((z.patrolI ?? -1) + 1) % z.patrol.length; z.target = z.patrol[z.patrolI].clone(); z.timer = 0; }
        } else if (!z.target || z.timer > 9 || this.#arrived(z, z.target, 0.6)) {
          if (z.target && Math.random() < 0.4) { z.target = null; z.timer = -2 - Math.random() * 3; }  // pause
          else if (z.timer >= 0) {
            if (z.roam && this.drift !== false) { z.spawn0 ??= z.home.clone(); const h = driftHome(z.home, z.spawn0, this.clock); z.home.x = h.x; z.home.z = h.z; }   // v3.0.0: the pack drifts
            const a = Math.random() * Math.PI * 2, r = 2 + Math.random() * 7;
            z.target = new THREE.Vector3(z.home.x + Math.cos(a) * r, z.home.y, z.home.z + Math.sin(a) * r);
            z.timer = 0;
          }
        }
        z.speed = z.target ? z.cfg.wanderSpeed : 0;
        if (z.target) this.#steer(z, z.target, dt, 2.0);
        break;
      }
      case STATE.INVESTIGATE: {
        if (sees) { this.#setState(z, STATE.CHASE); break; }
        if (this.#arrived(z, z.target, 1.0) || (z.search && z.timer > 10)) {   // (a search spot it can't reach: give up on it)
          z.speed = 0; z.rush = false;
          z.yaw += Math.sin(z.timer * 1.3) * dt * 0.8;         // look around
          z.searchT = (z.searchT ?? 0) + dt;
          // v3.0.0: then search – a couple of spots round the noise, a look at each, before giving up (bosses / people: as before)
          z.lookFor ??= z.cfg.boss || z.cfg.human ? 4 + Math.random() : SENSE.searchLook[0] + Math.random() * (SENSE.searchLook[1] - SENSE.searchLook[0]);
          if (z.searchT > z.lookFor) {
            z.searchT = 0; z.lookFor = undefined;
            z.search ??= z.cfg.boss || z.cfg.human ? [] : searchSpots(z.target);
            const nx = z.search.shift();
            if (nx) { z.target = new THREE.Vector3(nx.x, nx.y, nx.z); z.timer = 0; this.#syncAnim(z, 0.3); }
            else { z.search = undefined; z.home.copy(z.pos); this.#setState(z, STATE.IDLE); }
          }
        } else {
          z.searchT = 0;
          z.speed = z.rush ? z.cfg.rushSpeed : z.cfg.investigateSpeed;
          if (z.cfg.boss && z.rush && Math.hypot(z.target.x - z.pos.x, z.target.z - z.pos.z) < 14) z.speed = z.cfg.lungeSpeed * 0.8;   // final charge
          this.#steer(z, z.target, dt, z.rush ? 5 : 2.5);
        }
        break;
      }
      case STATE.FEED: {   // v3.0.0: walk to the body, kneel, feed; anything seen or heard ends it
        if (sees) { this.#endFeed(z); this.#setState(z, STATE.CHASE); break; }
        if (!z.feeding) {
          if (this.#arrived(z, z.target, 0.7) || z.timer > 15) { z.feeding = true; z.speed = 0; z.timer = 0; z.yaw = Math.atan2(z.feed.x - z.pos.x, z.feed.z - z.pos.z) || z.yaw; this.#syncAnim(z, 0.5); }
          else { z.speed = z.cfg.wanderSpeed * 1.2; this.#steer(z, z.target, dt, 2.0); }
        } else if ((z.feedT -= dt) <= 0) { this.#endFeed(z); z.home.copy(z.pos); this.#setState(z, STATE.IDLE); }
        break;
      }
      case STATE.CHASE: {
        if (sees) { z.lastSeen = player.clone(); z.unseen = 0; } else z.unseen += dt;
        if (z.gun && this.#gunner(z, dt, player, sees)) break;   // v2.5g raiders
        if (z.unseen > z.cfg.loseSightAfter || (this.game.dead && !z.npc)) {
          this.#investigate(z, z.lastSeen ?? player, false); break;
        }
        const d = z.dist;
        if (d < z.cfg.attackRange && z.attackCd <= 0 && !z.banging && this.nav?.canReach(z.pos, player) !== false) { this.#setState(z, STATE.ATTACK); break; }
        if (z.lungeT > 0) z.lungeT -= dt;
        else if (sees && z.lungeCd <= 0 && d > z.cfg.lungeMin && d < z.cfg.lungeMax) { z.lungeT = z.cfg.lungeTime; z.lungeCd = z.cfg.lungeCooldown; }
        z.speed = z.lungeT > 0 ? z.cfg.lungeSpeed : (d < 1.0 ? 0 : z.cfg.chaseSpeed);
        this.#steer(z, sees ? player : z.lastSeen, dt, 6);
        this.#syncAnimSpeed(z);
        break;
      }
      case STATE.ATTACK: {
        z.attackT += dt; z.speed = z.attackT < 0.55 ? 0.6 : 0;  // slight step into the swipe
        this.#steer(z, player, dt, 4);
        if (!z.hitDone && z.attackT >= 0.52) {
          z.hitDone = true;
          const fwdX = Math.sin(z.yaw), fwdZ = Math.cos(z.yaw);
          const dx = player.x - z.pos.x, dz = player.z - z.pos.z, d = Math.hypot(dx, dz) || 1;
          if (d < z.cfg.attackHitRange && (dx * fwdX + dz * fwdZ) / d > 0.45 && this.nav?.canReach(z.pos, player) !== false) {
            if (z.npc) { if (z.npc.alive) z.npc.hurt(z.cfg.attackDamage, z); }
            else if (!this.game.dead && !this.ignorePlayer) { this.lastAttacker = z; this.lastAttackT = performance.now(); this.game.damage(z.cfg.attackDamage * this.damageMul, z.pos.clone()); }
          }
        }
        if (z.attackT >= 1.1) { z.attackCd = z.cfg.attackCooldown; this.#setState(z, STATE.CHASE); }
        break;
      }
    }
  }

  /**
   * v2.5g: Black Pine's gunSiege + aiCover for a raider. true = handled this frame.
   *   cover first (this.cover(z) → {go} | {hold} | null); then hold the preferred range (gunPref), face the target and
   *   fire on the gun's cadence; each shot hits with gunAcc(distance); reload 2.2 s when the magazine is empty.
   */
  #gunner(z, dt, player, sees) {
    const G = RGUN[z.gun]; if (!G) return false;
    z.mag ??= G.mag; z.gcd = Math.max(0, (z.gcd ?? 0.8) - dt);
    if (z.rl > 0) { z.rl -= dt; if (z.rl <= 0) z.mag = G.mag; } else if (z.mag <= 0) z.rl = 2.2;
    const cv = this.cover?.(z, dt);
    if (cv?.go) {
      z.speed = z.cfg.chaseSpeed; this.#steer(z, _v.set(cv.go.x, z.pos.y, cv.go.z).clone(), dt, 8);
      this.#play(z, 'Run', 0.15); this.#syncAnimSpeed(z); return true;
    }
    if (cv?.hold) {
      z.speed = 0; this.#steer(z, player, dt, 4); this.#play(z, 'Idle', 0.2);
      if (z.rl <= 0 && z.mag < G.mag * 0.6) z.rl = 2.2;      // reload behind the wall
      return true;
    }
    const d = z.dist;
    if (!sees || d > G.range || d < 2.2) return false;      // too far / too close / lost: walk in like anyone else
    const pref = gunPref(G, z.role);
    z.speed = d > pref * 1.15 ? z.cfg.investigateSpeed : d < pref * 0.5 ? -0.9 : 0;
    this.#steer(z, player, dt, 8);
    if (z.speed < 0) { z.pos.x -= Math.sin(z.yaw) * 0.9 * dt; z.pos.z -= Math.cos(z.yaw) * 0.9 * dt; z.speed = 0; this.#resolve(z); }   // back off a step (never into a wall)
    this.#play(z, z.speed > 0 ? 'Shamble' : 'Aim', 0.2);
    if (z.rl > 0 || z.mag <= 0 || z.gcd > 0) return true;
    if (this.losOk && !this.losOk(z, player)) return true;   // a car or wall in the way: wait for a clear line
    z.gcd = gunGap(G); z.mag--;
    const hit = Math.random() < gunAcc(G, d, z.accK ?? 1), dmg = G.dmg * (z.dmgK ?? 1);
    this.onGunfire?.(z, player, hit);
    if (hit) {
      if (z.npc) { if (z.npc.alive) z.npc.hurt(dmg, z); }
      else if (!this.game.dead && !this.ignorePlayer) { this.lastAttacker = z; this.lastAttackT = performance.now(); this.game.damage(dmg * this.damageMul, z.pos.clone()); }
    }
    return true;
  }

  /** Screamer: spots you → freezes and shrieks (huge NoiseEvent on your position) → flees → repeat after cooldown. */
  #thinkScreamer(z, dt, player) {
    z.screamCd = Math.max(0, z.screamCd - dt);
    if (z.state === STATE.SCREAM) {
      z.screamT += dt; z.speed = 0;
      this.#steer(z, player, dt, 3);
      if (!z.screamed && z.screamT > 0.35) {
        z.screamed = true;
        this.game.emitNoise(player, z.cfg.screamRadius, { loudness: 1, source: 'scream' });
        this.onScream?.(z);
      }
      if (z.screamT > 2.9) {
        z.screamCd = z.cfg.screamCooldown;
        this.#flee(z, player);
      }
      return;
    }
    if (z.canSee && z.screamCd <= 0 && !this.game.dead) {
      z.state = STATE.SCREAM; z.screamT = 0; z.screamed = false; z.timer = 0;
      this.#play(z, 'Idle', 0.2);
      return;
    }
    if (z.canSee && z.dist < 12 && z.state !== STATE.INVESTIGATE) { this.#flee(z, player); return; }
    if (z.state === STATE.CHASE || z.state === STATE.ATTACK) z.state = STATE.IDLE;
    const saw = z.canSee; z.canSee = false;     // run the normal wander / investigate logic without chasing
    z.timer += dt;
    this.#thinkCommon(z, dt, player);
    z.canSee = saw;
  }

  #flee(z, player) {
    const dx = z.pos.x - player.x, dz = z.pos.z - player.z, d = Math.hypot(dx, dz) || 1;
    this.#investigate(z, new THREE.Vector3(z.pos.x + (dx / d) * 16, 0, z.pos.z + (dz / d) * 16), true);
  }

  /** v3.0.2: a bloater bursts – a loud wet pop and a toxic cloud (BURST) that hurts the player while inside */
  #burst(z) {
    const c = { x: z.pos.x, y: z.pos.y, z: z.pos.z, r: BURST.r, t: BURST.time, age: 0 };
    (this.clouds ??= []).push(c);
    this.game.emitNoise?.(z.pos.clone(), BURST.noise, { loudness: 0.6, source: 'burst' });
    this.onBurst?.(c);
  }
  /** v3.0.2: clouds tick (called from update) */
  #clouds(dt, player) {
    if (!this.clouds?.length) return;
    for (let i = this.clouds.length - 1; i >= 0; i--) {
      const c = this.clouds[i]; c.age += dt; c.t -= dt;
      if (c.t <= 0) { this.clouds.splice(i, 1); this.onCloudGone?.(c); continue; }
      if (!this.game.dead && !this.ignorePlayer && inCloud(c, player)) { c.hurt = (c.hurt ?? 0) + BURST.dps * dt; if (c.hurt >= 1) { const n = Math.floor(c.hurt); c.hurt -= n; this.game.damage(n, new THREE.Vector3(c.x, c.y, c.z)); } }
    }
  }
  /** v3.0.0: leave the body (frees its place for another) */
  #endFeed(z) { if (z.feed) z.feed.n = Math.max(0, (z.feed.n ?? 1) - 1); z.feed = null; z.feeding = false; }
  /** v3.0.0: a body zombies may feed on – fresh ones (a dead survivor, a raider) draw them for FEED.life seconds */
  addFeedSpot(x, z, fresh = true) { (this.feedSpots ??= []).push({ x, z, ...(fresh ? { until: (this.clock ?? 0) + FEED.life } : {}) }); if (this.feedSpots.length > 400) this.feedSpots.splice(0, this.feedSpots.length - 400); }
  #investigate(z, pos, rush) {
    if (z.state === STATE.FEED) this.#endFeed(z);
    z.search = undefined; z.lookFor = undefined;
    z.target = new THREE.Vector3(pos.x + (Math.random() - 0.5) * 2.5, pos.y ?? 0, pos.z + (Math.random() - 0.5) * 2.5);   // v1.3: keep the floor
    z.rush = rush; z.searchT = 0;
    if (z.state === STATE.INVESTIGATE) { this.#syncAnim(z, 0.3); z.timer = 0; }
    else this.#setState(z, STATE.INVESTIGATE);
  }

  #onNoise(e) {
    for (const z of this.zombies) {
      if (z.state === STATE.DEAD || z.state === STATE.CHASE || z.state === STATE.ATTACK || z.state === STATE.SCREAM) continue;
      if (z.type === 'screamer' && e.source === 'scream') continue;
      if (this.ignorePlayer && !['siege', 'npc', 'firecracker', 'heart', 'fire', 'siren'].includes(e.source)) continue;   // Ghost Mode only hides *your* sounds
      // v1.4: 'floors' sounds (tower elevators) are muffled by every slab in between – a ding on the 4th floor
      // wakes the 4th floor, not the lobby or the roof. Other sounds keep the v1.3 flat (2-D) hearing.
      const dy = e.floors ? Math.abs((e.position.y ?? z.pos.y) - z.pos.y) : 0;
      const d = Math.hypot(e.position.x - z.pos.x, e.position.z - z.pos.z) + Math.max(0, dy - 1.8) * 8;
      const loud = e.loudness >= 0.5 || ['gunshot', 'siren', 'crash', 'firecracker', 'scream', 'npc'].includes(e.source);
      const R = e.radius * (z.cfg.hearMul && loud ? z.cfg.hearMul : 1);   // v1.6: a Juggernaut hears gunfire / sirens from far off
      // v3.0.0: walls / closed doors muffle a sound, night sharpens hearing, a feeding zombie half-ignores footsteps
      if (d > R * (1 + SENSE.nightHear)) continue;
      const muffled = d * 1.0 > R / SENSE.wallMuffle && this.nav && !this.nav.lineClear(_hs.set(e.position.x, (e.position.y ?? z.pos.y) + 1.2, e.position.z), _ht.set(z.pos.x, z.pos.y + 1.5, z.pos.z));
      if (hearDistance(d, { muffled, night: this.night ?? 0, feeding: z.state === STATE.FEED, footsteps: e.source === 'footsteps' }) > R) continue;
      if (z.state === STATE.SLEEP) { if (d < (e.wake ?? CFG.sleeperNoiseDist) && e.source !== 'footsteps') this.wake(z); continue; }
      const rush = e.loudness >= 0.7 || e.source === 'crash' || (z.cfg.boss && loud);
      if (z.cfg.boss && rush) { z.hold = null; this.onBossCharge?.(z, e); }
      this.#investigate(z, e.position, rush);
    }
  }

  #canSee(z, eye, npc = false) {
    if (this.ignorePlayer && !npc) return false;
    const head = _w.set(z.pos.x, z.pos.y + (z.cfg.crawl ? 0.45 : 1.65 * z.variant * (z.cfg.size ?? 1)), z.pos.z);   // v3.0.2: a crawler looks from the grass
    const to = _v.subVectors(eye, head); const dist = to.length();
    const sneaking = !npc && this.playerCrouched && z.state !== STATE.CHASE && z.state !== STATE.ATTACK;
    const fd = z.state === STATE.FEED && z.feeding;   // v3.0.0: head down in a meal – half the range, a narrow view
    if (dist > z.cfg.sightRange * (sneaking ? 0.4 : 1) * (fd ? FEED.sight : 1) * (npc ? 1 : this.sightMul ?? 1)) return false;   // v3.0.3: rain / fog          // v1.6: crouched – ~60 % shorter sight cone
    if (dist > z.cfg.closeSense * (sneaking ? 0.45 : 1) * (fd ? FEED.close : 1)) {
      const cos = (to.x * Math.sin(z.yaw) + to.z * Math.cos(z.yaw)) / Math.hypot(to.x, to.z);
      const fov = z.state === STATE.CHASE ? -0.2 : fd ? Math.max(z.cfg.fovCos, FEED.fovCos) : z.cfg.fovCos;   // once chasing, tracks almost all around
      if (cos < fov) return false;
    }
    if (this.nav && !this.nav.lineClear(head, eye)) return false;     // v1.2: enterable buildings' walls / closed doors (cheap 2D test)
    if (!this.blockers.length) return true;
    this._ray.set(head, to.normalize()); this._ray.far = dist - 0.3;
    return this._ray.intersectObjects(this.blockers, true).length === 0;
  }

  #kill(z, dir) {
    z.hp = 0; z.speed = 0; z.flinch = 0; z.banging = null; z._nav = null;
    z.yaw = Math.atan2(dir.x, dir.z);    // face along the blow: the Death clip falls forward, away from the player
    z.state = STATE.DEAD; z.deadT = 0; z.corpseHide = 0;
    this.#settleCorpse(z);               // v2.5: never fall through a porch railing, fence or wall
    this.#play(z, 'Death', 0.1, true);
    this._hitDirty = true;
    z.hold = null;
    this.onKill?.(z);
    if (z.cfg.burst) this.#burst(z);   // v3.0.2: the bloater goes up
    z.downT = 0;
    if (z.cfg.boss) this.onBossDown?.(z);
    this.#place(z, z.pos);
  }

  #updateDead(z, dt, player) {
    z.deadT += dt;
    if (z.cfg.boss) { if (z.deadT > 120 && z.root.visible && Math.hypot(player.x - z.pos.x, player.z - z.pos.z) > 30) z.root.visible = false; return; }
    if (z.corpseHide && z.deadT > z.corpseHide && z.root.visible && !z.fly) z.root.visible = false;   // v2.5: wedged corpse – gone once the fall has played
    if (z.pooled) {   // siege zombies: lie there, then vanish until the next siege
      if (z.deadT > 40 && z.root.visible) z.root.visible = false;
      if (!z.fly) return;
    }
    if (z.fly) {   // thrown by the truck
      z.pos.addScaledVector(z.fly, dt); z.fly.y -= 18 * dt;
      const g = this.heightAt(z.pos.x, z.pos.z);
      if (z.pos.y <= g) { z.pos.y = g; z.fly = null; this.#settleCorpse(z); this.onLand?.(z); }
      z.root.position.copy(z.pos);
      return;
    }
    if (z.deadT < z.cfg.respawnAfter) return;
    // respawn at the spawn point farthest from the player, only if the corpse is off-screen-ish
    if (Math.hypot(player.x - z.pos.x, player.z - z.pos.z) < 25) return;
    // v2.2: try at most every `retry` s, and not while the neighbourhood is already busy
    z._tryT = (z._tryT ?? 0) - dt; if (z._tryT > 0) return; z._tryT = this.density.retry;
    if (this._nearCount >= this.density.nearCap) return;
    if (z.sleeper) {
      if (Math.hypot(player.x - z.sleeper.pos.x, player.z - z.sleeper.pos.z) < 25 || !this.#spawnOk(z.sleeper.pos)) return;
      return this.#respawn(z, z.sleeper.pos);
    }
    let best = null, bd = -1;
    for (const p of this.spawnPoints) {
      if (!this.#spawnOk(p)) continue;
      const d = Math.hypot(p.x - player.x, p.z - player.z); if (d > bd) { bd = d; best = p; }
    }
    if (best) this.#respawn(z, best);
  }

  #respawn(z, at) {
    z.banging = null; z._nav = null;
    z.hp = z.cfg.health; z.state = z.sleeper ? STATE.SLEEP : STATE.IDLE; z.timer = 0; z.target = null; z.rush = false; z.lastSeen = null;
    z.flinch = 0; z.deadT = 0; z.unseen = 0; z.home.copy(at); z.litT = 0; z.fly = null; z.screamCd = 0.6; z.screamT = 0;
    if (z.corpseHide) { z.corpseHide = 0; if (!z.pooled) z.root.visible = true; }   // v2.5: a hidden wedged corpse comes back as a new walker
    if (z.sleeper) { z.yaw = z.sleeper.yaw; at = z.sleeper.pos; }
    if (z.cfg.armor) { z.armor = z.cfg.armor; z.armorGone = false; for (const m of z.armorMeshes ?? []) m.visible = true; }   // v1.5: fresh riot gear
    z.mixer?.stopAllAction(); z.anim = null;
    z.pos.copy(at);
    this.#place(z, at);
    this.#play(z, z.sleeper ? 'Sleep' : 'Idle', 0);
    this._hitDirty = true;
  }

  // ------------------------------------------------------------------- animation
  #play(z, name, fade = 0.25, once = false) {
    const next = z.actions[name]; if (!next) return;
    if (z.anim === name && !once) return;
    const prev = z.anim ? z.actions[z.anim] : null;
    next.reset(); next.setEffectiveTimeScale(1); next.setEffectiveWeight(1); next.enabled = true;
    if (prev && prev !== next && fade > 0) { next.play(); prev.crossFadeTo(next, fade, false); }
    else { if (prev && prev !== next) prev.stop(); next.play(); }
    z.anim = name;
  }

  #syncAnim(z, fade) {
    if (z.state === STATE.DEAD || z.flinch > 0) return;
    if (z.downT > 0 && z.actions.Down) { this.#play(z, 'Down', fade); return; }   // v3.0.2: on the ground
    if (z.cfg.crawl && z.actions.Crawl) { this.#play(z, 'Crawl', fade); return; }
    let name = 'Idle';
    if (z.state === STATE.ATTACK) name = 'Attack';
    else if (z.state === STATE.SCREAM) name = 'Idle';
    else if (z.state === STATE.CHASE) name = 'Run';
    else if (z.state === STATE.INVESTIGATE) name = z.rush ? 'Run' : 'Shamble';
    else if (z.state === STATE.IDLE) name = z.target ? 'Shamble' : 'Idle';
    else if (z.state === STATE.FEED) name = z.feeding && z.actions.Feed ? 'Feed' : 'Shamble';
    this.#play(z, name, fade, name === 'Attack');
  }

  #syncAnimSpeed(z) {
    const a = z.actions[z.anim]; if (!a) return;
    if (z.anim === 'Crawl') { a.setEffectiveTimeScale(z.speed > 0.05 ? THREE.MathUtils.clamp(z.speed / 0.8, 0.5, 1.8) : 0.15); return; }   // v3.0.2
    const sz = z.cfg.size ?? 1;   // v1.6: a bigger rig takes longer strides
    if (z.anim === 'Run') a.setEffectiveTimeScale(THREE.MathUtils.clamp(z.speed / (RUN_REF * sz), 0.6, z.cfg.runClamp));
    else if (z.anim === 'Shamble') a.setEffectiveTimeScale(THREE.MathUtils.clamp(z.speed / (SHAMBLE_REF * sz), 0.5, 1.5) * (z.speed > 0 ? 1 : 0.3));
  }

  // ------------------------------------------------------------------- movement
  #steer(z, target, dt, turnRate) {
    if (!target) return;
    z.goalY = target.y;                                   // v1.5.1: the anti-stuck failsafe watches floor-changing chases
    if (this.nav) target = this.#navigate(z, target, dt);
    if (!target) return;
    const want = Math.atan2(target.x - z.pos.x, target.z - z.pos.z);
    let d = want - z.yaw; d = Math.atan2(Math.sin(d), Math.cos(d));
    if (z.stair) { z.yaw = want; return; }               // v1.5: on a staircase – face straight up / down the flight
    z.yaw += THREE.MathUtils.clamp(d, -turnRate * dt, turnRate * dt);
  }

  /** v1.2: next waypoint toward `target` (cached ~0.35 s); stops and bangs when a closed door is in the way */
  #navigate(z, target, dt) {
    z.navT = (z.navT ?? 0) - dt;
    const moved = z._navGoal ? Math.hypot(target.x - z._navGoal.x, target.z - z._navGoal.z) + (Math.abs((target.y ?? 0) - z._navGoal.y) > 1.2 ? 9 : 0) : 99;
    if (z.navT <= 0 || moved > 0.6 || !z._nav) {
      z._nav = this.nav.route(z.pos, target);
      z._navGoal = (z._navGoal ?? new THREE.Vector3()).set(target.x, target.y ?? 0, target.z);
      z.navT = 0.3 + Math.random() * 0.15;
    }
    const r = z._nav;
    z.stair = r.stair ?? null;                            // v1.5: climbing / descending (InteriorSystem.stairAssist)
    if (r.teleport) {                                     // v1.5: stepped through a stairwell door to the other floor
      z.pos.copy(r.teleport); z._nav = null; z.stair = null; this.#place(z, z.pos);
      return null;
    }
    const wantsIn = z.state === STATE.CHASE || z.state === STATE.INVESTIGATE || z.state === STATE.ATTACK;
    if (r.blocked && r.door && r.door.angle < 0.9) {
      if (!wantsIn) { z.target = null; z._nav = null; z.banging = null; return null; }   // wanderers turn away from closed doors
      z.speed = 0;
      if (!z.banging) { z.banging = r.door; z.bangT = 0.3 + Math.random() * 0.5; }
      z.bangT -= dt;
      if (z.bangT <= 0) {
        z.bangT = 1.0 + Math.random() * 0.35;
        this.#play(z, 'Attack', 0.12, true);
        setTimeout(() => { if (z.banging && z.state !== STATE.DEAD) this.nav.bang(z.banging, z); }, 480);
      }
      return r.door.world;                                  // face the door
    }
    if (z.banging) { z.banging = null; this.#syncAnim(z, 0.2); }
    return r.point;
  }

  #arrived(z, t, r) { return t && Math.hypot(t.x - z.pos.x, t.z - z.pos.z) < r && Math.abs((t.y ?? z.pos.y) - z.pos.y) < 1.2; }   // v1.5: right floor too

  #move(z, dt) {
    const before = _w.copy(z.pos);
    const bx = before.x, bz = before.z;
    if (z.speed > 0) {
      const sp = z.speed * (z.slowMul ?? 1);                       // v1.6: wading through spikes
      z.pos.x += Math.sin(z.yaw) * sp * dt;
      z.pos.z += Math.cos(z.yaw) * sp * dt;
    }
    if (z.stair && this.nav) {                            // v1.5: on the stairs – no wall snagging, smooth walk height
      const y = this.nav.stairAssist(z.pos, z.stair, dt);
      if (y !== null) { z.pos.y = y; z.stuckT = 0; z.root.position.copy(z.pos); z.root.rotation.y = z.yaw; if (z.state === STATE.IDLE || z.state === STATE.INVESTIGATE) this.#syncAnim(z, 0.35); return; }
      z.stair = null;
    }
    this.#resolve(z);
    // v1.5.1 anti-stuck failsafe: heading for another floor but < 0.25 m of progress in 1.2 s → onto the stair lane
    if (this.nav?.unstick && z.goalY !== undefined && Math.abs(z.goalY - z.pos.y) > 1.2 && z.speed > 0.2) {
      const w = z._prog ??= { t: 0, x: z.pos.x, z: z.pos.z };
      w.t += dt;
      if (w.t >= 1.2) {
        if (Math.hypot(z.pos.x - w.x, z.pos.z - w.z) < 0.25) {
          const info = this.nav.unstick(z.pos, z.goalY);
          if (info) { z.stair = info; z._nav = null; z.stuckT = 0; z.unstuck = (z.unstuck ?? 0) + 1; }
          else { z._nav = null; z.yaw += (Math.random() < 0.5 ? 1 : -1) * 0.9; }   // wedged elsewhere: re-plan + side-step
        }
        w.t = 0; w.x = z.pos.x; w.z = z.pos.z;
      }
    } else if (z._prog) z._prog = null;
    // stuck detection while wandering / investigating -> pick a new goal
    const moved = Math.hypot(z.pos.x - bx, z.pos.z - bz);
    if (z.speed > 0.3 && moved < z.speed * dt * 0.25) z.stuckT += dt; else z.stuckT = Math.max(0, z.stuckT - dt);
    if (z.stuckT > 1.2) {
      z.stuckT = 0;
      if (z.state === STATE.IDLE) z.target = null;
      else if (z.state === STATE.INVESTIGATE) z.target = z.pos.clone().add(new THREE.Vector3((Math.random() - 0.5) * 4, 0, (Math.random() - 0.5) * 4));
      z.yaw += (Math.random() < 0.5 ? 1 : -1) * 0.9;
    }
    if ((z.state === STATE.IDLE || z.state === STATE.INVESTIGATE) && !z.banging) this.#syncAnim(z, 0.35);
    if (z.anim === 'Shamble') this.#syncAnimSpeed(z);
    if (z.cfg.boss) {                                               // v1.6: ground-shaking footsteps every stride
      z.stepAcc = (z.stepAcc ?? 0) + moved;
      const stride = z.speed > 3 ? 1.9 : 1.35;
      if (z.stepAcc >= stride) { z.stepAcc = 0; this.onHeavyStep?.(z); }
    }
    this.#place(z, z.pos);
  }

  #place(z, p) {
    z.pos.copy(p);
    z.pos.y = this.#ground(z.pos.x, z.pos.z, z.pos.y);
    z.root.position.copy(z.pos);
    z.root.rotation.y = z.yaw;
  }

  /** v2.5: how far (m, up to `len`) a body can fall forward along `yaw` before it meets a railing / fence / wall /
   *  parked car (colliders between knee and chest height) or an enterable building's wall. */
  #fallRoom(z, yaw, len = 1.75) {
    const p = z.pos, fx = Math.sin(yaw), fz = Math.cos(yaw), lo = p.y + 0.25, hi = p.y + 0.95;
    for (let d = 0.35; d <= len + 1e-6; d += 0.35) {
      const x = p.x + fx * d, zz = p.z + fz * d;
      for (const c of this.controller.colliders) {
        if (c.ramp || c.off || c.top <= lo || c.bottom >= hi) continue;
        if (Math.abs(x - c.cx) > c.reach + 0.3 || Math.abs(zz - c.cz) > c.reach + 0.3) continue;
        _l.set(x, Math.min(Math.max((lo + hi) / 2, c.bottom + 0.05), c.top - 0.05), zz).applyMatrix4(c.inverse);
        const b = c.box, m = 0.12;
        if (_l.x > b.min.x - m && _l.x < b.max.x + m && _l.z > b.min.z - m && _l.z < b.max.z + m && _l.y >= b.min.y - 0.02 && _l.y <= b.max.y + 0.02) return d - 0.35;
      }
      if (this.nav) { _v.set(p.x, p.y + 0.6, p.z); _w.set(x, p.y + 0.6, zz); if (!this.nav.lineClear(_v, _w)) return d - 0.35; }
    }
    return len;
  }

  /** v2.5: a body that would fold through something turns to the nearest clear direction; failing that it is slid
   *  back off the obstacle, and if even that is wedged (a narrow porch) it is hidden once the fall has played. */
  #settleCorpse(z) {
    if (z.cfg?.boss || z.pooled) return;
    const L = 1.75, base = z.yaw;
    let best = { yaw: base, room: this.#fallRoom(z, base, L) };
    if (best.room < L) {
      for (const o of [0.55, -0.55, 1.1, -1.1, 1.65, -1.65, Math.PI]) {
        const room = this.#fallRoom(z, base + o, L);
        if (room > best.room) best = { yaw: base + o, room };
        if (room >= L) break;
      }
    }
    z.yaw = best.yaw;
    if (best.room < L) {
      const back = L - best.room, fx = Math.sin(best.yaw), fz = Math.cos(best.yaw);
      const was = z.pos.clone(); z.pos.x -= fx * back; z.pos.z -= fz * back; this.#resolve(z);
      const moved = Math.hypot(z.pos.x - was.x, z.pos.z - was.z);
      if (moved > back + 0.6 || this.#fallRoom(z, best.yaw, L) < L - 0.4) { z.pos.copy(was); z.corpseHide = 2.6; }
      else z.pos.y = this.#ground(z.pos.x, z.pos.z, was.y + 0.3);
    }
    z.root.position.copy(z.pos); z.root.rotation.y = z.yaw;
  }

  /** Same oriented-box push-out as the player controller, using its collider list. */
  #resolve(z) {
    const p = z.pos, r = z.cfg?.radius ?? CFG.radius, feet = p.y, head = p.y + 1.7;
    for (const c of this.controller.colliders) {
      if (c.ramp || c.off) continue;
      if (Math.abs(p.x - c.cx) > c.reach + r || Math.abs(p.z - c.cz) > c.reach + r) continue;
      if (c.top <= feet + CFG.stepHeight || c.bottom >= head) continue;
      _l.set(p.x, (Math.max(feet, c.bottom) + Math.min(head, c.top)) / 2, p.z).applyMatrix4(c.inverse);
      const b = c.box;
      const ex = Math.min(_l.x - (b.min.x - r), (b.max.x + r) - _l.x);
      const ez = Math.min(_l.z - (b.min.z - r), (b.max.z + r) - _l.z);
      if (ex <= 0 || ez <= 0 || _l.y < b.min.y - 0.01 || _l.y > b.max.y + 0.01) continue;
      const push = new THREE.Vector3();
      if (ex < ez) push.x = (_l.x > (b.min.x + b.max.x) / 2 ? 1 : -1) * ex;
      else push.z = (_l.z > (b.min.z + b.max.z) / 2 ? 1 : -1) * ez;
      _m3.setFromMatrix4(c.matrix); push.applyMatrix3(_m3);
      p.x += push.x; p.z += push.z;
    }
  }

  #ground(x, z, y) {
    let g = this.heightAt(x, z);
    for (const c of this.controller.colliders) {
      if (c.off) continue;
      if (c.ramp) {
        if (Math.abs(x - c.cx) > c.reach || Math.abs(z - c.cz) > c.reach) continue;
        const h = rampHeight(c, x, z); if (h <= y + CFG.stepHeight && h > g) g = h;
        continue;
      }
      if (c.top > y + CFG.stepHeight || c.top <= g) continue;
      if (Math.abs(x - c.cx) > c.reach || Math.abs(z - c.cz) > c.reach) continue;
      _v.set(x, c.top, z).applyMatrix4(c.inverse);
      const b = c.box;
      if (_v.x > b.min.x && _v.x < b.max.x && _v.z > b.min.z && _v.z < b.max.z) g = c.top;
    }
    return g;
  }

  /** zombie<->zombie spacing and zombie<->player contact (both get pushed). */
  #separate(player) {
    const live = this.zombies.filter((z) => z.state !== STATE.DEAD);
    for (let i = 0; i < live.length; i++) {
      const a = live[i];
      for (let j = i + 1; j < live.length; j++) {
        const b = live[j], dx = b.pos.x - a.pos.x, dz = b.pos.z - a.pos.z, d = Math.hypot(dx, dz), min = (a.cfg.radius ?? CFG.radius) + (b.cfg.radius ?? CFG.radius);
        if (d > 0.0001 && d < min && Math.abs(b.pos.y - a.pos.y) < 1.2) {
          const k = (min - d) / d / 2, s = a.stair ?? b.stair;
          if (s) {   // v1.5.1: on a staircase – push only along the flight (they file up), and gently
            const ax = s.ax ?? 0, az = s.az ?? 0, along = (dx * ax + dz * az) * k * 0.45;
            a.pos.x -= ax * along; a.pos.z -= az * along; b.pos.x += ax * along; b.pos.z += az * along;
          } else { a.pos.x -= dx * k; a.pos.z -= dz * k; b.pos.x += dx * k; b.pos.z += dz * k; }
        }
      }
      const dx = player.x - a.pos.x, dz = player.z - a.pos.z, d = Math.hypot(dx, dz), min = (a.cfg.radius ?? CFG.radius) + this.controller.radius;
      if (d > 0.0001 && d < min && Math.abs(player.y - a.pos.y) < 1.2) {
        const k = (min - d) / d;
        a.pos.x -= dx * k * 0.6; a.pos.z -= dz * k * 0.6;
        player.x += dx * k * 0.4; player.z += dz * k * 0.4;
      }
      for (const n of this.npcs) {   // Phase 6: zombies don't walk through followers
        if (!n.alive || n.riding) continue;
        const ex = n.pos.x - a.pos.x, ez = n.pos.z - a.pos.z, e = Math.hypot(ex, ez), m = CFG.radius + 0.3;
        if (e > 0.0001 && e < m) { const k = (m - e) / e; a.pos.x -= ex * k * 0.6; a.pos.z -= ez * k * 0.6; n.pos.x += ex * k * 0.4; n.pos.z += ez * k * 0.4; }
      }
      a.root.position.x = a.pos.x; a.root.position.z = a.pos.z;
    }
  }
}
