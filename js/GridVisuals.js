// GridVisuals.js – v2.5e Step 3: the county grid made visible. Window lights, Route 9 pole glow and street lamps follow
// the LIVE grid state (GridSystem.view() + its on() events) – js/PowerGrid.js is only read through GridSystem, never
// changed (parity with staging/dead-harvest/power-grid.js).
//
//   rule                          windows                          street lamps / bulbs            Route 9 poles
//   mains live, wave reached it   steady on (an "occupied" share   steady on                       insulators glow
//                                 of unwired buildings; wired      (no random shorting any more)
//                                 ones by their breaker)
//   grid offline / not reached    dark                             dark                            dark
//   building fuse box blown       that building dark               –                               –
//   pole blown (surge)            –                                –                               that pole dark
//   30 s surge warning            dips / brown-outs (deterministic surgeDip, getting faster and deeper toward the surge)
//   own generator (wired)         steady on, never dips            –                               –
//
// How it stays flat on phones (no PointLights are added – the street-lamp pool of 5 in Environment is the only one):
//   • instanced town buildings (storefronts, district lots): one additive "glow twin" InstancedMesh per glass part
//     (Culling.glowTwin) holding ONLY the lit copies, culled with the same cullInstanced distance rule as the buildings;
//   • lamp bulbs (district / town lamps): one InstancedMesh for every bulb in the county; Route 9 insulators: one more;
//   • scene-graph buildings (houses, the precinct, landmarks): their Glass meshes swap between the original material
//     and ONE shared lit clone per original (a material swap costs no draw call and no new shader program);
//   • brightness, night ramp and the surge dip are material uniforms – per frame only colours change; which copies are
//     lit is recomputed on grid events and 4× a second (the energising wave), never per frame;
//   • by day, or with nothing lit, the overlay materials are invisible (0 draw calls).
import * as THREE from 'three';
import { glowTwin, setLitInstances, cullInstanced } from './Culling.js';

export const GV = { warn: 30, share: 0.62, tick: 0.25 };
const WARM = new THREE.Color(1.0, 0.72, 0.4), COOL = new THREE.Color(0.78, 0.88, 1.0), BULB = new THREE.Color(1.0, 0.66, 0.32), ARC = new THREE.Color(0.62, 0.82, 1.0);

// ------------------------------------------------------------------------------------------------ pure rules (tested)
/** 1 = steady. During the surge warning (warnIn = seconds left, ≤ 30) brown-outs that get deeper and quicker as the surge
 *  nears – deterministic in t, so there is no random flicker anywhere else. Range 0.12…1. */
export function surgeDip(warnIn, t) {
  if (warnIn == null || !(warnIn <= GV.warn)) return 1;
  const p = 1 - Math.max(0, warnIn) / GV.warn;                 // 0 at the warning … 1 at the surge
  const f = 0.45 + 2.6 * p * p, depth = 0.22 + 0.66 * p;        // dips per second, how far they drop
  const s = Math.sin(Math.PI * 2 * f * t + 1.3 * Math.sin(t * 0.7));
  const dip = depth * Math.pow(Math.max(0, s), 6);
  const tail = warnIn < 2 ? 0.35 * Math.max(0, Math.sin(t * 41)) : 0;   // the last two seconds: the lines chatter
  return Math.max(0.12, 1 - dip - tail);
}
/** metres along the feeder from the substation to (x, z) */
export const feedDist = (view, x, z) => Math.hypot(x - view.source.x, z - view.source.z) * view.route;
/** does mains power reach (x, z) right now? (grid on, and the energising wave has got there) */
export const fedAt = (view, x, z) => !!view?.on && (view.energised || view.wave >= feedDist(view, x, z));
/** stable 0..1 per spot – which unwired buildings look occupied */
export function hash01(x, z) { const s = Math.sin(x * 12.9898 + z * 78.233) * 43758.5453; return s - Math.floor(s); }
/**
 * a building's window state: 'mains' (lit, dips in a surge warning) · 'gen' (lit by its own generator, steady) · null (dark).
 * Wired buildings (a knife switch in the basement → PowerGrid building) follow the grid's own live flag, so a blown fuse
 * box or an open / tripped breaker turns them dark. Unwired ones light when the mains reach them and they're "occupied".
 */
