// CityLayout.js – v1.1 Urban City District: the single source of truth for streets, sidewalks, alleys, lots and
// building slots. Pure data + helpers (no Three.js) so the terrain, the props, the tactical map, zombie spawning
// and save validation all agree on exactly the same layout.
//
//   Main Avenue      4 lanes, x ∈ [-7.2, 7.2], runs north–south (z)           – north is −z (down the avenue)
//   1st Street       2 lanes at z = 6   (the safehouse corner)                – cross street with an intersection
//   Mill Street      2 lanes at z = −132 (the gas-station corner)
//   Rear alleys      x ∈ ±[26, 30] behind the avenue blocks, side alleys cut through to the avenue
//   Sidewalks        3 m, raised 15 cm (CURB); lots and building floors at street level 0
//   District edge    |x| ≤ 45, z ∈ [−206, 62] – Jersey barriers at every street end, invisible walls behind

export const CURB = 0.15, ROAD_LIFT = 0.03, SIDEWALK = 3;
export const DISTRICT = { x0: -45, x1: 45, z0: -206, z1: 62 };
export const AVENUE = { name: 'Main Avenue', x0: -7.2, x1: 7.2, z0: -206, z1: 62 };
export const STREETS = [
  { name: '1st Street', z: 6, half: 4.5, x0: -45, x1: 45 },
  { name: 'Mill Street', z: -132, half: 4.5, x0: -45, x1: 45 },
];
const STREET_SW = STREETS.map((s) => ({ z0: s.z - s.half - SIDEWALK, z1: s.z + s.half + SIDEWALK }));   // street + its sidewalks

// alleys (asphalt, no sidewalks). side alleys connect the avenue sidewalk to the rear alleys
export const ALLEYS = [
  { name: 'West Alley', x0: -30, x1: -26, z0: -206, z1: 62 },
  { name: 'East Alley', x0: 26, x1: 30, z0: -206, z1: 62 },
  // west side cut-throughs
  { x0: -26, x1: -10.2, z0: 34, z1: 38 }, { x0: -26, x1: -10.2, z0: -60, z1: -56 }, { x0: -26, x1: -10.2, z0: -100, z1: -96 }, { x0: -26, x1: -10.2, z0: -185, z1: -181 },
  // east side cut-throughs
  { x0: 10.2, x1: 26, z0: 34, z1: 38 }, { x0: 10.2, x1: 26, z0: -30, z1: -26 }, { x0: 10.2, x1: 26, z0: -110, z1: -106 }, { x0: 10.2, x1: 26, z0: -160, z1: -156 },
  // the depot's back lane runs out to the edge of the district
  { name: 'Depot Lane', x0: 26, x1: 44, z0: -74, z1: -70 },
];

// open lots (no buildings): POIs and Plague Heart clearings
export const LOTS = {
  safehouse: { x0: -26, x1: -10.2, z0: -24, z1: -1.5 },
  gas:       { x0: -31, x1: -10.2, z0: -160, z1: -139.5 },
  gasHeart:  { x0: -43, x1: -31, z0: -162, z1: -138 },
  depot:     { x0: 10.2, x1: 26, z0: -86, z1: -58 },
  farHeart:  { x0: 10.2, x1: 26, z0: -201, z1: -178 },
  // v1.2 enterable scavenge buildings (front rows, facing the avenue)
  store:     { x0: 10.2, x1: 22, z0: -14.5, z1: -1.5 },
  clinic:    { x0: -23, x1: -10.2, z0: -78.5, z1: -60 },
};

/**
 * v1.2: enterable buildings – model origin = middle of the front wall at street level (corner_store / clinic) or the
 * house centre (safehouse); ry turns the model's +Z front toward the avenue.
 */
export const ENTERABLE = {
  safehouse: { model: 'safehouse', name: 'Safehouse', x: -19, z: -9, ry: Math.PI / 2 },
  store:     { model: 'corner_store', name: 'Corner Market', x: 10.2, z: -8, ry: -Math.PI / 2 },
  clinic:    { model: 'clinic_interior', name: 'Clinic', x: -10.2, z: -71, ry: Math.PI / 2 },
};

const inR = (r, x, z, pad = 0) => x > r.x0 - pad && x < r.x1 + pad && z > r.z0 - pad && z < r.z1 + pad;
const overlapZ = (a0, a1, b0, b1) => a0 < b1 && b0 < a1;

