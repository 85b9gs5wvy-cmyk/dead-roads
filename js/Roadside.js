// Roadside.js – v3.1.1 (Phase D: roadside places, Random worlds only): the roads lead somewhere.
//   • farmsteads  – a farmhouse and a red barn (real, enterable landmarks: interiors, loot, map pins), a fenced yard with a
//                   gap for the drive, hay bales, a trough, a woodpile, a dead tractor, a mailbox at the road
//   • a church    – a white chapel with a steeple, a graveyard of headstones and crosses behind a low fence
//   • a trailer park – a U of trailers, dead cars, picnic tables, tyres
//   • a junkyard  – a fenced yard of wrecks (some stacked), tyre piles and a shed
//   • a rest stop – on a highway: a paved pull-in, a restroom block, picnic tables, a billboard
//   • billboards  – along the highways and the loop, faded ads (and one spray-painted warning)
// Sites are picked from the world seed along the county roads, clear of everything Landscape.makeFree keeps clear, 380 m+
// apart. Each place's small structures are merged into ONE mesh (one draw call, drawn only within its view distance);
// colliders for the solid bits; a supply crate at each place (ScavengeSystem.addKeyed, saved by key).
import * as THREE from 'three';
import * as CITY from './CityLayout.js';
import { rng } from './ProceduralTextures.js';
import { makeFree } from './Landscape.js';

export const PLACE = { farm: 5, R: { farm: 44, church: 36, trailer: 38, junk: 38, rest: 34 }, gap: 380, boards: 8, far: 260 };
const SURNAMES = ['Hollis', 'Brandt', 'Okafor', 'Lindqvist', 'Mercer', 'Duval', 'Kowalski', 'Ashby', 'Pruitt', 'Calloway', 'Varga', 'Whitlock'];
const ADS = ["EAT AT ROSIE'S|EXIT 4", 'HARLOW MOTORS|0% DOWN', 'JESUS SAVES|ROUTE 9 CHAPEL', 'TURN BACK|THE CITY IS GONE'];

/** where a local point (lx, lz) of a site lands in the world (local +z faces the road) */
const toW = (S, lx, lz) => { const c = Math.cos(S.ry), s = Math.sin(S.ry); return [S.x + c * lx + s * lz, S.z - s * lx + c * lz]; };

/** pure: choose the sites and lay each one out in local parts. heightAt is only used for the slope test. */
export function planRoadside({ seed = 1, heightAt = () => 0, free = makeFree() } = {}) {
  const R = rng(((seed * 2246822519) >>> 0) || 11), places = [], landmarks = [], pads = [], boards = [];
  const names = SURNAMES.map((n) => [R(), n]).sort((a, b) => a[0] - b[0]).map((x) => x[1]);   // no two farms share a name
  const roads = CITY.ROADS.filter((r) => /^(south|loop|east|west|hwy|trk_|trl_|westgate|commerce|yard)/.test(r.id) && (r.samples?.length ?? 0) > 8);
  const far = (x, z, d) => places.every((p) => Math.hypot(p.x - x, p.z - z) > d) && CITY.POIS.every((P) => Math.hypot(P.x - x, P.z - z) > d * 0.45);
  const okSite = (x, z, r) => {
    if (!far(x, z, PLACE.gap) || !free(x, z, 4)) return false;
    let lo = Infinity, hi = -Infinity;
    for (let k = 0; k < 8; k++) { const a = k / 8 * Math.PI * 2; for (const f of [0.5, 1]) { const px = x + Math.cos(a) * r * f, pz = z + Math.sin(a) * r * f; if (!free(px, pz, 2)) return false; const h = heightAt(px, pz); lo = Math.min(lo, h); hi = Math.max(hi, h); } }
    return hi - lo < 5;
  };
  // candidate frontage points, shuffled by the seed
  const cands = [];
  for (const r of roads) { const S = r.samples; for (let i = 6; i < S.length - 6; i += 18) cands.push({ r, i, side: R() < 0.5 ? -1 : 1, k: R() }); }
  cands.sort((a, b) => a.k - b.k);
  const siteAt = (c, rad) => {
    const S = c.r.samples, [ax, az] = S[c.i - 2], [bx, bz] = S[c.i + 2], L = Math.hypot(bx - ax, bz - az) || 1, ux = (bx - ax) / L, uz = (bz - az) / L;
    const off = c.r.half + c.r.shoulder + rad + 6, [px, pz] = S[c.i];
    const x = px - uz * off * c.side, z = pz + ux * off * c.side;
    return { x, z, ry: Math.atan2(uz * c.side, -ux * c.side) };   // local +z points back at the road
  };
  const want = [['rest', 1, (c) => /^hwy/.test(c.r.id)], ['church', 1], ['trailer', 1], ['junk', 1], ['farm', PLACE.farm]];
  for (const [type, n, only] of want) {
    let got = 0;
    for (const c of cands) {
      if (got >= n) break; if (only && !only(c)) continue;
      const rad = PLACE.R[type], S = siteAt(c, rad);
      if (!okSite(S.x, S.z, rad)) continue;
      const P = { type, x: S.x, z: S.z, ry: S.ry, R: rad, road: c.r.name, parts: [], crates: [], cols: [] };
      layout(P, R, places.length, landmarks, names);
      places.push(P); pads.push({ x: S.x, z: S.z, r0: rad, r1: rad + 14 }); got++;
    }
  }
  // v3.1.2 apocalypse traces: crashes in the ditches, overturned trucks, roadblocks, camps, downed poles; one farm burned out
  const traces = [], smoke = [];
  const farms = places.filter((p) => p.type === 'farm');
  if (farms.length >= 3) {   // the third farm burned: no house to enter – a blackened shell, and smoke you can see from the road
    const F = farms[2], hid = `rs_farm${places.indexOf(F)}_house`, i = landmarks.findIndex((L) => L.id === hid);
    if (i >= 0) landmarks.splice(i, 1);
    F.burned = true; F.name = F.name.replace(' Farm', ' Farm (burned)');
    F.parts.push(['ruin', -13, 0, 12, 0, 1, 1, 1, null, 0, 0]); F.cols.push({ lx: -13, lz: 7.5, w: 12, h: 3, d: 9, ry: 0 });
    const [sx, sz] = toW(F, -13, 8); smoke.push({ x: sx, z: sz, big: true });
  }
  const WANT = [['crash', 14], ['truck', 4], ['roadblock', 2], ['camp', 3], ['pole', 6]];
  for (const [type, n] of WANT) {
    let got = 0;
    for (const c of cands) {
      if (got >= n) break;
      const rad = type === 'camp' ? 14 : -4.5, S = siteAt(c, rad), R0 = type === 'camp' ? 18 : 9;
      if (!free(S.x, S.z, type === 'camp' ? 4 : 0.5) && type === 'camp') continue;
      if (type !== 'camp') { const q = CITY.roadQuery(S.x, S.z); if (!q || q.d > q.road.half + q.road.shoulder + 3 || CITY.FLAT_ZONES.some((Z) => CITY.inZone(Z, S.x, S.z, 20)) || CITY.inTown(S.x, S.z, 20) || CITY.inMillbrook(S.x, S.z, 20) || CITY.inOakridge(S.x, S.z, 20)) continue; }
      if ([...places, ...traces].some((p) => Math.hypot(p.x - S.x, p.z - S.z) < (type === 'camp' ? 300 : 160)) || CITY.POIS.some((P) => Math.hypot(P.x - S.x, P.z - S.z) < 90)) continue;
      const T = { type, trace: true, x: S.x, z: S.z, ry: S.ry, R: R0, road: c.r.name, parts: [], crates: [], cols: [] };
      traceLayout(T, R, traces.length);
      if (T.smoke) smoke.push({ x: S.x, z: S.z, big: false });
      traces.push(T); got++;
    }
  }
  places.push(...traces);
  // billboards: along the highways and the loop, facing the road, away from places
  for (const c of cands) {
    if (boards.length >= PLACE.boards) break;
    if (!/^(hwy|loop)/.test(c.r.id)) continue;
    const S = siteAt(c, 2); if (!free(S.x, S.z, 3) || places.some((p) => Math.hypot(p.x - S.x, p.z - S.z) < 120) || boards.some((b) => Math.hypot(b.x - S.x, b.z - S.z) < 260)) continue;
    boards.push({ x: S.x, z: S.z, ry: S.ry, ad: boards.length % ADS.length, road: c.r.name });
  }
  return { places, landmarks, pads, boards, smoke };
}

