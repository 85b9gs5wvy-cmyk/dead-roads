// PorchLights.js – v2.8: a porch light beside the front door of every enterable building, showing whether it has power.
//
//   Rule (the same one the windows use – GridVisuals.windowState – so porch and windows always agree):
//     wired building (own breaker: safehouse, precinct, farmhouse, ranger, mill, the 15 Dead Harvest city buildings)
//         breaker closed + mains reach it → amber, dips with a surge warning · own generator → amber, steady ·
//         breaker open / tripped, or fuse box blown with no generator → off
//     gated building (outposts: claimed · towers: their own power – InteriorSystem.gates) → amber while the gate is true
//     any other enterable building → amber when the mains reach it and it is one of the "occupied" 62 % (like its windows)
//   Going dark (a trip, a surge, a blown fuse) the bulb sputters for a second first.
//
//   Cost: NO lights. One InstancedMesh (bracket + bulb in one geometry, colour per instance) and one THREE.Points halo
//   (additive sprites, only the lit ones) for the whole county – 2 draw calls at most, 0 halo draw calls by day.
//   Which porches are drawn is rebuilt 4× a second by GridVisuals (only those whose building is shown, within its view
//   distance); per frame only colours change, and only while something flickers or the night ramp moves.
//
//   Lifecycle: anchors are plain data keyed by building id. InteriorSystem buildings register on add() and are removed on
//   remove() (streamed landmarks); Dead Harvest buildings register when their metadata loads. Every anchor is drawn only
//   while its building's shell is in the scene and visible (shown()), so a culled / freed shell never leaves a floating
//   bulb, and there is nothing per building to dispose.
import * as THREE from 'three';
import { windowState, surgeDip } from './GridVisuals.js';

export const PORCH = { cap: 320, range: 240, halo: 1.3, haloLow: 0.9, sputter: 0.9, wall: 0.1 };
const AMBER = [1.0, 0.6, 0.24], OFF = [0.3, 0.29, 0.27];

/** a door's porch-light spot. Local frame: door centre c, outward normal n, half width h, door top y (all in the
 *  building's own frame) → { lx, ly, lz, ny } – the bulb sits beside the latch, 0.30 m past the frame, 0.25 m above the
 *  top, 0.10 m off the wall, facing along n */
export function porchLocal(c, n, h, top) {
  const t = [n[1], -n[0]];
  return { lx: c[0] + t[0] * (h + 0.3) + n[0] * PORCH.wall, ly: top + 0.25, lz: c[1] + t[1] * (h + 0.3) + n[1] * PORCH.wall, ny: Math.atan2(n[0], n[1]) };
}

/** bracket (dark) + bulb (lit by the instance colour) in one non-indexed geometry, built facing +Z off a wall at z = 0 */
function fixtureGeometry() {
  const parts = [
    [new THREE.BoxGeometry(0.12, 0.16, 0.16), [0, 0, -0.03], 0.18],          // back plate – runs 0.11 m INTO the wall, so it never floats off a thick wall or z-fights a face
    [new THREE.BoxGeometry(0.035, 0.035, 0.14), [0, 0.03, 0.1], 0.18],       // arm
    [new THREE.SphereGeometry(0.07, 10, 7), [0, -0.035, 0.19], 1.0],         // bulb
    [new THREE.CylinderGeometry(0.06, 0.08, 0.05, 10), [0, 0.04, 0.19], 0.18],   // shade
  ];
  const pos = [], col = [];
  for (const [g0, [x, y, z], k] of parts) {
    const g = g0.index ? g0.toNonIndexed() : g0; g.translate?.(x, y, z);
    const a = g.attributes?.position; if (!a) continue;
    for (let i = 0; i < a.count; i++) { pos.push(a.getX(i), a.getY(i), a.getZ(i)); col.push(k, k, k); }
  }
  const geo = new THREE.BufferGeometry();
  geo.setAttribute('position', new THREE.Float32BufferAttribute(pos, 3));
  geo.setAttribute('color', new THREE.Float32BufferAttribute(col, 3));
  return geo;
}
/** soft round halo sprite (32²) */
function haloTexture() {
  const N = 32, d = new Uint8Array(N * N * 4);
  for (let y = 0; y < N; y++) for (let x = 0; x < N; x++) {
    const r = Math.hypot(x - N / 2 + 0.5, y - N / 2 + 0.5) / (N / 2), a = Math.max(0, 1 - r) ** 2.2, i = (y * N + x) * 4;
    d[i] = d[i + 1] = d[i + 2] = 255; d[i + 3] = Math.round(255 * a);
  }
  const t = new THREE.DataTexture(d, N, N); t.magFilter = t.minFilter = THREE.LinearFilter; t.needsUpdate = true; return t;
}

