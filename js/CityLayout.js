// CityLayout.js – v1.1 Urban City District (v1.4: + the dense downtown core to the north): the single source of truth for streets, sidewalks, alleys, lots and
// building slots. Pure data + helpers (no Three.js) so the terrain, the props, the tactical map, zombie spawning
// and save validation all agree on exactly the same layout.
//
//   Main Avenue      4 lanes, x ∈ [-7.2, 7.2], runs north–south (z)           – north is −z (down the avenue)
//   1st Street       2 lanes at z = 6   (the safehouse corner)                – cross street with an intersection
//   Mill Street      2 lanes at z = −132 (the gas-station corner)
//   Rear alleys      x ∈ ±[26, 30] behind the avenue blocks, side alleys cut through to the avenue
//   Sidewalks        3 m, raised 15 cm (CURB); lots and building floors at street level 0
//   District edge    |x| ≤ 45, z ∈ [−206, 62] – Jersey barriers at every street end, invisible walls behind
//   v1.4 Downtown    |x| ≤ 82, z ∈ [62, 250]: Main Avenue runs on north, West / East Avenue at x = ∓60,
//                    Center / Union / Harbor Street at z = 70 / 140 / 210, mid-block cut-throughs, parked wrecks,
//                    the office tower (Main & Center) and the apartment tower (Main & Union)

export const CURB = 0.15, ROAD_LIFT = 0.03, SIDEWALK = 3;
export const DISTRICT = { x0: -45, x1: 45, z0: -206, z1: 62 };          // the original v1.1 district (south)
// v1.4: the dense downtown core north of the district (towers, three avenues, three cross streets)
export const DOWNTOWN = { x0: -82, x1: 82, z0: 62, z1: 250 };
// v1.7 residential neighbourhoods off the district's west (1st Street) and east (Mill Street) ends
export const WEST_SUBURB = { name: 'Maple Heights', x0: -130, x1: -45, z0: -42, z1: 42 };
export const EAST_SUBURB = { name: 'Elm Park', x0: 45, x1: 130, z0: -172, z1: -92 };
export const ZONES = [DISTRICT, DOWNTOWN, WEST_SUBURB, EAST_SUBURB];       // the playable city = union of these
export const BOUNDS = { x0: -130, x1: 130, z0: -206, z1: 250 };           // bounding box of the union (v1.7: suburbs)

// ------------------------------------------------------------------------------------------------- v1.7 countryside
// Route 9 leaves downtown through Main Avenue's north end and winds north through rolling hills, farmland and woods
// (Pine Creek sits at the far end). The countryside is NOT a city zone: the terrain stays hilly (cityMask = 0), but it
// is playable – walkable, valid for saves, walled at its edges.
export const COUNTRY = { name: 'Route 9 North', x0: -170, x1: 170, z0: 250, z1: 780 };
export const WORLD_BOUNDS = { x0: -400, x1: 400, z0: -360, z1: 790 };     // v2.0: the whole county – loop highway, Millbrook, Oakridge
export const HIGHWAY = { name: 'Route 9', half: 4.2, shoulder: 1.8, z0: 246, z1: 772 };
const sstep = (a, b, x) => { const t = Math.min(1, Math.max(0, (x - a) / (b - a))); return t * t * (3 - 2 * t); };
/** centre line of the country highway: straight out of downtown, two long S-bends, straight again into Pine Creek */
export function highwayX(z) {
  if (z <= 268) return 0;
  return 34 * Math.sin((z - 268) / 70) * sstep(268, 330, z) * (1 - sstep(600, 655, z));
}
/** v2.0: open land = anywhere inside the county bounds (Route 9 North, the loop, the east / west valleys) */
export function inCountry(x, z, pad = 0) { const W = WORLD_BOUNDS; return x > W.x0 - pad && x < W.x1 + pad && z > W.z0 - pad && z < W.z1 + pad; }
export function inNorthCountry(x, z, pad = 0) { return x > COUNTRY.x0 - pad && x < COUNTRY.x1 + pad && z > COUNTRY.z0 - pad && z < COUNTRY.z1 + pad; }
export function highwayDist(x, z) { return Math.abs(x - highwayX(z)); }
/** v1.7 farmland & farm (world rects / spots, shared by Environment, the countryside props, the map and loot) */
export const FIELDS = [
  { kind: 'corn', name: 'Corn field', x0: -112, x1: -40, z0: 290, z1: 352 },
  { kind: 'wheat', name: 'Wheat field', x0: 52, x1: 124, z0: 288, z1: 350 },
  { kind: 'pasture', name: 'Pasture', x0: -122, x1: -52, z0: 382, z1: 452 },
  { kind: 'wheat', name: 'Wheat field', x0: 72, x1: 142, z0: 404, z1: 462 },
];
export const WOODS = { x0: -168, x1: 168, z0: 522, z1: 650 };
export const CLEARINGS = [[-52, 497, 30], [70, 575, 16], [-95, 600, 14], [120, 540, 12]];   // [x, z, r] – the farm, and three in the woods
export const LOOKOUT = { x: 46, z: 380, r: 9, name: 'Valley Lookout' };
export const VALLEY = { x: 112, z: 392, r: 40, depth: 17 };

