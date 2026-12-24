// FirstPersonController.js
// Pointer-lock mouse look, WASD, sprint + stamina, jump, procedural head-bob,
// and lightweight oriented-box collision / step-up against loaded models.
// v1.5.4: Improved building floor seam margin, doorway threshold step-up, and anti-sink floor recovery.
// v1.6: crouch (toggleCrouch – C / the mobile Crouch button): eye eases down 0.62 m, 45 % walk speed, softer head-bob;
// sprinting or jumping stands you back up. ZombieManager / main.js read `crouched` for sight, wake range and footsteps.
import * as THREE from 'three';
import { startingSpawn } from './BaseManager.js';   // v2.2a: no hard-coded origin spawn

const _v = new THREE.Vector3(), _l = new THREE.Vector3(), _m3 = new THREE.Matrix3();

/**
 * v1.3 stairs: a collider named "Col_ramp_<x|z><p|n>_*" is a walkable slope, not a wall. Its walk height rises from the
 * box bottom to the box top along local +x/−x/+z/−z. Returns the world height under (x, z), or −Infinity off the ramp.
 * (Shared with ZombieManager, which uses the same collider list.)
 */
export function rampHeight(c, x, z) {
  _l.set(x, 0, z).applyMatrix4(c.inverse);
  const b = c.box, r = c.ramp;
  if (_l.x < b.min.x || _l.x > b.max.x || _l.z < b.min.z || _l.z > b.max.z) return -Infinity;
  let t = r.axis === 'x' ? (_l.x - b.min.x) / (b.max.x - b.min.x) : (_l.z - b.min.z) / (b.max.z - b.min.z);
  if (r.sign < 0) t = 1 - t;
  return b.min.y + Math.min(1, Math.max(0, t)) * (b.max.y - b.min.y) + c.matrix.elements[13];
}

export class FirstPersonController {
  constructor(camera, domElement, { heightAt = () => 0, spawn = null, yaw = null } = {}) {
    if (!spawn) { const s = startingSpawn(heightAt); spawn = s.pos; yaw ??= s.yaw; }   // v2.2a: default = outside the countryside safehouse
    yaw ??= 0;
    this.camera = camera;
    this.dom = domElement;
    this.heightAt = heightAt;

    // tuning
    this.eyeHeight = 1.68;
    this.radius = 0.32;
    this.walkSpeed = 3.0;
    this.sprintSpeed = 6.2;
    this.accel = 11;
    this.airControl = 0.25;
    this.gravity = 22;
    this.jumpSpeed = 5.2;
    this.stepHeight = 0.55;      // v1.5.4: smoothly clears building porches and doorway thresholds
    this.sensitivity = 0.0021;
    this.baseFov = camera.fov;
    this.sprintFov = camera.fov + 7;

    // stamina
    this.maxStamina = 100;
    this.stamina = 100;
    this.drain = 20;          // per second while sprinting
    this.regen = 15;          // per second
    this.regenDelay = 0.9;    // seconds after sprinting stops
    this.exhausted = false;   // hit zero -> must recover to 30 before sprinting again
    this._sinceSprint = 99;

    // state
    this.position = spawn.clone();         // feet
    this.position.y = heightAt(spawn.x, spawn.z);
    this.velocity = new THREE.Vector3();
    this.yaw = yaw; this.pitch = 0;
    this.grounded = true;
    this.sprinting = false;
    this.enabled = false;
    this.movementLocked = false;   // Phase 2: set by ScavengeSystem while searching
    this.speedMul = 1;             // Phase 3: rucksack weight / traits
    this.touchMode = false;        // Phase 4: no pointer lock on touch devices
    this.analog = null;            // Phase 4: {x: strafe, y: forward} in -1..1 from the virtual stick
    this.analogSprint = false;     // Phase 4: stick pushed to the rim
    this.drainMul = 1;             // Phase 3: rucksack weight / traits
    this.crouched = false;         // v1.6 stealth
    this.crouchDrop = 0.62;        // m the eye drops
    this.crouchSpeed = 0.45;       // × walk speed
    this._crouchK = 0;             // 0 standing … 1 fully down (smoothed)
    this.keys = new Set();
    this.colliders = [];
    this.bounds = 2650;   // v2.1: the open world runs to ±2600 m   // v1.4: downtown reaches z = 250; v1.7: the countryside runs to z = 780

    // head-bob
    this._bobPhase = 0; this._bobWeight = 0; this._eyeY = this.position.y + this.eyeHeight;
    this._landKick = 0; this._prevGrounded = true;
    this._lean = 0; this._flinchR = 0; this._flinchP = 0; this.motionFx = true;   // v3.0.7: strafe lean, hurt flinch (Settings: Camera lean & flinch)

    camera.rotation.order = 'YXZ';
    this.#bind();
  }