/** the local layout of one place: parts [kind, lx, ly, lz, ry, sx, sy, sz, rgb] (+ crates, colliders, landmark buildings) */
function layout(P, R, n, landmarks, names = SURNAMES) {
  const part = (k, lx, lz, o = {}) => P.parts.push([k, lx, o.y ?? 0, lz, o.ry ?? 0, o.sx ?? 1, o.sy ?? 1, o.sz ?? 1, o.c ?? null, o.rx ?? 0, o.rz ?? 0]);
  const col = (lx, lz, w, h, d, ry = 0) => P.cols.push({ lx, lz, w, h, d, ry });
  const crate = (lx, lz, opts) => P.crates.push({ lx, lz, ry: R() * 6.28, opts });
  const fenceRect = (x0, x1, z0, z1, gap = null) => {   // fence runs of 3 m round a rectangle (gap: [x0, x1] left open on the front side)
    for (let x = x0 + 1.5; x < x1; x += 3) { if (!(gap && x > gap[0] && x < gap[1])) part('fence', x, z1, { ry: Math.PI / 2 }); part('fence', x, z0, { ry: Math.PI / 2 }); }
    for (let z = z0 + 1.5; z < z1; z += 3) { part('fence', x0, z); part('fence', x1, z); }
  };
  const rust = () => [0.35 + R() * 0.2, 0.2 + R() * 0.08, 0.12 + R() * 0.05];
  const wreck = (lx, lz, o = {}) => { part('wreck', lx, lz, { ry: o.ry ?? R() * 6.28, y: o.y ?? 0, c: o.c ?? (R() < 0.6 ? rust() : [0.25 + R() * 0.4, 0.25 + R() * 0.3, 0.3 + R() * 0.3]) }); if (!o.y) col(lx, lz, 1.9, 1.5, 4.2, o.ry ?? 0); };
  if (P.type === 'farm') {
    const name = `${names.shift() ?? 'Old'} Farm`;
    P.name = name;
    const h = toW(P, -13, 12), b = toW(P, 15, -8);
    landmarks.push({ id: `rs_farm${n}_house`, model: 'farmhouse_base', name: `${name} House`, spec: 'farmhouse', x: h[0], z: h[1], ry: P.ry, body: [{ x0: -6, x1: 6, z0: -9, z1: 0, h: 9 }], roadside: true });
    landmarks.push({ id: `rs_farm${n}_barn`, model: 'red_barn', name: `${name} Barn`, spec: 'barn', x: b[0], z: b[1], ry: P.ry, body: [{ x0: -7, x1: 7, z0: -16, z1: 0, h: 9 }, { x0: 7.5, x1: 12.3, z0: -8.4, z1: -3.6, h: 13 }], roadside: true });
    fenceRect(-36, 36, -32, 30, [-5, 5]);
    for (let i = 0; i < 6; i++) { const x = 22 + (i % 3) * 2.2, z = 6 + Math.floor(i / 3) * 2; part('bale', x, z, { ry: Math.PI / 2 }); }
    col(24.2, 7, 7, 1.6, 4);
    part('trough', 6, -6, { ry: 0.2 }); col(6, -6, 2.6, 0.9, 0.9, 0.2);
    part('woodpile', -21, 8, { ry: Math.PI / 2 }); col(-21, 8, 1.2, 1.2, 3, Math.PI / 2);
    wreck(-24, -18, { c: [0.55, 0.12, 0.08] });   // the old tractor-red pickup
    part('mailbox', 5, P.R + 1); col(5, P.R + 1, 0.4, 1.3, 0.4);
    crate(19, -2, { bias: 'food', label: 'the feed store' });
  } else if (P.type === 'church') {
    P.name = ['St. Agnes Church', 'Grace Chapel', 'First Baptist of Harlow'][Math.floor(R() * 3)];
    part('chapel', 0, 6); col(0, 0, 9, 7, 17); col(0, 10.5, 3.4, 15, 3.4);
    for (let i = 0; i < 6; i++) for (let j = 0; j < 5; j++) {
      if (R() < 0.12) continue;
      part(R() < 0.25 ? 'cross' : 'grave', -26 + i * 3.2 + (R() - 0.5) * 0.4, -18 + j * 3.4 + (R() - 0.5) * 0.4, { ry: (R() - 0.5) * 0.25, c: [0.5 + R() * 0.1, 0.5 + R() * 0.1, 0.48 + R() * 0.1] });
    }
    fenceRect(-30, -7, -22, 0, null);
    part('deadtree', -14, -10, { sx: 1.3, sy: 1.3, sz: 1.3 }); col(-14, -10, 0.6, 4, 0.6);
    wreck(10, 22, { ry: 0.3 });
    crate(4, 15, { bias: 'meds', label: 'the church\'s donation box' });
  } else if (P.type === 'trailer') {
    P.name = ['Whispering Pines Trailer Park', 'Sunset Acres', 'Lazy Creek Mobile Homes'][Math.floor(R() * 3)];
    const spots = [[-22, -14, 0], [-22, 2, 0], [-8, -24, Math.PI / 2], [8, -24, Math.PI / 2], [22, -14, Math.PI], [22, 2, Math.PI], [-2, -6, Math.PI / 2]];
    for (const [x, z, ry] of spots) { if (R() < 0.12) continue; part('trailer', x, z, { ry: ry + (R() - 0.5) * 0.12, c: [[0.75, 0.72, 0.62], [0.55, 0.65, 0.7], [0.7, 0.6, 0.45], [0.62, 0.68, 0.55]][Math.floor(R() * 4)] }); col(x, z, Math.abs(Math.sin(ry)) > 0.5 ? 12.5 : 3.6, 3.4, Math.abs(Math.sin(ry)) > 0.5 ? 3.6 : 12.5); }
    for (let i = 0; i < 3; i++) wreck(-12 + i * 12, 12 + R() * 6);
    part('table', 0, 10, { ry: 0.4 }); part('table', 12, -12, { ry: 1.2 }); col(0, 10, 1.8, 0.8, 2, 0.4);
    part('tires', -14, -4); part('tires', 15, 8);
    crate(-4, -14, { bias: 'mixed', label: 'a trailer\'s pantry' });
  } else if (P.type === 'junk') {
    P.name = ['Crusher Jake\'s Salvage', 'County Auto Wreckers', 'Bramble Junk & Parts'][Math.floor(R() * 3)];
    fenceRect(-34, 34, -32, 28, [-6, 6]);
    for (let i = 0; i < 6; i++) for (let j = 0; j < 4; j++) {
      if (R() < 0.18) continue;
      const x = -26 + i * 9.5 + (R() - 0.5) * 1.5, z = -24 + j * 9 + (R() - 0.5) * 1.5, ry = (R() - 0.5) * 0.5 + (j % 2 ? Math.PI : 0);
      wreck(x, z, { ry }); if (R() < 0.35) wreck(x + (R() - 0.5) * 0.4, z + (R() - 0.5) * 0.4, { ry: ry + (R() - 0.5) * 0.6, y: 1.45 });
    }
    for (let i = 0; i < 6; i++) part('tires', 26 - (i % 2) * 3, -20 + Math.floor(i / 2) * 4);
    part('shed', -24, 16, { ry: Math.PI }); col(-24, 16, 7, 3.4, 5);
    crate(-24, 11, { bias: 'fuel', label: 'the parts shed' });
  } else if (P.type === 'rest') {
    P.name = `${P.road ?? 'Highway'} Rest Area`;
    const fz = P.R - 2;   // the paved pull-in reaches the highway's shoulder (the road edge is at local z ≈ R + 6)
    part('pad', 0, fz, { sx: 46, sz: 17 });
    part('restroom', -14, fz - 16); col(-14, fz - 16, 8.4, 3.6, 5.4);
    for (const [x, z, ry] of [[4, fz - 15, 0.1], [11, fz - 17, -0.3], [18, fz - 14, 0.5], [7, fz - 22, 1.3]]) { part('table', x, z, { ry }); col(x, z, 1.8, 0.8, 2, ry); }
    wreck(-6, fz + 1, { ry: Math.PI / 2 + 0.1 }); wreck(14, fz + 2, { ry: Math.PI / 2 - 0.2 });
    part('trashcan', -6, fz - 10); part('trashcan', 9, fz - 10);
    crate(-9, fz - 18, { bias: 'food', label: 'the vending machine' });
  }
}

