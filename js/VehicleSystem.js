// VehicleSystem.js – drivable rusted pickup (pickup_truck.glb).
//   E at a door: get in / out · WASD drive · Space brake · F headlights · C interior/hood camera
//   Fuel drains while driving (auto top-up from Fuel resources when you get in below 50 %)
//   Engine noise emits NoiseEvents · hitting zombies at speed launches/kills them
//   E at the tailgate: store / take rucksacks (up to 4)
//   Phase 7: condition can hit 0 % (wrecked – the engine won't start). Hold E at the front hood with a Vehicle Toolkit
//   (crafted at the Workshop) to repair it to 100 %.
import * as THREE from 'three';

const CFG = {
  maxSpeed: 21, reverseMax: 6, accel: 7.5, brake: 15, handbrake: 20, reverseAccel: 4.5,
  drag: 0.28, roll: 1.4, wheelbase: 3.05, track: 1.64, maxSteer: 0.55, steerRate: 2.6,
  wheelRadius: 0.38, fuelBurn: 0.32, idleBurn: 0.025, trunkSize: 4,
  seat: new THREE.Vector3(-0.08, 1.52, -0.42), hood: new THREE.Vector3(2.15, 1.48, 0),
  exit: new THREE.Vector3(0.25, 0, -2.0),
};
const _v = new THREE.Vector3(), _w = new THREE.Vector3(), _m3 = new THREE.Matrix3(), _l = new THREE.Vector3();

function beam(len, angle) {
  const geo = new THREE.ConeGeometry(Math.tan(angle) * len, len, 24, 1, true);
  geo.translate(0, -len / 2, 0); geo.rotateZ(Math.PI / 2);   // apex at origin, opening toward +X
  const mat = new THREE.ShaderMaterial({
    transparent: true, depthWrite: false, blending: THREE.AdditiveBlending, side: THREE.DoubleSide, fog: false,
    uniforms: { uOpacity: { value: 0 }, uLen: { value: len } },
    vertexShader: `varying vec3 vP; varying vec3 vN; varying vec3 vV;
      void main(){ vP = position; vec4 mv = modelViewMatrix * vec4(position,1.0); vN = normalize(normalMatrix * normal); vV = normalize(-mv.xyz); gl_Position = projectionMatrix * mv; }`,
    fragmentShader: `uniform float uOpacity, uLen; varying vec3 vP; varying vec3 vN; varying vec3 vV;
      void main(){ float a = clamp(vP.x / uLen, 0.0, 1.0); float e = pow(abs(dot(vN, vV)), 1.5);
        float o = uOpacity * (1.0 - a) * (1.0 - a) * e * smoothstep(0.0, 0.05, a); gl_FragColor = vec4(vec3(1.0, 0.95, 0.82) * o, o); }`,
  });
  const m = new THREE.Mesh(geo, mat); m.frustumCulled = false; m.renderOrder = 5; m.name = 'HeadlightBeam_NoCol';
  return m;
}

