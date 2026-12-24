// VehicleSystem.js – drivable rusted pickup (pickup_truck.glb) – v1.5: + police cruisers (police_cruiser.glb, profile
// 'cruiser': faster, 2-rucksack trunk (v1.7; the pickup's bed holds 4), lightbar + siren on H / the mobile Siren button) and VehicleFleet, which looks
// like the old single `vehicle` to the rest of the game (it forwards to whichever vehicle you are driving / last drove).
//   E at a door: get in / out · WASD drive · Space brake · F headlights · C interior/hood camera
//   Fuel drains while driving (auto top-up from Fuel resources when you get in below 50 %)
//   Engine noise emits NoiseEvents · hitting zombies at speed launches/kills them
//   E at the tailgate: store / take rucksacks (up to 4)
//   Phase 7: condition can hit 0 % (wrecked – the engine won't start). Hold E at the front hood with a Vehicle Toolkit
//   (crafted at the Workshop) to repair it to 100 %.
import * as THREE from 'three';
import { WORLD_BOUNDS, surfaceAt, roadQuery } from './CityLayout.js';   // v1.9: the whole map – suburbs, Route 9 North, the farm, Pine Creek
import { smokeLevel, steerPull, crankTime, sputter } from './TripCosts.js';   // v3.0.5: what a hard trip does to a car

const _pp = new THREE.Vector3();   // v3.0.5: engine puff spot

