// Environment.js
// Rural apocalyptic street: rolling terrain, cracked asphalt road, dirt shoulders,
// overgrown wind-blown grass, telephone poles + sagging wires, dead trees,
// distant pine line, broken fence, a smoke column and drifting dust.
import * as THREE from 'three';
import { mergeGeometries } from 'three/addons/utils/BufferGeometryUtils.js';
import * as PT from './ProceduralTextures.js';
import * as CITY from './CityLayout.js';   // v1.1 urban district

const { fbm2D, smoothstep, rng } = PT;

// -------------------------------------------------------------------------------------
// Terrain height (shared by meshes, props and the player controller)
// -------------------------------------------------------------------------------------
const pads = []; // flattened building pads {x, z, r0, r1}
export function addFlatPad(x, z, r0, r1) { pads.push({ x, z, r0, r1 }); }

export function terrainHeight(x, z) {
  const ax = Math.abs(x);
  let h = 0;
  h += (fbm2D(x * 0.011, z * 0.011, 4, 3) - 0.45) * 18 * smoothstep(40, 110, ax);  // hills beyond the city
  h += (fbm2D(x * 0.17, z * 0.17, 3, 9) - 0.5) * 0.28;                              // lumpy ground
  h *= 1 - CITY.cityMask(x, z);                                                      // v1.1: the district is flat
  let flat = 1;
  for (const p of pads) flat = Math.min(flat, smoothstep(p.r0, p.r1, Math.hypot(x - p.x, z - p.z)));
  return h * flat;
}

