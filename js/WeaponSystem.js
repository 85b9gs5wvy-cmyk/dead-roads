// WeaponSystem.js – first-person crowbar viewmodel: walk/look sway, keyframed melee swing,
// stamina cost, ray + cone hit detection, hit-stop, screen shake, blood / spark particles.
import * as THREE from 'three';

const ease = {
  out: (t) => 1 - (1 - t) ** 3,
  inOut: (t) => (t < 0.5 ? 4 * t * t * t : 1 - (-2 * t + 2) ** 3 / 2),
  in: (t) => t * t * t,
};

// swing keyframes: offsets from the rest pose (metres / radians in camera space)
const POSES = {
  rest:   { p: [0, 0, 0],            r: [0, 0, 0] },
  windup: { p: [0.10, 0.16, 0.10],   r: [0.55, -0.35, -0.95] },
  strike: { p: [-0.30, -0.12, -0.18], r: [-1.25, 0.65, 0.95] },
};
const PHASES = [            // [from, to, duration, easing]
  ['rest', 'windup', 0.15, ease.out],
  ['windup', 'strike', 0.12, ease.in],
  ['strike', 'rest', 0.36, ease.inOut],
];

export class WeaponSystem {
  /**
   * @param {object} o
   * @param {THREE.PerspectiveCamera} o.camera   must be added to the scene
   * @param {ModelLoader} o.loader
   * @param {FirstPersonController} o.controller
   * @param {GameState} o.game
   * @param {Particles} o.particles
   * @param {ZombieManager} o.zombies
   * @param {THREE.Object3D[]} o.world          props that produce sparks when struck
   */
  constructor({ camera, loader, controller, game, particles, zombies, world = [] }) {
    Object.assign(this, { camera, loader, controller, game, particles, zombies, world });
    this.staminaCost = 14;
    this.damage = 34;
    this.range = 2.2;
    this.busy = () => false;            // ScavengeSystem hooks this to block swings while searching
    // Phase 3
    this.damageMul = 1;                 // traits + Workshop level (set by BaseManager/CommunityManager)
    this.wearPerHit = 1.6;              // durability lost per zombie hit (Mechanic halves it)
    this.onSwing = null; this.onHitZombie = null; this.onHitWorld = null;   // audio hooks

    this.root = new THREE.Group();      // follows camera
    this.sway = new THREE.Group();      // look / walk sway
    this.swing = new THREE.Group();     // swing animation (hand pivot)
    this.root.add(this.sway); this.sway.add(this.swing);
    this.root.position.set(0.28, -0.30, -0.42);
    camera.add(this.root);

    this.state = null; this.phase = 0; this.phaseT = 0; this.didHit = false; this.tired = false;
    this.hitStop = 0; this.shakeAmp = 0; this.shakeT = 0;
    this._prevYaw = controller.yaw; this._prevPitch = controller.pitch;
    this._swayV = new THREE.Vector2(); this._sprintBlend = 0;
    this._ray = new THREE.Raycaster();
    this._tmp = new THREE.Vector3(); this._dir = new THREE.Vector3(); this._org = new THREE.Vector3();

    document.addEventListener('mousedown', (e) => {
      if (e.button === 0 && controller.enabled) this.trySwing();
    });
  }

  async init() {
    const { scene } = await this.loader.load('./models/crowbar.glb');
    scene.traverse((o) => {
      if (!o.isMesh) return;
      o.castShadow = false; o.receiveShadow = true;
      o.frustumCulled = false;
      o.renderOrder = 10;
    });
    // bar runs along +Y with the claw toward +Z: tilt it forward, hook pointing away/down
    scene.rotation.set(-0.95, Math.PI, 0.28);
    scene.position.set(0, -0.02, 0);
    this.model = scene;
    this.swing.add(scene);
  }

  get swinging() { return this.state !== null; }

  addShake(amount) { this.shakeAmp = Math.min(1.2, this.shakeAmp + amount); }

  trySwing() {
    if (this.swinging || this.game.dead || this.busy()) return false;
    const c = this.controller;
    this.tired = c.stamina < this.staminaCost;
    c.stamina = Math.max(0, c.stamina - this.staminaCost);
    c._sinceSprint = 0;                 // delay regen like sprinting does
    if (c.stamina <= 0) c.exhausted = true;
    this.state = 'swing'; this.phase = 0; this.phaseT = 0; this.didHit = false;
    this.onSwing?.();
    return true;
  }

