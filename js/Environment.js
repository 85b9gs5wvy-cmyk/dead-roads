// Environment.js
// Rural apocalyptic street: rolling terrain, cracked asphalt road, dirt shoulders,
// overgrown wind-blown grass, telephone poles + sagging wires, dead trees,
// distant pine line, broken fence, a smoke column and drifting dust.
import * as THREE from 'three';
import { mergeGeometries } from 'three/addons/utils/BufferGeometryUtils.js';
import * as PT from './ProceduralTextures.js';

const { fbm2D, smoothstep, rng } = PT;

// -------------------------------------------------------------------------------------
// Terrain height (shared by meshes, props and the player controller)
// -------------------------------------------------------------------------------------
const pads = []; // flattened building pads {x, z, r0, r1}
export function addFlatPad(x, z, r0, r1) { pads.push({ x, z, r0, r1 }); }

export function terrainHeight(x, z) {
  const ax = Math.abs(x);
  let h = 0;
  h += (fbm2D(x * 0.011, z * 0.011, 4, 3) - 0.45) * 18 * smoothstep(26, 90, ax);   // rolling fields / hills
  h += (fbm2D(x * 0.17, z * 0.17, 3, 9) - 0.5) * 0.28 * smoothstep(4.5, 9, ax);    // lumpy ground
  h -= 0.5 * Math.exp(-(((ax - 8.6) / 1.3) ** 2));                                  // drainage ditches
  let flat = 1;
  for (const p of pads) flat = Math.min(flat, smoothstep(p.r0, p.r1, Math.hypot(x - p.x, z - p.z)));
  h *= flat;
  if (ax < 3.7) h += 0.04 * (1 - (x / 3.6) ** 2); // road crown
  return h;
}

// road surface (slightly above the terrain to avoid z-fighting)
export const ROAD_HALF = 3.6;
export function groundHeight(x, z) {
  return terrainHeight(x, z) + (Math.abs(x) < ROAD_HALF ? 0.03 : 0);
}

// -------------------------------------------------------------------------------------
export class Environment {
  constructor(scene, { quality, anisotropy = 8, onStatus = () => {} } = {}) {
    this.scene = scene;
    this.quality = quality;
    this.aniso = anisotropy;
    this.onStatus = onStatus;
    this.updatables = [];
    this.colliderRoots = []; // objects the player should collide with
    this.exclusions = [];    // xz rects where grass must not grow
    this.lightLevel = 1;     // Phase 3: 1 = day, 0 = pitch-black night (set by DayNightCycle)
  }

  async build() {
    const tick = () => new Promise((r) => requestAnimationFrame(r));
    const tex = this.quality.texSize;
    this.onStatus('Generating asphalt…'); await tick();
    this.tex = {};
    this.tex.asphalt = PT.asphalt(tex, 7, { anisotropy: this.aniso, repeat: [1, 600 / 7.2] });
    this.onStatus('Generating dirt & gravel…'); await tick();
    this.tex.dirt = PT.dirt(tex / 2, 3, { anisotropy: this.aniso });
    this.onStatus('Generating meadow…'); await tick();
    this.tex.grass = PT.grassGround(tex, 5, { anisotropy: this.aniso });
    this.onStatus('Generating bark & wood…'); await tick();
    this.tex.bark = PT.bark(512, 9, { anisotropy: this.aniso, repeat: [2, 3] });
    this.tex.pole = PT.bark(512, 19, { tint: [0.24, 0.20, 0.17], anisotropy: this.aniso, repeat: [1, 8] });
    this.tex.fence = PT.bark(512, 29, { tint: [0.46, 0.44, 0.40], anisotropy: this.aniso, repeat: [1, 1] });

    this.onStatus('Building terrain…'); await tick();
    this.#ground();
    this.#road();
    this.#shoulders();
    this.onStatus('Raising telephone poles…'); await tick();
    this.#poles();
    this.#deadTrees();
    this.#pines();
    this.#fence();
    this.#smoke();
    this.#dust();
  }

  update(dt, t, camera) { for (const u of this.updatables) u(dt, t, camera); }

