// StreetLamps.js – v2.9.7: street lamps for a Random world's new city (Classic worlds keep Environment's own lamps).
// The new city's roads had service poles but no lamps, so its streets were pitch black at night. Every service pole
// (WORLD.poles, 7 m off the centre line) gets a lamp arm reaching over the road; at night each lit lamp throws a soft
// additive light pool on the asphalt and the verge. Powered like the county grid's other lamps: Environment.lampPower
// (set by GridVisuals) says whether mains power reaches the spot – no power, no light. Before the grid is wired the
// lamps burn (same rule as Environment).
// Cost: three InstancedMeshes in all (arms, lenses, pools) – no PointLights, nothing per building, the same on every
// quality level.
import * as THREE from 'three';

export const LAMP = { armY: 7.0, reach: 2.7, pool: 22, glow: 0.62 };   // head height, head over the road, pool diameter, pool strength

/** where a pole's lamp head and pool sit: local +x of the pole points at its road (WorldGen: ry = atan2(ux, uz), offset −n·7) */
export function lampHead(P, reach = LAMP.reach) { return { x: P.x + Math.cos(P.ry) * reach, z: P.z - Math.sin(P.ry) * reach }; }

export class StreetLamps {
  /** @param {object} o { scene, heightAt, poles: [{ x, z, ry }], env (Environment – lightLevel, lampPower) } */
  constructor(o) { Object.assign(this, o); this.state = []; this.acc = 1; }

  build() {
    const poles = this.poles ?? []; if (!poles.length) return this;
    const n = poles.length, M = new THREE.Matrix4(), Q = new THREE.Quaternion(), P = new THREE.Vector3(), S = new THREE.Vector3(1, 1, 1), up = new THREE.Vector3(0, 1, 0);
    const arm = new THREE.CylinderGeometry(0.05, 0.05, LAMP.reach + 0.2, 6); arm.rotateZ(Math.PI / 2); arm.translate((LAMP.reach + 0.2) / 2, LAMP.armY, 0);
    const head = new THREE.BoxGeometry(0.7, 0.14, 0.3); head.translate(LAMP.reach, LAMP.armY - 0.1, 0);
    const armGeo = mergeTwo(arm, head);
    const lens = new THREE.BoxGeometry(0.56, 0.03, 0.22); lens.translate(LAMP.reach, LAMP.armY - 0.185, 0);
    const arms = new THREE.InstancedMesh(armGeo, new THREE.MeshStandardMaterial({ color: 0x3b3d40, roughness: 0.55, metalness: 0.6 }), n);
    const lenses = new THREE.InstancedMesh(lens, new THREE.MeshBasicMaterial({ color: 0xffffff, fog: true }), n);
    const cv = typeof document !== 'undefined' ? document.createElement('canvas') : null;
    let tex = null;
    if (cv?.getContext) {
      cv.width = cv.height = 64; const g = cv.getContext('2d'), grd = g.createRadialGradient(32, 32, 0, 32, 32, 32);
      grd.addColorStop(0, 'rgba(255,255,255,1)'); grd.addColorStop(0.4, 'rgba(255,255,255,.5)'); grd.addColorStop(0.75, 'rgba(255,255,255,.12)'); grd.addColorStop(1, 'rgba(255,255,255,0)');
      g.fillStyle = grd; g.fillRect(0, 0, 64, 64); tex = new THREE.CanvasTexture(cv); tex.colorSpace = THREE.SRGBColorSpace;
    }
    const poolGeo = new THREE.PlaneGeometry(1, 1); poolGeo.rotateX(-Math.PI / 2);
    const pools = new THREE.InstancedMesh(poolGeo, new THREE.MeshBasicMaterial({ map: tex, transparent: true, depthWrite: false, blending: THREE.AdditiveBlending, fog: true, polygonOffset: true, polygonOffsetFactor: -2, polygonOffsetUnits: -2 }), n);
    poles.forEach((p, i) => {
      const y = this.heightAt(p.x, p.z), h = lampHead(p), gy = this.heightAt(h.x, h.z);
      M.compose(P.set(p.x, y, p.z), Q.setFromAxisAngle(up, p.ry), S); arms.setMatrixAt(i, M); lenses.setMatrixAt(i, M);
      M.compose(P.set(h.x, gy + 0.06, h.z), Q.identity(), new THREE.Vector3(LAMP.pool, 1, LAMP.pool)); pools.setMatrixAt(i, M);
      lenses.setColorAt(i, new THREE.Color(0.08, 0.08, 0.08)); pools.setColorAt(i, new THREE.Color(0, 0, 0));
      this.state.push({ x: h.x, z: h.z, k: -1 });
    });
    for (const m of [arms, lenses, pools]) { m.instanceMatrix.needsUpdate = true; m.computeBoundingSphere?.(); m.frustumCulled = false; }
    arms.name = 'HarlowLampArms_NoCol'; lenses.name = 'HarlowLampLenses_NoCol'; pools.name = 'HarlowLampPools_NoCol'; pools.renderOrder = 2;
    arms.receiveShadow = true;
    this.arms = arms; this.lenses = lenses; this.pools = pools;
    this.scene.add(arms, lenses, pools);
    return this;
  }

  /** 0..1 how dark it is (Environment's own lamp ramp) */
  get night() { const l = this.env?.lightLevel ?? 1, t = Math.min(1, Math.max(0, (1 - l - 0.25) / 0.5)); return t * t * (3 - 2 * t); }

  /** recolour at ~8 Hz – only the lamps whose level changed */
  update(dt, force = false) {
    if (!this.pools) return;
    this.acc += dt; if (this.acc < 0.125 && !force) return; this.acc = 0;
    const night = this.night, power = this.env?.lampPower, SOD = new THREE.Color(1.0, 0.62, 0.3), c = new THREE.Color();
    let changed = false;
    this.state.forEach((st, i) => {
      const pw = power ? power(st.x, st.z) : 1, k = Math.round(Math.max(0, pw) * night * 100) / 100;
      if (k === st.k && !force) return; st.k = k; changed = true;
      this.lenses.setColorAt(i, c.copy(SOD).multiplyScalar(pw > 0 ? 0.06 + 3.4 * night * Math.max(0.05, pw) : 0.015));
      this.pools.setColorAt(i, c.copy(SOD).multiplyScalar(LAMP.glow * k));
    });
    if (changed) { this.lenses.instanceColor.needsUpdate = true; this.pools.instanceColor.needsUpdate = true; }
    this.pools.visible = night > 0.01;
  }
  /** how many lamps are lit right now (tests / debug) */
  get lit() { return this.state.filter((s) => s.k > 0.01).length; }
}

function mergeTwo(a, b) {   // non-indexed position + normal merge
  const A = a.index ? a.toNonIndexed() : a, B = b.index ? b.toNonIndexed() : b;
  const pa = A.attributes.position.array, pb = B.attributes.position.array, na = A.attributes.normal.array, nb = B.attributes.normal.array;
  const pos = new Float32Array(pa.length + pb.length), nor = new Float32Array(na.length + nb.length);
  pos.set(pa, 0); pos.set(pb, pa.length); nor.set(na, 0); nor.set(nb, na.length);
  const g = new THREE.BufferGeometry(); g.setAttribute('position', new THREE.BufferAttribute(pos, 3)); g.setAttribute('normal', new THREE.BufferAttribute(nor, 3)); return g;
}
