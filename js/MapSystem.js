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
#p6map .mstat { color: #5fd3ff; letter-spacing: .1em; white-space: nowrap; }
#p6map .zoom { display: flex; gap: 4px; }
#p6map .zoom button { min-width: 34px; padding: 7px 8px; font-size: 13px; letter-spacing: 0; }
body.touch #p6map button { min-height: 36px; }
/* v2.3f: the full map owns the screen – minimap, compass, boss bar, quest pill, DEV button / cheat badge, FPS + perf
   readouts and the touch buttons are hidden while it is open (they used to show through the dimmed backdrop and
   overlap the frame on phones) and come back exactly as they were when it closes */
body.map-open > :not(#p6map):not(canvas):not(script):not(style):not(#rotate-hint):not(#p8guide) { visibility: hidden !important; }
@media (max-height: 560px) { #p6map .legend, #p6map header small, #p6map .mbar .hint { display: none; } #p6map header { padding-bottom: 4px; } #p6map .frame { padding: 6px; } #p6map .mbar { padding-top: 6px; } #p6map button { padding: 6px 10px; } }
.p6-compass { position: absolute; left: 50%; top: 34px; transform: translateX(-50%); width: 340px; height: 29px; pointer-events: none; }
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
  horde: '#d2442f', screamer: '#b6ff7a', way: '#5fd3ff', sos: '#6fb6ff', trader: '#f0c35a', grid: '#ffd24c', heart: '#ff2a3a' };

export class MapSystem {
  /**
   * @param {object} o { scene, camera, controller, hud, zombies, scavenge, vehicle, followers, outposts[], pois[{name,kind,x,z}],
   *                     heightAt(x,z), onOpen(), onClose(), touch }
   */
  constructor(o) {
    Object.assign(this, o);
    this.region = 'world';   // v2.7: the map always shows the whole world (zoom in for detail) – the city / countryside toggle is gone
    this.#setBounds();
    this.radio = null;          // set later (RadioSystem) – adds event icons
    this.hearts = null;         // Phase 7: PlagueHeartSystem – pulsing crimson icons
    this.roster = null;         // v2.6: RosterSystem – parked roster cars not yet streamed in
    this.factions = null;       // v2.5g: FactionSystem – camps once found (hostile / TRAITOR / friendly …) and live nemeses nearby
    this.bosses = null;         // v1.6: BossSystem – skull icons for living Juggernauts, a crate for an untouched stash
    this.throwables = null;     // Phase 7: fires / firecrackers
    this.contracts = null;      // v2.4: ContractSystem – contacts, contract pins, Quest Boards
    this.waypoint = null;       // THREE.Vector3 | null
    // v2.5: discovery / lore pins (e.g. County Grid Sector 7) – a layer you can switch off; found ones are remembered
    this.lore = { pins: [], found: new Set(), show: true };
    const st = document.createElement('style'); st.textContent = CSS; document.head.appendChild(st);

    // ---- overlay
    const el = this.el = document.createElement('div'); el.id = 'p6map';
    el.innerHTML = `<div class="frame">
      <header><span>Route 9 · tactical map</span><small>${this.touch ? 'tap: waypoint · drag: pan · pinch: zoom' : 'click: waypoint · drag: pan · wheel: zoom · M to close'}</small></header>
      <canvas></canvas>
      <div class="mbar"><div class="legend">
        <span><i style="background:${COL.crate}"></i>Supplies</span><span><i style="background:${COL.looted}"></i>Looted</span>
        <span><i style="background:${COL.horde}"></i>Horde</span><span><i style="background:${COL.screamer}"></i>Screamer</span>
        <span><i style="background:${COL.heart}"></i>Plague Heart</span><span><i style="background:#8fb0ff"></i>Contact</span><span><i style="background:#ffd98a;border-radius:0;transform:rotate(45deg)"></i>Contract</span><span><i style="background:${COL.follower}"></i>Follower</span><span><i style="background:${COL.way}"></i>Waypoint</span></div>
        <span class="mstat"></span>
        <div style="display:flex;gap:6px;align-items:center"><div class="zoom"><button data-zout title="Zoom out">−</button><button data-zin title="Zoom in">+</button><button data-me title="Centre on me">◎</button></div>
        <button data-lore hidden title="Show / hide discovery pins">Lore: on</button><button data-clear>Clear</button><button data-close>Close</button></div></div></div>`;
    document.body.appendChild(el);
    this.canvas = el.querySelector('canvas'); this.ctx = this.canvas.getContext('2d');
    el.querySelector('[data-close]').addEventListener('click', (e) => { e.stopPropagation(); this.close(); });
    this.regionBtn = el.querySelector('[data-region]');
    this.loreBtn = el.querySelector('[data-lore]');
    this.loreBtn?.addEventListener('click', (e) => { e.stopPropagation(); this.setLoreLayer(!this.lore.show); });
    this.regionBtn?.addEventListener('click', (e) => { e.stopPropagation(); this.setRegion(this.region === 'world' ? 'city' : 'world'); });
    el.querySelector('[data-clear]').addEventListener('click', (e) => { e.stopPropagation(); this.setWaypoint(null); this.#draw(); });
    this.stat = el.querySelector('.mstat');
    // v2.3f: drag to pan, pinch / wheel / buttons to zoom; a tap that didn't move still sets the waypoint
    this.zoom = 1; this.center = null; this.ptrs = new Map(); this._g = null;
    this.canvas.addEventListener('pointerdown', (e) => this.#ptrDown(e));
    this.canvas.addEventListener('pointermove', (e) => this.#ptrMove(e));
    for (const t of ['pointerup', 'pointercancel']) this.canvas.addEventListener(t, (e) => this.#ptrUp(e));
    this.canvas.addEventListener('wheel', (e) => { e.preventDefault(); this.#zoomAt(e.clientX, e.clientY, this.zoom * (e.deltaY < 0 ? 1.25 : 0.8)); }, { passive: false });
    el.querySelector('[data-zin]').addEventListener('click', (e) => { e.stopPropagation(); this.#zoomBy(1.5); });
    el.querySelector('[data-zout]').addEventListener('click', (e) => { e.stopPropagation(); this.#zoomBy(1 / 1.5); });
    el.querySelector('[data-me]').addEventListener('click', (e) => { e.stopPropagation(); const p = this.controller.position; this.center = { x: p.x, z: p.z }; if (this.zoom < 2) this.zoom = 2; this.#applyView(); this.#draw(); });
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
    // v2.5c: the canvas keeps the element's aspect (touch 210 × 24 css px was drawn from 680 × 52 – squashed text)
    this.compass.innerHTML = `<canvas width="680" height="${this.touch ? 78 : 58}"></canvas>`;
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
    this.full = { ...BOUNDS }; this.zoom = 1; this.center = null;   // v2.3f: zoom / pan window into `full`
  }
  setRegion(r) {
    if (r === this.region || !this.city?.WORLD_BOUNDS) return;
    this.region = r; this.#setBounds(); this.base = null; this.baseView = null;
    if (this.regionBtn) this.regionBtn.textContent = r === 'world' ? 'Show city' : 'Show countryside';
    if (this.isOpen) { this.#layout(); this.#draw(); }
  }
  get isOpen() { return this.el.classList.contains('show'); }
  open() {
    if (this.isOpen) return;
    const B = this.city?.BOUNDS, p = this.controller?.position;
    // v2.7: no city / countryside switching – the whole world is always on the map; the first time it opens zoomed in on you
    if (!this._opened) { this._opened = true; this.zoom = 6; }
    if (this.zoom > 1) { const q = this.controller.position; this.center = { x: q.x, z: q.z }; }   // zoomed in: open on yourself
    this.el.classList.add('show'); document.body.classList.add('map-open'); this.#layout(); this.#draw(); this.onOpen?.(); }
  close() {
    if (!this.isOpen) return;
    this.el.classList.remove('show'); document.body.classList.remove('map-open');   // v2.3f: the HUD comes back
    this.ptrs.clear(); this._g = null; clearTimeout(this._baseTimer);
    this.onClose?.();
  }
  toggle() { if (this.isOpen) this.close(); else this.open(); }

  setWaypoint(p, { silent = false } = {}) {
    this.waypoint = p ? new THREE.Vector3(p.x, this.heightAt(p.x, p.z), p.z) : null;
    this.beacon.visible = !!p;
    if (p) this.beacon.position.copy(this.waypoint);
    if (silent) return;
    if (this.isOpen && this.stat) {   // v2.3f: the HUD toasts are hidden under the open map – say it in the map bar
      const q = this.controller.position, d = p ? Math.round(Math.hypot(p.x - q.x, p.z - q.z)) : 0;
      this.stat.textContent = p ? `◆ waypoint · ${d} m` : 'waypoint cleared';
      clearTimeout(this._statT); this._statT = setTimeout(() => { if (this.stat) this.stat.textContent = this.waypoint ? `◆ ${Math.round(Math.hypot(this.waypoint.x - this.controller.position.x, this.waypoint.z - this.controller.position.z))} m` : ''; }, 2500);
    } else this.hud.toast(p ? 'Waypoint set' : 'Waypoint cleared');
  }

  // ------------------------------------------------------------------ map layout + drawing
  #layout() {
    const F = this.full ?? (this.full = { ...BOUNDS });
    const compact = innerHeight < 560;
    const maxH = compact ? innerHeight - 100 : innerHeight * 0.82 - 80, maxW = innerWidth * 0.94 - 24;
    // v1.1: the city is long and narrow – on a wide screen lie it on its side (north to the left) so it fills the frame
    const bw = F.x1 - F.x0, bh = F.z1 - F.z0;
    const sP = Math.min(maxW / bw, maxH / bh), sL = Math.min(maxW / bh, maxH / bw);
    const rot = sL > sP * 1.1, prevRot = this.rot; this.rot = rot;
    const W = rot ? bh : bw, H = rot ? bw : bh;
    // v2.3f: no 0.6 px/m floor any more – the 5 km world view used to come out ~3100 px square (off the screen, and
    // past iOS Safari's canvas size limit, so it drew blank). It now fits the frame; zoom in for detail.
    const scale = Math.max(0.02, rot ? sL : sP);
    const cw = Math.floor(W * scale), ch = Math.floor(H * scale);
    const dpr = Math.min(2, devicePixelRatio || 1, Math.sqrt(8e6 / Math.max(1, cw * ch)));   // keep the backing store ≤ 8 Mpx
    this.canvas.style.width = `${cw}px`; this.canvas.style.height = `${ch}px`;
    const resized = this.canvas.width !== Math.floor(cw * dpr) || this.canvas.height !== Math.floor(ch * dpr);
    this.canvas.width = Math.floor(cw * dpr); this.canvas.height = Math.floor(ch * dpr);
    this.scale0 = scale * dpr; this.dpr = dpr;
    this.#applyView(!this.base || resized || prevRot !== rot);
  }

  /** v2.3f: put the zoom / pan window into BOUNDS + scale (everything draws through toMap), clamped to the full map.
   *  The static layer is re-rendered sharp for the new window once the gesture settles; until then the old one is
   *  stretched into place. */
  #applyView(now = false) {
    const F = this.full, W = this.canvas.width, H = this.canvas.height;
    const maxZ = Math.max(5, 3 * this.dpr / this.scale0);   // zoom in to ~3 px per metre, whatever the region
    this.zoom = THREE.MathUtils.clamp(this.zoom, 1, maxZ);
    const sc = this.scale0 * this.zoom, xExt = (this.rot ? H : W) / sc, zExt = (this.rot ? W : H) / sc;
    const c = this.center ?? { x: (F.x0 + F.x1) / 2, z: (F.z0 + F.z1) / 2 };
    const clampC = (v, lo, hi, ext) => (hi - lo <= ext ? (lo + hi) / 2 : THREE.MathUtils.clamp(v, lo + ext / 2, hi - ext / 2));
    c.x = clampC(c.x, F.x0, F.x1, xExt); c.z = clampC(c.z, F.z0, F.z1, zExt);
    this.center = this.zoom > 1.001 ? c : null;
    BOUNDS = { x0: c.x - xExt / 2, x1: c.x + xExt / 2, z0: c.z - zExt / 2, z1: c.z + zExt / 2 };
    this.scale = sc;
    const rebuild = () => { this._bBoxes = []; this.base = this.#terrainLayer(W, H); this.baseView = { B: { ...BOUNDS }, s: sc, rot: this.rot, boxes: this._bBoxes }; };
    clearTimeout(this._baseTimer);
    if (now || !this.base) rebuild();
    else this._baseTimer = setTimeout(() => { if (!this.isOpen) return; rebuild(); this.#draw(); }, 140);
  }
  #zoomAt(cx, cy, z) {
    const r = this.canvas.getBoundingClientRect(), px = (cx - r.left) * this.dpr, py = (cy - r.top) * this.dpr;
    const before = this.toWorld(px, py);
    this.zoom = z; this.#applyView();
    const after = this.toWorld(px, py), c = this.center ?? { x: (BOUNDS.x0 + BOUNDS.x1) / 2, z: (BOUNDS.z0 + BOUNDS.z1) / 2 };
    this.center = { x: c.x + before.x - after.x, z: c.z + before.z - after.z }; this.#applyView(); this.#draw();
  }
  #zoomBy(f) { const r = this.canvas.getBoundingClientRect(); this.#zoomAt(r.left + r.width / 2, r.top + r.height / 2, this.zoom * f); }
  #panBy(dxCss, dyCss) {
    if (this.zoom <= 1.001) return;
    const k = this.dpr / this.scale, c = this.center;
    if (this.rot) { c.z -= dxCss * k; c.x += dyCss * k; } else { c.x -= dxCss * k; c.z -= dyCss * k; }
    this.#applyView(); this.#draw();
  }
  #ptrDown(e) {
    e.preventDefault(); e.stopPropagation();
    try { this.canvas.setPointerCapture(e.pointerId); } catch { /* old Safari */ }
    this.ptrs.set(e.pointerId, { x: e.clientX, y: e.clientY });
    if (this.ptrs.size === 1) this._g = { x: e.clientX, y: e.clientY, lx: e.clientX, ly: e.clientY, moved: false, multi: false };
    else if (this.ptrs.size === 2 && this._g) {
      const [a, b] = [...this.ptrs.values()];
      Object.assign(this._g, { multi: true, d0: Math.hypot(a.x - b.x, a.y - b.y) || 1, z0: this.zoom });
    }
  }
  #ptrMove(e) {
    const q = this.ptrs.get(e.pointerId), G = this._g; if (!q || !G) return;
    q.x = e.clientX; q.y = e.clientY;
    if (this.ptrs.size >= 2) {
      const [a, b] = [...this.ptrs.values()], d = Math.hypot(a.x - b.x, a.y - b.y);
      G.moved = true; this.#zoomAt((a.x + b.x) / 2, (a.y + b.y) / 2, G.z0 * d / G.d0);
      return;
    }
    if (!G.moved && Math.hypot(e.clientX - G.x, e.clientY - G.y) > 7) G.moved = true;
    if (G.moved && !G.multi) this.#panBy(e.clientX - G.lx, e.clientY - G.ly);
    G.lx = e.clientX; G.ly = e.clientY;
  }
  #ptrUp(e) {
    const G = this._g; this.ptrs.delete(e.pointerId);
    if (this.ptrs.size) return;
    this._g = null;
    if (G && !G.moved && !G.multi && e.type === 'pointerup') this.#click(e);
  }

  toMap(x, z) { return this.rot ? [(z - BOUNDS.z0) * this.scale, (BOUNDS.x1 - x) * this.scale] : [(x - BOUNDS.x0) * this.scale, (z - BOUNDS.z0) * this.scale]; }
  toWorld(px, py) { return this.rot ? { x: BOUNDS.x1 - py / this.scale, z: BOUNDS.z0 + px / this.scale } : { x: BOUNDS.x0 + px / this.scale, z: BOUNDS.z0 + py / this.scale }; }
  /** extra canvas rotation for anything drawn with a heading (map lying on its side) */
  get turn() { return this.rot ? -Math.PI / 2 : 0; }

  /** v2.3f: a street / district / road name on the static layer – outlined so it reads over any ground, and skipped
   *  when it would land on a name already drawn (zoom in and the skipped ones appear) */
  #baseLabel(g, t, px, py, angle) {
    if (this.dpr / this.scale > 1.6 && !this._baseAllow) return;   // v2.5c: zoomed out only the highways (and Route 9) are named
    const w = g.measureText(t).width, h = parseFloat(g.font.match(/(\d+(?:\.\d+)?)px/)?.[1] ?? 10), ca = Math.cos(angle), sa = Math.sin(angle);
    const xs = [], ys = [];
    for (const [lx, ly] of [[0, 0], [w, 0], [0, -h], [w, -h]]) { xs.push(px + lx * ca - ly * sa); ys.push(py + lx * sa + ly * ca); }
    const box = [Math.min(...xs) - 3, Math.min(...ys) - 3, Math.max(...xs) + 3, Math.max(...ys) + 3];
    if (box[0] < 0 || box[1] < 0 || box[2] > g.canvas.width || box[3] > g.canvas.height) return;   // never cut off at the frame
    if ((this._bBoxes ??= []).some((b) => box[0] < b[2] && box[2] > b[0] && box[1] < b[3] && box[3] > b[1])) return;
    this._bBoxes.push(box);
    g.save(); g.translate(px, py); g.rotate(angle); const fill = g.fillStyle;
    g.lineJoin = 'round'; g.lineWidth = 2.6 * this.dpr; g.strokeStyle = 'rgba(16,14,11,.72)'; g.strokeText(t, 0, 0); g.fillStyle = fill; g.fillText(t, 0, 0); g.restore();
  }

  /** v1.1: the city district – blocks, streets, alleys, sidewalks, crosswalks, barricades – drawn once */
  #cityLayer(w, h) {
    const C = this.city, cv = document.createElement('canvas'); cv.width = w; cv.height = h;
    const g = cv.getContext('2d'), s = this.dpr; this._bBoxes = [];
    const R = (r, fill, stroke) => {
      const [ax, ay] = this.toMap(r.x0, r.z0), [bx, by] = this.toMap(r.x1, r.z1);
      const x0 = Math.min(ax, bx), y0 = Math.min(ay, by), w = Math.abs(bx - ax), hh = Math.abs(by - ay);
      if (fill) { g.fillStyle = fill; g.fillRect(x0, y0, w, hh); }
      if (stroke) { g.strokeStyle = stroke; g.lineWidth = 1 * s; g.strokeRect(x0 + 0.5, y0 + 0.5, w - 1, hh - 1); }
    };
    const line = (xa, za, xb, zb) => { const [a, b] = this.toMap(xa, za), [c, d] = this.toMap(xb, zb); g.beginPath(); g.moveTo(a, b); g.lineTo(c, d); g.stroke(); };
    const poly0 = (pts, fill) => { g.beginPath(); pts.forEach(([x, z], i) => { const [px, py] = this.toMap(x, z); if (i) g.lineTo(px, py); else g.moveTo(px, py); }); g.closePath(); g.fillStyle = fill; g.fill(); };
    const text = (t, x, z, along) => { const [px, py] = this.toMap(x, z); this.#baseLabel(g, t, px, py, (along === 'z' ? Math.PI / 2 : 0) + this.turn); };
    g.fillStyle = '#2b2d22'; g.fillRect(0, 0, w, h);                                   // fields / hills outside
    if (C.COUNTRY) this.#countryLayer(g, R, poly0);   // v2.1 Stage D: the city view needs the districts and their streets too
    if (this.oldCity !== false) for (const z of C.ZONES ?? [C.DISTRICT]) R(z, '#3a3832');   // v2.7: not in a Random world                          // lots & yards (v1.4: district + downtown)
    if (this.oldCity !== false) for (const k of Object.values(C.LOTS)) R(k, '#433f35');
    const A = C.AVENUE, AV = C.AVENUES ?? [A];
    const old = this.oldCity !== false;   // v2.8: a Random world's map draws none of the cleared downtown (sidewalks, crossings, blocks, wrecks, barricades, names)
    if (old) for (const r of C.sidewalkRects()) R(r, '#7d786d');                       // sidewalks
    for (const a of C.ALLEYS) R(a, '#4c4943');                                         // alleys
    for (const a of AV) R(a, '#56534d');                                               // roads
    for (const st of C.STREETS) R({ x0: st.x0, x1: st.x1, z0: st.z - st.half, z1: st.z + st.half }, '#56534d');
    // lane markings
    g.strokeStyle = 'rgba(214,170,70,.7)'; g.lineWidth = Math.max(1, this.scale * 0.25);
    for (const a of AV) line((a.x0 + a.x1) / 2, a.z0, (a.x0 + a.x1) / 2, a.z1);
    g.setLineDash([this.scale * 3, this.scale * 3]);
    for (const st of C.STREETS) line(st.x0, st.z, st.x1, st.z);
    g.setLineDash([]);
    if (old) for (const c of C.crosswalks()) {                                         // zebra crossings
      g.fillStyle = 'rgba(230,225,210,.6)';
      if (c.across === 'x') for (let x = c.x0 + 0.4; x < c.x1 - 0.4; x += 1.1) R({ x0: x, x1: x + 0.55, z0: c.z0 + 0.3, z1: c.z1 - 0.3 }, 'rgba(230,225,210,.55)');
      else for (let z = c.z0 + 0.4; z < c.z1 - 0.4; z += 1.1) R({ x0: c.x0 + 0.3, x1: c.x1 - 0.3, z0: z, z1: z + 0.55 }, 'rgba(230,225,210,.55)');
    }
    if (old) for (const b of C.buildingSlots()) R(C.slotRect(b), '#241f1b', 'rgba(150,120,95,.55)');   // buildings
    if (old && C.parkedCarSpots) for (const c of C.parkedCarSpots()) {                        // v1.4: wrecks on the downtown streets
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
    if (old) for (const b of C.barricadeSpots()) { const [x, y] = this.toMap(b.x, b.z); g.save(); g.translate(x, y); g.rotate(-b.ry + this.turn); g.fillRect(-1.5 * this.scale, -0.35 * this.scale, 3 * this.scale, 0.7 * this.scale); g.restore(); }
    // street names
    g.font = `600 ${Math.round(8.5 * s)}px "Segoe UI", sans-serif`; g.fillStyle = 'rgba(233,225,210,.55)';
    if (old) text('MAIN AVENUE', A.x1 - 1.2, -60, 'z');
    for (const a of AV) if (a !== A) text(a.name.toUpperCase(), a.x1 - 1.6, a.suburb ? (a.z0 + a.z1) / 2 - 16 : 160, 'z');   // v1.7: suburb lanes labelled mid-way
    if (old) text('MAIN AVENUE', A.x1 - 1.2, 182, 'z');
    for (const st of C.STREETS) text(st.name.toUpperCase(), st.x0 >= 40 || st.x1 <= -40 ? (st.x0 + st.x1) / 2 - 14 : st.x1 > 50 ? 33 : st.x1 - 26, st.z + 1.4, 'x');
    g.font = `600 ${Math.round(7 * s)}px "Segoe UI", sans-serif`; g.fillStyle = 'rgba(233,225,210,.35)';
    if (old) { text('WEST ALLEY', -28.9, -100, 'z'); text('EAST ALLEY', 27.1, -100, 'z'); }
    if (C.DOWNTOWN && this.oldCity !== false) { g.fillStyle = 'rgba(233,225,210,.3)'; g.font = `700 ${Math.round(11 * s)}px "Segoe UI", sans-serif`; text('DOWNTOWN', -46, 96, 'x'); }
    // north arrow + scale
    g.fillStyle = 'rgba(233,225,210,.6)'; g.font = `600 ${Math.round(10 * s)}px "Segoe UI", sans-serif`;
    g.fillText(this.rot ? '◀ N' : 'N ▲', 8 * s, 16 * s);
    const mpx = 90 * s / this.scale, sc = [5, 10, 25, 50, 100, 250, 500].find((m) => m >= mpx * 0.45) ?? 500;   // v2.3f: a scale bar that fits the zoom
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
      if (C.inCity(x + 4, z + 4) || C.FLAT_ZONES?.some((Z) => C.inZone(Z, x + st / 2, z + st / 2, -st) && (this.oldCity !== false || !C.inOldDowntown?.((Z.x0 + Z.x1) / 2, (Z.z0 + Z.z1) / 2, 4)))) continue;   // v2.1: the level districts are painted over anyway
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
    for (const Zn of C.FLAT_ZONES ?? []) if (this.oldCity !== false || !C.inOldDowntown?.((Zn.x0 + Zn.x1) / 2, (Zn.z0 + Zn.z1) / 2, 4)) R(Zn, 'rgba(60,58,54,.92)');   // v2.9.9: a Random world's cleared downtown pads are not drawn (they read as "buildings missing")
    for (const Zn of (this.oldCity === false ? [] : C.CITY_DISTRICTS ?? []).filter((d) => d.kind === 'park')) R(Zn, 'rgba(52,74,40,.75)');   // v2.0 Stage D lots; v2.1: + the new districts (under their streets)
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
    // v2.5c: zoomed out (> 1.6 m per css px) only the highways keep their names – the county, dirt and city road names
    // piled into the towns' icons, hearts and bosses ("HUNT▣'S TRACK", "RIDGE LOGGIN▣RAIL"). Zoom in and they come back.
    const farBase = this.dpr / this.scale > 1.6;
    const hwyNames = (C.ROADS ?? []).filter((q) => /^hwy/.test(q.id)).map((q) => { const m = q.samples[Math.floor(q.samples.length * 0.5)]; return [q.name.toUpperCase(), m[0] + 2, m[1] + 1.5]; });
    this._baseAllow = true;
    for (const [t, x, z] of farBase ? hwyNames : [['PERIMETER LOOP', 300, -292], ['CR 1', 6, -250], ['MILL VALLEY RD', 175, -140], ['OAKRIDGE HILL RD', -235, 30], ['BRAMBLE RIVER', 250, 300], ['COMMERCE AVE', 160, -100], ['YARD RD', 150, -246],
      ...(C.ROADS ?? []).filter((q) => q.city || q.dirt || /^hwy/.test(q.id) || q.id === 'yard_w').map((q) => { const m = q.samples[Math.floor(q.samples.length * (q.dirt || /^hwy/.test(q.id) ? 0.5 : 0.35))]; return [q.name.toUpperCase().replace(' STREET', ' ST').replace(' AVENUE', ' AVE'), m[0] + 2, m[1] + 1.5]; })]) {   // v2.1 (v2.5c: or only the highways, zoomed out)
      const [px, py] = this.toMap(x, z); this.#baseLabel(g, t, px, py, this.turn);
    }
    this._baseAllow = false;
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
      const [sx, sy] = this.toMap(S.x1 - 30, S.z + 1.4); this.#baseLabel(g, 'CREEK ST', sx, sy, this.turn); g.restore();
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
    const [tx, ty] = this.toMap(C.highwayX(300) + 7, 300); this._baseAllow = true; this.#baseLabel(g, 'ROUTE 9', tx, ty, Math.PI / 2 + this.turn); this._baseAllow = false; g.restore();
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
    const bv = this.baseView, settled = !!bv && !(bv.s !== this.scale || bv.B.x0 !== BOUNDS.x0 || bv.B.z0 !== BOUNDS.z0);
    if (bv && !settled) {   // v2.3f: mid-gesture – stretch the last sharp layer into place
      g.fillStyle = '#2b2d22'; g.fillRect(0, 0, W, H);
      const [dx, dy] = this.toMap(this.rot ? bv.B.x1 : bv.B.x0, bv.B.z0), k = this.scale / bv.s;
      g.drawImage(this.base, dx, dy, this.base.width * k, this.base.height * k);
    } else g.drawImage(this.base, 0, 0);
    // v2.3f: names are queued and placed after every icon is down – each tries below / above / right / left of its
    // icon and is dropped if all four would cover another name or icon (priority decides who wins; zoom in to see more)
    const fs = Math.round((this.touch ? 10.5 : 9.5) * s), labels = [], icons = [];
    const occupy = (x, y, r) => icons.push([x - r, y - r, x + r, y + r]);
    const hit = (b, list) => list.some((o) => b[0] < o[2] && b[2] > o[0] && b[1] < o[3] && b[3] > o[1]);
    const label = (txt, x, y, col = 'rgba(233,225,210,.88)', prio = 5, r = 0, first = 'below') => labels.push({ txt, x, y, col, prio, r, first });
    const glyph = (txt, x, y, col, size = 9.5) => {   // short text drawn inside / on an icon (counts, SOS, $) – never moved
      g.font = `700 ${Math.round(size * s)}px "Segoe UI", sans-serif`; g.textAlign = 'center';
      g.lineWidth = 2.5 * s; g.strokeStyle = 'rgba(0,0,0,.7)'; g.lineJoin = 'round'; g.strokeText(txt, x, y); g.fillStyle = col; g.fillText(txt, x, y); g.textAlign = 'left';
    };
    // v2.5: names baked into the street layer (roads, rivers, districts) are obstacles too, once the layer is sharp
    const baked = settled ? (bv.boxes ?? []) : [];
    const placeLabels = () => {
      const placed = []; g.font = `600 ${fs}px "Segoe UI", sans-serif`; g.textAlign = 'center'; g.lineJoin = 'round';
      // v2.6: zoomed right in, a street can hold a name on every door – give names more breathing room and cap how many
      // minor ones (houses, generic buildings, areas: prio ≤ 4) are drawn; important names (≥ 5) are never budgeted
      const near = (this._mpp ?? 9) < 0.75, pad = near ? 6 * s : 2 * s;
      let minor = near ? Math.max(6, Math.round((W * H) / (26000 * s * s))) : Infinity;
      const box = (tx, ty, w, h) => [tx - w / 2 - pad, ty - h * 0.85 - pad / 2, tx + w / 2 + pad, ty + h * 0.25 + pad / 2];
      const inFrame = (b) => b[0] >= 0 && b[2] <= W && b[1] >= 0 && b[3] <= H;
      // v2.5c: one name per cluster – the same text anchored within 48 css px (two "Juggernaut"s at the world zoom) is drawn once,
      // as "Juggernaut ×2", at the higher-priority anchor
      const merged = [];
      for (const L of labels.sort((a, b) => b.prio - a.prio)) {
        const twin = merged.find((M) => M.base === L.txt && Math.hypot(M.x - L.x, M.y - L.y) < 48 * s);
        if (twin) { twin.n++; twin.txt = `${twin.base} \u00D7${twin.n}`; continue; }
        merged.push({ ...L, base: L.txt, n: 1 });
      }
      // v2.7.3 (Random worlds): different names crowded on one spot – a heart, a depot and a boss, a safehouse and its
      // board – read as one joined label ("Gas Station · Depot", "+2" past two) at the stronger anchor instead of a pile
      if (this.oldCity === false) {
        for (let i = 0; i < merged.length; i++) {
          const A = merged[i]; if (!A || A.joined) continue;
          for (let j = i + 1; j < merged.length; j++) {
            const B = merged[j]; if (!B || Math.abs(A.prio - B.prio) > 3 || Math.hypot(A.x - B.x, A.y - B.y) > 36 * s) continue;
            A.names = [...(A.names ?? [A.txt]), B.txt]; (A.parts ??= []).push(B); merged[j] = null;
          }
          if (A.names) { A.txt = A.names.length > 2 ? `${A.names[0]} · ${A.names[1]} +${A.names.length - 2}` : A.names.join(' · '); A.joined = true; }
        }
        for (let i = merged.length - 1; i >= 0; i--) if (!merged[i]) merged.splice(i, 1);
      }
      for (let li = 0; li < merged.length; li++) {
        const L = merged[li];
        if (L.prio <= 4 && minor <= 0) continue;
        const w = g.measureText(L.txt).width, h = fs, gap = 3 * s, r = L.r;
        const spots = { below: [L.x, L.y + r + gap + h * 0.85], above: [L.x, L.y - r - gap], right: [L.x + r + gap + w / 2, L.y + h * 0.35], left: [L.x - r - gap - w / 2, L.y + h * 0.35] };
        const order = L.first === 'above' ? ['above', 'below', 'right', 'left'] : r ? ['below', 'above', 'right', 'left'] : ['below'];
        const own = icons.filter((o) => !(o[0] <= L.x && o[2] >= L.x && o[1] <= L.y && o[3] >= L.y));
        const cands = order.map((k) => spots[k]);
        // v2.5: important names (contacts, jobs, bosses, hearts) may also step one or two lines further out, with a leader
        if (L.prio >= 6) for (const k of [1, 2]) cands.push([L.x, spots.below[1] + k * h * 1.05], [L.x, spots.above[1] - k * h * 1.05]);
        // v2.7.3 (Random worlds): every name may also try the four diagonals and up to three lines out before it gives up
        if (this.oldCity === false) {
          const dx = r + gap + w / 2;
          cands.push([L.x + dx, spots.below[1]], [L.x - dx, spots.below[1]], [L.x + dx, spots.above[1]], [L.x - dx, spots.above[1]]);
          if (L.prio < 6) for (const k of [1, 2]) cands.push([L.x, spots.below[1] + k * h * 1.05], [L.x, spots.above[1] - k * h * 1.05]);
          cands.push([L.x, spots.below[1] + 3 * h * 1.05], [L.x, spots.above[1] - 3 * h * 1.05]);
        }
        let at = null;
        for (const [tx, ty] of cands) {
          const b = box(tx, ty, w, h);
          if (!inFrame(b) || hit(b, placed) || hit(b, own) || hit(b, baked)) continue;
          at = [tx, ty, b]; break;
        }
        // v2.5c: hearts / hunting bosses may cover a baked street name, but only once no clear spot exists – and never an icon
        if (!at && L.prio >= 9) for (const [tx, ty] of cands) { const b = box(tx, ty, w, h); if (inFrame(b) && !hit(b, placed) && !hit(b, own)) { at = [tx, ty, b]; break; } }
        if (!at && L.prio >= 9 && L.x >= 0 && L.x <= W && L.y >= 0 && L.y <= H) {   // bosses / hearts on screen are always named – kept inside the frame, stepped clear of other names
          const [sx, sy] = cands[0], tx = Math.min(W - w / 2 - 3 * s, Math.max(w / 2 + 3 * s, sx));
          for (const clearIcons of [true, false]) for (let k = 0; k < (clearIcons ? 5 : 10) && !at; k++) {   // v2.5c: off the icons first, within two lines
            const ty = Math.min(H - 3 * s, Math.max(h, sy + (k % 2 ? -1 : 1) * Math.ceil(k / 2) * h * 1.05)), b = box(tx, ty, w, h);
            if (!hit(b, placed) && (!clearIcons || !hit(b, own))) at = [tx, ty, b];
          }
          // still nothing (a pile of hearts and bosses at a far zoom): stack it at the first free slot under the anchor
          if (!at) { let ty = Math.max(h, sy); while (ty < H && hit(box(tx, ty, w, h), placed)) ty += h * 1.05; if (ty < H) at = [tx, ty, box(tx, ty, w, h)]; }
        }
        if (!at) { if (L.joined) { L.joined = false; L.txt = L.names[0]; merged.splice(li + 1, 0, ...L.parts); li--; } continue; }   // v2.7.4: a joined name with no room splits back into its names (each placed on its own) rather than vanishing
        if (Math.abs(at[1] - (L.y + h * 0.35)) > (r + h * 1.4 + gap) && Math.abs(at[0] - L.x) < w / 2 + 1) {   // stepped away – a thin leader back to the icon
          g.save(); g.strokeStyle = 'rgba(233,225,210,.35)'; g.lineWidth = 1 * s; g.beginPath(); g.moveTo(L.x, L.y + Math.sign(at[1] - L.y) * r); g.lineTo(L.x, at[1] - (at[1] > L.y ? h * 0.9 : -h * 0.2)); g.stroke(); g.restore();
        }
        placed.push(at[2]); if (L.prio <= 4) minor--;
        g.lineWidth = 3 * s; g.strokeStyle = 'rgba(12,10,8,.78)'; g.strokeText(L.txt, at[0], at[1]); g.fillStyle = L.col; g.fillText(L.txt, at[0], at[1]);
      }
      g.textAlign = 'left';
    };
    const mpp = s / this.scale; this._mpp = mpp;   // metres per CSS pixel at this zoom
    const far = mpp > 1.6;   // v2.5: countryside / zoomed-out – only the names that matter are pinned
    const dot = (x, y, r, fill, stroke) => { g.beginPath(); g.arc(x, y, r, 0, Math.PI * 2); if (fill) { g.fillStyle = fill; g.fill(); } if (stroke) { g.strokeStyle = stroke; g.lineWidth = 1.5 * s; g.stroke(); } };

    // v2.5: an area named after a living (or dead) Plague Heart is not labelled twice
    const hm = this.hearts?.markers?.() ?? [];
    const heartNear = (p) => /Plague Heart/.test(p.name) && hm.some((h) => Math.hypot(h.x - p.x, h.z - p.z) < 60);
    // points of interest – important ones first, so the small ones give way
    const PRIO = { home: 8, outpost: 6, shed: 6, precinct: 5, gas: 5, tower: 5, hero: 4, enter: 4, roadblock: 3, house: 1, area: 2 };
    const pois = [...this.pois].sort((a, b) => (PRIO[b.kind] ?? 5) - (PRIO[a.kind] ?? 5));
    for (const p of pois) {
      const [x, y] = this.toMap(p.x, p.z);
      if (x < -20 * s || y < -20 * s || x > W + 20 * s || y > H + 20 * s) continue;   // off the zoomed window
      const claimed = (p.kind === 'outpost' || p.kind === 'shed') && !!(p.ref ?? (p.kind === 'outpost' ? this.outposts?.[0] : null))?.claimed;   // v2.1: each outpost its own
      g.fillStyle = p.kind === 'home' ? COL.house : claimed ? '#78c98a' : COL.poi;
      g.strokeStyle = 'rgba(0,0,0,.6)'; g.lineWidth = 1.5 * s;
      const r = 6 * s, crowdedIcon = hit([x - r, y - r, x + r, y + r], icons);
      if (p.kind === 'home') { g.beginPath(); g.moveTo(x, y - r * 1.2); g.lineTo(x + r, y - r * 0.2); g.lineTo(x + r, y + r); g.lineTo(x - r, y + r); g.lineTo(x - r, y - r * 0.2); g.closePath(); g.fill(); g.stroke(); }
      else if (p.kind === 'house') {   // v1.7: suburban house – a small roofed glyph, no label (the street name is shown once)
        if (mpp > 0.9 || crowdedIcon) continue;   // v2.3f: only once zoomed in enough to tell them apart
        const q = r * 0.6;
        g.fillStyle = '#c9b48c'; g.beginPath(); g.moveTo(x, y - q * 1.3); g.lineTo(x + q, y - q * 0.3); g.lineTo(x + q, y + q); g.lineTo(x - q, y + q); g.lineTo(x - q, y - q * 0.3); g.closePath(); g.fill(); g.stroke();
        continue;
      }
      else if (p.kind === 'area') {   // v1.7: neighbourhood names. v2.5: zoom-aware – towns always, small places only up close
        if (heartNear(p)) continue;                                     // "Millbrook Plague Heart" – the heart marker already says it
        if (far && p.tier === 1 && hm.some((h) => h.name === p.name && Math.hypot(h.x - p.x, h.z - p.z) < 150)) continue;   // "Millbrook · 100%" names the town
        if (p.tier === 'band') {   // v2.5: the five open-world bands – only on the zoomed-out world view, under everything else
          if (mpp < 6) continue;
          label(p.name.toUpperCase(), x, y, 'rgba(200,214,226,.55)', 1, 2 * s); continue;
        }
        if (!p.tier && /Pier|Log Yard|Lookout|Woods|Field|Orchard|Pasture|North$/.test(p.name) ? mpp > 1.25 : p.tier !== 1 && mpp > 2.6) continue;
        label(p.name, x, y, p.tier === 1 ? 'rgba(226,232,200,.9)' : 'rgba(210,225,190,.75)', p.tier === 1 ? 4 : 2, 2 * s);
        continue;
      }
      else if (p.kind === 'roadblock') {   // v2.1: police roadblock – striped barrier
        g.fillStyle = '#1d2d5c'; g.fillRect(x - r * 1.2, y - r * 0.55, r * 2.4, r * 1.1); g.strokeRect(x - r * 1.2, y - r * 0.55, r * 2.4, r * 1.1);
        g.fillStyle = '#e8e2d2'; for (let k = 0; k < 3; k++) g.fillRect(x - r * 1.0 + k * r * 0.8, y - r * 0.4, r * 0.4, r * 0.8);
      }
      else if (p.kind === 'shed') {   // v2.1: a rural shed – a claimable outpost (green once claimed)
        g.fillStyle = claimed ? '#78c98a' : '#8a7a5a'; g.beginPath(); g.moveTo(x, y - r); g.lineTo(x + r, y); g.lineTo(x + r * 0.8, y + r * 0.8); g.lineTo(x - r * 0.8, y + r * 0.8); g.lineTo(x - r, y); g.closePath(); g.fill(); g.stroke();
      }
      else if (p.kind === 'hero') {   // v2.6.2.1: Dead Harvest hero plot – diamond landmark pin, visible when zoomed out
        if (crowdedIcon) { g.fillStyle = '#d9a85c'; g.beginPath(); g.moveTo(x, y - 3.5 * s); g.lineTo(x + 3.5 * s, y); g.lineTo(x, y + 3.5 * s); g.lineTo(x - 3.5 * s, y); g.closePath(); g.fill(); g.stroke(); continue; }
        const hr = r * 0.95;
        g.fillStyle = '#d9a85c'; g.beginPath(); g.moveTo(x, y - hr); g.lineTo(x + hr, y); g.lineTo(x, y + hr); g.lineTo(x - hr, y); g.closePath(); g.fill(); g.stroke();
      }
      else if (p.kind === 'enter') {   // v1.2: a doorway icon – you can go inside
        if (crowdedIcon) { g.fillStyle = '#b98c52'; g.fillRect(x - 2 * s, y - 2 * s, 4 * s, 4 * s); continue; }   // v2.3f: packed downtown – a small dot, no name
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
      occupy(x, y, p.kind === 'tower' ? r * 1.2 : r);
      label(p.name + (claimed ? ' ✓' : ''), x, y, 'rgba(233,225,210,.88)', PRIO[p.kind] ?? 5, r);
    }
    // crates
    for (const c of this.scavenge?.containers ?? []) {
      const [x, y] = this.toMap(c.center.x, c.center.z);
      if (c.searched && !c.rucksack) { if (mpp < 1.5) dot(x, y, 2.6 * s, null, COL.looted); }   // v2.3f: looted rings only when zoomed in
      else { dot(x, y, 3.2 * s, c.premium ? '#ffd36b' : COL.crate, 'rgba(0,0,0,.6)'); if (c.rucksack) dot(x, y, 5.5 * s, null, COL.crate); }
    }
    // hordes + screamers (awake zombies only)
    const awake = this.zombies.zombies.filter((z) => z.state !== 'Dead' && z.state !== 'Sleep' && !(z.pooled && !z.root.visible));
    const used = new Set();
    for (const z of awake) {
      if (z.type === 'screamer') {
        const [x, y] = this.toMap(z.pos.x, z.pos.z);
        dot(x, y, 5 * s, COL.screamer, 'rgba(0,0,0,.7)'); g.fillStyle = '#10200a'; g.font = `800 ${Math.round(8 * s)}px sans-serif`; g.textAlign = 'center'; g.fillText('!', x, y + 3 * s); g.textAlign = 'left'; occupy(x, y, 5 * s);
        continue;
      }
      if (used.has(z)) continue;
      const group = awake.filter((o) => o.type !== 'screamer' && !used.has(o) && Math.hypot(o.pos.x - z.pos.x, o.pos.z - z.pos.z) < 10);
      if (group.length < 3) continue;
      group.forEach((o) => used.add(o));
      const cx = group.reduce((a, o) => a + o.pos.x, 0) / group.length, cz = group.reduce((a, o) => a + o.pos.z, 0) / group.length;
      const [x, y] = this.toMap(cx, cz);
      g.beginPath(); g.arc(x, y, (8 + group.length * 1.5) * s, 0, Math.PI * 2); g.fillStyle = 'rgba(210,68,47,.35)'; g.fill(); g.strokeStyle = COL.horde; g.lineWidth = 1.5 * s; g.stroke();
      glyph(`${group.length}`, x, y + 3.5 * s, '#ffd0c4'); occupy(x, y, (8 + group.length * 1.5) * s * 0.7);
    }
    // Phase 7: plague hearts (pulsing crimson) + fires
    const now = performance.now() / 1000;
    const offFrame = (x, y) => x < -20 * s || y < -20 * s || x > W + 20 * s || y > H + 20 * s;   // v2.5: zoomed in – nothing is pinned to the frame edge
    for (const h of this.hearts?.markers?.() ?? []) {
      const [x, y] = this.toMap(h.x, h.z); if (offFrame(x, y)) continue;
      if (h.dead) {
        g.strokeStyle = 'rgba(150,140,130,.7)'; g.lineWidth = 2 * s; const r = 5 * s;
        g.beginPath(); g.moveTo(x - r, y - r); g.lineTo(x + r, y + r); g.moveTo(x + r, y - r); g.lineTo(x - r, y + r); g.stroke();
        occupy(x, y, 5 * s); label('destroyed', x, y, 'rgba(180,170,160,.7)', 3, 5 * s);
        continue;
      }
      const pulse = Math.max(0, Math.sin(now * 5.6)) ** 4;
      g.beginPath(); g.arc(x, y, (11 + 7 * pulse) * s, 0, Math.PI * 2); g.fillStyle = `rgba(255,30,40,${0.12 + 0.2 * pulse})`; g.fill();
      dot(x, y, 6.5 * s, COL.heart, 'rgba(0,0,0,.75)');
      g.fillStyle = '#2a0005'; g.font = `800 ${Math.round(9 * s)}px sans-serif`; g.textAlign = 'center'; g.fillText('♥', x, y + 3.2 * s); g.textAlign = 'left';
      occupy(x, y, 6.5 * s); label(`${h.name} · ${Math.round(h.frac * 100)}%`, x, y, '#ff8a8a', 9, 8 * s, 'above');   // v2.5: placed clear of the other names
    }
    for (const f of this.throwables?.markers?.() ?? []) { const [x, y] = this.toMap(f.x, f.z); dot(x, y, 3.5 * s, f.kind === 'fire' ? '#ff8a30' : '#ffe27a', null); }
    // v2.5g: faction camps – a shield in the faction colour ringed in the state colour (hostile red, traitor pink with a
    // pulse, friendly blue …); a traitor camp is always named. Nemeses nearby – a dark badge with rank pips.
    for (const m of this.factions?.markers?.() ?? []) {
      const [x, y] = this.toMap(m.x, m.z); if (offFrame(x, y)) continue;
      if (m.kind === 'camp') {
        const tr = m.state === 'traitor';
        if (tr) { const pulse = Math.max(0, Math.sin(now * 4)) ** 2; g.beginPath(); g.arc(x, y, (11 + 4 * pulse) * s, 0, Math.PI * 2); g.strokeStyle = `rgba(255,59,107,${0.45 + 0.4 * pulse})`; g.lineWidth = 2 * s; g.stroke(); }
        g.beginPath(); g.moveTo(x - 5.5 * s, y - 5 * s); g.lineTo(x + 5.5 * s, y - 5 * s); g.lineTo(x + 5.5 * s, y + 0.5 * s); g.lineTo(x, y + 6 * s); g.lineTo(x - 5.5 * s, y + 0.5 * s); g.closePath();
        g.fillStyle = m.fcol; g.fill(); g.strokeStyle = m.col; g.lineWidth = 2 * s; g.stroke();
        occupy(x, y, 7 * s); label(tr ? `TRAITOR · ${m.name}` : `${m.name} · ${m.label}`, x, y, m.col, tr || !far ? 9 : 6, 8 * s, 'above');
      } else {
        dot(x, y, 5.5 * s, '#1a1016', m.col);
        g.fillStyle = m.col; for (let i = 0; i < m.rank; i++) g.fillRect(x - 4.5 * s + i * 2 * s, y - 1 * s, 1.3 * s, 2 * s);
        occupy(x, y, 6 * s); if (!far) label(m.name, x, y, m.col, 7, 7 * s, 'above');
      }
    }
    // v1.6: Juggernauts – a bone-white skull on a dark violet badge; red ring while it hunts. Stash = a small gold crate.
    // v3.0.1: herds you have spotted – where you last saw them, which way they were heading, how many
    for (const h of this.herds?.markers?.() ?? []) {
      const [x, y] = this.toMap(h.x, h.z); if (offFrame(x, y)) continue;
      const al = h.fresh ? 1 : Math.max(0.35, 1 - h.age / 1200), [hx, hy] = this.toMap(h.x + Math.sin(h.dir) * 10, h.z + Math.cos(h.dir) * 10), hl = Math.hypot(hx - x, hy - y) || 1, ax = (hx - x) / hl, ay = (hy - y) / hl;   // heading, through the map's own transform
      g.globalAlpha = al;
      g.strokeStyle = '#ff6a4a'; g.lineWidth = 2 * s; g.beginPath(); g.moveTo(x, y); g.lineTo(x + ax * 18 * s, y + ay * 18 * s); g.stroke();
      g.fillStyle = '#ff6a4a'; g.beginPath(); g.moveTo(x + ax * 22 * s, y + ay * 22 * s); g.lineTo(x + (ax * 15 - ay * 4) * s, y + (ay * 15 + ax * 4) * s); g.lineTo(x + (ax * 15 + ay * 4) * s, y + (ay * 15 - ax * 4) * s); g.closePath(); g.fill();
      for (const [ox, oy] of [[-3.5, 1.5], [3.5, 1.5], [0, -3]]) dot(x + ox * s, y + oy * s, 3.2 * s, '#4a1410', '#ff6a4a');
      g.globalAlpha = 1;
      occupy(x, y, 8 * s); label(`Herd · ${h.n}${h.fresh ? '' : ' (last seen)'}`, x, y, '#ffb09a', 8, 9 * s, 'above');
    }
    for (const b of this.bosses?.markers?.() ?? []) {
      const [x, y] = this.toMap(b.x, b.z); if (offFrame(x, y)) continue;
      if (b.dead) { g.fillStyle = '#d9b456'; g.strokeStyle = 'rgba(0,0,0,.8)'; g.lineWidth = 1.2 * s; g.fillRect(x - 4 * s, y - 3 * s, 8 * s, 6 * s); g.strokeRect(x - 4 * s, y - 3 * s, 8 * s, 6 * s); occupy(x, y, 4 * s); label('stash', x, y, '#e8cf8a', 4, 4 * s); continue; }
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
      // v2.5: far out, only a hunting Juggernaut is always named – the skull badge speaks for the rest
      occupy(x, y, 9 * s); label(b.name, x, y, '#d8b8ff', b.hunting || !far ? 9 : 6, 9 * s, 'above');
    }
    // radio events
    for (const ev of this.radio?.mapMarkers?.() ?? []) {
      const [x, y] = this.toMap(ev.x, ev.z);
      const col = ev.col ?? (ev.kind === 'trader' ? COL.trader : ev.kind === 'grid' ? COL.grid : COL.sos);   // v2.5b: 'grid' = the substation · v2.6: world events bring their own
      dot(x, y, 7 * s, 'rgba(0,0,0,.45)', col);
      glyph(ev.glyph ?? (ev.kind === 'trader' ? '$' : ev.kind === 'grid' ? '\u26A1' : 'SOS'), x, y + 3.5 * s, col, ev.glyph ? (ev.glyph.length > 2 ? 7 : 10) : ev.kind === 'sos' || !ev.kind ? 7.5 : 10); occupy(x, y, 7 * s);
      label(ev.label, x, y, col, 8, 7 * s);
    }
    // v2.4: contacts (role letter), contract objectives (numbered diamonds, green when ready to turn in), Quest Boards
    for (const m of this.contracts?.mapPins?.() ?? []) {
      const [x, y] = this.toMap(m.x, m.z);
      if (x < -20 * s || y < -20 * s || x > W + 20 * s || y > H + 20 * s) continue;
      if (m.kind === 'npc') {
        if (m.ready) { g.beginPath(); g.arc(x, y, 10.5 * s, 0, Math.PI * 2); g.strokeStyle = '#78c98a'; g.lineWidth = 2 * s; g.stroke(); }
        dot(x, y, 7.5 * s, '#1c1914', m.color);
        g.font = `800 ${Math.round(9 * s)}px "Segoe UI", sans-serif`; g.textAlign = 'center'; g.fillStyle = m.color; g.fillText(m.letter, x, y + 3.3 * s); g.textAlign = 'left';
        occupy(x, y, 8 * s); label(m.label, x, y, m.color, 6, 8 * s);
      } else if (m.kind === 'job') {
        g.save(); g.translate(x, y); g.rotate(Math.PI / 4);
        g.fillStyle = m.ready ? '#78c98a' : m.color; g.strokeStyle = 'rgba(0,0,0,.8)'; g.lineWidth = 1.5 * s; g.fillRect(-5.5 * s, -5.5 * s, 11 * s, 11 * s); g.strokeRect(-5.5 * s, -5.5 * s, 11 * s, 11 * s); g.restore();
        g.font = `800 ${Math.round(9 * s)}px "Segoe UI", sans-serif`; g.textAlign = 'center'; g.fillStyle = '#16130f'; g.fillText(String(m.n), x, y + 3.2 * s); g.textAlign = 'left';
        occupy(x, y, 8 * s); label(m.label, x, y, m.ready ? '#9fe0a8' : m.color, 7, 8 * s, 'above');
      } else if (m.kind === 'board') {
        g.fillStyle = '#c9a25c'; g.strokeStyle = 'rgba(0,0,0,.7)'; g.lineWidth = 1.2 * s; g.fillRect(x - 4.5 * s, y - 3.5 * s, 9 * s, 7 * s); g.strokeRect(x - 4.5 * s, y - 3.5 * s, 9 * s, 7 * s);
        g.fillStyle = '#3a2c1a'; for (let k = 0; k < 3; k++) g.fillRect(x - 3 * s, y - 2 * s + k * 1.8 * s, 6 * s, 0.8 * s);
        occupy(x, y, 5 * s); label(m.label, x, y, 'rgba(233,210,160,.85)', 4, 5 * s);
      }
    }
    // v2.5: discovery / lore pins (toggle with the Lore button) – found: a teal compass rose, not yet: a faint '?'
    if (this.lore.show) for (const L of this.lore.pins) {
      const found = this.lore.found.has(L.id); if (!found && !L.reveal) continue;
      const [x, y] = this.toMap(L.x, L.z);
      if (x < -20 * s || y < -20 * s || x > W + 20 * s || y > H + 20 * s) continue;
      g.save(); g.translate(x, y); g.rotate(Math.PI / 4); g.fillStyle = found ? '#1d3a3a' : 'rgba(29,58,58,.55)'; g.strokeStyle = found ? '#7fd6c8' : 'rgba(127,214,200,.5)'; g.lineWidth = 1.4 * s;
      g.fillRect(-4.5 * s, -4.5 * s, 9 * s, 9 * s); g.strokeRect(-4.5 * s, -4.5 * s, 9 * s, 9 * s); g.restore();
      glyph(found ? '◆' : '?', x, y + 3 * s, found ? '#bff3ea' : 'rgba(191,243,234,.7)', found ? 7 : 8);
      occupy(x, y, 6 * s); if (found && !far) label(L.title, x, y, '#9fe3d6', 3, 6 * s);
    }
    // v2.6: roster cars that are parked out of streaming range – a hollow car outline where each waits for you
    for (const m of this.roster?.markers?.() ?? []) {
      const [x, y] = this.toMap(m.x, m.z); if (x < -10 || y < -10 || x > W + 10 || y > H + 10) continue;
      g.save(); g.strokeStyle = m.kind === 'cruiser' ? '#e8e8e4' : COL.truck; g.lineWidth = 1.4 * s; g.strokeRect(x - 3 * s, y - 6 * s, 6 * s, 12 * s); g.restore(); occupy(x, y, 6 * s);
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
      occupy(x, y, 6 * s);
      if (cop && !v.driving) label(v.siren ? 'SIREN' : 'Cruiser', x, y, v.siren ? '#ff6a6a' : 'rgba(200,215,255,.8)', 3, 6 * s);
    }
    // follower
    const fa = this.followers?.followerActor;
    if (fa && !fa.dead && !fa.riding) { const [x, y] = this.toMap(fa.pos.x, fa.pos.z); dot(x, y, 4 * s, COL.follower, 'rgba(0,0,0,.7)'); occupy(x, y, 4 * s); }
    // waypoint
    if (this.waypoint) {
      const [x, y] = this.toMap(this.waypoint.x, this.waypoint.z);
      const pulse = 1 + 0.25 * Math.sin(performance.now() / 200);
      dot(x, y, 9 * s * pulse, 'rgba(95,211,255,.18)', COL.way); occupy(x, y, 9 * s);
    }
    // player arrow (forward = (−sin yaw, −cos yaw))
    const p = this.controller.position; let [px, py] = this.toMap(p.x, p.z);
    const off = px < 0 || py < 0 || px > W || py > H;
    let edge = null;
    if (off) {   // v2.3f: zoomed / panned away – an arrow on the frame edge points back to you (v2.5: placed before the names)
      const cx = W / 2, cy = H / 2, dx = px - cx, dy = py - cy, k = Math.min((W / 2 - 14 * s) / Math.abs(dx || 1e-6), (H / 2 - 14 * s) / Math.abs(dy || 1e-6));
      edge = { x: cx + dx * k, y: cy + dy * k, dx, dy };
      occupy(edge.x, edge.y, 10 * s); occupy(edge.x, edge.y + (dy > 0 ? -12 : 20) * s - 4 * s, 11 * s);
    } else occupy(px, py, 9 * s);
    placeLabels();   // names go under the player arrow / waypoint, never over them
    if (this.waypoint) { const [x, y] = this.toMap(this.waypoint.x, this.waypoint.z); dot(x, y, 2.5 * s, COL.way); }
    if (edge) {
      const { dx, dy } = edge; px = edge.x; py = edge.y;
      g.save(); g.translate(px, py); g.rotate(Math.atan2(dy, dx) + Math.PI / 2); g.globalAlpha = 0.85;
      g.beginPath(); g.moveTo(0, -10 * s); g.lineTo(7 * s, 6 * s); g.lineTo(-7 * s, 6 * s); g.closePath(); g.fillStyle = COL.player; g.fill(); g.strokeStyle = '#000'; g.lineWidth = 1.5 * s; g.stroke(); g.restore();
      glyph('YOU', px, py + (dy > 0 ? -12 : 20) * s, COL.player, 8);
    } else {
      g.save(); g.translate(px, py); g.rotate(-this.controller.yaw + this.turn);
      g.beginPath(); g.moveTo(0, -9 * s); g.lineTo(6 * s, 7 * s); g.lineTo(0, 3.5 * s); g.lineTo(-6 * s, 7 * s); g.closePath();
      g.fillStyle = COL.player; g.fill(); g.strokeStyle = '#000'; g.lineWidth = 1.5 * s; g.stroke(); g.restore();
    }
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
    if (this.lore.pins.length && (this._loreT = (this._loreT ?? 0) - dt) <= 0) {   // v2.5: walk up to a pin to find it
      this._loreT = 0.5; const p = this.controller.position;
      for (const L of this.lore.pins) if (!this.lore.found.has(L.id) && Math.hypot(p.x - L.x, p.z - L.z) < (L.r ?? 18)) this.discoverLore(L.id);
    }
    if (this.isOpen) { this._drawT = (this._drawT ?? 0) - dt; if (this._drawT <= 0) { this._drawT = 0.05; this.#draw(); } }
    this.#drawCompass();
    if (this.city?.CENTRAL && !this.isOpen && !this.mini.classList.contains('off')) { this._miniT -= dt; if (this._miniT <= 0) { this._miniT = 0.1; this.#drawMini(); } }
  }

  #drawCompass() {
    const g = this.cctx, W = 680, H = g.canvas.height, span = Math.PI * 0.85;   // ±76° visible
    const y0 = this.touch ? 26 : 18;                                 // v2.5c: top of the strip; a label row above and below it
    // v2.6: heading + position from the camera itself. While driving, VehicleSystem keeps controller.yaw as a look
    // offset from the car's nose (0 = straight ahead), so the old -controller.yaw froze the strip on "N" and the
    // markers on your on-foot spot. The camera is right on foot and in every car view.
    const cam = this.camera?.getWorldDirection ? this.camera : null;
    let heading = -this.controller.yaw;                             // bearing, clockwise from north (−Z)
    if (cam) { cam.getWorldDirection(this._cDir ??= new THREE.Vector3()); if (Math.hypot(this._cDir.x, this._cDir.z) > 1e-4) heading = Math.atan2(this._cDir.x, -this._cDir.z); }
    g.clearRect(0, 0, W, H);
    const grd = g.createLinearGradient(0, 0, W, 0);
    grd.addColorStop(0, 'rgba(0,0,0,0)'); grd.addColorStop(0.15, 'rgba(0,0,0,.35)'); grd.addColorStop(0.85, 'rgba(0,0,0,.35)'); grd.addColorStop(1, 'rgba(0,0,0,0)');
    g.fillStyle = grd; g.fillRect(0, y0, W, 22);
    const xOf = (bearing) => { let d = bearing - heading; d = Math.atan2(Math.sin(d), Math.cos(d)); return Math.abs(d) > span / 2 ? null : W / 2 + (d / (span / 2)) * (W / 2 - 20); };
    g.textAlign = 'center';
    for (let deg = 0; deg < 360; deg += 15) {
      const x = xOf(deg * Math.PI / 180); if (x === null) continue;
      const card = { 0: 'N', 90: 'E', 180: 'S', 270: 'W', 45: 'NE', 135: 'SE', 225: 'SW', 315: 'NW' }[deg];
      const alpha = 1 - Math.abs(x - W / 2) / (W / 2);
      if (card) { g.fillStyle = `rgba(233,225,210,${0.35 + 0.6 * alpha})`; g.font = `${card.length === 1 ? 700 : 500} ${card.length === 1 ? 20 : 15}px "Segoe UI", sans-serif`; g.fillText(card, x, y0 + 18); }
      else { g.fillStyle = `rgba(233,225,210,${0.25 * alpha + 0.1})`; g.fillRect(x - 1, y0 + 4, 2, 8); }
    }
    g.fillStyle = 'rgba(227,201,140,.9)'; g.fillRect(W / 2 - 1, y0 - 4, 2, 6);
    const p = cam ? cam.getWorldPosition(this._cPos ??= new THREE.Vector3()) : this.controller.position;
    const labels = [];
    const mark = (pos, col, text, always = false, prio = 9) => {
      const b = Math.atan2(pos.x - p.x, -(pos.z - p.z));
      let x = xOf(b);
      const dist = Math.hypot(pos.x - p.x, pos.z - p.z);
      let edge = false;
      if (x === null) { if (!always) return; let d = b - heading; d = Math.atan2(Math.sin(d), Math.cos(d)); x = d > 0 ? W - 16 : 16; edge = true; }
      g.fillStyle = col; g.beginPath();
      if (edge) { const dir = x > W / 2 ? 1 : -1; g.moveTo(x + dir * 9, y0 + 11); g.lineTo(x - dir * 3, y0 + 3); g.lineTo(x - dir * 3, y0 + 19); }
      else { g.moveTo(x, y0 + 22); g.lineTo(x - 7, y0 + 10); g.lineTo(x + 7, y0 + 10); }
      g.closePath(); g.fill();
      if (text) labels.push({ x, col, text, dist, prio });
    };
    for (const ev of this.radio?.mapMarkers?.() ?? []) mark(ev, ev.col ?? (ev.kind === 'trader' ? COL.trader : ev.kind === 'grid' ? COL.grid : COL.sos), ev.glyph ?? (ev.kind === 'trader' ? '$' : ev.kind === 'grid' ? '\u26A1' : 'SOS'), !this.waypoint, ev.kind === 'grid' ? 1 : ev.kind === 'sos' ? 2 : ev.prio ?? 3);
    const home = this.pois.find((q) => q.kind === 'home');
    if (home && Math.hypot(home.x - p.x, home.z - p.z) > 25) mark(home, 'rgba(227,201,140,.75)', null);
    if (this.waypoint) mark(this.waypoint, COL.way, '◆', true, 0);
    this.compassLabels = compassLayout(labels, W, this.touch ? 20 : 13);
    for (const L of this.compassLabels) {
      g.font = `600 ${L.size}px "Segoe UI", sans-serif`; g.fillStyle = L.col; g.textAlign = 'center';
      g.fillText(L.str, L.cx, L.row ? H - 2 : y0 - 4);
    }
  }

  // ------------------------------------------------------------------ v2.1 Stage D: minimap
  set minimap(on) { this.mini.classList.toggle('off', !on); }
  get minimap() { return !this.mini.classList.contains('off'); }
  /** draw the static layers for `bounds` at k px / m into an offscreen canvas (same code as the full map) */
  #renderBase(bounds, k, region) {
    const save = { B: BOUNDS, scale: this.scale, rot: this.rot, dpr: this.dpr, region: this.region, bb: this._bBoxes };   // v2.5: + the full map's label boxes
    BOUNDS = bounds; this.scale = k; this.rot = false; this.dpr = 1; this.region = region;
    let cv;
    try { cv = this.#cityLayer(Math.ceil((bounds.x1 - bounds.x0) * k), Math.ceil((bounds.z1 - bounds.z0) * k)); }
    finally { BOUNDS = save.B; this.scale = save.scale; this.rot = save.rot; this.dpr = save.dpr; this.region = save.region; this._bBoxes = save.bb; }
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
    for (const m of this.factions?.markers?.() ?? []) {   // v2.5g: camps (pinned to the rim when off the minimap) and nemeses in range
      const [x, y, e] = pin(m.x, m.z);
      if (m.kind === 'camp') { if (e && m.state !== 'traitor' && m.state !== 'hostile') continue; dot(x, y, 4 * s, m.fcol, m.col); }
      else if (!e) dot(x, y, 3.6 * s, '#1a1016', m.col);
    }
    for (const h of this.herds?.markers?.() ?? []) { const [x, y] = pin(h.x, h.z); dot(x, y, 4.5 * s, '#4a1410', h.fresh ? '#ff6a4a' : 'rgba(255,106,74,.5)'); }   // v3.0.1 herds
    for (const b of this.bosses?.markers?.() ?? []) { if (b.dead) continue; const [x, y] = pin(b.x, b.z); dot(x, y, 5 * s, '#2b1236', b.hunting ? '#ff5a3c' : '#c9a0ff'); g.fillStyle = '#efe7d6'; g.beginPath(); g.arc(x, y - 0.6 * s, 2.6 * s, 0, 6.283); g.fill(); }
    for (const v of this.vehicle?.list ?? []) { if (v.driving) continue; const [x, y, e] = pin(v.pos.x, v.pos.z); if (!e) { g.fillStyle = v.cfg?.siren ? '#e8e8e4' : COL.truck; g.fillRect(x - 1.8 * s, y - 1.8 * s, 3.6 * s, 3.6 * s); } }
    for (const m of this.contracts?.mapPins?.() ?? []) {   // v2.4: contacts (in range) and contract diamonds (pinned to the rim)
      if (m.kind === 'board') continue;
      const [x, y, e] = pin(m.x, m.z);
      if (m.kind === 'npc') { if (!e) dot(x, y, 3.4 * s, m.ready ? '#78c98a' : m.color, 'rgba(0,0,0,.75)'); continue; }
      g.save(); g.translate(x, y); g.rotate(Math.PI / 4); g.fillStyle = m.ready ? '#78c98a' : m.color; g.strokeStyle = 'rgba(0,0,0,.75)'; g.lineWidth = 1 * s;
      g.fillRect(-3.2 * s, -3.2 * s, 6.4 * s, 6.4 * s); g.strokeRect(-3.2 * s, -3.2 * s, 6.4 * s, 6.4 * s); g.restore();
    }
    if (this.waypoint) { const [x, y] = pin(this.waypoint.x, this.waypoint.z); dot(x, y, 4 * s, 'rgba(95,211,255,.25)', COL.way); }
    // you, in the middle, and a north tick
    g.save(); g.translate(S / 2, S / 2); g.rotate(-this.controller.yaw);
    g.beginPath(); g.moveTo(0, -7 * s); g.lineTo(5 * s, 6 * s); g.lineTo(0, 3 * s); g.lineTo(-5 * s, 6 * s); g.closePath();
    g.fillStyle = COL.player; g.fill(); g.strokeStyle = '#000'; g.lineWidth = 1.2 * s; g.stroke(); g.restore();
    g.fillStyle = 'rgba(233,225,210,.8)'; g.font = `700 ${Math.round(10 * s)}px "Segoe UI", sans-serif`; g.textAlign = 'center'; g.fillText('N', S / 2, 12 * s); g.textAlign = 'left';
  }

  // ------------------------------------------------------------------ save / load
  /** v2.5: discovery / lore pins. pins: [{ id, x, z, title, sector?, r? (discover radius, m), reveal? (show '?' before found) }] */
  setLorePins(pins = []) {
    this.lore.pins = pins.filter((p) => p && p.id && Number.isFinite(p.x) && Number.isFinite(p.z));
    for (const p of this.lore.pins) if (p.found) this.lore.found.add(p.id);
    if (this.loreBtn) this.loreBtn.hidden = !this.lore.pins.length;
    if (this.isOpen) this.#draw();
  }
  addLorePin(p) { this.setLorePins([...this.lore.pins.filter((q) => q.id !== p.id), p]); }
  /** mark a pin found (by walking up to it, or from a note / radio log); returns true the first time */
  discoverLore(id, { silent = false } = {}) {
    if (this.lore.found.has(id)) return false;
    this.lore.found.add(id); const p = this.lore.pins.find((q) => q.id === id);
    if (p && !silent) {
      this.hud.toast?.(`Discovered: ${p.title}${p.sector ? ` · ${p.sector}` : ''}`);
      if (p.note) this.hud.subtitle?.(`Field note · ${p.sector ?? 'Lore'}`, p.note, 9);   // v2.6: County Grid Sector 7 story beats
    }
    this.onLore?.(id);   // v2.6: save moment
    if (this.isOpen) this.#draw();
    return true;
  }
  setLoreLayer(on) { this.lore.show = !!on; if (this.loreBtn) this.loreBtn.textContent = `Lore: ${on ? 'on' : 'off'}`; if (this.isOpen) this.#draw(); }
  /** save: only what differs from a fresh game (found ids, the layer switched off) – null when nothing has happened */
  loreState() { const f = [...this.lore.found]; return f.length || !this.lore.show ? { found: f, show: this.lore.show } : null; }
  restoreLore(d) { if (!d) return; for (const id of d.found ?? []) if (typeof id === 'string') this.lore.found.add(id); this.setLoreLayer(d.show !== false); }

  serialize() { return this.waypoint ? { x: this.waypoint.x, z: this.waypoint.z } : null; }
  restore(d) { if (d && Number.isFinite(d.x)) this.setWaypoint(d, { silent: true }); }
}

/**
 * v2.5c: compass label placement (pure – tested). labels: [{x, text, dist, col, prio}] → [{cx, row, str, size, col, w}].
 * Two rows (0 above the strip, 1 below), ~0.58·size px per character; a label that fits nowhere with its distance tries
 * without it, and is skipped if it still collides (its arrow stays).
 */
export function compassLayout(labels, W = 680, size = 13) {
  const cw = size * 0.6, pad = 6, out = [], rows = [[], []];
  const fits = (row, a, b) => rows[row].every(([l, r]) => b + pad <= l || a >= r + pad);
  for (const L of [...labels].sort((a, b) => a.prio - b.prio || a.dist - b.dist)) {
    let done = false;
    for (const str of [`${L.text} ${Math.round(L.dist)} m`, L.text]) {
      const w = str.length * cw;
      for (const off of [0, 0.6, -0.6, 1.2, -1.2]) {   // slide up to ~1 label width off the arrow before giving up on a row
        const cx = Math.min(W - w / 2 - 2, Math.max(w / 2 + 2, L.x + off * w)), a = cx - w / 2, b = cx + w / 2;
        const row = fits(0, a, b) ? 0 : fits(1, a, b) ? 1 : -1;
        if (row < 0) continue;
        rows[row].push([a, b]); out.push({ cx, row, str, size, col: L.col, w }); done = true; break;
      }
      if (done) break;
    }
  }
  return out;
}
