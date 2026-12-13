// ProceduralTextures.js
// High-res, tileable PBR texture sets generated at runtime on <canvas>:
//   { map (sRGB albedo), roughnessMap, bumpMap }  – no flat plastic colours anywhere.
import * as THREE from 'three';

// -------------------------------------------------------------------------------------
// Noise
// -------------------------------------------------------------------------------------
function mulberry32(seed) {
  let a = seed >>> 0;
  return () => {
    a = (a + 0x6D2B79F5) >>> 0;
    let t = Math.imul(a ^ (a >>> 15), 1 | a);
    t = (t + Math.imul(t ^ (t >>> 7), 61 | t)) ^ t;
    return ((t ^ (t >>> 14)) >>> 0) / 4294967296;
  };
}
export const rng = mulberry32;

const smooth = (t) => t * t * (3 - 2 * t);
export const smoothstep = (e0, e1, x) => { const t = Math.min(1, Math.max(0, (x - e0) / (e1 - e0))); return t * t * (3 - 2 * t); };
const lerp = (a, b, t) => a + (b - a) * t;
const clamp01 = (x) => (x < 0 ? 0 : x > 1 ? 1 : x);

/** Tileable fBm field (w*h Float32Array in 0..1). fx/fy = base lattice cells across the tile. */
export function fbmField(w, h, { fx = 4, fy = fx, octaves = 5, persistence = 0.5, seed = 1 } = {}) {
  const out = new Float32Array(w * h);
  const rand = mulberry32(seed * 9973 + 17);
  let amp = 1, norm = 0;
  const x0 = new Int32Array(w), x1 = new Int32Array(w), sx = new Float32Array(w);
  for (let o = 0; o < octaves; o++) {
    const px = Math.min(w, Math.max(1, Math.round(fx * 2 ** o)));
    const py = Math.min(h, Math.max(1, Math.round(fy * 2 ** o)));
    const grid = new Float32Array(px * py);
    for (let i = 0; i < grid.length; i++) grid[i] = rand();
    for (let x = 0; x < w; x++) {
      const t = (x * px) / w, i0 = Math.floor(t);
      x0[x] = i0 % px; x1[x] = (i0 + 1) % px; sx[x] = smooth(t - i0);
    }
    for (let y = 0; y < h; y++) {
      const t = (y * py) / h, j0 = Math.floor(t), sy = smooth(t - j0);
      const r0 = (j0 % py) * px, r1 = ((j0 + 1) % py) * px;
      const row = y * w;
      for (let x = 0; x < w; x++) {
        const a = grid[r0 + x0[x]], b = grid[r0 + x1[x]];
        const c = grid[r1 + x0[x]], d = grid[r1 + x1[x]];
        const top = a + (b - a) * sx[x], bot = c + (d - c) * sx[x];
        out[row + x] += amp * (top + (bot - top) * sy);
      }
    }
    norm += amp; amp *= persistence;
  }
  for (let i = 0; i < out.length; i++) out[i] /= norm;
  return out;
}

// Non-tiling 2D value noise for terrain / scattering (world-space, infinite).
function hash2(ix, iy, seed) {
  let h = Math.imul(ix, 374761393) + Math.imul(iy, 668265263) + Math.imul(seed, 1442695041);
  h = Math.imul(h ^ (h >>> 13), 1274126177);
  return ((h ^ (h >>> 16)) >>> 0) / 4294967296;
}
export function noise2D(x, y, seed = 0) {
  const ix = Math.floor(x), iy = Math.floor(y);
  const fx = smooth(x - ix), fy = smooth(y - iy);
  const a = hash2(ix, iy, seed), b = hash2(ix + 1, iy, seed);
  const c = hash2(ix, iy + 1, seed), d = hash2(ix + 1, iy + 1, seed);
  return lerp(lerp(a, b, fx), lerp(c, d, fx), fy);
}
export function fbm2D(x, y, octaves = 5, seed = 0) {
  let s = 0, a = 1, n = 0, f = 1;
  for (let o = 0; o < octaves; o++) { s += a * noise2D(x * f, y * f, seed + o * 31); n += a; a *= 0.5; f *= 2.03; }
  return s / n;
}

// -------------------------------------------------------------------------------------
// Canvas helpers
// -------------------------------------------------------------------------------------
function canvas(w, h) {
  const c = document.createElement('canvas'); c.width = w; c.height = h;
  return { c, ctx: c.getContext('2d', { willReadFrequently: true }) };
}