/** 'street' | 'alley' | 'sidewalk' | 'lot' | 'outside' */
export function surfaceAt(x, z) {
  if (x < DISTRICT.x0 - 0.5 || x > DISTRICT.x1 + 0.5 || z < DISTRICT.z0 - 0.5 || z > DISTRICT.z1 + 0.5) return 'outside';
  const ax = Math.abs(x);
  if (ax <= AVENUE.x1 && z >= AVENUE.z0 && z <= AVENUE.z1) return 'street';
  for (const s of STREETS) if (Math.abs(z - s.z) <= s.half && x >= s.x0 && x <= s.x1) return 'street';
  for (const a of ALLEYS) if (inR(a, x, z)) return 'alley';
  if (ax <= AVENUE.x1 + SIDEWALK && z >= AVENUE.z0 && z <= AVENUE.z1) return 'sidewalk';
  for (const s of STREETS) if (Math.abs(z - s.z) <= s.half + SIDEWALK && x >= s.x0 && x <= s.x1) return 'sidewalk';
  return 'lot';
}

/** extra height above the base terrain for the walkable surface */
export function surfaceLift(x, z) {
  const s = surfaceAt(x, z);
  return s === 'sidewalk' ? CURB : s === 'street' || s === 'alley' ? ROAD_LIFT : 0;
}

/** 1 inside the district (flat city ground), easing to 0 out in the hills */
export function cityMask(x, z, margin = 14) {
  const dx = Math.max(0, DISTRICT.x0 - x, x - DISTRICT.x1), dz = Math.max(0, DISTRICT.z0 - z, z - DISTRICT.z1);
  const d = Math.hypot(dx, dz);
  const t = Math.min(1, d / margin);
  return 1 - t * t * (3 - 2 * t);
}

// -------------------------------------------------------------------------------------- building slots
/**
 * Building slots along the avenue (front rows, facades facing the avenue) and the rear alleys (back rows).
 * Each: { x, z, ry, w, d, row } – origin at the middle of the facade on the street side; ry so that the
 * storefront.glb front (+z local) faces the street; w = facade width (10 m nominal, narrower fillers scale).
 */
let _slots = null;
export function buildingSlots() {
  if (_slots) return _slots;
  const out = [];
  const segs = [[STREET_SW[0].z1, AVENUE.z1 - 3], [STREET_SW[1].z1, STREET_SW[0].z0], [AVENUE.z0 + 3, STREET_SW[1].z0]];   // [z0, z1]
  const rows = [
    { side: -1, front: -10.2, row: 'front', obstacles: [LOTS.safehouse, LOTS.gas, LOTS.clinic, ...ALLEYS.filter((a) => a.x1 <= -10.2 && a.x0 >= -26)] },
    { side: 1, front: 10.2, row: 'front', obstacles: [LOTS.depot, LOTS.farHeart, LOTS.store, ...ALLEYS.filter((a) => a.x0 >= 10.2 && a.x1 <= 26)] },
    { side: -1, front: -30, row: 'back', obstacles: [LOTS.gasHeart, LOTS.gas] },
    { side: 1, front: 30, row: 'back', obstacles: [ALLEYS.find((a) => a.name === 'Depot Lane')] },
  ];
  for (const r of rows) {
    const obs = r.obstacles.map((o) => ({ z0: o.z0, z1: o.z1 })).sort((a, b) => b.z1 - a.z1);
    for (const [z0, z1] of segs) {
      let top = z1;
      while (top - z0 > 5.5) {
        let w = Math.min(10, top - z0);
        const hit = obs.find((o) => overlapZ(top - w, top, o.z0, o.z1));
        if (hit) {
          const room = top - hit.z1;                       // space above the obstacle
          if (room >= 5.5) w = Math.min(10, room);
          else { top = hit.z0; continue; }
        }
        const zc = top - w / 2;
        // facade faces the avenue / alley: west rows face +x, east rows face −x
        out.push({ x: r.front, z: zc, ry: r.side < 0 ? Math.PI / 2 : -Math.PI / 2, w, d: 10, row: r.row, side: r.side });
        top -= w;
      }
    }
  }
  _slots = out;
  return out;
}

/** axis-aligned footprint of a slot: { x0, x1, z0, z1 } */
export function slotRect(s) {
  const x0 = s.side < 0 ? s.x - s.d : s.x, x1 = s.side < 0 ? s.x : s.x + s.d;
  return { x0, x1, z0: s.z - s.w / 2, z1: s.z + s.w / 2 };
}

export function insideBuilding(x, z, pad = 0) {
  for (const s of buildingSlots()) if (inR(slotRect(s), x, z, pad)) return true;
  return false;
}

// -------------------------------------------------------------------------------------- walkable samples
let _walk = null;
/** grid of points on streets / alleys / sidewalks (2.5 m spacing) – spawn & deploy candidates */
export function walkablePoints() {
  if (_walk) return _walk;
  _walk = [];
  for (let x = DISTRICT.x0 + 1; x <= DISTRICT.x1 - 1; x += 2.5) {
    for (let z = DISTRICT.z0 + 1; z <= DISTRICT.z1 - 1; z += 2.5) {
      const s = surfaceAt(x, z);
      if ((s === 'street' || s === 'alley' || s === 'sidewalk') && !insideBuilding(x, z, 0.6)) _walk.push([x, z]);
    }
  }
  return _walk;
}