/** v3.1.2: one trace's parts (local: +x along the road, +z toward the road's centre line, origin just past the shoulder) */
function traceLayout(T, R, n) {
  const part = (k, lx, lz, o = {}) => T.parts.push([k, lx, o.y ?? 0, lz, o.ry ?? 0, o.sx ?? 1, o.sy ?? 1, o.sz ?? 1, o.c ?? null, o.rx ?? 0, o.rz ?? 0]);
  const col = (lx, lz, w, h, d, ry = 0) => T.cols.push({ lx, lz, w, h, d, ry });
  const burnt = [0.1, 0.09, 0.085], rust = () => [0.35 + R() * 0.2, 0.2 + R() * 0.08, 0.12 + R() * 0.05], paint = () => [[0.55, 0.12, 0.1], [0.2, 0.3, 0.5], [0.75, 0.73, 0.68], [0.25, 0.35, 0.25], [0.6, 0.55, 0.2]][Math.floor(R() * 5)];
  if (T.type === 'crash') {
    const burned = R() < 0.35, ry = Math.PI / 2 + (R() - 0.5) * 1.4;   // roughly along the road, nose turned into the ditch
    part('wreck', 0, -0.5, { ry, rx: 0.12, rz: (R() - 0.5) * 0.3, y: -0.15, c: burned ? burnt : paint() }); col(0, -0.5, 1.9, 1.5, 4.2, ry);
    if (R() < 0.45) { const r2 = ry + 2.4 + R(); part('wreck', 3 + R() * 2, 3.5, { ry: r2, c: burned ? burnt : rust() }); col(4, 3.5, 1.9, 1.5, 4.2, r2); }
    part('stain', 1.5, 4, { ry: R() * 6, sx: 1.6 + R(), sz: 1 + R(), c: [0.3, 0.05, 0.04] });
    for (let i = 0; i < 3; i++) part('debris', -2 + R() * 6, 1 + R() * 4, { ry: R() * 6 });
    if (R() < 0.4) part('body', 2.4, 1.8, { ry: R() * 6 });
    T.smoke = burned && R() < 0.5;
  } else if (T.type === 'truck') {
    const ry = Math.PI / 2 + (R() - 0.5) * 0.4;
    part('truck', 0, 1.5, { ry, rz: Math.PI / 2 * 0.98, y: 1.25, c: paint() }); col(0, 1.5, 2.6, 2.6, 9, ry);   // on its side across the shoulder
    for (let i = 0; i < 7; i++) part('box', 3 + R() * 6, 2 + R() * 4, { ry: R() * 6, rz: R() < 0.3 ? 0.5 : 0, c: [0.55 + R() * 0.1, 0.45 + R() * 0.05, 0.3] });
    part('stain', 2, 3.5, { sx: 2.5, sz: 1.4, c: [0.06, 0.06, 0.06] });   // oil
  } else if (T.type === 'roadblock') {
    for (let i = 0; i < 3; i++) part('barrier', 4.5 + i * 0, 2 + i * 1.9, { ry: 0 });   // one lane shut, the other open
    col(4.5, 3.9, 0.7, 0.9, 6);
    part('wreck', -4, 1.5, { ry: Math.PI / 2 + 0.3, c: [0.85, 0.85, 0.85] }); col(-4, 1.5, 1.9, 1.5, 4.2, Math.PI / 2 + 0.3);
    part('lightbar', -4, 1.5, { ry: Math.PI / 2 + 0.3, y: 1.55 });
    for (let i = 0; i < 4; i++) part('sandbag', -1 + i * 1.3, -1.5, { ry: (R() - 0.5) * 0.2 });
    part('sign', 8, 0.5, { ry: -0.3 });
  } else if (T.type === 'camp') {
    T.name = 'Abandoned camp';
    for (const [x, z, ry] of [[-5, -4, 0.3], [2, -7, -0.5], [7, -2, 1.4]]) { part('tent', x, z, { ry, c: [[0.35, 0.42, 0.3], [0.55, 0.38, 0.2], [0.3, 0.38, 0.5]][Math.floor(R() * 3)] }); col(x, z, 2.6, 1.6, 2.6, ry); }
    part('firering', 1, 0); part('box', -2, 2, {}); part('box', -1.3, 2.4, { ry: 0.6 });
    part('wreck', -8, 5, { ry: 0.4, c: rust() }); col(-8, 5, 1.9, 1.5, 4.2, 0.4);
    if (R() < 0.6) part('body', 4, 3, { ry: R() * 6 });
    T.crates.push({ lx: -3, lz: -1, ry: R() * 6, opts: { bias: 'mixed', label: 'what the campers left' } });
  } else if (T.type === 'pole') {
    const fallen = R() < 0.5;
    // it falls / leans AWAY from the road (top toward local −z), never across it – the collider only covers the base
    part('pole', 0, -0.5, { rx: fallen ? -1.42 : -0.42, y: fallen ? 0.15 : 0 });
    part('wire', fallen ? 0.4 : 1.8, fallen ? -4 : -1.5, { ry: fallen ? 0.08 : 1.2, rx: fallen ? 0 : -0.55, y: fallen ? 0.12 : 2.2 });
    col(0, -0.5, 0.5, 2, 0.5); if (fallen) col(0, -5, 0.5, 0.5, 9);
  }
}