  // -----------------------------------------------------------------------------------
  #mat(set, extra = {}) {
    return new THREE.MeshStandardMaterial({
      map: set.map, roughnessMap: set.roughnessMap, bumpMap: set.bumpMap, bumpScale: 1.2,
      roughness: 1, metalness: 0, ...extra,
    });
  }

  #ground() {
    // non-uniform grid: dense near the road and play area, coarse at the horizon
    const axis = (limit, fine, fineStep, coarseStep) => {
      const v = [];
      for (let x = -limit; x < -fine; x += coarseStep) v.push(x);
      for (let x = -fine; x < fine; x += fineStep) v.push(x);
      for (let x = fine; x <= limit; x += coarseStep) v.push(x);
      return v;
    };
    const xs = axis(420, 40, 0.5, 5), zs = axis(420, 140, 1, 5);
    const nx = xs.length, nz = zs.length;
    const pos = new Float32Array(nx * nz * 3), uv = new Float32Array(nx * nz * 2), col = new Float32Array(nx * nz * 3);
    for (let j = 0; j < nz; j++) for (let i = 0; i < nx; i++) {
      const k = j * nx + i, x = xs[i], z = zs[j], y = terrainHeight(x, z) - (Math.abs(x) < 3.4 ? 0.05 : 0);
      pos.set([x, y, z], k * 3); uv.set([x / 7, -z / 7], k * 2);
      // macro colour variation: dry straw patches, lush ditch, worn dirt near the road
      const dry = smoothstep(0.45, 0.7, fbm2D(x * 0.025, z * 0.025, 4, 51));
      const lush = Math.exp(-(((Math.abs(x) - 8.6) / 1.6) ** 2));
      const worn = smoothstep(8, 4, Math.abs(x)) * 0.6;
      const v = 0.85 + 0.3 * fbm2D(x * 0.12, z * 0.12, 3, 61);
      let r = 1, g = 1, b = 1;
      r += 0.25 * dry; g += 0.08 * dry; b -= 0.15 * dry;
      r -= 0.15 * lush; b -= 0.05 * lush;
      r += 0.05 * worn; g -= 0.1 * worn; b -= 0.05 * worn;
      col.set([r * v, g * v, b * v], k * 3);
    }
    const idx = [];
    for (let j = 0; j < nz - 1; j++) for (let i = 0; i < nx - 1; i++) {
      const a = j * nx + i, b = a + 1, c = a + nx, d = c + 1;
      idx.push(a, c, b, b, c, d);
    }
    const geo = new THREE.BufferGeometry();
    geo.setAttribute('position', new THREE.BufferAttribute(pos, 3));
    geo.setAttribute('uv', new THREE.BufferAttribute(uv, 2));
    geo.setAttribute('color', new THREE.BufferAttribute(col, 3));
    geo.setIndex(idx); geo.computeVertexNormals();

    const mat = this.#mat(this.tex.grass, { vertexColors: true, bumpScale: 1.5 });
    // break up tiling: blend in a second, rotated & larger sample of the same texture
    mat.onBeforeCompile = (sh) => {
      sh.fragmentShader = sh.fragmentShader.replace('#include <map_fragment>', `
        #ifdef USE_MAP
          vec4 tA = texture2D( map, vMapUv );
          vec2 uvB = mat2(0.8, -0.6, 0.6, 0.8) * vMapUv * 0.31 + vec2(0.37, 0.11);
          vec4 tB = texture2D( map, uvB );
          float m = smoothstep(0.2, 0.8, texture2D( map, vMapUv * 0.043 ).g * 2.6);
          diffuseColor *= mix(tA, tB, 0.35 + 0.3 * m);
        #endif`);
    };
    const mesh = new THREE.Mesh(geo, mat);
    mesh.receiveShadow = true; mesh.name = 'Terrain';
    this.scene.add(mesh);
  }

  #road() {
    const L = 600, segZ = 600, segX = 12;
    const geo = new THREE.PlaneGeometry(ROAD_HALF * 2, L, segX, segZ);
    geo.rotateX(-Math.PI / 2);
    const p = geo.attributes.position;
    for (let i = 0; i < p.count; i++) {
      let x = p.getX(i); const z = p.getZ(i);
      if (Math.abs(Math.abs(x) - ROAD_HALF) < 1e-3) x -= Math.sign(x) * (0.05 + 0.18 * fbm2D(z * 0.4, x, 3, 7)); // ragged edge
      p.setX(i, x); p.setY(i, groundHeight(x * 0.999, z));
    }
    geo.computeVertexNormals();
    const mat = this.#mat(this.tex.asphalt, { bumpScale: 1.0, polygonOffset: true, polygonOffsetFactor: -2, polygonOffsetUnits: -2 });
    const road = new THREE.Mesh(geo, mat);
    road.receiveShadow = true; road.name = 'Road';
    this.scene.add(road);
    this.exclusions.push({ x0: -ROAD_HALF + 0.3, x1: ROAD_HALF - 0.3, z0: -L / 2, z1: L / 2 });
  }

  /** Ribbon along z with per-vertex alpha fade (dirt shoulders, driveway). */
  #ribbon(fnX, z0, z1, dz, cols, { alpha, uvScale = 3, lift = 0.02 }) {
    const rows = Math.ceil((z1 - z0) / dz) + 1;
    const pos = [], uv = [], col = [], idx = [];
    for (let j = 0; j < rows; j++) {
      const z = z0 + j * dz;
      for (let i = 0; i <= cols; i++) {
        const t = i / cols; const [x, zz] = fnX(t, z);
        pos.push(x, terrainHeight(x, zz) + lift, zz); uv.push(x / uvScale, -zz / uvScale);
        col.push(1, 1, 1, alpha(t, z));
      }
    }
    for (let j = 0; j < rows - 1; j++) for (let i = 0; i < cols; i++) {
      const a = j * (cols + 1) + i, b = a + 1, c = a + cols + 1, d = c + 1;
      idx.push(a, c, b, b, c, d);
    }
    const g = new THREE.BufferGeometry();
    g.setAttribute('position', new THREE.Float32BufferAttribute(pos, 3));
    g.setAttribute('uv', new THREE.Float32BufferAttribute(uv, 2));
    g.setAttribute('color', new THREE.Float32BufferAttribute(col, 4));
    g.setIndex(idx); g.computeVertexNormals();
    // make winding face up regardless of direction
    const n = g.attributes.normal; if (n.getY(0) < 0) { g.setIndex(idx.map((v, k) => idx[k - (k % 3) + 2 - (k % 3)])); g.computeVertexNormals(); }
    return g;
  }

  #shoulders() {
    const mat = this.#mat(this.tex.dirt, {
      vertexColors: true, transparent: true, depthWrite: false,
      polygonOffset: true, polygonOffsetFactor: -1, polygonOffsetUnits: -1,
    });
    for (const s of [-1, 1]) {
      const geo = this.#ribbon((t, z) => {
        const w = 2.3 + 1.4 * fbm2D(z * 0.08, s * 3, 3, 13);
        return [s * (ROAD_HALF - 0.25 + t * w), z];
      }, -300, 300, 1, 6, { alpha: (t, z) => 1 - smoothstep(0.55, 1.0, t + 0.25 * (fbm2D(z * 0.3, s, 2, 17) - 0.5)), uvScale: 3 });
      const m = new THREE.Mesh(geo, mat); m.receiveShadow = true; m.renderOrder = 1;
      this.scene.add(m);
      this.exclusions.push({ x0: Math.min(s * ROAD_HALF, s * (ROAD_HALF + 1.6)), x1: Math.max(s * ROAD_HALF, s * (ROAD_HALF + 1.6)), z0: -300, z1: 300, keep: 0.12 });
    }
  }

  /** Dirt driveway from the road to a point (e.g. the porch steps). */
  addDriveway(x0, x1, zc, halfW = 1.3) {
    const mat = this.#mat(this.tex.dirt, { vertexColors: true, transparent: true, depthWrite: false, polygonOffset: true, polygonOffsetFactor: -1, polygonOffsetUnits: -1 });
    const len = Math.abs(x1 - x0), dir = Math.sign(x1 - x0);
    const geo = this.#ribbon((t, s) => {
      const x = x0 + dir * s; const w = halfW * (0.9 + 0.3 * fbm2D(s * 0.3, 7, 2, 3));
      return [x, zc + (t - 0.5) * 2 * w];
    }, 0, len, 0.5, 8, { alpha: (t, s) => (1 - smoothstep(0.65, 1, Math.abs(t - 0.5) * 2)) * smoothstep(0, 1.5, s) * smoothstep(len, len - 0.8, s), uvScale: 3, lift: 0.025 });
    const m = new THREE.Mesh(geo, mat); m.receiveShadow = true; m.renderOrder = 1;
    this.scene.add(m);
    this.exclusions.push({ x0: Math.min(x0, x1), x1: Math.max(x0, x1), z0: zc - halfW * 0.7, z1: zc + halfW * 0.7 });
  }

  // -----------------------------------------------------------------------------------
  #poles() {
    const r = rng(42);
    const poleGeos = [], wireGeos = [];
    const X = 10.8, spacing = 38;
    const tops = [];
    for (let z = -266; z <= 266; z += spacing) {
      const zz = z + (r() - 0.5) * 3;
      const base = new THREE.Vector3(X + (r() - 0.5) * 0.4, terrainHeight(X, zz) - 0.4, zz);
      const lean = new THREE.Euler((r() - 0.5) * 0.07, r() * 6.28, (r() - 0.5) * 0.07);
      const M = new THREE.Matrix4().compose(base, new THREE.Quaternion().setFromEuler(new THREE.Euler(lean.x, 0, lean.z)), new THREE.Vector3(1, 1, 1));
      const pole = new THREE.CylinderGeometry(0.11, 0.15, 10.5, 10, 1); pole.translate(0, 5.25, 0);
      const arm = new THREE.BoxGeometry(2.3, 0.12, 0.12); arm.translate(0, 9.6, 0.13);
      const brace = new THREE.BoxGeometry(1.2, 0.06, 0.05); brace.rotateZ(0.5); brace.translate(-0.4, 9.25, 0.13);
      const parts = [pole, arm, brace];
      const ins = [];
      for (const ax of [-1.0, -0.35, 1.0]) {
        const g = new THREE.CylinderGeometry(0.035, 0.05, 0.18, 8); g.translate(ax, 9.75, 0.13); parts.push(g);
        ins.push(new THREE.Vector3(ax, 9.84, 0.13).applyMatrix4(M));
      }
      if (r() < 0.5) { const tf = new THREE.CylinderGeometry(0.28, 0.28, 0.8, 12); tf.translate(0.0, 8.4, -0.3); parts.push(tf); }
      for (const g of parts) { g.applyMatrix4(M); poleGeos.push(g.index ? g : g); }
      tops.push(ins);
    }
    // sagging wires (one span has snapped and hangs down)
    const broken = 6;
    for (let i = 0; i < tops.length - 1; i++) for (let w = 0; w < 3; w++) {
      const a = tops[i][w], b = tops[i + 1][w];
      const pts = [];
      const sag = 0.9 + w * 0.08;
      const snapped = i === broken && w === 2;
      for (let k = 0; k <= 24; k++) {
        const t = k / 24; const p = a.clone().lerp(b, t);
        if (snapped) {
          if (t > 0.5) continue;
          const drop = t * 2; p.copy(a).lerp(b, t * 0.55); p.y = THREE.MathUtils.lerp(a.y, terrainHeight(p.x, p.z) + 0.05, drop ** 1.6); p.x += drop * 0.6;
        } else p.y -= sag * 4 * t * (1 - t);
        pts.push(p);
      }
      wireGeos.push(new THREE.TubeGeometry(new THREE.CatmullRomCurve3(pts), snapped ? 20 : 24, 0.012, 4, false));
    }
    const pm = this.#mat(this.tex.pole, { bumpScale: 2 });
    const poles = new THREE.Mesh(mergeGeometries(poleGeos), pm);
    poles.castShadow = poles.receiveShadow = true; poles.name = 'TelephonePoles';
    const wires = new THREE.Mesh(mergeGeometries(wireGeos), new THREE.MeshStandardMaterial({ color: 0x151515, roughness: 0.55, metalness: 0.3 }));
    wires.name = 'Wires_NoCol';
    this.scene.add(poles, wires);
  }

  #deadTrees() {
    // Phase 8: three branching tree shapes drawn as InstancedMeshes (3 draw calls instead of one per tree)
    const r = rng(7);
    const mat = this.#mat(this.tex.bark, { bumpScale: 2.5 });
    const spots = [[-27, -16], [-14, 6], [-30, 3], [17, -22], [21, 12], [-9.8, -28], [13, 34], [-24, 26], [30, -6], [-40, -30], [35, 28]];
    const group = new THREE.Group(); group.name = 'DeadTrees';
    const makeTree = () => {
      const geos = [];
      const branch = (start, dir, len, rad, depth) => {
        const g = new THREE.CylinderGeometry(rad * 0.62, rad, len, depth > 2 ? 7 : 5, 1, true);
        g.translate(0, len / 2, 0);
        const q = new THREE.Quaternion().setFromUnitVectors(new THREE.Vector3(0, 1, 0), dir);
        g.applyMatrix4(new THREE.Matrix4().compose(start, q, new THREE.Vector3(1, 1, 1)));
        geos.push(g);
        if (depth === 0 || rad < 0.015) return;
        const end = start.clone().addScaledVector(dir, len);
        const n = depth > 2 ? 2 + (r() < 0.5 ? 1 : 0) : 2 + (r() < 0.3 ? 1 : 0);
        for (let k = 0; k < n; k++) {
          const axis = new THREE.Vector3(r() - 0.5, 0, r() - 0.5).normalize();
          const nd = dir.clone().applyAxisAngle(axis, 0.35 + r() * 0.6);
          nd.y += 0.15; nd.normalize();
          const at = k === 0 ? end : start.clone().addScaledVector(dir, len * (0.55 + r() * 0.4));
          branch(at, nd, len * (0.62 + r() * 0.15), rad * 0.62, depth - 1);
        }
      };
      branch(new THREE.Vector3(0, 0, 0), new THREE.Vector3((r() - 0.5) * 0.15, 1, (r() - 0.5) * 0.15).normalize(), 3.5 + r() * 2.5, 0.2 + r() * 0.12, 5);
      const g = mergeGeometries(geos); geos.forEach((x) => x.dispose());
      return g;
    };
    const VARIANTS = 3;
    const meshes = Array.from({ length: VARIANTS }, () => {
      const m = new THREE.InstancedMesh(makeTree(), mat, Math.ceil(spots.length / VARIANTS));
      m.castShadow = m.receiveShadow = true; m.count = 0; m.name = 'DeadTree_NoCol';
      return m;
    });
    const M = new THREE.Matrix4(), Qn = new THREE.Quaternion(), S = new THREE.Vector3(), P = new THREE.Vector3(), up = new THREE.Vector3(0, 1, 0);
    spots.forEach(([x, z], i) => {
      const h0 = terrainHeight(x, z) - 0.2, inst = meshes[i % VARIANTS], sc = 0.85 + r() * 0.3;
      inst.setMatrixAt(inst.count++, M.compose(P.set(x, h0, z), Qn.setFromAxisAngle(up, r() * 6.28), S.set(sc, sc, sc)));
      this.exclusions.push({ x0: x - 0.4, x1: x + 0.4, z0: z - 0.4, z1: z + 0.4 });
      // only the trunk should block the player
      const trunk = new THREE.Mesh(new THREE.CylinderGeometry(0.25, 0.25, 3, 6), new THREE.MeshBasicMaterial());
      trunk.position.set(x, h0 + 1.5, z); trunk.visible = false; trunk.name = 'TrunkCollider';
      group.add(trunk); this.colliderRoots.push(trunk);
    });
    for (const m of meshes) { m.instanceMatrix.needsUpdate = true; m.computeBoundingSphere(); group.add(m); }
    this.scene.add(group);
  }

  #pines() {
    const r = rng(99);
    const parts = [];
    const trunk = new THREE.CylinderGeometry(0.12, 0.22, 3, 6); trunk.translate(0, 1.5, 0);
    parts.push([trunk, new THREE.Color(0x2a2119)]);
    const layers = 6;
    for (let i = 0; i < layers; i++) {
      const t = i / layers;
      const cone = new THREE.ConeGeometry(2.6 * (1 - t * 0.8), 3.2 - t, 9, 1);
      const p = cone.attributes.position;
      for (let k = 0; k < p.count; k++) if (p.getY(k) < 0) { const f = 1 + (r() - 0.5) * 0.35; p.setX(k, p.getX(k) * f); p.setZ(k, p.getZ(k) * f); p.setY(k, p.getY(k) - r() * 0.4); }
      cone.translate(0, 2.4 + i * 1.55, 0);
      parts.push([cone, new THREE.Color().setHSL(0.27, 0.25, 0.08 + t * 0.06)]);
    }
    const geos = parts.map(([g, c]) => {
      g = g.toNonIndexed();
      const n = g.attributes.position.count, col = new Float32Array(n * 3);
      for (let k = 0; k < n; k++) { const v = 0.8 + r() * 0.4; col.set([c.r * v, c.g * v, c.b * v], k * 3); }
      g.setAttribute('color', new THREE.BufferAttribute(col, 3)); g.deleteAttribute('uv');
      return g;
    });
    const geo = mergeGeometries(geos); geo.computeVertexNormals();
    const mat = new THREE.MeshStandardMaterial({ vertexColors: true, roughness: 0.95, flatShading: true });
    const count = this.quality.pines;
    const inst = new THREE.InstancedMesh(geo, mat, count);
    const m = new THREE.Matrix4(), q = new THREE.Quaternion(), s = new THREE.Vector3(), p = new THREE.Vector3();
    let placed = 0, tries = 0;
    while (placed < count && tries < count * 40) {
      tries++;
      const x = (r() < 0.5 ? -1 : 1) * (36 + r() ** 0.7 * 230), z = (r() - 0.5) * 560;
      if (fbm2D(x * 0.018, z * 0.018, 3, 5) < 0.47) continue; // forest patches
      const sc = 0.8 + r() * 0.9;
      p.set(x, terrainHeight(x, z) - 0.3, z); q.setFromAxisAngle(new THREE.Vector3(0, 1, 0), r() * 6.28); s.set(sc, sc * (0.85 + r() * 0.4), sc);
      inst.setMatrixAt(placed++, m.compose(p, q, s));
    }
    inst.count = placed; inst.receiveShadow = true; inst.name = 'PineLine_NoCol';
    this.scene.add(inst);
  }

  #fence() {
    // weathered split-rail fence along the yard, gap for the driveway, some rails down
    // Phase 8: posts and rails are two InstancedMeshes; each run gets one invisible box collider
    const r = rng(5);
    const X = -10.2;
    const mat = this.#mat(this.tex.fence, { bumpScale: 2 });
    const runs = [[-24, -9.8], [-6.2, 6]];
    const group = new THREE.Group(); group.name = 'Fence';
    const postM = [], railM = [];
    const M = new THREE.Matrix4(), E = new THREE.Euler(), Qn = new THREE.Quaternion(), P = new THREE.Vector3(), ONE = new THREE.Vector3(1, 1, 1);
    for (const [z0, z1] of runs) {
      let hMin = Infinity, hMax = -Infinity;
      for (let z = z0; z <= z1 + 0.01; z += 2.4) {
        const h = terrainHeight(X, z); hMin = Math.min(hMin, h); hMax = Math.max(hMax, h);
        postM.push(M.compose(P.set(X, h + 0.55, z), Qn.setFromEuler(E.set(0, r(), (r() - 0.5) * 0.12, 'ZYX')), ONE).clone());
        if (z + 2.4 > z1 + 0.01) break;
        for (const y of [0.5, 1.0]) {
          const fallen = r() < 0.12;
          if (fallen) railM.push(M.compose(P.set(X + 0.12, h + 0.25, z + 1.2), Qn.setFromEuler(E.set(0.35 * (r() < 0.5 ? 1 : -1), 0, 0)), ONE).clone());
          else railM.push(M.compose(P.set(X, h + y, z + 1.2), Qn.setFromEuler(E.set((r() - 0.5) * 0.05, 0, 0)), ONE).clone());
        }
      }
      // collider for the whole run (same footprint the merged mesh used to have)
      const col = new THREE.Mesh(new THREE.BoxGeometry(0.42, hMax - hMin + 1.3, z1 - z0 + 0.15), new THREE.MeshBasicMaterial());
      col.position.set(X + 0.05, (hMin + hMax) / 2 + 0.6, (z0 + z1) / 2); col.visible = false; col.name = 'FenceCollider';
      group.add(col); this.colliderRoots.push(col);
    }
    const inst = (geo, list, name) => {
      const m = new THREE.InstancedMesh(geo, mat, list.length); m.name = name;
      list.forEach((mm, i) => m.setMatrixAt(i, mm)); m.instanceMatrix.needsUpdate = true; m.computeBoundingSphere();
      m.castShadow = m.receiveShadow = true; group.add(m);
    };
    inst(new THREE.BoxGeometry(0.13, 1.35, 0.13), postM, 'FencePosts_NoCol');
    inst(new THREE.BoxGeometry(0.08, 0.11, 2.55), railM, 'FenceRails_NoCol');
    this.scene.add(group);
  }

  #smoke() {
    // distant burning-town smoke column (cheap sprite stack, slowly rising & drifting)
    const tex = PT.smokePuff(128, 4);
    const base = new THREE.Vector3(-170, terrainHeight(-170, -260) + 5, -260);
    const puffs = [];
    const N = 46, life = 70, r = rng(3);
    for (let i = 0; i < N; i++) {
      const mat = new THREE.SpriteMaterial({ map: tex, color: new THREE.Color(0x3e3833), transparent: true, depthWrite: false, fog: false, opacity: 0.5 });
      const s = new THREE.Sprite(mat); s.material.rotation = r() * 6.28;
      puffs.push({ s, t0: (i / N) * life, jitter: new THREE.Vector3((r() - 0.5) * 6, 0, (r() - 0.5) * 6) });
      this.scene.add(s);
    }
    this.updatables.push((dt, t) => {
      for (const p of puffs) {
        const a = ((t + p.t0) % life) / life;
        const y = a * 140;
        p.s.position.set(base.x + p.jitter.x + y * 0.55 + Math.sin(t * 0.05 + p.t0) * 3, base.y + y, base.z + p.jitter.z - y * 0.15);
        const sc = 12 + a * 55; p.s.scale.set(sc, sc, 1);
        p.s.material.opacity = smoothstep(0, 0.08, a) * (1 - a) * 0.55;
        const lit = (0.24 + 0.5 * a) * (0.06 + 0.94 * this.lightLevel); p.s.material.color.setRGB(lit * 0.9, lit * 0.82, lit * 0.74);
      }
    });
  }

  #dust() {
    const N = this.quality.dust ?? 900, R = 14, H = 7;
    const pos = new Float32Array(N * 3), seed = new Float32Array(N), r = rng(77);
    for (let i = 0; i < N; i++) { pos.set([(r() - 0.5) * 2 * R, r() * H, (r() - 0.5) * 2 * R], i * 3); seed[i] = r(); }
    const g = new THREE.BufferGeometry(); g.setAttribute('position', new THREE.BufferAttribute(pos, 3));
    const mat = new THREE.PointsMaterial({ map: PT.softDot(64), size: 0.035, color: 0xffe0b0, transparent: true, opacity: 0.55, depthWrite: false, blending: THREE.AdditiveBlending, sizeAttenuation: true });
    const pts = new THREE.Points(g, mat); pts.frustumCulled = false; pts.name = 'Dust';
    this.scene.add(pts);
    this.updatables.push((dt, t, cam) => {
      mat.opacity = 0.08 + 0.47 * this.lightLevel;   // motes only catch light during the day
      const a = g.attributes.position;
      for (let i = 0; i < N; i++) {
        let x = a.getX(i) + (0.15 + Math.sin(t * 0.3 + seed[i] * 20) * 0.1) * dt;
        let y = a.getY(i) + Math.sin(t * 0.7 + seed[i] * 40) * 0.05 * dt;
        let z = a.getZ(i) + Math.cos(t * 0.25 + seed[i] * 30) * 0.08 * dt;
        // wrap around the camera
        const cx = cam.position.x, cy = cam.position.y - 2, cz = cam.position.z;
        if (x - cx > R) x -= 2 * R; else if (x - cx < -R) x += 2 * R;
        if (z - cz > R) z -= 2 * R; else if (z - cz < -R) z += 2 * R;
        if (y - cy > H) y -= H; else if (y - cy < 0) y += H;
        a.setXYZ(i, x, y, z);
      }
      a.needsUpdate = true;
    });
  }

  // -----------------------------------------------------------------------------------
  /** Instanced, wind-animated grass clumps. Call after models are placed (uses exclusions). */
  buildGrass(extraExclusions = []) {
    const excl = [...this.exclusions, ...extraExclusions];
    const r = rng(2024);
    // clump geometry: curved tapered blades
    const blades = 6, segs = 3;
    const pos = [], nor = [], col = [], idx = [];
    for (let b = 0; b < blades; b++) {
      const ang = r() * Math.PI * 2, rad = r() * 0.22;
      const ox = Math.cos(ang) * rad, oz = Math.sin(ang) * rad;
      const face = r() * Math.PI * 2, lean = 0.15 + r() * 0.45, h = 0.65 + r() * 0.35, w = 0.03 + r() * 0.02;
      const fx = Math.cos(face), fz = Math.sin(face);
      const base = pos.length / 3;
      for (let s = 0; s <= segs; s++) {
        const t = s / segs, bend = lean * t * t;
        const cx = ox + fz * bend * h, cz = oz - fx * bend * h, cy = h * t;
        const hw = w * (1 - t * 0.92);
        pos.push(cx - fx * hw, cy, cz - fz * hw, cx + fx * hw, cy, cz + fz * hw);
        const up = 0.65; nor.push(fz * (1 - up), up, -fx * (1 - up), fz * (1 - up), up, -fx * (1 - up));
        const c = 0.28 + 0.72 * t; col.push(c, c, c, c, c, c);
      }
      for (let s = 0; s < segs; s++) { const a = base + s * 2; idx.push(a, a + 1, a + 2, a + 1, a + 3, a + 2); }
    }
    const geo = new THREE.BufferGeometry();
    geo.setAttribute('position', new THREE.Float32BufferAttribute(pos, 3));
    geo.setAttribute('normal', new THREE.Float32BufferAttribute(nor, 3));
    geo.setAttribute('color', new THREE.Float32BufferAttribute(col, 3));
    geo.setIndex(idx); geo.normalizeNormals();

    const mat = new THREE.MeshStandardMaterial({ vertexColors: true, side: THREE.DoubleSide, roughness: 0.85, metalness: 0, envMapIntensity: 0.5 });
    const uniforms = { uTime: { value: 0 }, uWind: { value: 1 } };
    mat.onBeforeCompile = (sh) => {
      Object.assign(sh.uniforms, uniforms);
      sh.vertexShader = 'uniform float uTime;\nuniform float uWind;\n' + sh.vertexShader.replace('#include <begin_vertex>', `
        #include <begin_vertex>
        #ifdef USE_INSTANCING
          vec2 ip = vec2(instanceMatrix[3][0], instanceMatrix[3][2]);
        #else
          vec2 ip = vec2(0.0);
        #endif
        float hh = position.y * position.y;
        float gust = sin(uTime * 0.6 + ip.x * 0.05) * 0.5 + 0.5;
        float sway = sin(uTime * 1.9 + ip.x * 0.37 + ip.y * 0.21) * 0.6 + sin(uTime * 3.7 + ip.x * 1.3 + ip.y) * 0.25;
        transformed.x += (sway * 0.12 + gust * 0.18) * hh * uWind;
        transformed.z += (sway * 0.06) * hh * uWind;`);
    };
    this.updatables.push((dt, t) => { uniforms.uTime.value = t; });

    const count = this.quality.grass;
    const inst = new THREE.InstancedMesh(geo, mat, count);
    const m = new THREE.Matrix4(), q = new THREE.Quaternion(), s = new THREE.Vector3(), p = new THREE.Vector3(), up = new THREE.Vector3(0, 1, 0);
    const c = new THREE.Color(), green = new THREE.Color(0x6f7a3a), straw = new THREE.Color(0xa89a62), brown = new THREE.Color(0x6b5a3a);
    const cx = -6, cz = -2; // play-area centre
    let placed = 0, tries = 0;
    while (placed < count && tries < count * 25) {
      tries++;
      const ang = r() * Math.PI * 2, dist = 70 * Math.pow(r(), 0.75);
      const x = cx + Math.cos(ang) * dist * 1.1, z = cz + Math.sin(ang) * dist * 1.6;
      const ax = Math.abs(x);
      let d = 1;
      if (ax < ROAD_HALF - 0.4) continue;
      if (ax < ROAD_HALF + 0.2) d = 0.12;           // weeds in the crumbling edge
      else if (ax < ROAD_HALF + 2.0) d = 0.3;       // sparse on the gravel
      d *= 0.35 + 0.65 * smoothstep(0.25, 0.55, fbm2D(x * 0.06, z * 0.06, 3, 77));
      d *= 1 + 0.5 * Math.exp(-(((ax - 8.6) / 1.5) ** 2));
      d *= 1 - smoothstep(45, 95, Math.hypot((x - cx) / 1.1, (z - cz) / 1.6));
      if (r() > d) continue;
      let blocked = false;
      for (const e of excl) if (x > e.x0 && x < e.x1 && z > e.z0 && z < e.z1 && !(e.keep && r() < e.keep)) { blocked = true; break; }
      if (blocked) continue;
      const sc = 0.55 + r() * 0.7, tall = 0.5 + r() * 0.9 * (1 - smoothstep(4, 3, ax));
      p.set(x, terrainHeight(x, z) - 0.02, z); q.setFromAxisAngle(up, r() * 6.28); s.set(sc, sc * tall, sc);
      inst.setMatrixAt(placed, m.compose(p, q, s));
      const k = r(); c.copy(green).lerp(straw, smoothstep(0.2, 0.9, k + 0.4 * fbm2D(x * 0.04, z * 0.04, 2, 8))).lerp(brown, r() * 0.25);
      inst.setColorAt(placed, c);
      placed++;
    }
    inst.count = placed; inst.receiveShadow = true; inst.castShadow = false; inst.name = 'Grass_NoCol';
    inst.instanceMatrix.needsUpdate = true; if (inst.instanceColor) inst.instanceColor.needsUpdate = true;
    inst.computeBoundingSphere?.();
    this.scene.add(inst);
    return placed;
  }
}


