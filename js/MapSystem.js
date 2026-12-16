// MapSystem.js – Phase 6 tactical map + waypoint.
//
//   M (PC) or the MAP button (touch) opens a top-down 2D canvas map of Route 9 and the valley. The world pauses.
//   Live icons: you (arrow), the truck, your follower, Safehouse / Outpost / Gas Station, supply crates
//   (full vs. looted), zombie hordes (3+ awake within ~10 m), Screamers, and radio events (SOS / trader).
//   Click / tap the map: drop a waypoint (click it again to remove). The waypoint is a glowing light beam in
//   the 3D world and a marker on the HUD compass strip at the top of the screen (with distance).
//   North is down the road (−Z), which is "up" on the map.
import * as THREE from 'three';

let BOUNDS = { x0: -110, x1: 110, z0: -195, z1: 60 };     // metres shown on the map (v1.1: the city district when o.city is given)
const CSS = `
#p6map { position: fixed; inset: 0; z-index: 34; display: none; place-items: center; background: rgba(8,7,6,.72); font-family: "Segoe UI", system-ui, sans-serif; color: #e9e1d2; }
#p6map.show { display: grid; }
#p6map .frame { position: relative; background: #1a1712; border: 1px solid rgba(233,225,210,.2); box-shadow: 0 20px 60px rgba(0,0,0,.6); padding: 10px; }
#p6map header { display: flex; justify-content: space-between; align-items: baseline; gap: 12px; padding: 0 2px 8px; font-size: 11px; letter-spacing: .3em; text-transform: uppercase; color: #c9a25c; }
#p6map header small { color: rgba(233,225,210,.45); letter-spacing: .15em; font-size: 9px; }
#p6map canvas { display: block; cursor: crosshair; touch-action: none; }
#p6map .mbar { display: flex; justify-content: space-between; align-items: center; gap: 8px; padding-top: 8px; font-size: 10px; letter-spacing: .12em; color: rgba(233,225,210,.55); }
#p6map button { cursor: pointer; padding: 7px 12px; background: rgba(233,225,210,.06); border: 1px solid rgba(233,225,210,.25); color: #e9e1d2;
  font: 600 10px "Segoe UI", system-ui, sans-serif; letter-spacing: .14em; text-transform: uppercase; }
#p6map button:hover { border-color: #c9a25c; }
#p6map .legend { display: flex; flex-wrap: wrap; gap: 4px 12px; }
#p6map .legend i { display: inline-block; width: 8px; height: 8px; border-radius: 50%; margin-right: 4px; vertical-align: middle; }
#p6map canvas { margin: 0 auto; }
@media (max-height: 560px) { #p6map .legend, #p6map header small { display: none; } #p6map header { padding-bottom: 4px; } #p6map .frame { padding: 6px; } #p6map .mbar { padding-top: 6px; } #p6map button { padding: 6px 10px; } }
.p6-compass { position: absolute; left: 50%; top: 34px; transform: translateX(-50%); width: 340px; height: 26px; pointer-events: none; }
.p6-compass canvas { width: 100%; height: 100%; display: block; }
body.touch .p6-compass { top: 78px; width: 210px; height: 24px; }
body.touch.driving .p6-compass { top: 10px; }
.p6-mini { position: absolute; right: 14px; top: 52px; width: 150px; height: 150px; border-radius: 50%; overflow: hidden; pointer-events: auto; cursor: pointer;
  box-shadow: 0 0 0 2px rgba(201,162,92,.55), 0 4px 18px rgba(0,0,0,.55); background: #2b2d22; }
.p6-mini canvas { width: 100%; height: 100%; display: block; }
.p6-mini.off { display: none; }
body.touch .p6-mini { right: 3%; top: 66px; width: 112px; height: 112px; }
@media (max-height: 420px) { body.touch .p6-mini { width: 92px; height: 92px; top: 60px; } }
`;

const COL = { player: '#f2e6c8', truck: '#d9b26b', follower: '#78c98a', house: '#e3c98c', poi: '#c9a25c', crate: '#e8b04a', looted: '#6c665c',
  horde: '#d2442f', screamer: '#b6ff7a', way: '#5fd3ff', sos: '#6fb6ff', trader: '#f0c35a', heart: '#ff2a3a' };