// ---------------------------------------------------------------------------------------------------------------------
// geometry – low-poly, vertex-coloured parts merged per place
// ---------------------------------------------------------------------------------------------------------------------
const BOX = (w, h, d, x = 0, y = 0, z = 0) => new THREE.BoxGeometry(w, h, d).translate(x, y + h / 2, z);
const CYL = (r0, r1, h, n, x = 0, y = 0, z = 0) => new THREE.CylinderGeometry(r0, r1, h, n).translate(x, y + h / 2, z);
function roof(w, d, h, y) {   // a gable prism along z
  const g = new THREE.BufferGeometry(), hw = w / 2, hd = d / 2;
  const v = [-hw, 0, -hd, hw, 0, -hd, 0, h, -hd, -hw, 0, hd, hw, 0, hd, 0, h, hd];
  const idx = [0, 2, 1, 3, 4, 5, 0, 3, 5, 0, 5, 2, 1, 2, 5, 1, 5, 4];
  const pos = []; for (const i of idx) pos.push(v[i * 3], v[i * 3 + 1] + y, v[i * 3 + 2]);
  g.setAttribute('position', new THREE.Float32BufferAttribute(pos, 3)); return g;
}
/** kind → [[geometry, rgb or null (= the part's colour)], …] in the part's own frame */
export function parts(k) {
  const wood = [0.36, 0.27, 0.18], dark = [0.16, 0.15, 0.14], stone = [0.5, 0.5, 0.48], white = [0.82, 0.8, 0.74];
  switch (k) {
    case 'fence': return [[BOX(0.12, 1.2, 0.12, 0, 0, -1.5), wood], [BOX(0.06, 0.1, 3, 0, 0.9), wood], [BOX(0.06, 0.1, 3, 0, 0.45), wood]];
    case 'bale': return [[new THREE.CylinderGeometry(0.75, 0.75, 1.2, 10).rotateZ(Math.PI / 2).translate(0, 0.75, 0), [0.72, 0.62, 0.35]]];
    case 'trough': return [[BOX(2.6, 0.8, 0.9), [0.45, 0.46, 0.47]], [BOX(2.4, 0.05, 0.7, 0, 0.72), [0.2, 0.26, 0.28]]];
    case 'woodpile': return [0, 1, 2, 3, 4, 5].map((i) => [new THREE.CylinderGeometry(0.16, 0.16, 3, 6).rotateX(Math.PI / 2).translate(-0.4 + (i % 3) * 0.36, 0.16 + Math.floor(i / 3) * 0.3, 0), [0.42, 0.3, 0.2]]);
    case 'mailbox': return [[BOX(0.1, 1.05, 0.1), wood], [BOX(0.3, 0.26, 0.5, 0, 1.05), [0.3, 0.32, 0.35]]];
    case 'wreck': return [[BOX(1.8, 0.7, 4.2, 0, 0.3), null], [BOX(1.6, 0.55, 2.0, 0, 1.0, -0.3), null], [BOX(1.62, 0.4, 1.9, 0, 1.05, -0.3), dark], ...[[-0.85, 1.3], [0.85, 1.3], [-0.85, -1.3], [0.85, -1.3]].map(([x, z]) => [new THREE.CylinderGeometry(0.34, 0.34, 0.24, 8).rotateZ(Math.PI / 2).translate(x, 0.3, z), dark])];
    case 'chapel': return [[BOX(8, 6, 16), white], [roof(9, 17, 3.4, 6), [0.25, 0.22, 0.22]], [BOX(3, 10, 3, 0, 0, 9.5), white], [new THREE.ConeGeometry(2.3, 4.5, 4).rotateY(Math.PI / 4).translate(0, 12.25, 9.5), [0.22, 0.2, 0.2]], [BOX(0.2, 1.6, 0.2, 0, 14.4, 9.5), dark], [BOX(1, 0.2, 0.2, 0, 15.2, 9.5), dark], [BOX(1.6, 2.6, 0.1, 0, 0, 11.05), [0.3, 0.2, 0.14]], ...[-5, 0, 5].map((z) => [BOX(0.08, 1.8, 1, 4.02, 2.4, z), [0.25, 0.3, 0.38]]), ...[-5, 0, 5].map((z) => [BOX(0.08, 1.8, 1, -4.02, 2.4, z), [0.25, 0.3, 0.38]])];
    case 'grave': return [[BOX(0.6, 0.85, 0.16), null], [BOX(0.7, 0.1, 0.3), stone]];
    case 'cross': return [[BOX(0.12, 1.2, 0.12), wood], [BOX(0.6, 0.1, 0.1, 0, 0.8), wood]];
    case 'deadtree': return [[CYL(0.1, 0.24, 5, 5), [0.3, 0.26, 0.22]], [new THREE.CylinderGeometry(0.04, 0.08, 2.2, 4).rotateZ(0.8).translate(0.7, 3.6, 0), [0.3, 0.26, 0.22]], [new THREE.CylinderGeometry(0.04, 0.07, 1.8, 4).rotateZ(-0.9).translate(-0.6, 3.1, 0.2), [0.3, 0.26, 0.22]]];
    case 'trailer': return [[BOX(3.4, 2.7, 12, 0, 0.5), null], [BOX(3.5, 0.2, 12.1, 0, 3.2), [0.5, 0.5, 0.5]], [BOX(3.42, 0.5, 11.8, 0, 0), dark], ...[-3.5, 0, 3.5].map((z) => [BOX(3.46, 0.8, 1.2, 0, 1.8, z), [0.2, 0.24, 0.28]]), [BOX(0.1, 2, 0.9, 1.73, 0.5, -5), [0.35, 0.28, 0.2]]];
    case 'table': return [[BOX(1.8, 0.07, 0.8, 0, 0.72), wood], [BOX(1.8, 0.06, 0.3, 0, 0.42, 0.6), wood], [BOX(1.8, 0.06, 0.3, 0, 0.42, -0.6), wood], [BOX(0.08, 0.72, 1.4, -0.75), wood], [BOX(0.08, 0.72, 1.4, 0.75), wood]];
    case 'tires': return [0, 1, 2, 3].map((i) => [new THREE.TorusGeometry(0.38, 0.14, 6, 10).rotateX(Math.PI / 2).translate((i % 2) * 0.05, 0.14 + i * 0.27, 0), dark]);
    case 'shed': return [[BOX(7, 3, 5), [0.45, 0.42, 0.36]], [roof(7.6, 5.6, 1, 3), [0.35, 0.18, 0.12]], [BOX(2.4, 2.4, 0.1, 0, 0, 2.52), [0.3, 0.3, 0.3]]];
    case 'restroom': return [[BOX(8, 3, 5), [0.62, 0.6, 0.55]], [BOX(8.6, 0.3, 5.6, 0, 3), [0.3, 0.3, 0.32]], [BOX(1, 2.1, 0.1, -2, 0, 2.52), [0.25, 0.32, 0.45]], [BOX(1, 2.1, 0.1, 2, 0, 2.52), [0.45, 0.25, 0.3]]];
    case 'pad': return [[BOX(1, 0.08, 1, 0, -0.02), [0.22, 0.22, 0.23]]];
    case 'trashcan': return [[CYL(0.32, 0.28, 0.95, 8), [0.22, 0.3, 0.24]]];
    // v3.1.2 traces
    case 'ruin': return [[BOX(12, 2.6, 0.3, 0, 0, -4.5), [0.12, 0.11, 0.1]], [BOX(0.3, 3.4, 9, -6, 0, 0), [0.14, 0.13, 0.12]], [BOX(0.3, 1.8, 9, 6, 0, 0), [0.12, 0.11, 0.1]], [BOX(4, 3.6, 0.3, -4, 0, 4.5), [0.15, 0.14, 0.13]], [BOX(3, 1.2, 0.3, 4.5, 0, 4.5), [0.13, 0.12, 0.11]], [BOX(1.2, 6.5, 1.2, 4, 0, -3.5), [0.35, 0.33, 0.3]], ...[-3, 0, 3].map((x) => [new THREE.BoxGeometry(0.25, 0.25, 9.5).rotateX(0.35 + x * 0.05).translate(x, 2.2, 0), [0.07, 0.06, 0.06]]), [BOX(11, 0.35, 8, 0, 0, 0), [0.09, 0.085, 0.08]]];
    case 'stain': return [[BOX(1, 0.02, 1, 0, 0.02), null]];   // colour from the part (blood / oil)
    case 'debris': return [[BOX(0.5, 0.06, 0.3, 0, 0.02), [0.3, 0.3, 0.32]], [BOX(0.2, 0.05, 0.6, 0.4, 0.02, 0.2), [0.5, 0.5, 0.52]]];
    case 'body': return [[BOX(0.42, 0.24, 0.62, 0, 0, 0), [0.22, 0.24, 0.3]], [BOX(0.3, 0.2, 0.75, -0.1, 0, -0.68), [0.2, 0.2, 0.24]], [BOX(0.2, 0.2, 0.22, 0, 0, 0.45), [0.48, 0.38, 0.32]], [BOX(0.62, 0.14, 0.14, 0.1, 0, 0.1), [0.22, 0.24, 0.3]]];
    case 'truck': return [[BOX(2.4, 2.2, 2.4, 0, 0.3, 3.6), null], [BOX(2.5, 2.8, 6.4, 0, 0.3, -1), [0.78, 0.78, 0.76]], [BOX(2.42, 0.8, 1.2, 0, 1.6, 4.3), [0.2, 0.24, 0.28]], ...[[-1.1, 3.6], [1.1, 3.6], [-1.1, -2.5], [1.1, -2.5], [-1.1, -3.6], [1.1, -3.6]].map(([x, z]) => [new THREE.CylinderGeometry(0.5, 0.5, 0.35, 8).rotateZ(Math.PI / 2).translate(x, 0.5, z), [0.12, 0.12, 0.12]])];
    case 'box': return [[BOX(0.8, 0.6, 0.6), null]];
    case 'barrier': return [[BOX(0.6, 0.85, 1.9), [0.62, 0.6, 0.56]], [BOX(0.62, 0.15, 1.92, 0, 0.55), [0.75, 0.6, 0.2]]];
    case 'lightbar': return [[BOX(1.2, 0.12, 0.25, 0, 0, -0.3), [0.15, 0.15, 0.6]], [BOX(0.55, 0.13, 0.26, 0.32, 0, -0.3), [0.6, 0.12, 0.1]]];
    case 'sandbag': return [[BOX(1.2, 0.35, 0.55), [0.55, 0.48, 0.34]], [BOX(1.1, 0.32, 0.5, 0.05, 0.35), [0.52, 0.45, 0.32]]];
    case 'sign': return [[BOX(0.08, 1.4, 0.08, -0.6), [0.4, 0.4, 0.4]], [BOX(0.08, 1.4, 0.08, 0.6), [0.4, 0.4, 0.4]], [BOX(1.6, 0.6, 0.05, 0, 1.0), [0.85, 0.5, 0.1]], [BOX(1.4, 0.12, 0.06, 0, 1.25), [0.1, 0.1, 0.1]]];
    case 'tent': return [[new THREE.ConeGeometry(1.7, 1.6, 4).rotateY(Math.PI / 4).translate(0, 0.8, 0), null], [BOX(2.3, 0.04, 2.3), [0.3, 0.28, 0.22]]];
    case 'firering': return [...Array.from({ length: 8 }, (_, i) => { const a = i / 8 * Math.PI * 2; return [new THREE.DodecahedronGeometry(0.22, 0).translate(Math.cos(a) * 0.7, 0.12, Math.sin(a) * 0.7), [0.4, 0.4, 0.38]]; }), [BOX(0.9, 0.06, 0.9, 0, 0.01), [0.08, 0.07, 0.07]], [new THREE.CylinderGeometry(0.06, 0.06, 1, 4).rotateZ(1.3).translate(0, 0.15, 0), [0.12, 0.1, 0.08]]];
    case 'pole': return [[CYL(0.14, 0.2, 9.5, 7), [0.33, 0.25, 0.18]], [BOX(2.4, 0.14, 0.14, 0, 8.8), [0.33, 0.25, 0.18]]];
    case 'wire': return [[BOX(0.04, 0.04, 7, 0, 0, 0), [0.08, 0.08, 0.08]]];
    // v3.1.3 city detail
    case 'ac': return [[BOX(1.4, 0.9, 1.0), [0.62, 0.62, 0.6]], [new THREE.CylinderGeometry(0.38, 0.38, 0.05, 10).translate(0, 0.93, 0), [0.2, 0.2, 0.2]]];
    case 'vent': return [[CYL(0.18, 0.18, 0.9, 8), [0.55, 0.55, 0.55]], [new THREE.ConeGeometry(0.32, 0.25, 8).translate(0, 1.0, 0), [0.45, 0.45, 0.45]]];
    case 'tank': return [[CYL(1.4, 1.4, 2.4, 12, 0, 1.6), [0.42, 0.3, 0.2]], [new THREE.ConeGeometry(1.5, 0.8, 12).translate(0, 4.4, 0), [0.3, 0.22, 0.16]], ...[[-1, -1], [1, -1], [-1, 1], [1, 1]].map(([x, z]) => [BOX(0.12, 1.6, 0.12, x * 0.9, 0, z * 0.9), [0.25, 0.25, 0.25]])];
    case 'antenna': return [[CYL(0.04, 0.06, 4, 5), [0.3, 0.3, 0.3]], [BOX(1.2, 0.04, 0.04, 0, 3.2), [0.3, 0.3, 0.3]], [BOX(0.8, 0.04, 0.04, 0, 3.7), [0.3, 0.3, 0.3]]];
    case 'awning': return [[new THREE.BoxGeometry(1, 0.08, 1).rotateX(-0.32).translate(0, 0, 0), null], ...[-0.48, 0.48].map((x) => [BOX(0.04, 0.5, 0.04, x * 1, -0.5, 0.45), [0.2, 0.2, 0.2]])];
    case 'bench': return [[BOX(1.8, 0.08, 0.5, 0, 0.45), [0.42, 0.3, 0.2]], [BOX(1.8, 0.45, 0.06, 0, 0.5, -0.22), [0.42, 0.3, 0.2]], [BOX(0.08, 0.45, 0.45, -0.8), [0.15, 0.15, 0.15]], [BOX(0.08, 0.45, 0.45, 0.8), [0.15, 0.15, 0.15]]];
    case 'fountain': return [[CYL(3.2, 3.4, 0.6, 16), [0.6, 0.58, 0.54]], [CYL(2.8, 2.8, 0.05, 16, 0, 0.5), [0.25, 0.27, 0.22]], [CYL(0.35, 0.5, 1.8, 8), [0.6, 0.58, 0.54]], [CYL(1.0, 0.8, 0.3, 10, 0, 1.8), [0.6, 0.58, 0.54]]];
    case 'planter': return [[BOX(1.4, 0.6, 1.4), [0.5, 0.48, 0.44]], [new THREE.IcosahedronGeometry(0.6, 0).translate(0, 0.9, 0), [0.36, 0.33, 0.22]]];
    case 'lamppost': return [[CYL(0.07, 0.1, 4.2, 6), [0.16, 0.17, 0.18]], [BOX(0.5, 0.25, 0.5, 0, 4.2), [0.2, 0.21, 0.22]]];
    case 'tree': return [[CYL(0.16, 0.26, 3.6, 6), [0.3, 0.22, 0.15]], [new THREE.IcosahedronGeometry(2.0, 1).translate(0, 4.4, 0), null], [new THREE.IcosahedronGeometry(1.4, 1).translate(1.0, 3.9, 0.5), null]];
    case 'weeds': return [0, 1.05, 2.1].map((a) => [new THREE.PlaneGeometry(1.2, 1.0).translate(0, 0.5, 0).rotateY(a), null]);
    case 'rubble': return [[new THREE.DodecahedronGeometry(1.1, 0).scale(1.4, 0.5, 1.1).translate(0, 0.2, 0), [0.48, 0.45, 0.42]], [BOX(1.2, 0.2, 0.3, 0.6, 0.4, 0.2), [0.42, 0.32, 0.26]], [BOX(0.15, 0.15, 1.6, -0.4, 0.5, 0), [0.35, 0.3, 0.28]]];
    case 'chainlink': return [[BOX(0.06, 2.2, 0.06, 0, 0, -1.5), [0.45, 0.46, 0.47]], [BOX(0.03, 1.9, 3, 0, 0.15), [0.5, 0.52, 0.54]]];
    case 'slab': return [[BOX(1, 0.3, 1), [0.58, 0.57, 0.54]]];
    case 'column': return [[BOX(0.4, 1, 0.4), [0.45, 0.3, 0.2]]];
    case 'beam': return [[BOX(0.3, 0.4, 1), [0.45, 0.3, 0.2]]];
    case 'scaffold': return [...[-1, 1].flatMap((x) => [-2, 2].map((z) => [BOX(0.06, 6, 0.06, x * 0.7, 0, z), [0.55, 0.55, 0.5]])), ...[1.5, 3, 4.5].map((y) => [BOX(1.5, 0.06, 4.2, 0, y), [0.5, 0.42, 0.25]])];
    case 'cone': return [[new THREE.ConeGeometry(0.2, 0.7, 8).translate(0, 0.35, 0), [0.9, 0.42, 0.1]], [BOX(0.4, 0.04, 0.4), [0.2, 0.2, 0.2]]];
    case 'portapotty': return [[BOX(1.2, 2.3, 1.2), [0.25, 0.42, 0.65]], [BOX(1.3, 0.1, 1.3, 0, 2.3), [0.9, 0.9, 0.9]]];
    case 'crane': return [[BOX(1.6, 34, 1.6), [0.85, 0.65, 0.12]], [BOX(1.2, 1.2, 30, 0, 34, 9), [0.85, 0.65, 0.12]], [BOX(1.4, 1.4, 9, 0, 34, -8), [0.85, 0.65, 0.12]], [BOX(2.6, 2.2, 3.4, 0, 33.5, -11), [0.35, 0.35, 0.36]], [BOX(2.2, 2, 2.2, 0, 31.6, 1.2), [0.8, 0.8, 0.78]], [BOX(0.05, 12, 0.05, 0, 22.5, 18), [0.1, 0.1, 0.1]], [BOX(3, 1.2, 3, 0, 0, 0), [0.5, 0.5, 0.48]]];
    case 'dumpster': return [[BOX(1.8, 1.2, 1.0), [0.2, 0.36, 0.25]], [BOX(1.85, 0.08, 1.05, 0, 1.2), [0.15, 0.25, 0.18]]];
    case 'mattress': return [[BOX(1.4, 0.2, 2.0), [0.75, 0.7, 0.62]]];
    default: return [[BOX(1, 1, 1), [1, 0, 1]]];
  }
}
export function mergeColoured(list) {   // [[geometry (non-indexed or indexed), rgb]] → one geometry
  let n = 0; const gs = list.map(([g, c]) => { g = g.index ? g.toNonIndexed() : g; n += g.attributes.position.count; return [g, c]; });
  const pos = new Float32Array(n * 3), col = new Float32Array(n * 3); let o = 0;
  for (const [g, c] of gs) { const p = g.attributes.position.array, m = p.length / 3; pos.set(p, o * 3); for (let i = 0; i < m; i++) col.set(c, (o + i) * 3); o += m; }
  const out = new THREE.BufferGeometry(); out.setAttribute('position', new THREE.BufferAttribute(pos, 3)); out.setAttribute('color', new THREE.BufferAttribute(col, 3)); out.computeVertexNormals();
  return out;
}