// ------------------------------------------------------------------------------------------------- v2.0 county roads
// A two-lane perimeter loop around the county, the south crossroads below Main Avenue, the east valley road (over the river
// into Millbrook) and the west hill road (up into Oakridge). Polylines are resampled every 2 m; Environment grades the
// terrain to a smoothed profile along them, Roads.js lays the asphalt. Pine Creek's Creek Street is part of the loop.
export const RIVER = { name: 'Bramble River', x: 236, amp: 16, period: 95, half: 8, depth: 6.5 };
export function riverX(z) { return RIVER.x + RIVER.amp * Math.sin(z / RIVER.period); }
const LOOP_X = 340, LOOP_S = -300, LOOP_N = 716;
const eastX = (z) => LOOP_X + 18 * Math.sin((z + 120) / 110);
const westX = (z) => -LOOP_X - 22 * Math.sin((z - 40) / 80) * (0.6 + 0.4 * Math.cos(z / 230));
const wig = (a, b, n, f) => Array.from({ length: n + 1 }, (_, i) => { const t = i / n; return f(a + (b - a) * t, t); });
export const ROADS = [
  { id: 'south', name: 'County Road 1', half: 3.8, shoulder: 1.6, pts: [[0, -204], [0, -240], [2, -270], [0, LOOP_S]] },
  { id: 'loopS', name: 'Perimeter Loop (south)', half: 3.8, shoulder: 1.6, loop: true,
    pts: [[westX(LOOP_S + 40), LOOP_S + 40], [-LOOP_X + 14, LOOP_S + 8], [-LOOP_X + 50, LOOP_S], ...wig(-LOOP_X + 90, LOOP_X - 90, 12, (x) => [x, LOOP_S + 6 * Math.sin(x / 70)]), [LOOP_X - 50, LOOP_S], [LOOP_X - 14, LOOP_S + 8], [eastX(LOOP_S + 40), LOOP_S + 40]] },
  { id: 'loopE', name: 'Perimeter Loop (east)', half: 3.8, shoulder: 1.6, loop: true,
    pts: [...wig(LOOP_S + 40, LOOP_N - 40, 26, (z) => [eastX(z), z]), [LOOP_X - 14, LOOP_N - 8], [LOOP_X - 50, LOOP_N]] },
  { id: 'loopNE', name: 'Perimeter Loop (north-east)', half: 3.8, shoulder: 1.6, loop: true,
    pts: [[LOOP_X - 50, LOOP_N], ...wig(LOOP_X - 90, 62, 7, (x) => [x, LOOP_N + 5 * Math.sin(x / 60) * Math.min(1, (x - 62) / 40)])] },
  { id: 'loopNW', name: 'Perimeter Loop (north-west)', half: 3.8, shoulder: 1.6, loop: true,
    pts: [...wig(-62, -LOOP_X + 90, 7, (x) => [x, LOOP_N + 5 * Math.sin(x / 60) * Math.min(1, (-62 - x) / 40)]), [-LOOP_X + 50, LOOP_N], [-LOOP_X + 14, LOOP_N - 8]] },
  { id: 'loopW', name: 'Perimeter Loop (west)', half: 3.8, shoulder: 1.6, loop: true,
    pts: [[-LOOP_X + 14, LOOP_N - 8], ...wig(LOOP_N - 40, LOOP_S + 40, 30, (z) => [westX(z), z])] },
  { id: 'east', name: 'Mill Valley Road', half: 3.8, shoulder: 1.6,
    pts: [[129, -132], [160, -132], [190, -126], ...wig(205, 300, 8, (x) => [x, -124 + (x - 205) * 0.62 + 6 * Math.sin((x - 205) / 30)]), [eastX(-62), -62]] },
  // v2.0 Stage D: Commerce Avenue (downtown's Center Street → the Commercial Strip → Mill Valley Road) and Yard Road
  // (County Road 1 → the Industrial & Rail Yard → the south loop)
  { id: 'commerce', name: 'Commerce Avenue', half: 4.2, shoulder: 1.4,
    pts: [[83, 70], [100, 70], [125, 62], [146, 40], [152, 0], [154, -40], [156, -80], [158, -110], [160, -131]] },
  { id: 'yard', name: 'Yard Road', half: 4.0, shoulder: 1.4,
    pts: [[0, -252], [40, -252], [120, -250], [175, -254], [200, -275], [206, -297]] },
  { id: 'west', name: 'Oakridge Hill Road', half: 3.6, shoulder: 1.4,
    pts: [[-129, 6], [-160, 6], [-185, 14], ...wig(-200, -300, 10, (x) => [x, 20 + (-200 - x) * 0.9 + 18 * Math.sin((-200 - x) / 22)]), [westX(120), 120]] },
];
// every road resampled every 2 m: [x, z, cumulative length]
for (const r of ROADS) {
  const out = []; let L = 0;
  for (let i = 0; i < r.pts.length - 1; i++) {
    const [ax, az] = r.pts[i], [bx, bz] = r.pts[i + 1], d = Math.hypot(bx - ax, bz - az), n = Math.max(1, Math.round(d / 2));
    for (let k = 0; k < n; k++) { const t = k / n; out.push([ax + (bx - ax) * t, az + (bz - az) * t, L + d * t]); }
    L += d;
  }
  const e = r.pts[r.pts.length - 1]; out.push([e[0], e[1], L]); r.samples = out; r.length = L;
  // Chaikin-smoothed corners: two passes on the sample chain (ends pinned)
  for (let pass = 0; pass < 3; pass++) for (let i = 1; i < out.length - 1; i++) { out[i][0] = (out[i - 1][0] + 2 * out[i][0] + out[i + 1][0]) / 4; out[i][1] = (out[i - 1][1] + 2 * out[i][1] + out[i + 1][1]) / 4; }
  // bridges: where the road crosses the river
  r.bridges = [];
  for (let i = 1; i < out.length; i++) {
    const a = out[i - 1][0] - riverX(out[i - 1][1]), b = out[i][0] - riverX(out[i][1]);
    if (Math.sign(a) !== Math.sign(b)) r.bridges.push({ i, s: out[i][2], span: 34, x: out[i][0], z: out[i][1] });
  }
}
export const BRIDGES = ROADS.flatMap((r) => r.bridges.map((b) => ({ ...b, road: r.id, half: r.half + r.shoulder })));
// spatial hash of road segments (24 m cells) for fast distance queries
const RCELL = 24, _rh = new Map();
for (const [ri, r] of ROADS.entries()) for (let i = 0; i < r.samples.length - 1; i++) {
  const [x, z] = r.samples[i], k = `${Math.floor(x / RCELL)},${Math.floor(z / RCELL)}`;
  (_rh.get(k) ?? _rh.set(k, []).get(k)).push(ri * 100000 + i);
}
/** nearest county road to (x, z): { d, road, i, t, s (metres along), x, z } or null beyond ~24 m */
export function roadQuery(x, z) {
  const cx = Math.floor(x / RCELL), cz = Math.floor(z / RCELL); let best = null;
  for (let a = -1; a <= 1; a++) for (let b = -1; b <= 1; b++) {
    for (const code of _rh.get(`${cx + a},${cz + b}`) ?? []) {
      const r = ROADS[Math.floor(code / 100000)], i = code % 100000, p = r.samples[i], q = r.samples[i + 1];
      const dx = q[0] - p[0], dz = q[1] - p[1], L2 = dx * dx + dz * dz || 1;
      const t = Math.max(0, Math.min(1, ((x - p[0]) * dx + (z - p[1]) * dz) / L2));
      const px = p[0] + dx * t, pz = p[1] + dz * t, d = Math.hypot(x - px, z - pz);
      if (!best || d < best.d) best = { d, road: r, i, t, s: p[2] + (q[2] - p[2]) * t, x: px, z: pz };
    }
  }
  return best;
}
/** on a bridge deck? returns the bridge or null */
export function bridgeAt(x, z) {
  const q = roadQuery(x, z); if (!q || q.d > q.road.half + q.road.shoulder + 0.4) return null;
  return q.road.bridges.find((b) => Math.abs(q.s - b.s) < b.span / 2) ?? null;
}

export const AVENUE = { name: 'Main Avenue', x0: -7.2, x1: 7.2, z0: -206, z1: 250 };
export const AVENUES = [
  AVENUE,
  { name: 'West Avenue', x0: -65, x1: -55, z0: 65.5, z1: 250, lanes: 2 },
  { name: 'East Avenue', x0: 55, x1: 65, z0: 65.5, z1: 250, lanes: 2 },
  // v1.7 residential cross lanes (2 lanes, north–south)
  { name: 'Oak Lane', x0: -92, x1: -86, z0: -42, z1: 42, lanes: 2, suburb: true },
  { name: 'Birch Lane', x0: 86, x1: 92, z0: -172, z1: -92, lanes: 2, suburb: true },
];
const DT_AVENUES = AVENUES.slice(0, 3);   // v1.7: the downtown dressing loops keep to the original three
export const STREETS = [
  { name: '1st Street', z: 6, half: 4.5, x0: -45, x1: 45 },
  { name: 'Mill Street', z: -132, half: 4.5, x0: -45, x1: 45 },
  { name: 'Center Street', z: 70, half: 4.5, x0: -82, x1: 82 },
  { name: 'Union Street', z: 140, half: 4.5, x0: -82, x1: 82 },
  { name: 'Harbor Street', z: 210, half: 4.5, x0: -82, x1: 82 },
  // v1.7: 1st Street runs on west into Maple Heights as Maple Street, Mill Street east into Elm Park as Elm Street
  { name: 'Maple Street', z: 6, half: 4.5, x0: -130, x1: -45, suburb: true },
  { name: 'Elm Street', z: -132, half: 4.5, x0: 45, x1: 130, suburb: true },
];
const DT_STREETS = STREETS.slice(2, 5);   // Center, Union, Harbor
const STREET_SW = STREETS.map((s) => ({ z0: s.z - s.half - SIDEWALK, z1: s.z + s.half + SIDEWALK }));   // street + its sidewalks
/** downtown block bands between the cross streets (z ranges where buildings stand) */
export const DT_BANDS = [[77.5, 132.5], [147.5, 202.5], [217.5, 247]];