/** nearest walkable point to (x, z) – keeps deployed zombies out of buildings and inside the district */
export function snapWalkable(x, z) {
  const s = surfaceAt(x, z);
  if (s !== 'outside' && !insideBuilding(x, z, 0.4) && x > DISTRICT.x0 + 1 && x < DISTRICT.x1 - 1) return [x, z];
  let best = null, bd = Infinity;
  for (const p of walkablePoints()) { const d = (p[0] - x) ** 2 + (p[1] - z) ** 2; if (d < bd) { bd = d; best = p; } }
  return best ?? [0, 0];
}

/** is a saved position still somewhere you can stand in the city? */
export function isValidStandPoint(x, z) {
  return Number.isFinite(x) && Number.isFinite(z) && surfaceAt(x, z) !== 'outside' && !insideBuilding(x, z, 0.3)
    && x > DISTRICT.x0 + 1 && x < DISTRICT.x1 - 1 && z > DISTRICT.z0 + 1 && z < DISTRICT.z1 - 1;
}

// -------------------------------------------------------------------------------------- street furniture spots
/** crosswalk stripes: [{ x0, x1, z0, z1, along: 'x'|'z' }] – zebra bands across the avenue and the streets */
export function crosswalks() {
  const out = [];
  for (const s of STREETS) {
    for (const zs of [-1, 1]) out.push({ x0: AVENUE.x0, x1: AVENUE.x1, z0: zs < 0 ? s.z - s.half - SIDEWALK : s.z + s.half, z1: zs < 0 ? s.z - s.half : s.z + s.half + SIDEWALK, across: 'x' });
    for (const xs of [-1, 1]) out.push({ x0: xs < 0 ? AVENUE.x0 - SIDEWALK : AVENUE.x1, x1: xs < 0 ? AVENUE.x0 : AVENUE.x1 + SIDEWALK, z0: s.z - s.half, z1: s.z + s.half, across: 'z' });
  }
  return out;
}

export function streetlightSpots() {
  const out = [];
  for (let z = AVENUE.z1 - 8; z > AVENUE.z0 + 4; z -= 26) for (const side of [-1, 1]) {
    const zz = z + (side > 0 ? 13 : 0);
    if (STREET_SW.some((s) => zz > s.z0 - 1 && zz < s.z1 + 1)) continue;
    out.push({ x: side * (AVENUE.x1 + 0.6), z: zz, facing: -side });   // arm reaches over the road
  }
  for (const s of STREETS) for (let x = 16; x < 44; x += 22) for (const xs of [-1, 1]) for (const zs of [-1, 1]) {
    if ((xs + zs) % 2 === 0 && x > 30) continue;
    out.push({ x: xs * x, z: s.z + zs * (s.half + 0.6), facingZ: -zs });
  }
  return out;
}

/** traffic signals on the four corners of each intersection */
export function trafficLightSpots() {
  const out = [];
  for (const s of STREETS) for (const xs of [-1, 1]) for (const zs of [-1, 1]) out.push({ x: xs * (AVENUE.x1 + 0.9), z: s.z + zs * (s.half + 0.9), xs, zs });
  return out;
}