/** a billboard's ad texture atlas (4 ads, 2 × 2) – shared by every board */
function adAtlas() {
  if (typeof document === 'undefined') return null;
  const cv = document.createElement('canvas'); cv.width = 1024; cv.height = 512; const g = cv.getContext?.('2d'); if (!g) return null;
  const bg = ['#c8a24a', '#3a6f9a', '#efe6d0', '#5a5650'], fg = ['#3b1d10', '#f2efe6', '#7a1a14', '#e8e4da'];
  ADS.forEach((ad, i) => {
    const x = (i % 2) * 512, y = Math.floor(i / 2) * 256, [a, b] = ad.split('|');
    g.fillStyle = bg[i]; g.fillRect(x, y, 512, 256);
    g.fillStyle = fg[i]; g.textAlign = 'center'; g.font = '900 64px Impact, "Arial Black", sans-serif'; g.fillText(a, x + 256, y + 120);
    g.font = '700 34px Arial, sans-serif'; g.fillText(b, x + 256, y + 180);
    g.globalAlpha = 0.35; g.fillStyle = '#2a2622'; for (let k = 0; k < 90; k++) g.fillRect(x + Math.random() * 512, y + Math.random() * 256, 2 + Math.random() * 22, 1 + Math.random() * 6);   // weathering
    if (i === 3) { g.globalAlpha = 0.9; g.fillStyle = '#b3261e'; g.font = '900 40px Impact, sans-serif'; g.fillText('— they came from the city', x + 256, y + 232); }   // the spray-painted one
    g.globalAlpha = 1;
  });
  const t = new THREE.CanvasTexture(cv); t.colorSpace = THREE.SRGBColorSpace; t.anisotropy = 4; return t;
}

