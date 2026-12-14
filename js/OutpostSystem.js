// OutpostSystem.js – a claimable building down the road (outpost_shed.glb).
// Clear every zombie within `radius`, then press E at the shed to claim it for Materials.
// A claimed outpost: safe-zone bubble (no zombie spawns/respawns inside), +1 Food every dawn,
// a lantern and a flag so you can find it at night.
import * as THREE from 'three';

function flagTexture() {
  const c = document.createElement('canvas'); c.width = 128; c.height = 80;
  const x = c.getContext('2d');
  x.fillStyle = '#7a1c14'; x.fillRect(0, 0, 128, 80);
  x.fillStyle = 'rgba(0,0,0,.25)'; for (let i = 0; i < 6; i++) x.fillRect(0, i * 14, 128, 2);
  x.strokeStyle = '#e9e1d2'; x.lineWidth = 7; x.beginPath(); x.arc(64, 40, 22, 0, Math.PI * 2); x.stroke();
  x.beginPath(); x.moveTo(64, 14); x.lineTo(64, 66); x.moveTo(38, 40); x.lineTo(90, 40); x.stroke();
  const t = new THREE.CanvasTexture(c); t.colorSpace = THREE.SRGBColorSpace; return t;
}

export class OutpostSystem extends EventTarget {
  /**
   * @param {object} o { model, name, position, yaw, cost, radius, foodPerDay, game, hud, zombies, controller, camera, base, audio, scene }
   */
  constructor(o) {
    super();
    Object.assign(this, { cost: 6, radius: 22, safeRadius: 30, foodPerDay: 1, name: 'Route 9 Garage', ...o });
    this.claimed = false;
    this.center = new THREE.Vector3().copy(this.model.position);
    // v1.3: only the shed's outside shell offers "claim" – the door and the room inside have their own prompts
    this.meshes = []; (this.model.getObjectByName('Shell_NoCol') ?? this.model).traverse((m) => { if (m.isMesh) this.meshes.push(m); });
    this._ray = new THREE.Raycaster(); this._o = new THREE.Vector3(); this._d = new THREE.Vector3(); this._ePrev = false;
    this.flag = null;
  }

  hostiles() {
    let n = 0;
    for (const z of this.zombies.zombies) if (z.state !== 'Dead' && Math.hypot(z.pos.x - this.center.x, z.pos.z - this.center.z) < this.radius) n++;
    return n;
  }

  claim(free = false) {
    if (this.claimed) return { ok: false };
    if (!free) {
      if (this.hostiles() > 0) return { ok: false, why: 'Zombies nearby' };
      if (this.game.resources.materials < this.cost) return { ok: false, why: `Needs ${this.cost} Materials` };
      this.game.addResource('materials', -this.cost);
    }
    this.claimed = true;
    this.zombies.safeZones.push({ x: this.center.x, z: this.center.z, r: this.safeRadius });
    this.base.bonusFood += this.foodPerDay;
    this.#decorate();
    if (!free) { this.audio?.upgrade(); this.hud.banner('Outpost claimed', [this.name, `+${this.foodPerDay} Food every dawn · no zombies will spawn here`, 'The lantern is lit inside – rest there to recover']); }
    this.dispatchEvent(new CustomEvent('claimed'));
    return { ok: true };
  }

  #decorate() {
    // pole + cloth flag + warm lantern by the door
    const g = new THREE.Group(); g.name = 'OutpostFlag_NoCol';
    const pole = new THREE.Mesh(new THREE.CylinderGeometry(0.04, 0.05, 5, 8), new THREE.MeshStandardMaterial({ color: 0x5a5650, roughness: 0.6, metalness: 0.6 }));
    pole.position.y = 2.5; pole.castShadow = true; g.add(pole);
    const geo = new THREE.PlaneGeometry(1.4, 0.85, 12, 4); geo.translate(0.7, 0, 0);
    this.flagGeo = geo; this.flagBase = geo.attributes.position.array.slice();
    const cloth = new THREE.Mesh(geo, new THREE.MeshStandardMaterial({ map: flagTexture(), side: THREE.DoubleSide, roughness: 0.9 }));
    cloth.position.y = 4.5; cloth.castShadow = true; g.add(cloth);
    const local = new THREE.Vector3(3.6, 0.15, 3.2);
    g.position.copy(this.model.localToWorld(local.clone()));
    this.scene.add(g);
    const lamp = new THREE.PointLight(0xffb066, 6, 14, 1.8);
    lamp.position.copy(this.model.localToWorld(new THREE.Vector3(1.6, 2.4, 2.9)));
    this.scene.add(lamp);
    const bulb = new THREE.Mesh(new THREE.SphereGeometry(0.07, 10, 8), new THREE.MeshBasicMaterial({ color: new THREE.Color(4, 2.4, 1.1) }));
    bulb.position.copy(lamp.position); this.scene.add(bulb);
    this.flag = g; this.lamp = lamp;
  }

  update(dt, t, interact = true) {
    if (this.flagGeo) {   // flutter
      const p = this.flagGeo.attributes.position, b = this.flagBase;
      for (let i = 0; i < p.count; i++) {
        const x = b[i * 3], y = b[i * 3 + 1];
        p.setZ(i, Math.sin(x * 4 - t * 6 + y) * 0.08 * x);
      }
      p.needsUpdate = true;
      if (this.lamp) this.lamp.intensity = 5.5 + Math.sin(t * 9) * 0.3 + (Math.random() < 0.02 ? -3 : 0);
    }
    const c = this.controller;
    const e = c.keys.has('KeyE'), pressed = e && !this._ePrev; this._ePrev = e;
    if (!c.enabled || !interact) return;
    this.camera.getWorldPosition(this._o); this.camera.getWorldDirection(this._d);
    this._ray.set(this._o, this._d); this._ray.far = 4;
    if (!this._ray.intersectObjects(this.meshes, false).length) return;
    if (this.claimed) { this.hud.prompt(`Outpost · ${this.name}`, `+${this.foodPerDay} Food each dawn · safe zone · shelter inside`, null); return; }
    const n = this.hostiles();
    if (n > 0) { this.hud.prompt(`${this.name} — clear the area`, `${n} zombie${n === 1 ? '' : 's'} still within ${this.radius} m`, null); return; }
    if (this.game.resources.materials < this.cost) { this.hud.prompt(`Claim ${this.name}`, `Needs ${this.cost} Materials (you have ${this.game.resources.materials})`, null); return; }
    this.hud.prompt(`<kbd>E</kbd> — claim outpost (${this.cost} Materials)`, `+${this.foodPerDay} Food every dawn · blocks zombie spawns`, 'interact');
    if (pressed) this.claim();
  }

  serialize() { return { claimed: this.claimed }; }
  restore(d) { if (d?.claimed) this.claim(true); }
}