export class MapSystem {
  /**
   * @param {object} o { scene, camera, controller, hud, zombies, scavenge, vehicle, followers, outposts[], pois[{name,kind,x,z}],
   *                     heightAt(x,z), onOpen(), onClose(), touch }
   */
  constructor(o) {
    Object.assign(this, o);
    this.region = 'city';   // v1.7: 'city' (downtown + suburbs) or 'world' (+ Route 9 North and beyond)
    this.#setBounds();
    this.radio = null;          // set later (RadioSystem) – adds event icons
    this.hearts = null;         // Phase 7: PlagueHeartSystem – pulsing crimson icons
    this.bosses = null;         // v1.6: BossSystem – skull icons for living Juggernauts, a crate for an untouched stash
    this.throwables = null;     // Phase 7: fires / firecrackers
    this.waypoint = null;       // THREE.Vector3 | null
    const st = document.createElement('style'); st.textContent = CSS; document.head.appendChild(st);

    // ---- overlay
    const el = this.el = document.createElement('div'); el.id = 'p6map';
    el.innerHTML = `<div class="frame">
      <header><span>Route 9 · tactical map</span><small>${this.touch ? 'tap to set a waypoint' : 'click to set a waypoint · M to close'}</small></header>
      <canvas></canvas>
      <div class="mbar"><div class="legend">
        <span><i style="background:${COL.crate}"></i>Supplies</span><span><i style="background:${COL.looted}"></i>Looted</span>
        <span><i style="background:${COL.horde}"></i>Horde</span><span><i style="background:${COL.screamer}"></i>Screamer</span>
        <span><i style="background:${COL.heart}"></i>Plague Heart</span><span><i style="background:${COL.follower}"></i>Follower</span><span><i style="background:${COL.way}"></i>Waypoint</span></div>
        <div style="display:flex;gap:6px">${o.city?.WORLD_BOUNDS ? '<button data-region>Show countryside</button>' : ''}<button data-clear>Clear waypoint</button><button data-close>Close</button></div></div></div>`;
    document.body.appendChild(el);
    this.canvas = el.querySelector('canvas'); this.ctx = this.canvas.getContext('2d');
    el.querySelector('[data-close]').addEventListener('click', (e) => { e.stopPropagation(); this.close(); });
    this.regionBtn = el.querySelector('[data-region]');
    this.regionBtn?.addEventListener('click', (e) => { e.stopPropagation(); this.setRegion(this.region === 'world' ? 'city' : 'world'); });
    el.querySelector('[data-clear]').addEventListener('click', (e) => { e.stopPropagation(); this.setWaypoint(null); this.#draw(); });
    this.canvas.addEventListener('pointerdown', (e) => { e.preventDefault(); e.stopPropagation(); this.#click(e); });
    this.canvas.addEventListener('contextmenu', (e) => { e.preventDefault(); this.setWaypoint(null); this.#draw(); });
    el.addEventListener('pointerdown', (e) => { if (e.target === el) this.close(); });
    window.addEventListener('keydown', (e) => {
      if (e.code === 'KeyN' && !e.repeat && !this.isOpen && this.canOpen?.() !== false) { this.minimap = !this.minimap; try { localStorage.setItem('dr_minimap', this.minimap ? '1' : '0'); } catch { /* private mode */ } return; }   // v2.1
      if (e.code !== 'KeyM' || e.repeat) return;
      if (this.isOpen) this.close(); else if (this.canOpen?.() !== false) this.open();
    });
    window.addEventListener('resize', () => { if (this.isOpen) this.#layout(); });

    // ---- HUD compass strip
    this.compass = document.createElement('div'); this.compass.className = 'p6-compass';
    this.compass.innerHTML = '<canvas width="680" height="52"></canvas>';
    (this.hud.root ?? document.body).appendChild(this.compass);
    this.cctx = this.compass.querySelector('canvas').getContext('2d');

    // ---- v2.1 Stage D: HUD minimap (north up) – tap / click it for the full map
    this.mini = document.createElement('div'); this.mini.className = 'p6-mini'; this.mini.title = 'Map (M)';
    this.mini.innerHTML = '<canvas></canvas>';
    (this.hud.root ?? document.body).appendChild(this.mini);
    this.mcv = this.mini.querySelector('canvas'); this.mctx = this.mcv.getContext('2d'); this._miniT = 0;
    try { if (localStorage.getItem('dr_minimap') === '0') this.mini.classList.add('off'); } catch { /* private mode */ }
    this.mini.addEventListener('pointerdown', (e) => { e.preventDefault(); e.stopPropagation(); if (!this.isOpen && this.canOpen?.() !== false) this.open(); });

    // ---- 3D beacon
    this.beacon = this.#makeBeacon(); this.scene.add(this.beacon); this.beacon.visible = false;
    this.base = null;   // pre-rendered terrain layer (built on first open)
  }

  /** v1.7: the map shows either the city or the whole world (the countryside is ~1 km long) */
  #setBounds() {
    const C = this.city; if (!C) return;
    const D = this.region === 'world' && C.WORLD_BOUNDS ? C.WORLD_BOUNDS : (C.CENTRAL ?? C.BOUNDS ?? C.DISTRICT);   // v2.1 Stage D: the whole central city
    BOUNDS = { x0: D.x0 - 14, x1: D.x1 + 14, z0: D.z0 - 8, z1: D.z1 + 8 };
  }
  setRegion(r) {
    if (r === this.region || !this.city?.WORLD_BOUNDS) return;
    this.region = r; this.#setBounds(); this.base = null;
    if (this.regionBtn) this.regionBtn.textContent = r === 'world' ? 'Show city' : 'Show countryside';
    if (this.isOpen) { this.#layout(); this.#draw(); }
  }
  get isOpen() { return this.el.classList.contains('show'); }
  open() {
    if (this.isOpen) return;
    const B = this.city?.BOUNDS, p = this.controller?.position;
    if (B && p && this.city.WORLD_BOUNDS) { const K = this.city.CENTRAL; if (K ? !this.city.inZone(K, p.x, p.z, -10) : !this.city.inCity(p.x, p.z, 4)) this.setRegion('world'); }   // v2.0: anywhere out of town
    this.el.classList.add('show'); this.#layout(); this.#draw(); this.onOpen?.(); }
  close() { if (!this.isOpen) return; this.el.classList.remove('show'); this.onClose?.(); }
  toggle() { if (this.isOpen) this.close(); else this.open(); }

  setWaypoint(p, { silent = false } = {}) {
    this.waypoint = p ? new THREE.Vector3(p.x, this.heightAt(p.x, p.z), p.z) : null;
    this.beacon.visible = !!p;
    if (p) this.beacon.position.copy(this.waypoint);
    if (!silent) this.hud.toast(p ? 'Waypoint set' : 'Waypoint cleared');
  }

  // ------------------------------------------------------------------ map layout + drawing
  #layout() {
    const compact = innerHeight < 560;
    const maxH = compact ? innerHeight - 100 : innerHeight * 0.82 - 80, maxW = innerWidth * 0.94 - 24;
    // v1.1: the city is long and narrow – on a wide screen lie it on its side (north to the left) so it fills the frame
    const bw = BOUNDS.x1 - BOUNDS.x0, bh = BOUNDS.z1 - BOUNDS.z0;
    const sP = Math.min(maxW / bw, maxH / bh), sL = Math.min(maxW / bh, maxH / bw);
    const rot = sL > sP * 1.1, prevRot = this.rot; this.rot = rot;
    const W = rot ? bh : bw, H = rot ? bw : bh;
    const scale = Math.max(0.6, rot ? sL : sP);
    const cw = Math.floor(W * scale), ch = Math.floor(H * scale), dpr = Math.min(2, devicePixelRatio || 1);
    this.canvas.style.width = `${cw}px`; this.canvas.style.height = `${ch}px`;
    this.canvas.width = Math.floor(cw * dpr); this.canvas.height = Math.floor(ch * dpr);
    this.scale = scale * dpr; this.dpr = dpr;
    if (!this.base || this.base.width !== this.canvas.width || prevRot !== rot) this.base = this.#terrainLayer(this.canvas.width, this.canvas.height);
  }

  toMap(x, z) { return this.rot ? [(z - BOUNDS.z0) * this.scale, (BOUNDS.x1 - x) * this.scale] : [(x - BOUNDS.x0) * this.scale, (z - BOUNDS.z0) * this.scale]; }
  toWorld(px, py) { return this.rot ? { x: BOUNDS.x1 - py / this.scale, z: BOUNDS.z0 + px / this.scale } : { x: BOUNDS.x0 + px / this.scale, z: BOUNDS.z0 + py / this.scale }; }
  /** extra canvas rotation for anything drawn with a heading (map lying on its side) */
  get turn() { return this.rot ? -Math.PI / 2 : 0; }

  /** v1.1: the city district – blocks, streets, alleys, sidewalks, crosswalks, barricades – drawn once */
  #cityLayer(w, h) {
    const C = this.city, cv = document.createElement('canvas'); cv.width = w; cv.height = h;
    const g = cv.getContext('2d'), s = this.dpr;
    const R = (r, fill, stroke) => {
      const [ax, ay] = this.toMap(r.x0, r.z0), [bx, by] = this.toMap(r.x1, r.z1);
      const x0 = Math.min(ax, bx), y0 = Math.min(ay, by), w = Math.abs(bx - ax), hh = Math.abs(by - ay);
      if (fill) { g.fillStyle = fill; g.fillRect(x0, y0, w, hh); }
      if (stroke) { g.strokeStyle = stroke; g.lineWidth = 1 * s; g.strokeRect(x0 + 0.5, y0 + 0.5, w - 1, hh - 1); }
    };
    const line = (xa, za, xb, zb) => { const [a, b] = this.toMap(xa, za), [c, d] = this.toMap(xb, zb); g.beginPath(); g.moveTo(a, b); g.lineTo(c, d); g.stroke(); };
    const poly0 = (pts, fill) => { g.beginPath(); pts.forEach(([x, z], i) => { const [px, py] = this.toMap(x, z); if (i) g.lineTo(px, py); else g.moveTo(px, py); }); g.closePath(); g.fillStyle = fill; g.fill(); };
    const text = (t, x, z, along) => { const [px, py] = this.toMap(x, z); g.save(); g.translate(px, py); g.rotate((along === 'z' ? Math.PI / 2 : 0) + this.turn); g.fillText(t, 0, 0); g.restore(); };
    g.fillStyle = '#2b2d22'; g.fillRect(0, 0, w, h);                                   // fields / hills outside
    if (C.COUNTRY) this.#countryLayer(g, R, poly0);   // v2.1 Stage D: the city view needs the districts and their streets too
    for (const z of C.ZONES ?? [C.DISTRICT]) R(z, '#3a3832');                          // lots & yards (v1.4: district + downtown)
    for (const k of Object.values(C.LOTS)) R(k, '#433f35');
    const A = C.AVENUE, AV = C.AVENUES ?? [A];
    for (const r of C.sidewalkRects()) R(r, '#7d786d');                                // sidewalks
    for (const a of C.ALLEYS) R(a, '#4c4943');                                         // alleys
    for (const a of AV) R(a, '#56534d');                                               // roads
    for (const st of C.STREETS) R({ x0: st.x0, x1: st.x1, z0: st.z - st.half, z1: st.z + st.half }, '#56534d');
    // lane markings
    g.strokeStyle = 'rgba(214,170,70,.7)'; g.lineWidth = Math.max(1, this.scale * 0.25);
    for (const a of AV) line((a.x0 + a.x1) / 2, a.z0, (a.x0 + a.x1) / 2, a.z1);
    g.setLineDash([this.scale * 3, this.scale * 3]);
    for (const st of C.STREETS) line(st.x0, st.z, st.x1, st.z);
    g.setLineDash([]);
    for (const c of C.crosswalks()) {                                                  // zebra crossings
      g.fillStyle = 'rgba(230,225,210,.6)';
      if (c.across === 'x') for (let x = c.x0 + 0.4; x < c.x1 - 0.4; x += 1.1) R({ x0: x, x1: x + 0.55, z0: c.z0 + 0.3, z1: c.z1 - 0.3 }, 'rgba(230,225,210,.55)');
      else for (let z = c.z0 + 0.4; z < c.z1 - 0.4; z += 1.1) R({ x0: c.x0 + 0.3, x1: c.x1 - 0.3, z0: z, z1: z + 0.55 }, 'rgba(230,225,210,.55)');
    }
    for (const b of C.buildingSlots()) R(C.slotRect(b), '#241f1b', 'rgba(150,120,95,.55)');   // buildings
    if (C.parkedCarSpots) for (const c of C.parkedCarSpots()) {                        // v1.4: wrecks on the downtown streets
      const [x, y] = this.toMap(c.x, c.z); g.save(); g.translate(x, y); g.rotate(-c.ry + this.turn);
      g.fillStyle = 'rgba(120,96,78,.8)'; g.fillRect(-2.5 * this.scale, -1 * this.scale, 5 * this.scale, 2 * this.scale); g.restore();
    }
    // v1.2: enterable buildings – walls, floor you can walk on, and the front door
    const poly = (pts, fill, stroke, lw = 1) => {
      g.beginPath(); pts.forEach(([x, z], i) => { const [px, py] = this.toMap(x, z); if (i) g.lineTo(px, py); else g.moveTo(px, py); }); g.closePath();
      if (fill) { g.fillStyle = fill; g.fill(); } if (stroke) { g.strokeStyle = stroke; g.lineWidth = lw * s; g.stroke(); }
    };
    for (const e of this.enterables ?? []) {
      poly(e.corners, '#2c241d', null);
      poly(e.inner, e.home ? '#5d4a33' : '#4d4234', e.home ? 'rgba(227,201,140,.9)' : 'rgba(201,162,92,.85)', 1.6);
      if (e.door) { const [dx, dy] = this.toMap(e.door.x, e.door.z); g.fillStyle = '#f2e6c8'; g.fillRect(dx - 2.2 * s, dy - 2.2 * s, 4.4 * s, 4.4 * s); }
    }
    g.fillStyle = 'rgba(230,140,40,.9)';                                               // barricades
    for (const b of C.barricadeSpots()) { const [x, y] = this.toMap(b.x, b.z); g.save(); g.translate(x, y); g.rotate(-b.ry + this.turn); g.fillRect(-1.5 * this.scale, -0.35 * this.scale, 3 * this.scale, 0.7 * this.scale); g.restore(); }
    // street names
    g.font = `600 ${Math.round(8.5 * s)}px "Segoe UI", sans-serif`; g.fillStyle = 'rgba(233,225,210,.55)';
    text('MAIN AVENUE', A.x1 - 1.2, -60, 'z');
    for (const a of AV) if (a !== A) text(a.name.toUpperCase(), a.x1 - 1.6, a.suburb ? (a.z0 + a.z1) / 2 - 16 : 160, 'z');   // v1.7: suburb lanes labelled mid-way
    text('MAIN AVENUE', A.x1 - 1.2, 182, 'z');
    for (const st of C.STREETS) text(st.name.toUpperCase(), st.x0 >= 40 || st.x1 <= -40 ? (st.x0 + st.x1) / 2 - 14 : st.x1 > 50 ? 33 : st.x1 - 26, st.z + 1.4, 'x');
    g.font = `600 ${Math.round(7 * s)}px "Segoe UI", sans-serif`; g.fillStyle = 'rgba(233,225,210,.35)';
    text('WEST ALLEY', -28.9, -100, 'z'); text('EAST ALLEY', 27.1, -100, 'z');
    if (C.DOWNTOWN) { g.fillStyle = 'rgba(233,225,210,.3)'; g.font = `700 ${Math.round(11 * s)}px "Segoe UI", sans-serif`; text('DOWNTOWN', -46, 96, 'x'); }
    // north arrow + scale
    g.fillStyle = 'rgba(233,225,210,.6)'; g.font = `600 ${Math.round(10 * s)}px "Segoe UI", sans-serif`;
    g.fillText(this.rot ? '◀ N' : 'N ▲', 8 * s, 16 * s);
    const sc = this.region === 'world' ? 100 : 25;
    const L = sc * this.scale; g.fillRect(8 * s, h - 12 * s, L, 2 * s); g.fillText(`${sc} m`, 12 * s + L, h - 8 * s);
    return cv;
  }

  /** v1.7 Route 9 North: hills (shaded), fields, woods, the winding highway, the farm and the lookout */
  #countryLayer(g, R, poly) {
    const C = this.city, K = C.COUNTRY, s = this.dpr;
    // hill shading, coarse (every 6 m)
    const WB = C.WORLD_BOUNDS, V = { x0: Math.max(WB.x0, BOUNDS.x0), x1: Math.min(WB.x1, BOUNDS.x1), z0: Math.max(WB.z0, BOUNDS.z0), z1: Math.min(WB.z1, BOUNDS.z1) };
    const st = Math.max(6, Math.round(Math.max(V.x1 - V.x0, V.z1 - V.z0) / 260));   // v2.0: hill-shaded; v2.1: only what is on the canvas, the step scales with it
    for (let z = V.z0; z < V.z1; z += st) for (let x = V.x0; x < V.x1; x += st) {
      if (C.inCity(x + 4, z + 4) || C.FLAT_ZONES?.some((Z) => C.inZone(Z, x + st / 2, z + st / 2, -st))) continue;   // v2.1: the level districts are painted over anyway
      const h = this.heightAt(x + st / 2, z + st / 2), sx = (this.heightAt(x + st, z + st / 2) - this.heightAt(x, z + st / 2)) * 8 / st;
      const l = THREE.MathUtils.clamp(36 + h * 0.9 - sx * 3, 16, 72);
      R({ x0: x, x1: x + st + 0.4, z0: z, z1: z + st + 0.4 }, `rgb(${l * 0.82 | 0},${l * 0.9 | 0},${l * 0.6 | 0})`);
    }
    // v2.0: the Bramble River and the county roads (bridges drawn pale over the water)
    if (C.RIVER) {
      g.strokeStyle = '#3d6a70'; g.lineWidth = (C.RIVER.half * 2) * this.scale; g.lineCap = 'round'; g.beginPath();
      for (let z = WB.z0; z <= WB.z1; z += 8) { const [px, py] = this.toMap(C.riverX(z), z); if (z === WB.z0) g.moveTo(px, py); else g.lineTo(px, py); }
      g.stroke();
    }
    for (const Zn of C.FLAT_ZONES ?? []) R(Zn, 'rgba(60,58,54,.92)');
    for (const Zn of (C.CITY_DISTRICTS ?? []).filter((d) => d.kind === 'park')) R(Zn, 'rgba(52,74,40,.75)');   // v2.0 Stage D lots; v2.1: + the new districts (under their streets)
    for (const r of C.ROADS ?? []) {
      const styles = r.dirt ? [['#4a3a28', (r.half + r.shoulder) * 2], ['#8a7050', r.half * 2]] : r.city ? [['#7d786d', (r.half + r.shoulder) * 2], ['#56534d', r.half * 2]] : [['#2a2925', (r.half + r.shoulder) * 2], ['#56534d', r.half * 2]];   // v2.1: dirt tracks brown, city streets with sidewalks
      for (const [col, w] of styles) {
        g.strokeStyle = col; g.lineWidth = w * this.scale; g.lineCap = 'round'; g.lineJoin = 'round'; g.beginPath();
        r.samples.forEach(([x, z], i) => { const [px, py] = this.toMap(x, z); if (i) g.lineTo(px, py); else g.moveTo(px, py); });
        g.stroke();
      }
      for (const b of r.bridges) { const [px, py] = this.toMap(b.x, b.z); g.fillStyle = '#9a958a'; g.beginPath(); g.arc(px, py, Math.max(3, (r.half + 2) * this.scale), 0, 6.283); g.fill(); }
    }
    for (const b of C.CUL_DE_SACS ?? []) {   // v2.1 Stage D turning circles
      const [px, py] = this.toMap(b.x, b.z);
      g.fillStyle = '#7d786d'; g.beginPath(); g.arc(px, py, (b.r + b.road.shoulder) * this.scale, 0, 6.283); g.fill();
      g.fillStyle = '#56534d'; g.beginPath(); g.arc(px, py, b.r * this.scale, 0, 6.283); g.fill();
    }
    if (C.districtLots) {   // v2.1 Stage D buildings (streamed or not), the new rail spur and the docks
      for (const L of C.districtLots()) poly(C.lotCorners(L), L.enter ? '#4d4234' : /tower/.test(L.model) ? '#2a3238' : '#241f1b');
      if (C.RAIL_W) R({ x0: C.RAIL_W.x0, x1: C.RAIL_W.x1, z0: C.RAIL_W.z - 1.4, z1: C.RAIL_W.z + 1.4 }, '#6e5a4a');
      if (C.QUAY) { R(C.QUAY, '#8a867e'); R(C.PIER, '#8a7454'); }
    }
    g.save(); g.fillStyle = 'rgba(233,225,210,.5)'; g.font = `600 ${Math.round(9 * s)}px "Segoe UI", sans-serif`;
    for (const [t, x, z] of [['PERIMETER LOOP', 300, -292], ['CR 1', 6, -250], ['MILL VALLEY RD', 175, -140], ['OAKRIDGE HILL RD', -235, 30], ['BRAMBLE RIVER', 250, 300], ['COMMERCE AVE', 160, -100], ['YARD RD', 150, -246],
      ...(C.ROADS ?? []).filter((q) => q.city || q.dirt || /^hwy/.test(q.id) || q.id === 'yard_w').map((q) => { const m = q.samples[Math.floor(q.samples.length * (q.dirt || /^hwy/.test(q.id) ? 0.5 : 0.35))]; return [q.name.toUpperCase().replace(' STREET', ' ST').replace(' AVENUE', ' AVE'), m[0] + 2, m[1] + 1.5]; })]) {   // v2.1
      const [px, py] = this.toMap(x, z); g.save(); g.translate(px, py); g.rotate(this.turn); g.fillText(t, 0, 0); g.restore();
    }
    g.restore();
    R(C.WOODS, 'rgba(20,44,22,.75)');
    for (const [x, z, r] of C.CLEARINGS) poly(Array.from({ length: 16 }, (_, i) => [x + Math.cos(i / 16 * 6.283) * r, z + Math.sin(i / 16 * 6.283) * r]), 'rgba(70,78,46,.9)');
    const fc = { corn: 'rgba(150,140,60,.75)', wheat: 'rgba(196,164,88,.75)', pasture: 'rgba(96,120,60,.7)' };
    for (const f of C.FIELDS) R(f, fc[f.kind]);
    // the highway
    const H = C.HIGHWAY;
    g.lineCap = 'round';
    for (const [col, wdt] of [['#2a2925', (H.half + H.shoulder) * 2], ['#56534d', H.half * 2]]) {
      g.strokeStyle = col; g.lineWidth = wdt * this.scale; g.beginPath();
      for (let z = H.z0 - 4; z <= K.z1; z += 4) { const [px, py] = this.toMap(C.highwayX(z), z); if (z === H.z0 - 4) g.moveTo(px, py); else g.lineTo(px, py); }
      g.stroke();
    }
    g.strokeStyle = 'rgba(214,170,70,.7)'; g.lineWidth = Math.max(1, this.scale * 0.3); g.setLineDash([this.scale * 3, this.scale * 6]); g.stroke(); g.setLineDash([]);
    // v1.7 Pine Creek: lots, sidewalks, Creek Street (Route 9 is drawn above)
    if (C.PINE_CREEK) {
      const P = C.PINE_CREEK, S = C.CREEK_ST, Wk = C.TOWN_WALK;
      R(P, 'rgba(58,56,50,.9)');
      R({ x0: -H.half - Wk, x1: H.half + Wk, z0: P.z0, z1: P.z1 }, '#7d786d');
      R({ x0: S.x0, x1: S.x1, z0: S.z - S.half - Wk, z1: S.z + S.half + Wk }, '#7d786d');
      R({ x0: -H.half, x1: H.half, z0: P.z0, z1: P.z1 }, '#56534d');
      R({ x0: S.x0, x1: S.x1, z0: S.z - S.half, z1: S.z + S.half }, '#56534d');
      g.save(); g.fillStyle = 'rgba(233,225,210,.55)'; g.font = `600 ${Math.round(8 * s)}px "Segoe UI", sans-serif`;
      const [sx, sy] = this.toMap(S.x1 - 30, S.z + 1.4); g.translate(sx, sy); g.rotate(this.turn); g.fillText('CREEK ST', 0, 0); g.restore();
    }
    if (C.RAIL) { R({ x0: C.RAIL.x0, x1: C.RAIL.x1, z0: C.RAIL.z - 1.4, z1: C.RAIL.z + 1.4 }, '#6e5a4a'); }   // v2.0 Stage D: the rail spur
    if (C.OAKRIDGE) {   // v2.0 Oakridge + its log yard, then its streets back on top
      R(C.OAKRIDGE, 'rgba(56,58,46,.9)'); R(C.LOG_YARD, '#6a5236');
      for (const r of (C.ROADS ?? []).filter((q) => q.id === 'west' || q.id === 'loopW')) {
        g.strokeStyle = '#56534d'; g.lineWidth = r.half * 2 * this.scale; g.beginPath(); let on = false;
        r.samples.forEach(([x, z]) => { if (!C.inOakridge(x, z, 4)) { on = false; return; } const [px, py] = this.toMap(x, z); if (on) g.lineTo(px, py); else g.moveTo(px, py); on = true; }); g.stroke();
      }
    }
    // v2.0 Millbrook: level town ground and the pier
    if (C.MILLBROOK) {
      R(C.MILLBROOK, 'rgba(58,56,50,.9)');
      for (const d of C.DOCKS ?? []) R(d, '#8a7454');
      for (const r of (C.ROADS ?? []).filter((q) => q.id === 'east')) {
        g.strokeStyle = '#56534d'; g.lineWidth = r.half * 2 * this.scale; g.beginPath();
        r.samples.forEach(([x, z], i) => { if (!C.inMillbrook(x, z, 4)) return; const [px, py] = this.toMap(x, z); g.lineTo(px, py); }); g.stroke();
      }
    }
    // lookout pad
    const L = C.LOOKOUT; poly(Array.from({ length: 12 }, (_, i) => [L.x + Math.cos(i / 12 * 6.283) * L.r, L.z + Math.sin(i / 12 * 6.283) * L.r]), '#77705f');
    // the farm buildings (also when they are not streamed in)
    for (const o of C.OUTER_LANDMARKS) for (const b of o.body ?? []) {
      const c = Math.cos(o.ry), sn = Math.sin(o.ry), w = (lx, lz) => [o.x + lx * c + lz * sn, o.z - lx * sn + lz * c];
      poly([w(b.x0, b.z0), w(b.x1, b.z0), w(b.x1, b.z1), w(b.x0, b.z1)], o.id === 'barn' ? '#6a2a22' : '#4d4234');
    }
    g.save(); g.fillStyle = 'rgba(233,225,210,.5)'; g.font = `600 ${Math.round(9 * s)}px "Segoe UI", sans-serif`;
    const [tx, ty] = this.toMap(C.highwayX(300) + 7, 300); g.translate(tx, ty); g.rotate(Math.PI / 2 + this.turn); g.fillText('ROUTE 9', 0, 0); g.restore();
  }

  /** hill-shaded terrain, contour lines, the road – drawn once */
  #terrainLayer(w, h) {
    if (this.city) return this.#cityLayer(w, h);
    const cv = document.createElement('canvas'); cv.width = w; cv.height = h;
    const g = cv.getContext('2d');
    const step = Math.max(2, Math.round(this.scale * 1.5));      // px per sample
    const nx = Math.ceil(w / step) + 1, nz = Math.ceil(h / step) + 1;
    const H = new Float32Array(nx * nz);
    for (let j = 0; j < nz; j++) for (let i = 0; i < nx; i++) {
      const p = this.toWorld(i * step, j * step); H[j * nx + i] = this.heightAt(p.x, p.z);
    }
    const img = g.createImageData(w, h), d = img.data;
    const mpp = step / this.scale;
    for (let y = 0; y < h; y++) for (let x = 0; x < w; x++) {
      const fi = x / step, fj = y / step, i = Math.min(nx - 2, fi | 0), j = Math.min(nz - 2, fj | 0), u = fi - i, v = fj - j;
      const h00 = H[j * nx + i], h10 = H[j * nx + i + 1], h01 = H[(j + 1) * nx + i], h11 = H[(j + 1) * nx + i + 1];
      const hh = (h00 * (1 - u) + h10 * u) * (1 - v) + (h01 * (1 - u) + h11 * u) * v;
      const sx = ((h10 - h00) + (h11 - h01)) / (2 * mpp), sz = ((h01 - h00) + (h11 - h10)) / (2 * mpp);
      const shade = THREE.MathUtils.clamp(0.78 - sx * 0.9 - sz * 0.6, 0.35, 1.15);
      const contour = Math.abs(((hh + 100) % 2) - 1) > 0.93 ? 0.82 : 1;
      const k = (y * w + x) * 4, wet = THREE.MathUtils.clamp(-hh * 1.5, 0, 0.4);
      d[k] = (62 + hh * 2.2) * shade * contour * (1 - wet * 0.4); d[k + 1] = (66 + hh * 1.6) * shade * contour; d[k + 2] = (44 + wet * 30) * shade * contour; d[k + 3] = 255;
    }
    g.putImageData(img, 0, 0);
    // road
    const [rx0] = this.toMap(-3.6, 0), [rx1] = this.toMap(3.6, 0);
    g.fillStyle = '#4a4741'; g.fillRect(rx0, 0, rx1 - rx0, h);
    g.strokeStyle = 'rgba(214,196,140,.55)'; g.lineWidth = Math.max(1, this.scale * 0.15); g.setLineDash([this.scale * 3, this.scale * 4]);
    g.beginPath(); g.moveTo((rx0 + rx1) / 2, 0); g.lineTo((rx0 + rx1) / 2, h); g.stroke(); g.setLineDash([]);
    g.fillStyle = 'rgba(233,225,210,.35)'; g.font = `${Math.round(9 * this.dpr)}px "Segoe UI", sans-serif`;
    g.save(); g.translate(rx1 + 4 * this.dpr, h * 0.12); g.rotate(Math.PI / 2); g.fillText('ROUTE 9', 0, 0); g.restore();
    // grid
    g.strokeStyle = 'rgba(233,225,210,.06)'; g.lineWidth = 1;
    for (let x = Math.ceil(BOUNDS.x0 / 50) * 50; x <= BOUNDS.x1; x += 50) { const [px] = this.toMap(x, 0); g.beginPath(); g.moveTo(px, 0); g.lineTo(px, h); g.stroke(); }
    for (let z = Math.ceil(BOUNDS.z0 / 50) * 50; z <= BOUNDS.z1; z += 50) { const [, pz] = this.toMap(0, z); g.beginPath(); g.moveTo(0, pz); g.lineTo(w, pz); g.stroke(); }
    // north arrow + scale
    const s = this.dpr; g.fillStyle = 'rgba(233,225,210,.55)'; g.font = `600 ${Math.round(10 * s)}px "Segoe UI", sans-serif`;
    g.fillText('N ▲', 10 * s, 18 * s);
    const L = 50 * this.scale; g.fillRect(10 * s, h - 14 * s, L, 2 * s); g.fillText('50 m', 14 * s + L, h - 10 * s);
    return cv;
  }

  #draw() {
    if (!this.base) return;
    const g = this.ctx, s = this.dpr, W = this.canvas.width, H = this.canvas.height;
    g.drawImage(this.base, 0, 0);
    const label = (txt, x, y, col = 'rgba(233,225,210,.85)') => {
      g.font = `600 ${Math.round(9.5 * s)}px "Segoe UI", sans-serif`; g.textAlign = 'center';
      g.fillStyle = 'rgba(0,0,0,.55)'; g.fillText(txt, x + s, y + s); g.fillStyle = col; g.fillText(txt, x, y); g.textAlign = 'left';
    };
    const dot = (x, y, r, fill, stroke) => { g.beginPath(); g.arc(x, y, r, 0, Math.PI * 2); if (fill) { g.fillStyle = fill; g.fill(); } if (stroke) { g.strokeStyle = stroke; g.lineWidth = 1.5 * s; g.stroke(); } };

    // points of interest
    for (const p of this.pois) {
      const [x, y] = this.toMap(p.x, p.z);
      const claimed = (p.kind === 'outpost' || p.kind === 'shed') && !!(p.ref ?? (p.kind === 'outpost' ? this.outposts?.[0] : null))?.claimed;   // v2.1: each outpost its own
      g.fillStyle = p.kind === 'home' ? COL.house : claimed ? '#78c98a' : COL.poi;
      g.strokeStyle = 'rgba(0,0,0,.6)'; g.lineWidth = 1.5 * s;
      const r = 6 * s;
      if (p.kind === 'home') { g.beginPath(); g.moveTo(x, y - r * 1.2); g.lineTo(x + r, y - r * 0.2); g.lineTo(x + r, y + r); g.lineTo(x - r, y + r); g.lineTo(x - r, y - r * 0.2); g.closePath(); g.fill(); g.stroke(); }
      else if (p.kind === 'house') {   // v1.7: suburban house – a small roofed glyph, no label (the street name is shown once)
        const q = r * 0.6;
        g.fillStyle = '#c9b48c'; g.beginPath(); g.moveTo(x, y - q * 1.3); g.lineTo(x + q, y - q * 0.3); g.lineTo(x + q, y + q); g.lineTo(x - q, y + q); g.lineTo(x - q, y - q * 0.3); g.closePath(); g.fill(); g.stroke();
        continue;
      }
      else if (p.kind === 'area') { label(p.name, x, y, 'rgba(210,225,190,.75)'); continue; }   // v1.7: neighbourhood names
      else if (p.kind === 'roadblock') {   // v2.1: police roadblock – striped barrier
        g.fillStyle = '#1d2d5c'; g.fillRect(x - r * 1.2, y - r * 0.55, r * 2.4, r * 1.1); g.strokeRect(x - r * 1.2, y - r * 0.55, r * 2.4, r * 1.1);
        g.fillStyle = '#e8e2d2'; for (let k = 0; k < 3; k++) g.fillRect(x - r * 1.0 + k * r * 0.8, y - r * 0.4, r * 0.4, r * 0.8);
      }
      else if (p.kind === 'shed') {   // v2.1: a rural shed – a claimable outpost (green once claimed)
        g.fillStyle = claimed ? '#78c98a' : '#8a7a5a'; g.beginPath(); g.moveTo(x, y - r); g.lineTo(x + r, y); g.lineTo(x + r * 0.8, y + r * 0.8); g.lineTo(x - r * 0.8, y + r * 0.8); g.lineTo(x - r, y); g.closePath(); g.fill(); g.stroke();
      }
      else if (p.kind === 'enter') {   // v1.2: a doorway icon – you can go inside
        g.fillStyle = '#b98c52'; g.fillRect(x - r, y - r, r * 2, r * 2); g.strokeRect(x - r, y - r, r * 2, r * 2);
        g.fillStyle = '#1c1712'; g.fillRect(x - r * 0.38, y - r * 0.35, r * 0.76, r * 1.35);
      }
      else if (p.kind === 'precinct') {   // v1.5: a police badge (star) on navy
        g.fillStyle = '#1d2d5c'; g.beginPath(); g.arc(x, y, r * 1.15, 0, Math.PI * 2); g.fill(); g.stroke();
        g.fillStyle = '#e6c25a'; g.beginPath();
        for (let k = 0; k < 10; k++) { const a = -Math.PI / 2 + k * Math.PI / 5, rr = k % 2 ? r * 0.38 : r * 0.85; const px = x + Math.cos(a) * rr, py = y + Math.sin(a) * rr; if (k) g.lineTo(px, py); else g.moveTo(px, py); }
        g.closePath(); g.fill();
      }
      else if (p.kind === 'tower') {   // v1.4: high-rise – a tall slab with lit window rows and a roof antenna
        const tw = r * 0.95, th = r * 1.9;
        g.fillStyle = '#8fb4c9'; g.fillRect(x - tw, y - th * 0.6, tw * 2, th * 1.2); g.strokeRect(x - tw, y - th * 0.6, tw * 2, th * 1.2);
        g.fillStyle = '#1b2329';
        for (let k = 0; k < 4; k++) for (const sx of [-0.55, 0.15]) g.fillRect(x + sx * tw, y - th * 0.45 + k * th * 0.26, tw * 0.42, th * 0.13);
        g.strokeStyle = '#8fb4c9'; g.lineWidth = 1.4 * s; g.beginPath(); g.moveTo(x, y - th * 0.6); g.lineTo(x, y - th * 0.95); g.stroke();
      }
      else { g.fillRect(x - r, y - r * 0.8, r * 2, r * 1.6); g.strokeRect(x - r, y - r * 0.8, r * 2, r * 1.6); }
      const crowded = (this.radio?.mapMarkers?.() ?? []).some((m) => Math.hypot(m.x - p.x, m.z - p.z) < 25);   // radio marker sits here: name goes above
      label(p.name + (claimed ? ' ✓' : ''), x, crowded ? y - r * 1.3 - 5 * s : y + r + 12 * s);
    }
    // crates
    for (const c of this.scavenge?.containers ?? []) {
      const [x, y] = this.toMap(c.center.x, c.center.z);
      if (c.searched && !c.rucksack) { dot(x, y, 2.6 * s, null, COL.looted); }
      else { dot(x, y, 3.2 * s, c.premium ? '#ffd36b' : COL.crate, 'rgba(0,0,0,.6)'); if (c.rucksack) dot(x, y, 5.5 * s, null, COL.crate); }
    }
    // hordes + screamers (awake zombies only)
    const awake = this.zombies.zombies.filter((z) => z.state !== 'Dead' && z.state !== 'Sleep' && !(z.pooled && !z.root.visible));
    const used = new Set();
    for (const z of awake) {
      if (z.type === 'screamer') {
        const [x, y] = this.toMap(z.pos.x, z.pos.z);
        dot(x, y, 5 * s, COL.screamer, 'rgba(0,0,0,.7)'); g.fillStyle = '#10200a'; g.font = `800 ${Math.round(8 * s)}px sans-serif`; g.textAlign = 'center'; g.fillText('!', x, y + 3 * s); g.textAlign = 'left';
        continue;
      }
      if (used.has(z)) continue;
      const group = awake.filter((o) => o.type !== 'screamer' && !used.has(o) && Math.hypot(o.pos.x - z.pos.x, o.pos.z - z.pos.z) < 10);
      if (group.length < 3) continue;
      group.forEach((o) => used.add(o));
      const cx = group.reduce((a, o) => a + o.pos.x, 0) / group.length, cz = group.reduce((a, o) => a + o.pos.z, 0) / group.length;
      const [x, y] = this.toMap(cx, cz);
      g.beginPath(); g.arc(x, y, (8 + group.length * 1.5) * s, 0, Math.PI * 2); g.fillStyle = 'rgba(210,68,47,.35)'; g.fill(); g.strokeStyle = COL.horde; g.lineWidth = 1.5 * s; g.stroke();
      label(`${group.length}`, x, y + 3.5 * s, '#ffd0c4');
    }
    // Phase 7: plague hearts (pulsing crimson) + fires
    const now = performance.now() / 1000;
    for (const h of this.hearts?.markers?.() ?? []) {
      const [x, y] = this.toMap(h.x, h.z);
      if (h.dead) {
        g.strokeStyle = 'rgba(150,140,130,.7)'; g.lineWidth = 2 * s; const r = 5 * s;
        g.beginPath(); g.moveTo(x - r, y - r); g.lineTo(x + r, y + r); g.moveTo(x + r, y - r); g.lineTo(x - r, y + r); g.stroke();
        label('destroyed', x, y + 16 * s, 'rgba(180,170,160,.7)');
        continue;
      }
      const pulse = Math.max(0, Math.sin(now * 5.6)) ** 4;
      g.beginPath(); g.arc(x, y, (11 + 7 * pulse) * s, 0, Math.PI * 2); g.fillStyle = `rgba(255,30,40,${0.12 + 0.2 * pulse})`; g.fill();
      dot(x, y, 6.5 * s, COL.heart, 'rgba(0,0,0,.75)');
      g.fillStyle = '#2a0005'; g.font = `800 ${Math.round(9 * s)}px sans-serif`; g.textAlign = 'center'; g.fillText('♥', x, y + 3.2 * s); g.textAlign = 'left';
      label(`${h.name} · ${Math.round(h.frac * 100)}%`, x, y - 13 * s, '#ff8a8a');
    }
    for (const f of this.throwables?.markers?.() ?? []) { const [x, y] = this.toMap(f.x, f.z); dot(x, y, 3.5 * s, f.kind === 'fire' ? '#ff8a30' : '#ffe27a', null); }
    // v1.6: Juggernauts – a bone-white skull on a dark violet badge; red ring while it hunts. Stash = a small gold crate.
    for (const b of this.bosses?.markers?.() ?? []) {
      const [x, y] = this.toMap(b.x, b.z);
      if (b.dead) { g.fillStyle = '#d9b456'; g.strokeStyle = 'rgba(0,0,0,.8)'; g.lineWidth = 1.2 * s; g.fillRect(x - 4 * s, y - 3 * s, 8 * s, 6 * s); g.strokeRect(x - 4 * s, y - 3 * s, 8 * s, 6 * s); label('stash', x, y + 14 * s, '#e8cf8a'); continue; }
      if (b.hunting) { const pulse = Math.max(0, Math.sin(now * 7)) ** 2; g.beginPath(); g.arc(x, y, (12 + 5 * pulse) * s, 0, Math.PI * 2); g.strokeStyle = `rgba(255,60,40,${0.5 + 0.4 * pulse})`; g.lineWidth = 2 * s; g.stroke(); }
      dot(x, y, 9 * s, '#2b1236', '#c9a0ff');
      // skull: cranium, jaw, two eye sockets, nose
      g.fillStyle = '#efe7d6';
      g.beginPath(); g.arc(x, y - 1.2 * s, 5 * s, Math.PI * 0.92, Math.PI * 2.08); g.closePath(); g.fill();
      g.fillRect(x - 3 * s, y + 0.5 * s, 6 * s, 3.4 * s);
      g.fillStyle = '#2b1236';
      g.beginPath(); g.arc(x - 1.9 * s, y - 0.6 * s, 1.35 * s, 0, Math.PI * 2); g.arc(x + 1.9 * s, y - 0.6 * s, 1.35 * s, 0, Math.PI * 2); g.fill();
      g.beginPath(); g.moveTo(x, y + 0.6 * s); g.lineTo(x - 0.8 * s, y + 1.9 * s); g.lineTo(x + 0.8 * s, y + 1.9 * s); g.closePath(); g.fill();
      for (const tx of [-1.5, 0, 1.5]) g.fillRect(x + tx * s - 0.25 * s, y + 2.6 * s, 0.5 * s, 1.3 * s);
      label(b.name, x, y - 13 * s, '#d8b8ff');
    }
    // radio events
    for (const ev of this.radio?.mapMarkers?.() ?? []) {
      const [x, y] = this.toMap(ev.x, ev.z);
      const col = ev.kind === 'trader' ? COL.trader : COL.sos;
      dot(x, y, 7 * s, 'rgba(0,0,0,.45)', col);
      label(ev.kind === 'trader' ? '$' : 'SOS', x, y + 3.5 * s, col);
      label(ev.label, x, y + 19 * s, col);
    }
    // truck + v1.5 drivable police cruisers (black & white body, red / blue bar; flashing when the siren is on)
    for (const v of this.vehicle?.list ?? (this.vehicle ? [this.vehicle] : [])) {
      const [x, y] = this.toMap(v.pos.x, v.pos.z), cop = !!v.cfg?.siren;
      g.save(); g.translate(x, y); g.rotate(-v.yaw + Math.PI / 2 + this.turn);   // forward = (cos yaw, −sin yaw) in xz
      g.fillStyle = cop ? '#e8e8e4' : COL.truck; g.strokeStyle = 'rgba(0,0,0,.7)'; g.lineWidth = 1.2 * s;
      g.fillRect(-3 * s, -6 * s, 6 * s, 12 * s); g.strokeRect(-3 * s, -6 * s, 6 * s, 12 * s);
      if (cop) {
        g.fillStyle = '#16181c'; g.fillRect(-3 * s, -6 * s, 6 * s, 3.2 * s); g.fillRect(-3 * s, 3 * s, 6 * s, 3 * s);
        const on = v.siren && Math.floor(performance.now() / 250) % 2;
        g.fillStyle = v.siren ? (on ? '#ff2a2a' : '#3a66ff') : '#a03030'; g.fillRect(-3 * s, -1 * s, 3 * s, 1.6 * s);
        g.fillStyle = v.siren ? (on ? '#3a66ff' : '#ff2a2a') : '#304a9a'; g.fillRect(0, -1 * s, 3 * s, 1.6 * s);
      } else { g.fillStyle = '#3a3020'; g.fillRect(-2.2 * s, -4.5 * s, 4.4 * s, 3 * s); }
      g.restore();
      if (cop && !v.driving) label(v.siren ? 'SIREN' : 'Cruiser', x, y + 16 * s, v.siren ? '#ff6a6a' : 'rgba(200,215,255,.8)');
    }
    // follower
    const fa = this.followers?.followerActor;
    if (fa && !fa.dead && !fa.riding) { const [x, y] = this.toMap(fa.pos.x, fa.pos.z); dot(x, y, 4 * s, COL.follower, 'rgba(0,0,0,.7)'); }
    // waypoint
    if (this.waypoint) {
      const [x, y] = this.toMap(this.waypoint.x, this.waypoint.z);
      const pulse = 1 + 0.25 * Math.sin(performance.now() / 200);
      dot(x, y, 9 * s * pulse, 'rgba(95,211,255,.18)', COL.way); dot(x, y, 2.5 * s, COL.way);
    }
    // player arrow (forward = (−sin yaw, −cos yaw))
    const p = this.controller.position, [px, py] = this.toMap(p.x, p.z);
    g.save(); g.translate(px, py); g.rotate(-this.controller.yaw + this.turn);
    g.beginPath(); g.moveTo(0, -9 * s); g.lineTo(6 * s, 7 * s); g.lineTo(0, 3.5 * s); g.lineTo(-6 * s, 7 * s); g.closePath();
    g.fillStyle = COL.player; g.fill(); g.strokeStyle = '#000'; g.lineWidth = 1.5 * s; g.stroke(); g.restore();
    if (px < 0 || py < 0 || px > W || py > H) label('You are off the map edge', W / 2, 20 * s, '#ffd0c4');
  }

  #click(e) {
    const r = this.canvas.getBoundingClientRect();
    const px = (e.clientX - r.left) * this.dpr, py = (e.clientY - r.top) * this.dpr;
    if (this.waypoint) {
      const [wx, wy] = this.toMap(this.waypoint.x, this.waypoint.z);
      if (Math.hypot(px - wx, py - wy) < 14 * this.dpr) { this.setWaypoint(null); this.#draw(); return; }
    }
    this.setWaypoint(this.toWorld(px, py));
    this.#draw();
  }

  // ------------------------------------------------------------------ 3D beacon
  #makeBeacon() {
    const grp = new THREE.Group(); grp.name = 'WaypointBeacon_NoCol';
    const beamMat = new THREE.ShaderMaterial({
      transparent: true, depthWrite: false, blending: THREE.AdditiveBlending, side: THREE.DoubleSide, fog: false,
      uniforms: { uTime: { value: 0 }, uColor: { value: new THREE.Color(0x5fd3ff) } },
      vertexShader: 'varying vec2 vUv; void main(){ vUv = uv; gl_Position = projectionMatrix * modelViewMatrix * vec4(position,1.0); }',
      fragmentShader: `uniform float uTime; uniform vec3 uColor; varying vec2 vUv;
        void main(){ float edge = pow(sin(vUv.x * 3.14159), 2.0); float fade = pow(1.0 - vUv.y, 1.6);
          float band = 0.75 + 0.25 * sin(vUv.y * 40.0 - uTime * 4.0);
          float a = edge * fade * band * 0.55; gl_FragColor = vec4(uColor * a, a); }`,
    });
    const beam = new THREE.Mesh(new THREE.CylinderGeometry(0.45, 0.45, 70, 16, 1, true), beamMat);
    beam.position.y = 35; beam.frustumCulled = false; beam.renderOrder = 6;
    const ringMat = new THREE.MeshBasicMaterial({ color: 0x5fd3ff, transparent: true, opacity: 0.6, depthWrite: false, blending: THREE.AdditiveBlending, fog: false, side: THREE.DoubleSide });
    const ring = new THREE.Mesh(new THREE.RingGeometry(0.9, 1.15, 40), ringMat); ring.rotation.x = -Math.PI / 2; ring.position.y = 0.06;
    grp.add(beam, ring); this._beamMat = beamMat; this._ring = ring;
    return grp;
  }

  // ------------------------------------------------------------------ per frame
  update(dt) {
    const t = performance.now() / 1000;
    // v2.2a: the home icon (full map, minimap, compass) always sits on BaseManager's live home – the countryside
    // safehouse (STARTING_SAFEHOUSE_POS) at the start, wherever you relocate later
    if (this.base?.center) { const hp = (this._homePoi ??= this.pois.find((q) => q.kind === 'home')); if (hp) { hp.x = this.base.center.x; hp.z = this.base.center.z; hp.name = this.base.homeName ?? hp.name; } }
    if (this.waypoint) {
      this._beamMat.uniforms.uTime.value = t;
      const k = 1 + 0.35 * ((t * 0.8) % 1); this._ring.scale.setScalar(k); this._ring.material.opacity = 0.65 * (1 - ((t * 0.8) % 1));
      const p = this.controller.position;
      if (Math.hypot(p.x - this.waypoint.x, p.z - this.waypoint.z) < 4) { this.setWaypoint(null, { silent: true }); this.hud.toast('Waypoint reached'); }
    }
    if (this.isOpen) { this._drawT = (this._drawT ?? 0) - dt; if (this._drawT <= 0) { this._drawT = 0.05; this.#draw(); } }
    this.#drawCompass();
    if (this.city?.CENTRAL && !this.isOpen && !this.mini.classList.contains('off')) { this._miniT -= dt; if (this._miniT <= 0) { this._miniT = 0.1; this.#drawMini(); } }
  }

  #drawCompass() {
    const g = this.cctx, W = 680, H = 52, span = Math.PI * 0.85;   // ±76° visible
    const heading = -this.controller.yaw;                           // bearing, clockwise from north (−Z)
    g.clearRect(0, 0, W, H);
    const grd = g.createLinearGradient(0, 0, W, 0);
    grd.addColorStop(0, 'rgba(0,0,0,0)'); grd.addColorStop(0.15, 'rgba(0,0,0,.35)'); grd.addColorStop(0.85, 'rgba(0,0,0,.35)'); grd.addColorStop(1, 'rgba(0,0,0,0)');
    g.fillStyle = grd; g.fillRect(0, 18, W, 22);
    const xOf = (bearing) => { let d = bearing - heading; d = Math.atan2(Math.sin(d), Math.cos(d)); return Math.abs(d) > span / 2 ? null : W / 2 + (d / (span / 2)) * (W / 2 - 20); };
    g.textAlign = 'center';
    for (let deg = 0; deg < 360; deg += 15) {
      const x = xOf(deg * Math.PI / 180); if (x === null) continue;
      const card = { 0: 'N', 90: 'E', 180: 'S', 270: 'W', 45: 'NE', 135: 'SE', 225: 'SW', 315: 'NW' }[deg];
      const alpha = 1 - Math.abs(x - W / 2) / (W / 2);
      if (card) { g.fillStyle = `rgba(233,225,210,${0.35 + 0.6 * alpha})`; g.font = `${card.length === 1 ? 700 : 500} ${card.length === 1 ? 20 : 15}px "Segoe UI", sans-serif`; g.fillText(card, x, 36); }
      else { g.fillStyle = `rgba(233,225,210,${0.25 * alpha + 0.1})`; g.fillRect(x - 1, 22, 2, 8); }
    }
    g.fillStyle = 'rgba(227,201,140,.9)'; g.fillRect(W / 2 - 1, 14, 2, 6);
    const p = this.controller.position;
    const mark = (pos, col, text, always = false) => {
      const b = Math.atan2(pos.x - p.x, -(pos.z - p.z));
      let x = xOf(b);
      const dist = Math.hypot(pos.x - p.x, pos.z - p.z);
      let edge = false;
      if (x === null) { if (!always) return; let d = b - heading; d = Math.atan2(Math.sin(d), Math.cos(d)); x = d > 0 ? W - 16 : 16; edge = true; }
      g.fillStyle = col; g.beginPath();
      if (edge) { const dir = x > W / 2 ? 1 : -1; g.moveTo(x + dir * 9, 29); g.lineTo(x - dir * 3, 21); g.lineTo(x - dir * 3, 37); }
      else { g.moveTo(x, 40); g.lineTo(x - 7, 28); g.lineTo(x + 7, 28); }
      g.closePath(); g.fill();
      if (text) { g.font = '600 13px "Segoe UI", sans-serif'; g.fillStyle = col; g.fillText(`${text} ${Math.round(dist)} m`, Math.min(W - 60, Math.max(60, x)), 12); }
    };
    for (const ev of this.radio?.mapMarkers?.() ?? []) mark(ev, ev.kind === 'trader' ? COL.trader : COL.sos, ev.kind === 'trader' ? '$' : 'SOS', !this.waypoint);
    const home = this.pois.find((q) => q.kind === 'home');
    if (home && Math.hypot(home.x - p.x, home.z - p.z) > 25) mark(home, 'rgba(227,201,140,.75)', null);
    if (this.waypoint) mark(this.waypoint, COL.way, '◆', true);
  }

  // ------------------------------------------------------------------ v2.1 Stage D: minimap
  set minimap(on) { this.mini.classList.toggle('off', !on); }
  get minimap() { return !this.mini.classList.contains('off'); }
  /** draw the static layers for `bounds` at k px / m into an offscreen canvas (same code as the full map) */
  #renderBase(bounds, k, region) {
    const save = { B: BOUNDS, scale: this.scale, rot: this.rot, dpr: this.dpr, region: this.region };
    BOUNDS = bounds; this.scale = k; this.rot = false; this.dpr = 1; this.region = region;
    let cv;
    try { cv = this.#cityLayer(Math.ceil((bounds.x1 - bounds.x0) * k), Math.ceil((bounds.z1 - bounds.z0) * k)); }
    finally { BOUNDS = save.B; this.scale = save.scale; this.rot = save.rot; this.dpr = save.dpr; this.region = save.region; }
    return { cv, B: bounds, k };
  }
  #drawMini() {
    const C = this.city, p = this.controller.position, K = C.CENTRAL, W = C.WORLD_BOUNDS;
    const inCity = C.inZone(K, p.x, p.z, 30);
    // the city base is sharp (1.4 px / m); out in the country a coarse whole-world base (0.2 px / m). Built once, on first use.
    const base = inCity ? (this._mmCity ??= this.#renderBase({ x0: K.x0 - 60, x1: K.x1 + 60, z0: K.z0 - 60, z1: K.z1 + 60 }, 1.4, 'city'))
      : (this._mmWorld ??= this.#renderBase({ x0: W.x0, x1: W.x1, z0: W.z0, z1: W.z1 }, 0.2, 'world'));
    const dpr = Math.min(2, devicePixelRatio || 1), css = this.mini.clientWidth || 150, S = Math.round(css * dpr);
    if (this.mcv.width !== S) { this.mcv.width = S; this.mcv.height = S; }
    const g = this.mctx, R = inCity ? 120 : 520, k = S / (2 * R);   // metres from the centre to the rim, px per metre
    const toM = (x, z) => [S / 2 + (x - p.x) * k, S / 2 + (z - p.z) * k];
    g.fillStyle = '#2b2d22'; g.fillRect(0, 0, S, S);
    const B = base.B, sk = base.k;
    g.drawImage(base.cv, (p.x - R - B.x0) * sk, (p.z - R - B.z0) * sk, 2 * R * sk, 2 * R * sk, 0, 0, S, S);
    const s = dpr * (css / 150);
    const dot = (x, y, r, fill, stroke) => { g.beginPath(); g.arc(x, y, r, 0, 6.283); if (fill) { g.fillStyle = fill; g.fill(); } if (stroke) { g.strokeStyle = stroke; g.lineWidth = 1.2 * s; g.stroke(); } };
    // anything important beyond the rim is pinned to it
    const pin = (x, z) => { let [mx, my] = toM(x, z); const dx = mx - S / 2, dy = my - S / 2, d = Math.hypot(dx, dy), lim = S / 2 - 7 * s; if (d > lim) { mx = S / 2 + dx / d * lim; my = S / 2 + dy / d * lim; return [mx, my, true]; } return [mx, my, false]; };
    for (const pt of this.pois) {
      if (pt.kind === 'home') { const [x, y] = pin(pt.x, pt.z); g.fillStyle = COL.house; g.strokeStyle = 'rgba(0,0,0,.7)'; g.lineWidth = 1.2 * s; const r = 4.5 * s; g.beginPath(); g.moveTo(x, y - r * 1.2); g.lineTo(x + r, y - r * 0.2); g.lineTo(x + r, y + r); g.lineTo(x - r, y + r); g.lineTo(x - r, y - r * 0.2); g.closePath(); g.fill(); g.stroke(); continue; }
      const [x, y, edge] = pin(pt.x, pt.z); if (edge) continue;
      if (pt.kind === 'enter' || pt.kind === 'gas' || pt.kind === 'precinct' || pt.kind === 'tower') { g.fillStyle = '#b98c52'; g.fillRect(x - 2 * s, y - 2 * s, 4 * s, 4 * s); }
      else if (pt.kind === 'roadblock') { g.fillStyle = '#6f8bd8'; g.fillRect(x - 3.5 * s, y - 1.5 * s, 7 * s, 3 * s); }
      else if (pt.kind === 'outpost' || pt.kind === 'shed') { const cl = !!(pt.ref ?? (pt.kind === 'outpost' ? this.outposts?.[0] : null))?.claimed; dot(x, y, 3.5 * s, cl ? '#78c98a' : '#8a7a5a', 'rgba(0,0,0,.7)'); }
    }
    // hordes (3+ awake within 10 m) – faint red blobs
    const awake = this.zombies.zombies.filter((z) => z.state !== 'Dead' && z.state !== 'Sleep' && !(z.pooled && !z.root.visible) && Math.hypot(z.pos.x - p.x, z.pos.z - p.z) < R);
    for (const z of awake) { const [x, y] = toM(z.pos.x, z.pos.z); dot(x, y, 1.8 * s, z.type === 'screamer' ? COL.screamer : 'rgba(210,68,47,.85)'); }
    const now = performance.now() / 1000;
    for (const h of this.hearts?.markers?.() ?? []) { if (h.dead) continue; const [x, y] = pin(h.x, h.z), pulse = Math.max(0, Math.sin(now * 5.6)) ** 4; dot(x, y, (4.5 + 2 * pulse) * s, COL.heart, 'rgba(0,0,0,.75)'); }
    for (const b of this.bosses?.markers?.() ?? []) { if (b.dead) continue; const [x, y] = pin(b.x, b.z); dot(x, y, 5 * s, '#2b1236', b.hunting ? '#ff5a3c' : '#c9a0ff'); g.fillStyle = '#efe7d6'; g.beginPath(); g.arc(x, y - 0.6 * s, 2.6 * s, 0, 6.283); g.fill(); }
    for (const v of this.vehicle?.list ?? []) { if (v.driving) continue; const [x, y, e] = pin(v.pos.x, v.pos.z); if (!e) { g.fillStyle = v.cfg?.siren ? '#e8e8e4' : COL.truck; g.fillRect(x - 1.8 * s, y - 1.8 * s, 3.6 * s, 3.6 * s); } }
    if (this.waypoint) { const [x, y] = pin(this.waypoint.x, this.waypoint.z); dot(x, y, 4 * s, 'rgba(95,211,255,.25)', COL.way); }
    // you, in the middle, and a north tick
    g.save(); g.translate(S / 2, S / 2); g.rotate(-this.controller.yaw);
    g.beginPath(); g.moveTo(0, -7 * s); g.lineTo(5 * s, 6 * s); g.lineTo(0, 3 * s); g.lineTo(-5 * s, 6 * s); g.closePath();
    g.fillStyle = COL.player; g.fill(); g.strokeStyle = '#000'; g.lineWidth = 1.2 * s; g.stroke(); g.restore();
    g.fillStyle = 'rgba(233,225,210,.8)'; g.font = `700 ${Math.round(10 * s)}px "Segoe UI", sans-serif`; g.textAlign = 'center'; g.fillText('N', S / 2, 12 * s); g.textAlign = 'left';
  }

  // ------------------------------------------------------------------ save / load
  serialize() { return this.waypoint ? { x: this.waypoint.x, z: this.waypoint.z } : null; }
  restore(d) { if (d && Number.isFinite(d.x)) this.setWaypoint(d, { silent: true }); }
}