export class Roadside {
  /** @param {object} o { scene, plan (planRoadside result), heightAt, controller, loader (crates), shadows } */
  constructor(o) { Object.assign(this, o); this.meshes = []; this.crates = []; }

  async build() {
    const mat = new THREE.MeshStandardMaterial({ vertexColors: true, roughness: 0.92, flatShading: true });
    const e = new THREE.Euler(), q = new THREE.Quaternion(), M = new THREE.Matrix4(), p = new THREE.Vector3(), s = new THREE.Vector3();
    for (const P of this.plan.places) {
      const geos = [];
      for (const [k, lx, ly, lz, ry, sx, sy, sz, c, rx = 0, rz = 0] of P.parts) {
        const [wx, wz] = toW(P, lx, lz), y = this.heightAt(wx, wz) + ly;
        M.compose(p.set(wx, y, wz), q.setFromEuler(e.set(rx, P.ry + ry, rz, 'YXZ')), s.set(sx, sy, sz));
        for (const [g, col] of parts(k)) geos.push([g.clone().applyMatrix4(M), col ?? c ?? [0.6, 0.6, 0.6]]);
      }
      if (!geos.length) continue;
      const mesh = new THREE.Mesh(mergeColoured(geos), mat);
      mesh.name = `Roadside_${P.type}_NoCol`; mesh.castShadow = !!this.shadows; mesh.receiveShadow = true;
      mesh.userData.at = { x: P.x, z: P.z, r: P.R };
      this.scene.add(mesh); this.meshes.push(mesh);
      for (const C of P.cols) {   // colliders
        const [wx, wz] = toW(P, C.lx, C.lz), y = this.heightAt(wx, wz), ry = P.ry + C.ry;
        const mx = new THREE.Matrix4().compose(p.set(wx, y, wz), q.setFromAxisAngle(new THREE.Vector3(0, 1, 0), ry), s.set(1, 1, 1));
        const box = new THREE.Box3(new THREE.Vector3(-C.w / 2, 0, -C.d / 2), new THREE.Vector3(C.w / 2, C.h, C.d / 2));
        this.controller?.colliders?.push({ box, matrix: mx.clone(), inverse: mx.clone().invert(), top: y + C.h, bottom: y, cx: wx, cz: wz, reach: Math.hypot(C.w, C.d) / 2 + 1, ramp: null, tag: 'roadside' });
      }
      for (const [i, K] of P.crates.entries()) {   // a supply crate (saved by key)
        try {
          const inst = await this.loader.load('./models/supply_crate.glb'), [wx, wz] = toW(P, K.lx, K.lz);
          inst.scene.position.set(wx, this.heightAt(wx, wz), wz); inst.scene.rotation.y = K.ry;
          this.scene.add(inst.scene); inst.scene.updateMatrixWorld(true);
          this.crates.push({ key: `roadside:${P.type}:${Math.round(P.x)},${Math.round(P.z)}:${i}`, obj: inst.scene, opts: K.opts });
        } catch { /* no crate model */ }
      }
    }
    // billboards: per board, the posts + frame (coloured) and the ad panel (shared atlas) – culled like the places
    const tex = this.plan.boards.length ? adAtlas() : null, adMat = new THREE.MeshStandardMaterial({ map: tex, color: tex ? 0xffffff : 0x9a8f80, roughness: 0.9 });
    for (const B of this.plan.boards) {
      const y = this.heightAt(B.x, B.z);
      M.compose(p.set(B.x, y, B.z), q.setFromEuler(e.set(0, B.ry, 0)), s.set(1, 1, 1));
      const fm = new THREE.Mesh(mergeColoured([[BOX(0.25, 4.2, 0.25, -2.6), [0.3, 0.24, 0.18]], [BOX(0.25, 4.2, 0.25, 2.6), [0.3, 0.24, 0.18]], [BOX(8.4, 3.8, 0.18, 0, 3.6, -0.12), [0.24, 0.22, 0.2]]].map(([g, c]) => [g.applyMatrix4(M), c])), mat);
      const pl = new THREE.PlaneGeometry(8, 3.5).translate(0, 5.5, 0), uv = pl.attributes.uv, u0 = (B.ad % 2) * 0.5, v0 = Math.floor(B.ad / 2) === 0 ? 0.5 : 0;
      for (let i = 0; i < uv.count; i++) uv.setXY(i, u0 + uv.getX(i) * 0.5, v0 + uv.getY(i) * 0.5);
      const pm = new THREE.Mesh(pl.applyMatrix4(M), adMat);
      for (const m of [fm, pm]) { m.name = 'RoadsideBillboard_NoCol'; m.receiveShadow = true; m.userData.at = { x: B.x, z: B.z, r: 5 }; this.scene.add(m); this.meshes.push(m); }
      const mx = M.clone(), box = new THREE.Box3(new THREE.Vector3(-2.8, 0, -0.3), new THREE.Vector3(2.8, 4, 0.3));
      this.controller?.colliders?.push({ box, matrix: mx, inverse: mx.clone().invert(), top: y + 4, bottom: y, cx: B.x, cz: B.z, reach: 4, ramp: null, tag: 'roadside' });
    }
    this.#smoke();
    return this;
  }