export function windowState(view, { id = null, x, z, always = false }) {
  if (always) return fedAt(view, x, z) ? 'mains' : null;   // v2.5f hero plots: lit whenever the mains reach them
  const b = id ? view?.building?.(id) : null;
  if (b) { if (!b.live) return null; return b.fed ? 'mains' : b.gen ? 'gen' : null; }   // a blown fuse box cuts the mains (fed = false); its own generator still runs it
  return fedAt(view, x, z) && hash01(x, z) < GV.share ? 'mains' : null;
}
/** Environment street lamps: 0 dark … 1 full, including the surge dip */
export const lampPower = (view, x, z, t) => (fedAt(view, x, z) ? surgeDip(view.warnIn, t) : 0);
/** the night ramp Environment uses for its lamps */
export const nightOf = (lightLevel) => { const x = Math.min(1, Math.max(0, (1 - lightLevel - 0.25) / 0.5)); return x * x * (3 - 2 * x); };

export class GridVisuals {
  /** @param {object} o { scene, gridSys, env, interior, countryside, districts, towns, quality, porch (v2.8 PorchLights) } */
  constructor(o) {
    Object.assign(this, o);
    this.windowSets = []; this.bulbs = null; this.poles = null; this.wired = new Map();
    this.variants = new Map();   // original Glass material → { mains, gen }
    this.neons = new Map();      // v2.5f: hero-plot GridNeon material → { on, off, base }
    this.dirty = true; this._t = 0; this.view = null; this.cam = { x: 0, z: 0, far: 300 };
    this.stats = { windowsLit: 0, bulbsLit: 0, polesLit: 0, buildingsLit: 0, drawCalls: 0 };
    const add = { transparent: true, depthWrite: false, blending: THREE.AdditiveBlending, fog: true, toneMapped: true };
    this.mats = {
      win: new THREE.MeshBasicMaterial({ ...add, polygonOffset: true, polygonOffsetFactor: -1, polygonOffsetUnits: -2, side: THREE.FrontSide }),
      bulb: new THREE.MeshBasicMaterial({ ...add }),
      pole: new THREE.MeshBasicMaterial({ ...add }),
    };
    for (const m of Object.values(this.mats)) { m.name = 'GridGlow'; m.visible = false; }
  }

