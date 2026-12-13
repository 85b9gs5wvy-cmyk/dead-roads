// ZombieManager.js – spawns zombie_shambler.glb instances and drives each with a small FSM:
//   Idle (wander/shamble) → Investigate (walk/rush to a NoiseEvent) → Chase (line of sight, lunges)
//   → Attack (damages the player on contact) → Dead (collapses; respawns later out of sight)
import * as THREE from 'three';

export const STATE = { IDLE: 'Idle', INVESTIGATE: 'Investigate', CHASE: 'Chase', ATTACK: 'Attack', DEAD: 'Dead' };

const CFG = {
  health: 100,
  radius: 0.36,
  wanderSpeed: 0.55, investigateSpeed: 0.8, rushSpeed: 3.0, chaseSpeed: 3.3, lungeSpeed: 5.6,
  sightRange: 24, closeSense: 3.5, fovCos: Math.cos(THREE.MathUtils.degToRad(62)),
  loseSightAfter: 4.0,
  attackRange: 1.3, attackHitRange: 1.65, attackDamage: 15, attackCooldown: 0.5,
  lungeMin: 1.8, lungeMax: 3.4, lungeTime: 0.35, lungeCooldown: 3.0,
  respawnAfter: 50,
  stepHeight: 0.45,
};
const SHAMBLE_REF = 0.75, RUN_REF = 3.4; // clip speeds the animations were authored for