// alleys (asphalt, no sidewalks). side alleys connect the avenue sidewalk to the rear alleys
export const ALLEYS = [
  { name: 'West Alley', x0: -30, x1: -26, z0: -206, z1: 250 },
  { name: 'East Alley', x0: 26, x1: 30, z0: -206, z1: 250 },
  // west side cut-throughs
  { x0: -26, x1: -10.2, z0: 34, z1: 38 }, { x0: -26, x1: -10.2, z0: -60, z1: -56 }, { x0: -26, x1: -10.2, z0: -100, z1: -96 }, { x0: -26, x1: -10.2, z0: -185, z1: -181 },
  // east side cut-throughs
  { x0: 10.2, x1: 26, z0: 34, z1: 38 }, { x0: 10.2, x1: 26, z0: -30, z1: -26 }, { x0: 10.2, x1: 26, z0: -110, z1: -106 }, { x0: 10.2, x1: 26, z0: -160, z1: -156 },
  // the depot's back lane runs out to the edge of the district
  { name: 'Depot Lane', x0: 26, x1: 44, z0: -74, z1: -70 },
  // v1.4 downtown mid-block cut-throughs: Main Avenue ↔ rear alleys ↔ West / East Avenue
  ...[[103, 107], [173, 177]].flatMap(([z0, z1]) => [
    { x0: -26, x1: -10.2, z0, z1 }, { x0: 10.2, x1: 26, z0, z1 }, { x0: -52, x1: -30, z0, z1 }, { x0: 30, x1: 52, z0, z1 }]),
  { name: 'Harbor Lane', x0: -52, x1: -30, z0: 236, z1: 240 }, { x0: 30, x1: 52, z0: 230, z1: 234 },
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
  // v1.3 two-storey buildings
  house2:    { x0: 10.2, x1: 24, z0: -46, z1: -32 },
  apartment: { x0: -23, x1: -10.2, z0: -50, z1: -34 },
  // v1.4 high-rise towers on downtown corners (small plazas around them)
  officeTower:    { x0: 10.2, x1: 26, z0: 77.5, z1: 100 },
  apartmentTower: { x0: -26, x1: -10.2, z0: 147.5, z1: 170 },
  // v1.5 the police precinct, across Main Avenue from Riverside Tower
  precinct:       { x0: 10.2, x1: 26, z0: 147.5, z1: 172 },
};

/**
 * v1.2: enterable buildings – model origin = middle of the front wall at street level (corner_store / clinic) or the
 * house centre (safehouse); ry turns the model's +Z front toward the avenue.
 */
export const ENTERABLE = {
  safehouse: { model: 'safehouse', name: 'Safehouse', x: -19, z: -9, ry: Math.PI / 2 },
  store:     { model: 'corner_store', name: 'Corner Market', x: 10.2, z: -8, ry: -Math.PI / 2 },
  clinic:    { model: 'clinic_interior', name: 'Clinic', x: -10.2, z: -71, ry: Math.PI / 2 },
  // v1.3: the house sits 2 m back from the sidewalk behind a little front yard; the apartment's balcony overhangs it
  house2:    { model: 'house_2story', name: 'Two-Storey House', x: 12.2, z: -39, ry: -Math.PI / 2 },
  apartment: { model: 'apartment_2story', name: 'Miller Building', x: -10.2, z: -42, ry: Math.PI / 2 },
  // v1.4 high-rises: front wall 1.5 m behind the sidewalk (entry plaza)
  officeTower:    { model: 'office_tower', name: 'Meridian Medical Plaza', x: 11.7, z: 88.75, ry: -Math.PI / 2, tower: true },
  apartmentTower: { model: 'apartment_tower', name: 'Riverside Tower', x: -11.7, z: 158.75, ry: Math.PI / 2, tower: true },
  // v1.5: single-storey station, 18 m along Main Avenue, a 1 m plaza in front (front wall at x = 11.2, facing −x)
  precinct:       { model: 'police_station', name: 'Police Precinct', x: 11.2, z: 159.75, ry: -Math.PI / 2 },
};

/**
 * v1.7 suburban houses (suburban_house.glb): origin = middle of the front wall at ground level, front = local +Z.
 * North of their street ry = π (front faces −z), south ry = 0. drive = the driveway strip { x, z0, z1 } (2.8 m wide),
 * tint = siding colour, yard = back-yard fence rectangle.
 */
const H_ = (id, x, z, ry, driveX, street, tint) => {
  const front = z, back = ry === 0 ? z - 10 : z + 10, sw = ry === 0 ? z + 4 : z - 4;   // sidewalk edge is 4 m in front
  const edge = street.z0 !== undefined ? null : null;
  return { id, x, z, ry, street: street.name, tint,
    drive: { x: driveX, z0: Math.min(sw, ry === 0 ? back + 2.5 : back - 2.5), z1: Math.max(sw, ry === 0 ? back + 2.5 : back - 2.5) },
    yard: { x0: x - 7, x1: x + 7, z0: Math.min(back, ry === 0 ? back - 13 : back + 13), z1: Math.max(back, ry === 0 ? back - 13 : back + 13) },
    walk: { x: x + (ry === 0 ? 2 : -2), z0: Math.min(front, sw), z1: Math.max(front, sw) }, sidewalk: sw };
};
const MAPLE = { name: 'Maple Street' }, ELM = { name: 'Elm Street' };
export const HOUSES = [
  H_('suburb1', -57, 17.5, Math.PI, -49, MAPLE, [0.78, 0.86, 0.95]), H_('suburb2', -74, 17.5, Math.PI, -66, MAPLE, [0.95, 0.9, 0.72]),
  H_('suburb3', -104, 17.5, Math.PI, -112, MAPLE, [0.86, 0.95, 0.84]), H_('suburb4', -62, -5.5, 0, -52, MAPLE, [1.0, 0.84, 0.8]),
  H_('suburb5', -110, -5.5, 0, -100, MAPLE, [0.9, 0.9, 0.92]),
  H_('suburb6', 60, -120.5, Math.PI, 50, ELM, [0.95, 0.88, 0.8]), H_('suburb7', 74, -120.5, Math.PI, 81.5, ELM, [0.8, 0.9, 0.86]),
  H_('suburb8', 108, -120.5, Math.PI, 117, ELM, [0.92, 0.8, 0.86]), H_('suburb9', 66, -143.5, 0, 56, ELM, [0.84, 0.88, 1.0]),
];
for (const h of HOUSES) ENTERABLE[h.id] = { model: 'suburban_house', name: `${h.street} house`, x: h.x, z: h.z, ry: h.ry, suburb: true };

/** v1.7 outer landmarks: loaded only when you come near (LandmarkLoader), saved by id. Front = local +Z. body = local proxy box(es). */
// v1.7 Pine Creek: a one-street town where Route 9 (straight here, x = 0) meets Creek Street
export const PINE_CREEK = { name: 'Pine Creek', x0: -66, x1: 66, z0: 664, z1: 772 };
export const CREEK_ST = { name: 'Creek Street', z: 716, half: 4, x0: -62, x1: 62 };
export const TOWN_WALK = 2.6;   // sidewalk width
export function inTown(x, z, m = 0) { return x >= PINE_CREEK.x0 - m && x <= PINE_CREEK.x1 + m && z >= PINE_CREEK.z0 - m && z <= PINE_CREEK.z1 + m; }
export function townSurface(x, z) {
  if (!inTown(x, z)) return null;
  const ax = Math.abs(x - highwayX(z)), dz = Math.abs(z - CREEK_ST.z), onSt = x >= CREEK_ST.x0 && x <= CREEK_ST.x1;
  if (ax <= HIGHWAY.half || (onSt && dz <= CREEK_ST.half)) return 'street';
  if (ax <= HIGHWAY.half + TOWN_WALK || (onSt && dz <= CREEK_ST.half + TOWN_WALK)) return 'sidewalk';
  return null;
}

// v2.0 Millbrook: a riverside mill town on Mill Valley Road, east of the Bramble River
export const MILLBROOK = { name: 'Millbrook', x0: 252, x1: 358, z0: -108, z1: -30 };   // x1 takes in the loop where Mill Valley Road meets it
export const DOCKS = [{ x0: 228, x1: 256, z0: -64, z1: -60 }, { x0: 224, x1: 232, z0: -74, z1: -50 }];   // the pier and its T-head
export function inMillbrook(x, z, m = 0) { const M = MILLBROOK; return x >= M.x0 - m && x <= M.x1 + m && z >= M.z0 - m && z <= M.z1 + m; }
export function dockAt(x, z) { return DOCKS.some((d) => x >= d.x0 && x <= d.x1 && z >= d.z0 && z <= d.z1); }