  // ---------------------------------------------------------------------------------
  // Collision: every non-"NoCol" mesh of a model becomes an oriented box.
  /** v1.7: `tag` lets a streamed landmark take its colliders away again (removeColliders) */
  addColliders(root, tag = null) {
    root.updateMatrixWorld(true);
    root.traverse((o) => {
      if (!o.isMesh) return;
      for (let p = o; p; p = p.parent) if (/nocol/i.test(p.name)) return;
      let ramp = null;
      for (let p = o; p; p = p.parent) {
        const m = /^Col_ramp_(x|z)(p|n)/.exec(p.name);
        if (m) { ramp = { axis: m[1], sign: m[2] === 'p' ? 1 : -1 }; break; }
      }
      const g = o.geometry; if (!g.boundingBox) g.computeBoundingBox();
      const box = g.boundingBox.clone();
      const world = new THREE.Box3().copy(box).applyMatrix4(o.matrixWorld);
      this.colliders.push({
        box, matrix: o.matrixWorld.clone(), inverse: o.matrixWorld.clone().invert(),
        top: world.max.y, bottom: world.min.y,
        cx: (world.min.x + world.max.x) / 2, cz: (world.min.z + world.max.z) / 2,
        reach: Math.hypot(world.max.x - world.min.x, world.max.z - world.min.z) / 2 + 1,
        ramp, tag,
      });
    });
  }

  /** v1.7: drop every collider added with `tag` (door colliders carry their building's id as tag too) */
  removeColliders(tag) {
    if (tag == null) return 0;
    const before = this.colliders.length;
    this.colliders = this.colliders.filter((c) => c.tag !== tag);
    return before - this.colliders.length;
  }

  get staminaFraction() { return this.stamina / this.maxStamina; }

  /** v1.6: toggle crouch (only on the ground). Returns the new state. */
  toggleCrouch(on = !this.crouched) {
    if (on && (!this.grounded || this.movementLocked)) return this.crouched;
    this.crouched = !!on;
    return this.crouched;
  }
  /** 0..1 how far down the crouch is (for HUD / weapon sway) */
  get crouchAmount() { return this._crouchK; }

  /** v3.0.7: a blow from `side` (−1 left … +1 right of where you look), strength 0..1 – the camera rolls away and nods */
  flinch(side = 0, k = 0.5) {
    if (!this.motionFx) return;
    const s = Math.max(-1, Math.min(1, side)), a = Math.max(0, Math.min(1, k));
    this._flinchR = Math.max(-0.07, Math.min(0.07, this._flinchR + s * 0.05 * a));
    this._flinchP = Math.min(0.05, this._flinchP + 0.03 * a);
  }

