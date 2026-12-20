// PerimeterSystem.js – v2.5c Step 2: the safehouse yard's walls, gate and road barricades (BaseUpgrades YARD.walls / gate /
// barricades), built round the STARTING safehouse in its own frame (STARTING_SAFEHOUSE_POS, like FortificationSystem).
//
//   yard      local x −15.5…14, z −12…14 (the house is x ±4.93, z ±3.93; spikes at z 10.2 / x ±9.3 / z −8.3 and the
//             watchtower at (7.6, −6.6) all stay inside). The gate gap sits where Safehouse Drive comes in (front-left).
//   walls     instanced panels / logs / sheets + one invisible collider per straight run (player, truck AND zombies stop at
//             them). A zombie that keeps pushing at a wall – a siege walker heading for the house, or a chaser whose prey
//             is on the other side – climbs over after YARD.walls.climb[t] s (slowed to 25 % meanwhile): walls buy time,
//             they never make the house unreachable, so a siege still resolves.
//   gate      two leaves in the gap; open while you (on foot, ≤ 9 m) or the truck (≤ 14 m) are near and no siege is on;
//             during a siege only when you stand at it (≤ 3.5 m). Shut, its collider is on and zombies climb it
//             (YARD.gate.climb[t]). Tier 0 = an open gap.
//   barricades 3 m outside the wall: wrecks (solid), sandbag lines, razor wire – slow / cut anything wading through
//             (hazard(), chained with the spike traps by main.js). Pieces that would sit on a road or the drive are dropped.
// Everything rebuilds from the tiers (setTiers) – no state of its own to save; the tiers live in BaseManager.yard.
import * as THREE from 'three';
import { STARTING_SAFEHOUSE_POS } from './BaseManager.js';
import { YARD } from './BaseUpgrades.js';
import { offRoads } from './Environment.js';

// the yard is a little wider on the drive side (x0) so the gate posts stand clear of the drive's shoulder
export const PERIM = { x0: -15.5, x1: 14, z0: -12, z1: 14, gate: [-14.6, -6.9], band: 0.9, out: 3 };

const S = STARTING_SAFEHOUSE_POS, C = Math.cos(S.ry), N = Math.sin(S.ry);
/** safehouse-local → world */
export function toWorld(lx, lz) { return { x: S.x + lx * C + lz * N, z: S.z - lx * N + lz * C }; }
/** world → safehouse-local */
export function toLocal(x, z) { const dx = x - S.x, dz = z - S.z; return { lx: dx * C - dz * N, lz: dx * N + dz * C }; }
export const insideYard = (lx, lz) => lx > PERIM.x0 && lx < PERIM.x1 && lz > PERIM.z0 && lz < PERIM.z1;
/** distance from a local point to the yard boundary (either side) */
export function edgeDist(lx, lz) {
  if (insideYard(lx, lz)) return Math.min(lx - PERIM.x0, PERIM.x1 - lx, lz - PERIM.z0, PERIM.z1 - lz);
  const dx = Math.max(PERIM.x0 - lx, lx - PERIM.x1, 0), dz = Math.max(PERIM.z0 - lz, lz - PERIM.z1, 0);
  return Math.hypot(dx, dz);
}
export const inGateGap = (lx, lz) => lx > PERIM.gate[0] && lx < PERIM.gate[1] && Math.abs(lz - PERIM.z1) < 1.6;

