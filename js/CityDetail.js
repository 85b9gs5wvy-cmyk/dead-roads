// CityDetail.js – v3.1.3 (Phase D: city variety, Random worlds only). The new city had buildings and streets on ~38 % of
// its ground and bare grass on the rest. This fills it in:
//   • rooftops   – AC units, vents, the odd water tank and antenna on every flat roof (heights measured from the models)
//   • shopfronts – a striped awning over the door and a name sign (the building's own name) on storefronts, corner
//                  stores, the clinic; awnings on the diners too
//   • open ground – the largest empty rectangles become, in size order: a park (paths, trees, benches, a dry fountain),
//                  a construction site (chain-link, slab, steel columns, scaffold, cones, a tower crane on the skyline),
//                  a plaza (paving, fountain, benches, planters, dead lamp posts) and overgrown lots (weeds, rubble,
//                  wrecks, sagging chain-link)
// Rendering reuses Roadside's builder: each area is ONE merged mesh (culled by distance); rooftops + awnings are merged per
// city quarter (4 meshes); all signs are one mesh on one name atlas. Street clutter inside a new area is removed from the
// plan before CityScatter builds. Pure planning (planCityDetail) – the builder is Roadside + citySigns below.
import * as THREE from 'three';
import * as CITY from './CityLayout.js';
import { rng } from './ProceduralTextures.js';

/** flat-roof heights (local y of the roof surface), measured from the GLBs' upward triangles; towers / pitched roofs: none */
export const ROOF = { storefront: 9.7, apartment_2story: 7.1, corner_store: 4.1, clinic_interior: 3.8, diner_cafe: 3.8, hardware_store: 4.4 };
const SIGNED = new Set(['storefront', 'corner_store', 'clinic_interior']), AWNED = new Set(['storefront', 'corner_store', 'diner_cafe', 'clinic_interior']);
const STRIPES = [[0.62, 0.16, 0.14], [0.16, 0.36, 0.24], [0.18, 0.28, 0.5], [0.55, 0.45, 0.18], [0.4, 0.4, 0.42]];