  // ---------------------------------------------------------------------------------
  update(dt) {
    dt = Math.min(dt, 0.05);
    const k = this.keys;
    let fwd = (k.has('KeyW') || k.has('ArrowUp') ? 1 : 0) - (k.has('KeyS') || k.has('ArrowDown') ? 1 : 0);
    let str = (k.has('KeyD') || k.has('ArrowRight') ? 1 : 0) - (k.has('KeyA') || k.has('ArrowLeft') ? 1 : 0);
    if (this.analog && Math.hypot(this.analog.x, this.analog.y) > 0.08) { fwd = this.analog.y; str = this.analog.x; }
    const moving = this.enabled && !this.movementLocked && (fwd !== 0 || str !== 0);

    // --- sprint & stamina -----------------------------------------------------------
    const wantSprint = this.enabled && (k.has('ShiftLeft') || k.has('ShiftRight') || this.analogSprint) && fwd > 0.3;
    if (this.crouched && wantSprint && moving) this.crouched = false;      // v1.6: break into a sprint → stand up
    if (this.exhausted && this.stamina > 30) this.exhausted = false;
    this.sprinting = wantSprint && moving && this.grounded && !this.exhausted && this.stamina > 0;
    if (this.sprinting) {
      this.stamina = Math.max(0, this.stamina - this.drain * this.drainMul * dt);
      this._sinceSprint = 0;
      if (this.stamina === 0) this.exhausted = true;
    } else {
      this._sinceSprint += dt;
      if (this._sinceSprint > this.regenDelay) this.stamina = Math.min(this.maxStamina, this.stamina + this.regen * dt * (moving ? 0.6 : 1));
    }

    // --- desired velocity ---------------------------------------------------------------
    const speed = (this.sprinting ? this.sprintSpeed : this.walkSpeed * (this.exhausted ? 0.8 : 1)) * this.speedMul * (this.crouched ? this.crouchSpeed : 1);
    const sin = Math.sin(this.yaw), cos = Math.cos(this.yaw);
    let dx = -sin * fwd + cos * str, dz = -cos * fwd - sin * str;
    const len = Math.hypot(dx, dz); if (len > 1) { dx /= len; dz /= len; }   // analog keeps partial speeds
    const tx = dx * speed * (moving ? 1 : 0), tz = dz * speed * (moving ? 1 : 0);
    const a = 1 - Math.exp(-(this.grounded ? this.accel : this.accel * this.airControl) * dt);
    this.velocity.x += (tx - this.velocity.x) * a;
    this.velocity.z += (tz - this.velocity.z) * a;

    // --- integrate horizontal + resolve collisions -----------------------------------------
    const p = this.position;
    p.x += this.velocity.x * dt; p.z += this.velocity.z * dt;
    this.#collide();
    p.x = THREE.MathUtils.clamp(p.x, -this.bounds, this.bounds);
    p.z = THREE.MathUtils.clamp(p.z, -this.bounds, this.bounds);

    // --- vertical: ground = terrain or any walkable box top under us ----------------------
    const ground = this.#groundHeight();
    if (this.grounded && this.enabled && !this.movementLocked && k.has('Space')) {
      if (this.crouched) { this.crouched = false; k.delete('Space'); }   // v1.6: jump from a crouch = stand up first
      else {
        this.velocity.y = this.jumpSpeed;
        this.grounded = false;
      }
    }
    // while grounded, small drops (stairs, thresholds, downhill) snap instead of becoming a fall
    if (!this.grounded || this.velocity.y > 0 || p.y > ground + 0.35) {
      this.velocity.y -= this.gravity * dt;
      p.y += this.velocity.y * dt;
      if (p.y <= ground) {
        p.y = ground;
        if (this.velocity.y < -3) this._landKick = Math.min(0.12, -this.velocity.y * 0.012);
        this.velocity.y = 0;
        this.grounded = true;
      } else {
        this.grounded = false;
      }
    } else {
      p.y = ground;
      this.velocity.y = 0;
      this.grounded = true; // snaps up steps / follows building floors cleanly
    }

    // --- camera: smoothed eye height, head-bob, FOV kick --------------------------------
    const hSpeed = Math.hypot(this.velocity.x, this.velocity.z);
    const targetW = this.grounded ? THREE.MathUtils.clamp(hSpeed / this.walkSpeed, 0, 1.6) : 0;
    this._bobWeight += (targetW - this._bobWeight) * (1 - Math.exp(-8 * dt));
    const freq = this.sprinting ? 1.55 : 1.15;           // steps per metre-ish
    this._bobPhase += hSpeed * dt * freq * Math.PI;
    this._crouchK += ((this.crouched ? 1 : 0) - this._crouchK) * (1 - Math.exp(-10 * dt));   // v1.6
    const cq = 1 - 0.45 * this._crouchK;
    const ampY = (this.sprinting ? 0.06 : 0.035) * cq, ampX = (this.sprinting ? 0.045 : 0.025) * cq;
    const bobY = Math.abs(Math.sin(this._bobPhase)) * ampY * this._bobWeight - ampY * 0.5 * this._bobWeight;
    const bobX = Math.cos(this._bobPhase) * ampX * this._bobWeight;
    const breathe = Math.sin(performance.now() * 0.0012) * 0.006 * (1 - Math.min(1, this._bobWeight));
    this._landKick *= Math.exp(-9 * dt);

    const eyeTarget = p.y + this.eyeHeight - this.crouchDrop * this._crouchK;
    // v1.3: steps / stairs – ease the eye over height changes (slower going up a staircase so it never "pops")
    const climb = eyeTarget - this._eyeY;
    this._eyeY += climb * (1 - Math.exp(-(this.grounded ? (Math.abs(climb) > 0.04 ? 12 : 18) : 60) * dt));
    if (!this.grounded) this._eyeY = eyeTarget;

    // v3.0.7: lean a touch into a strafe (more at a sprint); a hit rolls you away from it and nods you down
    const leanT = this.motionFx && moving && this.grounded ? -str * (this.sprinting ? 0.022 : 0.012) : 0;
    this._lean += (leanT - this._lean) * (1 - Math.exp(-6 * dt));
    this._flinchR *= Math.exp(-7 * dt); this._flinchP *= Math.exp(-9 * dt);
    const cam = this.camera;
    cam.position.set(p.x + cos * bobX, this._eyeY + bobY + breathe - this._landKick, p.z - sin * bobX);
    cam.rotation.set(this.pitch - this._flinchP, this.yaw, Math.cos(this._bobPhase) * 0.006 * this._bobWeight + this._lean + this._flinchR);
    const fov = this.sprinting ? this.sprintFov : this.baseFov;
    cam.fov += (fov - cam.fov) * (1 - Math.exp(-6 * dt));
    cam.updateProjectionMatrix();
  }