// =====================================================================================
// Phase 3 – Day → Dusk → Night cycle
// =====================================================================================
const C = (hex) => new THREE.Color(hex);
// keyframes by clock hour; colours are sRGB hex (converted to linear by THREE.Color)
const SKY_KEYS = [
  { h: 0.0,  sun: 0.06, sunCol: C(0x8fa4d8), elev: 28, hemi: 0.03, hemiSky: C(0x2a3550), hemiGnd: C(0x0a0a0c), fog: C(0x05070b), den: 0.034, zen: C(0x010208), hor: C(0x05080f), glow: [0.10, 0.12, 0.2], env: 0.015, cloud: 0.6 },
  { h: 5.0,  sun: 0.06, sunCol: C(0x8fa4d8), elev: 28, hemi: 0.03, hemiSky: C(0x2a3550), hemiGnd: C(0x0a0a0c), fog: C(0x05070b), den: 0.034, zen: C(0x010208), hor: C(0x05080f), glow: [0.10, 0.12, 0.2], env: 0.015, cloud: 0.6 },
  { h: 6.0,  sun: 1.1,  sunCol: C(0xff9e6a), elev: 2,  hemi: 0.35, hemiSky: C(0x6c6f80), hemiGnd: C(0x2c2622), fog: C(0x4a4550), den: 0.016, zen: C(0x2a3140), hor: C(0x8a6a62), glow: [1.0, 0.5, 0.35], env: 0.2, cloud: 0.55 },
  { h: 8.5,  sun: 3.3,  sunCol: C(0xffe2c0), elev: 22, hemi: 0.85, hemiSky: C(0xaebccb), hemiGnd: C(0x4a3f33), fog: C(0x8a8a86), den: 0.0105, zen: C(0x52637a), hor: C(0xa9a59a), glow: [1.0, 0.8, 0.6], env: 0.5, cloud: 0.5 },
  { h: 13.0, sun: 3.8,  sunCol: C(0xfff0dc), elev: 38, hemi: 1.0,  hemiSky: C(0xb7c3cf), hemiGnd: C(0x4a3f33), fog: C(0x8f8e88), den: 0.0095, zen: C(0x4f6680), hor: C(0xb0aca0), glow: [1.0, 0.85, 0.7], env: 0.6, cloud: 0.5 },
  { h: 17.5, sun: 4.2,  sunCol: C(0xffcf9a), elev: 14, hemi: 0.9,  hemiSky: C(0xb7c3cf), hemiGnd: C(0x4a3f33), fog: C(0x9c8a79), den: 0.0105, zen: C(0x4e5866), hor: C(0xc79f7c), glow: [1.0, 0.62, 0.33], env: 0.55, cloud: 0.52 },
  { h: 19.3, sun: 0.9,  sunCol: C(0xff7a45), elev: 3,  hemi: 0.3,  hemiSky: C(0x5a5466), hemiGnd: C(0x231c18), fog: C(0x4b3a37), den: 0.015, zen: C(0x232838), hor: C(0x7a4a3a), glow: [1.0, 0.4, 0.2], env: 0.16, cloud: 0.55 },
  { h: 20.6, sun: 0.06, sunCol: C(0x8fa4d8), elev: 28, hemi: 0.03, hemiSky: C(0x2a3550), hemiGnd: C(0x0a0a0c), fog: C(0x05070b), den: 0.034, zen: C(0x010208), hor: C(0x05080f), glow: [0.10, 0.12, 0.2], env: 0.015, cloud: 0.6 },
  { h: 24.0, sun: 0.06, sunCol: C(0x8fa4d8), elev: 28, hemi: 0.03, hemiSky: C(0x2a3550), hemiGnd: C(0x0a0a0c), fog: C(0x05070b), den: 0.034, zen: C(0x010208), hor: C(0x05080f), glow: [0.10, 0.12, 0.2], env: 0.015, cloud: 0.6 },
];