export function planCityDetail(plan, { seed = plan?.seed ?? 1 } = {}) {
  const out = { places: [], signs: [], removed: 0 };
  if (!plan?.city) return out;
  const R = rng(((seed * 3266489917) >>> 0) || 13), C = plan.city.rect, RS = 5.6;
  const lots = [...new Map([...(plan.lots ?? []), ...(plan.infill ?? [])].map((l) => [l.id, l])).values()];
  const W = (L, lx, lz) => { const c = Math.cos(L.ry), s = Math.sin(L.ry); return [L.x + c * lx + s * lz, L.z - s * lx + c * lz]; };

  // 1) rooftops + awnings, grouped per city quarter (one mesh each)
  const cx = (C.x0 + C.x1) / 2, cz = (C.z0 + C.z1) / 2, quarters = [0, 1, 2, 3].map((q) => ({ type: 'roofs', x: q % 2 ? (cx + C.x1) / 2 : (C.x0 + cx) / 2, z: q < 2 ? (C.z0 + cz) / 2 : (cz + C.z1) / 2, ry: 0, parts: [], cols: [], crates: [] }));
  const quarterOf = (x, z) => quarters[(x > cx ? 1 : 0) + (z > cz ? 2 : 0)];
  for (const L of lots) {
    const F = CITY.FOOT[L.model]; if (!F) continue;
    const roof = ROOF[L.model], Q = quarterOf(L.x, L.z), put = (k, lx, lz, o = {}) => { const [x, z] = W(L, lx, lz); Q.parts.push([k, x - Q.x, o.y ?? 0, z - Q.z, (o.ry ?? 0) + L.ry, o.sx ?? 1, o.sy ?? 1, o.sz ?? 1, o.c ?? null, o.rx ?? 0, 0]); };
    if (roof != null) {
      const w = F.x1 - F.x0, d = F.z1 - F.z0, n = Math.min(5, 1 + Math.floor(w * d / 70));
      for (let i = 0; i < n; i++) put('ac', F.x0 + 1.8 + R() * (w - 3.6), F.z0 + 1.8 + R() * (d - 3.6), { y: roof, ry: R() < 0.5 ? 0 : Math.PI / 2 });
      for (let i = 0, m = 1 + Math.floor(R() * 3); i < m; i++) put('vent', F.x0 + 1 + R() * (w - 2), F.z0 + 1 + R() * (d - 2), { y: roof });
      if (L.model === 'storefront' && R() < 0.35) put('tank', F.x0 + 3, F.z0 + 3, { y: roof });
      if (R() < 0.3) put('antenna', F.x1 - 1.2, F.z0 + 1.2, { y: roof, ry: R() * 6 });
    }
    if (AWNED.has(L.model)) {   // over the door, 2.7 m up, 1.6 m deep
      const dx = CITY.DOOR_X[L.model] ?? 0, wd = L.model === 'storefront' ? Math.min(6, F.x1 - F.x0 - 1) : 3.6;
      put('awning', dx, F.z1 + 0.8, { y: 2.75, sx: wd, sz: 1.6, c: STRIPES[Math.floor(R() * STRIPES.length)] });
    }
    if (SIGNED.has(L.model) && L.name) {
      const sy = Math.min((roof ?? 4) - 0.9, L.model === 'storefront' ? 4.6 : 3.4), sw = Math.min(7, F.x1 - F.x0 - 1.5);
      const [x, z] = W(L, 0, F.z1 + 0.06); out.signs.push({ x, z, y: sy, ry: L.ry, w: sw, h: 0.95, text: L.name.toUpperCase().replace(/^THE /, ''), hue: R() });
    }
  }
  out.places.push(...quarters.filter((q) => q.parts.length));

  // 2) the empty ground: a 4 m grid of free cells → the largest empty rectangles
  const st = 4, nx = Math.floor((C.x1 - C.x0) / st), nz = Math.floor((C.z1 - C.z0) / st), free = new Uint8Array(nx * nz);
  const streets = plan.roads.filter((r) => r.city || r.id === 'nc_link' || /^nc_s_/.test(r.id));
  const segD = (a, b, x, z) => { const dx = b[0] - a[0], dz = b[1] - a[1], L2 = dx * dx + dz * dz || 1, t = Math.max(0, Math.min(1, ((x - a[0]) * dx + (z - a[1]) * dz) / L2)); return Math.hypot(x - a[0] - dx * t, z - a[1] - dz * t); };
  const story = (plan.scatter ?? []).filter((o) => o.story);
  for (let j = 0; j < nz; j++) for (let i = 0; i < nx; i++) {
    const x = C.x0 + (i + 0.5) * st, z = C.z0 + (j + 0.5) * st;
    if (x < C.x0 + 6 || x > C.x1 - 6 || z < C.z0 + 6 || z > C.z1 - 6) continue;
    if (plan.rects.some((r) => x > r.x0 - 3 && x < r.x1 + 3 && z > r.z0 - 3 && z < r.z1 + 3)) continue;
    if (plan.station && x > plan.station.rect.x0 - 4 && x < plan.station.rect.x1 + 4 && z > plan.station.rect.z0 - 4 && z < plan.station.rect.z1 + 4) continue;
    let d = Infinity; for (const r of streets) for (let k = 1; k < r.pts.length; k++) d = Math.min(d, segD(r.pts[k - 1], r.pts[k], x, z)); if (d < RS + 2.8) continue;
    if ((plan.paving?.lots ?? []).some((L) => Math.hypot(L.x - x, L.z - z) < Math.hypot(L.w, L.d) / 2 + 3)) continue;
    if ((plan.doorPaths ?? []).some(([a, b]) => segDist2(a, b, x, z) < 3)) continue;
    if (story.some((o) => Math.hypot(o.x - x, o.z - z) < 7)) continue;
    free[j * nx + i] = 1;
  }
  const rects = [];
  for (let pass = 0; pass < 8; pass++) {
    const r = maxRect(free, nx, nz, 6); if (!r) break;
    // cap: 16 × 16 cells (64 m) – a huge open block is split into several areas over the passes
    r.w = Math.min(r.w, 16); r.h = Math.min(r.h, 16);
    for (let j = r.j - 1; j <= r.j + r.h; j++) for (let i = r.i - 1; i <= r.i + r.w; i++) if (i >= 0 && j >= 0 && i < nx && j < nz) free[j * nx + i] = 0;
    rects.push({ x0: C.x0 + r.i * st, z0: C.z0 + r.j * st, x1: C.x0 + (r.i + r.w) * st, z1: C.z0 + (r.j + r.h) * st });
  }
  const types = ['park', 'construction', 'plaza', 'overgrown', 'overgrown', 'construction', 'overgrown', 'overgrown'];
  rects.forEach((A, k) => {
    const P = { type: types[k], x: (A.x0 + A.x1) / 2, z: (A.z0 + A.z1) / 2, ry: 0, R: Math.hypot(A.x1 - A.x0, A.z1 - A.z0) / 2, parts: [], cols: [], crates: [], hw: (A.x1 - A.x0) / 2, hd: (A.z1 - A.z0) / 2 };
    P.name = { park: `${plan.name ?? 'Harlow'} Commons`, plaza: 'Founders Plaza', construction: 'Construction site', overgrown: null }[P.type];
    areaLayout(P, R, k === 1);   // the first construction site gets the tower crane
    out.places.push(P);
    // street clutter inside the area goes (CityScatter builds after this)
    const before = plan.scatter.length;
    for (let i = plan.scatter.length - 1; i >= 0; i--) { const o = plan.scatter[i]; if (!o.story && o.x > A.x0 - 1 && o.x < A.x1 + 1 && o.z > A.z0 - 1 && o.z < A.z1 + 1) plan.scatter.splice(i, 1); }
    out.removed += before - plan.scatter.length;
  });
  return out;
}
function segDist2(a, b, x, z) { const dx = b[0] - a[0], dz = b[1] - a[1], L2 = dx * dx + dz * dz || 1, t = Math.max(0, Math.min(1, ((x - a[0]) * dx + (z - a[1]) * dz) / L2)); return Math.hypot(x - a[0] - dx * t, z - a[1] - dz * t); }