/** the wall runs (local) – the front wall is split by the gate gap */
export const RUNS = [
  [[PERIM.x0, PERIM.z1], [PERIM.gate[0], PERIM.z1]],
  [[PERIM.gate[1], PERIM.z1], [PERIM.x1, PERIM.z1]],
  [[PERIM.x1, PERIM.z1], [PERIM.x1, PERIM.z0]],
  [[PERIM.x1, PERIM.z0], [PERIM.x0, PERIM.z0]],
  [[PERIM.x0, PERIM.z0], [PERIM.x0, PERIM.z1]],
];
/** barricade lines 3 m outside (local) – the drive side of the front is left open */
const BARR = [
  [[-4, PERIM.z1 + PERIM.out], [PERIM.x1 + 1, PERIM.z1 + PERIM.out]],
  [[PERIM.x1 + PERIM.out, PERIM.z1 - 1], [PERIM.x1 + PERIM.out, PERIM.z0 + 1]],
  [[PERIM.x1 - 1, PERIM.z0 - PERIM.out], [PERIM.x0 + 1, PERIM.z0 - PERIM.out]],
  [[PERIM.x0 - PERIM.out, PERIM.z0 + 1], [PERIM.x0 - PERIM.out, PERIM.z1 - 6]],
];
const WRECKS = [[4, PERIM.z1 + 3.6, 0], [PERIM.x1 + 3.6, 7, Math.PI / 2], [PERIM.x1 + 3.6, -6, Math.PI / 2], [PERIM.x0 - 3.6, -3, Math.PI / 2], [1, PERIM.z0 - 3.6, 0.1]];
const H = { 1: 1.7, 2: 2.2, 3: 2.6 };   // wall heights per tier

const _m = new THREE.Matrix4(), _q = new THREE.Quaternion(), _p = new THREE.Vector3(), _s = new THREE.Vector3(), _c = new THREE.Color();
const UP = new THREE.Vector3(0, 1, 0), _hp = new THREE.Vector3(), _hd = new THREE.Vector3();

export class PerimeterSystem extends EventTarget {
  /** @param {object} o { scene, controller, zombies, heightAt, siege, vehicle, hud, audio } */
  constructor(o) {
    super();
    Object.assign(this, o);
    this.tiers = { walls: 0, gate: 0, barricades: 0 };
    this.group = new THREE.Group(); this.group.name = 'Perimeter';
    this.scene.add(this.group);
    this.gateOpen = 1; this.gateCols = []; this.barrSegs = []; this.wreckPts = [];
    const tex = (c) => new THREE.MeshStandardMaterial({ color: c, roughness: 0.85, metalness: 0.15 });
    this.mats = {
      scrap: new THREE.MeshStandardMaterial({ color: 0xffffff, roughness: 0.75, metalness: 0.35 }),   // instance-tinted
      log: tex(0x6e5236), steel: new THREE.MeshStandardMaterial({ color: 0xffffff, roughness: 0.45, metalness: 0.75 }),
      post: tex(0x4b4640), sand: tex(0x9c8a63), wire: new THREE.MeshStandardMaterial({ color: 0x9a9da0, roughness: 0.35, metalness: 0.9 }),
      wreck: new THREE.MeshStandardMaterial({ color: 0x5a3c2c, roughness: 0.8, metalness: 0.4 }),
    };
    this.y0 = this.heightAt?.(S.x, S.z) ?? 0;
  }

  /** rebuild from the yard tiers ({ walls, gate, barricades }) */
  setTiers(t) {
    const next = { walls: t.walls | 0, gate: Math.min(t.gate | 0, t.walls | 0), barricades: t.barricades | 0 };
    if (next.walls === this.tiers.walls && next.gate === this.tiers.gate && next.barricades === this.tiers.barricades && this._built) return;
    this.tiers = next; this._built = true;
    this.#clear();
    if (next.walls) this.#walls(next.walls);
    if (next.walls && next.gate) this.#gate(next.gate);
    if (next.barricades) this.#barricades(next.barricades);
    this.group.updateMatrixWorld(true);
    this.controller.addColliders(this.group, 'perimeter');
    // addColliders copies no custom flags – the gate's collider is the one centred on the gap
    const g = toWorld((PERIM.gate[0] + PERIM.gate[1]) / 2, PERIM.z1);
    this.gateCols = this.controller.colliders.filter((c) => c.tag === 'perimeter' && Math.hypot(c.cx - g.x, c.cz - g.z) < 0.5);
    this.#applyGate(true);
    this.dispatchEvent(new CustomEvent('rebuilt', { detail: { ...this.tiers } }));
  }