// v2.0 Oakridge: a logging & lookout town up in the western pine ridges, where Oakridge Hill Road meets the west loop
export const OAKRIDGE = { name: 'Oakridge', x0: -388, x1: -292, z0: 78, z1: 178 };
export function inOakridge(x, z, m = 0) { const O = OAKRIDGE; return x >= O.x0 - m && x <= O.x1 + m && z >= O.z0 - m && z <= O.z1 + m; }
export const LOG_YARD = { x0: -384, x1: -368, z0: 88, z1: 172 };

// v2.0 Stage D: the central city grows south (Industrial & Rail Yard) and east (Commercial Strip & Pharmacy). Both are
// level with the city (y 0) and reached by their own roads.
export const INDUSTRIAL = { name: 'Industrial & Rail Yard', x0: 22, x1: 196, z0: -288, z1: -214 };
export const COMMERCIAL = { name: 'Commercial Strip', x0: 120, x1: 200, z0: -62, z1: 42 };
export const FLAT_ZONES = [INDUSTRIAL, COMMERCIAL];
export const RAIL = { z: -226, x0: 24, x1: 194 };
export function inZone(Z, x, z, m = 0) { return x >= Z.x0 - m && x <= Z.x1 + m && z >= Z.z0 - m && z <= Z.z1 + m; }

export const OUTER_LANDMARKS = [
  { id: 'farmhouse', model: 'farmhouse_base', name: 'Ridge Farmhouse', x: -44, z: 486, ry: Math.PI / 2, body: [{ x0: -6, x1: 6, z0: -9, z1: 0, h: 9 }] },
  // v1.7 Pine Creek – streamed the same way (store2 shares corner_store.glb with downtown, so it is never released)
  { id: 'diner', model: 'diner_cafe', name: "Rosie's Diner", town: true, x: -22, z: 690, ry: Math.PI / 2, body: [{ x0: -7, x1: 7, z0: -11, z1: 0, h: 5.5 }] },
  { id: 'hardware', model: 'hardware_store', name: 'Pine Creek Hardware', town: true, x: 22, z: 690, ry: -Math.PI / 2, body: [{ x0: -8, x1: 8, z0: -14, z1: 0, h: 6 }] },
  { id: 'store2', model: 'corner_store', name: 'Pine Creek General', town: true, keep: true, x: 22, z: 742, ry: -Math.PI / 2, body: [{ x0: -5.5, x1: 5.5, z0: -10, z1: 0, h: 3.6 }] },
  // v2.0 Millbrook (mb_diner / mb_store / mb_house reuse existing models; LandmarkLoader only frees a model nobody else holds)
  { id: 'mill', model: 'mill_warehouse', name: 'Mill Warehouse', mill: true, x: 272, z: -65.5, ry: Math.PI, body: [{ x0: -10, x1: 10, z0: -16, z1: 0, h: 10 }, { x0: -12.4, x1: -10.4, z0: -15, z1: -13, h: 18 }] },
  { id: 'mb_diner', model: 'diner_cafe', name: 'Dockside Diner', mill: true, x: 306, z: -72, ry: 0, body: [{ x0: -7, x1: 7, z0: -11, z1: 0, h: 5.5 }] },
  { id: 'mb_store', model: 'corner_store', name: 'Millbrook Grocer', mill: true, keep: true, x: 278, z: -87, ry: 0, body: [{ x0: -5.5, x1: 5.5, z0: -10, z1: 0, h: 3.6 }] },
  { id: 'mb_house', model: 'house_2story', name: 'River House', mill: true, keep: true, x: 310, z: -58, ry: Math.PI, body: [{ x0: -7, x1: 7, z0: -12, z1: 0, h: 7 }] },
  // v2.0 Oakridge (the cabins reuse suburban_house.glb, which the suburbs hold – never freed)
  { id: 'ranger', model: 'ranger_station', name: 'Ranger Station & Fire Tower', oak: true, x: -322, z: 114, ry: Math.PI, body: [{ x0: -6, x1: 6, z0: -10, z1: 0, h: 6 }, { x0: -14.6, x1: -9.4, z0: -9.6, z1: -2.4, h: 12 }] },
  { id: 'oak_cabin1', model: 'suburban_house', name: 'Hillside Cabin', oak: true, keep: true, x: -312, z: 160, ry: Math.PI, body: [{ x0: -6, x1: 6, z0: -10, z1: 0, h: 6 }] },
  { id: 'oak_cabin2', model: 'suburban_house', name: 'Ridge Cabin', oak: true, keep: true, x: -335, z: 160, ry: Math.PI, body: [{ x0: -6, x1: 6, z0: -10, z1: 0, h: 6 }] },
  // v2.0 Stage D (shared models stay resident; the freight warehouse is a second mill_warehouse.glb)
  { id: 'freight', model: 'mill_warehouse', name: 'Freight Warehouse', ind: true, x: 110, z: -259, ry: 0, body: [{ x0: -10, x1: 10, z0: -16, z1: 0, h: 10 }, { x0: -12.4, x1: -10.4, z0: -15, z1: -13, h: 18 }] },
  { id: 'pharmacy', model: 'clinic_interior', name: 'County Pharmacy', com: true, keep: true, x: 138, z: 10, ry: Math.PI / 2, body: [{ x0: -6, x1: 6, z0: -11, z1: 0, h: 4 }] },
  { id: 'stripmart', model: 'corner_store', name: 'Strip Mart', com: true, keep: true, x: 142, z: -30, ry: Math.PI / 2, body: [{ x0: -5.5, x1: 5.5, z0: -10, z1: 0, h: 3.6 }] },
  { id: 'aptA', model: 'apartment_2story', name: 'Commerce Apartments A', com: true, keep: true, x: 162, z: 20, ry: -Math.PI / 2, body: [{ x0: -6, x1: 6, z0: -10, z1: 0, h: 7.5 }] },
  { id: 'aptB', model: 'apartment_2story', name: 'Commerce Apartments B', com: true, keep: true, x: 164, z: -20, ry: -Math.PI / 2, body: [{ x0: -6, x1: 6, z0: -10, z1: 0, h: 7.5 }] },
  { id: 'barn', model: 'red_barn', name: 'Red Barn', x: -48, z: 510, ry: Math.PI / 2, body: [{ x0: -7, x1: 7, z0: -16, z1: 0, h: 8.6 }, { x0: 7.5, x1: 12.3, z0: -8.4, z1: -3.6, h: 13 }] },
];

/** v1.5: the three drivable police cruisers (VehicleSystem yaw: nose = (cos yaw, −sin yaw)) */
export const CRUISERS = [
  { name: 'Precinct cruiser', x: 5.0, z: 156.5, yaw: Math.PI / 2 },          // at the curb outside the precinct, nose south
  { name: 'West Avenue cruiser', x: -56.6, z: 124, yaw: -Math.PI / 2 },     // nose north
  { name: 'East Avenue cruiser', x: 63.4, z: 186, yaw: Math.PI / 2 },
];
/** v1.5: armoured riot zombies – the precinct, the north barricades, the towers, the old south roadblock */
export function riotSpots() {
  return [[7.8, 153], [8.2, 166], [-2.5, 237], [3.5, 236], [16.4, 104.5], [-8.2, 146], [60, 236], [2.4, -192]];
}

const inR = (r, x, z, pad = 0) => x > r.x0 - pad && x < r.x1 + pad && z > r.z0 - pad && z < r.z1 + pad;
const inRi = (r, x, z) => x >= r.x0 && x <= r.x1 && z >= r.z0 && z <= r.z1;
const overlapZ = (a0, a1, b0, b1) => a0 < b1 && b0 < a1;

/** v1.4: inside the playable city (union of zones); pad > 0 grows, pad < 0 shrinks */
export function inCity(x, z, pad = 0) { return ZONES.some((r) => inR(r, x, z, pad)); }
/** v1.7: anywhere the player may stand (city zones or the countryside) */
export function inWorld(x, z, pad = 0) { return inCity(x, z, pad) || inCountry(x, z, pad); }