/** largest all-ones rectangle (both sides ≥ min cells) in a binary grid – histogram + stack per row */
function maxRect(g, nx, nz, min) {
  const h = new Int32Array(nx); let best = null;
  for (let j = 0; j < nz; j++) {
    for (let i = 0; i < nx; i++) h[i] = g[j * nx + i] ? h[i] + 1 : 0;
    const stack = [];
    for (let i = 0; i <= nx; i++) {
      const cur = i < nx ? h[i] : 0; let start = i;
      while (stack.length && stack[stack.length - 1][1] >= cur) {
        const [si, sh] = stack.pop(), w = i - si;
        const hh = Math.min(sh, 16), ww = Math.min(w, 16);
        if (hh >= min && ww >= min && (!best || hh * ww > best.w * best.h)) best = { i: si, j: j - sh + 1, w: ww, h: hh };
        start = si;
      }
      stack.push([start, cur]);
    }
  }
  return best;
}

/** one area's parts (local = world offset from its centre, ry 0) */
function areaLayout(P, R, crane) {
  const part = (k, lx, lz, o = {}) => P.parts.push([k, lx, o.y ?? 0, lz, o.ry ?? 0, o.sx ?? 1, o.sy ?? 1, o.sz ?? 1, o.c ?? null, o.rx ?? 0, o.rz ?? 0]);
  const col = (lx, lz, w, h, d, ry = 0) => P.cols.push({ lx, lz, w, h, d, ry });
  const { hw, hd } = P, leaf = () => [0.24 + R() * 0.14, 0.36 + R() * 0.14, 0.16 + R() * 0.06], weed = () => [0.42 + R() * 0.2, 0.42 + R() * 0.14, 0.22 + R() * 0.06];
  const fence = (kind, gapAt = null, holes = 0) => {   // panels round the rectangle (3 m each), a gap where the gate is, random holes
    const run = (x0, z0, x1, z1, ry) => { const L = Math.hypot(x1 - x0, z1 - z0); for (let t = 1.5; t < L; t += 3) { const x = x0 + (x1 - x0) * t / L, z = z0 + (z1 - z0) * t / L; if (gapAt && Math.hypot(x - gapAt[0], z - gapAt[1]) < 3.5) continue; if (R() < holes) continue; part(kind, x, z, { ry, rz: kind === 'chainlink' && R() < 0.15 ? 0.25 : 0 }); } };
    run(-hw, -hd, hw, -hd, Math.PI / 2); run(-hw, hd, hw, hd, Math.PI / 2); run(-hw, -hd, -hw, hd, 0); run(hw, -hd, hw, hd, 0);
  };
  if (P.type === 'park') {
    part('pad', 0, 0, { sx: 3, sz: hd * 2 - 2, c: [0.5, 0.47, 0.4] }); part('pad', 0, 0, { sx: hw * 2 - 2, sz: 3, c: [0.5, 0.47, 0.4] });
    for (let x = -hw + 3; x <= hw - 3; x += 7) for (const z of [-hd + 3, hd - 3]) if (Math.abs(x) > 4) { part('tree', x, z, { ry: R() * 6, s: 1, c: leaf() }); col(x, z, 0.5, 3, 0.5); }
    for (let z = -hd + 10; z <= hd - 10; z += 7) for (const x of [-hw + 3, hw - 3]) if (Math.abs(z) > 4) { part('tree', x, z, { ry: R() * 6, c: leaf() }); col(x, z, 0.5, 3, 0.5); }
    for (let i = 0, n = Math.floor(hw * hd / 90); i < n; i++) { const x = (R() - 0.5) * (hw * 2 - 12), z = (R() - 0.5) * (hd * 2 - 12); if (Math.abs(x) > 4 && Math.abs(z) > 4) { part('tree', x, z, { ry: R() * 6, c: leaf() }); col(x, z, 0.5, 3, 0.5); } }
    if (hw > 14 && hd > 14) { part('fountain', 0, 0); col(0, 0, 6.6, 0.7, 6.6); }
    for (const [x, z, ry] of [[3, 9, Math.PI / 2], [-3, -9, -Math.PI / 2], [9, -3, 0], [-9, 3, Math.PI], [3, -16, Math.PI / 2], [-3, 16, -Math.PI / 2]]) if (Math.abs(x) < hw - 4 && Math.abs(z) < hd - 4) { part('bench', x, z, { ry }); col(x, z, 1.8, 0.9, 0.6, ry); }
    for (const [x, z] of [[3.2, 3.2], [-3.2, -3.2], [3.2, -hd + 4], [-3.2, hd - 4]]) part('lamppost', x, z);
    for (let i = 0; i < 10; i++) part('weeds', (R() - 0.5) * hw * 1.8, (R() - 0.5) * hd * 1.8, { ry: R() * 6, c: weed() });
  } else if (P.type === 'plaza') {
    part('pad', 0, 0, { sx: hw * 2 - 1, sz: hd * 2 - 1, c: [0.56, 0.53, 0.48] });
    part('fountain', 0, 0); col(0, 0, 6.6, 0.7, 6.6);
    for (let a = 0; a < 8; a++) { const t = a / 8 * Math.PI * 2, x = Math.cos(t) * 7, z = Math.sin(t) * 7; part('bench', x, z, { ry: Math.PI / 2 - t }); col(x, z, 1.8, 0.9, 0.6, Math.PI / 2 - t); }
    for (let x = -hw + 4; x <= hw - 4; x += 8) for (const z of [-hd + 4, hd - 4]) { part('planter', x, z); col(x, z, 1.4, 0.6, 1.4); }
    for (const [x, z] of [[-hw + 2, -hd + 2], [hw - 2, -hd + 2], [-hw + 2, hd - 2], [hw - 2, hd - 2]]) part('lamppost', x, z);
    for (let i = 0; i < 3; i++) part('rubble', (R() - 0.5) * hw, (R() - 0.5) * hd, { ry: R() * 6 });
    part('wreck', hw * 0.5, -hd * 0.4, { ry: R() * 6, c: [0.4, 0.25, 0.15] }); col(hw * 0.5, -hd * 0.4, 1.9, 1.5, 4.2);
  } else if (P.type === 'construction') {
    fence('chainlink', [0, hd]);
    part('slab', 0, -2, { sx: hw * 1.4, sz: hd * 1.2, sy: 1 });
    const nxc = Math.max(2, Math.floor(hw * 1.2 / 6)), nzc = Math.max(2, Math.floor(hd * 1.0 / 6)), H = 3 + Math.floor(R() * 3) * 3.2;
    for (let i = 0; i <= nxc; i++) for (let j = 0; j <= nzc; j++) {
      const x = -hw * 0.6 + i * (hw * 1.2 / nxc), z = -2 - hd * 0.5 + j * (hd * 1.0 / nzc), h = R() < 0.25 ? H * 0.5 : H;
      part('column', x, z, { y: 0.3, sy: h }); col(x, z, 0.4, h, 0.4);
      if (i < nxc && h === H && R() < 0.7) part('beam', x + hw * 0.6 / nxc, z, { y: 0.3 + H - 0.4, ry: Math.PI / 2, sz: hw * 1.2 / nxc });
    }
    part('scaffold', -hw * 0.6 - 1.5, -2, {}); col(-hw * 0.6 - 1.5, -2, 1.6, 6, 4.2);
    for (let i = 0; i < 5; i++) part('beam', hw * 0.55, -hd * 0.7 + i * 0.45, { y: 0.2 * (i % 3), ry: Math.PI / 2, sz: 8 });
    col(hw * 0.55, -hd * 0.6, 8, 0.8, 2.4, Math.PI / 2);
    for (let i = 0; i < 8; i++) part('cone', -hw + 2 + i * 1.6, hd - 2.5);
    part('portapotty', hw - 2.5, hd - 3); part('portapotty', hw - 4, hd - 3); col(hw - 3.2, hd - 3, 3, 2.3, 1.4);
    part('dumpster', -hw + 3, hd - 4, { ry: 0.1 }); col(-hw + 3, hd - 4, 1.8, 1.2, 1);
    if (crane) { part('crane', hw - 5, -hd + 5, { ry: Math.PI * 0.8 }); col(hw - 5, -hd + 5, 3, 34, 3); }
    P.crates.push({ lx: hw - 6, lz: hd - 6, ry: 0.3, opts: { bias: 'materials', label: 'the site office' } });
  } else {   // overgrown lot
    fence('chainlink', null, 0.35);
    for (let i = 0, n = Math.floor(hw * hd / 14); i < n; i++) part('weeds', (R() - 0.5) * (hw * 2 - 2), (R() - 0.5) * (hd * 2 - 2), { ry: R() * 6, s: 1, sx: 0.8 + R() * 0.8, sy: 0.7 + R() * 0.9, sz: 0.8 + R() * 0.8, c: weed() });
    for (let i = 0, n = 2 + Math.floor(R() * 4); i < n; i++) { const x = (R() - 0.5) * hw * 1.4, z = (R() - 0.5) * hd * 1.4; part('rubble', x, z, { ry: R() * 6, sx: 1 + R(), sz: 1 + R() }); col(x, z, 2.4, 0.6, 2); }
    if (R() < 0.7) { const x = (R() - 0.5) * hw, z = (R() - 0.5) * hd; part('wreck', x, z, { ry: R() * 6, c: [0.35 + R() * 0.2, 0.2, 0.12] }); col(x, z, 1.9, 1.5, 4.2); }
    if (R() < 0.6) part('mattress', (R() - 0.5) * hw, (R() - 0.5) * hd, { ry: R() * 6, rz: 0.05 });
    part('tires', (R() - 0.5) * hw, (R() - 0.5) * hd);
    if (R() < 0.5) part('tree', (R() - 0.5) * hw, (R() - 0.5) * hd, { ry: R() * 6, c: [0.3, 0.3, 0.2] });
  }
}