  #clear() {
    this.controller.removeColliders('perimeter');
    for (const o of [...this.group.children]) { this.group.remove(o); o.traverse?.((m) => { if (m.isInstancedMesh) m.dispose?.(); }); }
    this.leaves = null; this.gateCols = []; this.barrSegs = []; this.wreckPts = [];
  }
  #y(x, z) { return this.heightAt ? this.heightAt(x, z) : this.y0; }
  #inst(geo, mat, list, name, colors = null) {
    if (!list.length) return null;
    const im = new THREE.InstancedMesh(geo, mat, list.length);
    list.forEach((m, i) => { im.setMatrixAt(i, m); if (colors) im.setColorAt(i, colors[i]); });
    im.instanceMatrix.needsUpdate = true; if (im.instanceColor) im.instanceColor.needsUpdate = true;
    im.computeBoundingSphere?.(); im.castShadow = true; im.receiveShadow = true; im.name = `${name}_NoCol`;
    this.group.add(im); return im;
  }
  #col(lx, lz, len, h, ry, thick = 0.3) {   // an invisible collider box, centre (lx, lz) local, long axis along local ry
    const w = toWorld(lx, lz), m = new THREE.Mesh(new THREE.BoxGeometry(len, h, thick), new THREE.MeshBasicMaterial());
    m.visible = false; m.name = 'PerimeterCol'; m.position.set(w.x, this.#y(w.x, w.z) + h / 2 - 0.05, w.z); m.rotation.y = S.ry + ry;
    this.group.add(m); return m;
  }

  #walls(t) {
    const h = H[t], panels = [], posts = [], cols = [], logs = [], tips = [];
    for (const [[ax, az], [bx, bz]] of RUNS) {
      const len = Math.hypot(bx - ax, bz - az); if (len < 0.2) continue;
      const ry = Math.atan2(-(bz - az), bx - ax);   // local yaw of the run (x axis along it)
      const n = Math.max(1, Math.ceil(len / 2.4)), seg = len / n;
      for (let k = 0; k < n; k++) {
        const u = (k + 0.5) / n, lx = ax + (bx - ax) * u, lz = az + (bz - az) * u, w = toWorld(lx, lz), y = this.#y(w.x, w.z);
        _q.setFromAxisAngle(UP, S.ry + ry);
        if (t === 2) {   // palisade: logs every 0.27 m + sharpened tips
          const m = Math.max(1, Math.round(seg / 0.27));
          for (let j = 0; j < m; j++) {
            const v = (k + (j + 0.5) / m) / n, x2 = ax + (bx - ax) * v, z2 = az + (bz - az) * v, w2 = toWorld(x2, z2), y2 = this.#y(w2.x, w2.z), hh = h - 0.15 + ((j * 7 + k * 3) % 5) * 0.06;
            logs.push(new THREE.Matrix4().compose(_p.set(w2.x, y2 + hh / 2 - 0.05, w2.z), _q, _s.set(1, hh, 1)));
            tips.push(new THREE.Matrix4().compose(_p.set(w2.x, y2 + hh - 0.05 + 0.14, w2.z), _q, _s.set(1, 1, 1)));
          }
        } else {
          panels.push(new THREE.Matrix4().compose(_p.set(w.x, y + 0.1 + h / 2, w.z), _q, _s.set(seg - 0.04, h, 1)));
          cols.push(_c.setHSL(t === 1 ? 0.06 + ((k * 13) % 7) * 0.012 : 0.58, t === 1 ? 0.35 : 0.04, t === 1 ? 0.28 + ((k * 5) % 4) * 0.04 : 0.42 + ((k * 3) % 4) * 0.03).clone());
        }
        const e = toWorld(ax + (bx - ax) * (k / n), az + (bz - az) * (k / n));
        posts.push(new THREE.Matrix4().compose(_p.set(e.x, this.#y(e.x, e.z) + (h + 0.3) / 2, e.z), _q, _s.set(1, h + 0.3, 1)));
      }
      const e = toWorld(bx, bz); posts.push(new THREE.Matrix4().compose(_p.set(e.x, this.#y(e.x, e.z) + (h + 0.3) / 2, e.z), _q.setFromAxisAngle(UP, S.ry + ry), _s.set(1, h + 0.3, 1)));
      this.#col((ax + bx) / 2, (az + bz) / 2, len + 0.2, h + 0.1, ry);
    }
    if (t === 2) {
      this.#inst(new THREE.CylinderGeometry(0.13, 0.15, 1, 7), this.mats.log, logs, 'PalisadeLogs');
      this.#inst(new THREE.ConeGeometry(0.13, 0.28, 7), this.mats.log, tips, 'PalisadeTips');
    } else this.#inst(new THREE.BoxGeometry(1, 1, t === 1 ? 0.06 : 0.09), t === 1 ? this.mats.scrap : this.mats.steel, panels, t === 1 ? 'ScrapPanels' : 'SteelSheets', cols);
    this.#inst(new THREE.BoxGeometry(t === 3 ? 0.16 : 0.11, 1, t === 3 ? 0.16 : 0.11), this.mats.post, posts, 'WallPosts');
  }

  #gate(t) {
    const [g0, g1] = PERIM.gate, w = (g1 - g0) / 2, h = H[Math.min(3, Math.max(1, this.tiers.walls))] - 0.1;
    const mat = t === 3 ? this.mats.steel : t === 2 ? this.mats.post : this.mats.wire;
    this.leaves = [];
    for (const [hx, dir] of [[g0, 1], [g1, -1]]) {
      const hinge = new THREE.Group(), hw = toWorld(hx, PERIM.z1);
      hinge.position.set(hw.x, this.#y(hw.x, hw.z), hw.z); hinge.rotation.y = S.ry;
      const leaf = new THREE.Group(); leaf.name = 'GateLeaf_NoCol';
      const frame = new THREE.MeshStandardMaterial({ color: 0x3e3b37, roughness: 0.5, metalness: 0.7 });
      const add = (geo, m, x, y, z) => { const o = new THREE.Mesh(geo, m); o.position.set(x, y, z); o.castShadow = true; leaf.add(o); };
      add(new THREE.BoxGeometry(w, 0.08, 0.08), frame, dir * w / 2, 0.25, 0); add(new THREE.BoxGeometry(w, 0.08, 0.08), frame, dir * w / 2, h, 0);
      add(new THREE.BoxGeometry(0.08, h, 0.08), frame, dir * (w - 0.04), h / 2 + 0.1, 0);
      if (t === 2) for (let i = 1; i < 9; i++) add(new THREE.BoxGeometry(0.04, h - 0.2, 0.04), frame, dir * (i * w) / 9, h / 2 + 0.12, 0);
      else { const p = new THREE.Mesh(new THREE.BoxGeometry(w - 0.1, h - 0.35, t === 3 ? 0.05 : 0.02), mat); p.position.set(dir * w / 2, h / 2 + 0.15, 0);
        if (t === 1) { p.material = new THREE.MeshStandardMaterial({ color: 0xa3a6a8, roughness: 0.4, metalness: 0.8, transparent: true, opacity: 0.45 }); } leaf.add(p); }
      hinge.add(leaf); this.group.add(hinge); this.leaves.push({ hinge, leaf, dir });
    }
    this.#col((g0 + g1) / 2, PERIM.z1, g1 - g0, h + 0.1, 0);   // the closed gate (switched off while open)
  }

  #barricades(t) {
    const Y = YARD.barricades;
    const wrecks = [], bags = [], coils = [];
    for (const [lx, lz, ry] of WRECKS) {
      const w = toWorld(lx, lz); if (!offRoads(w.x, w.z, 1.6)) continue;
      wrecks.push(new THREE.Matrix4().compose(_p.set(w.x, this.#y(w.x, w.z) + 0.62, w.z), _q.setFromAxisAngle(UP, S.ry + ry + 0.12), _s.set(1, 1, 1)));
      this.wreckPts.push({ x: w.x, z: w.z });
      const c = this.#col(lx, lz, 3.6, 1.25, ry + 0.12, 1.6); c.name = 'PerimeterCol_wreck';
    }
    this.#inst(new THREE.BoxGeometry(3.6, 1.25, 1.6), this.mats.wreck, wrecks, 'Wrecks');
    if (t >= 2) for (const [[ax, az], [bx, bz]] of BARR) {
      const len = Math.hypot(bx - ax, bz - az), ry = Math.atan2(-(bz - az), bx - ax), n = Math.floor(len / 0.62);
      let run = null;
      for (let k = 0; k < n; k++) {
        const u = (k + 0.5) / n, lx = ax + (bx - ax) * u, lz = az + (bz - az) * u, w = toWorld(lx, lz);
        const ok = offRoads(w.x, w.z, 1.0) && !this.wreckPts.some((p) => Math.hypot(p.x - w.x, p.z - w.z) < 2.4);
        if (!ok) { run = null; continue; }
        const y = this.#y(w.x, w.z);
        for (let l = 0; l < 2; l++) bags.push(new THREE.Matrix4().compose(_p.set(w.x, y + 0.12 + l * 0.24, w.z), _q.setFromAxisAngle(UP, S.ry + ry + (l ? 0.05 : -0.04)), _s.set(1, 1, 1)));
        if (t >= 3 && k % 1 === 0) coils.push(new THREE.Matrix4().compose(_p.set(w.x, y + 0.72, w.z), _q.setFromAxisAngle(UP, S.ry + ry + Math.PI / 2), _s.set(1, 1, 1)));
        if (!run) { run = { a: { x: w.x, z: w.z }, b: { x: w.x, z: w.z } }; this.barrSegs.push(run); } else run.b = { x: w.x, z: w.z };
      }
    }
    this.#inst(new THREE.BoxGeometry(0.6, 0.24, 0.38), this.mats.sand, bags, 'Sandbags');
    this.#inst(new THREE.TorusGeometry(0.32, 0.014, 4, 14), this.mats.wire, coils, 'RazorWire');
  }

  // ------------------------------------------------------------------ gate
  #wantOpen() {
    if (!this.leaves) return true;
    const p = this.controller.position, g = toWorld((PERIM.gate[0] + PERIM.gate[1]) / 2, PERIM.z1);
    const dp = Math.hypot(p.x - g.x, p.z - g.z), siege = this.siege?.state === 'active';
    const v = this.vehicle?.driving ? this.vehicle.pos ?? null : null;
    const dv = v ? Math.hypot(v.x - g.x, v.z - g.z) : Infinity;
    if (dp < 3.5 || dv < 6) return true;
    return !siege && (dp < 9 || dv < 14);
  }
  #applyGate(force = false) {
    const open = this.gateOpen > 0.5;
    for (const c of this.gateCols) if (force || c.off !== open) c.off = open;
  }
  get gateShut() { return !!this.leaves && this.gateOpen < 0.5; }

  update(dt) {
    if (!this.leaves) return;
    const want = this.#wantOpen() ? 1 : 0;
    if (Math.abs(this.gateOpen - want) > 1e-3) {
      const was = this.gateOpen > 0.5;
      this.gateOpen += Math.sign(want - this.gateOpen) * Math.min(Math.abs(want - this.gateOpen), dt * 0.9);
      if ((this.gateOpen > 0.5) !== was) { this.#applyGate(); this.audio?.click?.(); }
      for (const L of this.leaves) L.leaf.rotation.y = L.dir * this.gateOpen * 1.75;   // swings outward (local +z)
    }
  }

  // ------------------------------------------------------------------ zombies
  /** ZombieManager.hazard (chained with the spikes): returns a speed multiplier; may lift a zombie over the wall */
  hazard(z, dt) {
    const T = this.tiers; if (!T.walls && !T.barricades) return 1;
    const p = z.pos;
    if (Math.abs(p.x - S.x) > 26 || Math.abs(p.z - S.z) > 26) { z._climb = 0; return 1; }
    let slow = 1;
    // barricades
    if (T.barricades) {
      const B = YARD.barricades;
      for (const w of this.wreckPts) if (Math.hypot(p.x - w.x, p.z - w.z) < 2.6) { slow = Math.min(slow, B.slow[1]); break; }
      if (T.barricades >= 2) for (const s of this.barrSegs) {
        const abx = s.b.x - s.a.x, abz = s.b.z - s.a.z, L2 = abx * abx + abz * abz || 1;
        const u = Math.max(0, Math.min(1, ((p.x - s.a.x) * abx + (p.z - s.a.z) * abz) / L2));
        if (Math.hypot(p.x - (s.a.x + abx * u), p.z - (s.a.z + abz * u)) > 0.9) continue;
        slow = Math.min(slow, B.slow[T.barricades]);
        if (B.dps[T.barricades] && !z.cfg?.boss) this.zombies.damage?.(z, B.dps[T.barricades] * dt, _hp.set(p.x, p.y + 0.5, p.z), _hd.set(0, 0, 1), false, null, 'trap');
        break;
      }
    }
    // walls: climb over after the tier's time
    if (T.walls) {
      const { lx, lz } = toLocal(p.x, p.z), inside = insideYard(lx, lz), d = edgeDist(lx, lz);
      if (d < PERIM.band && this.#wantsAcross(z, inside)) {
        const atGate = inGateGap(lx, lz);
        if (atGate && (!T.gate || !this.gateShut)) { z._climb = 0; return slow; }   // an open gap / open gate: walk through
        const need = z.cfg?.boss ? 1 : (atGate ? YARD.gate.climb[T.gate] : YARD.walls.climb[T.walls]);
        z._climb = (z._climb ?? 0) + dt;
        slow = Math.min(slow, 0.25);
        if (z._climb >= need) { z._climb = 0; this.#over(z, lx, lz, inside); }
      } else if (z._climb) z._climb = Math.max(0, z._climb - dt * 0.5);
    }
    return slow;
  }
  /** a zombie only climbs toward something: siege walkers into the yard, chasers toward prey on the other side */
  #wantsAcross(z, inside) {
    if (this.siege?.state === 'active' && this.siege.wave?.includes(z)) return !inside;
    if (z.state === 'Chase' || z.state === 'Attack') {
      const p = this.controller.position, q = toLocal(p.x, p.z);
      return insideYard(q.lx, q.lz) !== inside;
    }
    return false;
  }
  /** the point 1.2 m past the boundary on the other side (nearest edge going out; every crossed edge coming in) */
  static overPoint(lx, lz, inside) {
    let ox = lx, oz = lz;
    if (inside) {
      const dA = lx - PERIM.x0, dB = PERIM.x1 - lx, dZ0 = lz - PERIM.z0, dZ1 = PERIM.z1 - lz, m = Math.min(dA, dB, dZ0, dZ1);
      if (m === dA) ox = PERIM.x0 - 1.2; else if (m === dB) ox = PERIM.x1 + 1.2; else if (m === dZ0) oz = PERIM.z0 - 1.2; else oz = PERIM.z1 + 1.2;
    } else {
      if (lx <= PERIM.x0) ox = PERIM.x0 + 1.2; else if (lx >= PERIM.x1) ox = PERIM.x1 - 1.2;
      if (lz <= PERIM.z0) oz = PERIM.z0 + 1.2; else if (lz >= PERIM.z1) oz = PERIM.z1 - 1.2;
    }
    return { lx: ox, lz: oz };
  }
  #over(z, lx, lz, inside) {
    const { lx: ox, lz: oz } = PerimeterSystem.overPoint(lx, lz, inside);
    const w = toWorld(ox, oz);
    this.zombies.warp?.(z, new THREE.Vector3(w.x, this.#y(w.x, w.z), w.z));
    this.dispatchEvent(new CustomEvent('climbed', { detail: { inside: !inside } }));
  }
}