// v1.1: streets / alleys sit 3 cm above the base ground, sidewalks are raised 15 cm (curbs)
export const ROAD_HALF = CITY.AVENUE.x1;
export function groundHeight(x, z) {
  return terrainHeight(x, z) + CITY.surfaceLift(x, z);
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
    this.tex.asphalt = PT.asphalt(tex, 7, { anisotropy: this.aniso, repeat: [1, 1] });   // v1.1: streets use world-space UVs (one tile = 7.2 m)
    this.onStatus('Generating dirt & gravel…'); await tick();
    this.tex.dirt = PT.dirt(tex / 2, 3, { anisotropy: this.aniso });
    this.onStatus('Generating meadow…'); await tick();
    this.tex.grass = PT.grassGround(tex, 5, { anisotropy: this.aniso });
    this.onStatus('Generating bark & wood…'); await tick();
    this.tex.bark = PT.bark(512, 9, { anisotropy: this.aniso, repeat: [2, 3] });
    this.tex.pole = PT.bark(512, 19, { tint: [0.24, 0.20, 0.17], anisotropy: this.aniso, repeat: [1, 8] });
    this.tex.fence = PT.bark(512, 29, { tint: [0.46, 0.44, 0.40], anisotropy: this.aniso, repeat: [1, 1] });

    this.tex.concrete = PT.dirt(tex / 2, 21, { anisotropy: this.aniso });   // re-tinted below for sidewalks
    this.onStatus('Building terrain…'); await tick();
    this.#ground();
    this.onStatus('Paving the city streets…'); await tick();
    this.#streets();
    this.#sidewalks();
    this.#markings();
    this.onStatus('Wiring streetlights…'); await tick();
    this.#streetlights();
    this.#skyline();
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
    const xs = axis(420, 52, 1, 5), zs = axis(420, 225, 1.5, 5);   // v1.1: fine grid over the whole district
    const nx = xs.length, nz = zs.length;
    const pos = new Float32Array(nx * nz * 3), uv = new Float32Array(nx * nz * 2), col = new Float32Array(nx * nz * 3);
    for (let j = 0; j < nz; j++) for (let i = 0; i < nx; i++) {
      const x = xs[i], z = zs[j], k = j * nx + i;
      const surf = CITY.surfaceAt(x, z), paved = surf === 'street' || surf === 'alley';
      const y = terrainHeight(x, z) - (paved ? 0.05 : 0);
      pos.set([x, y, z], k * 3); uv.set([x / 7, -z / 7], k * 2);
      // macro colour variation: dry straw patches; inside the city the lots are trampled dirt and rubble
      const dry = smoothstep(0.45, 0.7, fbm2D(x * 0.025, z * 0.025, 4, 51));
      const city = CITY.cityMask(x, z, 6);
      const v = 0.85 + 0.3 * fbm2D(x * 0.12, z * 0.12, 3, 61);
      let r = 1, g = 1, b = 1;
      r += 0.25 * dry; g += 0.08 * dry; b -= 0.15 * dry;
      r -= 0.12 * city; g -= 0.28 * city; b -= 0.2 * city;              // brown-grey city dirt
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

  // ---- v1.1 Urban district: streets, sidewalks, markings ----------------------------------
  /** flat quad list → BufferGeometry with world-space UVs (u = x / tile, v = −z / tile) */
  #quads(rects, yOf, tile = 7.2) {
    const pos = [], uv = [], idx = [];
    for (const r of rects) {
      const n = pos.length / 3;
      const y = yOf(r);
      for (const [x, z] of [[r.x0, r.z0], [r.x1, r.z0], [r.x1, r.z1], [r.x0, r.z1]]) { pos.push(x, y, z); uv.push(x / tile, -z / tile); }
      idx.push(n, n + 3, n + 1, n + 1, n + 3, n + 2);
    }
    const g = new THREE.BufferGeometry();
    g.setAttribute('position', new THREE.Float32BufferAttribute(pos, 3));
    g.setAttribute('uv', new THREE.Float32BufferAttribute(uv, 2));
    g.setIndex(idx); g.computeVertexNormals();
    return g;
  }

  #streets() {
    const A = CITY.AVENUE;
    const rects = [{ ...A }];
    for (const s of CITY.STREETS) rects.push({ x0: s.x0, x1: A.x0, z0: s.z - s.half, z1: s.z + s.half }, { x0: A.x1, x1: s.x1, z0: s.z - s.half, z1: s.z + s.half });
    for (const a of CITY.ALLEYS) rects.push({ ...a });
    const mat = this.#mat(this.tex.asphalt, { bumpScale: 1.0, polygonOffset: true, polygonOffsetFactor: -2, polygonOffsetUnits: -2 });
    const road = new THREE.Mesh(this.#quads(rects, () => CITY.ROAD_LIFT), mat);
    road.receiveShadow = true; road.name = 'Road';
    this.scene.add(road);
    for (const r of rects) this.exclusions.push({ x0: r.x0 + 0.2, x1: r.x1 - 0.2, z0: r.z0 + 0.2, z1: r.z1 - 0.2 });
  }

  /** raised concrete sidewalks with curb faces (15 cm) */
  #sidewalks() {
    const A = CITY.AVENUE, W = CITY.SIDEWALK, H = CITY.CURB;
    const strips = [];
    // avenue sidewalks, interrupted by the cross streets
    const cuts = CITY.STREETS.map((s) => [s.z - s.half, s.z + s.half]).sort((a, b) => b[0] - a[0]);
    for (const side of [-1, 1]) {
      let top = A.z1;
      for (const [c0, c1] of cuts) { strips.push({ x0: side < 0 ? A.x0 - W : A.x1, x1: side < 0 ? A.x0 : A.x1 + W, z0: c1, z1: top }); top = c0; }
      strips.push({ x0: side < 0 ? A.x0 - W : A.x1, x1: side < 0 ? A.x0 : A.x1 + W, z0: A.z0, z1: top });
    }
    for (const s of CITY.STREETS) for (const xs of [-1, 1]) for (const zs of [-1, 1]) {
      const z0 = zs < 0 ? s.z - s.half - W : s.z + s.half, z1 = zs < 0 ? s.z - s.half : s.z + s.half + W;
      strips.push(xs < 0 ? { x0: s.x0, x1: A.x0 - W, z0, z1 } : { x0: A.x1 + W, x1: s.x1, z0, z1 });
    }
    const pos = [], uv = [], idx = [];
    const quad = (pts, uvs) => { const n = pos.length / 3; pts.forEach((p) => pos.push(...p)); uvs.forEach((u) => uv.push(...u)); idx.push(n, n + 1, n + 2, n, n + 2, n + 3); };
    const T = 2.0;
    for (const r of strips) {
      const y1 = H, y0 = -0.1;
      quad([[r.x0, y1, r.z1], [r.x1, y1, r.z1], [r.x1, y1, r.z0], [r.x0, y1, r.z0]], [[r.x0 / T, -r.z1 / T], [r.x1 / T, -r.z1 / T], [r.x1 / T, -r.z0 / T], [r.x0 / T, -r.z0 / T]]);   // top
      quad([[r.x0, y0, r.z1], [r.x1, y0, r.z1], [r.x1, y1, r.z1], [r.x0, y1, r.z1]], [[r.x0 / T, 0], [r.x1 / T, 0], [r.x1 / T, 0.12], [r.x0 / T, 0.12]]);                            // +z face
      quad([[r.x1, y0, r.z0], [r.x0, y0, r.z0], [r.x0, y1, r.z0], [r.x1, y1, r.z0]], [[r.x1 / T, 0], [r.x0 / T, 0], [r.x0 / T, 0.12], [r.x1 / T, 0.12]]);                            // −z face
      quad([[r.x1, y0, r.z1], [r.x1, y0, r.z0], [r.x1, y1, r.z0], [r.x1, y1, r.z1]], [[r.z1 / T, 0], [r.z0 / T, 0], [r.z0 / T, 0.12], [r.z1 / T, 0.12]]);                            // +x face
      quad([[r.x0, y0, r.z0], [r.x0, y0, r.z1], [r.x0, y1, r.z1], [r.x0, y1, r.z0]], [[r.z0 / T, 0], [r.z1 / T, 0], [r.z1 / T, 0.12], [r.z0 / T, 0.12]]);                            // −x face
      this.exclusions.push({ x0: r.x0, x1: r.x1, z0: r.z0, z1: r.z1, keep: 0.05 });   // weeds in the cracks only
    }
    const g = new THREE.BufferGeometry();
    g.setAttribute('position', new THREE.Float32BufferAttribute(pos, 3));
    g.setAttribute('uv', new THREE.Float32BufferAttribute(uv, 2));
    g.setIndex(idx); g.computeVertexNormals();
    const mat = this.#mat(this.tex.concrete, { color: new THREE.Color(0x9a958c), bumpScale: 0.8 });
    const m = new THREE.Mesh(g, mat); m.receiveShadow = true; m.name = 'Sidewalks_NoCol';
    this.scene.add(m);
    this.sidewalkStrips = strips;
  }

  /** lane lines, centre lines, stop lines and zebra crosswalks – one merged, vertex-coloured mesh */
  #markings() {
    const A = CITY.AVENUE, pos = [], col = [], idx = [];
    const Y = CITY.ROAD_LIFT + 0.012;
    const WHITE = [0.78, 0.77, 0.72], YELLOW = [0.78, 0.6, 0.16];
    const rect = (x0, x1, z0, z1, c, worn = 0.25) => {
      const n = pos.length / 3, f = 1 - Math.random() * worn;
      for (const [x, z] of [[x0, z0], [x1, z0], [x1, z1], [x0, z1]]) { pos.push(x, Y, z); col.push(c[0] * f, c[1] * f, c[2] * f); }
      idx.push(n, n + 3, n + 1, n + 1, n + 3, n + 2);
    };
    const inCross = (z, m = 0) => CITY.STREETS.some((s) => Math.abs(z - s.z) < s.half + CITY.SIDEWALK + m);
    // avenue: double yellow centre line, dashed white lane lines
    for (let z = A.z0 + 2; z < A.z1 - 2; z += 9) {
      if (inCross(z, 1) || inCross(z + 3, 1)) continue;
      for (const x of [-0.18, 0.06]) rect(x, x + 0.12, z, z + 9.01, YELLOW, 0.35);
      for (const x of [-3.66, 3.54]) rect(x, x + 0.12, z, z + 3, WHITE);
    }
    // cross streets: dashed yellow centre line
    for (const s of CITY.STREETS) for (let x = s.x0 + 2; x < s.x1 - 2; x += 6) {
      if (Math.abs(x) < A.x1 + CITY.SIDEWALK + 1 || Math.abs(x + 3) < A.x1 + CITY.SIDEWALK + 1) continue;
      rect(x, x + 3, s.z - 0.06, s.z + 0.06, YELLOW, 0.4);
    }
    // zebra crosswalks + stop lines
    for (const c of CITY.crosswalks()) {
      if (c.across === 'x') {
        for (let x = c.x0 + 0.4; x < c.x1 - 0.4; x += 1.1) rect(x, x + 0.55, c.z0 + 0.3, c.z1 - 0.3, WHITE, 0.45);
        const stopZ = c.z0 < 0 && c.z1 <= CITY.STREETS.find((s) => Math.abs(s.z - (c.z0 + c.z1) / 2) < 12).z ? c.z0 - 0.6 : c.z1 + 0.25;
        rect(c.x0 + 0.2, c.x1 - 0.2, stopZ, stopZ + 0.35, WHITE, 0.4);
      } else {
        for (let z = c.z0 + 0.4; z < c.z1 - 0.4; z += 1.1) rect(c.x0 + 0.3, c.x1 - 0.3, z, z + 0.55, WHITE, 0.45);
      }
    }
    const g = new THREE.BufferGeometry();
    g.setAttribute('position', new THREE.Float32BufferAttribute(pos, 3));
    g.setAttribute('color', new THREE.Float32BufferAttribute(col, 3));
    g.setIndex(idx); g.computeVertexNormals();
    const mat = new THREE.MeshStandardMaterial({ vertexColors: true, roughness: 0.75, metalness: 0, polygonOffset: true, polygonOffsetFactor: -4, polygonOffsetUnits: -4 });
    const m = new THREE.Mesh(g, mat); m.receiveShadow = true; m.name = 'RoadMarkings_NoCol';
    this.scene.add(m);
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
  // ---- v1.1: streetlights (some dead, some flickering) + blinking traffic signals -------------
  #streetlights() {
    const r = rng(42);
    const poleMat = new THREE.MeshStandardMaterial({ color: 0x3b3d40, roughness: 0.55, metalness: 0.6 });
    // pole + curved arm reaching over the road (local +x), lamp head at the tip
    const pole = new THREE.CylinderGeometry(0.08, 0.13, 7.6, 8); pole.translate(0, 3.8, 0);
    const arm = new THREE.CylinderGeometry(0.05, 0.05, 2.4, 6); arm.rotateZ(Math.PI / 2); arm.translate(1.15, 7.45, 0);
    const base = new THREE.CylinderGeometry(0.2, 0.24, 0.5, 8); base.translate(0, 0.25, 0);
    const poleGeo = mergeGeometries([pole, arm, base]);
    const headGeo = new THREE.BoxGeometry(0.75, 0.14, 0.32); headGeo.translate(2.3, 7.36, 0);
    const lensGeo = new THREE.BoxGeometry(0.6, 0.03, 0.24); lensGeo.translate(2.3, 7.28, 0);
    const spots = CITY.streetlightSpots();
    const poles = new THREE.InstancedMesh(poleGeo, poleMat, spots.length);
    const heads = new THREE.InstancedMesh(headGeo, poleMat, spots.length);
    const lensMat = new THREE.MeshBasicMaterial({ color: 0xffffff, fog: true });
    const lenses = new THREE.InstancedMesh(lensGeo, lensMat, spots.length);
    const M = new THREE.Matrix4(), Q = new THREE.Quaternion(), P = new THREE.Vector3(), S = new THREE.Vector3(1, 1, 1), up = new THREE.Vector3(0, 1, 0), E = new THREE.Euler();
    const states = [];
    spots.forEach((sp, i) => {
      const yaw = sp.facing !== undefined ? (sp.facing > 0 ? 0 : Math.PI) : (sp.facingZ > 0 ? -Math.PI / 2 : Math.PI / 2);
      Q.setFromEuler(E.set((r() - 0.5) * 0.04, yaw, (r() - 0.5) * 0.04));
      M.compose(P.set(sp.x, groundHeight(sp.x, sp.z), sp.z), Q, S);
      poles.setMatrixAt(i, M); heads.setMatrixAt(i, M); lenses.setMatrixAt(i, M);
      const k = r();
      states.push({ dead: k < 0.3, flicker: k > 0.72, phase: r() * 10 });
      lenses.setColorAt(i, new THREE.Color(0.1, 0.1, 0.1));
    });
    for (const m of [poles, heads, lenses]) { m.instanceMatrix.needsUpdate = true; m.computeBoundingSphere(); }
    poles.castShadow = true; poles.receiveShadow = true; poles.name = 'StreetLights_NoCol'; heads.name = 'LampHeads_NoCol'; lenses.name = 'LampLenses_NoCol';
    this.scene.add(poles, heads, lenses);
    // traffic signals: pole + mast arm + housing; amber lenses all blink together (dead grid, backup batteries)
    const tl = CITY.trafficLightSpots();
    const tPole = new THREE.CylinderGeometry(0.1, 0.12, 5.4, 8); tPole.translate(0, 2.7, 0);
    const tArm = new THREE.CylinderGeometry(0.06, 0.06, 3.6, 6); tArm.rotateZ(Math.PI / 2); tArm.translate(1.8, 5.2, 0);
    const tBox = new THREE.BoxGeometry(0.34, 0.95, 0.3); tBox.translate(3.3, 4.65, 0);
    const tGeo = mergeGeometries([tPole, tArm, tBox]);
    const tLens = new THREE.CircleGeometry(0.1, 10); tLens.translate(3.3, 4.65, 0.16);
    const tLensMat = new THREE.MeshBasicMaterial({ color: 0x000000 });
    const tPoles = new THREE.InstancedMesh(tGeo, poleMat, tl.length), tLenses = new THREE.InstancedMesh(tLens, tLensMat, tl.length * 2);
    tl.forEach((t, i) => {
      // arm points into the intersection along x; lenses face oncoming traffic along z
      const yaw = t.xs < 0 ? 0 : Math.PI;
      M.compose(P.set(t.x, groundHeight(t.x, t.z), t.z), Q.setFromAxisAngle(up, yaw), S);
      tPoles.setMatrixAt(i, M);
      for (const [k, face] of [[0, 1], [1, -1]]) {
        const L = new THREE.Matrix4().compose(new THREE.Vector3(0, 0, 0), new THREE.Quaternion().setFromAxisAngle(up, face > 0 ? 0 : Math.PI), S);
        const off = new THREE.Matrix4().makeTranslation(face > 0 ? 0 : 6.6, 0, 0);
        tLenses.setMatrixAt(i * 2 + k, M.clone().multiply(off).multiply(L));
      }
    });
    for (const m of [tPoles, tLenses]) { m.instanceMatrix.needsUpdate = true; m.computeBoundingSphere(); }
    tPoles.castShadow = true; tPoles.name = 'TrafficLights_NoCol'; tLenses.name = 'TrafficLenses_NoCol';
    this.scene.add(tPoles, tLenses);
    // colliders: thin poles so you can't walk through them
    for (const sp of [...spots, ...tl]) {
      const c = new THREE.Mesh(new THREE.BoxGeometry(0.3, 6, 0.3), new THREE.MeshBasicMaterial());
      c.position.set(sp.x, groundHeight(sp.x, sp.z) + 3, sp.z); c.visible = false; c.name = 'PoleCollider';
      this.scene.add(c); this.colliderRoots.push(c);
    }
    // night-time behaviour
    const col = new THREE.Color(), warm = new THREE.Color(1.0, 0.72, 0.42);
    let acc = 0;
    this.updatables.push((dt, t) => {
      acc += dt; if (acc < 1 / 30) return; acc = 0;
      const night = 1 - this.lightLevel;                      // 0 day .. 1 night
      states.forEach((st, i) => {
        let k = st.dead ? 0.02 : 0.08 + 2.6 * night;
        if (st.flicker && !st.dead) { const f = Math.sin(t * 23 + st.phase) * Math.sin(t * 7.3 + st.phase * 3); if (f > 0.55 || (Math.sin(t * 0.7 + st.phase) > 0.8 && Math.random() < 0.5)) k *= 0.08; }
        lenses.setColorAt(i, col.copy(warm).multiplyScalar(k));
      });
      lenses.instanceColor.needsUpdate = true;
      const blink = Math.sin(t * Math.PI * 1.1) > 0 ? 1 : 0;
      tLensMat.color.setRGB(1.6 * blink, 0.7 * blink, 0.05 * blink);
    });
  }

  /** distant city skyline outside the district – silhouettes in the fog (one draw call) */
  #skyline() {
    const r = rng(311), D = CITY.DISTRICT;
    const boxes = [];
    for (let i = 0; i < 160; i++) {
      const side = r() < 0.5 ? -1 : 1, alongX = r() < 0.35;
      let x, z;
      if (alongX) { x = (r() - 0.5) * 360; z = side < 0 ? D.z0 - 25 - r() * 120 : D.z1 + 25 + r() * 120; }
      else { x = side * (D.x1 + 30 + r() ** 0.7 * 150); z = D.z0 - 60 + r() * (D.z1 - D.z0 + 120); }
      const w = 10 + r() * 22, d = 10 + r() * 22, h = 12 + r() ** 1.6 * 60;
      boxes.push([x, z, w, d, h]);
    }
    const geo = new THREE.BoxGeometry(1, 1, 1); geo.translate(0, 0.5, 0);
    const mat = new THREE.MeshStandardMaterial({ color: 0x2d2a28, roughness: 0.95, metalness: 0 });
    const inst = new THREE.InstancedMesh(geo, mat, boxes.length);
    const M = new THREE.Matrix4(), Q = new THREE.Quaternion(), P = new THREE.Vector3(), S = new THREE.Vector3(), c = new THREE.Color();
    boxes.forEach(([x, z, w, d, h], i) => {
      inst.setMatrixAt(i, M.compose(P.set(x, terrainHeight(x, z) - 1, z), Q.setFromAxisAngle(new THREE.Vector3(0, 1, 0), (r() - 0.5) * 0.3), S.set(w, h, d)));
      inst.setColorAt(i, c.setHSL(0.07, 0.08, 0.1 + r() * 0.08));
    });
    inst.instanceMatrix.needsUpdate = true; inst.computeBoundingSphere(); inst.name = 'Skyline_NoCol';
    this.scene.add(inst);
  }

  #deadTrees() {
    // Phase 8: three branching tree shapes drawn as InstancedMeshes (3 draw calls instead of one per tree)
    const r = rng(7);
    const mat = this.#mat(this.tex.bark, { bumpScale: 2.5 });
    const spots = [[-24.6, -20.5], [-13.5, -21.2], [23, -40], [-23.2, 28], [23.4, -150], [-23.5, -118], [24.4, -84], [23.6, -182], [-40, -146], [22.8, 48], [-24.6, -86]];   // v1.2: [-23,-70] moved – the clinic's back wall is there now   // v1.1: lots & back yards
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
      const x = (r() < 0.5 ? -1 : 1) * (75 + r() ** 0.7 * 200), z = (r() - 0.5) * 560;   // v1.1: out past the city edge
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
    const runs = [[-24, -14], [-6.0, -1.6]];   // v1.1: safehouse yard along the sidewalk, gate in the middle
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
    // v1.1: lots, back yards and the fields just outside the district; never on the street or inside buildings
    for (const sl of CITY.buildingSlots()) { const q = CITY.slotRect(sl); excl.push({ x0: q.x0 - 0.2, x1: q.x1 + 0.2, z0: q.z0 - 0.2, z1: q.z1 + 0.2 }); }
    const D = CITY.DISTRICT;
    let placed = 0, tries = 0;
    while (placed < count && tries < count * 25) {
      tries++;
      const x = D.x0 - 25 + r() * (D.x1 - D.x0 + 50), z = D.z0 - 25 + r() * (D.z1 - D.z0 + 50);
      const surf = CITY.surfaceAt(x, z);
      if (surf === 'street' || surf === 'alley') continue;
      let d = surf === 'sidewalk' ? 0.05 : surf === 'outside' ? 0.55 : 1;
      d *= 0.35 + 0.65 * smoothstep(0.25, 0.55, fbm2D(x * 0.06, z * 0.06, 3, 77));
      const ax = Math.abs(x);
      if (r() > d) continue;
      let blocked = false;
      for (const e of excl) if (x > e.x0 && x < e.x1 && z > e.z0 && z < e.z1 && !(e.keep && r() < e.keep)) { blocked = true; break; }
      if (blocked) continue;
      const sc = 0.55 + r() * 0.7, tall = 0.5 + r() * 0.9 * (surf === 'sidewalk' ? 0.4 : 1);
      p.set(x, groundHeight(x, z) - 0.02, z); q.setFromAxisAngle(up, r() * 6.28); s.set(sc, sc * tall, sc);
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