export class PorchLights {
  /** @param {object} o { scene, quality, gateOf(key) } */
  constructor(o) {
    Object.assign(this, o);
    this.anchors = new Map();          // key → { x, y, z, ry, id, always, hx, hz, gate(), shown(), st, sput }
    this.drawn = [];                   // anchors in the instanced set, in order
    this.stats = { anchors: 0, drawn: 0, lit: 0 };
    this._fx = false; this._night = -1;
    const low = this.quality?.post === false;
    this.ultra = low && (this.quality?.grass ?? Infinity) <= 1800;    // Ultra Low: no flicker (fewer colour uploads)
    this.mesh = new THREE.InstancedMesh(fixtureGeometry(), new THREE.MeshBasicMaterial({ vertexColors: true }), PORCH.cap);
    this.mesh.name = 'PorchLights_NoCol'; this.mesh.count = 0; this.mesh.frustumCulled = false; this.mesh.castShadow = this.mesh.receiveShadow = false;
    const hg = new THREE.BufferGeometry();
    hg.setAttribute('position', new THREE.BufferAttribute(new Float32Array(PORCH.cap * 3), 3));
    hg.setAttribute('color', new THREE.BufferAttribute(new Float32Array(PORCH.cap * 3), 3));
    hg.setDrawRange?.(0, 0);
    this.halo = new THREE.Points(hg, new THREE.PointsMaterial({ size: low ? PORCH.haloLow : PORCH.halo, sizeAttenuation: true, map: haloTexture(), vertexColors: true,
      transparent: true, depthWrite: false, blending: THREE.AdditiveBlending, fog: true }));
    this.halo.name = 'PorchHalo_NoCol'; this.halo.frustumCulled = false; this.halo.visible = false; this.halo.renderOrder = 5;
    this.scene?.add(this.mesh, this.halo);
    this._m = new THREE.Matrix4(); this._q = new THREE.Quaternion(); this._p = new THREE.Vector3(); this._s = new THREE.Vector3(1, 1, 1); this._c = new THREE.Color(); this._up = new THREE.Vector3(0, 1, 0);
  }

  /** add / replace a porch: { x, y, z, ry } world spot facing ry; id = grid building id (or null); gate() → bool overrides
   *  the grid; shown() → is the building on screen; hx / hz = the spot the windows hash (the building root) */
  set(key, a) { if (!a) return; this.anchors.set(key, { key, id: null, always: false, hx: a.x, hz: a.z, st: null, sput: 0, ...a }); this.stats.anchors = this.anchors.size; this.dirty = true; }
  remove(key) { if (this.anchors.delete(key)) { this.stats.anchors = this.anchors.size; this.dirty = true; } }
  /** 'mains' | 'gen' | null for a porch, or undefined when it has none */
  stateOf(key) { const a = this.anchors.get(key); return a ? a.st : undefined; }
  /** v2.8: is this building on its own power circuit (a breaker or a gate)? – only those get a Powered / No power tag */
  wired(key, view) { const a = this.anchors.get(key); return !!a && (!!(a.gate ?? this.gateOf?.(key)) || (!!a.id && !!view?.building?.(a.id))); }