/** Draw a path 9x (wrapped) so strokes crossing the tile edge stay seamless. */
function wrapped(ctx, w, h, draw) {
  for (const ox of [-w, 0, w]) for (const oy of [-h, 0, h]) { ctx.save(); ctx.translate(ox, oy); draw(ctx); ctx.restore(); }
}

/** Like wrapped() but only repeats near the tile border (fast path for thousands of small strokes). */
function wrappedAt(ctx, w, h, x, y, m, draw) {
  for (const ox of [-w, 0, w]) {
    if (x + ox < -m || x + ox > w + m) continue;
    for (const oy of [-h, 0, h]) {
      if (y + oy < -m || y + oy > h + m) continue;
      ctx.save(); ctx.translate(ox, oy); draw(ctx); ctx.restore();
    }
  }
}

function maskCanvas(w, h, draw) {
  const { c, ctx } = canvas(w, h);
  ctx.fillStyle = '#000'; ctx.fillRect(0, 0, w, h);
  ctx.strokeStyle = '#fff'; ctx.fillStyle = '#fff'; ctx.lineCap = 'round'; ctx.lineJoin = 'round';
  draw(ctx);
  const d = ctx.getImageData(0, 0, w, h).data;
  const m = new Float32Array(w * h);
  for (let i = 0; i < m.length; i++) m[i] = d[i * 4] / 255;
  return m;
}

function crackPath(ctx, r, x, y, angle, len, steps, wobble) {
  ctx.beginPath(); ctx.moveTo(x, y);
  for (let s = 0; s < steps; s++) {
    angle += (r() - 0.5) * wobble;
    x += Math.cos(angle) * len / steps; y += Math.sin(angle) * len / steps;
    ctx.lineTo(x, y);
  }
  ctx.stroke();
  return [x, y, angle];
}

function toTextures({ color, rough, bump, w, h }, { repeat = [1, 1], anisotropy = 8 } = {}) {
  const mk = (fill, srgb) => {
    const { c, ctx } = canvas(w, h);
    const img = ctx.createImageData(w, h); fill(img.data); ctx.putImageData(img, 0, 0);
    const t = new THREE.CanvasTexture(c);
    t.wrapS = t.wrapT = THREE.RepeatWrapping; t.repeat.set(repeat[0], repeat[1]);
    t.anisotropy = anisotropy; t.colorSpace = srgb ? THREE.SRGBColorSpace : THREE.NoColorSpace;
    t.generateMipmaps = true; t.minFilter = THREE.LinearMipmapLinearFilter;
    return t;
  };
  const map = mk((d) => { for (let i = 0, j = 0; i < w * h; i++, j += 4) { d[j] = color[i * 3] * 255; d[j + 1] = color[i * 3 + 1] * 255; d[j + 2] = color[i * 3 + 2] * 255; d[j + 3] = 255; } }, true);
  const roughnessMap = mk((d) => { for (let i = 0, j = 0; i < w * h; i++, j += 4) { const v = clamp01(rough[i]) * 255; d[j] = d[j + 1] = d[j + 2] = v; d[j + 3] = 255; } }, false);
  const bumpMap = mk((d) => { for (let i = 0, j = 0; i < w * h; i++, j += 4) { const v = clamp01(bump[i]) * 255; d[j] = d[j + 1] = d[j + 2] = v; d[j + 3] = 255; } }, false);
  return { map, roughnessMap, bumpMap };
}