export class VehicleSystem extends EventTarget {
  constructor({ scene, model, camera, controller, game, hud, audio, zombies, particles, heightAt, base = null }) {
    super();
    Object.assign(this, { scene, root: model, camera, controller, game, hud, audio, zombies, particles, heightAt, base });
    this.pos = new THREE.Vector3(); this.yaw = 0; this.pitch = 0; this.roll = 0;
    this.speed = 0; this.steer = 0; this.throttle = 0;
    this.fuel = 70; this.health = 100; this.trunk = [];
    this.driving = false; this.lights = false; this.camMode = 'interior';
    this._ePrev = false; this._noiseT = 0; this._spin = 0; this._hitCd = new Map();

    model.rotation.order = 'YZX';
    this.wheels = ['Wheel_FL', 'Wheel_FR', 'Wheel_RL', 'Wheel_RR'].map((n) => { const w = model.getObjectByName(n); if (w) w.rotation.order = 'YZX'; return w; });
    this.meshes = []; model.traverse((o) => { if (o.isMesh) this.meshes.push(o); });
    // headlight lenses get their own glowing material
    this.lensMats = [];
    model.getObjectByName('Headlights')?.traverse((o) => {
      if (!o.isMesh) return;
      o.material = o.material.clone(); o.material.emissive = new THREE.Color(0xfff0c8); o.material.emissiveIntensity = 0;
      this.lensMats.push(o.material);
    });
    // headlights: two spots + faint beams in the fog
    this.spots = [];
    for (const z of [-0.7, 0.7]) {
      const s = new THREE.SpotLight(0xfff2d8, 0, 55, 0.5, 0.45, 1.4);
      s.position.set(2.62, 0.83, z); s.target.position.set(14, -0.4, z * 1.4);
      model.add(s, s.target);
      const b = beam(10, 0.42); b.position.copy(s.position); b.rotation.set(0, -z * 0.04, -0.04); model.add(b);
      this.spots.push({ s, b });
    }
    // rucksacks visible in the bed
    const sackGeo = new THREE.SphereGeometry(0.28, 12, 8); sackGeo.scale(1, 0.62, 0.8);
    this.sacks = [[-1.15, 0.36], [-1.15, -0.36], [-2.0, 0.36], [-2.0, -0.36]].map(([x, z]) => {
      const m = new THREE.Mesh(sackGeo, new THREE.MeshStandardMaterial({ color: 0x6b5a3a, roughness: 0.95 }));
      m.position.set(x, 1.0, z); m.rotation.y = Math.random(); m.visible = false; m.castShadow = true; m.name = 'Sack_NoCol';
      model.add(m); return m;
    });
    // moving collider shared with the player / zombies
    const box = new THREE.Box3();
    model.updateMatrixWorld(true);
    const inv = new THREE.Matrix4().copy(model.matrixWorld).invert();
    model.getObjectByName('Body')?.traverse((o) => {
      if (!o.isMesh || /NoCol/.test(o.name) || /NoCol/.test(o.parent?.name ?? '')) return;
      o.geometry.computeBoundingBox();
      box.union(o.geometry.boundingBox.clone().applyMatrix4(new THREE.Matrix4().multiplyMatrices(inv, o.matrixWorld)));
    });
    if (box.isEmpty()) box.set(new THREE.Vector3(-2.75, 0.4, -1), new THREE.Vector3(2.7, 1.8, 1));
    box.max.y = Math.max(box.max.y, 1.8);
    this.collider = { box, matrix: new THREE.Matrix4(), inverse: new THREE.Matrix4(), top: 1.8, bottom: 0, cx: 0, cz: 0, reach: 3.2, vehicle: true };
    controller.colliders.push(this.collider);
  }

  get forward() { return _v.set(Math.cos(this.yaw), 0, -Math.sin(this.yaw)); }
  get speedKmh() { return Math.abs(this.speed) * 3.6; }

  placeAt(x, z, yaw) { this.pos.set(x, 0, z); this.yaw = yaw; this.speed = 0; this.#settle(1); this.#sync(); }

  // ---------------------------------------------------------------------------------
  toggleLights() { this.lights = !this.lights; this.audio?.click(); }
  toggleCamera() { this.camMode = this.camMode === 'interior' ? 'hood' : 'interior'; }

  enter() {
    if (this.driving || this.game.dead) return;
    if (this.game.rucksack) {
      if (this.trunk.length < CFG.trunkSize) { this.trunk.push(this.game.rucksack); this.game.setRucksack(null); this.hud.toast('Rucksack thrown in the bed'); }
    }
    if (this.fuel < 50 && this.game.resources.fuel > 0) this.refuel();
    if (this.health <= 0) this.hud.toast('The engine is wrecked — repair it at the hood with a Vehicle Toolkit', true);
    this.driving = true;
    this._lookYaw0 = this.controller.yaw;
    this.controller.yaw = 0; this.controller.pitch = 0;
    this.controller.movementLocked = true;
    if (this.health > 0) this.audio?.engineStart();
    this.dispatchEvent(new CustomEvent('enter'));
  }

  exit() {
    if (!this.driving) return;
    this.driving = false;
    this.controller.movementLocked = false;
    // absolute camera yaw back to the controller
    this.controller.yaw = this.yaw - Math.PI / 2 + THREE.MathUtils.clamp(this.controller.yaw, -1.9, 1.9);
    this.placePlayerBeside();
    this.audio?.engineStop(); this.audio?.setSkid?.(0);
    this.dispatchEvent(new CustomEvent('exit'));
  }

  placePlayerBeside() {
    const tryLocal = [CFG.exit, new THREE.Vector3(0.25, 0, 2.0), new THREE.Vector3(-3.6, 0, 0), new THREE.Vector3(3.6, 0, 0)];
    for (const l of tryLocal) {
      const p = this.root.localToWorld(l.clone());
      if (!this.#blocked(p)) { this.#placePlayer(p); return; }
    }
    this.#placePlayer(this.root.localToWorld(CFG.exit.clone()));
  }

  #placePlayer(p) {
    const c = this.controller;
    c.position.set(p.x, this.heightAt(p.x, p.z), p.z);
    c.velocity.set(0, 0, 0);
    c._eyeY = c.position.y + c.eyeHeight;
  }

  #blocked(p) {
    for (const c of this.controller.colliders) {
      if (c === this.collider || c.top < 0.6) continue;
      _l.set(p.x, c.bottom + 0.5, p.z).applyMatrix4(c.inverse);
      const b = c.box;
      if (_l.x > b.min.x - 0.4 && _l.x < b.max.x + 0.4 && _l.z > b.min.z - 0.4 && _l.z < b.max.z + 0.4 && _l.y > b.min.y - 0.6 && _l.y < b.max.y) return true;
    }
    return false;
  }