/**
 * Drives sun, hemisphere light, fog, sky shader and IBL intensity through a full day.
 * Events: 'newDay' (at 06:00, detail = day number), 'phase' (detail = 'Day'|'Dusk'|'Night'|'Dawn').
 */
export class DayNightCycle extends EventTarget {
  constructor({ scene, sun, hemi, sky, sunDir, env = null, lengthSec = 600, startHour = 16.5, densityMul = 1 }) {
    super();
    Object.assign(this, { scene, sun, hemi, sky, sunDir, env, lengthSec, densityMul });
    this.hour = startHour;
    this.day = 1;
    this.paused = false;
    const flat = new THREE.Vector3(sunDir.x, 0, sunDir.z).normalize();
    this.azimuth = Math.atan2(flat.x, flat.z);
    this.phase = this.#phaseOf(this.hour);
    this._c = new THREE.Color();
    this.apply();
  }

  get daylight() { return THREE.MathUtils.clamp(this.sun.intensity / 3.5, 0, 1); }
  /** 0 by day, 1 in full darkness */
  get night() { return 1 - smoothstep(0.02, 0.35, this.daylight); }
  get clock() {
    const h = Math.floor(this.hour), m = Math.floor((this.hour - h) * 60);
    return `${String(h).padStart(2, '0')}:${String(m).padStart(2, '0')}`;
  }