// -------------------------------------------------------------------------------------
// ASPHALT – 7.2 m wide road tile (u = across the road, v = along it)
// cracked, tar-sealed, patched, oil-stained, with worn lane paint and crumbling edges
// -------------------------------------------------------------------------------------
export function asphalt(size = 1024, seed = 7, opts = {}) {
  const w = size, h = size, r = mulberry32(seed);
  const base = fbmField(w, h, { fx: 6, octaves: 6, seed });
  const fine = fbmField(w, h, { fx: 180, octaves: 2, seed: seed + 1 });
  const wearN = fbmField(w, h, { fx: 10, fy: 18, octaves: 5, seed: seed + 2 });
  const stainN = fbmField(w, h, { fx: 3, fy: 5, octaves: 5, seed: seed + 3 });
  const rnd = new Float32Array(w * h); for (let i = 0; i < rnd.length; i++) rnd[i] = r();

  const px = (m) => (m / 7.2) * w; // metres across -> pixels
  const paint = maskCanvas(w, h, (ctx) => {
    // centre dashed line (3 m dash per 7.2 m tile) and solid edge lines
    ctx.fillRect(px(3.6) - px(0.06), h * 0.12, px(0.12), h * 0.42);
    ctx.fillRect(px(0.35), 0, px(0.1), h);
    ctx.fillRect(px(7.2 - 0.45), 0, px(0.1), h);
  });
  const cracks = maskCanvas(w, h, (ctx) => {
    wrapped(ctx, w, h, (c) => {
      const rr = mulberry32(seed + 11);
      c.lineWidth = 1.3;
      // longitudinal cracks along the lane paint / wheel paths
      for (const u of [0.07, 0.52, 0.27, 0.93]) crackPath(c, rr, u * w + (rr() - 0.5) * 20, rr() * h, Math.PI / 2 + (rr() - 0.5) * 0.2, h * (0.3 + rr() * 0.5), 40, 0.35);
      // transverse cracks
      for (let k = 0; k < 3; k++) crackPath(c, rr, 0, rr() * h, (rr() - 0.5) * 0.3, w * (0.5 + rr() * 0.6), 40, 0.4);
      // alligator cracking patch
      const ax = w * 0.2, ay = h * 0.7;
      c.lineWidth = 1.2;
      for (let k = 0; k < 90; k++) { const x = ax + (rr() - 0.5) * w * 0.25, y = ay + (rr() - 0.5) * h * 0.22; crackPath(c, rr, x, y, rr() * 6.28, 18 + rr() * 30, 4, 1.4); }
    });
  });
  const tar = maskCanvas(w, h, (ctx) => {
    wrapped(ctx, w, h, (c) => {
      const rr = mulberry32(seed + 23);
      c.lineWidth = 7;
      for (const u of [0.5, 0.1, 0.83]) crackPath(c, rr, u * w, rr() * h, Math.PI / 2 + (rr() - 0.5) * 0.3, h * (0.5 + rr() * 0.5), 30, 0.5);
      c.lineWidth = 5;
      for (let k = 0; k < 2; k++) crackPath(c, rr, rr() * w * 0.3, rr() * h, (rr() - 0.5) * 0.6, w * 0.7, 30, 0.6);
    });
  });
  const patch = maskCanvas(w, h, (ctx) => {
    const rr = mulberry32(seed + 5);
    for (let k = 0; k < 3; k++) {
      const x = rr() * w * 0.8, y = rr() * h * 0.8, pw = w * (0.08 + rr() * 0.18), ph = h * (0.06 + rr() * 0.2);
      ctx.save(); ctx.translate(x + pw / 2, y + ph / 2); ctx.rotate((rr() - 0.5) * 0.15); ctx.fillRect(-pw / 2, -ph / 2, pw, ph); ctx.restore();
    }
  });
  // pothole
  const hole = maskCanvas(w, h, (ctx) => {
    ctx.beginPath();
    const cx = w * 0.66, cy = h * 0.35, rr = mulberry32(seed + 99);
    for (let a = 0; a <= 6.3; a += 0.3) { const R = w * 0.03 * (0.7 + rr() * 0.6); ctx.lineTo(cx + Math.cos(a) * R * 1.4, cy + Math.sin(a) * R); }
    ctx.fill();
  });

  const color = new Float32Array(w * h * 3), rough = new Float32Array(w * h), bump = new Float32Array(w * h);
  for (let y = 0; y < h; y++) for (let x = 0; x < w; x++) {
    const i = y * w + x, u = x / w;
    let L = 0.16 + 0.10 * base[i] + 0.05 * (fine[i] - 0.5);
    // aggregate speckle
    const sp = rnd[i];
    if (sp > 0.985) L += 0.18; else if (sp < 0.01) L -= 0.06;
    // polished wheel tracks are lighter and smoother
    const track = Math.max(smoothstep(0.09, 0.0, Math.abs(u - 0.26)), smoothstep(0.09, 0.0, Math.abs(u - 0.74)));
    L += 0.03 * track;
    let cr = L * 1.0, cg = L * 0.99, cb = L * 0.96;
    let ro = 0.88 - 0.12 * track + 0.06 * (fine[i] - 0.5);
    let bu = 0.5 + 0.18 * (fine[i] - 0.5) + 0.06 * base[i] + (sp > 0.985 ? 0.08 : 0);
    // oil stains in lane centres
    const st = smoothstep(0.62, 0.78, stainN[i]) * Math.max(smoothstep(0.12, 0.0, Math.abs(u - 0.25)), smoothstep(0.12, 0.0, Math.abs(u - 0.75)));
    cr *= 1 - 0.45 * st; cg *= 1 - 0.45 * st; cb *= 1 - 0.4 * st; ro -= 0.3 * st;
    // repair patches (newer, darker, smoother, raised edge)
    const p = patch[i];
    if (p > 0.5) { cr *= 0.72; cg *= 0.72; cb *= 0.74; ro -= 0.08; bu += 0.04; }
    // worn lane paint
    const pm = paint[i] * smoothstep(0.38, 0.62, wearN[i] + 0.15 * (fine[i] - 0.5));
    if (pm > 0) {
      const yellow = Math.abs(u - 0.5) < 0.05;
      const pc = yellow ? [0.62, 0.48, 0.16] : [0.66, 0.65, 0.6];
      cr = lerp(cr, pc[0], pm * 0.85); cg = lerp(cg, pc[1], pm * 0.85); cb = lerp(cb, pc[2], pm * 0.85);
      ro = lerp(ro, 0.6, pm); bu += 0.05 * pm;
    }
    // tar snakes (glossy, slightly raised)
    const t = tar[i];
    cr = lerp(cr, 0.035, t * 0.9); cg = lerp(cg, 0.035, t * 0.9); cb = lerp(cb, 0.04, t * 0.9);
    ro = lerp(ro, 0.32, t); bu += 0.06 * t;
    // open cracks
    const c = cracks[i] * (1 - t);
    cr = lerp(cr, 0.03, c * 0.75); cg = lerp(cg, 0.03, c * 0.75); cb = lerp(cb, 0.03, c * 0.75); ro = lerp(ro, 1, c); bu -= 0.35 * c;
    // pothole with gravel bottom
    const ho = hole[i];
    if (ho > 0) { const g = 0.11 + 0.14 * fine[i]; cr = lerp(cr, g * 1.05, ho); cg = lerp(cg, g * 0.95, ho); cb = lerp(cb, g * 0.85, ho); bu -= 0.4 * ho; ro = lerp(ro, 0.95, ho); }
    // crumbling edges into dirt
    const edge = Math.max(smoothstep(0.03, 0.0, u), smoothstep(0.97, 1.0, u));
    const crumble = smoothstep(0.35, 0.65, edge + (wearN[i] - 0.5) * 0.8);
    cr = lerp(cr, 0.30 + 0.1 * fine[i], crumble); cg = lerp(cg, 0.25 + 0.08 * fine[i], crumble); cb = lerp(cb, 0.19, crumble);
    ro = lerp(ro, 0.95, crumble); bu -= 0.15 * crumble;
    color[i * 3] = cr; color[i * 3 + 1] = cg; color[i * 3 + 2] = cb; rough[i] = ro; bump[i] = bu;
  }
  return toTextures({ color, rough, bump, w, h }, opts);
}