  // -----------------------------------------------------------------------------------
  update(dt) {
    const c = this.controller;
    // --- swing animation ------------------------------------------------------------
    let pose = POSES.rest;
    let P = [0, 0, 0], R = [0, 0, 0];
    if (this.state) {
      const slow = this.tired ? 1.6 : 1;
      const [from, to, dur, fn] = PHASES[this.phase];
      this.phaseT += dt / (dur * slow);
      const t = fn(Math.min(1, this.phaseT));
      const a = POSES[from], b = POSES[to];
      for (let i = 0; i < 3; i++) { P[i] = a.p[i] + (b.p[i] - a.p[i]) * t; R[i] = a.r[i] + (b.r[i] - a.r[i]) * t; }
      if (this.phase === 1 && this.phaseT >= 0.55 && !this.didHit) { this.didHit = true; this.#resolveHit(); }
      if (this.phaseT >= 1) { this.phase++; this.phaseT = 0; if (this.phase >= PHASES.length) this.state = null; }
    } else { P = pose.p.slice(); R = pose.r.slice(); }
    this.swing.position.set(P[0], P[1], P[2]);
    this.swing.rotation.set(R[0], R[1], R[2]);

    // --- sway: lag behind mouse look, bob with footsteps, drop while sprinting -------------
    let dyaw = c.yaw - this._prevYaw; const dpitch = c.pitch - this._prevPitch;
    if (dyaw > Math.PI) dyaw -= Math.PI * 2; else if (dyaw < -Math.PI) dyaw += Math.PI * 2;
    this._prevYaw = c.yaw; this._prevPitch = c.pitch;
    const k = 1 - Math.exp(-10 * dt);
    this._swayV.x += (THREE.MathUtils.clamp(dyaw * 2.2, -0.08, 0.08) - this._swayV.x) * k;
    this._swayV.y += (THREE.MathUtils.clamp(dpitch * 2.2, -0.08, 0.08) - this._swayV.y) * k;
    this._sprintBlend += ((c.sprinting && !this.state ? 1 : 0) - this._sprintBlend) * (1 - Math.exp(-8 * dt));
    const ph = c._bobPhase ?? 0, w = c._bobWeight ?? 0;
    const bobX = Math.cos(ph) * 0.014 * w, bobY = -Math.abs(Math.sin(ph)) * 0.016 * w;
    const breathe = Math.sin(performance.now() * 0.0016) * 0.004;
    this.sway.position.set(this._swayV.x * 0.6 + bobX, -this._swayV.y * 0.6 + bobY + breathe - 0.06 * this._sprintBlend, 0.03 * this._sprintBlend);
    this.sway.rotation.set(this._swayV.y * 1.5 + 0.45 * this._sprintBlend, this._swayV.x * 1.5, this._swayV.x * 2.0 + bobX * 4 - 0.3 * this._sprintBlend);

    // --- screen shake (applied on top of the controller's camera transform) -------------
    if (this.shakeAmp > 0.001) {
      this.shakeT += dt * 38;
      const a = this.shakeAmp * this.shakeAmp;
      this.camera.rotation.x += (Math.sin(this.shakeT * 1.1) * 0.012) * a;
      this.camera.rotation.y += (Math.sin(this.shakeT * 0.9 + 1.3) * 0.010) * a;
      this.camera.rotation.z += (Math.sin(this.shakeT * 1.3 + 2.1) * 0.016) * a;
      this.camera.position.y += Math.sin(this.shakeT * 1.7) * 0.012 * a;
      this.shakeAmp *= Math.exp(-7 * dt);
    }
    this.hitStop = Math.max(0, this.hitStop - dt);
  }

  /** time multiplier for the rest of the world (hit-stop freeze frames) */
  get timeScale() { return this.hitStop > 0 ? 0.04 : 1; }

  // -----------------------------------------------------------------------------------
  #resolveHit() {
    const cam = this.camera;
    cam.getWorldPosition(this._org);
    cam.getWorldDirection(this._dir);
    const durability = this.game.weaponDurability ?? 100;
    const dmgMul = (this.tired ? 0.6 : 1) * this.damageMul * (durability <= 0 ? 0.5 : 1);
    this._ray.set(this._org, this._dir); this._ray.far = this.range;

    // 1) precise ray against zombie body parts and world props
    const zHits = this._ray.intersectObjects(this.zombies.hitMeshes(), false);
    const wHits = this.world.length ? this._ray.intersectObjects(this.world, true) : [];
    const zh = zHits[0], wh = wHits[0];
    if (zh && (!wh || zh.distance <= wh.distance + 0.05)) {
      const z = this.zombies.zombieFromObject(zh.object);
      const head = !!zh.object.userData.isHead;
      if (z) return this.#hitZombie(z, zh.point, head, dmgMul);
    }
    // 2) generous melee cone (forgiving aim)
    const cone = this.zombies.findInCone(this._org, this._dir, this.range, Math.cos(THREE.MathUtils.degToRad(38)));
    if (cone && (!wh || cone.dist <= wh.distance + 0.2)) return this.#hitZombie(cone.zombie, cone.point, false, dmgMul);
    // 3) struck the environment
    if (wh) {
      const n = wh.face ? wh.face.normal.clone().transformDirection(wh.object.matrixWorld) : this._dir.clone().negate();
      this.particles.sparkBurst(wh.point, n, 18);
      this.hitStop = 0.035; this.addShake(0.35);
      this.game.emitNoise(wh.point, 11, { loudness: 0.35, source: 'impact' });
      this.onHitWorld?.();
    }
  }

  #hitZombie(z, point, head, mul) {
    const dmg = this.damage * (head ? 2 : 1) * mul;
    const flat = this._tmp.copy(this._dir); flat.y = 0; flat.normalize();
    this.zombies.damage(z, dmg, point, flat, head);
    this.particles.bloodBurst(point, flat, head ? 40 : 26);
    this.hitStop = head ? 0.09 : 0.065;
    this.addShake(head ? 0.75 : 0.55);
    this.game.emitNoise(point, 7, { loudness: 0.25, source: 'melee' });
    if (this.game.weaponDurability !== undefined) this.game.weaponDurability = Math.max(0, this.game.weaponDurability - this.wearPerHit);
    this.onHitZombie?.(z, head);
  }
}
