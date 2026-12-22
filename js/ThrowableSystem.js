// ThrowableSystem.js – Phase 7 throwables.
//
//   G (PC) / Throw button (touch): throw the selected item · B / long-press Throw: switch Molotov ↔ Firecrackers
//   • Molotov Cocktail – arcing bottle that shatters on impact into a burning patch (~3 m, 9 s): a flickering
//     PointLight + flame particles, heavy damage over time to zombies and Plague Hearts (and to you, if you stand in it).
//   • Firecrackers – land and pop for 8 s, each pop a NoiseEvent that drags zombies to the spot (bunch them up for a Molotov).
//   Items live in game.inventory (found in crates, crafted at the Workshop).
import * as THREE from 'three';

const KINDS = { molotov: 'Molotov', firecracker: 'Firecrackers' };
const G = 9.8;
const _v = new THREE.Vector3(), _w = new THREE.Vector3();

function flameTexture() {
  const c = document.createElement('canvas'); c.width = c.height = 64; const x = c.getContext('2d');
  const g = x.createRadialGradient(32, 36, 2, 32, 36, 30);
  g.addColorStop(0, 'rgba(255,245,200,1)'); g.addColorStop(0.3, 'rgba(255,170,60,.85)'); g.addColorStop(0.7, 'rgba(220,60,10,.35)'); g.addColorStop(1, 'rgba(120,20,0,0)');
  x.fillStyle = g; x.fillRect(0, 0, 64, 64);
  const t = new THREE.CanvasTexture(c); t.colorSpace = THREE.SRGBColorSpace; return t;
}

export class ThrowableSystem {
  /**
   * @param {object} o { scene, camera, controller, game, zombies, particles, audio, hud, heightAt, isBusy() }
   */
  constructor(o) {
    Object.assign(this, o);
    this.selected = 'molotov';
    this.projectiles = []; this.fires = []; this.crackers = [];
    this.hearts = null;            // PlagueHeartSystem – fire damages hearts (set by main)
    this.cd = 0;
    this.flameTex = flameTexture();
    // Phase 8: ONE permanent fire light (adding/removing lights recompiles every shader → hitches on phones)
    this.fireLight = new THREE.PointLight(0xff7a26, 0, 14, 1.8); this.fireLight.position.set(0, -50, 0);
    this.scene.add(this.fireLight); this.lightOwner = null;
    // meshes
    const glass = new THREE.MeshStandardMaterial({ color: 0x5a7a3a, roughness: 0.15, metalness: 0.1, transparent: true, opacity: 0.85 });
    const rag = new THREE.MeshStandardMaterial({ color: 0xd8c9a0, emissive: 0xff7a20, emissiveIntensity: 2.5, roughness: 0.9 });
    const bottle = new THREE.Group();
    const body = new THREE.Mesh(new THREE.CylinderGeometry(0.035, 0.038, 0.16, 10), glass);
    const neck = new THREE.Mesh(new THREE.CylinderGeometry(0.014, 0.03, 0.08, 8), glass); neck.position.y = 0.11;
    const wick = new THREE.Mesh(new THREE.ConeGeometry(0.018, 0.06, 6), rag); wick.position.y = 0.17;
    bottle.add(body, neck, wick); this.bottleProto = bottle;
    const red = new THREE.MeshStandardMaterial({ color: 0xb3201a, roughness: 0.6 });
    const pack = new THREE.Group();
    for (let i = 0; i < 5; i++) { const s = new THREE.Mesh(new THREE.CylinderGeometry(0.012, 0.012, 0.1, 6), red); s.position.set((i % 3 - 1) * 0.026, 0, Math.floor(i / 3) * 0.026 - 0.013); pack.add(s); }
    this.crackerProto = pack;

    window.addEventListener('keydown', (e) => {
      if (!this.controller.enabled || e.repeat) return;
      if (e.code === 'KeyG') this.throw();
      if (e.code === 'KeyB') this.cycle();
    });
  }

  get count() { return this.game.inventory[this.selected] ?? 0; }
  get label() { return KINDS[this.selected]; }

  /** switch Molotov ↔ Firecrackers (prefers one you actually have) */
  cycle(silent = false) {
    this.selected = this.selected === 'molotov' ? 'firecracker' : 'molotov';
    if (!silent) this.hud?.toast(`${this.label} ×${this.count} selected`);
  }