  build() {
    // 1) instanced town buildings: their glass parts get a glow twin each
    this.scene.traverse((o) => {
      if (!o.isInstancedMesh || o.userData?.gvSkip || !/^(Storefront|District)_/.test(o.name) || o.material?.name !== 'Glass' || !o.userData.cull) return;
      if (/_NearShadow$/.test(o.name)) return;
      const twin = glowTwin(o, o.geometry, this.mats.win, `${o.name.replace(/_NoCol$/, '')}_GridGlow_NoCol`);
      twin.renderOrder = 4; twin.userData.gvSkip = true;
      const src = twin.userData.src, tint = src.origins.map((p) => (hash01(p.z, p.x) < 0.25 ? COOL : WARM));
      this.windowSets.push({ twin, src, tint, state: new Array(src.origins.length).fill(null) });
    });
    for (const s of this.windowSets) this.scene.add(s.twin);
    // 2) one InstancedMesh for every district / town lamp bulb
    const heads = [...(this.districts?.lampHeads ?? []), ...(this.towns?.lampHeads ?? [])];
    if (heads.length) {
      const mats = heads.map((h) => new THREE.Matrix4().makeTranslation(h.x, h.y, h.z)), origins = heads.map((h) => new THREE.Vector3(h.x, h.y, h.z));
      const geo = new THREE.SphereGeometry(0.17, 10, 6); geo.scale(1, 0.55, 1);
      this.bulbs = { twin: glowTwin({ mats, origins }, geo, this.mats.bulb, 'LampBulbs_GridGlow_NoCol'), heads, state: [] };
      this.scene.add(this.bulbs.twin);
    }
    // 3) Route 9: three insulators per pole
    const tops = this.countryside?.poleTops ?? [];
    if (tops.length) {
      const mats = [], origins = [], owner = [];
      for (const p of tops) for (const k of [-0.9, 0, 0.9]) {
        const x = p.x + Math.cos(p.ry) * k, z = p.z - Math.sin(p.ry) * k;
        mats.push(new THREE.Matrix4().makeTranslation(x, p.y - 0.02, z)); origins.push(new THREE.Vector3(x, p.y, z)); owner.push(`r9-${p.i}`);
      }
      this.poles = { twin: glowTwin({ mats, origins }, new THREE.SphereGeometry(0.075, 8, 6), this.mats.pole, 'Route9Insulators_GridGlow_NoCol'), owner };
      this.scene.add(this.poles.twin);
    }
    // 4) street lamps (Environment): power per lamp from the grid, no more random shorting
    if (this.env) this.env.lampPower = (x, z) => (this.view ? lampPower(this.view, x, z, this._now ?? 0) : 0);
    // 5) subscribe: any grid event → recompute which copies are lit on the next frame
    this.unsub = this.gridSys?.on?.((e) => { this.dirty = true; this.lastEvent = e.type; });
    this.view = this.gridSys?.view?.() ?? null;
    this.#relight();
    return this;
  }

  /** city-wide brightness for the horizon facades / amber haze (0 grid down … 1 live, dips in a surge warning) */
  get mainsLevel() { const v = this.view; if (!v?.on) return 0; const k = v.energised ? 1 : Math.min(1, v.wave / Math.max(1, v.len2)); return k * surgeDip(v.warnIn, this._now ?? 0); }