const streetRect = (s) => ({ x0: s.x0, x1: s.x1, z0: s.z - s.half, z1: s.z + s.half });
const avenueBands = (a) => [{ x0: a.x0 - SIDEWALK, x1: a.x0, z0: a.z0, z1: a.z1 }, { x0: a.x1, x1: a.x1 + SIDEWALK, z0: a.z0, z1: a.z1 }];
const streetBands = (s) => [{ x0: s.x0, x1: s.x1, z0: s.z - s.half - SIDEWALK, z1: s.z - s.half }, { x0: s.x0, x1: s.x1, z0: s.z + s.half, z1: s.z + s.half + SIDEWALK }];

/** subtract rect b from every rect in list (axis-aligned; up to 4 pieces each) */
function subtract(list, b) {
  const out = [];
  for (const a of list) {
    if (!(a.x0 < b.x1 && b.x0 < a.x1 && a.z0 < b.z1 && b.z0 < a.z1)) { out.push(a); continue; }
    if (a.z0 < b.z0) out.push({ ...a, z1: b.z0 });
    if (a.z1 > b.z1) out.push({ ...a, z0: b.z1 });
    const z0 = Math.max(a.z0, b.z0), z1 = Math.min(a.z1, b.z1);
    if (a.x0 < b.x0) out.push({ ...a, x1: b.x0, z0, z1 });
    if (a.x1 > b.x1) out.push({ ...a, x0: b.x1, z0, z1 });
  }
  return out.filter((r) => r.x1 - r.x0 > 0.01 && r.z1 - r.z0 > 0.01);
}

/** v1.4: asphalt rects – avenues, cross streets (cut around the avenues) and alleys */
export function roadRects() {
  const out = AVENUES.map((a) => ({ x0: a.x0, x1: a.x1, z0: a.z0, z1: a.z1 }));
  for (const s of STREETS) { let p = [streetRect(s)]; for (const a of AVENUES) p = subtract(p, a); out.push(...p); }
  for (const a of ALLEYS) out.push({ x0: a.x0, x1: a.x1, z0: a.z0, z1: a.z1 });
  return out;
}

/** v1.4: raised sidewalk strips – avenue sidewalks cut by the streets, street sidewalks cut by the avenues */
let _sw = null;
export function sidewalkRects() {
  if (_sw) return _sw;
  const roads = [...AVENUES, ...STREETS.map(streetRect)];
  const out = [];
  for (const a of AVENUES) { let p = avenueBands(a); for (const r of roads) p = subtract(p, r); out.push(...p); }
  for (const s of STREETS) {
    let p = streetBands(s);
    for (const r of roads) p = subtract(p, r);
    for (const a of AVENUES) for (const b of avenueBands(a)) p = subtract(p, b);
    out.push(...p);
  }
  return (_sw = out);
}

/** 'street' | 'alley' | 'sidewalk' | 'lot' | 'outside' */
export function surfaceAt(x, z) {
  if (!inCity(x, z, 0.5)) {
    if (!inCountry(x, z, 0.5)) return 'outside';
    const ts = townSurface(x, z); if (ts) return ts;                                // v1.7 Pine Creek
    const rq = roadQuery(x, z); if (rq && rq.d <= rq.road.half) return 'street';     // v2.0 county roads
    if (z >= HIGHWAY.z0 && highwayDist(x, z) <= HIGHWAY.half) return 'street';   // v1.7 Route 9
    return 'country';
  }
  for (const a of AVENUES) if (inRi(a, x, z)) return 'street';
  for (const s of STREETS) if (Math.abs(z - s.z) <= s.half && x >= s.x0 && x <= s.x1) return 'street';
  for (const a of ALLEYS) if (inR(a, x, z)) return 'alley';
  for (const a of AVENUES) if (x >= a.x0 - SIDEWALK && x <= a.x1 + SIDEWALK && z >= a.z0 && z <= a.z1) return 'sidewalk';
  for (const s of STREETS) if (Math.abs(z - s.z) <= s.half + SIDEWALK && x >= s.x0 && x <= s.x1) return 'sidewalk';
  return 'lot';
}

/** extra height above the base terrain for the walkable surface */
export function surfaceLift(x, z) {
  const s = surfaceAt(x, z);
  return s === 'sidewalk' ? CURB : s === 'street' || s === 'alley' ? ROAD_LIFT : 0;
}