  /** which porches are lit (on grid events and 4× a second) – cam = { x, z, far } */
  relight(view, cam) {
    const far = Math.min(PORCH.range, cam?.far ?? PORCH.range), f2 = far * far, drawn = [];
    let lit = 0;
    for (const a of this.anchors.values()) {
      const gate = a.gate ?? this.gateOf?.(a.key);   // gateOf(key) → InteriorSystem.gates[key] (outposts, towers) – main.js
      const st = gate ? (gate() ? 'gen' : null) : windowState(view, { id: a.id, x: a.hx, z: a.hz, always: a.always });
      if (a.st && !st) a.sput = PORCH.sputter;          // it just went dark – sputter first
      if (st) a.sput = 0;
      a.st = st; if (st) lit++;
      if (cam && ((a.x - cam.x) ** 2 + (a.z - cam.z) ** 2 > f2)) continue;
      if (a.shown && !a.shown()) continue;
      drawn.push(a);
    }
    drawn.length = Math.min(drawn.length, PORCH.cap);
    for (let i = 0; i < drawn.length; i++) {
      const a = drawn[i];
      this._q.setFromAxisAngle(this._up, a.ry); this._p.set(a.x, a.y, a.z);
      this.mesh.setMatrixAt(i, this._m.compose(this._p, this._q, this._s));
    }
    this.mesh.count = drawn.length; this.mesh.instanceMatrix.needsUpdate = true;
    this.drawn = drawn; this.stats.drawn = drawn.length; this.stats.lit = lit; this.dirty = false;
    this._night = -1;                                    // recolour on the next frame
  }

  /** per frame: colours only (night ramp, surge dip on mains-fed porches, the sputter) – cheap, and skipped when steady */
  frame(dt, night, warnIn, t) {
    let fx = false;
    for (const a of this.drawn) if (a.sput > 0) { a.sput = Math.max(0, a.sput - dt); fx = true; }
    const surge = warnIn != null && !this.ultra;
    if (!fx && !surge && !this._fx && Math.abs(night - this._night) < 0.02) return;
    this._fx = fx || surge; this._night = night;
    const dip = surge ? surgeDip(warnIn, t) : 1, hp = this.halo.geometry.attributes.position.array, hc = this.halo.geometry.attributes.color.array;
    let h = 0;
    for (let i = 0; i < this.drawn.length; i++) {
      const a = this.drawn[i];
      let k = a.st ? (a.st === 'mains' ? dip : 1) : 0;
      if (a.sput > 0) k = (Math.sin(t * 37 + i) > 0.2 ? 0.75 : 0.08) * (a.sput / PORCH.sputter);   // dying bulb
      const b = 1 + 0.9 * night;                           // brighter (bloom) after dark
      if (k > 0.05) this._c.setRGB(AMBER[0] * k * b, AMBER[1] * k * b, AMBER[2] * k * b); else this._c.setRGB(OFF[0], OFF[1], OFF[2]);
      this.mesh.setColorAt(i, this._c);
      if (k > 0.05 && night > 0.03) {   // halo: just in front of the bulb
        const s = Math.sin(a.ry), c = Math.cos(a.ry), o = 0.3;
        hp[h * 3] = a.x + s * o; hp[h * 3 + 1] = a.y - 0.03; hp[h * 3 + 2] = a.z + c * o;
        const v = k * night; hc[h * 3] = AMBER[0] * v; hc[h * 3 + 1] = AMBER[1] * v; hc[h * 3 + 2] = AMBER[2] * v; h++;
      }
    }
    if (this.mesh.instanceColor) this.mesh.instanceColor.needsUpdate = true;
    this.halo.geometry.setDrawRange?.(0, h);
    this.halo.geometry.attributes.position.needsUpdate = true; this.halo.geometry.attributes.color.needsUpdate = true;
    this.halo.visible = h > 0;
  }

  dispose() {
    this.scene?.remove(this.mesh, this.halo);
    this.mesh.geometry.dispose?.(); this.mesh.material.dispose?.(); this.halo.geometry.dispose?.(); this.halo.material.map?.dispose?.(); this.halo.material.dispose?.();
    this.anchors.clear(); this.drawn = [];
  }
}