// -------------------------------------------------------------------------------------
// DIRT / GRAVEL shoulder
// -------------------------------------------------------------------------------------
export function dirt(size = 512, seed = 3, opts = {}) {
  const w = size, h = size, r = mulberry32(seed);
  const n = fbmField(w, h, { fx: 5, octaves: 6, seed });
  const f = fbmField(w, h, { fx: 90, octaves: 2, seed: seed + 1 });
  const wet = fbmField(w, h, { fx: 3, octaves: 4, seed: seed + 2 });
  // pebbles drawn into an rgb + height canvas pair
  const peb = canvas(w, h), pebH = canvas(w, h);
  peb.ctx.clearRect(0, 0, w, h); pebH.ctx.fillStyle = '#000'; pebH.ctx.fillRect(0, 0, w, h);
  for (let k = 0; k < 2200; k++) {
    const x = r() * w, y = r() * h, R = 1 + r() ** 3 * 7, a = r() * Math.PI;
    const g = 90 + r() * 90, tint = r() * 20;
    wrappedAt(peb.ctx, w, h, x, y, 12, (c) => {
      c.save(); c.translate(x, y); c.rotate(a); c.scale(1, 0.7);
      const grd = c.createRadialGradient(-R * 0.3, -R * 0.3, R * 0.1, 0, 0, R);
      grd.addColorStop(0, `rgb(${g + 50},${g + 45 - tint},${g + 35 - tint})`); grd.addColorStop(1, `rgb(${g * 0.55},${g * 0.5},${g * 0.45})`);
      c.fillStyle = grd; c.beginPath(); c.arc(0, 0, R, 0, 6.283); c.fill(); c.restore();
    });
    wrappedAt(pebH.ctx, w, h, x, y, 12, (c) => {
      c.save(); c.translate(x, y); c.rotate(a); c.scale(1, 0.7);
      const grd = c.createRadialGradient(0, 0, 0, 0, 0, R);
      grd.addColorStop(0, '#fff'); grd.addColorStop(1, '#333');
      c.fillStyle = grd; c.beginPath(); c.arc(0, 0, R, 0, 6.283); c.fill(); c.restore();
    });
  }
  const pd = peb.ctx.getImageData(0, 0, w, h).data, ph = pebH.ctx.getImageData(0, 0, w, h).data;
  const color = new Float32Array(w * h * 3), rough = new Float32Array(w * h), bump = new Float32Array(w * h);
  for (let i = 0; i < w * h; i++) {
    const L = 0.75 + 0.5 * n[i] + 0.2 * (f[i] - 0.5);
    const wt = smoothstep(0.55, 0.8, wet[i]);
    let cr = 0.36 * L * (1 - 0.35 * wt), cg = 0.29 * L * (1 - 0.35 * wt), cb = 0.21 * L * (1 - 0.3 * wt);
    const a = pd[i * 4 + 3] / 255;
    cr = lerp(cr, pd[i * 4] / 255, a); cg = lerp(cg, pd[i * 4 + 1] / 255, a); cb = lerp(cb, pd[i * 4 + 2] / 255, a);
    color[i * 3] = cr; color[i * 3 + 1] = cg; color[i * 3 + 2] = cb;
    rough[i] = 0.92 - 0.25 * wt - 0.1 * a;
    bump[i] = 0.35 + 0.15 * n[i] + 0.1 * f[i] + 0.4 * (ph[i * 4] / 255) * a;
  }
  return toTextures({ color, rough, bump, w, h }, opts);
}

