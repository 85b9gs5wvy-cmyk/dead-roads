// Particles.js – pooled blood spray, impact sparks and blood splats on the ground.
import * as THREE from 'three';
import { softDot } from './ProceduralTextures.js';

function splatTexture(size = 128) {
  const c = document.createElement('canvas'); c.width = c.height = size;
  const ctx = c.getContext('2d');
  const blob = (x, y, r, a) => {
    const g = ctx.createRadialGradient(x, y, 0, x, y, r);
    g.addColorStop(0, `rgba(255,255,255,${a})`); g.addColorStop(0.7, `rgba(255,255,255,${a * 0.8})`); g.addColorStop(1, 'rgba(255,255,255,0)');
    ctx.fillStyle = g; ctx.beginPath(); ctx.arc(x, y, r, 0, 6.283); ctx.fill();
  };
  blob(size / 2, size / 2, size * 0.28, 1);
  for (let i = 0; i < 18; i++) {
    const a = Math.random() * 6.283, d = size * (0.15 + Math.random() * 0.3);
    blob(size / 2 + Math.cos(a) * d, size / 2 + Math.sin(a) * d, size * (0.02 + Math.random() * 0.07), 0.9);
  }
  const t = new THREE.CanvasTexture(c); t.colorSpace = THREE.SRGBColorSpace; return t;
}

class Pool {
  constructor(scene, n, material) {
    this.n = n; this.next = 0;
    this.pos = new Float32Array(n * 3).fill(-9999);
    this.vel = new Float32Array(n * 3);
    this.life = new Float32Array(n);
    this.geo = new THREE.BufferGeometry();
    this.geo.setAttribute('position', new THREE.BufferAttribute(this.pos, 3));
    this.points = new THREE.Points(this.geo, material);
    this.points.frustumCulled = false;
    scene.add(this.points);
  }
  spawn(p, v, life) {
    const i = this.next; this.next = (this.next + 1) % this.n;
    this.pos.set([p.x, p.y, p.z], i * 3); this.vel.set([v.x, v.y, v.z], i * 3); this.life[i] = life;
  }
}

export class Particles {
  constructor(scene, { heightAt = () => 0 } = {}) {
    this.heightAt = heightAt;
    const dot = softDot(64);
    this.blood = new Pool(scene, 500, new THREE.PointsMaterial({ map: dot, size: 0.055, color: 0x4a0604, transparent: true, depthWrite: false, opacity: 0.95 }));
    // Phase 5: ejected brass (Low quality passes a smaller scale)
    this.brass = new Pool(scene, 60, new THREE.PointsMaterial({ size: 0.022, color: 0xc9a24a, transparent: true, depthWrite: true }));
    // v3.0.5: engine steam (a hurt car) and black smoke (a dying one) – hidden whenever nothing is puffing, so no extra
    // draw calls on a normal drive
    this.steam = new Pool(scene, 70, new THREE.PointsMaterial({ map: dot, size: 0.9, color: 0xd8d8d4, transparent: true, opacity: 0.32, depthWrite: false }));
    this.smoke = new Pool(scene, 70, new THREE.PointsMaterial({ map: dot, size: 1.15, color: 0x1c1b1a, transparent: true, opacity: 0.5, depthWrite: false }));
    this.steam.points.visible = this.smoke.points.visible = false;
    this.sparks = new Pool(scene, 240, new THREE.PointsMaterial({ map: dot, size: 0.035, color: new THREE.Color(6, 3, 1.1), transparent: true, depthWrite: false, blending: THREE.AdditiveBlending, toneMapped: true }));

    // ground splats: ring buffer of flat quads
    this.maxDecals = 90; this.decalNext = 0;
    const g = new THREE.PlaneGeometry(1, 1); g.rotateX(-Math.PI / 2);
    const m = new THREE.MeshStandardMaterial({ map: splatTexture(), color: 0x3a0503, transparent: true, depthWrite: false, roughness: 0.25, metalness: 0,
      polygonOffset: true, polygonOffsetFactor: -4, polygonOffsetUnits: -4 });
    this.decals = new THREE.InstancedMesh(g, m, this.maxDecals);
    this.decals.count = 0; this.decals.receiveShadow = true; this.decals.frustumCulled = false; this.decals.renderOrder = 2;
    scene.add(this.decals);
    this._m = new THREE.Matrix4(); this._q = new THREE.Quaternion(); this._s = new THREE.Vector3(); this._v = new THREE.Vector3(); this._p = new THREE.Vector3();
  }