  #phaseOf(h) {
    if (h >= 5 && h < 7) return 'Dawn';
    if (h >= 7 && h < 18.5) return 'Day';
    if (h >= 18.5 && h < 20.6) return 'Dusk';
    return 'Night';
  }

  /** Jump the clock forward (debug key / sleeping). */
  skip(hours) { this.#advance(hours); this.apply(); }

  update(dt) {
    if (this.paused) return;
    this.#advance((dt / this.lengthSec) * 24);
    this.apply();
  }

  #advance(hours) {
    const before = this.hour;
    this.hour += hours;
    while (this.hour >= 24) this.hour -= 24;
    // new day at dawn (06:00): one full day/night cycle has passed
    const crossed = (before < 6 && (this.hour >= 6 || this.hour < before)) || (before >= 6 && this.hour >= 6 && this.hour < before);
    if (crossed) { this.day++; this.dispatchEvent(new CustomEvent('newDay', { detail: this.day })); }
    const ph = this.#phaseOf(this.hour);
    if (ph !== this.phase) { this.phase = ph; this.dispatchEvent(new CustomEvent('phase', { detail: ph })); }
  }

  apply() {
    const h = this.hour;
    let i = 0; while (i < SKY_KEYS.length - 2 && SKY_KEYS[i + 1].h <= h) i++;
    const a = SKY_KEYS[i], b = SKY_KEYS[i + 1];
    const t = smoothstep(0, 1, (h - a.h) / Math.max(1e-6, b.h - a.h));
    const L = (x, y) => x + (y - x) * t;

    this.sun.intensity = L(a.sun, b.sun);
    this.sun.color.copy(a.sunCol).lerp(b.sunCol, t);
    const el = THREE.MathUtils.degToRad(L(a.elev, b.elev));
    this.sunDir.set(Math.cos(el) * Math.sin(this.azimuth), Math.sin(el), Math.cos(el) * Math.cos(this.azimuth)).normalize();

    this.hemi.intensity = L(a.hemi, b.hemi);
    this.hemi.color.copy(a.hemiSky).lerp(b.hemiSky, t);
    this.hemi.groundColor.copy(a.hemiGnd).lerp(b.hemiGnd, t);

    const fog = this.scene.fog;
    fog.color.copy(a.fog).lerp(b.fog, t);   // the sky shader shares this Color object
    fog.density = L(a.den, b.den) * this.densityMul;   // Phase 4: low quality pulls the fog in

    const u = this.sky.material.uniforms;
    u.zenith.value.copy(a.zen).lerp(b.zen, t);
    u.horizon.value.copy(a.hor).lerp(b.hor, t);
    u.sunColor.value.setRGB(L(a.glow[0], b.glow[0]), L(a.glow[1], b.glow[1]), L(a.glow[2], b.glow[2]));
    u.cloudCover.value = L(a.cloud, b.cloud);
    this.scene.environmentIntensity = L(a.env, b.env);
    if (this.env) this.env.lightLevel = this.daylight;
    this.post?.();   // Phase 5: WeatherSystem layers clouds / rain / lightning on top
  }
}