// -------------------------------------------------------------------------------------
// GRASS / meadow ground (dry, overgrown, patchy)
// -------------------------------------------------------------------------------------
export function grassGround(size = 1024, seed = 5, opts = {}) {
  const w = size, h = size, r = mulberry32(seed);
  const n = fbmField(w, h, { fx: 4, octaves: 6, seed });
  const soilN = fbmField(w, h, { fx: 8, octaves: 5, seed: seed + 1 });
  const { c, ctx } = canvas(w, h);
  const img = ctx.createImageData(w, h);
  for (let i = 0; i < w * h; i++) {
    const s = smoothstep(0.55, 0.75, soilN[i]);
    const g = 0.7 + 0.5 * n[i];
    img.data[i * 4] = 255 * lerp(0.17 * g, 0.30, s);
    img.data[i * 4 + 1] = 255 * lerp(0.19 * g, 0.24, s);
    img.data[i * 4 + 2] = 255 * lerp(0.08 * g, 0.16, s);
    img.data[i * 4 + 3] = 255;
  }
  ctx.putImageData(img, 0, 0);
  // thousands of blades
  ctx.lineCap = 'round';
  const palette = [[70, 82, 34], [96, 100, 44], [128, 118, 62], [58, 70, 30], [150, 136, 80], [84, 96, 40], [110, 92, 52]];
  for (let k = 0; k < 16000; k++) {
    const x = r() * w, y = r() * h, L = 5 + r() * 16, a = -Math.PI / 2 + (r() - 0.5) * 1.6;
    const p = palette[(r() * palette.length) | 0], v = 0.7 + r() * 0.5;
    ctx.strokeStyle = `rgba(${p[0] * v | 0},${p[1] * v | 0},${p[2] * v | 0},${0.55 + r() * 0.4})`;
    ctx.lineWidth = 0.8 + r() * 1.6;
    wrappedAt(ctx, w, h, x, y, 24, (cc) => { cc.beginPath(); cc.moveTo(x, y); cc.quadraticCurveTo(x + Math.cos(a) * L * 0.5 + 3, y + Math.sin(a) * L * 0.5, x + Math.cos(a) * L, y + Math.sin(a) * L); cc.stroke(); });
  }
  // dead leaves
  for (let k = 0; k < 600; k++) {
    const x = r() * w, y = r() * h, R = 2 + r() * 4;
    ctx.fillStyle = `rgba(${90 + r() * 60 | 0},${50 + r() * 30 | 0},${20 + r() * 15 | 0},0.85)`;
    wrappedAt(ctx, w, h, x, y, 8, (cc) => { cc.beginPath(); cc.ellipse(x, y, R, R * 0.55, r() * 3, 0, 6.283); cc.fill(); });
  }
  const d = ctx.getImageData(0, 0, w, h).data;
  const color = new Float32Array(w * h * 3), rough = new Float32Array(w * h), bump = new Float32Array(w * h);
  for (let i = 0; i < w * h; i++) {
    const R = d[i * 4] / 255, G = d[i * 4 + 1] / 255, B = d[i * 4 + 2] / 255;
    color[i * 3] = R; color[i * 3 + 1] = G; color[i * 3 + 2] = B;
    const lum = 0.3 * R + 0.6 * G + 0.1 * B;
    bump[i] = clamp01(lum * 2.2);
    rough[i] = 0.82 + 0.15 * (1 - lum * 2);
  }
  return toTextures({ color, rough, bump, w, h }, opts);
}