/** 1 inside the city (flat ground), easing to 0 out in the hills */
export function cityMask(x, z, margin = 14) {
  let d = Infinity;
  for (const Z of ZONES) {
    const dx = Math.max(0, Z.x0 - x, x - Z.x1), dz = Math.max(0, Z.z0 - z, z - Z.z1);
    d = Math.min(d, Math.hypot(dx, dz));
    if (d === 0) return 1;
  }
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
  const OLD = [[STREET_SW[0].z1, 59], [STREET_SW[1].z1, STREET_SW[0].z0], [AVENUE.z0 + 3, STREET_SW[1].z0]];   // [z0, z1] – v1.1 district
  const cut = (x0, x1) => ALLEYS.filter((a) => a.x0 >= x0 - 0.01 && a.x1 <= x1 + 0.01 && a.z1 - a.z0 < 30);
  const rows = [
    { side: -1, front: -10.2, row: 'front', segs: OLD, obstacles: [LOTS.safehouse, LOTS.gas, LOTS.clinic, LOTS.apartment, ...ALLEYS.filter((a) => a.x1 <= -10.2 && a.x0 >= -26 && a.z1 < 62)] },
    { side: 1, front: 10.2, row: 'front', segs: OLD, obstacles: [LOTS.depot, LOTS.farHeart, LOTS.store, LOTS.house2, ...ALLEYS.filter((a) => a.x0 >= 10.2 && a.x1 <= 26 && a.z1 < 62)] },
    { side: -1, front: -30, row: 'back', segs: OLD, obstacles: [LOTS.gasHeart, LOTS.gas] },
    { side: 1, front: 30, row: 'back', segs: OLD, obstacles: [ALLEYS.find((a) => a.name === 'Depot Lane')] },
    // v1.4 downtown rows (appended after the old ones so the v1.1 slots keep their order and tints)
    { side: -1, front: -10.2, row: 'front', segs: DT_BANDS, obstacles: [LOTS.apartmentTower, ...cut(-26, -10.2)], dt: true },
    { side: 1, front: 10.2, row: 'front', segs: DT_BANDS, obstacles: [LOTS.officeTower, LOTS.precinct, ...cut(10.2, 26)], dt: true },
    { side: -1, front: -30, row: 'back', segs: DT_BANDS, obstacles: cut(-52, -30), dt: true },
    { side: 1, front: 30, row: 'back', segs: DT_BANDS, obstacles: cut(30, 52), dt: true },
    { side: 1, front: -52, row: 'front', segs: DT_BANDS, obstacles: cut(-52, -30), dt: true },    // West Avenue, east side
    { side: -1, front: 52, row: 'front', segs: DT_BANDS, obstacles: cut(30, 52), dt: true },      // East Avenue, west side
    { side: -1, front: -68, row: 'front', segs: DT_BANDS, obstacles: [], dt: true },               // West Avenue, west side
    { side: 1, front: 68, row: 'front', segs: DT_BANDS, obstacles: [], dt: true },                 // East Avenue, east side
  ];
  for (const r of rows) {
    const obs = r.obstacles.map((o) => ({ z0: o.z0, z1: o.z1 })).sort((a, b) => b.z1 - a.z1);
    for (const [z0, z1] of r.segs) {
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
        // facade faces its street: side −1 rows face +x, side +1 rows face −x
        const s = { x: r.front, z: zc, ry: r.side < 0 ? Math.PI / 2 : -Math.PI / 2, w, d: 10, row: r.row, side: r.side };
        if (r.dt) s.dt = true;
        out.push(s);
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
  for (let x = BOUNDS.x0 + 1; x <= BOUNDS.x1 - 1; x += 2.5) {
    for (let z = BOUNDS.z0 + 1; z <= BOUNDS.z1 - 1; z += 2.5) {
      if (!inCity(x, z, -1)) continue;
      const s = surfaceAt(x, z);
      if ((s === 'street' || s === 'alley' || s === 'sidewalk') && !insideBuilding(x, z, 0.6)) _walk.push([x, z]);
    }
  }
  for (let z = 252; z < HIGHWAY.z1 - 2; z += 2.5) for (const o of [-2.5, 0, 2.5]) _walk.push([highwayX(z) + o, z]);   // v1.7 Route 9
  for (const r of ROADS) for (let i = 0; i < r.samples.length; i += 2) _walk.push([r.samples[i][0], r.samples[i][1]]);   // v2.0 county roads
  return _walk;
}

/** nearest walkable point to (x, z) – keeps deployed zombies out of buildings and inside the district */
export function snapWalkable(x, z) {
  if (!inCity(x, z, 0.5) && inCountry(x, z, -1)) return [x, z];   // v1.7: open country – anywhere is fine
  const s = surfaceAt(x, z);
  if (s !== 'outside' && !insideBuilding(x, z, 0.4) && inCity(x, z, -1)) return [x, z];
  let best = null, bd = Infinity;
  for (const p of walkablePoints()) { const d = (p[0] - x) ** 2 + (p[1] - z) ** 2; if (d < bd) { bd = d; best = p; } }
  return best ?? [0, 0];
}

/** is a saved position still somewhere you can stand in the city? */
export function isValidStandPoint(x, z) {
  if (Number.isFinite(x) && Number.isFinite(z) && !inCity(x, z, 0.5) && inCountry(x, z, -1)) return true;   // v1.7
  return Number.isFinite(x) && Number.isFinite(z) && surfaceAt(x, z) !== 'outside' && !insideBuilding(x, z, 0.3)
    && inCity(x, z, -1);
}

// -------------------------------------------------------------------------------------- street furniture spots
/** crosswalk stripes: [{ x0, x1, z0, z1, across, side }] – zebra bands at every avenue × street intersection */
export function crosswalks() {
  const out = [];
  for (const s of STREETS) for (const A of AVENUES) {
    if (s.z + s.half < A.z0 - 0.1 || s.z - s.half > A.z1 + 0.1 || s.x0 > A.x0 || s.x1 < A.x1) continue;
    for (const zs of [-1, 1]) {
      const z0 = zs < 0 ? s.z - s.half - SIDEWALK : s.z + s.half, z1 = zs < 0 ? s.z - s.half : s.z + s.half + SIDEWALK;
      if (z0 < A.z0 - 0.1) continue;                       // T-junction: no avenue on that side
      out.push({ x0: A.x0, x1: A.x1, z0, z1, across: 'x', side: zs });
    }
    for (const xs of [-1, 1]) out.push({ x0: xs < 0 ? A.x0 - SIDEWALK : A.x1, x1: xs < 0 ? A.x0 : A.x1 + SIDEWALK, z0: s.z - s.half, z1: s.z + s.half, across: 'z', side: xs });
  }
  return out;
}

const nearStreet = (z, m) => STREET_SW.some((s) => z > s.z0 - m && z < s.z1 + m);
const nearAvenue = (x, m) => AVENUES.some((a) => x > a.x0 - SIDEWALK - m && x < a.x1 + SIDEWALK + m);

export function streetlightSpots() {
  const out = [];
  // v1.1 district (kept exactly)
  for (let z = 62 - 8; z > AVENUE.z0 + 4; z -= 26) for (const side of [-1, 1]) {
    const zz = z + (side > 0 ? 13 : 0);
    if (STREET_SW.some((s) => zz > s.z0 - 1 && zz < s.z1 + 1)) continue;
    out.push({ x: side * (AVENUE.x1 + 0.6), z: zz, facing: -side });   // arm reaches over the road
  }
  for (const s of STREETS.slice(0, 2)) for (let x = 16; x < 44; x += 22) for (const xs of [-1, 1]) for (const zs of [-1, 1]) {
    if ((xs + zs) % 2 === 0 && x > 30) continue;
    out.push({ x: xs * x, z: s.z + zs * (s.half + 0.6), facingZ: -zs });
  }
  // v1.4 downtown: every avenue north of z 62, every downtown street
  for (const A of DT_AVENUES) for (let z = 84; z < A.z1 - 3; z += 22) for (const side of [-1, 1]) {
    const zz = z + (side > 0 ? 11 : 0);
    if (zz < A.z0 + 12 || zz > A.z1 - 3 || nearStreet(zz, 1)) continue;
    out.push({ x: side < 0 ? A.x0 - 0.6 : A.x1 + 0.6, z: zz, facing: -side });
  }
  for (const s of DT_STREETS) for (const x0 of [17, 39, 76]) for (const xs of [-1, 1]) for (const zs of [-1, 1]) {
    const x = xs * (x0 + (zs > 0 ? 3 : 0));
    if (nearAvenue(x, 1) || ALLEYS.some((a) => a.z1 - a.z0 > 100 && x > a.x0 - 1 && x < a.x1 + 1)) continue;
    out.push({ x, z: s.z + zs * (s.half + 0.6), facingZ: -zs });
  }
  // v1.7 suburbs: a lamp every ~24 m, alternating sides, clear of driveways and the cross lanes
  const drives = HOUSES.map((h) => h.drive.x);
  for (const s of STREETS.filter((q) => q.suburb)) for (let x = s.x0 + 9, k = 0; x < s.x1 - 6; x += 24, k++) {
    const zs = k % 2 ? 1 : -1;
    if (nearAvenue(x, 2) || drives.some((d) => Math.abs(d - x) < 3)) continue;
    out.push({ x, z: s.z + zs * (s.half + 0.6), facingZ: -zs });
  }
  for (const A of AVENUES.filter((q) => q.suburb)) for (let z = A.z0 + 10, k = 0; z < A.z1 - 6; z += 24, k++) {
    if (nearStreet(z, 2)) continue;
    const side = k % 2 ? 1 : -1;
    out.push({ x: side < 0 ? A.x0 - 0.6 : A.x1 + 0.6, z, facing: -side });
  }
  return out;
}

/**
 * v1.5.1: every streetlight's deterministic state – 'on' (~45 %), 'flicker' (~25 %, shorting) or 'off' (~30 %, broken) –
 * plus its tint (sodium amber or cool-white LED) and the lamp head's position. Lamps by the landmarks (safehouse corner,
 * precinct, gas station, the towers) and at crosswalks are always lit; the rest are dealt out by a fixed hash so the same
 * corners are dark every game.
 */
let _lampStates = null;
export function streetlightStates() {
  if (_lampStates) return _lampStates;
  const hash = (x, z, k) => { const v = Math.sin(x * 12.9898 + z * 78.233 + k * 37.719) * 43758.5453; return v - Math.floor(v); };
  const LANDMARKS = [[-12, -9, 24], [-12, -150, 26], [9, 160, 26], [9, 88, 18], [-9, 158, 18], [-12, -72, 14]];   // [x, z, radius]
  const cross = crosswalks().map((c) => [(c.x0 + c.x1) / 2, (c.z0 + c.z1) / 2]);
  const spots = streetlightSpots();
  const out = spots.map((sp, i) => {
    const yaw = sp.facing !== undefined ? (sp.facing > 0 ? 0 : Math.PI) : (sp.facingZ > 0 ? -Math.PI / 2 : Math.PI / 2);   // = Environment's pole yaw
    const hx = sp.x + Math.cos(yaw) * 2.3, hz = sp.z - Math.sin(yaw) * 2.3;                                               // head at local (2.3, 7.3, 0)
    const forced = LANDMARKS.some(([x, z, r]) => Math.hypot(hx - x, hz - z) < r) || cross.some(([x, z]) => Math.hypot(hx - x, hz - z) < 9);
    const white = hash(sp.x, sp.z, 2) < (sp.z > 62 ? 0.5 : 0.22);   // downtown went LED first
    return { ...sp, i, yaw, head: { x: hx, y: 7.28, z: hz }, forced, h: hash(sp.x, sp.z, 1), white, phase: hash(sp.x, sp.z, 3) * 100, state: 'on' };
  });
  const T = out.length, nOff = Math.round(T * 0.30), nFl = Math.round(T * 0.25);
  const rest = out.filter((l) => !l.forced).sort((a, b) => a.h - b.h);
  rest.forEach((l, k) => { l.state = k < nOff ? 'off' : k < nOff + nFl ? 'flicker' : 'on'; });
  return (_lampStates = out);
}

/** traffic signals on the four corners of each intersection */
export function trafficLightSpots() {
  const out = [];
  for (const s of STREETS.slice(0, 2)) for (const xs of [-1, 1]) for (const zs of [-1, 1]) out.push({ x: xs * (AVENUE.x1 + 0.9), z: s.z + zs * (s.half + 0.9), xs, zs });
  for (const s of DT_STREETS) for (const A of DT_AVENUES) for (const xs of [-1, 1]) for (const zs of [-1, 1]) {
    if (A !== AVENUE && zs < 0 && xs > 0) continue;   // T-junctions: three corners
    out.push({ x: xs < 0 ? A.x0 - 0.9 : A.x1 + 0.9, z: s.z + zs * (s.half + 0.9), xs, zs, w: A.x1 - A.x0 });
  }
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
  // v1.7: Main Avenue's north end is open – it becomes Route 9 into the countryside
  // v2.0: Main Avenue's south end is open too – County Road 1 to the south crossroads
  for (const s of STREETS.slice(0, 2)) for (const xs of [-1, 1]) {   // street ends (v1.7: 1st Street west / Mill Street east now open onto the suburbs)
    if ((s.name === '1st Street' && xs < 0) || (s.name === 'Mill Street' && xs > 0)) continue;
    lineZ(s.z - s.half - SIDEWALK, s.z + s.half + SIDEWALK, xs * (DISTRICT.x1 - 1.2));
  }
  // v1.7: the suburbs' own dead ends
  // v2.0: Maple Street runs on west (Oakridge Hill Road) and Elm Street east (Mill Valley Road) – no dead ends any more
  for (const A of AVENUES.filter((q) => q.suburb)) { lineX(A.x0 - SIDEWALK, A.x1 + SIDEWALK, A.z1 - 1.2); lineX(A.x0 - SIDEWALK, A.x1 + SIDEWALK, A.z0 + 1.2); }
  for (const a of ALLEYS.filter((q) => q.name === 'West Alley' || q.name === 'East Alley')) { lineX(a.x0, a.x1, a.z1 - 1.2); lineX(a.x0, a.x1, a.z0 + 1.2); }
  lineZ(-74, -70, DISTRICT.x1 - 1.2);                                             // depot lane
  lineZ(LOTS.gasHeart.z0, LOTS.gasHeart.z1, LOTS.gasHeart.x0 + 0.4);              // behind the gas-station heart
  // the safehouse yard: fortified with barriers along 1st Street and the south fence line
  lineX(LOTS.safehouse.x0, LOTS.safehouse.x1 - 2.5, LOTS.safehouse.z1 - 0.6, 0.05);
  lineX(LOTS.safehouse.x0, LOTS.safehouse.x1 - 2.5, LOTS.safehouse.z0 + 0.6, 0.05);
  // the depot gate: barriers along the sidewalk with an opening in the middle
  lineZ(LOTS.depot.z0, -76, LOTS.depot.x0 + 0.5, 0.05); lineZ(-66, LOTS.depot.z1, LOTS.depot.x0 + 0.5, 0.05);
  // v1.4 downtown: side avenues' north ends, the Harbor Lane dead ends
  for (const A of DT_AVENUES.slice(1)) lineX(A.x0 - SIDEWALK, A.x1 + SIDEWALK, A.z1 - 1.2);
  for (const s of DT_STREETS) for (const xs of [-1, 1]) if (!(s.name === 'Center Street' && xs > 0)) lineZ(s.z - s.half - SIDEWALK, s.z + s.half + SIDEWALK, xs < 0 ? s.x0 + 1.2 : s.x1 - 1.2);
  return out;
}

/** cone + sawhorse dressing near the barricades and the depot gate */
export function coneSpots() {
  return [[-9.6, 245.6], [9.4, 244.8], [-10.4, -201.5], [10.2, -201.8],   // v1.7 / v2.0: both ends of Main Avenue are open – cones pushed to the kerbs
    [41.5, 3], [41.2, 9.5], [-41.6, -129], [-127.4, 11.8], [127.2, -138.2],   // v1.7: the old 1st St west / Mill St east ends are open [11.6, -77.5], [11.4, -64.6], [12.6, -78.4],
    [-11.5, -2.8], [-11.8, -22.6], [2.2, -128], [-3.2, -136.4],
    // v1.4 downtown
    [-62, 244], [-58.5, 243.2], [58, 244.4], [61.8, 243.6], [78.4, 137], [78, 143.5], [-78.2, 207], [-78.6, 213.2],
    [-2.6, 136.8], [1.8, 143.4], [11.2, 79.2], [11.6, 98.6], [-11.4, 149.4], [-11.2, 168.4]];
}
export function sawhorseSpots() {
  return [{ x: -9.2, z: 242, ry: Math.PI / 2 }, { x: -11.2, z: -200, ry: Math.PI / 2 }, { x: 40, z: 6, ry: Math.PI / 2 }, { x: -40, z: -132, ry: Math.PI / 2 }, { x: 12, z: -71, ry: Math.PI / 2 },
    { x: 60, z: 242.5, ry: 0.15 }, { x: 77, z: 78.2, ry: 0.1 }, { x: -77, z: 140, ry: Math.PI / 2 }];
}

/** dumpsters in the alleys: [{ x, z, ry }] */
export function dumpsterSpots() {
  return [
    { x: -27.2, z: 48, ry: Math.PI / 2 }, { x: -27.2, z: -12, ry: Math.PI / 2 }, { x: -28.8, z: -44, ry: Math.PI / 2 }, { x: -27.4, z: -88, ry: Math.PI / 2 },
    { x: -28.6, z: -120, ry: Math.PI / 2 }, { x: -27.2, z: -190, ry: Math.PI / 2 },
    { x: 27.3, z: 50, ry: -Math.PI / 2 }, { x: 28.8, z: -12, ry: -Math.PI / 2 }, { x: 27.2, z: -46, ry: -Math.PI / 2 }, { x: 28.7, z: -92, ry: -Math.PI / 2 },
    { x: 27.3, z: -150, ry: -Math.PI / 2 }, { x: 28.6, z: -184, ry: -Math.PI / 2 },
    { x: -14, z: 35.2, ry: 0.05 }, { x: 15, z: -27.2, ry: 0 }, { x: -16, z: -97.2, ry: 0.1 }, { x: 18, z: -108.8, ry: 0 }, { x: 34, z: -71, ry: 0.1 },
    // v1.4 downtown alleys
    { x: -27.2, z: 92, ry: Math.PI / 2 }, { x: -28.8, z: 124, ry: Math.PI / 2 }, { x: -27.3, z: 186, ry: Math.PI / 2 }, { x: -28.7, z: 228, ry: Math.PI / 2 },
    { x: 28.7, z: 118, ry: -Math.PI / 2 }, { x: 27.3, z: 158, ry: -Math.PI / 2 }, { x: 28.8, z: 196, ry: -Math.PI / 2 }, { x: 27.2, z: 242, ry: -Math.PI / 2 },
    { x: -44, z: 104.2, ry: 0 }, { x: 40, z: 175.8, ry: 0.08 }, { x: 18, z: 103.8, ry: 0.05 }, { x: -18, z: 176.2, ry: -0.05 },
  ];
}

/** abandoned police cruisers at the barricades / intersections */
export function policeCarSpots() {
  return [{ x: -3.5, z: 240.5, ry: 0.35 }, { x: 4.6, z: -198.5, ry: Math.PI - 0.4 }, { x: -36, z: 3.6, ry: Math.PI + 0.25 }, { x: 37, z: -134, ry: 0.2 }, { x: -2.4, z: -125.5, ry: Math.PI / 2 + 0.5 },
    { x: 3.4, z: 66.5, ry: 0.3 }, { x: -60.2, z: 236, ry: Math.PI / 2 - 0.3 }, { x: 70, z: 212.6, ry: Math.PI + 0.15 }];
}

/**
 * v1.4: rusted cars parked along the downtown curbs plus a few crash pile-ups: [{ x, z, ry }].
 * Main Avenue keeps its two middle lanes clear; side avenues and streets keep one lane each way.
 */
let _cars = null;
export function parkedCarSpots() {
  if (_cars) return _cars;
  let seed = 4242; const r = () => ((seed = (seed * 16807) % 2147483647) / 2147483647);
  const out = _cars = [];
  const clearZ = (z) => !nearStreet(z, 4.5);
  const clearX = (x) => !nearAvenue(x, 4.5) && !ALLEYS.some((a) => a.z1 - a.z0 > 100 && x > a.x0 - 4 && x < a.x1 + 4);
  for (const A of AVENUES) {
    const lane = A === AVENUE ? [-5.4, 5.4] : [A.x0 + 1.35, A.x1 - 1.35];
    for (const [k, x] of lane.entries()) {
      for (let z = 82 + r() * 8; z < A.z1 - 9; z += 6.2 + r() * 14) {
        if (!clearZ(z) || !clearZ(z - 3) || !clearZ(z + 3) || r() < 0.2) continue;
        out.push({ x: x + (r() - 0.5) * 0.4, z, ry: (k ? -Math.PI / 2 : Math.PI / 2) + (r() - 0.5) * 0.18 });
      }
    }
  }
  for (const s of DT_STREETS) for (const zs of [-1, 1]) {
    for (let x = -78 + r() * 6; x < 78; x += 6.4 + r() * 16) {
      if (!clearX(x) || !clearX(x - 3) || !clearX(x + 3) || r() < 0.3) continue;
      out.push({ x, z: s.z + zs * 3.2 + (r() - 0.5) * 0.3, ry: (zs > 0 ? 0 : Math.PI) + (r() - 0.5) * 0.16 });
    }
  }
  // pile-ups (still passable)
  const fixed = [
    { x: -2.6, z: 120, ry: 1.2 }, { x: -1.2, z: 125.2, ry: 2.1 }, { x: -4.6, z: 115.4, ry: Math.PI / 2 + 0.2 },
    { x: 44, z: 207.8, ry: 0.5 }, { x: 48.6, z: 209.4, ry: -0.3 },
    { x: -59.4, z: 188, ry: Math.PI / 2 - 0.6 }, { x: -61.6, z: 182.6, ry: Math.PI / 2 + 0.3 },
  ];
  // keep parked cars clear of poles, cruisers, the pile-ups and each other
  const avoid = [...streetlightSpots().map((p) => [p.x, p.z, 3.2]), ...trafficLightSpots().map((p) => [p.x, p.z, 3.2]), ...CRUISERS.map((c) => [c.x, c.z, 6.5]),
    ...policeCarSpots().map((p) => [p.x, p.z, 5.6]), ...fixed.map((p) => [p.x, p.z, 5.4])];
  const kept = out.filter((c) => !avoid.some(([x, z, d]) => Math.hypot(c.x - x, c.z - z) < d));
  out.length = 0; out.push(...kept, ...fixed);
  // v1.7: a wreck in most suburban driveways (rusted_car.glb faces +x: ry ±π/2 points it along the driveway)
  HOUSES.forEach((h, i) => { if (i % 4 !== 3) out.push({ x: h.drive.x, z: (h.drive.z0 + h.drive.z1) / 2 + (h.ry === 0 ? -1 : 1), ry: (h.ry === 0 ? 1 : -1) * Math.PI / 2 + (i % 3 - 1) * 0.06 }); });
  return out;
}

/** invisible boundary walls (keep everyone inside the city): [{ x0, x1, z0, z1 }] */
export function boundaryWalls() {
  const t = 1.5, D = DISTRICT, T = DOWNTOWN;
  const W = WEST_SUBURB, E = EAST_SUBURB, gap = 7.6;   // v1.7: openings where 1st Street / Mill Street run on into the suburbs
  return [
    { x0: D.x0 - t, x1: D.x0, z0: D.z0 - t, z1: 6 - gap }, { x0: D.x0 - t, x1: D.x0, z0: 6 + gap, z1: D.z1 },   // district west side (1st St gap)
    { x0: D.x1, x1: D.x1 + t, z0: D.z0 - t, z1: -132 - gap }, { x0: D.x1, x1: D.x1 + t, z0: -132 + gap, z1: D.z1 },   // east side (Mill St gap)
    // Maple Heights (west) and Elm Park (east) outer walls
    { x0: W.x0 - t, x1: W.x0, z0: W.z0 - t, z1: 6 - gap }, { x0: W.x0 - t, x1: W.x0, z0: 6 + gap, z1: W.z1 + t },   // v2.0: Oakridge Hill Road gap
    { x0: W.x0, x1: W.x1, z0: W.z1, z1: W.z1 + t }, { x0: W.x0, x1: W.x1, z0: W.z0 - t, z1: W.z0 },
    { x0: E.x1, x1: E.x1 + t, z0: E.z0 - t, z1: -132 - gap }, { x0: E.x1, x1: E.x1 + t, z0: -132 + gap, z1: E.z1 + t },   // v2.0: Mill Valley Road gap
    { x0: E.x0, x1: E.x1, z0: E.z1, z1: E.z1 + t }, { x0: E.x0, x1: E.x1, z0: E.z0 - t, z1: E.z0 },
    { x0: D.x0, x1: -9.6, z0: D.z0 - t, z1: D.z0 }, { x0: 9.6, x1: D.x1, z0: D.z0 - t, z1: D.z0 },        // south edge (v2.0: County Road 1 gap)
    { x0: T.x0 - t, x1: T.x0 - t + t, z0: T.z0 - t, z1: T.z1 + t }, { x0: T.x1, x1: T.x1 + t, z0: T.z0 - t, z1: 70 - gap }, { x0: T.x1, x1: T.x1 + t, z0: 70 + gap, z1: T.z1 + t },   // downtown sides (v2.0: Commerce Avenue gap)
    { x0: T.x0, x1: -10.2, z0: T.z1, z1: T.z1 + t }, { x0: 10.2, x1: T.x1, z0: T.z1, z1: T.z1 + t },       // north edge (v1.7: Route 9 gap)
    // v2.0: the county's outer edge (the old countryside side walls and downtown shoulders are gone – it's all open land)
    { x0: WORLD_BOUNDS.x0 - t, x1: WORLD_BOUNDS.x0, z0: WORLD_BOUNDS.z0 - t, z1: WORLD_BOUNDS.z1 + t }, { x0: WORLD_BOUNDS.x1, x1: WORLD_BOUNDS.x1 + t, z0: WORLD_BOUNDS.z0 - t, z1: WORLD_BOUNDS.z1 + t },
    { x0: WORLD_BOUNDS.x0, x1: WORLD_BOUNDS.x1, z0: WORLD_BOUNDS.z1, z1: WORLD_BOUNDS.z1 + t }, { x0: WORLD_BOUNDS.x0, x1: WORLD_BOUNDS.x1, z0: WORLD_BOUNDS.z0 - t, z1: WORLD_BOUNDS.z0 },
    { x0: T.x0 - t, x1: D.x0, z0: T.z0 - t, z1: T.z0 }, { x0: D.x1, x1: T.x1 + t, z0: T.z0 - t, z1: T.z0 },   // downtown's southern shoulders
  ];
}