  throw() {
    if (this.cd > 0 || this.game.dead || this.isBusy?.()) return false;
    if (this.count <= 0) {
      const other = this.selected === 'molotov' ? 'firecracker' : 'molotov';
      if ((this.game.inventory[other] ?? 0) > 0) this.cycle(true);
      else { this.hud?.toast('No throwables — find them in crates or craft them at the Workshop'); return false; }
    }
    this.game.addItem(this.selected, -1);
    this.cd = 0.8;
    const cam = this.camera;
    const origin = cam.getWorldPosition(new THREE.Vector3());
    const dir = cam.getWorldDirection(new THREE.Vector3());
    const right = new THREE.Vector3(1, 0, 0).applyQuaternion(cam.quaternion);
    origin.addScaledVector(dir, 0.4).addScaledVector(right, 0.18).y -= 0.1;
    const vel = dir.clone().multiplyScalar(15).add(new THREE.Vector3(0, 3.5, 0)).add(this.controller.velocity ?? new THREE.Vector3());
    const mesh = (this.selected === 'molotov' ? this.bottleProto : this.crackerProto).clone();
    mesh.position.copy(origin); this.scene.add(mesh);
    this.projectiles.push({ kind: this.selected, mesh, pos: origin.clone(), vel, spin: new THREE.Vector3(Math.random() * 12, Math.random() * 4, Math.random() * 12), t: 0 });
    this.audio?.throwItem();
    this.onThrow?.(this.selected);
    return true;
  }

  // ------------------------------------------------------------------ simulation
  update(dt) {
    this.cd = Math.max(0, this.cd - dt);
    for (let i = this.projectiles.length - 1; i >= 0; i--) {
      const p = this.projectiles[i];
      p.t += dt;
      const prev = _w.copy(p.pos);
      p.vel.y -= G * dt;
      p.pos.addScaledVector(p.vel, dt);
      p.mesh.position.copy(p.pos);
      p.mesh.rotation.x += p.spin.x * dt; p.mesh.rotation.y += p.spin.y * dt; p.mesh.rotation.z += p.spin.z * dt;
      // walls / props: the shared collider push-out moves the point if it is inside something
      const probe = _v.copy(p.pos); this.zombies.collide(probe);
      const hitWall = probe.distanceToSquared(p.pos) > 1e-6;
      const ground = this.zombies.groundAt(p.pos.x, p.pos.z, prev.y);
      const hitGround = p.pos.y <= ground + 0.03;
      const hitZombie = this.zombies.zombies.some((z) => z.state !== 'Dead' && !(z.pooled && !z.root.visible) && Math.hypot(z.pos.x - p.pos.x, z.pos.z - p.pos.z) < 0.5 && p.pos.y - z.pos.y < 1.8 && p.pos.y > z.pos.y);
      const hitHeart = this.hearts?.near?.(p.pos, 0.6);
      if (hitWall || hitGround || hitZombie || hitHeart || p.t > 6) {
        if (hitWall) { p.pos.copy(prev); }
        p.pos.y = Math.max(this.zombies.groundAt(p.pos.x, p.pos.z, p.pos.y + 0.5), Math.min(p.pos.y, prev.y));
        if (p.kind === 'molotov') { this.scene.remove(p.mesh); this.#ignite(p.pos.clone()); }
        else if (hitGround || p.t > 6) { p.mesh.position.set(p.pos.x, ground + 0.02, p.pos.z); p.mesh.rotation.set(Math.PI / 2, Math.random() * 6, 0); this.#arm(p.mesh, p.pos.clone().setY(ground)); }
        else { p.vel.multiplyScalar(-0.25); p.vel.y = Math.min(p.vel.y, 0); continue; }   // firecrackers bounce off walls and fall
        this.projectiles.splice(i, 1);
      }
    }
    this.#updateFires(dt);
    this.#updateCrackers(dt);
  }

  // ---- Molotov fire --------------------------------------------------------------------
  #ignite(pos) {
    pos.y = this.zombies.groundAt(pos.x, pos.z, pos.y + 0.4);
    const N = this.lowFx ? 28 : 46, geo = new THREE.BufferGeometry();   // v2.6.2.1: fewer flame sprites on Low / Ultra Low
    const arr = new Float32Array(N * 3), seeds = [];
    for (let i = 0; i < N; i++) seeds.push({ a: Math.random() * 6.28, r: Math.sqrt(Math.random()) * 2.6, t: Math.random(), s: 0.6 + Math.random() * 0.8 });
    geo.setAttribute('position', new THREE.BufferAttribute(arr, 3));
    const mat = new THREE.PointsMaterial({ map: this.flameTex, size: 1.1, transparent: true, depthWrite: false, blending: THREE.AdditiveBlending, color: this.lowFx ? new THREE.Color(1.35, 0.85, 0.45) : new THREE.Color(2.2, 1.4, 0.7), sizeAttenuation: true });   // v2.6.2.1: dimmer flames on Low / Ultra Low
    const pts = new THREE.Points(geo, mat); pts.frustumCulled = false; pts.position.copy(pos);
    const light = this.fireLight; light.position.set(pos.x, pos.y + 1.0, pos.z);   // the newest fire owns the light
    this.scene.add(pts);
    this.particles?.splat?.(pos.x, pos.z, 2.6);
    const d = this.#playerDist(pos);
    this.audio?.molotov(Math.min(1, d / 60)); this.audio?.fire(9, Math.min(1, d / 50));
    this.game.emitNoise(pos, 26, { loudness: 0.6, source: 'fire' });
    const fire = { pos, pts, seeds, life: 9, tick: 0, radius: 2.8 };
    this.fires.push(fire); this.lightOwner = fire;
    this.onIgnite?.(pos);
  }

  #updateFires(dt) {
    for (let i = this.fires.length - 1; i >= 0; i--) {
      const f = this.fires[i];
      f.life -= dt; f.tick -= dt;
      const k = Math.min(1, f.life / 1.5);   // die down at the end
      const arr = f.pts.geometry.attributes.position.array;
      f.seeds.forEach((s, j) => {
        s.t += dt * (1.1 + s.s * 0.6); if (s.t > 1) { s.t -= 1; s.a = Math.random() * 6.28; s.r = Math.sqrt(Math.random()) * f.radius * 0.95; }
        arr[j * 3] = Math.cos(s.a) * s.r * (1 - 0.2 * s.t); arr[j * 3 + 1] = s.t * (1.2 + s.s) * k + 0.1; arr[j * 3 + 2] = Math.sin(s.a) * s.r * (1 - 0.2 * s.t);
      });
      f.pts.geometry.attributes.position.needsUpdate = true;
      f.pts.material.opacity = k; f.pts.material.size = 0.7 + 0.5 * k;
      if (this.lightOwner === f) this.fireLight.intensity = (30 + Math.random() * 25) * k * (this.lowFx ? 0.45 : 1);   // v2.6.2.1: softer fire light on Low / Ultra Low
      if (f.tick <= 0) {
        f.tick = 0.25;
        for (const z of this.zombies.zombies) {
          if (z.state === 'Dead' || (z.pooled && !z.root.visible)) continue;
          const dx = z.pos.x - f.pos.x, dz = z.pos.z - f.pos.z, d = Math.hypot(dx, dz);
          if (d > f.radius + 0.3) continue;
          const dir = _v.set(dx, 0, dz).normalize(); if (!d) dir.set(1, 0, 0);
          this.zombies.damage(z, 9, _w.set(z.pos.x, z.pos.y + 1.0, z.pos.z), dir.multiplyScalar(0.2), false, null, 'fire');   // v1.5: fire melts riot armour
          if (z.state === 'Sleep') this.zombies.wake(z);
        }
        this.hearts?.damageArea?.(f.pos, f.radius + 0.8, 7, 'fire');
        // standing in it hurts you too
        const p = this.controller.position;
        if (Math.hypot(p.x - f.pos.x, p.z - f.pos.z) < f.radius && Math.abs(p.y - f.pos.y) < 1.2) { this.game.damage(4, f.pos.clone()); this.onBurn?.(); }
      }
      if (f.life <= 0) {   // free everything this fire allocated (long sessions on mobile Safari)
        this.scene.remove(f.pts); f.pts.geometry.dispose(); f.pts.material.dispose(); this.fires.splice(i, 1);
        if (this.lightOwner === f) { const next = this.fires[this.fires.length - 1] ?? null; this.lightOwner = next; if (next) this.fireLight.position.set(next.pos.x, next.pos.y + 1, next.pos.z); else this.fireLight.intensity = 0; }
      }
    }
  }

