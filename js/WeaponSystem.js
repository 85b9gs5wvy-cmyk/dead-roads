// WeaponSystem.js – first-person viewmodels: crowbar (melee), from Phase 5 a 9mm pistol, from Phase 7 a pump shotgun.
//   1 / 2 / 3 switch weapons · LMB swing / fire · RMB aim down sights · R reload
// Shotgun: 9-pellet blast with falloff, pump between shots, loads one shell at a time (3 Ammo per shell).
// extraTargets (Phase 7): { meshes(), hitObject(obj, amount, point, dir) } – lets every weapon hurt Plague Hearts.
// Crowbar: keyframed swing, stamina cost, ray + cone hits, hit-stop, shake, blood/sparks.
// Pistol : hitscan with spread, muzzle-flash PointLight, recoil, brass, Ammo stockpile, huge NoiseEvent.
import * as THREE from 'three';
import { ARSENAL, ARSENAL_IDS, rollArsenal } from './Arsenal.js';   // v2.1
import { skinGun } from './GunSkins.js';   // v2.3: shared gun textures
import { wearPerShot, jamChance, dawnClean } from './TripCosts.js';   // v3.0.5: wear & jams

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
    this.takedownTarget = null;         // v1.6: set every frame by main.js while crouched behind an unaware zombie
    this.onTakedown = null;             // v1.6: (zombie) => void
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

    // ---- Phase 5: firearm state ----------------------------------------------------------
    this.current = 'crowbar';
    this.magSize = 12; this.mag = 12;
    this.wear = {}; this.jammed = null; this.clearT = 0;   // v3.0.5: gun condition (id → 0..100, missing = 100), the jammed gun, jam-clearing timer
    this.aiming = false; this.aimBlend = 0;
    this.reloadT = 0; this.switchT = 0; this.nextWeapon = null; this.fireCd = 0; this.recoil = 0;
    this.gunDamage = 45; this.headDamage = 150; this.gunNoise = 65;
    this.gun = new THREE.Group(); this.gun.visible = false; this.sway.add(this.gun);
    this.flash = new THREE.PointLight(0xffc27a, 0, 16, 2); this.flashT = 0;
    camera.add(this.flash);
    this.baseFov = controller.baseFov; this.baseSens = controller.sensitivity;
    this.onShot = null; this.onDry = null; this.onReload = null; this.onSwap = null; this.toast = null;
    // ---- Phase 7: pump shotgun -------------------------------------------------------------
    this.shellSize = 6; this.shells = 6; this.shellCost = 3;          // Ammo per shell
    this.pumpT = 0; this.shellLoadT = 0; this.loadingShells = false;
    this.pellets = 9; this.pelletDamage = 24; this.pelletHead = 70; this.shotgunNoise = 85;
    this.sg = new THREE.Group(); this.sg.visible = false; this.sway.add(this.sg);
    this.extraTargets = null;
    this.onPump = null; this.onShellIn = null;
    // ---- v2.1: the 29-gun arsenal (slot 'arm'): one equipped at a time, models loaded on first use and kept ----------
    this.owned = new Set(); this.armId = null; this.armMags = {}; this.armModels = new Map();
    this.arm = new THREE.Group(); this.arm.visible = false; this.sway.add(this.arm);
    this.trigger = false; this.spin = 0; this.armReloadT = 0; this.armLoading = false;
    this.onArmShot = null;   // (def, hitPoint) – audio

    // v2.6 (Step 6, iPhone input bleed): iOS Safari follows every tap with SYNTHETIC mousedown / mouseup / click events
    // ~300 ms later – even when the button's pointerdown was preventDefault()ed – and they land on whatever is under the
    // finger. Tapping Use / Search / Enter / Exit / Gas / a menu button therefore fired (or swung) through this listener.
    // Touch input reaches the weapon only through the Attack button; the mouse path now ignores touch-mode games, any
    // mouse event that follows a touch within 900 ms, clicks on UI elements, and anything inside the input guard window.
    this.inputGuardUntil = 0;           // primary() is ignored until then (UI taps, modal close, vehicle enter / exit)
    this.blocked = null;                // () => true while the weapon must stay quiet (driving, a modal open) – main.js
    this._touchT = -1e9;
    if (typeof document !== 'undefined') document.addEventListener('touchstart', () => { this._touchT = performance.now(); }, { capture: true, passive: true });
    document.addEventListener('mousedown', (e) => {
      if (!controller.enabled) return;
      if (e.button === 0 && !this.mouseOk(e)) return;
      if (e.button === 0) { this.trigger = true; this.primary(); }
      if (e.button === 2 && this.isGun) this.aiming = true;
    });
    document.addEventListener('mouseup', (e) => { if (e.button === 2) this.aiming = false; if (e.button === 0) this.trigger = false; });
    document.addEventListener('contextmenu', (e) => { if (controller.enabled || controller.touchMode) e.preventDefault(); });
    window.addEventListener('keydown', (e) => {
      if (!controller.enabled) return;
      if (e.code === 'Digit1') this.switchTo('crowbar');
      if (e.code === 'Digit2') this.switchTo('pistol');
      if (e.code === 'Digit3') { if (!this.switchTo('shotgun') && !this.hasShotgun && this.shotgunModel) this.toast?.('No shotgun yet — search premium crates at the gas station'); }
      if (e.code === 'KeyR' && !this.busy()) this.reload();
      if (e.code === 'Digit4') { if (!this.equipArm(this.armId ?? [...this.owned][0])) this.toast?.(this.owned.size ? 'Can\'t switch right now' : 'No arsenal weapons yet — search premium crates and police armouries'); }
      if (e.code === 'KeyQ' || e.code === 'Digit5') this.cycleArm(e.shiftKey ? -1 : 1);
    });
  }

  async init() {
    const { scene } = await this.loader.load('./models/crowbar.glb');
    skinGun(scene, this.loader);   // v2.3d: the starting three share the arsenal's textures (they used to rely on embedded maps that phones drop)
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

    // Phase 5: 9mm (optional – the game still runs if the file is missing)
    try {
      const { scene: pistol } = await this.loader.load('./models/pistol_9mm.glb');
      skinGun(pistol, this.loader);
      pistol.traverse((o) => { if (o.isMesh) { o.castShadow = false; o.receiveShadow = true; o.frustumCulled = false; o.renderOrder = 10; } });
      this.pistol = pistol; this.slide = pistol.getObjectByName('Slide');
      this.gun.add(pistol);
      // muzzle flash sprite at the barrel
      const c = document.createElement('canvas'); c.width = c.height = 64; const x = c.getContext('2d');
      const g = x.createRadialGradient(32, 32, 0, 32, 32, 32); g.addColorStop(0, 'rgba(255,250,220,1)'); g.addColorStop(0.25, 'rgba(255,190,90,.9)'); g.addColorStop(1, 'rgba(255,120,30,0)');
      x.fillStyle = g; x.beginPath();
      for (let k = 0; k < 10; k++) { const a = (k / 10) * Math.PI * 2, r = k % 2 ? 12 : 32; x.lineTo(32 + Math.cos(a) * r, 32 + Math.sin(a) * r); }
      x.fill();
      const tex = new THREE.CanvasTexture(c); tex.colorSpace = THREE.SRGBColorSpace;
      this.flashSprite = new THREE.Mesh(new THREE.PlaneGeometry(0.16, 0.16), new THREE.MeshBasicMaterial({ map: tex, transparent: true, depthWrite: false, blending: THREE.AdditiveBlending, color: new THREE.Color(3, 2.2, 1.4) }));
      this.flashSprite.position.set(0, 0.062, -0.21); this.flashSprite.visible = false; this.flashSprite.renderOrder = 11;
      pistol.add(this.flashSprite);
    } catch (e) { console.warn('pistol_9mm.glb not found – pistol disabled', e); }

    // Phase 7: pump shotgun (optional)
    try {
      const { scene: sg } = await this.loader.load('./models/shotgun_pump.glb');
      skinGun(sg, this.loader);
      sg.traverse((o) => { if (o.isMesh) { o.castShadow = false; o.receiveShadow = true; o.frustumCulled = false; o.renderOrder = 10; } });
      this.shotgunModel = sg; this.pumpNode = sg.getObjectByName('Pump');
      this.sg.add(sg);
      if (this.flashSprite) {
        this.sgFlash = new THREE.Mesh(this.flashSprite.geometry, this.flashSprite.material); this.sgFlash.scale.setScalar(2.2);
        this.sgFlash.position.set(0, 0.058, -0.68); this.sgFlash.visible = false; this.sgFlash.renderOrder = 11; sg.add(this.sgFlash);
      }
    } catch (e) { console.warn('shotgun_pump.glb not found – shotgun disabled', e); }
  }

  // ---- Phase 7 ---------------------------------------------------------------------------
  get hasShotgun() { return !!this.shotgunModel && !!this.game.inventory?.shotgun; }
  get isGun() { return this.current === 'pistol' || this.current === 'shotgun' || this.current === 'arm'; }
  get armDef() { return this.armId ? ARSENAL[this.armId] : null; }
  /** shells you could still load from the stockpile */
  get shellReserve() { return this.game.cheats?.infAmmo ? Infinity : Math.floor((this.game.resources.ammo ?? 0) / this.shellCost); }

  /** ray hit against Plague Hearts etc. that is nearer than `limit` */
  #extraHit(limit = Infinity) {
    const meshes = this.extraTargets?.meshes?.() ?? [];
    if (!meshes.length) return null;
    const h = this._ray.intersectObjects(meshes, false)[0];
    return h && h.distance < limit ? h : null;
  }

  fireShotgun() {
    if (this.current !== 'shotgun' || this.game.dead || this.busy() || this.switchT > 0 || this.fireCd > 0 || this.pumpT > 0) return false;
    if (this.shells <= 0) { this.onDry?.(); this.fireCd = 0.3; if (this.shellReserve > 0) this.reload(); else this.toast?.('No shells — each shell takes 3 Ammo'); return false; }
    if (this.#jam('shotgun', 'shotgun')) return false;   // v3.0.5
    this.loadingShells = false; this.shellLoadT = 0;                          // firing interrupts loading
    if (!this.game.cheats?.infAmmo) this.shells--;
    this.fireCd = 0.2; this.pumpT = 0.75;
    const cam = this.camera;
    cam.getWorldPosition(this._org);
    const fwd = new THREE.Vector3(); cam.getWorldDirection(fwd);
    const right = new THREE.Vector3(1, 0, 0).applyQuaternion(cam.quaternion), up = new THREE.Vector3(0, 1, 0).applyQuaternion(cam.quaternion);
    const spread = THREE.MathUtils.lerp(0.085, 0.055, this.aimBlend) * (this.spreadMul ?? 1);   // v2.9: × Shooting
    const zmeshes = this.zombies.hitMeshes();
    const perZombie = new Map(); let firstHit = null, extraDmg = 0;
    for (let i = 0; i < this.pellets; i++) {
      const a = Math.random() * Math.PI * 2, r = Math.sqrt(Math.random()) * spread;
      this._dir.copy(fwd).addScaledVector(right, Math.cos(a) * r).addScaledVector(up, Math.sin(a) * r).normalize();
      this._ray.set(this._org, this._dir); this._ray.far = 36;
      const zh = this._ray.intersectObjects(zmeshes, false)[0];
      const wh = this.world.length ? this._ray.intersectObjects(this.world, true)[0] : null;
      const xh = this.#extraHit(Math.min(zh?.distance ?? Infinity, wh?.distance ?? Infinity));
      const fall = (d) => THREE.MathUtils.clamp(1 - (d - 10) / 24, 0.25, 1);
      if (xh) {
        const flat = new THREE.Vector3(this._dir.x, 0, this._dir.z).normalize();
        const dmg = this.pelletDamage * fall(xh.distance);
        if (this.extraTargets.hitObject(xh.object, dmg, xh.point, flat, 'shotgun')) { extraDmg += dmg; firstHit ??= xh.point; continue; }
      }
      if (zh && (!wh || zh.distance <= wh.distance)) {
        const z = this.zombies.zombieFromObject(zh.object); if (!z) continue;
        const head = !!zh.object.userData.isHead;
        const e = perZombie.get(z) ?? { dmg: 0, head: false, point: zh.point, n: 0 };
        e.dmg += (head ? this.pelletHead : this.pelletDamage) * fall(zh.distance); e.head ||= head; e.n++;
        perZombie.set(z, e); firstHit ??= zh.point;
      } else if (wh && i % 3 === 0) {
        const n = wh.face ? wh.face.normal.clone().transformDirection(wh.object.matrixWorld) : this._dir.clone().negate();
        this.particles.sparkBurst(wh.point, n, 5); firstHit ??= wh.point;
      }
    }
    const flat = new THREE.Vector3(fwd.x, 0, fwd.z).normalize();
    for (const [z, e] of perZombie) {
      const res = this.zombies.damage(z, e.dmg, e.point, flat.clone().multiplyScalar(1 + e.n * 0.15), e.head, null, 'buckshot');
      if (res !== 'armor') this.particles.bloodBurst(e.point, flat, 14 + e.n * 4);   // v1.5: riot armour → sparks instead
      this.onHitZombie?.(z, e.head);
    }
    if (perZombie.size || extraDmg) this.hitStop = Math.max(this.hitStop, 0.06);
    this.game.emitNoise(this.controller.position, this.shotgunNoise, { loudness: 1, source: 'gunshot' });
    this.#kickCamera(THREE.MathUtils.lerp(0.065, 0.045, this.aimBlend), 0.4);   // v2.3e: was 0.11 / 0.075, never recovered
    this.recoil = 1.4; this.flashT = 0.07; this.addShake(0.34);
    if (this.sgFlash) { this.sgFlash.visible = true; this.sgFlash.rotation.z = Math.random() * 6.28; }
    this.onShot?.(firstHit, 'shotgun');
    this.onPump?.();
    return true;
  }

  // ---- Phase 5: weapons ------------------------------------------------------------------
  get hasPistol() { return !!this.pistol; }

  /** v2.6: a real mouse click aimed at the game (not a synthetic one after a tap, not a click on HUD / menu UI) */
  mouseOk(e) {
    if (this.controller.touchMode) return false;
    if (performance.now() - this._touchT < 900) return false;
    if (e?.sourceCapabilities?.firesTouchEvents) return false;
    if (typeof document !== 'undefined' && !document.pointerLockElement) {
      const t = e?.target; if (t && t.tagName && t.tagName !== 'CANVAS' && t !== document.body && t !== document.documentElement) return false;
    }
    return true;
  }
  /** v2.6: ignore primary() for `ms` (a UI tap just happened) and let go of the trigger */
  guard(ms = 350) { this.inputGuardUntil = Math.max(this.inputGuardUntil, performance.now() + ms); this.trigger = false; }
  get guarded() { return performance.now() < this.inputGuardUntil || !!this.blocked?.(); }
  /** LMB / Attack button: swing or fire depending on the weapon in hand */
  primary() { if (this.guarded) { this.trigger = false; return false; } return this.current === 'pistol' ? this.fire() : this.current === 'shotgun' ? this.fireShotgun() : this.current === 'arm' ? this.fireArm() : this.trySwing(); }

  switchTo(name) {
    if (name === this.current || this.switchT > 0 || this.swinging || this.reloadT > 0 || this.armReloadT > 0) return false;
    if (name === 'arm' && !this.armId) return false;
    if (name === 'pistol' && !this.hasPistol) return false;
    if (name === 'shotgun' && !this.hasShotgun) return false;
    this.loadingShells = false;
    this.nextWeapon = name; this.switchT = 0.4; this.aiming = false;
    this.onSwap?.(name);
    return true;
  }
  /** Swap button: crowbar → pistol → shotgun (whatever you have) */
  toggleWeapon() {   // v2.1: … → every arsenal gun you own, in arsenal order
    const list = ['crowbar', ...(this.hasPistol ? ['pistol'] : []), ...(this.hasShotgun ? ['shotgun'] : []), ...ARSENAL_IDS.filter((id) => this.owned.has(id)).map((id) => `arm:${id}`)];
    const cur = this.current === 'arm' ? `arm:${this.armId}` : this.current;
    const next = list[(list.indexOf(cur) + 1) % list.length];
    return next.startsWith('arm:') ? this.equipArm(next.slice(4)) : this.switchTo(next);
  }

  // ---- v2.1 arsenal ------------------------------------------------------------------------
  /** give a weapon (loot / cheat). Returns true if it is new. */
  grantArm(id, { equip = false } = {}) {
    const d = ARSENAL[id]; if (!d) return false;
    const fresh = !this.owned.has(id); this.owned.add(id);
    if (fresh) { this.armMags[id] = d.mag; this.#armModel(id); }
    if (equip) this.equipArm(id);
    return fresh;
  }
  unlockAll() { let n = 0; for (const id of ARSENAL_IDS) if (this.grantArm(id)) n++; return n; }
  /** a crate roll: maybe a new gun (boost > 0 = police armoury / military odds) */
  lootRoll(opts = {}) { const d = rollArsenal(this.owned, { allow: this.lootAllow?.(opts) ?? null, ...opts }); if (d) this.grantArm(d.id); return d; }   // v2.4: ContractSystem sets lootAllow (gun tiers)
  equipArm(id) {
    if (!id || !this.owned.has(id)) return false;
    if (this.current === 'arm' && this.armId === id) return false;
    if (this.switchT > 0 || this.swinging || this.reloadT > 0 || this.armReloadT > 0) return false;
    this.armId = id; this.loadingShells = false; this.armLoading = false;
    this.nextWeapon = 'arm'; this.switchT = 0.4; this.aiming = false; this.spin = 0;
    this.#armModel(id).then(() => this.#showArm());
    this.onSwap?.('arm');
    return true;
  }
  cycleArm(dir = 1) {
    const list = ARSENAL_IDS.filter((id) => this.owned.has(id)); if (!list.length) return false;
    const i = list.indexOf(this.armId);
    return this.equipArm(list[(i + dir + list.length) % list.length]);
  }
  /** load + normalise a viewmodel: barrel along −Z, rear at the origin, top of the receiver at y 0 */
  #armModel(id) {
    if (this.armModels.has(id)) return this.armModels.get(id).ready;
    const e = { model: null, flash: null, ready: null };
    e.ready = this.loader.load(ARSENAL[id].model).then(({ scene }) => {
      skinGun(scene, this.loader);   // v2.3: steel / polymer / Cerakote / walnut / chrome textures, shared by every gun
      scene.traverse((o) => { if (o.isMesh) { o.castShadow = false; o.receiveShadow = true; o.frustumCulled = false; o.renderOrder = 10; } });
      const box = new THREE.Box3().setFromObject(scene), d = ARSENAL[id];
      const holder = new THREE.Group(); holder.name = `Arm_${id}`; holder.add(scene);
      scene.position.set(-(box.min.x + box.max.x) / 2, -box.max.y + 0.012, -box.max.z);   // rear end at z 0, receiver top just under the eye line
      e.len = box.max.z - box.min.z; e.top = box.max.y; e.muzzle = new THREE.Vector3(0, d.muzzleY - box.max.y + 0.012, -e.len);
      if (this.flashSprite) {
        const f = new THREE.Mesh(this.flashSprite.geometry, this.flashSprite.material); f.visible = false; f.renderOrder = 11;
        f.scale.setScalar(d.cls === 'shotgun' || d.cls === 'sniper' || d.cls === 'lmg' ? 2.2 : d.suppressed ? 0.5 : 1.3); f.position.copy(e.muzzle); holder.add(f); e.flash = f;
      }
      e.model = holder;
    }).catch((err) => { console.warn(`${id}.glb missing`, err); });
    this.armModels.set(id, e);
    return e.ready;
  }
  #showArm() {
    for (const [id, e] of this.armModels) if (e.model) { if (id === this.armId) { if (e.model.parent !== this.arm) this.arm.add(e.model); e.model.visible = true; } else e.model.visible = false; }
  }
  get armReserve() { const d = this.armDef; return !d ? 0 : this.game.cheats?.infAmmo ? Infinity : Math.floor((this.game.resources.ammo ?? 0) / d.cost); }

  fireArm() {
    const d = this.armDef;
    if (this.current !== 'arm' || !d || this.game.dead || this.busy() || this.switchT > 0 || this.fireCd > 0) return false;
    if (this.armReloadT > 0 && !d.shellByShell) return false;
    if (d.spinUp && this.spin < d.spinUp) return false;                       // the minigun has to wind up first
    const mag = this.armMags[d.id] ?? 0;
    if (mag <= 0) { this.onDry?.(); this.fireCd = 0.3; this.trigger = false; if (this.armReserve > 0) this.reload(); else this.toast?.(`No ammo — ${d.name} takes ${d.cost} Ammo a round`); return false; }
    if (this.#jam(d.id, d.cls)) { this.trigger = false; return false; }   // v3.0.5
    this.armLoading = false; this.armReloadT = 0;
    if (!this.game.cheats?.infAmmo) this.armMags[d.id] = mag - 1;
    this.fireCd = d.cd;
    const cam = this.camera; cam.getWorldPosition(this._org);
    const fwd = new THREE.Vector3(); cam.getWorldDirection(fwd);
    const right = new THREE.Vector3(1, 0, 0).applyQuaternion(cam.quaternion), up = new THREE.Vector3(0, 1, 0).applyQuaternion(cam.quaternion);
    const moving = Math.hypot(this.controller.velocity.x, this.controller.velocity.z) > 0.5;
    const spread = (THREE.MathUtils.lerp(d.hip, d.ads, this.aimBlend) + (moving && d.pellets === 1 ? d.hip * 0.4 : 0)) * (this.spreadMul ?? 1);   // v2.9: × Shooting
    const zmeshes = this.zombies.hitMeshes();
    const per = new Map(); let firstHit = null;
    const fall = (dist) => d.pellets > 1 ? THREE.MathUtils.clamp(1 - (dist - 10) / 24, 0.25, 1) : THREE.MathUtils.clamp(1.15 - dist / d.range, 0.5, 1);
    for (let i = 0; i < d.pellets; i++) {
      const a = Math.random() * Math.PI * 2, r = Math.sqrt(Math.random()) * spread;
      this._dir.copy(fwd).addScaledVector(right, Math.cos(a) * r).addScaledVector(up, Math.sin(a) * r).normalize();
      this._ray.set(this._org, this._dir); this._ray.far = d.range;
      const zhs = this._ray.intersectObjects(zmeshes, false);
      const wh = this.world.length ? this._ray.intersectObjects(this.world, true)[0] : null;
      const wall = wh?.distance ?? Infinity;
      const xh = this.#extraHit(Math.min(zhs[0]?.distance ?? Infinity, wall));
      const flat = new THREE.Vector3(this._dir.x, 0, this._dir.z).normalize();
      if (xh && this.extraTargets.hitObject(xh.object, d.dmg * fall(xh.distance), xh.point, flat, d.pellets > 1 ? 'shotgun' : 'pistol')) { firstHit ??= xh.point; continue; }
      let pierced = 0; const seen = new Set();
      for (const zh of zhs) {                                                 // snipers punch through up to `pierce` zombies
        if (zh.distance > wall) break;
        const z = this.zombies.zombieFromObject(zh.object); if (!z || seen.has(z)) continue; seen.add(z);
        const head = !!zh.object.userData.isHead;
        const e = per.get(z) ?? { dmg: 0, head: false, point: zh.point, n: 0 };
        e.dmg += (head ? d.head : d.dmg) * fall(zh.distance) * this.damageMul; e.head ||= head; e.n++; per.set(z, e); firstHit ??= zh.point;
        if (++pierced >= (d.pierce ?? 1)) break;
      }
      if (!pierced && wh && (d.pellets === 1 || i % 3 === 0)) {
        const n = wh.face ? wh.face.normal.clone().transformDirection(wh.object.matrixWorld) : this._dir.clone().negate();
        this.particles.sparkBurst(wh.point, n, d.pellets > 1 ? 5 : 9); firstHit ??= wh.point;
      }
    }
    const flat = new THREE.Vector3(fwd.x, 0, fwd.z).normalize();
    for (const [z, e] of per) {
      const res = this.zombies.damage(z, e.dmg, e.point, flat.clone().multiplyScalar(1 + e.n * 0.1 + (d.cls === 'sniper' ? 1.2 : 0)), e.head, null, d.pellets > 1 ? 'buckshot' : 'bullet');
      if (res !== 'armor') this.particles.bloodBurst(e.point, flat, (e.head ? 26 : 14) + e.n * 3);
      this.onHitZombie?.(z, e.head);
    }
    if (per.size) this.hitStop = Math.max(this.hitStop, d.cls === 'sniper' ? 0.07 : 0.02);
    this.game.emitNoise(this.controller.position, d.noise, { loudness: d.suppressed ? 0.25 : 1, source: d.suppressed ? 'suppressed' : 'gunshot' });
    // v2.3e: recoil tamed – ~55 % of the old kick (full-autos 40 %), most of it returns once you stop shooting,
    // and the screen shake / viewmodel jolt no longer stack up into a blur on automatic fire
    const kick = THREE.MathUtils.lerp(d.kick, d.kick * 0.6, this.aimBlend) * (d.auto ? 0.4 : 0.55);
    this.#kickCamera(kick, d.auto ? 0.35 : 0.45);
    this.recoil = Math.min(d.auto ? 1.2 : 1.6, this.recoil + (d.auto ? 0.32 : 1.0)); this.flashT = d.suppressed ? 0.02 : 0.05;
    this.addShake(d.auto ? Math.min(0.08, d.kick * 1.5) : Math.min(0.4, d.kick * 2.4));
    const e = this.armModels.get(d.id);
    if (e?.flash) { e.flash.visible = true; e.flash.rotation.z = Math.random() * 6.28; }
    if (e?.model && d.pellets === 1 && d.cls !== 'minigun') { const port = e.model.localToWorld(new THREE.Vector3(0.02, -0.01, -e.len * 0.42)); this.particles.shell?.(port, right, up); }
    this.onArmShot?.(d, firstHit);
    return true;
  }

  get reserve() { return this.game.cheats?.infAmmo ? Infinity : this.game.resources.ammo ?? 0; }

  /** v3.0.5: the gun in hand ('pistol' | 'shotgun' | arsenal id), or null for the crowbar */
  get gunId() { return this.current === 'arm' ? this.armId : this.current === 'pistol' || this.current === 'shotgun' ? this.current : null; }
  /** condition 0..100 of a gun (missing = 100) */
  cond(id = this.gunId) { return id ? this.wear[id] ?? 100 : 100; }
  /** v3.0.5: one trigger pull – true = it jammed (or is still jammed / being cleared) and nothing fired. Otherwise wears the gun. */
  #jam(id, cls) {
    if (this.clearT > 0) return true;
    if (this.jammed === id) { this.onDry?.(); this.fireCd = 0.3; this.toast?.(`Jammed — ${this.controller.touchMode ? 'RELOAD' : 'R'} to clear it`, true); return true; }
    const c = this.cond(id);
    if (!this.game.cheats?.infAmmo && Math.random() < jamChance(c, cls)) {
      this.jammed = id; this.onDry?.(); this.fireCd = 0.35; this.trigger = false;
      this.toast?.(`The ${id === 'pistol' ? 'pistol' : id === 'shotgun' ? 'shotgun' : ARSENAL[id]?.name ?? 'gun'} jammed — ${this.controller.touchMode ? 'RELOAD' : 'R'} to clear it`, true);
      this.onJam?.(id); return true;
    }
    if (this.game.cheats?.infAmmo) return false;   // the cheat keeps guns clean too
    const n = Math.max(0, c - wearPerShot(cls) * (this.wearMul ?? 1));
    if (n < 100) this.wear[id] = Math.round(n * 100) / 100;
    if (c >= 60 && n < 60) this.toast?.('Your gun is getting worn — it may jam. The Workshop cleans guns at dawn.');
    return false;
  }
  /** v3.0.5: dawn – the Workshop cleans every gun */
  cleanAll(workshop = 0) {
    const add = dawnClean(workshop); let n = 0;
    for (const id of Object.keys(this.wear)) { const v = Math.min(100, this.wear[id] + add); if (v >= 100) delete this.wear[id]; else this.wear[id] = v; n++; }
    return n;
  }

  reload() {
    if (this.jammed && this.jammed === this.gunId) {   // v3.0.5: R clears a jam (no ammo used)
      if (this.clearT > 0) return false;
      this.clearT = 0.85 * (this.reloadMul ?? 1); this.aiming = false; this.trigger = false; this.onReload?.();
      return true;
    }
    if (this.current === 'arm') {   // v2.1
      const d = this.armDef; if (!d || this.armReloadT > 0 || this.switchT > 0 || (this.armMags[d.id] ?? 0) >= d.mag) return false;
      if (this.armReserve <= 0) { this.toast?.(`No ammo for the ${d.name} (${d.cost} Ammo a round)`); return false; }
      this.armReloadT = d.reload * (this.reloadMul ?? 1); this.armLoading = !!d.shellByShell; this.aiming = false; this.trigger = false;   // v3.0.5: × fatigue
      this.onReload?.();
      return true;
    }
    if (this.current === 'shotgun') {   // Phase 7: thumb shells in one at a time
      if (this.loadingShells || this.switchT > 0 || this.shells >= this.shellSize) return false;
      if (this.shellReserve <= 0) { this.toast?.('No shells — each shell takes 3 Ammo'); return false; }
      this.loadingShells = true; this.shellLoadT = 0.55; this.aiming = false;
      return true;
    }
    if (this.current !== 'pistol' || this.reloadT > 0 || this.switchT > 0 || this.mag >= this.magSize) return false;
    if (this.reserve <= 0) { this.toast?.('No 9mm ammo — scavenge crates (gas station!)'); return false; }
    this.reloadT = 1.35 * (this.reloadMul ?? 1); this.aiming = false;   // v3.0.5: × fatigue
    this.onReload?.();
    return true;
  }

  #finishReload() {
    const need = this.magSize - this.mag;
    const take = this.game.cheats?.infAmmo ? need : Math.min(need, this.game.resources.ammo ?? 0);
    if (!this.game.cheats?.infAmmo && take > 0) this.game.addResource('ammo', -take);
    this.mag += take;
  }

  fire() {
    if (this.current !== 'pistol' || this.game.dead || this.busy() || this.switchT > 0 || this.reloadT > 0 || this.fireCd > 0) return false;
    if (this.mag <= 0) { this.onDry?.(); this.fireCd = 0.25; if (this.reserve > 0) this.reload(); else this.toast?.('Out of ammo'); return false; }
    if (this.#jam('pistol', 'pistol')) return false;   // v3.0.5
    if (!this.game.cheats?.infAmmo) this.mag--;
    this.fireCd = 0.17;
    const cam = this.camera;
    cam.getWorldPosition(this._org); cam.getWorldDirection(this._dir);
    // spread: tight when aiming, wider from the hip or on the move
    const moving = Math.hypot(this.controller.velocity.x, this.controller.velocity.z) > 0.5;
    const spread = (THREE.MathUtils.lerp(0.032, 0.004, this.aimBlend) + (moving ? 0.012 : 0)) * (this.spreadMul ?? 1);   // v2.9: × Shooting
    const right = this._tmp.set(1, 0, 0).applyQuaternion(cam.quaternion).clone(), up = new THREE.Vector3(0, 1, 0).applyQuaternion(cam.quaternion);
    const a = Math.random() * Math.PI * 2, r = Math.sqrt(Math.random()) * spread;
    this._dir.addScaledVector(right, Math.cos(a) * r).addScaledVector(up, Math.sin(a) * r).normalize();
    this._ray.set(this._org, this._dir); this._ray.far = 90;
    const zh = this._ray.intersectObjects(this.zombies.hitMeshes(), false)[0];
    const wh = this.world.length ? this._ray.intersectObjects(this.world, true)[0] : null;
    let hitPoint = null;
    const xh = this.#extraHit(Math.min(zh?.distance ?? Infinity, wh?.distance ?? Infinity));   // Phase 7: plague hearts
    if (xh && this.extraTargets.hitObject(xh.object, this.gunDamage, xh.point, new THREE.Vector3(this._dir.x, 0, this._dir.z).normalize(), 'pistol')) hitPoint = xh.point;
    else if (zh && (!wh || zh.distance <= wh.distance)) {
      const z = this.zombies.zombieFromObject(zh.object);
      if (z) {
        const head = !!zh.object.userData.isHead;
        const flat = new THREE.Vector3(this._dir.x, 0, this._dir.z).normalize();
        const res = this.zombies.damage(z, head ? this.headDamage : this.gunDamage, zh.point, flat, head, null, 'bullet');
        if (res !== 'armor') this.particles.bloodBurst(zh.point, flat, head ? 30 : 16);   // v1.5: riot armour → sparks instead
        this.hitStop = Math.max(this.hitStop, head ? 0.05 : 0.025);
        this.onHitZombie?.(z, head);
        hitPoint = zh.point;
      }
    } else if (wh) {
      const n = wh.face ? wh.face.normal.clone().transformDirection(wh.object.matrixWorld) : this._dir.clone().negate();
      this.particles.sparkBurst(wh.point, n, 10);
      hitPoint = wh.point;
    }
    // the whole street hears it
    this.game.emitNoise(this.controller.position, this.gunNoise, { loudness: 1, source: 'gunshot' });
    // recoil, flash, brass
    this.#kickCamera(THREE.MathUtils.lerp(0.03, 0.018, this.aimBlend), 0.3);    // v2.3e: was 0.05 / 0.028
    this.recoil = 1; this.flashT = 0.06; this.addShake(0.12);
    if (this.flashSprite) { this.flashSprite.visible = true; this.flashSprite.rotation.z = Math.random() * 6.28; this.flashSprite.scale.setScalar(0.8 + Math.random() * 0.5); }
    if (this.pistol) { const port = this.pistol.localToWorld(new THREE.Vector3(0.015, 0.066, -0.05)); this.particles.shell?.(port, right, up); }
    this.onShot?.(hitPoint);
    return true;
  }

  #updateGun(dt) {
    const c = this.controller;
    this.fireCd = Math.max(0, this.fireCd - dt);
    // switching: lower the old weapon, swap at the bottom, raise the new one
    let lower = 0;
    if (this.switchT > 0) {
      const before = this.switchT; this.switchT = Math.max(0, this.switchT - dt);
      if (before > 0.2 && this.switchT <= 0.2) { this.current = this.nextWeapon; this.nextWeapon = null; }
      const t = (0.4 - this.switchT) / 0.4, k = t < 0.5 ? t * 2 : (1 - t) * 2;   // Phase 8: eased down / up, not a sine bob
      lower = k * k * (3 - 2 * k);
    }
    this.swing.visible = this.current === 'crowbar';
    this.arm.visible = this.current === 'arm' && !!this.armDef;
    if (this.current === 'arm') this.#updateArm(dt, lower);
    this.gun.visible = this.current === 'pistol' && this.hasPistol;
    this.sg.visible = this.current === 'shotgun' && this.hasShotgun;
    if (this.current === 'shotgun' && !this.hasShotgun && this.switchT <= 0) this.current = 'crowbar';   // lost it (new game / save)
    // Phase 7: pump + shell loading
    if (this.pumpT > 0) this.pumpT = Math.max(0, this.pumpT - dt);
    if (this.loadingShells) {
      this.shellLoadT -= dt;
      if (this.shellLoadT <= 0) {
        if (this.shells < this.shellSize && this.shellReserve > 0) {
          if (!this.game.cheats?.infAmmo) this.game.addResource('ammo', -this.shellCost);
          this.shells++; this.onShellIn?.(); this.shellLoadT = 0.48;
        }
        if (this.shells >= this.shellSize || this.shellReserve <= 0) { this.loadingShells = false; if (this.shells > 0) this.onPump?.(); }
      }
    }
    if (this.reloadT > 0) { this.reloadT -= dt; if (this.reloadT <= 0) { this.reloadT = 0; this.#finishReload(); } }
    const wantAim = this.aiming && this.isGun && this.reloadT <= 0 && !this.loadingShells && !(this.armReloadT > 0 && !this.armLoading) && this.switchT <= 0 && !c.sprinting;
    this.aimBlend += ((wantAim ? 1 : 0) - this.aimBlend) * (1 - Math.exp(-14 * dt));
    c.baseFov = THREE.MathUtils.lerp(this.baseFov, this.baseFov - (this.current === 'arm' ? this.armDef?.fov ?? 20 : 20), this.aimBlend);   // v2.1: scopes zoom further
    c.sensitivity = this.baseSens * (1 - 0.45 * this.aimBlend);
    // pose: hip -> sights (gun is a child of the sway group, which sits at root.position)
    const rp = this.root.position, A = this.aimBlend, rel = this.reloadT > 0 ? Math.sin((1 - this.reloadT / 1.35) * Math.PI) : 0;
    this.recoil *= Math.exp(-14 * dt);
    const hip = [0.17, -0.17, -0.36], ads = [0, -0.0855, -0.27];
    this.gun.position.set(
      THREE.MathUtils.lerp(hip[0], ads[0], A) - rp.x,
      THREE.MathUtils.lerp(hip[1], ads[1], A) - rp.y - 0.12 * rel - 0.3 * lower + 0.012 * this.recoil,
      THREE.MathUtils.lerp(hip[2], ads[2], A) - rp.z + 0.045 * this.recoil);
    this.gun.rotation.set(0.12 * this.recoil + 0.5 * rel, 0.04 * (1 - A), 0.6 * rel);
    if (this.slide) this.slide.position.z = 0.028 * Math.min(1, this.recoil * 1.6) + (this.mag === 0 && this.current === 'pistol' ? 0.028 : 0);
    // Phase 7: shotgun pose (sight line at y ≈ 0.079 in model space), pump stroke, shell-loading tilt
    if (this.shotgunModel) {
      const load = this.loadingShells ? 1 : 0;
      this._sgLoad = (this._sgLoad ?? 0) + (load - (this._sgLoad ?? 0)) * (1 - Math.exp(-10 * dt));
      const L = this._sgLoad, sHip = [0.15, -0.2, -0.34], sAds = [0, -0.079, -0.22];
      this.sg.position.set(
        THREE.MathUtils.lerp(sHip[0], sAds[0], A) - rp.x - 0.04 * L,
        THREE.MathUtils.lerp(sHip[1], sAds[1], A) - rp.y - 0.3 * lower - 0.05 * L + 0.02 * this.recoil,
        THREE.MathUtils.lerp(sHip[2], sAds[2], A) - rp.z + 0.07 * this.recoil);
      this.sg.rotation.set(0.1 * this.recoil + 0.25 * L, 0.05 * (1 - A), 0.5 * L);
      const ph = this.pumpT > 0 ? 1 - this.pumpT / 0.75 : 0;
      if (this.pumpNode) this.pumpNode.position.z = ph > 0.25 && ph < 0.9 ? Math.sin(((ph - 0.25) / 0.65) * Math.PI) * 0.085 : 0;
    }
    this.swing.position.y -= 0.3 * lower;
    // Phase 8: weapons tilt away and back as they're swapped
    if (lower > 0) { this.sway.rotation.x += 0.5 * lower; this.sway.rotation.z -= 0.35 * lower; this.sway.position.x += 0.06 * lower; }
    // muzzle flash light
    if (this.flashT > 0) {
      this.flashT -= dt;
      const sgun = this.current === 'shotgun' && this.shotgunModel;
      const ae = this.current === 'arm' ? this.armModels.get(this.armId) : null;
      if (ae?.model) this.flash.position.copy(this.camera.worldToLocal(ae.model.localToWorld(ae.muzzle.clone())));
      else if (sgun) this.flash.position.copy(this.camera.worldToLocal(this.shotgunModel.localToWorld(new THREE.Vector3(0, 0.058, -0.75))));
      else if (this.pistol) this.flash.position.copy(this.camera.worldToLocal(this.pistol.localToWorld(new THREE.Vector3(0, 0.062, -0.25))));
      this.flash.intensity = Math.max(0, this.flashT / 0.06) * (sgun ? 110 : 60);
      if (ae) this.flash.intensity *= this.armDef?.suppressed ? 0.15 : 1.2;
      if (this.flashT <= 0) { if (this.flashSprite) this.flashSprite.visible = false; if (this.sgFlash) this.sgFlash.visible = false; for (const e of this.armModels.values()) if (e.flash) e.flash.visible = false; }
    } else this.flash.intensity = 0;
  }

  /** v2.1: arsenal pose (hip ↔ sights), automatic fire while the trigger is held, the minigun spin, reloads */
  #updateArm(dt, lower) {
    const d = this.armDef, e = this.armModels.get(this.armId); if (!d) return;
    if (d.spinUp) this.spin = THREE.MathUtils.clamp(this.spin + (this.trigger ? dt : -dt * 0.7), 0, d.spinUp * 1.4);
    if (this.trigger && this.guarded) this.trigger = false;   // v2.6: never keep firing into a vehicle / a menu
    if (d.auto && this.trigger && this.fireCd <= 0 && !this.busy()) this.fireArm();
    if (this.armReloadT > 0) {
      this.armReloadT -= dt;
      if (this.armReloadT <= 0) {
        const have = this.armMags[d.id] ?? 0, cheat = this.game.cheats?.infAmmo;
        const take = d.shellByShell ? 1 : d.mag - have, can = cheat ? take : Math.min(take, Math.floor((this.game.resources.ammo ?? 0) / d.cost));
        if (!cheat && can > 0) this.game.addResource('ammo', -can * d.cost);
        this.armMags[d.id] = have + can;
        if (d.shellByShell && this.armMags[d.id] < d.mag && this.armReserve > 0) { this.armReloadT = d.reload; this.onShellIn?.(); }
        else { this.armReloadT = 0; this.armLoading = false; if (d.shellByShell) this.onPump?.(); }
      }
    }
    if (!e?.model) return;
    const rp = this.root.position, A = this.aimBlend, small = e.len < 0.45, huge = d.cls === 'minigun';
    const rel = this.armReloadT > 0 && !d.shellByShell ? Math.sin((1 - this.armReloadT / d.reload) * Math.PI) : this.armLoading ? 0.35 : 0;
    const ads = [0, 0, small ? -0.3 : -0.13], hip = huge ? [0.2, -0.24, -0.05] : small ? [0.17, -0.12, -0.36] : [0.15, -0.115, -0.1];
    this.arm.position.set(
      THREE.MathUtils.lerp(hip[0], ads[0], A) - rp.x,
      THREE.MathUtils.lerp(hip[1], ads[1], A) - rp.y - 0.14 * rel - 0.3 * lower + 0.01 * this.recoil,
      THREE.MathUtils.lerp(hip[2], ads[2], A) - rp.z + 0.04 * this.recoil);
    this.arm.rotation.set(0.08 * this.recoil + 0.45 * rel, 0.05 * (1 - A), 0.5 * rel);
  }

  serialize() { return { current: this.current, mag: this.mag, shells: this.shells, arm: { owned: [...this.owned], id: this.armId, mags: { ...this.armMags } }, ...(Object.keys(this.wear).length ? { wear: { ...this.wear } } : {}) }; }   // v3.0.5: wear only when a gun is under 100 %
  restore(d) {
    if (!d) return;
    this.wear = {}; if (d.wear && typeof d.wear === 'object') for (const [k, v] of Object.entries(d.wear)) { const n = Number(v); if (Number.isFinite(n) && n < 100) this.wear[k] = Math.max(0, n); }   // v3.0.5
    if (d.arm) {   // v2.1
      this.owned = new Set((d.arm.owned ?? []).filter((id) => ARSENAL[id]));
      for (const id of this.owned) { this.armMags[id] = Math.max(0, Math.min(ARSENAL[id].mag, d.arm.mags?.[id] ?? ARSENAL[id].mag)); this.#armModel(id); }
      this.armId = this.owned.has(d.arm.id) ? d.arm.id : null;
      if (d.current === 'arm' && this.armId) { this.current = 'arm'; this.#armModel(this.armId).then(() => this.#showArm()); }
    }
    this.mag = Math.max(0, Math.min(this.magSize, d.mag ?? this.magSize));
    this.shells = Math.max(0, Math.min(this.shellSize, d.shells ?? this.shellSize));
    if (d.current === 'pistol' && this.hasPistol) this.current = 'pistol';
    if (d.current === 'shotgun' && this.hasShotgun) this.current = 'shotgun';
  }

  get swinging() { return this.state !== null; }

  addShake(amount) { this.shakeAmp = Math.min(1.2, this.shakeAmp + amount); }

  /** v2.3e: muzzle climb. The kick still lifts the view, but it is remembered and ~75 % of it eases back down once
   *  the gun stops firing (like a player pulling down), instead of each shot leaving the aim permanently higher.
   *  Touch players get 25 % less climb – there is no mouse to fight it with. */
  #kickCamera(kick, yawJitter) {
    const k = kick * (this.controller.touchMode ? 0.75 : 1), c = this.controller;
    const before = c.pitch; c.pitch = Math.min(1.5, c.pitch + k);
    this.kickDebt = (this.kickDebt ?? 0) + (c.pitch - before);
    c.yaw += (Math.random() - 0.5) * k * yawJitter;
    this.kickRest = 0.09;                                       // recovery starts this long after the last shot
  }
  #recoverKick(dt) {
    if (!this.kickDebt) return;
    if ((this.kickRest -= dt) > 0) return;
    const back = this.kickDebt * (1 - Math.exp(-10 * dt));
    this.kickDebt -= back; this.controller.pitch -= back * 0.75;
    if (this.kickDebt < 1e-4) this.kickDebt = 0;
  }

  trySwing() {
    if (this.current !== 'crowbar' || this.switchT > 0) return false;
    if (this.swinging || this.game.dead || this.busy()) return false;
    const c = this.controller;
    this.tired = c.stamina < this.staminaCost;
    c.stamina = Math.max(0, c.stamina - this.staminaCost);
    c._sinceSprint = 0;                 // delay regen like sprinting does
    if (c.stamina <= 0) c.exhausted = true;
    this.state = 'swing'; this.phase = 0; this.phaseT = 0; this.didHit = false;
    this._td = this.takedownTarget;     // v1.6: this swing is a silent takedown
    if (!this._td) this.onSwing?.();
    return true;
  }

  // -----------------------------------------------------------------------------------
  update(dt) {
    const c = this.controller;
    if (this.trigger && this.blocked?.()) this.trigger = false;   // v2.6: a held trigger is released by getting in a car / opening a menu
    this.#recoverKick(dt);
    if (this.clearT > 0 && (this.clearT -= dt) <= 0) { this.clearT = 0; this.jammed = null; this.toast?.('Jam cleared'); }   // v3.0.5
    if ((this.swayMul ?? 1) > 1 && this.isGun && c.enabled) {   // v3.0.5: tired hands – the aim wanders a little
      const t = performance.now() * 0.001, a = 0.02 * (this.swayMul - 1) * dt;
      c.yaw += Math.sin(t * 0.83) * a; c.pitch += Math.sin(t * 1.17 + 1.3) * a * 0.6;
    }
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
    // Phase 5: steady the sights when aiming
    const steady = 1 - 0.88 * this.aimBlend;
    this.sway.position.multiplyScalar(steady); this.sway.rotation.x *= steady; this.sway.rotation.y *= steady; this.sway.rotation.z *= steady;
    this.#updateGun(dt);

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
    // v1.6 silent takedown: crowbar to the base of the skull – no NoiseEvent, nobody else wakes
    const td = this._td; this._td = null;
    if (td && td.state !== 'Dead' && Math.hypot(td.pos.x - this._org.x, td.pos.z - this._org.z) < 2.4) {
      const flat = this._tmp.set(td.pos.x - this._org.x, 0, td.pos.z - this._org.z).normalize();
      const point = new THREE.Vector3(td.pos.x, td.pos.y + 1.5 * td.variant, td.pos.z);
      if (this.zombies.takedown(td, flat.clone())) {
        this.particles.bloodBurst(point, flat, 12);
        this.hitStop = 0.12; this.addShake(0.25);
        if (this.game.weaponDurability !== undefined) this.game.weaponDurability = Math.max(0, this.game.weaponDurability - this.wearPerHit * 0.5);
        this.onTakedown?.(td);
        return;
      }
    }
    const zHits = this._ray.intersectObjects(this.zombies.hitMeshes(), false);
    const wHits = this.world.length ? this._ray.intersectObjects(this.world, true) : [];
    const zh = zHits[0], wh = wHits[0];
    const xh = this.#extraHit(Math.min(zh?.distance ?? Infinity, wh?.distance ?? Infinity) + 0.05);   // Phase 7: plague hearts
    if (xh && this.extraTargets.hitObject(xh.object, this.damage * 1.5 * dmgMul, xh.point, new THREE.Vector3(this._dir.x, 0, this._dir.z).normalize(), 'melee')) {
      if (xh.object.userData?.vehicle) { this.hitStop = 0.04; this.addShake(0.4); this.game.emitNoise(xh.point, 14, { loudness: 0.4, source: 'impact' }); this.onHitWorld?.(); return; }   // v2.6: a car door, not a body
      this.particles.bloodBurst(xh.point, this._dir, 30); this.hitStop = 0.08; this.addShake(0.6); this.onHitZombie?.(null, false, 'melee'); return;
    }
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
    const res = this.zombies.damage(z, dmg, point, flat, head, null, mul >= 1 ? 'heavy' : 'melee');   // v1.5: a full-strength swing dents riot armour
    if (res !== 'armor') this.particles.bloodBurst(point, flat, head ? 40 : 26);
    this.hitStop = head ? 0.09 : 0.065;
    this.addShake(head ? 0.75 : 0.55);
    this.game.emitNoise(point, 7, { loudness: 0.25, source: 'melee' });
    if (this.game.weaponDurability !== undefined) this.game.weaponDurability = Math.max(0, this.game.weaponDurability - this.wearPerHit);
    this.onHitZombie?.(z, head, 'melee');   // v1.8: the crowbar rings
  }
}