  refuel() {
    if (this.game.resources.fuel <= 0 || this.fuel >= 99) return false;
    this.game.addResource('fuel', -1);
    this.fuel = Math.min(100, this.fuel + 40);
    this.hud.toast(`Refuelled — tank ${Math.round(this.fuel)}%`);
    return true;
  }

  // ---------------------------------------------------------------------------------
  /** Looking at the truck on foot: door (get in / refuel) or tailgate (trunk). */
  #interact(pressed, held = false) {
    if (this.game.dead) return;
    const cam = this.camera; cam.getWorldPosition(_w); cam.getWorldDirection(_v);
    const ray = this._ray ?? (this._ray = new THREE.Raycaster());
    ray.set(_w, _v); ray.far = 3.2;
    const hit = ray.intersectObjects(this.meshes, false)[0];
    if (!hit) return;
    const local = this.root.worldToLocal(hit.point.clone());
    const kind = 'interact';
    if (local.x > 1.3) {   // Phase 7: front hood – repairs
      const hp = Math.round(this.health), kits = this.game.inventory?.toolkit ?? 0;
      if (hp >= 100) { this.hud.prompt('Truck · engine & body 100%', 'Nothing to fix', null); this._repairT = 0; return; }
      if (kits <= 0) { this.hud.prompt(`Truck · condition ${hp}%${hp <= 0 ? ' · WRECKED' : ''}`, 'Craft a Vehicle Toolkit at the Workshop (Tab menu) to repair it', null); this._repairT = 0; return; }
      this.hud.prompt(`<kbd>E</kbd> hold — repair the truck (${hp}%)`, `Uses 1 Vehicle Toolkit (${kits} carried) · noisy work`, 'interact');
      if (held) {
        this._repairT = (this._repairT ?? 0) + (this._dt ?? 1 / 60);
        this._ratchetT = (this._ratchetT ?? 0) - (this._dt ?? 1 / 60);
        if (this._ratchetT <= 0) { this._ratchetT = 0.45; this.audio?.ratchet(); this.game.emitNoise(this.pos, 14, { loudness: 0.4, source: 'impact' }); }
        this.hud.progress(this._repairT / 3);
        if (this._repairT >= 3) {
          this._repairT = 0; this.hud.progress(0);
          this.game.addItem('toolkit', -1); this.repair(true);
          this.hud.toast('Truck repaired — engine and body back to 100%');
          this.audio?.upgrade?.();
        }
      } else if (this._repairT > 0) { this._repairT = 0; this.hud.progress(0); }
      return;
    }
    this._repairT = 0;
    if (local.x < -0.75) {
      const n = this.trunk.length, r = this.game.rucksack;
      if (r && n < CFG.trunkSize) {
        this.hud.prompt(`<kbd>E</kbd> — stow ${r.label} rucksack in the bed`, `Truck bed ${n}/${CFG.trunkSize}`, kind);
        if (pressed) { this.trunk.push(r); this.game.setRucksack(null); this.audio?.rucksack(false); this.dispatchEvent(new CustomEvent('trunk')); }
      } else if (!r && n > 0) {
        const top = this.trunk[n - 1];
        this.hud.prompt(`<kbd>E</kbd> — take ${top.label} rucksack ×${top.amount}`, `Truck bed ${n}/${CFG.trunkSize}`, kind);
        if (pressed) { this.game.setRucksack(this.trunk.pop()); this.audio?.rucksack(true); this.dispatchEvent(new CustomEvent('trunk')); }
      } else this.hud.prompt(r ? 'Truck bed is full' : 'Truck bed — empty', `${n}/${CFG.trunkSize} rucksacks`, null);
      return;
    }
    const fuelTxt = `Fuel ${Math.round(this.fuel)}% · ${this.game.resources.fuel} can${this.game.resources.fuel === 1 ? '' : 's'} at hand`;
    this.hud.prompt(`<kbd>E</kbd> — drive`, fuelTxt + (this.fuel < 50 && this.game.resources.fuel > 0 ? ' · will top up' : ''), kind);
    if (pressed) this.enter();
  }

  // ---------------------------------------------------------------------------------
  update(dt, { paused = false } = {}) {
    this._dt = dt;
    const k = this.controller.keys;
    const e = k.has('KeyE'), pressed = e && !this._ePrev; this._ePrev = e;
    if (paused) { this.#sync(); return; }
    if (!this.driving) {
      if (this.controller.enabled) this.#interact(pressed, e);
      else this._repairT = 0;
      if (this.driving) { this.#sync(); this.#driveCamera(0.016); return; }   // just got in: don't treat the same E press as "exit"
    }

    const alive = this.health > 0, hasFuel = this.fuel > 0;   // Phase 7: a wrecked engine strands you until repaired
    let gas = 0, rev = 0, brake = 0, steerIn = 0;
    if (this.driving) {
      if (pressed) { this.exit(); return; }
      gas = k.has('KeyW') || k.has('ArrowUp') ? 1 : 0;
      rev = k.has('KeyS') || k.has('ArrowDown') ? 1 : 0;
      brake = k.has('Space') ? 1 : 0;
      steerIn = (k.has('KeyA') || k.has('ArrowLeft') ? 1 : 0) - (k.has('KeyD') || k.has('ArrowRight') ? 1 : 0);
      if (!alive || !hasFuel) gas = 0;
    }
    const engine = this.driving && alive && hasFuel;
    this.throttle += ((gas || (rev && this.speed < 0.5) ? 1 : 0) - this.throttle) * (1 - Math.exp(-6 * dt));

    // longitudinal
    let v = this.speed;
    const vmax = CFG.maxSpeed * (0.55 + 0.45 * this.health / 100);
    if (gas) v += (v < -0.3 ? CFG.brake : CFG.accel * Math.max(0, 1 - Math.max(0, v) / vmax)) * dt;
    if (rev) { if (v > 0.5) v -= CFG.brake * dt; else if (engine) v = Math.max(-CFG.reverseMax, v - CFG.reverseAccel * dt); }
    if (brake) v -= Math.sign(v) * Math.min(Math.abs(v), CFG.handbrake * dt);
    const resist = v * CFG.drag * dt + Math.sign(v) * (gas || rev ? 0.2 : CFG.roll) * dt;
    v = Math.abs(resist) > Math.abs(v) ? 0 : v - resist;
    this.speed = v;
    // v1.1: tire screech when braking hard (or slamming into reverse) at speed, plus hard cornering
    const hardBrake = (brake || (rev && v > 0.5)) ? Math.min(1, Math.max(0, Math.abs(v) - 4) / 10) : 0;
    const corner = Math.max(0, Math.abs(this.steer) / CFG.maxSteer - 0.6) * Math.max(0, Math.abs(v) - 12) / 9;
    this.audio?.setSkid?.(this.driving ? Math.min(1, hardBrake + corner) : 0);

    // steering (less lock at speed)
    const lock = CFG.maxSteer * (1 - 0.55 * Math.min(1, Math.abs(v) / CFG.maxSpeed));
    this.steer += (steerIn * lock - this.steer) * (1 - Math.exp(-CFG.steerRate * 2 * dt));
    this.yaw += (v / CFG.wheelbase) * Math.tan(this.steer) * dt;
    const f = this.forward;
    this.pos.x += f.x * v * dt; this.pos.z += f.z * v * dt;

    this.#collide(dt);
    this.#roadkill();
    this.#settle(dt);

    // fuel, engine noise, audio
    if (engine) {
      this.fuel = Math.max(0, this.fuel - (CFG.idleBurn + CFG.fuelBurn * (gas ? 1 : 0)) * dt);
      if (this.fuel === 0) { this.hud.toast('Out of fuel — the engine coughs and dies', true); this.audio?.engineStop(); }
      this._noiseT -= dt;
      if (this._noiseT <= 0) { this.game.emitNoise(this.pos, 16 + Math.abs(v) * 1.3, { loudness: 0.55, source: 'engine' }); this._noiseT = 0.6; }
      this.audio?.engineUpdate(Math.abs(v) / CFG.maxSpeed, this.throttle);
    }

    // wheels
    this._spin += (v / CFG.wheelRadius) * dt;
    this.wheels.forEach((w, i) => { if (!w) return; w.rotation.z = -this._spin; w.rotation.y = i < 2 ? this.steer : 0; });

    // lights
    const on = this.lights && alive;
    for (const { s, b } of this.spots) { s.intensity = on ? 140 : 0; b.material.uniforms.uOpacity.value = on ? 0.05 : 0; b.visible = on; }
    for (const m of this.lensMats) m.emissiveIntensity = on ? 3 : 0;
    this.sacks.forEach((s, i) => {
      s.visible = i < this.trunk.length;
      if (s.visible) s.material.color.set({ food: 0x6b5a3a, meds: 0x7a3030, materials: 0x4a5560, fuel: 0x7a6a20 }[this.trunk[i].type] ?? 0x6b5a3a);
    });

    // workshop slowly patches the truck while it is parked at base
    if (!this.driving && this.base?.levels.workshop > 0 && this.base.center && Math.hypot(this.pos.x - this.base.center.x, this.pos.z - this.base.center.z) < 22) {
      this.health = Math.min(100, this.health + dt * 0.4 * this.base.levels.workshop);
    }

    this.#sync();
    if (this.driving) this.#driveCamera(dt);
  }

  #collide() {
    const f = this.forward;
    for (const off of [1.35, -1.35]) {
      const cx = this.pos.x + f.x * off, cz = this.pos.z + f.z * off, r = 1.0;
      for (const c of this.controller.colliders) {
        if (c === this.collider || c.top < this.pos.y + 0.5) continue;
        if (Math.abs(cx - c.cx) > c.reach + r || Math.abs(cz - c.cz) > c.reach + r) continue;
        _l.set(cx, Math.max(c.bottom, this.pos.y) + 0.4, cz).applyMatrix4(c.inverse);
        const b = c.box;
        if (_l.y < b.min.y - 0.1 || _l.y > b.max.y + 0.1) continue;
        const ex = Math.min(_l.x - (b.min.x - r), (b.max.x + r) - _l.x);
        const ez = Math.min(_l.z - (b.min.z - r), (b.max.z + r) - _l.z);
        if (ex <= 0 || ez <= 0) continue;
        const push = new THREE.Vector3();
        if (ex < ez) push.x = (_l.x > (b.min.x + b.max.x) / 2 ? 1 : -1) * ex; else push.z = (_l.z > (b.min.z + b.max.z) / 2 ? 1 : -1) * ez;
        _m3.setFromMatrix4(c.matrix); push.applyMatrix3(_m3);
        this.pos.x += push.x; this.pos.z += push.z;
        const impact = Math.abs(this.speed);
        if (impact > 3) {
          this.#hurt(impact * 0.7);
          this.audio?.thud(true); this.dispatchEvent(new CustomEvent('crash', { detail: impact }));
          this.game.emitNoise(this.pos, 20, { loudness: 0.7, source: 'impact' });
        }
        this.speed *= -0.2;
      }
    }
    const L = 240; this.pos.x = THREE.MathUtils.clamp(this.pos.x, -L, L); this.pos.z = THREE.MathUtils.clamp(this.pos.z, -L, L);
  }

  #hurt(n) {
    const before = this.health;
    this.health = Math.max(0, this.health - n);
    if (before > 25 && this.health <= 25) this.hud.toast('The truck is badly damaged — craft a Vehicle Toolkit at the Workshop', true);
    if (before > 0 && this.health <= 0) {
      this.hud.toast('The engine dies in a cloud of steam — the truck is wrecked', true);
      this.audio?.engineStop(); this.audio?.thud(true);
      this.dispatchEvent(new CustomEvent('wrecked'));
    }
  }

  /** Phase 7: repair to full (toolkit or cheat) */
  repair(full = true) { this.health = full ? 100 : Math.min(100, this.health + 60); this.dispatchEvent(new CustomEvent('repaired')); }

  #roadkill() {
    const v = this.speed; if (Math.abs(v) < 2.5) return;
    const f = this.forward, rx = -f.z, rz = f.x;   // right vector
    const now = performance.now();
    for (const z of this.zombies.zombies) {
      if (z.state === 'Dead') continue;
      const dx = z.pos.x - this.pos.x, dz = z.pos.z - this.pos.z;
      const lx = dx * f.x + dz * f.z, lz = dx * rx + dz * rz;
      const front = v > 0 ? lx > 1.6 && lx < 3.7 : lx < -1.9 && lx > -3.9;
      if (!front || Math.abs(lz) > 1.35) continue;
      if ((this._hitCd.get(z) ?? 0) > now) continue;
      this._hitCd.set(z, now + 600);
      const dir = new THREE.Vector3(f.x * Math.sign(v), 0, f.z * Math.sign(v));
      const point = new THREE.Vector3(z.pos.x, z.pos.y + 1.0, z.pos.z);
      if (Math.abs(v) > 7) this.zombies.launch(z, dir.clone().multiplyScalar(Math.abs(v) * 1.05).add(new THREE.Vector3(0, 2.5 + Math.abs(v) * 0.22, 0)));
      else this.zombies.damage(z, Math.abs(v) * 14, point, dir, false);
      this.particles.bloodBurst(point, dir, 34);
      this.audio?.thud(false);
      this.#hurt(2.5);
      this.speed *= 0.9;
      this.dispatchEvent(new CustomEvent('roadkill', { detail: z }));
      this.game.emitNoise(point, 12, { loudness: 0.4, source: 'impact' });
    }
  }

  /** follow the terrain: height from 4 wheel contacts, pitch & roll from their differences */
  #settle(dt) {
    const f = this.forward, rx = -f.z, rz = f.x, hb = CFG.wheelbase / 2, ht = CFG.track / 2;
    const h = (a, b) => this.heightAt(this.pos.x + f.x * a + rx * b, this.pos.z + f.z * a + rz * b);
    const fl = h(hb, -ht), fr = h(hb, ht), rl = h(-hb, -ht), rr = h(-hb, ht);
    const y = (fl + fr + rl + rr) / 4;
    const k = 1 - Math.exp(-12 * dt);
    this.pos.y += (y - this.pos.y) * k;
    this.pitch += (Math.atan2((fl + fr) / 2 - (rl + rr) / 2, CFG.wheelbase) - this.pitch) * k;
    this.roll += (Math.atan2((fl + rl) / 2 - (fr + rr) / 2, CFG.track) - this.roll) * k;
  }

  #sync() {
    const r = this.root;
    r.position.copy(this.pos);
    r.rotation.set(this.roll, this.yaw, this.pitch);
    r.updateMatrixWorld(true);
    const c = this.collider;
    c.matrix.copy(r.matrixWorld); c.inverse.copy(r.matrixWorld).invert();
    c.cx = this.pos.x; c.cz = this.pos.z; c.bottom = this.pos.y; c.top = this.pos.y + c.box.max.y;
  }

  #driveCamera(dt) {
    const c = this.controller, cam = this.camera;
    const seat = this.camMode === 'interior' ? CFG.seat : CFG.hood;
    cam.position.copy(this.root.localToWorld(_w.copy(seat)));
    const lookYaw = THREE.MathUtils.clamp(c.yaw, -1.9, 1.9), lookPitch = THREE.MathUtils.clamp(c.pitch, -0.7, 0.5);
    c.yaw = lookYaw; c.pitch = lookPitch;
    const bump = Math.min(1, Math.abs(this.speed) / 12) * 0.004;
    // Phase 8: the cab leans out of hard turns (smoothed), on top of the body roll
    const leanT = -this.steer * THREE.MathUtils.clamp(Math.abs(this.speed) / 14, 0, 1) * 0.07;
    this._lean = (this._lean ?? 0) + (leanT - (this._lean ?? 0)) * (1 - Math.exp(-5 * dt));
    cam.rotation.set(lookPitch + this.pitch * 0.9 + (Math.random() - 0.5) * bump, this.yaw - Math.PI / 2 + lookYaw, -this.roll * 0.8 + this._lean);
    cam.fov += (74 + Math.min(10, Math.abs(this.speed) * 0.5) - cam.fov) * (1 - Math.exp(-4 * dt)); cam.updateProjectionMatrix();
    // the survivor rides along: zombies track the driver's seat
    const p = this.root.localToWorld(_w.set(0, 0, -0.42));
    c.position.set(p.x, this.pos.y + 0.25, p.z);
  }

  // ---------------------------------------------------------------------------------
  serialize() {
    return { x: this.pos.x, z: this.pos.z, yaw: this.yaw, fuel: this.fuel, health: this.health, trunk: this.trunk.slice(), lights: this.lights };
  }
  restore(d) {
    if (!d) return;
    this.placeAt(d.x, d.z, d.yaw);
    this.fuel = d.fuel ?? this.fuel; this.health = d.health ?? 100; this.trunk = d.trunk ?? []; this.lights = !!d.lights;
  }
}