  // ---- Firecrackers ----------------------------------------------------------------------
  #arm(mesh, pos) {
    this.crackers.push({ mesh, pos, life: 8, next: 0.25 });
  }

  #updateCrackers(dt) {
    for (let i = this.crackers.length - 1; i >= 0; i--) {
      const c = this.crackers[i];
      c.life -= dt; c.next -= dt;
      if (c.next <= 0 && c.life > 0) {
        c.next = 0.2 + Math.random() * 0.35;
        const d = this.#playerDist(c.pos);
        this.audio?.pop(Math.min(1, d / 70));
        this.particles?.sparkBurst(_v.set(c.pos.x, c.pos.y + 0.1, c.pos.z), _w.set(0, 1, 0), 8);
        this.game.emitNoise(c.pos, 45, { loudness: 0.8, source: 'firecracker' });
        c.mesh.position.y = c.pos.y + 0.02 + Math.random() * 0.06;
      }
      if (c.life <= -2) { this.scene.remove(c.mesh); this.crackers.splice(i, 1); }
    }
  }

  #playerDist(p) { const c = this.controller.position; return Math.hypot(c.x - p.x, c.z - p.z); }

  /** for MapSystem: active fires / firecrackers */
  markers() { return [...this.fires.map((f) => ({ x: f.pos.x, z: f.pos.z, kind: 'fire' })), ...this.crackers.filter((c) => c.life > 0).map((c) => ({ x: c.pos.x, z: c.pos.z, kind: 'cracker' }))]; }
}