/** all shop signs as ONE mesh on one name atlas (16 names per 1024² texture, one row each) */
export function citySigns(scene, signs, heightAt = () => 0) {
  if (!signs?.length || typeof document === 'undefined') return null;
  const rows = 16, list = signs.slice(0, rows);
  const cv = document.createElement('canvas'); cv.width = 1024; cv.height = 1024; const g = cv.getContext?.('2d'); if (!g) return null;
  list.forEach((S, i) => {
    const y = i * 64, bg = `hsl(${Math.floor(S.hue * 360)}, 35%, 22%)`, fg = S.hue > 0.5 ? '#f1e6c8' : '#f3f0e8';
    g.fillStyle = bg; g.fillRect(0, y, 1024, 64); g.fillStyle = fg; g.textAlign = 'center'; g.textBaseline = 'middle';
    g.font = `900 ${Math.min(46, Math.floor(1500 / Math.max(6, S.text.length)))}px Impact, "Arial Black", sans-serif`; g.fillText(S.text, 512, y + 34);
    g.globalAlpha = 0.3; g.fillStyle = '#1a1714'; for (let k = 0; k < 40; k++) g.fillRect(Math.random() * 1024, y + Math.random() * 64, 3 + Math.random() * 30, 1 + Math.random() * 4); g.globalAlpha = 1;   // grime
    if (Math.random() < 0.3) { g.fillStyle = 'rgba(0,0,0,0.55)'; g.fillRect(200 + Math.random() * 500, y, 60 + Math.random() * 120, 64); }   // a dead / broken section
  });
  const pos = [], uv = [], idx = [];
  list.forEach((S, i) => {
    const c = Math.cos(S.ry), s = Math.sin(S.ry), y0 = heightAt(S.x, S.z) + S.y, v0 = 1 - (i + 1) / rows, v1 = 1 - i / rows, b = pos.length / 3;
    for (const [u, v, lx, ly] of [[0, v0, -S.w / 2, -S.h / 2], [1, v0, S.w / 2, -S.h / 2], [1, v1, S.w / 2, S.h / 2], [0, v1, -S.w / 2, S.h / 2]]) { pos.push(S.x + c * lx, y0 + ly, S.z - s * lx); uv.push(u, v); }
    idx.push(b, b + 1, b + 2, b, b + 2, b + 3);
  });
  const geo = new THREE.BufferGeometry(); geo.setAttribute('position', new THREE.Float32BufferAttribute(pos, 3)); geo.setAttribute('uv', new THREE.Float32BufferAttribute(uv, 2)); geo.setIndex(idx); geo.computeVertexNormals();
  const tex = new THREE.CanvasTexture(cv); tex.colorSpace = THREE.SRGBColorSpace; tex.anisotropy = 4;
  const mesh = new THREE.Mesh(geo, new THREE.MeshStandardMaterial({ map: tex, roughness: 0.8, polygonOffset: true, polygonOffsetFactor: -2 }));
  mesh.name = 'CityShopSigns_NoCol'; scene.add(mesh); return mesh;
}