export const CFG = {
  label: 'Truck', noun: 'bed', id: 'truck',
  maxSpeed: 21, reverseMax: 6, accel: 7.5, brake: 15, handbrake: 20, reverseAccel: 4.5,
  drag: 0.28, roll: 1.4, wheelbase: 3.05, track: 1.64, maxSteer: 0.55, steerRate: 2.6,
  wheelRadius: 0.38, fuelBurn: 0.32, idleBurn: 0.025, trunkSize: 4,
  seat: new THREE.Vector3(-0.08, 1.52, -0.42), hood: new THREE.Vector3(2.15, 1.48, 0),
  exit: new THREE.Vector3(0.25, 0, -2.0), exitAlt: new THREE.Vector3(0.25, 0, 2.0),
  lamp: [2.62, 0.83, 0.7], hoodX: 1.3, trunkX: -0.75, bedSacks: true, siren: false,
  passenger: [-0.3, -0.14, 0.42], bodyTop: 1.8,
};
/** v1.5: the drivable police cruiser – quicker and lighter, a lightbar and a siren. v1.7: the trunk takes 2 rucksacks */
export const CRUISER = {
  ...CFG, label: 'Police cruiser', noun: 'trunk', id: 'cruiser',
  maxSpeed: 28, reverseMax: 7, accel: 9.6, brake: 17, handbrake: 22, reverseAccel: 5.2, drag: 0.25, roll: 1.3,
  wheelbase: 2.8, track: 1.54, maxSteer: 0.52, steerRate: 2.9, wheelRadius: 0.33, fuelBurn: 0.36, idleBurn: 0.03, trunkSize: 2,
  seat: new THREE.Vector3(-0.25, 1.17, -0.38), hood: new THREE.Vector3(1.55, 1.62, 0),
  exit: new THREE.Vector3(-0.2, 0, -1.95), exitAlt: new THREE.Vector3(-0.2, 0, 1.95),
  lamp: [2.44, 0.66, 0.62], hoodX: 1.6, trunkX: -1.6, bedSacks: false, siren: true,
  passenger: [-0.35, 0.18, 0.38], bodyTop: 1.45,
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
  constructor({ scene, model, camera, controller, game, hud, audio, zombies, particles, heightAt, base = null, cfg = CFG, name = null }) {
    super();
    Object.assign(this, { scene, root: model, camera, controller, game, hud, audio, zombies, particles, heightAt, base, cfg });
    this.name = name ?? cfg.label;
    this.siren = false; this._sirenT = 0;
    this.pos = new THREE.Vector3(); this.yaw = 0; this.pitch = 0; this.roll = 0;
    this.speed = 0; this.steer = 0; this.throttle = 0;
    this.fuel = 70; this.health = 100; this.trunk = [];
    this.driving = false; this.lights = false; this.camMode = 'interior';
    this._ePrev = false; this._noiseT = 0; this._spin = 0; this._hitCd = new Map();
    this._pullDir = Math.random() < 0.5 ? -1 : 1; this._crank = 0; this._cough = 0; this._coughT = 1.5; this._puffT = 0;   // v3.0.5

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
      // v2.1: stylized cars (cfg.sharedLights) carry no SpotLights of their own – VehicleFleet lends the one shared pair
      // to whichever of them you drive, so the scene's light count (and every shader) never changes
      const s = cfg.sharedLights ? null : new THREE.SpotLight(0xfff2d8, 0, 55, 0.5, 0.45, 1.4);
      if (s) { s.position.set(cfg.lamp[0], cfg.lamp[1], z * cfg.lamp[2] / 0.7); s.target.position.set(14, -0.4, z * 1.4); model.add(s, s.target); }
      const b = beam(10, 0.42); b.position.set(cfg.lamp[0], cfg.lamp[1], z * cfg.lamp[2] / 0.7); b.rotation.set(0, -z * 0.04, -0.04); model.add(b);
      this.spots.push({ s, b });
    }
    // rucksacks visible in the bed
    const sackGeo = new THREE.SphereGeometry(0.28, 12, 8); sackGeo.scale(1, 0.62, 0.8);
    this.sacks = (cfg.bedSacks ? [[-1.15, 0.36], [-1.15, -0.36], [-2.0, 0.36], [-2.0, -0.36]] : []).map(([x, z]) => {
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
    box.max.y = Math.max(box.max.y, cfg.bodyTop);
    this.collider = { box, matrix: new THREE.Matrix4(), inverse: new THREE.Matrix4(), top: cfg.bodyTop, bottom: 0, cx: 0, cz: 0, reach: 3.2, vehicle: true };
    controller.colliders.push(this.collider);
    // v1.5 lightbar: per-car copies of the red / blue lens materials (they flash with the siren)
    this.barMats = [];
    model.getObjectByName('Lightbar')?.traverse((o) => {
      if (!o.isMesh || !/Light(Red|Blue)/.test(o.material?.name ?? '')) return;
      o.material = o.material.clone(); o.material.emissiveIntensity = 0; this.barMats.push(o.material);
    });
    this.lightbar = model.getObjectByName('Lightbar') ?? null;
  }

  get forward() { return _v.set(Math.cos(this.yaw), 0, -Math.sin(this.yaw)); }
  get speedKmh() { return Math.abs(this.speed) * 3.6; }

  placeAt(x, z, yaw) { this.pos.set(x, 0, z); this.yaw = yaw; this.speed = 0; this.#settle(1); this.#sync(); }

  /** v2.2: take a (cheat-spawned) vehicle out of the world: collider, scene graph and its own cloned materials.
   *  The model's geometry is shared with the ModelLoader cache and the other copies, so it is never disposed here. */
  dispose() {
    if (this.driving) this.exit();
    const i = this.controller.colliders.indexOf(this.collider); if (i >= 0) this.controller.colliders.splice(i, 1);
    this.root.removeFromParent?.() ?? this.scene.remove(this.root);
    for (const m of [...this.lensMats, ...this.barMats]) m.dispose?.();
    for (const sk of this.sacks) { sk.material.dispose?.(); }
    this.sacks[0]?.geometry.dispose?.();
    this.disposed = true;
  }

  // ---------------------------------------------------------------------------------
  toggleLights() { this.lights = !this.lights; this.audio?.click(); }
  toggleCamera() { this.camMode = this.camMode === 'interior' ? 'hood' : 'interior'; }

  enter() {
    if (this.driving || this.game.dead) return;
    if (this.game.rucksack) {
      if (this.trunk.length < this.cfg.trunkSize) { this.trunk.push(this.game.rucksack); this.game.setRucksack(null); this.hud.toast(`Rucksack thrown in the ${this.cfg.noun}`); }
    }
    if (this.fuel < 50 && this.game.resources.fuel > 0) this.refuel();
    if (this.health <= 0) this.hud.toast('The engine is wrecked — repair it at the hood with a Vehicle Toolkit', true);
    if (this.cfg.siren && !this._sirenTold) { this._sirenTold = true; this.hud.toast(`Police cruiser — ${this.touch ? 'the SIREN button' : 'H'} toggles the siren & lightbar (draws every zombie for blocks)`); }
    this.driving = true;
    this._lookYaw0 = this.controller.yaw;
    this.controller.yaw = 0; this.controller.pitch = 0;
    this.controller.movementLocked = true;
    this._crank = crankTime(this.health);   // v3.0.5: a badly hurt engine has to be cranked first
    if (this._crank) this.hud.toast('The engine turns over… and over…');
    else if (this.health > 0) this.audio?.engineStart();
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
    const tryLocal = [this.cfg.exit, this.cfg.exitAlt, new THREE.Vector3(-3.6, 0, 0), new THREE.Vector3(3.6, 0, 0)];
    for (const l of tryLocal) {
      const p = this.root.localToWorld(l.clone());
      if (!this.#blocked(p)) { this.#placePlayer(p); return; }
    }
    this.#placePlayer(this.root.localToWorld(this.cfg.exit.clone()));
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
  /** v1.7: metres from `p` to the nearer door (driver or passenger side), measured on the ground */
  doorDistance(p) {
    let best = Infinity;
    for (const l of [this.cfg.exit, this.cfg.exitAlt]) {
      const d = this.root.localToWorld(_l.copy(l));
      best = Math.min(best, Math.hypot(d.x - p.x, d.z - p.z));
    }
    return best;
  }

  /** v1.8: standing behind the vehicle, within ~2.4 m of the tailgate / trunk lid */
  nearTrunk(p) {
    if (this.driving) return false;
    const l = this.root.worldToLocal(_l.set(p.x, this.root.position.y + 0.8, p.z));
    const back = this.cfg.rearX ?? (this.cfg.trunkX - 1.6);   // rear bumper ≈ 1.6 m behind where the trunk zone starts
    return l.x < this.cfg.trunkX && l.x > back - 2.4 && Math.abs(l.z) < 1.6;
  }
  /** v1.8: stow / take a rucksack (one place for the ray path and the proximity path; PC E and the mobile USE button) */
  #trunk(pressed) {
    const n = this.trunk.length, r = this.game.rucksack, C = this.cfg, where = `${C.label} ${C.noun}`, cap = `${where} ${n}/${C.trunkSize}`;
    const key = this.touch ? 'USE' : '<kbd>E</kbd>';
    if (r && n < C.trunkSize) {
      this.#say(`${key} — stow ${r.label} rucksack in the ${C.noun}`, cap);
      if (pressed) { this.trunk.push(r); this.game.setRucksack(null); this.audio?.rucksack(false); this.hud.toast(`Stowed ${r.label} — ${where} ${n + 1}/${C.trunkSize}`); this.dispatchEvent(new CustomEvent('trunk')); }
    } else if (!r && n > 0) {
      const top = this.trunk[n - 1];
      this.#say(`${key} — take ${top.label} rucksack ×${top.amount}`, cap);
      if (pressed) { this.game.setRucksack(this.trunk.pop()); this.audio?.rucksack(true); this.hud.toast(`Took ${top.label} ×${top.amount} — ${where} ${n - 1}/${C.trunkSize}`); this.dispatchEvent(new CustomEvent('trunk')); }
    } else this.#say(r ? `${where} is full (${n}/${C.trunkSize})` : `${where} — empty`, `Holds ${C.trunkSize} rucksack${C.trunkSize > 1 ? 's' : ''}`);
  }

  /** v1.7: vehicle prompts use kind 'vehicle' so ScavengeSystem leaves them alone; each vehicle clears its own */
  #say(main, sub = '') { this._said = true; this.hud.prompt(main, sub, 'vehicle'); }

  /** v1.8: one on-foot interaction tick (used by update(); public for tests / tools) */
  interactOnFoot(pressed, held = false) { this.#interact(pressed, held); }

  #interact(pressed, held = false) {
    this._said = false;
    this.#interactInner(pressed, held);
    if (!this._said && this._prompted && this.hud.promptKind === 'vehicle') this.hud.prompt(null);
    this._prompted = this._said;
  }

  #interactInner(pressed, held = false) {
    if (this.game.dead) return;
    const cam = this.camera; cam.getWorldPosition(_w); cam.getWorldDirection(_v);
    const ray = this._ray ?? (this._ray = new THREE.Raycaster());
    ray.set(_w, _v); ray.far = 3.2;
    const hit = ray.intersectObjects(this.meshes, false)[0];
    if (!hit) {
      // v1.8: standing at the back of the truck / cruiser works without aiming at the tailgate (mobile especially)
      if (this.nearTrunk(this.controller.position) && (!this.hud.promptKind || this.hud.promptKind === 'vehicle')) { this.#trunk(pressed); return; }
      // v1.7: no pinpoint aim needed – within 3.5 m of either door, E gets you in (the collider can keep you a step away)
      if (this.doorDistance(this.controller.position) > 3.5 || (this.hud.promptKind && this.hud.promptKind !== 'vehicle')) return;
      this.#say(`<kbd>E</kbd> — drive${this.cfg.siren ? ' the police cruiser' : ''}`, `${this.cfg.label} · fuel ${Math.round(this.fuel)}%`, 'interact');
      if (pressed) this.enter();
      return;
    }
    const local = this.root.worldToLocal(hit.point.clone());
    const kind = 'interact';
    if (local.x > this.cfg.hoodX) {   // Phase 7: front hood – repairs
      const hp = Math.round(this.health), kits = this.game.inventory?.toolkit ?? 0;
      const L = this.cfg.label;
      if (hp >= 100) { this.#say(`${L} · engine & body 100%`, 'Nothing to fix', null); this._repairT = 0; return; }
      if (kits <= 0) { this.#say(`${L} · condition ${hp}%${hp <= 0 ? ' · WRECKED' : ''}`, 'Craft a Vehicle Toolkit at the Workshop (Tab menu) to repair it', null); this._repairT = 0; return; }
      this.#say(`<kbd>E</kbd> hold — repair the ${L.toLowerCase()} (${hp}%)`, `Uses 1 Vehicle Toolkit (${kits} carried) · noisy work`, 'interact');
      if (held) {
        this._repairT = (this._repairT ?? 0) + (this._dt ?? 1 / 60);
        this._ratchetT = (this._ratchetT ?? 0) - (this._dt ?? 1 / 60);
        if (this._ratchetT <= 0) { this._ratchetT = 0.45; this.audio?.ratchet(); this.game.emitNoise(this.pos, 14, { loudness: 0.4, source: 'impact' }); }
        this.hud.progress(this._repairT / 3);
        if (this._repairT >= 3) {
          this._repairT = 0; this.hud.progress(0);
          this.game.addItem('toolkit', -1); this.repair(true);
          this.hud.toast(`${this.cfg.label} repaired — engine and body back to 100%`);
          this.audio?.upgrade?.();
        }
      } else if (this._repairT > 0) { this._repairT = 0; this.hud.progress(0); }
      return;
    }
    this._repairT = 0;
    if (local.x < this.cfg.trunkX) { this.#trunk(pressed); return; }
    const fuelTxt = `Fuel ${Math.round(this.fuel)}% · ${this.game.resources.fuel} can${this.game.resources.fuel === 1 ? '' : 's'} at hand`;
    this.#say(`<kbd>E</kbd> — drive${this.cfg.siren ? ' the police cruiser' : ''}`, fuelTxt + (this.fuel < 50 && this.game.resources.fuel > 0 ? ' · will top up' : ''), kind);
    if (pressed) this.enter();
  }

  // ---------------------------------------------------------------------------------
  update(dt, { paused = false, noInteract = false } = {}) {
    this._dt = dt;
    const k = this.controller.keys;
    const e = k.has('KeyE'), pressed = e && !this._ePrev; this._ePrev = e;
    if (paused) { this.#sync(); return; }
    this.#sirenTick(dt);
    if (!this.driving) {
      if (this.controller.enabled && !noInteract) this.#interact(pressed, e);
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
      // v3.0.5: cranking a hurt engine; a nearly dry tank coughs under throttle
      if (this._crank > 0) { gas = 0; this._crank -= dt; if (this._crank <= 0) { this._crank = 0; if (alive) { this.audio?.engineStart(); this.hud.toast('…it catches'); } } }
      if (this._cough > 0) { this._cough -= dt; gas = 0; }
      else if (gas && (this._coughT -= dt) <= 0) {
        this._coughT = 1.1 + Math.random(); this._cough = sputter(this.fuel);
        if (this._cough && !this._coughTold) { this._coughTold = true; this.hud.toast('The tank is nearly dry — the engine is coughing', true); }
      }
    }
    const engine = this.driving && alive && hasFuel && !(this._crank > 0);
    this.throttle += ((gas || (rev && this.speed < 0.5) ? 1 : 0) - this.throttle) * (1 - Math.exp(-6 * dt));

    // longitudinal
    let v = this.speed;
    // v2.1 off-road: what's under the tyres (sampled ~5×/s). Grass and meadow are slow and draggy; dirt roads in between;
    // the Jeep (cfg.offroad) shrugs most of it off.
    this._surfT = (this._surfT ?? 0) - dt;
    if (this._surfT <= 0) {
      this._surfT = 0.2;
      const q = roadQuery(this.pos.x, this.pos.z), sf = surfaceAt(this.pos.x, this.pos.z);
      this._surf = q && q.d <= q.road.half + q.road.shoulder ? (q.road.dirt ? 'dirt' : 'road') : sf === 'street' || sf === 'sidewalk' || sf === 'alley' || sf === 'lot' ? 'road' : 'grass';
    }
    const OFF = this.cfg.offroad ? { road: 1, dirt: 0.97, grass: 0.9 } : { road: 1, dirt: 0.86, grass: 0.66 };
    this.surfFactor = OFF[this._surf ?? 'road'];
    const vmax = this.cfg.maxSpeed * (0.55 + 0.45 * this.health / 100) * this.surfFactor;
    if (gas) v += (v < -0.3 ? this.cfg.brake : this.cfg.accel * Math.max(0, 1 - Math.max(0, v) / vmax)) * dt;
    if (rev) { if (v > 0.5) v -= this.cfg.brake * dt; else if (engine) v = Math.max(-this.cfg.reverseMax, v - this.cfg.reverseAccel * dt); }
    if (brake) v -= Math.sign(v) * Math.min(Math.abs(v), this.cfg.handbrake * dt);
    const resist = v * (this.cfg.drag + (this._surf === 'grass' ? (this.cfg.offroad ? 0.06 : 0.22) : this._surf === 'dirt' ? 0.05 : 0)) * dt + Math.sign(v) * (gas || rev ? 0.2 : this.cfg.roll) * dt;
    v = Math.abs(resist) > Math.abs(v) ? 0 : v - resist;
    // v1.9: hills – climbing slows you, descending pulls you on; a parked / idling vehicle holds on its brake
    if (Math.abs(v) > 0.5 || gas || rev) v -= 9.81 * Math.sin(this.pitch) * 0.42 * dt;
    this.speed = v;
    // v1.1: tire screech when braking hard (or slamming into reverse) at speed, plus hard cornering
    const hardBrake = (brake || (rev && v > 0.5)) ? Math.min(1, Math.max(0, Math.abs(v) - 4) / 10) : 0;
    const corner = Math.max(0, Math.abs(this.steer) / this.cfg.maxSteer - 0.6) * Math.max(0, Math.abs(v) - 12) / 9;
    this.audio?.setSkid?.(this.driving ? Math.min(1, hardBrake + corner) : 0);

    // steering (less lock at speed)
    const lock = this.cfg.maxSteer * (1 - 0.55 * Math.min(1, Math.abs(v) / this.cfg.maxSpeed));
    const pull = this._pullDir * steerPull(this.health) * Math.min(1, Math.abs(v) / 6);   // v3.0.5: a beaten-up car pulls to one side
    this.steer += (steerIn * lock + pull - this.steer) * (1 - Math.exp(-this.cfg.steerRate * 2 * dt));
    this.yaw += (v / this.cfg.wheelbase) * Math.tan(this.steer) * dt;
    const f = this.forward;
    this.pos.x += f.x * v * dt; this.pos.z += f.z * v * dt;

    this.#collide(dt);
    this.#roadkill();
    this.#settle(dt);

    // fuel, engine noise, audio
    if (engine) {
      this.fuel = Math.max(0, this.fuel - (this.cfg.idleBurn + this.cfg.fuelBurn * (gas ? 1 : 0)) * dt);
      if (this.fuel === 0) { this.hud.toast('Out of fuel — the engine coughs and dies', true); this.audio?.engineStop(); }
      if (this.fuel < 15 && !this._lowTold) { this._lowTold = true; this.hud.toast(`Fuel low — ${Math.round(this.fuel)}% in the tank`, true); }   // v3.0.5
      else if (this.fuel > 20) { this._lowTold = false; this._coughTold = false; }
      this._noiseT -= dt;
      if (this._noiseT <= 0) { this.game.emitNoise(this.pos, 16 + Math.abs(v) * 1.3, { loudness: 0.55, source: 'engine' }); this._noiseT = 0.6; }
      this.audio?.engineUpdate(Math.abs(v) / this.cfg.maxSpeed, this.throttle);
    }

    // v3.0.5: a hurt engine steams, a dying one smokes black (driving it, or a wreck close to you)
    const sm = smokeLevel(this.health);
    if (sm && this.particles?.enginePuff && this.root.visible && (engine || (this.health <= 0 && Math.hypot(this.pos.x - this.controller.position.x, this.pos.z - this.controller.position.z) < 50))) {
      if ((this._puffT -= dt) <= 0) {
        this._puffT = sm === 2 ? 0.09 : 0.16;
        const fx = Math.cos(this.yaw), fz = -Math.sin(this.yaw), hx = this.cfg.hoodX ?? 1.3;
        _pp.set(this.pos.x + fx * hx, this.pos.y + (this.cfg.bodyTop ?? 1.7) - 0.45, this.pos.z + fz * hx);
        this.particles.enginePuff(_pp, sm === 2, -fx * v * 0.6, -fz * v * 0.6);
      }
    }

    // wheels
    this._spin += (v / this.cfg.wheelRadius) * dt;
    this.wheels.forEach((w, i) => { if (!w) return; w.rotation.z = -this._spin; w.rotation.y = i < 2 ? this.steer : 0; });

    // lights
    const on = this.lights && alive;
    for (const { s, b } of this.spots) { if (s) s.intensity = on ? 140 : 0; b.material.uniforms.uOpacity.value = on ? 0.05 : 0; b.visible = on; }
    for (const m of this.lensMats) m.emissiveIntensity = on ? 3 : 0;
    this.sacks.forEach((s, i) => {   // (pickup bed only)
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
    // v1.9: clamp to the real world bounds (was a ±300 m square from v1.5 – Route 9 North runs to z 780)
    const W = WORLD_BOUNDS, m = 2.5;
    this.pos.x = THREE.MathUtils.clamp(this.pos.x, W.x0 + m, W.x1 - m); this.pos.z = THREE.MathUtils.clamp(this.pos.z, W.z0 + m, W.z1 - m);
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

  /** v2.6: outside damage (gunfire / a crowbar from someone on foot) – same wear and the same "wrecked" event as crashes */
  damage(n, { source = 'gun' } = {}) {
    if (!(n > 0) || this.disposed) return 0;
    const before = this.health; this.#hurt(n);
    this.lastHit = { source, t: performance.now() };
    return before - this.health;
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
      else this.zombies.damage(z, Math.abs(v) * 14, point, dir, false, null, 'vehicle');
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
    const f = this.forward, rx = -f.z, rz = f.x, hb = this.cfg.wheelbase / 2, ht = this.cfg.track / 2;
    const h = (a, b) => this.heightAt(this.pos.x + f.x * a + rx * b, this.pos.z + f.z * a + rz * b);
    const fl = h(hb, -ht), fr = h(hb, ht), rl = h(-hb, -ht), rr = h(-hb, ht);
    // v1.9: no bottoming out on crests and ditch edges – the belly (centre) and both bumpers keep their clearance
    const mid = h(0, 0), nose = h(hb + 0.85, 0), tail = h(-hb - 0.85, 0), clr = this.cfg.clearance ?? 0.22;
    const avg = (fl + fr + rl + rr) / 4;
    const y = Math.max(avg, mid - clr, (nose + tail) / 2 - clr * 1.4);
    const front = Math.max((fl + fr) / 2, nose - clr * 1.6), rear = Math.max((rl + rr) / 2, tail - clr * 1.6);
    // faster settling at speed so the body tracks rolling hills instead of floating over them; never snaps on a curb
    const k = 1 - Math.exp(-(12 + Math.min(10, Math.abs(this.speed) * 0.5)) * dt);
    const dy = y - this.pos.y;
    this.pos.y += THREE.MathUtils.clamp(dy * k, -6 * dt, 6 * dt) + (Math.abs(dy) > 1.2 ? dy * 0.5 : 0);   // big gaps (teleport / restore) close fast
    // v2.1: rough ground shakes the body a little (more off the road, less in the Jeep, nothing when stopped)
    this._odo = (this._odo ?? 0) + Math.abs(this.speed) * dt;
    const rough = (this._surf === 'grass' ? 1 : this._surf === 'dirt' ? 0.5 : 0) * (this.cfg.offroad ? 0.45 : 1) * Math.min(1, Math.abs(this.speed) / 8);
    const bumpP = rough * 0.018 * Math.sin(this._odo * 1.9) * Math.sin(this._odo * 0.37), bumpR = rough * 0.022 * Math.sin(this._odo * 1.3 + 1.1);
    const tp = THREE.MathUtils.clamp(Math.atan2(front - rear, this.cfg.wheelbase) + bumpP, -0.5, 0.5);
    const tr = THREE.MathUtils.clamp(Math.atan2((fl + rl) / 2 - (fr + rr) / 2, this.cfg.track) + bumpR, -0.45, 0.45);
    this.pitch += (tp - this.pitch) * k;
    this.roll += (tr - this.roll) * k;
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
    const seat = this.camMode === 'interior' ? this.cfg.seat : this.cfg.hood;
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
  /** v1.5: siren + lightbar (cruisers). Keeps wailing after you get out – that's the point: a lure. */
  toggleSiren(on = !this.siren) {
    if (!this.cfg.siren) return false;
    this.siren = !!on; this._sirenT = 0;
    this.audio?.click?.();
    this.audio?.policeSiren?.(this, this.siren, this.#hearDist());
    this.dispatchEvent(new CustomEvent('siren', { detail: this.siren }));
    return true;
  }
  #hearDist() { const p = this.controller.position; return Math.min(1, Math.hypot(p.x - this.pos.x, p.z - this.pos.z) / 120); }
  #sirenTick(dt) {
    if (!this.cfg.siren) return;
    const t = (this._flashT = (this._flashT ?? 0) + dt);
    const phase = Math.floor(t * 6) % 4;                  // wig-wag: red red blue blue
    for (const m of this.barMats) {
      const red = m.name === 'LightRed';
      m.emissiveIntensity = this.siren ? ((red ? phase < 2 : phase >= 2) ? 5 : 0.25) : 0;
    }
    if (!this.siren) return;
    this._sirenT -= dt;
    if (this._sirenT <= 0) {                            // a huge NoiseEvent every half second – zombies rush it
      this._sirenT = 0.5;
      this.game.emitNoise(this.pos.clone().setY(this.pos.y + 1.4), 85, { loudness: 1, source: 'siren' });
    }
    this.audio?.policeSiren?.(this, true, this.#hearDist());
  }
  /** lightbar world position (for the shared flashing light) */
  barWorld(out) { return this.lightbar ? this.lightbar.getWorldPosition(out) : out.copy(this.pos).setY(this.pos.y + 1.5); }

  serialize() {
    return { x: this.pos.x, z: this.pos.z, yaw: this.yaw, fuel: this.fuel, health: this.health, trunk: this.trunk.slice(), lights: this.lights, siren: this.siren ? 1 : 0 };
  }
  restore(d) {
    if (!d) return;
    this.placeAt(d.x, d.z, d.yaw);
    this.fuel = d.fuel ?? this.fuel; this.health = d.health ?? 100; this.trunk = Array.isArray(d.trunk) ? d.trunk.slice(0, this.cfg.trunkSize) : []; this.lights = !!d.lights;
    if (this.cfg.siren) { this.siren = !!d.siren; this._sirenT = 0; if (!this.siren) this.audio?.policeSiren?.(this, false); }   // quietly (no toast / save on load)
  }
}

// =====================================================================================
/**
 * v1.5: every drivable vehicle behind one object with the old single-vehicle API (driving, pos, yaw, speed, fuel,
 * health, trunk, lights, enter/exit/crash/roadkill events …). It forwards to the vehicle you are driving – or the one
 * you drove last – so HUD, map, followers, mobile controls and saves keep working unchanged.
 */
export class VehicleFleet extends EventTarget {
  constructor(list, { scene }) {
    super();
    this.list = list; this.active = list[0];
    for (const v of list) this.#wire(v);
    // one shared flashing light for whichever siren is closest (constant light count: no shader recompiles)
    this.flash = new THREE.PointLight(0xff2020, 0, 26, 1.6); this.flash.castShadow = false; this.flash.name = 'SirenLight';
    scene.add(this.flash);
    // v2.1: one shared headlight pair for the stylized cars (constant light count)
    this.shared = [-0.7, 0.7].map((z) => { const s = new THREE.SpotLight(0xfff2d8, 0, 55, 0.5, 0.45, 1.4); s.name = 'SharedHeadlight'; s._z = z; scene.add(s, s.target); return s; });
  }
  #wire(v) {
    for (const type of ['enter', 'exit', 'crash', 'roadkill', 'trunk', 'wrecked', 'repaired', 'siren']) {
      v.addEventListener(type, (e) => { if (type === 'enter') this.active = v; if (v.disposed) return; this.dispatchEvent(new CustomEvent(type, { detail: e.detail })); });
    }
  }
  /** v2.2: cheat-spawned vehicles join the fleet at the end (never saved – see serialize) */
  add(v) { this.list.push(v); this.#wire(v); return v; }
  remove(v) {
    const i = this.list.indexOf(v); if (i <= 0) return false;   // the pickup always stays
    if (v.driving) v.exit();
    this.list.splice(i, 1); v.dispose();
    if (this.active === v) this.active = this.truck;
    return true;
  }
  get truck() { return this.list[0]; }
  get cruisers() { return this.list.filter((v) => v.cfg.siren); }
  get driving() { return this.list.some((v) => v.driving); }
  get root() { return this.active.root; } get pos() { return this.active.pos; } get yaw() { return this.active.yaw; }
  get speed() { return this.active.speed; } get speedKmh() { return this.active.speedKmh; } get cfg() { return this.active.cfg; }
  get fuel() { return this.active.fuel; } set fuel(v) { this.active.fuel = v; }
  get health() { return this.active.health; } get trunk() { return this.active.trunk; } get lights() { return this.active.lights; }
  get siren() { return !!this.active.siren; } get label() { return this.active.cfg.label; }
  exit() { this.active.exit(); }
  toggleCamera() { this.active.toggleCamera(); }
  toggleLights() { this.active.toggleLights(); }
  toggleSiren() { return this.active.driving ? this.active.toggleSiren() : false; }
  refuel() { return this.active.refuel(); }
  repair(full = true) { this.active.repair(full); }
  /** relocate (old saves / stuck) – the pickup */
  placeAt(x, z, yaw) { this.truck.placeAt(x, z, yaw); }
  placePlayerBeside() { this.active.placePlayerBeside(); }
  /** v1.7: the closest vehicle whose driver or passenger door is within `r` m of `p` (mobile ENTER button) */
  enterable(p, r = 3.5) { let best = null, bd = r; for (const v of this.list) { if (v.driving) continue; const d = v.doorDistance(p); if (d <= bd) { bd = d; best = v; } } return best; }
  nearestCruiser(p) { let best = null, bd = Infinity; for (const v of this.cruisers) { const d = Math.hypot(v.pos.x - p.x, v.pos.z - p.z); if (d < bd) { bd = d; best = v; } } return best; }

  update(dt, o = {}) {
    const drv = this.list.find((v) => v.driving);
    for (const v of this.list) {
      if (drv && v !== drv) { v.update(dt, { ...o, noInteract: true }); continue; }
      v.update(dt, o);
      if (!drv && v.driving) break;                   // just got into this one: the others skip this frame's E
    }
    // v2.1: shared headlights follow the stylized car being driven (or the nearest lit one)
    const lit = drv?.cfg.sharedLights && drv.lights ? drv : this.list.find((v) => v.cfg.sharedLights && v.lights && !this.list.some((u) => u.driving && u !== v));
    for (const s of this.shared) {
      if (lit) {
        const L = lit.cfg.lamp; lit.root.updateMatrixWorld();
        s.position.set(L[0], L[1], s._z * L[2] / 0.7).applyMatrix4(lit.root.matrixWorld); s.target.position.set(14, -0.4, s._z * 1.4).applyMatrix4(lit.root.matrixWorld);
        s.target.updateMatrixWorld(); s.intensity = 140;
      } else if (s.intensity) s.intensity = 0;
    }
    // shared lightbar light: the nearest wailing cruiser within 60 m
    let best = null, bd = 60; const p = this.list[0].controller.position;
    for (const v of this.cruisers) { if (!v.siren) continue; const d = Math.hypot(v.pos.x - p.x, v.pos.z - p.z); if (d < bd) { bd = d; best = v; } }
    if (best) {
      best.barWorld(this.flash.position); this.flash.position.y += 0.4;
      const ph = Math.floor((best._flashT ?? 0) * 6) % 4;
      this.flash.color.setHex(ph < 2 ? 0xff1a1a : 0x2040ff); this.flash.intensity = o.lowFx ? 0 : 14;
    } else if (this.flash.intensity) this.flash.intensity = 0;
  }

  /** plain JSON. The pickup's own fields stay at the top level (older saves / relocation checks read x / z). */
  serialize() {
    const t = this.truck.serialize();
    const kept = this.list.filter((v) => !v.spawned && !v.rosterId);   // v2.2: cheat-spawned vehicles are not part of the save · v2.6: roster cars save under `vr`
    return { ...t, fleet: kept.slice(1).map((v) => v.serialize()), active: Math.max(0, kept.indexOf(this.active)) };
  }
  restore(d) {
    if (!d) return;
    this.truck.restore(d);
    if (Array.isArray(d.fleet)) d.fleet.forEach((s, i) => { if (s && this.list[i + 1]) this.list[i + 1].restore(s); });
    this.active = this.list[Math.max(0, Math.min(this.list.length - 1, d.active | 0))] ?? this.truck;
  }
}

/** v2.6: WeaponSystem.extraTargets = Plague Hearts + vehicles (meshes() / hitObject(), see PlagueHeartSystem) */
export function makeHitTargets({ hearts, vehicles, player, particles: fx }) {
  const cache = new Map();   // vehicle → its meshes
  const meshesOf = (v) => { let m = cache.get(v); if (!m || m.root !== v.root) { m = { root: v.root, list: [] }; v.root.traverse((o) => { if (o.isMesh) { o.userData.vehicle = v; m.list.push(o); } }); cache.set(v, m); } return m.list; };
  const K = { melee: 0.04, heavy: 0.05, shotgun: 0.05, pistol: 0.06, gun: 0.06 };
  return {
    meshes() {
      const out = [...(hearts?.meshes?.() ?? [])], p = player();
      for (const v of vehicles()) { if (v.driving || v.disposed || !v.root?.visible) continue; if (Math.hypot(v.pos.x - p.x, v.pos.z - p.z) > 90) continue; out.push(...meshesOf(v)); }
      return out;
    },
    hitObject(obj, amount, point, dir, kind = 'gun') {
      if (hearts?.hitObject?.(obj, amount, point, dir, kind)) return true;
      const v = obj?.userData?.vehicle; if (!v || v.driving) return false;
      v.damage(amount * (K[kind] ?? 0.06), { source: kind });
      fx?.sparkBurst?.(point, dir ? dir.clone().negate() : new THREE.Vector3(0, 1, 0), kind === 'melee' ? 14 : 8);
      return true;
    },
  };
}