/** barricade lines (Jersey barriers) closing the district: [{ x, z, ry }] each a 3 m barrier */
let _barr = null;
let _seed = 1101;
const rnd = () => ((_seed = (_seed * 16807) % 2147483647) / 2147483647);   // deterministic: map + 3D agree
export function barricadeSpots() {
  if (_barr) return _barr;
  const out = _barr = [];
  const lineX = (x0, x1, z, jitter = 0.15) => { for (let x = x0 + 1.5; x <= x1 - 1.4; x += 3.05) out.push({ x, z: z + (rnd() - 0.5) * jitter, ry: (rnd() - 0.5) * 0.08 }); };
  const lineZ = (z0, z1, x, jitter = 0.15) => { for (let z = z0 + 1.5; z <= z1 - 1.4; z += 3.05) out.push({ x: x + (rnd() - 0.5) * jitter, z, ry: Math.PI / 2 + (rnd() - 0.5) * 0.08 }); };
  lineX(AVENUE.x0 - SIDEWALK, AVENUE.x1 + SIDEWALK, AVENUE.z1 - 1.2);          // north end of the avenue
  lineX(AVENUE.x0 - SIDEWALK, AVENUE.x1 + SIDEWALK, AVENUE.z0 + 1.2);          // south end
  for (const s of STREETS) for (const xs of [-1, 1]) lineZ(s.z - s.half - SIDEWALK, s.z + s.half + SIDEWALK, xs * (DISTRICT.x1 - 1.2));   // street ends
  for (const a of ALLEYS.filter((q) => q.name === 'West Alley' || q.name === 'East Alley')) { lineX(a.x0, a.x1, AVENUE.z1 - 1.2); lineX(a.x0, a.x1, AVENUE.z0 + 1.2); }
  lineZ(-74, -70, DISTRICT.x1 - 1.2);                                             // depot lane
  lineZ(LOTS.gasHeart.z0, LOTS.gasHeart.z1, LOTS.gasHeart.x0 + 0.4);              // behind the gas-station heart
  // the safehouse yard: fortified with barriers along 1st Street and the south fence line
  lineX(LOTS.safehouse.x0, LOTS.safehouse.x1 - 2.5, LOTS.safehouse.z1 - 0.6, 0.05);
  lineX(LOTS.safehouse.x0, LOTS.safehouse.x1 - 2.5, LOTS.safehouse.z0 + 0.6, 0.05);
  // the depot gate: barriers along the sidewalk with an opening in the middle
  lineZ(LOTS.depot.z0, -76, LOTS.depot.x0 + 0.5, 0.05); lineZ(-66, LOTS.depot.z1, LOTS.depot.x0 + 0.5, 0.05);
  return out;
}

/** cone + sawhorse dressing near the barricades and the depot gate */
export function coneSpots() {
  return [[-5.5, 57.5], [-2, 58.2], [3.5, 57.8], [6.2, 57], [-4.5, -201.5], [0.5, -202.2], [5.2, -201.8],
    [41.5, 3], [41.2, 9.5], [-41.4, 2.6], [-41.8, 9.8], [41.5, -135], [-41.6, -129], [11.6, -77.5], [11.4, -64.6], [12.6, -78.4],
    [-11.5, -2.8], [-11.8, -22.6], [2.2, -128], [-3.2, -136.4]];
}
export function sawhorseSpots() {
  return [{ x: 0, z: 56, ry: 0 }, { x: -1, z: -200, ry: 0.1 }, { x: 40, z: 6, ry: Math.PI / 2 }, { x: -40, z: -132, ry: Math.PI / 2 }, { x: 12, z: -71, ry: Math.PI / 2 }];
}

/** dumpsters in the alleys: [{ x, z, ry }] */
export function dumpsterSpots() {
  return [
    { x: -27.2, z: 48, ry: Math.PI / 2 }, { x: -27.2, z: -12, ry: Math.PI / 2 }, { x: -28.8, z: -44, ry: Math.PI / 2 }, { x: -27.4, z: -88, ry: Math.PI / 2 },
    { x: -28.6, z: -120, ry: Math.PI / 2 }, { x: -27.2, z: -190, ry: Math.PI / 2 },
    { x: 27.3, z: 50, ry: -Math.PI / 2 }, { x: 28.8, z: -12, ry: -Math.PI / 2 }, { x: 27.2, z: -46, ry: -Math.PI / 2 }, { x: 28.7, z: -92, ry: -Math.PI / 2 },
    { x: 27.3, z: -150, ry: -Math.PI / 2 }, { x: 28.6, z: -184, ry: -Math.PI / 2 },
    { x: -14, z: 35.2, ry: 0.05 }, { x: 15, z: -27.2, ry: 0 }, { x: -16, z: -97.2, ry: 0.1 }, { x: 18, z: -108.8, ry: 0 }, { x: 34, z: -71, ry: 0.1 },
  ];
}

/** abandoned police cruisers at the barricades / intersections */
export function policeCarSpots() {
  return [{ x: -3.5, z: 54.5, ry: 0.35 }, { x: 4.6, z: -198.5, ry: Math.PI - 0.4 }, { x: -36, z: 3.6, ry: Math.PI + 0.25 }, { x: 37, z: -134, ry: 0.2 }, { x: -2.4, z: -125.5, ry: Math.PI / 2 + 0.5 }];
}

/** invisible boundary walls (keep everyone inside the district): [{ x0, x1, z0, z1 }] */
export function boundaryWalls() {
  const t = 1.5, D = DISTRICT;
  return [{ x0: D.x0 - t, x1: D.x0, z0: D.z0 - t, z1: D.z1 + t }, { x0: D.x1, x1: D.x1 + t, z0: D.z0 - t, z1: D.z1 + t },
    { x0: D.x0, x1: D.x1, z0: D.z1, z1: D.z1 + t }, { x0: D.x0, x1: D.x1, z0: D.z0 - t, z1: D.z0 }];
}