  // ------------------------------------------------------------------------------------------------ which copies are lit
  #relight() {
    const v = this.view; let wl = 0, bl = 0, pl = 0, bd = 0;
    for (const S of this.windowSets) {
      const n = setLitInstances(S.twin, (i) => { const st = windowState(v, { x: S.src.origins[i].x, z: S.src.origins[i].z }); S.state[i] = st; return st ? S.tint[i] : null; });
      wl += n;
    }
    if (this.bulbs) bl = setLitInstances(this.bulbs.twin, (i) => { const h = this.bulbs.heads[i], on = fedAt(v, h.x, h.z); this.bulbs.state[i] = on; return on ? BULB : null; });
    if (this.poles) { const live = new Set((v?.poles?.() ?? []).filter((p) => p.live).map((p) => p.id)); pl = setLitInstances(this.poles.twin, (i) => (live.has(this.poles.owner[i]) ? ARC : null)); }
    // scene-graph buildings (+ v2.5f hero plots): swap their Glass meshes; hero 'GridNeon' (signs, bulbs) goes dark unpowered
    const blds = [...(this.interior?.buildings ?? []), ...(this.heroes?.buildings?.() ?? [])];
    if (this.wired.size > blds.length) { const keep = new Set(blds.map((b) => b?.root)); for (const r of this.wired.keys()) if (!keep.has(r)) this.wired.delete(r); }   // v2.7.4: forget freed hero models
    for (const b of blds) {
      if (!b?.root) continue;
      let w = this.wired.get(b.root);
      if (!w) {
        const glass = [], neon = []; b.root.traverse((o) => { if (!o.isMesh || Array.isArray(o.material)) return; const n = o.material?.name ?? ''; if (n === 'Glass') glass.push({ mesh: o, orig: o.material }); else if (n === 'GridNeon') neon.push({ mesh: o, orig: o.material }); });
        const p = b.root.getWorldPosition(new THREE.Vector3());
        w = { glass, neon, x: p.x, z: p.z, st: undefined }; this.wired.set(b.root, w);
      }
      const st = windowState(v, { id: b.id, x: w.x, z: w.z, always: !!b.always });
      if (st) bd++;
      if (st === w.st) continue;
      w.st = st;
      for (const g of w.glass) g.mesh.material = st ? this.#variant(g.orig)[st] : g.orig;
      for (const g of w.neon) g.mesh.material = this.#neon(g.orig)[st ? 'on' : 'off'];
    }
    this.stats = { ...this.stats, windowsLit: wl, bulbsLit: bl, polesLit: pl, buildingsLit: bd };
    this.porch?.relight(v, this.cam);   // v2.8: porch lights follow the same rule, on the same tick
    this.dirty = false;
    this.#cullAll();
  }
  /** v2.5f: an unlit sign / bulb material – 'on' follows the surge dip, 'off' is the dead tube */
  #neon(orig) {
    let V = this.neons.get(orig);
    if (!V) {
      const on = orig.clone(), off = orig.clone(); on.name = off.name = 'GridNeon';
      off.color = orig.color.clone().multiplyScalar(0.07); (off.userData ??= {}).gvDark = true;
      V = { on, off, base: orig.color.clone() }; this.neons.set(orig, V);
    }
    return V;
  }
  #variant(orig) {
    let V = this.variants.get(orig);
    if (!V) {
      const mk = () => { const m = orig.clone(); m.emissive = WARM.clone(); m.emissiveIntensity = 0; m.name = 'Glass'; (m.userData ??= {}).gvLit = true; return m; };
      V = { mains: mk(), gen: mk() }; this.variants.set(orig, V);
    }
    return V;
  }

  // ------------------------------------------------------------------------------------------------ frame
  /** t = seconds (any clock); call every frame */
  update(dt, t = performance.now() / 1000) {
    this._now = t;
    this.view = this.gridSys?.view?.() ?? null;
    this._t -= dt;
    if (this.dirty || this.porch?.dirty || this._t <= 0) { this._t = GV.tick; this.#relight(); }
    const night = nightOf(this.env?.lightLevel ?? 0), dip = surgeDip(this.view?.warnIn, t);
    const W = 1.5 * night * dip, B = 3.0 * night * dip, P = (0.25 + 1.2 * night) * dip;
    this.mats.win.color.setRGB(W, W, W); this.mats.win.visible = W > 0.02 && this.stats.windowsLit > 0;
    this.mats.bulb.color.setRGB(B, B, B); this.mats.bulb.visible = B > 0.02 && this.stats.bulbsLit > 0;
    this.mats.pole.color.setRGB(P, P, P); this.mats.pole.visible = this.stats.polesLit > 0;
    for (const V of this.variants.values()) { V.mains.emissiveIntensity = 1.1 * night * dip; V.gen.emissiveIntensity = 1.1 * night; }
    for (const V of this.neons.values()) V.on.color.copy(V.base).multiplyScalar(dip);   // v2.5f: signs dip with the surge warning
    if (this.env) this.env.lampSurge = this.view?.warnIn != null;
    this.porch?.frame(dt, night, this.view?.warnIn, t);   // v2.8
    this.stats.drawCalls = [...this.windowSets.map((s) => s.twin), this.bulbs?.twin, this.poles?.twin].filter((m) => m && m.visible && m.material.visible).length + (this.porch ? (this.porch.mesh.count > 0 ? 1 : 0) + (this.porch.halo.visible ? 1 : 0) : 0);
  }

  /** distance rule – call with the same (x, z, view) main.js gives Districts / CityProps */
  cull(px, pz, view) { this.cam = { x: px, z: pz, far: view + 30 }; this.#cullAll(); }
  #cullAll() {
    const { x, z, far } = this.cam;
    for (const S of this.windowSets) cullInstanced(S.twin, x, z, far);
    if (this.bulbs) cullInstanced(this.bulbs.twin, x, z, far);
    if (this.poles) cullInstanced(this.poles.twin, x, z, Math.max(far, 400));   // the line glows down the valley
  }

  dispose() { this.unsub?.(); for (const s of this.windowSets) this.scene.remove(s.twin); }
}