  /** v3.1.2: smoke columns over the burned farm and some burning wrecks – one THREE.Points each (no lights), seen from afar */
  #smoke() {
    this.smokes = [];
    if (!this.plan.smoke?.length || typeof document === 'undefined') return;
    const cv = document.createElement('canvas'); cv.width = cv.height = 64; const g = cv.getContext?.('2d'); if (!g) return;
    const gr = g.createRadialGradient(32, 32, 2, 32, 32, 31); gr.addColorStop(0, 'rgba(255,255,255,0.9)'); gr.addColorStop(1, 'rgba(255,255,255,0)'); g.fillStyle = gr; g.fillRect(0, 0, 64, 64);
    const tex = new THREE.CanvasTexture(cv);
    for (const S of this.plan.smoke) {
      const n = S.big ? 40 : 22, pos = new Float32Array(n * 3), age = new Float32Array(n), life = S.big ? 22 : 14, base = this.heightAt(S.x, S.z);
      for (let i = 0; i < n; i++) { age[i] = (i / n) * life; pos.set([S.x, base + 2, S.z], i * 3); }
      const geo = new THREE.BufferGeometry(); geo.setAttribute('position', new THREE.BufferAttribute(pos, 3));
      const pts = new THREE.Points(geo, new THREE.PointsMaterial({ map: tex, color: S.big ? 0x34302c : 0x2a2826, size: S.big ? 18 : 11, transparent: true, opacity: 0.4, depthWrite: false }));
      pts.name = 'RoadsideSmoke_NoCol'; pts.frustumCulled = false; pts.userData.at = { x: S.x, z: S.z, r: 0 };
      this.scene.add(pts); this.smokes.push({ pts, S, age, life, base, seed: Math.random() * 10 });
    }
  }
  /** per frame: the smoke rises, spreads and leans with a slow wind */
  update(dt) {
    for (const k of this.smokes ?? []) {
      if (!k.pts.visible) continue;
      const P = k.pts.geometry.attributes.position, rise = k.S.big ? 3.2 : 2.4;
      for (let i = 0; i < k.age.length; i++) {
        let a = k.age[i] += dt; if (a > k.life) a = k.age[i] = 0;
        const t = a / k.life, spread = 1 + t * (k.S.big ? 9 : 6), w = Math.sin(i * 2.3 + k.seed);
        P.setXYZ(i, k.S.x + w * spread + t * 14, k.base + 2 + a * rise, k.S.z + Math.cos(i * 1.7 + k.seed) * spread + t * 6);
      }
      P.needsUpdate = true;
    }
  }

  /** each place's mesh is drawn within its view distance (indoors: none) */
  cull(px, pz, view, indoor = false) {
    const far = indoor ? 0 : Math.min(view + 60, PLACE.far);
    for (const m of this.meshes) { const a = m.userData.at, v = Math.hypot(a.x - px, a.z - pz) - a.r < far; if (m.visible !== v) m.visible = v; }
    for (const k of this.smokes ?? []) { const v = !indoor && Math.hypot(k.S.x - px, k.S.z - pz) < 900; if (k.pts.visible !== v) k.pts.visible = v; }   // smoke is a landmark: seen from 900 m
  }
}