  /** Blood spray from a hit: `dir` is the swing direction (spray continues along it). */
  bloodBurst(point, dir, count = 28) {
    for (let i = 0; i < count; i++) {
      const v = this._v.set(dir.x + (Math.random() - 0.5) * 1.4, dir.y * 0.4 + Math.random() * 0.9, dir.z + (Math.random() - 0.5) * 1.4)
        .normalize().multiplyScalar(1.5 + Math.random() * 3.5);
      this.blood.spawn(point, v, 0.6 + Math.random() * 0.8);
    }
    this.splat(point.x + dir.x * 0.6, point.z + dir.z * 0.6, 0.5 + Math.random() * 0.5);
  }

  sparkBurst(point, normal, count = 22) {
    for (let i = 0; i < count; i++) {
      const v = this._v.set(normal.x + (Math.random() - 0.5) * 1.6, normal.y + Math.random() * 1.2, normal.z + (Math.random() - 0.5) * 1.6)
        .normalize().multiplyScalar(2 + Math.random() * 5);
      this.sparks.spawn(point, v, 0.15 + Math.random() * 0.35);
    }
  }

  /** Phase 5: one spent casing flicked out to the right of the gun */
  shell(point, right, up) {
    const v = this._v.copy(right).multiplyScalar(1.6 + Math.random()).addScaledVector(up, 1.8 + Math.random()).add(new THREE.Vector3((Math.random() - 0.5) * 0.4, 0, (Math.random() - 0.5) * 0.4));
    this.brass.spawn(point, v, 1.4);
  }

  splat(x, z, size = 0.6) {
    const i = this.decalNext; this.decalNext = (this.decalNext + 1) % this.maxDecals;
    this._p.set(x, this.heightAt(x, z) + 0.015, z);
    this._q.setFromAxisAngle(this._v.set(0, 1, 0), Math.random() * 6.28);
    this._s.set(size, 1, size * (0.7 + Math.random() * 0.6));
    this.decals.setMatrixAt(i, this._m.compose(this._p, this._q, this._s));
    this.decals.count = Math.max(this.decals.count, i + 1);
    this.decals.instanceMatrix.needsUpdate = true;
  }

  /** v3.0.5: one puff from an engine at `p` (heavy = black smoke) drifting up and back with `drift` (x, z m/s) */
  enginePuff(p, heavy = false, dx = 0, dz = 0) {
    const pool = heavy ? this.smoke : this.steam;
    this._v.set(dx + (Math.random() - 0.5) * 0.5, 0.9 + Math.random() * 0.6, dz + (Math.random() - 0.5) * 0.5);
    pool.spawn(p, this._v, heavy ? 2.2 : 1.4); pool.points.visible = true;
  }

  update(dt) {
    for (const pool of [this.steam, this.smoke]) {   // v3.0.5: rising puffs, no ground test
      if (!pool.points.visible) continue;
      const { pos, vel, life } = pool; let alive = 0;
      for (let i = 0; i < pool.n; i++) {
        if (life[i] <= 0) continue;
        life[i] -= dt; const k = i * 3, d = Math.exp(-1.1 * dt);
        vel[k] *= d; vel[k + 2] *= d; vel[k + 1] = vel[k + 1] * d + 0.25 * dt;
        pos[k] += vel[k] * dt; pos[k + 1] += vel[k + 1] * dt; pos[k + 2] += vel[k + 2] * dt;
        if (life[i] <= 0) pos[k + 1] = -9999; else alive++;
      }
      pool.geo.attributes.position.needsUpdate = true;
      if (!alive) pool.points.visible = false;
    }
    for (const [pool, grav, drag, ground] of [[this.blood, 9.8, 0.6, true], [this.sparks, 12, 1.8, false], [this.brass, 9.8, 0.3, false]]) {
      const { pos, vel, life } = pool;
      for (let i = 0; i < pool.n; i++) {
        if (life[i] <= 0) continue;
        life[i] -= dt;
        const k = i * 3;
        vel[k + 1] -= grav * dt;
        const d = Math.exp(-drag * dt); vel[k] *= d; vel[k + 2] *= d;
        pos[k] += vel[k] * dt; pos[k + 1] += vel[k + 1] * dt; pos[k + 2] += vel[k + 2] * dt;
        const gy = this.heightAt(pos[k], pos[k + 2]);
        if (pos[k + 1] < gy) {
          if (ground && Math.random() < 0.08) this.splat(pos[k], pos[k + 2], 0.12 + Math.random() * 0.15);
          pos[k + 1] = gy; vel[k] *= 0.3; vel[k + 1] *= -0.2; vel[k + 2] *= 0.3;
          if (ground) life[i] = Math.min(life[i], 0.05);
        }
        if (life[i] <= 0) pos[k + 1] = -9999;
      }
      pool.geo.attributes.position.needsUpdate = true;
    }
  }
}