// -------------------------------------------------------------------------------------
// BARK / weathered pole wood (grain runs along v)
// -------------------------------------------------------------------------------------
export function bark(size = 512, seed = 9, { tint = [0.33, 0.29, 0.25], ...opts } = {}) {
  const w = size, h = size;
  const ridges = fbmField(w, h, { fx: 26, fy: 3, octaves: 5, seed });
  const fineV = fbmField(w, h, { fx: 128, fy: 6, octaves: 2, seed: seed + 3 });
  const n = fbmField(w, h, { fx: 6, octaves: 5, seed: seed + 1 });
  const lich = fbmField(w, h, { fx: 5, octaves: 5, seed: seed + 2 });
  const color = new Float32Array(w * h * 3), rough = new Float32Array(w * h), bump = new Float32Array(w * h);
  for (let i = 0; i < w * h; i++) {
    const fiss = smoothstep(0.40, 0.60, ridges[i] + (fineV[i] - 0.5) * 0.35);
    const L = (0.45 + 0.75 * fiss) * (0.8 + 0.4 * n[i]);
    let cr = tint[0] * L, cg = tint[1] * L, cb = tint[2] * L;
    const l = smoothstep(0.62, 0.75, lich[i]) * fiss;
    cr = lerp(cr, 0.42, l * 0.6); cg = lerp(cg, 0.45, l * 0.6); cb = lerp(cb, 0.33, l * 0.6);
    color[i * 3] = cr; color[i * 3 + 1] = cg; color[i * 3 + 2] = cb;
    rough[i] = 0.85 + 0.1 * (1 - fiss);
    bump[i] = 0.2 + 0.7 * fiss + 0.1 * n[i];
  }
  return toTextures({ color, rough, bump, w, h }, opts);
}

// -------------------------------------------------------------------------------------
// Soft sprites (smoke puffs, dust motes)
// -------------------------------------------------------------------------------------
export function smokePuff(size = 128, seed = 4) {
  const n = fbmField(size, size, { fx: 4, octaves: 5, seed });
  const { c, ctx } = canvas(size, size);
  const img = ctx.createImageData(size, size);
  for (let y = 0; y < size; y++) for (let x = 0; x < size; x++) {
    const i = y * size + x, dx = x / size - 0.5, dy = y / size - 0.5;
    const r = Math.sqrt(dx * dx + dy * dy) * 2;
    const a = clamp01((1 - r) * 1.4) * smoothstep(0.25, 0.75, n[i] + 0.3 * (1 - r));
    img.data[i * 4] = img.data[i * 4 + 1] = img.data[i * 4 + 2] = 255; img.data[i * 4 + 3] = a * 255;
  }
  ctx.putImageData(img, 0, 0);
  const t = new THREE.CanvasTexture(c); t.colorSpace = THREE.SRGBColorSpace; return t;
}

export function softDot(size = 64) {
  const { c, ctx } = canvas(size, size);
  const g = ctx.createRadialGradient(size / 2, size / 2, 0, size / 2, size / 2, size / 2);
  g.addColorStop(0, 'rgba(255,255,255,1)'); g.addColorStop(0.4, 'rgba(255,255,255,0.35)'); g.addColorStop(1, 'rgba(255,255,255,0)');
  ctx.fillStyle = g; ctx.fillRect(0, 0, size, size);
  const t = new THREE.CanvasTexture(c); t.colorSpace = THREE.SRGBColorSpace; return t;
}