  // ---------------------------------------------------------------------------------
  #collide() {
    const p = this.position, r = this.radius;
    const feet = p.y, head = p.y + this.eyeHeight + 0.1;
    for (let iter = 0; iter < 2; iter++) {
      for (const c of this.colliders) {
        if (c.ramp || c.off) continue;                     // v1.3: stairs are walked on, never pushed against (v1.4: off = open elevator door)
        if (Math.abs(p.x - c.cx) > c.reach + r || Math.abs(p.z - c.cz) > c.reach + r) continue;
        if (c.top <= feet + this.stepHeight || c.bottom >= head) continue;
        _l.set(p.x, (Math.max(feet, c.bottom) + Math.min(head, c.top)) / 2, p.z).applyMatrix4(c.inverse);
        const b = c.box;
        // local-space push (scale-free: models are not scaled)
        const ex = Math.min(_l.x - (b.min.x - r), (b.max.x + r) - _l.x);
        const ez = Math.min(_l.z - (b.min.z - r), (b.max.z + r) - _l.z);
        if (ex <= 0 || ez <= 0) continue;
        if (_l.y < b.min.y - 0.01 || _l.y > b.max.y + 0.01) continue;
        const local = new THREE.Vector3();
        if (ex < ez) local.x = (_l.x - (b.min.x + b.max.x) / 2 > 0 ? 1 : -1) * ex;
        else local.z = (_l.z - (b.min.z + b.max.z) / 2 > 0 ? 1 : -1) * ez;
        _m3.setFromMatrix4(c.matrix); local.applyMatrix3(_m3);
        p.x += local.x; p.z += local.z;
        // kill velocity into the surface
        const n = _v.set(local.x, 0, local.z); const nl = n.length();
        if (nl > 1e-6) {
          n.divideScalar(nl);
          const vn = this.velocity.x * n.x + this.velocity.z * n.z;
          if (vn < 0) { this.velocity.x -= vn * n.x; this.velocity.z -= vn * n.z; }
        }
      }
    }
  }

  #groundHeight() {
    const p = this.position;
    let g = this.heightAt(p.x, p.z);
    // v1.5.4: wider floor-seam margin (0.22m) so crossing modular floor tiles or doorway edges never dips
    const m = Math.max(0.22, this.radius * 0.68);
    for (const c of this.colliders) {
      if (c.off) continue;
      if (c.ramp) {                                        // v1.3: continuous height along the staircase
        if (Math.abs(p.x - c.cx) > c.reach || Math.abs(p.z - c.cz) > c.reach) continue;
        const h = rampHeight(c, p.x, p.z);
        if (h <= p.y + this.stepHeight && h > g) g = h;
        continue;
      }
      if (c.top <= g) continue;
      if (Math.abs(p.x - c.cx) > c.reach + m || Math.abs(p.z - c.cz) > c.reach + m) continue;
      _l.set(p.x, c.top, p.z).applyMatrix4(c.inverse);
      const b = c.box;
      const insideXZ = _l.x > b.min.x - m && _l.x < b.max.x + m && _l.z > b.min.z - m && _l.z < b.max.z + m;
      if (!insideXZ) continue;

      // Normal step-up check + anti-sink recovery if feet slightly dipped inside a thin floor slab
      const withinStep = c.top <= p.y + this.stepHeight;
      const embeddedInFloor = (p.y >= c.bottom - 0.15) && (c.top <= p.y + 0.75);
      if (withinStep || embeddedInFloor) {
        g = c.top;
      }
    }
    return g;
  }

  #bind() {
    // browsers refuse a re-lock for ~1 s after Esc; swallow that rejection
    const lock = () => {
      if (this.touchMode) { this.enabled = true; this.onLockChange?.(true); return; }   // Phase 4: touch has no pointer lock
      try { this.dom.requestPointerLock?.()?.catch?.(() => {}); } catch (e) { /* ignore */ }
    };
    this.requestLock = lock;
    this.releaseLock = () => {
      if (this.touchMode) { this.enabled = false; this.keys.clear(); this.analog = null; this.onLockChange?.(false); return; }
      document.exitPointerLock?.();
    };
    document.addEventListener('pointerlockchange', () => {
      if (this.touchMode) return;
      const was = this.enabled;
      this.enabled = document.pointerLockElement === this.dom;
      if (this.enabled && !was) this._lockT = performance.now();   // v2.6.2.1: re-lock after a menu – drop the first stray mouse deltas
      if (!this.enabled) this.keys.clear();
      this.onLockChange?.(this.enabled);
    });
    document.addEventListener('mousemove', (e) => {
      if (!this.enabled) return;
      if (performance.now() - (this._lockT ?? -1e9) < 50) return;   // v2.6.2.1: ignore the jump some browsers report right after pointer lock
      const mx = THREE.MathUtils.clamp(e.movementX, -120, 120), my = THREE.MathUtils.clamp(e.movementY, -120, 120);   // v2.6.2.1: clamp single-event spikes
      this.yaw -= mx * this.sensitivity;
      this.pitch -= my * this.sensitivity * (this.invertY ? -1 : 1);   // Phase 8: Invert Y setting
      this.pitch = THREE.MathUtils.clamp(this.pitch, -1.53, 1.53);
    });
    window.addEventListener('keydown', (e) => {
      if (!this.enabled) return;
      this.keys.add(e.code);
      if (['Space', 'ArrowUp', 'ArrowDown', 'ArrowLeft', 'ArrowRight'].includes(e.code)) e.preventDefault();
    });
    window.addEventListener('keyup', (e) => this.keys.delete(e.code));
    window.addEventListener('blur', () => this.keys.clear());
  }
}