const _v = new THREE.Vector3(), _w = new THREE.Vector3(), _l = new THREE.Vector3(), _m3 = new THREE.Matrix3();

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
  constructor({ scene, loader, game, controller, heightAt, blockers = [] }) {
    Object.assign(this, { scene, loader, game, controller, heightAt, blockers });
    this.zombies = [];
    this.spawnPoints = [];
    this._ray = new THREE.Raycaster();
    this._hitMeshes = [];
    this._hitDirty = true;
    game.addEventListener('noise', (e) => this.#onNoise(e.detail));
  }

  async spawn(points, url = './models/zombie_shambler.glb') {
    this.spawnPoints = points.map((p) => new THREE.Vector3(p[0], 0, p[1]));
    const loads = this.spawnPoints.map(() => this.loader.load(url));
    const insts = await Promise.all(loads);
    insts.forEach((inst, i) => {
      // this manager ticks the mixers itself (so hit-stop can slow them)
      if (inst.mixer) this.loader.mixers.delete(inst.mixer);
      const root = inst.scene;
      const z = {
        id: i, root, mixer: inst.mixer, actions: inst.actions, anim: null,
        pos: this.spawnPoints[i].clone(), yaw: Math.random() * Math.PI * 2, speed: 0,
        state: STATE.IDLE, hp: CFG.health, home: this.spawnPoints[i].clone(),
        target: null, timer: Math.random() * 3, rush: false, lastSeen: null, unseen: 0,
        attackT: 0, attackCd: 0, hitDone: false, lungeT: 0, lungeCd: Math.random() * 2,
        flinch: 0, deadT: 0, senseT: Math.random() * 0.2, canSee: false, distToPlayer: 99,
        stuckT: 0, meshes: [], variant: 0.9 + Math.random() * 0.2,
      };
      root.traverse((o) => {
        if (!o.isMesh) return;
        o.userData.zombie = z;
        for (let p = o; p && p !== root; p = p.parent) if (/^(Head|Neck|Jaw)/.test(p.name)) { o.userData.isHead = true; break; }
        z.meshes.push(o);
      });
      root.scale.setScalar(z.variant);      // slight size variety
      for (const a of Object.values(z.actions)) a.setEffectiveWeight(1);
      for (const n of ['Attack', 'Hit', 'Death']) {
        const a = z.actions[n]; if (!a) continue;
        a.setLoop(THREE.LoopOnce, 1); a.clampWhenFinished = true;
      }
      this.#place(z, z.pos);
      this.scene.add(root);
      this.#play(z, 'Idle', 0);
      this.zombies.push(z);
    });
    this._hitDirty = true;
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
      const chest = _v.set(z.pos.x, z.pos.y + 1.25 * z.variant, z.pos.z);
      const d = _w.subVectors(chest, origin); const dist = d.length();
      if (dist > range + CFG.radius) continue;
      const cos = d.dot(dir) / (dist || 1);
      if (cos < cosLimit) continue;
      if (!best || dist < best.dist) best = { zombie: z, dist, point: chest.clone() };
    }
    return best;
  }

  damage(z, amount, point, dir, head = false) {
    if (z.state === STATE.DEAD) return;
    z.hp -= amount;
    // knockback
    z.pos.addScaledVector(dir, head ? 0.35 : 0.25);
    this.#resolve(z);
    if (z.hp <= 0) return this.#kill(z, dir);
    z.flinch = 0.42;
    this.#play(z, 'Hit', 0.05, true);
    // getting hit always makes it aggressive toward the player
    this.#setState(z, STATE.CHASE);
    z.lastSeen = this.controller.position.clone();
  }

  /** Called when the player respawns. */
  resetAll() {
    this.zombies.forEach((z, i) => this.#respawn(z, this.spawnPoints[i]));
  }

  // ------------------------------------------------------------------- update
  update(dt, playerPos) {
    const eye = _l.set(playerPos.x, playerPos.y + 1.6, playerPos.z).clone();
    for (const z of this.zombies) {
      z.mixer?.update(dt);
      if (z.state === STATE.DEAD) { this.#updateDead(z, dt, playerPos); continue; }

      z.distToPlayer = Math.hypot(playerPos.x - z.pos.x, playerPos.z - z.pos.z);
      z.senseT -= dt;
      if (z.senseT <= 0) { z.senseT = 0.2; z.canSee = !this.game.dead && this.#canSee(z, eye); }
      z.attackCd = Math.max(0, z.attackCd - dt);
      z.lungeCd = Math.max(0, z.lungeCd - dt);

      if (z.flinch > 0) {
        z.flinch -= dt; z.speed = 0;
        if (z.flinch <= 0) this.#syncAnim(z, 0.2);
      } else {
        this.#think(z, dt, playerPos);
      }
      this.#move(z, dt);
    }
    this.#separate(playerPos);
  }

  // ------------------------------------------------------------------- FSM
  #setState(z, s) {
    if (z.state === s) return;
    z.state = s; z.timer = 0;
    if (s === STATE.ATTACK) { z.attackT = 0; z.hitDone = false; }
    this.#syncAnim(z, 0.25);
  }

  #think(z, dt, player) {
    z.timer += dt;
    const sees = z.canSee;
    switch (z.state) {
      case STATE.IDLE: {
        if (sees) { this.#setState(z, STATE.CHASE); break; }
        // wander: alternate standing and shambling to random points near home
        if (!z.target || z.timer > 9 || this.#arrived(z, z.target, 0.6)) {
          if (z.target && Math.random() < 0.4) { z.target = null; z.timer = -2 - Math.random() * 3; }  // pause
          else if (z.timer >= 0) {
            const a = Math.random() * Math.PI * 2, r = 2 + Math.random() * 7;
            z.target = new THREE.Vector3(z.home.x + Math.cos(a) * r, 0, z.home.z + Math.sin(a) * r);
            z.timer = 0;
          }
        }
        z.speed = z.target ? CFG.wanderSpeed : 0;
        if (z.target) this.#steer(z, z.target, dt, 2.0);
        break;
      }
      case STATE.INVESTIGATE: {
        if (sees) { this.#setState(z, STATE.CHASE); break; }
        if (this.#arrived(z, z.target, 1.0)) {
          z.speed = 0; z.rush = false;
          z.yaw += Math.sin(z.timer * 1.3) * dt * 0.8;         // look around
          z.searchT = (z.searchT ?? 0) + dt;
          if (z.searchT > 4 + Math.random()) { z.searchT = 0; z.home.copy(z.pos); this.#setState(z, STATE.IDLE); }
        } else {
          z.searchT = 0;
          z.speed = z.rush ? CFG.rushSpeed : CFG.investigateSpeed;
          this.#steer(z, z.target, dt, z.rush ? 5 : 2.5);
        }
        break;
      }
      case STATE.CHASE: {
        if (sees) { z.lastSeen = player.clone(); z.unseen = 0; } else z.unseen += dt;
        if (z.unseen > CFG.loseSightAfter || this.game.dead) {
          this.#investigate(z, z.lastSeen ?? player, false); break;
        }
        const d = z.distToPlayer;
        if (d < CFG.attackRange && z.attackCd <= 0) { this.#setState(z, STATE.ATTACK); break; }
        if (z.lungeT > 0) z.lungeT -= dt;
        else if (sees && z.lungeCd <= 0 && d > CFG.lungeMin && d < CFG.lungeMax) { z.lungeT = CFG.lungeTime; z.lungeCd = CFG.lungeCooldown; }
        z.speed = z.lungeT > 0 ? CFG.lungeSpeed : (d < 1.0 ? 0 : CFG.chaseSpeed);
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
          if (d < CFG.attackHitRange && (dx * fwdX + dz * fwdZ) / d > 0.45 && !this.game.dead) {
            this.game.damage(CFG.attackDamage, z.pos.clone());
          }
        }
        if (z.attackT >= 1.1) { z.attackCd = CFG.attackCooldown; this.#setState(z, STATE.CHASE); }
        break;
      }
    }
  }

  #investigate(z, pos, rush) {
    z.target = new THREE.Vector3(pos.x + (Math.random() - 0.5) * 2.5, 0, pos.z + (Math.random() - 0.5) * 2.5);
    z.rush = rush; z.searchT = 0;
    if (z.state === STATE.INVESTIGATE) { this.#syncAnim(z, 0.3); z.timer = 0; }
    else this.#setState(z, STATE.INVESTIGATE);
  }

  #onNoise(e) {
    for (const z of this.zombies) {
      if (z.state === STATE.DEAD || z.state === STATE.CHASE || z.state === STATE.ATTACK) continue;
      const d = Math.hypot(e.position.x - z.pos.x, e.position.z - z.pos.z);
      if (d > e.radius) continue;
      const rush = e.loudness >= 0.7 || e.source === 'crash';
      this.#investigate(z, e.position, rush);
    }
  }

  #canSee(z, eye) {
    const head = _w.set(z.pos.x, z.pos.y + 1.65 * z.variant, z.pos.z);
    const to = _v.subVectors(eye, head); const dist = to.length();
    if (dist > CFG.sightRange) return false;
    if (dist > CFG.closeSense) {
      const cos = (to.x * Math.sin(z.yaw) + to.z * Math.cos(z.yaw)) / Math.hypot(to.x, to.z);
      const fov = z.state === STATE.CHASE ? -0.2 : CFG.fovCos;   // once chasing, tracks almost all around
      if (cos < fov) return false;
    }
    if (!this.blockers.length) return true;
    this._ray.set(head, to.normalize()); this._ray.far = dist - 0.3;
    return this._ray.intersectObjects(this.blockers, true).length === 0;
  }

  #kill(z, dir) {
    z.hp = 0; z.speed = 0; z.flinch = 0;
    z.yaw = Math.atan2(dir.x, dir.z);    // face along the blow: the Death clip falls forward, away from the player
    z.state = STATE.DEAD; z.deadT = 0;
    this.#play(z, 'Death', 0.1, true);
    this._hitDirty = true;
    this.#place(z, z.pos);
  }

  #updateDead(z, dt, player) {
    z.deadT += dt;
    if (z.deadT < CFG.respawnAfter) return;
    // respawn at the spawn point farthest from the player, only if the corpse is off-screen-ish
    if (Math.hypot(player.x - z.pos.x, player.z - z.pos.z) < 25) return;
    let best = this.spawnPoints[0], bd = -1;
    for (const p of this.spawnPoints) { const d = Math.hypot(p.x - player.x, p.z - player.z); if (d > bd) { bd = d; best = p; } }
    this.#respawn(z, best);
  }

  #respawn(z, at) {
    z.hp = CFG.health; z.state = STATE.IDLE; z.timer = 0; z.target = null; z.rush = false; z.lastSeen = null;
    z.flinch = 0; z.deadT = 0; z.unseen = 0; z.home.copy(at);
    z.mixer?.stopAllAction(); z.anim = null;
    this.#place(z, at);
    this.#play(z, 'Idle', 0);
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
    let name = 'Idle';
    if (z.state === STATE.ATTACK) name = 'Attack';
    else if (z.state === STATE.CHASE) name = 'Run';
    else if (z.state === STATE.INVESTIGATE) name = z.rush ? 'Run' : 'Shamble';
    else if (z.state === STATE.IDLE) name = z.target ? 'Shamble' : 'Idle';
    this.#play(z, name, fade, name === 'Attack');
  }

  #syncAnimSpeed(z) {
    const a = z.actions[z.anim]; if (!a) return;
    if (z.anim === 'Run') a.setEffectiveTimeScale(THREE.MathUtils.clamp(z.speed / RUN_REF, 0.6, 1.6));
    else if (z.anim === 'Shamble') a.setEffectiveTimeScale(THREE.MathUtils.clamp(z.speed / SHAMBLE_REF, 0.5, 1.5) * (z.speed > 0 ? 1 : 0.3));
  }

  // ------------------------------------------------------------------- movement
  #steer(z, target, dt, turnRate) {
    if (!target) return;
    const want = Math.atan2(target.x - z.pos.x, target.z - z.pos.z);
    let d = want - z.yaw; d = Math.atan2(Math.sin(d), Math.cos(d));
    z.yaw += THREE.MathUtils.clamp(d, -turnRate * dt, turnRate * dt);
  }

  #arrived(z, t, r) { return t && Math.hypot(t.x - z.pos.x, t.z - z.pos.z) < r; }

  #move(z, dt) {
    const before = _w.copy(z.pos);
    const bx = before.x, bz = before.z;
    if (z.speed > 0) {
      z.pos.x += Math.sin(z.yaw) * z.speed * dt;
      z.pos.z += Math.cos(z.yaw) * z.speed * dt;
    }
    this.#resolve(z);
    // stuck detection while wandering / investigating -> pick a new goal
    const moved = Math.hypot(z.pos.x - bx, z.pos.z - bz);
    if (z.speed > 0.3 && moved < z.speed * dt * 0.25) z.stuckT += dt; else z.stuckT = Math.max(0, z.stuckT - dt);
    if (z.stuckT > 1.2) {
      z.stuckT = 0;
      if (z.state === STATE.IDLE) z.target = null;
      else if (z.state === STATE.INVESTIGATE) z.target = z.pos.clone().add(new THREE.Vector3((Math.random() - 0.5) * 4, 0, (Math.random() - 0.5) * 4));
      z.yaw += (Math.random() < 0.5 ? 1 : -1) * 0.9;
    }
    if (z.state === STATE.IDLE || z.state === STATE.INVESTIGATE) this.#syncAnim(z, 0.35);
    if (z.anim === 'Shamble') this.#syncAnimSpeed(z);
    this.#place(z, z.pos);
  }

  #place(z, p) {
    z.pos.copy(p);
    z.pos.y = this.#ground(z.pos.x, z.pos.z, z.pos.y);
    z.root.position.copy(z.pos);
    z.root.rotation.y = z.yaw;
  }

  /** Same oriented-box push-out as the player controller, using its collider list. */
  #resolve(z) {
    const p = z.pos, r = CFG.radius, feet = p.y, head = p.y + 1.7;
    for (const c of this.controller.colliders) {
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
        const b = live[j], dx = b.pos.x - a.pos.x, dz = b.pos.z - a.pos.z, d = Math.hypot(dx, dz), min = CFG.radius * 2;
        if (d > 0.0001 && d < min) { const k = (min - d) / d / 2; a.pos.x -= dx * k; a.pos.z -= dz * k; b.pos.x += dx * k; b.pos.z += dz * k; }
      }
      const dx = player.x - a.pos.x, dz = player.z - a.pos.z, d = Math.hypot(dx, dz), min = CFG.radius + this.controller.radius;
      if (d > 0.0001 && d < min && Math.abs(player.y - a.pos.y) < 1.2) {
        const k = (min - d) / d;
        a.pos.x -= dx * k * 0.6; a.pos.z -= dz * k * 0.6;
        player.x += dx * k * 0.4; player.z += dz * k * 0.4;
      }
      a.root.position.x = a.pos.x; a.root.position.z = a.pos.z;
    }
  }
}
