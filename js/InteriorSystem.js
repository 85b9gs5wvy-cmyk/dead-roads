// InteriorSystem.js – v1.2 enterable buildings: the safehouse, the Corner Market and the Clinic (v1.3: multi-floor,
// v1.4: high-rise towers – elevator shafts in the nav graph, rooftops count as outdoors, per-floor culling & lights).
//
//   • Hinged doors: E / mobile Use opens or closes them (creak). Closed doors are real colliders. Zombies that want
//     to get through bang on them; each blow splinters the door until it bursts open and jams for a while.
//   • Navigation: every building's "Col_*" boxes become a tiny visibility graph (expanded corners + portal points),
//     so zombies, followers and base guards walk round furniture and through doorways instead of into walls.
//     route() is used by ZombieManager and FollowerSystem; canReach() stops attacks through walls / closed doors.
//   • Indoor atmosphere: muffled rain & wind, darker ambient light (the flashlight matters), no rain under roofs.
//   • Mobile culling: interior props and the shared interior PointLight only exist within 18 m of a building.
//   • v1.5.7 indoor culling: inside an enclosed building (everything except a tower's upper floors, where the glass
//     looks out over the city) `enclosed` is set and other buildings past `indoorView` m are hidden; main.js hides
//     the rest of the city. Shadow LOD (Low / Medium): a building shell only casts while within `shadowNear` m.
//   • v1.6 reinforced doors: setDoorArmor(id, tier) multiplies a door's durability (tier 0–3) and soaks part of every
//     blow; Shift+E at the safehouse door calls onReinforce (FortificationSystem pays the Materials). A Juggernaut's
//     blows (cfg.doorMul) tear through anything.
//
// Models: see tools/build_models_v12.py (Shell_NoCol / Interior_NoCol / Col_* / Door_Hinge / Loot_* / LightAnchor).
import * as THREE from 'three';
import * as CITY from './CityLayout.js';   // v2.5c: sealed-building feedback
/** v2.6: how much of the outdoor ambient a room loses (by day vs at night) – see applyLighting */
export const INDOOR_FILL = { hemiDay: 0.70, hemiNight: 0.82, envDay: 0.68, envNight: 0.80 };

/** Per-model data in building-local coordinates (front = +Z). Must match tools/build_models_v12.py. */
/** v2.5c: the door's collider in hinge space – the leaf's REAL extents (it was assumed to start at x=0 and be 7 cm thick;
 *  the safehouse / apartment leaves run x −0.02…0.96 and are up to 19 cm deep), never thinner than 7 cm */
function DOORBOX(box, w, h) {
  if (box.isEmpty()) return new THREE.Box3(new THREE.Vector3(0, 0, -0.035), new THREE.Vector3(w || 0.96, h || 2.1, 0.035));
  const zc = (box.min.z + box.max.z) / 2, zh = Math.max(0.035, (box.max.z - box.min.z) / 2);
  return new THREE.Box3(new THREE.Vector3(Math.min(0, box.min.x), Math.max(0, box.min.y), zc - zh), new THREE.Vector3(box.max.x, box.max.y, zc + zh));
}

/** v2.8: the ceiling lamp a building WITHOUT its own light spec gets while it has power (porch lit) – the same single
 *  shared PointLight as every other interior, so it costs nothing extra */
export const HOUSE_LAMP = { color: 0xffb070, intensity: 5, distance: 10, decay: 1.5, kind: 'warm' };

export const INTERIOR_SPECS = {
  safehouse: {
    name: 'Safehouse', home: true,
    inner: { x0: -4.86, x1: 4.86, z0: -3.86, z1: 3.86 },
    roof: { x0: -5.6, x1: 5.6, z0: -4.6, z1: 7.0, y: 2.6 },
    door: { hp: 100, c: [0, 4.0], n: [0, 1], w: 1.0 },
    portals: [{ c: [0, 4.0], n: [0, 1] }, { c: [1.75, -0.7], n: [0, 1] }, { c: [0, 6.33], n: [0, 1] }],
    light: { color: 0xffad62, intensity: 7, distance: 10, decay: 1.5, kind: 'warm' },
    teleport: { x: 0, z: 8.7 },
  },
  store: {
    name: 'Corner Market',
    inner: { x0: -5.24, x1: 5.24, z0: -9.74, z1: -0.26 },
    roof: { x0: -5.5, x1: 5.5, z0: -10, z1: 0, y: 3.4 },
    door: { hp: 45, c: [3.1, 0], n: [0, 1], w: 1.0 },
    portals: [{ c: [3.1, 0], n: [0, 1] }, { c: [0.05, -7.2], n: [0, 1] }],
    light: null,
    sleepers: [{ x: -2.8, z: -5.2, yaw: -Math.PI / 2 }, { x: 1.0, z: -9.35, yaw: 0 }],
    teleport: { x: 3.1, z: 1.7 },
  },
  clinic: {
    name: 'Clinic',
    inner: { x0: -5.74, x1: 5.74, z0: -10.74, z1: -0.26 },
    roof: { x0: -6, x1: 6, z0: -11, z1: 1.3, y: 3.1 },
    door: { hp: 45, c: [0, 0], n: [0, 1], w: 1.0 },
    portals: [{ c: [0, 0], n: [0, 1] }, { c: [-3, -4.8], n: [0, 1] }, { c: [3, -4.8], n: [0, 1] }],
    light: { color: 0xdcecff, intensity: 6, distance: 12, decay: 1.4, kind: 'fluoro', panel: 'LightPanel' },
    sleepers: [{ x: -4.6, z: -9.8, yaw: 0 }, { x: -1.2, z: -4.25, yaw: 0 }],
    walker: { x: 3.4, z: -6.4 },
    teleport: { x: 0, z: 1.8 },
  },
  // ---- v1.3: two-storey buildings (floors = local floor-top heights; stairs = ramp footprint + landings) ----
  house2: {
    name: 'Two-Storey House',
    inner: { x0: -4.34, x1: 4.34, z0: -7.84, z1: -0.16 },
    roof: { x0: -4.6, x1: 4.6, z0: -8.1, z1: 0.1, y: 6.0 },
    floors: [0.3, 3.3],
    door: { hp: 45, c: [1.4, 0], n: [0, 1], w: 1.0 },
    portals: [{ c: [1.4, 0], n: [0, 1] }],
    portalsUp: { 1: [{ c: [2.0, -2.0], n: [-1, 0] }, { c: [2.0, -5.8], n: [-1, 0] }] },
    stairs: { rect: { x0: 3.2, x1: 4.34, z0: -6.2, z1: -1.7 }, bottom: [3.77, -1.0], top: [3.77, -6.9] },
    light: null,
    sleepers: [{ x: -3.6, z: -4.4, yaw: Math.PI / 2, f: 0 }, { x: -2.2, z: -3.5, yaw: Math.PI, f: 1 }, { x: -1.8, z: -4.55, yaw: Math.PI, f: 1 }],
    crates: [{ x: 0.8, z: -0.9, ry: 0.2, f: 1 }, { x: 1.0, z: -7.2, ry: -0.1, f: 1 }],   // high-value supply crates upstairs
    teleport: { x: 1.4, z: 2.0 },
  },
  apartment: {
    name: 'Miller Building',
    inner: { x0: -5.72, x1: 5.72, z0: -9.72, z1: -0.28 },
    roof: { x0: -6, x1: 6, z0: -10, z1: 0, y: 7.0 },
    floors: [0.15, 3.55],
    door: { hp: 60, c: [-1.2, 0], n: [0, 1], w: 1.0 },
    portals: [{ c: [-1.2, 0], n: [0, 1] }, { c: [-3.0, -6.55], n: [0, 1] }],
    portalsUp: { 1: [{ c: [3.3, -2.2], n: [-1, 0] }, { c: [3.3, -7.6], n: [-1, 0] }, { c: [-1.2, 0], n: [0, 1] }] },
    stairs: { rect: { x0: 4.5, x1: 5.72, z0: -6.4, z1: -1.6 }, bottom: [5.11, -0.9], top: [5.11, -7.1] },
    light: { color: 0xfff0d8, intensity: 5, distance: 12, decay: 1.4, kind: 'fluoro', panel: 'LightPanel' },
    sleepers: [{ x: -4.6, z: -5.6, yaw: Math.PI / 2, f: 0 }, { x: -4.4, z: -4.45, yaw: 0, f: 1 }, { x: -1.0, z: -9.3, yaw: 0, f: 1 }],
    walker: { x: 1.0, z: -8.4, f: 0 },
    crates: [{ x: 1.8, z: -1.0, ry: 0.1, f: 1 }, { x: 1.4, z: -5.8, ry: -0.2, f: 1 }],
    teleport: { x: -1.2, z: 2.2 },
  },
  // ---- v1.3: existing POIs, now enterable ----
  gas: {
    name: 'Gas Station',
    inner: { x0: -4.24, x1: 4.24, z0: -6.75, z1: -1.125 },
    roof: { x0: -4.6, x1: 4.6, z0: -7.1, z1: -0.8, y: 3.3 },
    door: { hp: 45, c: [3.05, -0.875], n: [0, 1], w: 1.0 },
    portals: [{ c: [3.05, -0.875], n: [0, 1] }, { c: [3.2, -5.0], n: [0, 1] }],
    light: null,
    sleepers: [{ x: -2.4, z: -5.3, yaw: 0 }],
    crates: [{ x: -2.2, z: -6.2, ry: 0.1 }, { x: -0.6, z: -6.2, ry: -0.15 }],   // fuel / ammo
    teleport: { x: 3.05, z: 1.4 },
  },
  outpost: {
    name: 'Route 9 Garage',
    inner: { x0: -2.94, x1: 2.94, z0: -2.44, z1: 2.44 },
    roof: { x0: -3.1, x1: 3.1, z0: -2.6, z1: 2.6, y: 2.95 },
    door: { hp: 45, c: [-1.6, 2.5], n: [0, 1], w: 1.0 },
    portals: [{ c: [-1.6, 2.5], n: [0, 1] }],
    light: { color: 0xffb066, intensity: 5, distance: 8, decay: 1.6, kind: 'warm', gate: true },   // lit once claimed
    teleport: { x: -1.6, z: 4.4 },
  },
  // ---- v1.4: high-rise towers (tools/build_models_v14.py). Floors = lobby, playable upper floor, rooftop; the storeys in
  // between are a sealed void. Elevator-only (ElevatorSystem) – the stairs are blocked / a fade "transition" door.
  apartmentTower: {
    name: 'Riverside Tower', tower: true,
    inner: { x0: -6.72, x1: 6.72, z0: -12.72, z1: -0.28 },
    roof: { x0: -7, x1: 7, z0: -13, z1: 0, y: 13.75 },
    floors: [0.15, 10.35, 13.75], roofLevel: 2,
    door: { hp: 60, c: [0, 0], n: [0, 1], w: 1.0 },
    portals: [{ c: [0, 0], n: [0, 1] }],
    portalsUp: { 1: [{ c: [-1.2, -8.6], n: [1, 0] }, { c: [1.2, -8.6], n: [1, 0] }, { c: [-4.0, -5.6], n: [0, 1] }, { c: [4.0, -5.6], n: [0, 1] }] },
    shaft: { x0: -1.2, x1: 1.2, z0: -12.72, z1: -10.4, landing: [0, -9.6] },
    light: { color: 0xfff0d8, intensity: 5, distance: 14, decay: 1.4, kind: 'fluoro', panel: 'LightPanel', gate: true },   // lit once the breaker is on
    sleepers: [{ x: -5.6, z: -6.4, yaw: Math.PI / 2, f: 0 }, { x: 5.0, z: -10.6, yaw: Math.PI, f: 0 },
      { x: -2.4, z: -11.4, yaw: 0, f: 1 }, { x: 0.2, z: -3.4, yaw: Math.PI, f: 1 }, { x: 4.2, z: -2.2, yaw: Math.PI / 2, f: 1 },
      { x: -2.6, z: -7.0, yaw: Math.PI, f: 2 }],
    walker: { x: 3.0, z: -7.4, f: 2 },
    crates: [{ x: 3.6, z: -11.9, ry: 0.1, f: 1 }, { x: 4.8, z: -7.0, ry: -0.2, f: 1 },
      { x: -2.6, z: -3.6, ry: 0.3, f: 2 }, { x: 2.8, z: -4.4, ry: -0.1, f: 2 }],                 // high-tier: the 4th-floor holdout + the sniper roof
    teleport: { x: 0, z: 2.2 },
    roofSpot: { x: 0.0, z: -8.6, f: 2 },
  },
  officeTower: {
    name: 'Meridian Medical Plaza', tower: true,
    inner: { x0: -7.72, x1: 7.72, z0: -12.72, z1: -0.28 },
    roof: { x0: -8, x1: 8, z0: -13, z1: 0, y: 21.75 },
    floors: [0.15, 18.15, 21.75], roofLevel: 2,
    door: { hp: 70, c: [0, 0], n: [0, 1], w: 1.0 },
    portals: [{ c: [0, 0], n: [0, 1] }, { c: [-6.0, -9.6], n: [0, 1] }],
    portalsUp: { 1: [{ c: [-3.0, -6.0], n: [1, 0] }, { c: [3.0, -5.0], n: [1, 0] }] },
    shaft: { x0: -1.2, x1: 1.2, z0: -12.72, z1: -10.4, landing: [0, -9.6] },
    links: [{ from: 0, to: 1, a: [5.4, -8.2], b: [5.4, -8.2] }],   // v1.5: the emergency stairwell door (stairBottom ↔ stairTop)
    light: { color: 0xdcecff, intensity: 6, distance: 15, decay: 1.4, kind: 'fluoro', panel: 'LightPanel', gate: true },
    sleepers: [{ x: -6.2, z: -2.6, yaw: Math.PI / 2, f: 0 }, { x: 5.6, z: -6.6, yaw: Math.PI, f: 0 },
      { x: -5.0, z: -7.4, yaw: 0, f: 1 }, { x: 4.4, z: -8.2, yaw: Math.PI / 2, f: 1 }, { x: 0.8, z: -1.6, yaw: Math.PI, f: 1 },
      { x: -6.4, z: -10.0, yaw: 0, f: 2 }, { x: 1.8, z: -8.4, yaw: Math.PI, f: 2 }, { x: 3.6, z: -0.9, yaw: Math.PI, f: 2 }],
    walker: { x: -0.6, z: -2.4, f: 2 },
    crates: [{ x: -6.4, z: -6.8, ry: 0.2, f: 1 },
      { x: -3.0, z: -5.6, ry: 0.4, f: 2 }, { x: -4.9, z: -3.7, ry: -0.3, f: 2 }, { x: -1.8, z: -3.9, ry: 0.1, f: 2 }],   // the crashed supply drop
    teleport: { x: 0, z: 2.6 },
    roofSpot: { x: 0.0, z: -8.6, f: 2 },
  },
  // ---- v1.5: the downtown Police Precinct (tools/build_models_v15.py) – front door + the armory's steel door
  // v1.7 Ridge Farm (farmhouse_base.glb / red_barn.glb – streamed in by LandmarkLoader)
  farmhouse: {
    name: 'Ridge Farmhouse',
    inner: { x0: -5.84, x1: 5.84, z0: -8.84, z1: -0.16 },
    roof: { x0: -6.45, x1: 6.45, z0: -9.45, z1: 0.45, y: 9.1 },
    floors: [0.5, 3.5],
    door: { hp: 60, c: [-1.5, 0], n: [0, 1], w: 1.0 },
    portals: [{ c: [-1.5, 0], n: [0, 1] }, { c: [-2.9, -4.5], n: [0, 1] }, { c: [1.7, -4.5], n: [0, 1] }],
    portalsUp: { 1: [{ c: [0, -6.5], n: [1, 0] }, { c: [0, -2.1], n: [1, 0] }, { c: [2.1, -5.0], n: [0, 1] }] },
    stairs: { rect: { x0: 4.6, x1: 5.84, z0: -7.0, z1: -2.2 }, bottom: [5.22, -1.5], top: [5.22, -7.7] },
    light: null,
    sleepers: [{ x: -3.2, z: -2.6, yaw: Math.PI / 2, f: 0 }, { x: -2.0, z: -7.8, yaw: 0, f: 1 }],
    walker: { x: 2.4, z: -6.6, f: 0 },
    crates: [{ x: 2.0, z: -6.2, ry: 0.2, f: 0 }, { x: -1.0, z: -8.2, ry: 0, f: 1 }],
    teleport: { x: -1.5, z: 4.2 },
  },
  // v1.7 Pine Creek (diner_cafe.glb / hardware_store.glb – streamed; store2 = a second corner_store.glb, spec copied in main.js)
  diner: {
    name: "Rosie's Diner",
    inner: { x0: -6.8, x1: 6.8, z0: -10.8, z1: -0.2 },
    roof: { x0: -7.15, x1: 7.15, z0: -11.15, z1: 0.15, y: 3.85 },
    door: { hp: 50, c: [2.1, 0], n: [0, 1], w: 1.0 },
    portals: [{ c: [2.1, 0], n: [0, 1] }, { c: [4.1, -7.0], n: [0, 1] }, { c: [4.9, -11], n: [0, -1] }],
    light: null,
    sleepers: [{ x: -5.4, z: -1.2, yaw: Math.PI }, { x: 0.0, z: -9.0, yaw: 0 }],
    walker: { x: -2.0, z: -3.4 },
    crates: [{ x: -4.5, z: -8.6, ry: 0.3 }],
    teleport: { x: 2.1, z: 2.0 },
  },
  hardware: {
    name: 'Pine Creek Hardware',
    inner: { x0: -7.8, x1: 7.8, z0: -13.8, z1: -0.2 },
    roof: { x0: -8.15, x1: 8.15, z0: -14.15, z1: 0.15, y: 4.45 },
    door: { hp: 55, c: [-0.5, 0], n: [0, 1], w: 1.0 },
    portals: [{ c: [-0.5, 0], n: [0, 1] }, { c: [-0.4, -10.5], n: [0, 1] }, { c: [4.5, -10.5], n: [0, 1] }, { c: [4.5, -14], n: [0, -1] }],
    light: null,
    sleepers: [{ x: -2.8, z: -5.0, yaw: Math.PI / 2 }, { x: 5.6, z: -6.0, yaw: -Math.PI / 2 }, { x: -6.0, z: -12.0, yaw: 0 }],
    walker: { x: 0.4, z: -9.2 },
    crates: [{ x: 5.4, z: -12.6, ry: 0.1 }],
    teleport: { x: -0.5, z: 2.6 },
  },
  // v2.0 Millbrook: mill_warehouse.glb – one tall hall, a raised office (Col_deck + Col_ramp) in the back-left corner
  mill: {
    name: 'Mill Warehouse',
    inner: { x0: -9.7, x1: 9.7, z0: -15.7, z1: -0.3 },
    roof: { x0: -10.5, x1: 10.5, z0: -16.5, z1: 0.5, y: 7.2 },
    door: { hp: 70, c: [-0.6, 0], n: [0, 1], w: 1.2 },
    portals: [{ c: [-0.6, 0], n: [0, 1] }, { c: [10, -9.0], n: [1, 0] }],
    light: null,
    sleepers: [{ x: -7.4, z: -3.0, yaw: 0.4 }, { x: 4.0, z: -11.8, yaw: Math.PI }, { x: 7.8, z: -8.0, yaw: -Math.PI / 2 }],
    walker: { x: 0.0, z: -6.0 },
    crates: [{ x: -8.6, z: -6.8, ry: 0.2 }, { x: 2.0, z: -2.0, ry: -0.3 }],
    teleport: { x: -0.6, z: 2.4 },
  },
  // v2.0 Oakridge: ranger_station.glb – office, bunk room, gear store; the fire tower outside is walkable (Col_ramp / Col_deck)
  ranger: {
    name: 'Ranger Station',
    inner: { x0: -5.76, x1: 5.76, z0: -9.76, z1: -0.24 },
    roof: { x0: -6.45, x1: 6.45, z0: -10.45, z1: 0.45, y: 5.6 },
    door: { hp: 55, c: [0, 0], n: [0, 1], w: 1.0 },
    portals: [{ c: [0, 0], n: [0, 1] }, { c: [-2.5, -5.0], n: [0, 1] }, { c: [2.5, -5.0], n: [0, 1] }, { c: [4.9, -10], n: [0, -1] }],
    light: null,
    sleepers: [{ x: -4.7, z: -6.4, yaw: Math.PI / 2 }, { x: 2.0, z: -7.6, yaw: 0 }],
    walker: { x: -1.5, z: -2.5 },
    crates: [{ x: 3.0, z: -6.8, ry: 0.2 }],
    teleport: { x: 0, z: 3.4 },
  },
  barn: {
    name: 'Red Barn',
    inner: { x0: -6.82, x1: 6.82, z0: -15.82, z1: -0.18 },
    roof: { x0: -7.3, x1: 7.3, z0: -16.4, z1: 0.4, y: 8.6 },
    doors: [],
    portals: [{ c: [0, 0], n: [0, 1] }, { c: [0, -16], n: [0, -1] }],
    light: null,
    sleepers: [{ x: -5.4, z: -1.4, yaw: Math.PI / 2 }, { x: -5.4, z: -8.2, yaw: Math.PI / 2 }],
    crates: [{ x: 3.0, z: -5.0, ry: 0.3 }],
    teleport: { x: 0, z: 3.5 },
  },
  // v1.7: suburban_house.glb (one shared spec – main.js registers a copy per house id with its street name)
  suburban: {
    name: 'Suburban House', suburb: true,
    inner: { x0: -5.84, x1: 5.84, z0: -9.84, z1: -0.16 },
    roof: { x0: -6.45, x1: 6.45, z0: -10.45, z1: 0.45, y: 3.0 },
    door: { hp: 50, c: [2.0, 0], n: [0, 1], w: 1.0 },
    portals: [{ c: [2.0, 0], n: [0, 1] }, { c: [-3.0, -4.4], n: [0, 1] }, { c: [3.0, -4.4], n: [0, 1] }],
    light: null,
    sleepers: [{ x: 3.0, z: -6.6, yaw: -Math.PI / 2 }],
    walker: { x: -1.0, z: -2.2 },
    crates: [{ x: -0.9, z: -5.3, ry: 0.2 }],
    teleport: { x: 2.0, z: 2.6 },
  },
  precinct: {
    name: 'Police Precinct',
    inner: { x0: -8.72, x1: 8.72, z0: -13.72, z1: -0.28 },
    roof: { x0: -9, x1: 9, z0: -14, z1: 0, y: 3.75 },
    doors: [{ hp: 80, c: [0, 0], n: [0, 1], w: 1.0 }, { hp: 160, c: [5.4, -8.0], n: [0, 1], w: 1.0, label: 'armory' }],
    portals: [{ c: [0, 0], n: [0, 1] }, { c: [-3.6, -2.6], n: [1, 0] }, { c: [3.6, -3.0], n: [1, 0] }, { c: [5.4, -8.0], n: [0, 1] },
      { c: [-0.6, -8.0], n: [0, 1] }, { c: [2.7, -5.2], n: [0, 1] }, { c: [-4.9, -7.0], n: [0, 1] }],
    light: { color: 0xe6f0ff, intensity: 5, distance: 14, decay: 1.4, kind: 'fluoro', panel: 'LightPanel' },
    sleepers: [{ x: -4.7, z: -10.6, yaw: 0 }, { x: -7.6, z: -2.9, yaw: Math.PI / 2 }, { x: 6.0, z: -2.2, yaw: Math.PI }, { x: -0.9, z: -11.9, yaw: 0 }],
    walker: { x: 1.2, z: -6.7 },
    crates: [{ x: 6.6, z: -12.4, ry: 0.15 }, { x: 7.2, z: -9.0, ry: -0.2 }],          // the armory: premium crates
    teleport: { x: 0, z: 3.0 },
  },
};

const M = 0.4;            // nav clearance around obstacles (agent radius 0.36 + a hair)
const EPS = 1e-3;
const CULL = 18;          // m – interior props / lights only near the building
const LOOT_BIAS = { food: 'food', meds: 'meds', mat: 'materials', mixed: 'mixed', armory: 'armory', fuel: 'fuel' };   // v1.7: fuel   // v1.5: armory = 9mm, shells, throwables

const _v = new THREE.Vector3(), _w = new THREE.Vector3(), _m = new THREE.Matrix4();

// ---- 2D helpers (building-local x/z) -----------------------------------------------------
function inRect(r, x, z, pad = 0) { return x > r.x0 - pad && x < r.x1 + pad && z > r.z0 - pad && z < r.z1 + pad; }
/** does segment a→b pass through the open interior of rect r? (Liang–Barsky) */
function segHitsRect(ax, az, bx, bz, r) {
  const x0 = r.x0 + EPS, x1 = r.x1 - EPS, z0 = r.z0 + EPS, z1 = r.z1 - EPS;
  let t0 = 0, t1 = 1; const dx = bx - ax, dz = bz - az;
  const clip = (p, q) => {
    if (Math.abs(p) < 1e-12) return q > 0;
    const t = q / p;
    if (p < 0) { if (t > t1) return false; if (t > t0) t0 = t; } else { if (t < t0) return false; if (t < t1) t1 = t; }
    return true;
  };
  if (!clip(-dx, ax - x0) || !clip(dx, x1 - ax) || !clip(-dz, az - z0) || !clip(dz, z1 - az)) return false;
  return t1 - t0 > 1e-6;
}
function segsCross(ax, az, bx, bz, cx, cz, dx, dz) {
  const d = (bx - ax) * (dz - cz) - (bz - az) * (dx - cx); if (Math.abs(d) < 1e-12) return false;
  const t = ((cx - ax) * (dz - cz) - (cz - az) * (dx - cx)) / d, u = ((cx - ax) * (bz - az) - (cz - az) * (bx - ax)) / d;
  return t > 0 && t < 1 && u >= -0.05 && u <= 1.05;
}

export class InteriorSystem extends EventTarget {
  /**
   * @param {object} o { scene, controller, camera, hud, audio, zombies, game, quality, touch }
   */
  constructor({ scene, controller, camera, hud, audio = null, zombies = null, game, quality = {}, touch = false }) {
    super();
    Object.assign(this, { scene, controller, camera, hud, audio, zombies, game, quality, touch });
    this.buildings = [];
    this.doors = [];
    this.sealedDoors = [];
    this.indoor = 0; this.inside = null; this._hinted = new Set();
    this._ray = new THREE.Raycaster(); this._ePrev = false;
    this.light = new THREE.PointLight(0xffb070, 0, 10, 1.5); this.light.castShadow = false; this.light.visible = false; this.light.name = 'InteriorLight';
    scene.add(this.light);
    this.onShake = null;          // (k) => void – weapon shake when a door bursts nearby
    this.onNoise = null;          // (pos, radius) – siege noise hook
    this.viewDist = 240;          // v1.5.6: hide a building's meshes past the render-distance slider
    this.indoorView = 28;         // v1.5.7: the street right outside the windows
    this.enclosed = null;         // v1.5.7: the building whose walls hide the city (null outdoors / up a tower)
    this.shadowNear = 0;          // v1.5.7: > 0 → shells further than this cast no shadows (Low / Medium)
    this.focus = null;            // v1.5.7: optional Vector3 the distance culling is measured from
  }

  /** v1.5.7 */
  setIndoorView(d) { this.indoorView = Math.max(8, d); }
  setShadowNear(d) { this.shadowNear = Math.max(0, d || 0); }

  /** v1.5.6: exterior meshes dissolve with the slider; collision bounds are separate and stay. */
  setViewDistance(d) { this.viewDist = Math.max(20, d); }

  // ======================================================================== setup
  /**
   * Register a placed building (already in the scene with its world transform).
   * @param {string} id  'safehouse' | 'store' | 'clinic'
   */
  add(id, root) {
    const spec = INTERIOR_SPECS[id]; if (!spec || !root) return null;
    root.updateMatrixWorld(true);
    const inv = root.matrixWorld.clone().invert();
    const b = { id, spec, root, inv, name: spec.name, raw: [], walk: [], levels: [], door: null, interior: root.getObjectByName('Interior_NoCol'), panels: [] };
    // 1) collider boxes -> controller colliders + nav obstacles, then drop the boxes from the scene
    const cols = [];
    root.traverse((o) => { if (o.isMesh && /^Col_/.test(o.parent?.name ?? '') || (o.isMesh && /^Col_/.test(o.name))) cols.push(o); });
    this.controller.addColliders(root, id);              // every non-NoCol mesh = the Col_ boxes
    for (const o of cols) {
      const name = /^Col_/.test(o.name) ? o.name : o.parent.name;
      if (!o.geometry.boundingBox) o.geometry.computeBoundingBox();
      _m.multiplyMatrices(inv, o.matrixWorld);
      const bb = o.geometry.boundingBox.clone().applyMatrix4(_m);
      const r = { x0: bb.min.x, x1: bb.max.x, z0: bb.min.z, z1: bb.max.z, y0: bb.min.y, y1: bb.max.y };
      if (/^Col_(floor|deck|step|ramp)_/.test(name)) b.walk.push(r);
      else b.raw.push(r);
    }
    for (const o of cols) o.parent?.remove(o);
    // footprint + hull (local)
    const all = [...b.raw, ...b.walk];
    b.bounds = { x0: Math.min(...all.map((r) => r.x0)), x1: Math.max(...all.map((r) => r.x1)), z0: Math.min(...all.map((r) => r.z0)), z1: Math.max(...all.map((r) => r.z1)) };
    b.hull = { x0: b.bounds.x0 - 1.5, x1: b.bounds.x1 + 1.5, z0: b.bounds.z0 - 1.5, z1: b.bounds.z1 + 1.5 };
    // v1.3: one walk graph per floor. A box blocks a floor if it stands between the floor and head height
    // (headers over doorways and the slabs overhead don't); the staircase footprint blocks every floor and is
    // crossed only through its bottom / top landings.
    const floors = spec.floors ?? [b.walk.find((r) => r.x0 < 0 && r.x1 > 0 && /* main floor slab */ r.y1 < 1.2)?.y1 ?? 0];
    b.floors = floors;
    // v1.4: staircases are a list ({ from: lower floor index, rect, bottom, top }); a v1.3 single object links floors 0 ↔ 1
    b.stairs = floors.length < 2 || !spec.stairs ? [] : (Array.isArray(spec.stairs) ? spec.stairs : [{ from: 0, ...spec.stairs }]);
    // v1.5: staircase geometry – centre line, run direction (bottom → top), half width, the two floor heights – plus the
    // explicit stairBottom / stairTop approach waypoints (spec bottom / top, a step's length off each end, on the axis)
    b.stairs = b.stairs.map((st) => {
      const r = st.rect, cx = (r.x0 + r.x1) / 2, cz = (r.z0 + r.z1) / 2;
      const dx = st.top[0] - st.bottom[0], dz = st.top[1] - st.bottom[1];
      const alongX = Math.abs(dx) > Math.abs(dz), ax = alongX ? Math.sign(dx) : 0, az = alongX ? 0 : Math.sign(dz);
      const len = alongX ? r.x1 - r.x0 : r.z1 - r.z0, half = (alongX ? r.z1 - r.z0 : r.x1 - r.x0) / 2;
      const out = Math.max(0.75, Math.abs(alongX ? st.bottom[0] - (cx - ax * len / 2) : st.bottom[1] - (cz - az * len / 2)));
      const lat = alongX ? cz : cx;   // the centre line (bottom / top waypoints sit on it)
      const stairBottom = alongX ? [cx - ax * (len / 2 + out), lat] : [lat, cz - az * (len / 2 + out)];
      const stairTop = alongX ? [cx + ax * (len / 2 + out), lat] : [lat, cz + az * (len / 2 + out)];
      return { ...st, bottom: stairBottom, top: stairTop, stairBottom, stairTop, cx, cz, ax, az, len, half, y0: floors[st.from], y1: floors[st.from + 1] };
    });
    // v1.5: door "links" between floors with no stairs model (the Plaza's emergency stairwell) – agents step through
    b.links = (spec.links ?? []).map((k) => ({ ...k }));
    floors.forEach((f, L) => {
      // (thresholds and kerbs lower than a step don't block; on upper floors only what stands on that floor does)
      const obs = b.raw.filter((r) => r.y0 < f + 1.6 && r.y1 > (L === 0 ? 0.45 : f + 0.3));
      const extra = [];
      for (const st of b.stairs) if (L === st.from || L === st.from + 1) { obs.push({ ...st.rect, y0: 0, y1: 99 }); extra.push(L === st.from ? st.bottom : st.top); }
      if (spec.shaft) { obs.push({ x0: spec.shaft.x0, x1: spec.shaft.x1, z0: spec.shaft.z0, z1: spec.shaft.z1, y0: 0, y1: 99, shaft: true }); extra.push(spec.shaft.landing); }   // v1.4: lift shaft
      const lv = { obs, exp: obs.map((r) => ({ x0: r.x0 - M, x1: r.x1 + M, z0: r.z0 - M, z1: r.z1 + M })), nodes: [], vis: null };
      // v1.5.1: stairApproach – ~1.2 m straight out from the first (or last) step on the centre line, so agents square up
      // before they reach the stairwell walls (pulled in a little where a wall is closer than that)
      for (const st of b.stairs) {
        if (L !== st.from && L !== st.from + 1) continue;
        const bot = L === st.from, sgn = bot ? -1 : 1, edge = st.len / 2;
        let pt = null;
        for (const out of [1.2, 1.1, 1.0, 0.9, 0.8]) {
          const t = sgn * (edge + out), q = [st.cx + t * st.ax, st.cz + t * st.az];
          // keep it well clear of walls (≥ 0.3 m outside the padded obstacles) – a cramped funnel just crowds the agents
          if (!lv.exp.some((r) => q[0] > r.x0 - 0.3 && q[0] < r.x1 + 0.3 && q[1] > r.z0 - 0.3 && q[1] < r.z1 + 0.3 && !(r.x0 === st.rect.x0 - M && r.z0 === st.rect.z0 - M))) { pt = q; break; }
        }
        if (bot) st.stairApproach = pt ?? st.stairBottom; else st.stairApproachTop = pt ?? st.stairTop;
        extra.push(bot ? st.stairApproach : st.stairApproachTop);
      }
      if (L === 0) for (const p of spec.portals ?? []) for (const s_ of [-0.75, 0.75]) extra.push([p.c[0] + p.n[0] * s_, p.c[1] + p.n[1] * s_]);
      for (const p of spec.portalsUp?.[L] ?? []) for (const s_ of [-0.75, 0.75]) extra.push([p.c[0] + p.n[0] * s_, p.c[1] + p.n[1] * s_]);
      this.#buildGraph(lv, extra);
      b.levels.push(lv);
    });
    // 2) interior group: no shadows from furniture (cheap), culled by distance
    if (b.interior) b.interior.traverse((o) => { if (o.isMesh) { o.castShadow = false; o.receiveShadow = true; } });
    b.casters = []; root.traverse((o) => { if (o.isMesh && o.castShadow) b.casters.push(o); });   // v1.5.7 shadow LOD
    b.shadowOn = true;
    // 3) loot fixtures
    b.loot = [];
    const isLoot = (o) => /^Loot_[a-z]+_/.test(o.name);
    root.traverse((o) => {
      const m = /^Loot_([a-z]+)_/.exec(o.name); if (!m) return;
      for (let q = o.parent; q; q = q.parent) if (isLoot(q)) return;      // child meshes of a multi-material fixture
      b.loot.push({ node: o, bias: LOOT_BIAS[m[1]] ?? 'mixed' });
    });
    // 4) light anchor + flickering panel material (v1.4: per-floor anchors + per-floor interior groups for vertical culling)
    b.anchor = root.getObjectByName('LightAnchor');
    b.anchors = floors.map((_, L) => root.getObjectByName(`LightAnchor_L${L}`) ?? null);
    b.levelGroups = floors.map((_, L) => root.getObjectByName(`Interior_L${L}_NoCol`) ?? null);
    if (!b.levelGroups.some(Boolean)) b.levelGroups = null;
    if (spec.light?.panel) root.traverse((o) => { if (o.isMesh && o.material?.name === spec.light.panel) b.panels.push(o.material); });
    // 5) the doors (v1.5: several – Door_Hinge, Door_Hinge_2 … matched to spec.doors in order; spec.door = one)
    const dspecs = spec.doors ?? (spec.door ? [spec.door] : []);
    b.doors = [];
    dspecs.forEach((ds, i) => { const hinge = root.getObjectByName(i ? `Door_Hinge_${i + 1}` : 'Door_Hinge'); if (hinge) b.doors.push(this.#makeDoor(b, hinge, ds, i)); });
    b.door = b.doors[0] ?? null;
    for (const d of b.doors) {   // v1.7: a streamed building coming back keeps its door open / damaged / jammed
      const st = this._doorCache?.[d.id]; if (!st) continue;
      d.hp = Math.max(1, Math.min(d.maxHp, Number(st.hp) || d.maxHp)); d.jamT = Math.max(0, Number(st.j) || 0);
      d.target = d.angle = st.o ? 1.5 : 0; this.#syncCollider(d);
    }
    // world-space helpers
    b.center = root.localToWorld(new THREE.Vector3((spec.inner.x0 + spec.inner.x1) / 2, 0, (spec.inner.z0 + spec.inner.z1) / 2));
    this.buildings.push(b);
    return b;
  }

  /**
   * v1.5.6: drop a streamed landmark from navigation / doors. GPU disposal is the caller's job.
   * Colliders tagged with this id (shell + doors) go with it; proxy bounds use a different tag.
   */
  remove(id) {
    const i = this.buildings.findIndex((b) => b.id === id);
    if (i < 0) return null;
    const b = this.buildings[i];
    this._doorCache ??= {};
    for (const d of this.doors) if (d.b === b) this._doorCache[d.id] = { o: d.target > 0 ? 1 : 0, hp: Math.round(d.hp), j: d.jamT > 0 ? Math.ceil(d.jamT) : 0 };
    this.buildings.splice(i, 1);
    this.doors = this.doors.filter((d) => d.b !== b);
    this.controller.removeColliders?.(id);
    if (this.inside === b) { this.inside = null; this.indoor = 0; }
    return b;
  }

  #makeDoor(b, hinge, spec, idx = 0) {
    const leaf = hinge.getObjectByName('DoorLeaf_NoCol') ?? hinge.children[0];
    const meshes = []; leaf?.traverse((o) => { if (o.isMesh) meshes.push(o); });
    const box = new THREE.Box3(); for (const m of meshes) { if (!m.geometry.boundingBox) m.geometry.computeBoundingBox(); box.union(m.geometry.boundingBox.clone().applyMatrix4(m.matrix)); }
    const w = box.max.x - box.min.x, h = box.max.y - box.min.y;
    const d = {
      id: idx ? `${b.id}#${idx + 1}` : b.id, label: spec.label ? `${b.name} ${spec.label}` : b.name, b, hinge, leaf, meshes, angle: 0, target: 0, speed: 3.0, hp: spec.hp, maxHp: spec.hp, jamT: 0, quietT: 0,
      npcOpened: false, npcT: 0, bangers: 0, bangTold: -1e9, warned: false,
      c: { x: spec.c[0], z: spec.c[1] }, n: { x: spec.n[0], z: spec.n[1] }, half: spec.w / 2,
      col: { box: DOORBOX(box, w, h), matrix: new THREE.Matrix4(), inverse: new THREE.Matrix4(), top: 0, bottom: 0, cx: 0, cz: 0, reach: w + 0.6, tag: b.id },
    };
    // v2.5c: the leaf meshes point at the door OBJECT. They held an index into this.doors, which went stale as soon as a
    // streamed landmark was removed (filter() shifts every later door) – looking at one door then opened another, or none.
    for (const m of meshes) m.userData.door = d;
    d.world = b.root.localToWorld(new THREE.Vector3(d.c.x, 0, d.c.z));
    this.#syncCollider(d);
    this.controller.colliders.push(d.col);
    this.doors.push(d);
    return d;
  }

  #syncCollider(d) {
    d.hinge.rotation.y = d.angle;
    d.hinge.updateMatrixWorld(true);
    const c = d.col;
    c.matrix.copy(d.hinge.matrixWorld); c.inverse.copy(c.matrix).invert();
    d.hinge.getWorldPosition(_v);
    c.bottom = _v.y; c.top = _v.y + c.box.max.y; c.cx = _v.x; c.cz = _v.z;
  }

  /** nav graph: expanded obstacle corners + portal points, with precomputed visibility */
  #buildGraph(b, extra = []) {
    const pts = [];
    const free = (x, z) => !b.exp.some((r) => x > r.x0 + EPS && x < r.x1 - EPS && z > r.z0 + EPS && z < r.z1 - EPS);
    for (const r of b.exp) for (const [x, z] of [[r.x0, r.z0], [r.x1, r.z0], [r.x0, r.z1], [r.x1, r.z1]]) if (free(x, z)) pts.push([x, z]);
    for (const [x, z] of extra) if (free(x, z)) pts.push([x, z]);
    // dedupe
    b.nodes = pts.filter((p, i) => pts.findIndex((q) => Math.abs(q[0] - p[0]) < 0.05 && Math.abs(q[1] - p[1]) < 0.05) === i);
    const n = b.nodes.length;
    b.vis = Array.from({ length: n }, () => []);
    for (let i = 0; i < n; i++) for (let j = i + 1; j < n; j++) {
      const [ax, az] = b.nodes[i], [bx, bz] = b.nodes[j];
      if (!b.exp.some((r) => segHitsRect(ax, az, bx, bz, r))) { const d = Math.hypot(bx - ax, bz - az); b.vis[i].push([j, d]); b.vis[j].push([i, d]); }
    }
  }

  // ======================================================================== queries
  #local(b, p, out = { x: 0, z: 0 }) { _v.set(p.x, p.y ?? 0, p.z).applyMatrix4(b.inv); out.x = _v.x; out.z = _v.z; return out; }
  #toWorld(b, x, z, y = 0) { return b.root.localToWorld(new THREE.Vector3(x, y, z)); }

  /** v3.0.7b: the real floor (local y) under local (x, z) in building `id` – the walkable slab (Col_floor/deck) whose
   *  top is nearest `near` (a floor above it by more than 0.6 m is never chosen). null when no slab is under the point. */
  floorY(id, x, z, near = 0, half = 0) {
    const b = typeof id === 'string' ? this.buildings.find((q) => q.id === id) : id; if (!b) return null;
    let best = null, bd = Infinity;
    for (const r of b.walk) {
      if (r.y1 - r.y0 > 1.2) continue;   // ramps / stairs are not a floor to set things on
      if (x < r.x0 + half * 0.5 || x > r.x1 - half * 0.5 || z < r.z0 + half * 0.5 || z > r.z1 - half * 0.5) continue;
      if (r.y1 > near + 0.6) continue;
      const d = Math.abs(r.y1 - near); if (d < bd) { bd = d; best = r.y1; }
    }
    return best;
  }

  /** v3.0.7b: move a footprint (local centre x, z, half extents hx, hz, from y up h) so it stands on a slab of its floor and
   *  out of the building's walls / fixed furniture boxes. Returns { x, z, y } (local). Never moves a thing more than 2.5 m. */
  fitInside(id, x, z, hx, hz, y, h = 1) {
    const b = typeof id === 'string' ? this.buildings.find((q) => q.id === id) : id; if (!b) return { x, z, y };
    const x0 = x, z0 = z;
    // the slab this floor is on (the one under the centre, else the nearest one at this height)
    let slab = b.walk.find((r) => r.y1 - r.y0 <= 1.2 && Math.abs(r.y1 - y) < 0.7 && x >= r.x0 && x <= r.x1 && z >= r.z0 && z <= r.z1);
    if (!slab) { let bd = Infinity; for (const r of b.walk) { if (r.y1 - r.y0 > 1.2 || Math.abs(r.y1 - y) > 0.7) continue; const dx = Math.max(r.x0 - x, 0, x - r.x1), dz = Math.max(r.z0 - z, 0, z - r.z1), d = Math.hypot(dx, dz); if (d < bd) { bd = d; slab = r; } } }
    if (slab) { y = slab.y1; const m = 0.12; x = Math.min(Math.max(x, slab.x0 + hx + m), slab.x1 - hx - m); z = Math.min(Math.max(z, slab.z0 + hz + m), slab.z1 - hz - m); }
    if (b.spec.inner) { const I = b.spec.inner, m = 0.1; if (I.x1 - I.x0 > 2 * hx + 2 * m) x = Math.min(Math.max(x, I.x0 + hx + m), I.x1 - hx - m); if (I.z1 - I.z0 > 2 * hz + 2 * m) z = Math.min(Math.max(z, I.z0 + hz + m), I.z1 - hz - m); }
    for (let it = 0; it < 4; it++) {   // push out of walls / counters that stand between the floor and the thing's top
      let moved = false;
      for (const r of b.raw) {
        if (r.y1 <= y + 0.05 || r.y0 >= y + h) continue;
        const ox = Math.min(x + hx, r.x1) - Math.max(x - hx, r.x0), oz = Math.min(z + hz, r.z1) - Math.max(z - hz, r.z0);
        if (ox <= 0 || oz <= 0) continue;
        if (ox < oz) x += (x < (r.x0 + r.x1) / 2 ? -1 : 1) * (ox + 0.02); else z += (z < (r.z0 + r.z1) / 2 ? -1 : 1) * (oz + 0.02);
        moved = true;
      }
      if (!moved) break;
    }
    if (Math.hypot(x - x0, z - z0) > 2.5) { x = x0; z = z0; }   // the layout knew better than a 2.5 m shove
    return { x, z, y };
  }

  /** v3.0.7b: is the building's model really in the scene and drawn? (a door of a hidden / dropped root is a ghost) */
  #live(b) { for (let o = b.root; o; o = o.parent) { if (!o.visible) return false; if (o.isScene) return true; } return false; }

  /** v3.0.7b: door self-check (console: drDoors()) – every door of every loaded building: problems that stop E working */
  auditDoors() {
    const out = [];
    for (const d of this.doors) {
      const issues = [];
      if (!d.meshes.length) issues.push('no leaf mesh under Door_Hinge');
      if (!this.#live(d.b)) issues.push('building model not in the scene / hidden');
      if (d.meshes.length && d.meshes.every((m) => { for (let o = m; o; o = o.parent) if (!o.visible) return true; return false; })) issues.push('leaf hidden');
      if (!this.buildings.includes(d.b)) issues.push('building no longer registered (ghost door)');
      const twin = this.doors.find((q) => q !== d && Math.hypot(q.world.x - d.world.x, q.world.z - d.world.z) < 1.5);
      if (twin) issues.push(`another door ${twin.id} within 1.5 m`);
      if (!this.controller.colliders.includes(d.col)) issues.push('no door collider (closed door will not block)');
      out.push({ id: d.id, name: d.b.name, at: [Math.round(d.world.x), Math.round(d.world.z)], target: d.target, angle: +d.angle.toFixed(2), jam: Math.ceil(d.jamT), issues });
    }
    return out;
  }

  /** building whose hull contains world point p (or null) */
  buildingAt(p) {
    for (const b of this.buildings) { const l = this.#local(b, p); if (inRect(b.hull, l.x, l.z)) return b; }
    return null;
  }
  /** is world point p inside building `id`'s rooms? */
  isInside(id, p) { const b = this.buildings.find((x) => x.id === id); if (!b) return false; const l = this.#local(b, p); return inRect(b.spec.inner, l.x, l.z) && !this.#onRoof(b, p); }
  insideWhich(p) { for (const b of this.buildings) { const l = this.#local(b, p); if (inRect(b.spec.inner, l.x, l.z) && !this.#onRoof(b, p)) return b; } return null; }

  /** v1.3: which floor of building b a point is on (lift: how far above the feet the point is, e.g. eyes) */
  #levelOf(b, p, lift = 0) {
    if (b.floors.length < 2) return 0;
    const ly = (p.y ?? 0) - b.root.position.y - lift;
    let L = 0; for (let i = 1; i < b.floors.length; i++) if (ly > b.floors[i] - 1.2) L = i;
    return L;
  }
  #onStairs(b, l) { return this.#stairAt(b, l) !== null; }
  #stairAt(b, l) { for (const st of b.stairs) if (inRect(st.rect, l.x, l.z, 0.05)) return st; return null; }
  /** v1.5: (along, lateral) of local point l in staircase st's frame (along: 0 = middle, ±len/2 = the ends) */
  #stairFrame(st, l) { const rx = l.x - st.cx, rz = l.z - st.cz; return { t: rx * st.ax + rz * st.az, lat: -rx * st.az + rz * st.ax }; }
  /** v1.5: the staircase whose corridor (footprint + a metre off each end) l stands in */
  #stairCorridor(b, l) {
    for (const st of b.stairs) { const f = this.#stairFrame(st, l); if (Math.abs(f.lat) < st.half + 0.25 && Math.abs(f.t) < st.len / 2 + 1.6) return st; }
    return null;
  }
  /** v1.5: route step while climbing / descending: aim through the far waypoint, flag the stair for the agent */
  #stairStep(b, st, up, from) {
    const end = up ? st.stairTop : st.stairBottom;
    if (st.wax === undefined) {   // world-space run direction (zombie separation files them along it)
      const o = this.#toWorld(b, st.cx, st.cz), a = this.#toWorld(b, st.cx + st.ax, st.cz + st.az);
      st.wax = a.x - o.x; st.waz = a.z - o.z;
    }
    return { point: this.#toWorld(b, end[0], end[1], from.y ?? 0), door: null, blocked: false, stair: { b, st, up, ax: st.wax, az: st.waz } };
  }

  /**
   * v1.5.1 anti-stuck failsafe: an agent wedged near the foot (or head) of the staircase it needs is centred toward
   * the stair lane, advanced 0.4 m into the flight and handed the stair flag (stairAssist then lifts it smoothly).
   * Returns that stair info, or null when no staircase of its building is within reach.
   */
  unstick(p, goalY) {
    for (const b of this.buildings) {
      if (!b.stairs?.length) continue;
      const l = this.#local(b, p, {});
      if (!inRect(b.spec.inner, l.x, l.z, 0.5)) continue;
      const ls = this.#levelOf(b, p), lg = this.#levelOf(b, { x: p.x, y: goalY, z: p.z });
      if (ls === lg) return null;
      const up = ls < lg, st = up ? b.stairs.find((q) => q.from === ls) : b.stairs.find((q) => q.from === ls - 1);
      if (!st) return null;
      const f = this.#stairFrame(st, l), edge = st.len / 2;
      if (Math.abs(f.lat) > st.half + 1.6) return null;
      if (up ? (f.t < -edge - 2.6 || f.t > edge) : (f.t > edge + 2.6 || f.t < -edge)) return null;
      const nt = up ? Math.max(f.t + 0.4, -edge - 0.9) : Math.min(f.t - 0.4, edge + 0.9), nl = f.lat * 0.5;
      const w = this.#toWorld(b, st.cx + nt * st.ax - nl * st.az, st.cz + nt * st.az + nl * st.ax);
      p.x = w.x; p.z = w.z;
      return this.#stairStep(b, st, up, p).stair;
    }
    return null;
  }

  /**
   * v1.5: keep an agent (zombie / follower / guard) on a staircase it is using: eases it onto the centre line (no
   * snagging on the stairwell wall, the open-side panel or a riser) and returns the walk height along the flight –
   * a smooth line from the bottom floor to the top floor (no first-step pop). null = it has left the staircase.
   */
  stairAssist(p, info, dt) {
    const { b, st } = info;
    const l = this.#local(b, p, {}), f = this.#stairFrame(st, l);
    if (Math.abs(f.t) > st.len / 2 + 1.7 || Math.abs(f.lat) > st.half + 0.6) return null;
    let lat = f.lat * Math.exp(-12 * dt);
    if (Math.abs(f.t) <= st.len / 2 + 0.05) { const m = Math.max(0.02, st.half - 0.3); lat = Math.max(-m, Math.min(m, lat)); }
    const w = this.#toWorld(b, st.cx + f.t * st.ax - lat * st.az, st.cz + f.t * st.az + lat * st.ax);
    p.x = w.x; p.z = w.z;
    // v1.5.1: the ramp starts 0.5 m before the first step (feet never catch the bottom riser) and ends at the top edge
    const u = Math.max(0, Math.min(1, (f.t + st.len / 2 + 0.5) / (st.len + 0.5)));
    return b.root.position.y + st.y0 + u * (st.y1 - st.y0);
  }
  /** v1.4: public floor index of world point p in building b (towers / ElevatorSystem) */
  levelIn(b, p, lift = 0) { return this.#levelOf(b, p, lift); }
  /** v1.4: the rooftop of a tower is outdoors (rain, no muffling, no 'inside') */
  #onRoof(b, p) { return b.spec.roofLevel !== undefined && this.#levelOf(b, p) >= b.spec.roofLevel; }

  /** a save position is fine if it is not inside a wall / furniture of any building (y = feet, for upper floors) */
  standOk(x, z, y = 0) {
    for (const b of this.buildings) {
      const l = this.#local(b, { x, z }); if (!inRect(b.hull, l.x, l.z)) continue;
      const L = this.#levelOf(b, { y });
      if (this.#onStairs(b, l)) continue;
      if (b.levels[L].obs.some((r) => !r.shaft && inRect(r, l.x, l.z, 0.3))) return false;   // (standing in a lift cab is fine)
    }
    return true;
  }

  #blocked(b, ax, az, bx, bz, ignore) {
    for (let i = 0; i < b.exp.length; i++) { if (ignore.has(i)) continue; if (segHitsRect(ax, az, bx, bz, b.exp[i])) return true; }
    return false;
  }

  /** first closed door the polyline crosses: { door, seg } */
  #doorOnPath(b, path, maxSeg = 3) {
    let best = null;
    for (const d of b.doors ?? []) {
      if (d.angle > 0.9) continue;                            // open (doors are on the ground floor)
      const A = d.c.x - d.n.z * d.half, Az = d.c.z + d.n.x * d.half, B = d.c.x + d.n.z * d.half, Bz = d.c.z - d.n.x * d.half;
      for (let i = 0; i < Math.min(path.length - 1, maxSeg); i++) {
        if (segsCross(path[i][0], path[i][1], path[i + 1][0], path[i + 1][1], A, Az, B, Bz)) { if (!best || i < best.seg) best = { door: d, seg: i }; break; }
      }
    }
    return best;
  }

  /** nudge a point that sits in an obstacle's clearance margin out to the margin's edge (so walls stay solid);
   *  points truly inside an obstacle (shouldn't happen) just ignore that obstacle */
  #unpin(b, pt, ignore) {
    for (let it = 0; it < 4; it++) {
      let moved = false;
      for (let i = 0; i < b.exp.length; i++) {
        const r = b.exp[i]; if (ignore.has(i) || !inRect(r, pt.x, pt.z)) continue;
        if (inRect(b.obs[i], pt.x, pt.z)) { ignore.add(i); continue; }
        const dx0 = pt.x - r.x0, dx1 = r.x1 - pt.x, dz0 = pt.z - r.z0, dz1 = r.z1 - pt.z, m = Math.min(dx0, dx1, dz0, dz1);
        if (m === dx0) pt.x = r.x0 - 0.01; else if (m === dx1) pt.x = r.x1 + 0.01; else if (m === dz0) pt.z = r.z0 - 0.01; else pt.z = r.z1 + 0.01;
        moved = true;
      }
      if (!moved) break;
    }
    return pt;
  }

  #plan(b, s0, g0) {
    const ignore = new Set();
    const s = this.#unpin(b, { x: s0.x, z: s0.z }, ignore), g = this.#unpin(b, { x: g0.x, z: g0.z }, ignore);
    if (!this.#blocked(b, s.x, s.z, g.x, g.z, ignore)) return [[s.x, s.z], [g.x, g.z]];
    const n = b.nodes.length, S = n, G = n + 1;
    const dist = new Float64Array(n + 2).fill(Infinity), prev = new Int32Array(n + 2).fill(-1), done = new Uint8Array(n + 2);
    const goalEdges = new Map();
    for (let i = 0; i < n; i++) { const [x, z] = b.nodes[i]; if (!this.#blocked(b, x, z, g.x, g.z, ignore)) goalEdges.set(i, Math.hypot(g.x - x, g.z - z)); }
    dist[S] = 0;
    const nbrs = (u) => {
      if (u === S) { const out = []; for (let i = 0; i < n; i++) { const [x, z] = b.nodes[i]; if (!this.#blocked(b, s.x, s.z, x, z, ignore)) out.push([i, Math.hypot(x - s.x, z - s.z)]); } return out; }
      const out = b.vis[u].slice(); const ge = goalEdges.get(u); if (ge !== undefined) out.push([G, ge]); return out;
    };
    for (let it = 0; it < n + 2; it++) {
      let u = -1, best = Infinity;
      for (let i = 0; i < n + 2; i++) if (!done[i] && dist[i] < best) { best = dist[i]; u = i; }
      if (u < 0 || u === G) break;
      done[u] = 1;
      for (const [v, w] of nbrs(u)) if (dist[u] + w < dist[v]) { dist[v] = dist[u] + w; prev[v] = u; }
    }
    if (!Number.isFinite(dist[G])) return null;
    const path = []; for (let u = G; u >= 0; u = prev[u]) path.push(u === G ? [g.x, g.z] : u === S ? [s.x, s.z] : b.nodes[u]);
    return path.reverse();
  }

  /**
   * Next waypoint from world `from` toward world `to`.
   * @returns {{ point: THREE.Vector3, door: object|null, blocked: boolean }}  blocked = a closed door is in the way here
   */
  route(from, to, { opener = false } = {}) {
    // which building matters: the one we're in / heading into, else the first whose hull the straight line crosses
    let b = null, rank = 9;
    const lf = {}, lt = {};
    for (const c of this.buildings) {
      this.#local(c, from, lf); this.#local(c, to, lt);
      const r = inRect(c.hull, lf.x, lf.z) ? 0 : inRect(c.hull, lt.x, lt.z) ? 1 : segHitsRect(lf.x, lf.z, lt.x, lt.z, c.hull) ? 2 : 9;
      if (r < rank) { rank = r; b = c; }
    }
    if (!b) return { point: to, door: null, blocked: false };
    const s = this.#local(b, from, {});
    let g = this.#local(b, to, {});
    // v1.3: floors – on the stairs keep climbing / descending; on the wrong floor head for the staircase first
    const ls = this.#levelOf(b, from), lg = this.#levelOf(b, to);
    // v1.5 floor-aware routing: on another floor than the goal → walk to the near end's stairBottom / stairTop
    // waypoint first, then climb along the stair's centre line (route result carries `stair` for the agent)
    if (b.stairs.length) {
      const onRect = this.#stairAt(b, s), cor = this.#stairCorridor(b, s);
      const on = onRect && (ls === onRect.from || ls === onRect.from + 1) ? onRect : (cor && ls !== lg && (ls === cor.from || ls === cor.from + 1) ? cor : null);
      if (on) return this.#stairStep(b, on, lg > on.from, from);
      if (ls !== lg) {
        const st = ls < lg ? b.stairs.find((q) => q.from === ls) : b.stairs.find((q) => q.from === ls - 1);
        if (st) {
          // v1.5.1 approach funnel: stairApproach (1.2 m out, on the centre line) → stairBottom (trigger 1.15 m) → climb
          const up = ls < lg, entry = up ? st.stairBottom : st.stairTop, appr = (up ? st.stairApproach : st.stairApproachTop) ?? entry;
          const lat = Math.abs(this.#stairFrame(st, s).lat);     // only in front of the flight – never from beside the railing
          if ((Math.hypot(s.x - entry[0], s.z - entry[1]) < 1.15 && lat < st.half + 0.35) || Math.hypot(s.x - appr[0], s.z - appr[1]) < 0.6) return this.#stairStep(b, st, up, from);
          g = { x: appr[0], z: appr[1] };
        }
      }
    }
    // v1.5: a door link between the floors (emergency stairwell): walk to it, then step through to the other floor
    const link = ls === lg ? null : b.links.find((q) => (q.from === ls || q.to === ls) && Math.abs((q.from === ls ? q.to : q.from) - lg) < Math.abs(ls - lg));
    if (link) {
      const k = link;
      {
        const here = k.from === ls ? k.a : k.b, there = k.from === ls ? k.b : k.a, toF = k.from === ls ? k.to : k.from;
        if (Math.hypot(s.x - here[0], s.z - here[1]) < 0.7) return { point: this.#toWorld(b, there[0], there[1], b.floors[toF]), door: null, blocked: false, teleport: this.#toWorld(b, there[0], there[1], b.floors[toF]) };
        g = { x: here[0], z: here[1] };
      }
    }
    // v1.4: no stairs between these floors (tower: elevator only) → wait at the lift landing on this floor
    else if (ls !== lg && b.spec.shaft && !b.stairs.some((q) => q.from === Math.min(ls, lg))) g = { x: b.spec.shaft.landing[0], z: b.spec.shaft.landing[1] };
    const lv = b.levels[ls] ?? b.levels[0];
    const path = this.#plan(lv, s, g);
    if (!path) return { point: to, door: null, blocked: false };
    let k = 1; if (path.length > 2 && Math.hypot(path[1][0] - s.x, path[1][1] - s.z) < 0.35) k = 2;
    const hit = ls === 0 ? this.#doorOnPath(b, path) : null;
    if (hit && hit.seg <= k - 1) {
      const d = hit.door;
      const side = (s.x - d.c.x) * d.n.x + (s.z - d.c.z) * d.n.z >= 0 ? 1 : -1;
      const ax = d.c.x + d.n.x * side * 0.75, az = d.c.z + d.n.z * side * 0.75;
      const near = Math.hypot(s.x - ax, s.z - az) < 0.95;
      if (opener && Math.hypot(s.x - d.c.x, s.z - d.c.z) < 1.7 && d.jamT <= 0) this.#setOpen(d, true, 'npc');
      return { point: this.#toWorld(b, ax, az, from.y ?? 0), door: d, blocked: near && d.angle < 0.9 };
    }
    const p = path[Math.min(k, path.length - 1)];
    return { point: this.#toWorld(b, p[0], p[1], from.y ?? 0), door: null, blocked: false };
  }

  /** can an attack from a land on b? (no wall / closed door / big furniture between them) */
  canReach(a, bpos, minH = 0.75) {
    if (Math.abs((a.y ?? 0) - (bpos.y ?? 0)) > 1.4) return false;      // v1.3: no swiping between floors
    return this.#lineCheck(a, bpos, minH, 0);
  }

  #lineCheck(a, bpos, minH, lift) {
    for (const b of this.buildings) {
      const la = this.#local(b, a, {}), lb = this.#local(b, bpos, {});
      if (!inRect(b.hull, la.x, la.z) && !inRect(b.hull, lb.x, lb.z) && !segHitsRect(la.x, la.z, lb.x, lb.z, b.hull)) continue;
      const La = this.#levelOf(b, a, lift), Lb = this.#levelOf(b, bpos, lift);
      if (La !== Lb) {                                   // different floors: a slab is in the way unless both are outside
        const I = b.spec.inner;
        if (inRect(I, la.x, la.z) || inRect(I, lb.x, lb.z) || segHitsRect(la.x, la.z, lb.x, lb.z, I)) return false;
        continue;
      }
      // raw (unexpanded) obstacles taller than a crouch block a swipe
      for (const r of b.levels[La].obs) {
        if (r.y1 - r.y0 < minH) continue;
        if (inRect(r, la.x, la.z) || inRect(r, lb.x, lb.z)) continue;
        if (segHitsRect(la.x, la.z, lb.x, lb.z, r)) return false;
      }
      if (La === 0 && this.#doorOnPath(b, [[la.x, la.z], [lb.x, lb.z]], 1)) return false;
    }
    return true;
  }

  /** clear line from the eye to something you want to use / see (walls, floors & closed doors block; counters don't) */
  lineClear(eye, point) { return this.#lineCheck(eye, point, 1.2, 0.8); }

  // ======================================================================== doors
  #setOpen(d, open, by = 'player') {
    if (open) { if (d.target > 0) return; d.target = 1.5; d.speed = by === 'force' ? 7 : 2.8; d.npcOpened = by === 'npc'; d.npcT = 0; }
    else { if (d.target === 0) return; d.target = 0; d.speed = 3.2; d.npcOpened = false; }
    const dist = this.#hearDist(d);
    if (by === 'force') this.audio?.doorBreak?.(dist);
    else this.audio?.doorCreak?.(open, dist);
    this.dispatchEvent(new CustomEvent('door', { detail: { id: d.id, open, by } }));
  }
  #hearDist(d) { return Math.min(1, Math.hypot(d.world.x - this.controller.position.x, d.world.z - this.controller.position.z) / 45); }

  /** called by ZombieManager each time a zombie hits a closed door */
  /** v1.6: reinforcement tier for a building's door(s): durability ×[1, 1.8, 2.8, 4.2], each blow soaks 0 / 15 / 30 / 45 %. */
  setDoorArmor(id, tier) {
    const t = Math.max(0, Math.min(3, tier | 0));
    for (const d of this.doors) {
      if (d.b.id !== id) continue;
      const base = d.baseHp ?? (d.baseHp = d.maxHp), frac = d.maxHp ? d.hp / d.maxHp : 1;
      d.armor = t; d.maxHp = Math.round(base * [1, 1.8, 2.8, 4.2][t]);
      d.hp = Math.max(1, Math.round(d.maxHp * Math.max(frac, t > (d._lastArmor ?? 0) ? 1 : frac)));   // an upgrade comes fully repaired
      d._lastArmor = t;
    }
  }
  doorOf(id) { return this.doors.find((d) => d.b.id === id) ?? null; }

  bang(d, z) {
    if (!d?.col || d.angle > 0.9 || d.jamT > 0) return;
    let dmg = z?.type === 'sprinter' ? 9 : 11;
    dmg *= (1 - 0.15 * (d.armor ?? 0)) * (z?.cfg?.doorMul ?? 1);   // v1.6: reinforcement soaks blows; a Juggernaut doesn't care
    d.hp = Math.max(0, d.hp - dmg); d.quietT = 0;
    const dist = this.#hearDist(d);
    this.audio?.doorBang?.(dist, d.hp / d.maxHp);
    d.shakeT = 0.25;
    this.onNoise?.(d.world, 22);
    const p = this.controller.position;
    if (dist < 0.4 && performance.now() - d.bangTold > 8000) {
      d.bangTold = performance.now();
      const inside = this.insideWhich(p) === d.b;
      this.hud.toast(inside ? `Something is pounding on the ${d.label.toLowerCase()} door!` : `Zombies are breaking into the ${d.label}`, true);
    }
    if (d.hp <= 0) {
      d.jamT = d.b.spec.home ? 25 : 20;
      this.#setOpen(d, true, 'force');
      this.onShake?.(Math.max(0, 0.8 - dist));
      if (dist < 0.6) this.hud.toast(`The ${d.label} door gave way!`, true);
    }
  }

  /** zombies standing in a doorway (so the door can't be shut) */
  #doorwayBusy(d) {
    for (const z of this.zombies?.zombies ?? []) if (z.state !== 'Dead' && z.root.visible && Math.hypot(z.pos.x - d.world.x, z.pos.z - d.world.z) < 0.9) return 'zombie';
    for (const n of this.zombies?.npcs ?? []) if (n.alive && !n.riding && Math.hypot(n.pos.x - d.world.x, n.pos.z - d.world.z) < 0.75) return 'npc';
    const p = this.controller.position; if (Math.hypot(p.x - d.world.x, p.z - d.world.z) < 0.55) return 'player';
    return null;
  }

  #lookDoor() {
    if (!this.doors.length) return null;
    const meshes = [], near = [];
    const p = this.controller.position;
    for (const d of this.doors) if (Math.hypot(d.world.x - p.x, d.world.z - p.z) < 4 && this.buildings.includes(d.b) && this.#live(d.b)) { meshes.push(...d.meshes); near.push(d); }   // v3.0.7b: never a ghost door (dropped / hidden building)
    if (!near.length) return null;
    this.camera.getWorldPosition(_v); this.camera.getWorldDirection(_w);
    // v2.9.8: start the ray 0.45 m behind the eye – nose to the door the camera sits on (or in) the leaf and a ray from
    // the eye misses its front face, so the prompt vanished right where you stand to open it
    _v.addScaledVector(_w, -0.45); this._ray.set(_v, _w); this._ray.far = 3.45;
    const hit = meshes.length ? this._ray.intersectObjects(meshes, false).find((h) => h.distance > 0.2) : null, hd = hit?.object.userData.door;
    if (hd && this.doors.includes(hd)) return hd;
    // v2.5c touch bounds: the leaf is a 7–19 cm slab, and an OPEN door is edge-on to you – a thumb-aimed crosshair
    // missed it. Fall back to the doorway itself: within 1.9 m of its centre and within ~55° of where you look.
    const fx = _w.x, fz = _w.z, fl = Math.hypot(fx, fz) || 1;
    let best = null, bs = Infinity;
    for (const d of near) {
      const dx = d.world.x - p.x, dz = d.world.z - p.z, dist = Math.hypot(dx, dz);
      if (dist > 1.9 || Math.abs((d.world.y ?? p.y) - p.y) > 1.6) continue;
      const cos = dist < 0.35 ? 1 : (dx * fx + dz * fz) / (dist * fl);
      if (cos < (dist < 0.9 ? 0.3 : 0.57)) continue;   // v2.9.8: right at the door its centre is off to the side
      const score = dist * (2 - cos);
      if (score < bs) { bs = score; best = d; }
    }
    return best;
  }

  /** v2.8: where this building's porch light goes (world { x, y, z, ry }) – beside its front door (porchLocal), or for a
   *  building without a door (the barn's open bay) centred over its first opening, 3.4 m up */
  porchAnchor(b, porchLocal) {
    if (!b?.root || !porchLocal) return null;
    b.root.updateMatrixWorld(true);
    const d = b.door, P = d ? null : b.spec.portals?.[0];
    let L;
    if (d) {
      const hy = d.hinge.getWorldPosition(new THREE.Vector3()).y - b.root.getWorldPosition(new THREE.Vector3()).y;   // floor of the doorway (porch steps)
      L = porchLocal([d.c.x, d.c.z], [d.n.x, d.n.z], d.half, hy + (d.col.box.max.y || 2.1));
    } else if (P) L = { lx: P.c[0] + P.n[0] * 0.1, ly: Math.min((b.spec.roof?.y ?? 4.4) - 1, 3.4), lz: P.c[1] + P.n[1] * 0.1, ny: Math.atan2(P.n[0], P.n[1]) };
    else return null;
    const w = b.root.localToWorld(new THREE.Vector3(L.lx, L.ly, L.lz)), f = b.root.localToWorld(new THREE.Vector3(L.lx + Math.sin(L.ny), L.ly, L.lz + Math.cos(L.ny)));
    const r = b.root.getWorldPosition(new THREE.Vector3());
    return { x: w.x, y: w.y, z: w.z, ry: Math.atan2(f.x - w.x, f.z - w.z), id: b.id, hx: r.x, hz: r.z, shown: () => !!b.root.parent && b.root.visible };
  }

  /** v2.6.2.1: register exterior door positions for sealed DH hero buildings */
  addSealedDoors(list = []) { if (Array.isArray(list)) this.sealedDoors.push(...list); }

  #lookSealedDoor(p) {
    if (!this.sealedDoors.length) return null;
    this.camera.getWorldDirection(_w);
    const fx = _w.x, fz = _w.z, fl = Math.hypot(fx, fz) || 1;
    let best = null, bs = Infinity;
    for (const sd of this.sealedDoors) {
      const dx = sd.x - p.x, dz = sd.z - p.z, dist = Math.hypot(dx, dz);
      if (dist > 2.8 || Math.abs((sd.y ?? p.y) - p.y) > 2.2) continue;
      const cos = dist < 0.7 ? 1 : (dx * fx + dz * fz) / (dist * fl);
      if (cos < 0.45) continue;
      const score = dist * (2 - cos);
      if (score < bs) { bs = score; best = sd; }
    }
    return best;
  }

  /** v2.5c: facing a building that cannot be entered (boarded up) – once per building a minute, after 0.6 s */
  #sealedHint(dt, p, sealedDoor = null) {
    this._sealT = (this._sealT ?? 0) - dt; if (this._sealT > 0) return;
    this._sealT = 0.2;
    this.camera.getWorldDirection(_w); const l = Math.hypot(_w.x, _w.z) || 1;
    const x = p.x + (_w.x / l) * 1.1, z = p.z + (_w.z / l) * 1.1;
    let key = sealedDoor ? sealedDoor.key : null, slot = false;
    if (!key && CITY.insideBuilding(x, z, 0.2)) { key = `s${Math.round(x / 8)},${Math.round(z / 8)}`; slot = true; }
    else if (!key) { const L = this._lots ??= CITY.districtLots(); const hit = L.find((q) => CITY.inLot(q, x, z, 0.2)); if (hit && !hit.enter && !hit.swapId) key = `l${hit.x | 0},${hit.z | 0}`; }
    // never about a building you CAN enter (its door may be round the far side, or not streamed in yet). v2.7.4: only for the
    // old street slots – a lot hit is one known boarded-up building, and the 22 m rule silenced most of dense Harlow
    if (key && slot && (this.buildings.some((b) => Math.hypot(b.root.position.x - x, b.root.position.z - z) < 22) || Object.values(CITY.ENTERABLE ?? {}).some((E) => Math.hypot(E.x - x, E.z - z) < 22))) key = null;
    if (!key || this.insideWhich(new THREE.Vector3(x, p.y, z)) || this.doors.some((d) => Math.hypot(d.world.x - p.x, d.world.z - p.z) < 6)) { this._sealKey = null; this._sealAcc = 0; return; }
    if (key !== this._sealKey) { this._sealKey = key; this._sealAcc = 0; return; }
    this._sealAcc += 0.2;
    this._sealTold ??= new Map();
    if (this._sealAcc >= 0.6 && performance.now() - (this._sealTold.get(key) ?? -1e9) > 60000 && performance.now() - (this._sealAny ?? -1e9) > 8000) {
      this._sealTold.set(key, performance.now()); this._sealAny = performance.now();
      this.hud.toast('Boarded up from inside — no way in here. Buildings you can enter have a door you can open (pinned on the map).');
    }
  }

  /** v2.7.4: take down the door prompt this system put up – only if the HUD still shows it (another system may own it now) */
  #dropDoorPrompt() {
    if (!this._doorPrompt) return;
    const shown = this.hud.el?.promptMain?.innerHTML;
    if (shown === undefined || shown === this._doorPrompt) this.hud.prompt(null);
    this._doorPrompt = null;
  }

  // ======================================================================== frame
  update(dt, { paused = false, driving = false } = {}) {
    const p = this.controller.position;
    // doors: swing, jam timers, slow repair, npc auto-close
    for (const d of this.doors) {
      if (d.jamT > 0) { d.jamT -= dt; if (d.jamT <= 0) { d.hp = Math.max(d.hp, d.maxHp * 0.35); } }
      if (Math.abs(d.angle - d.target) > 1e-3) {
        const step = d.speed * dt; d.angle += Math.max(-step, Math.min(step, d.target - d.angle));
        if (d.target === 0 && d.angle <= 0.001) { d.angle = 0; this.audio?.doorShut?.(this.#hearDist(d)); }
        this.#syncCollider(d);
      }
      if (d._pressT > 0 && (d._pressT -= dt) <= 0 && d.target > 0 && Math.abs(d.angle - d._pressA) < 0.2 && d.jamT <= 0) {   // v3.0.7b: opened but the leaf never moved
        console.warn('[door] stuck after E – forcing it open', d.id, d.b.name, { target: d.target, angle: d.angle, speed: d.speed });
        d.angle = d.target; this.#syncCollider(d);
      }
      if (d.shakeT > 0) { d.shakeT -= dt; d.hinge.rotation.y = d.angle + Math.sin(d.shakeT * 90) * 0.03 * Math.max(0, d.shakeT / 0.25); d.hinge.updateMatrixWorld(true); }
      d.quietT += dt;
      if (d.quietT > 12 && d.angle < 0.05 && d.hp < d.maxHp && d.jamT <= 0) d.hp = Math.min(d.maxHp, d.hp + dt * 2);
      if (d.npcOpened && d.target > 0 && d.jamT <= 0) {
        let near = Math.hypot(p.x - d.world.x, p.z - d.world.z) < 2.2;
        for (const n of this.zombies?.npcs ?? []) if (n.alive && !n.riding && Math.hypot(n.pos.x - d.world.x, n.pos.z - d.world.z) < 1.8) near = true;
        d.npcT = near ? 0 : d.npcT + dt;
        if (d.npcT > 1.2 && !this.#doorwayBusy(d)) this.#setOpen(d, false, 'npc');
      }
    }

    // player: look at a door, E to open / close
    if (!paused && !driving && this.controller.enabled && !this.game.dead) {
      const e = this.controller.keys.has('KeyE'), pressed = e && !this._ePrev; this._ePrev = e;
      const d = this.#lookDoor();
      if (!d) this.#dropDoorPrompt();   // v2.7.4: looking away clears the door prompt (it stuck, and on touch left a dead Use button)
      if (d) {
        const open = d.target > 0, cond = d.hp < d.maxHp ? ` · door ${Math.round((100 * d.hp) / d.maxHp)}%` : '';
        const fix = d.b.spec.home ? this.reinforceInfo?.(d) : null;   // v1.6: { text } – Shift+E reinforces / repairs
        const shift = this.controller.keys.has('ShiftLeft') || this.controller.keys.has('ShiftRight');
        const armor = d.armor ? ` · reinforced ${['', 'I', 'II', 'III'][d.armor]}` : '';
        if (d.jamT > 0) {   // v2.5c: barred feedback – a press (or a tap on touch, where Use shows) explains why nothing moves
          this.hud.prompt(`${d.label} door — smashed open`, `Jammed: you can shut it again in ${Math.ceil(d.jamT)} s`, null);   // v2.6.2.1: not interactive – no touch Use button
          this._doorPrompt = this.hud.el?.promptMain?.innerHTML ?? true;   // remembered so only OUR prompt is cleared
          if (pressed) this.hud.toast(`The ${d.label.toLowerCase()} door is off its hinges — ${Math.ceil(d.jamT)} s before it will shut`);
        }
        else if (fix && pressed && shift) { this.onReinforce?.(d); }
        else {
          this.hud.prompt(`<kbd>E</kbd> — ${open ? 'close' : 'open'} door`, `${d.label}${armor}${cond}${this.powerTag?.(d.b.id) ?? ''}${fix ? ` · <kbd>Shift</kbd>+<kbd>E</kbd> ${fix.text}` : ''}`, fix ? 'reinforce' : 'interact');   // v2.8: · Powered / · No power (wired buildings)
          this._doorPrompt = this.hud.el?.promptMain?.innerHTML ?? true;   // remembered so only OUR prompt is cleared
          if (pressed) {
            if (open) {
              const busy = this.#doorwayBusy(d);
              if (busy) this.hud.toast(busy === 'player' ? 'Step out of the doorway first' : busy === 'npc' ? 'Someone is in the doorway' : 'Something is in the way!', busy === 'zombie');
              else this.#setOpen(d, false, 'player');
            } else { this.#setOpen(d, true, 'player'); d._pressT = 0.6; d._pressA = d.angle; }   // v3.0.7b: watched – see the stuck-door check in update()
            if (this.debugDoors) console.info('[door]', d.id, d.b.name, { target: d.target, angle: d.angle, leaf: d.meshes.length, live: this.#live(d.b) });
          }
        }
      }
      else if (!this.insideWhich(p)) {
        const sd = this.#lookSealedDoor(p);
        if (sd) {
          this.hud.prompt('Boarded up / Locked', `${sd.label} — no way in here`, 'sealed');
          this._sealedPrompt = true;
          if (pressed) this.hud.toast(`${sd.label} is boarded up / locked — no way in here.`);
        } else if (this._sealedPrompt) {
          this._sealedPrompt = false;
          if (this.hud.promptKind === 'sealed') this.hud.prompt(null);
        }
        this.#sealedHint(dt, p, sd);
      } else if (this._sealedPrompt) {
        this._sealedPrompt = false;
        if (this.hud.promptKind === 'sealed') this.hud.prompt(null);
      }
    } else {
      this.#dropDoorPrompt();
      if (this._sealedPrompt) {
        this._sealedPrompt = false;
        if (this.hud.promptKind === 'sealed') this.hud.prompt(null);
      }
      this._ePrev = this.controller.keys.has('KeyE');
    }

    // indoor state (player)
    const b = driving ? null : this.insideWhich(p);
    if (b !== this.inside) {
      this.inside = b;
      if (b && !this.#lightOf(b) && !this._hinted.has(b.id)) {   // v2.8: a powered house has its lamp on
        this._hinted.add(b.id);
        if (!this.flashlightOn?.()) this.hud.toast(`It's pitch black in here — ${this.touch ? 'tap the torch button' : 'press F for the flashlight'}`);
      }
      this.dispatchEvent(new CustomEvent('indoor', { detail: b?.id ?? null }));
    }
    // v2.7: inside a Dead Harvest city building (no InteriorSystem building) the same dimming applies – main.js sets
    // extraIndoor(p) → 0 outside, 1 in a dark building, less while its breaker is on and power is live (its lamps)
    const ext = !b && !driving ? (this.extraIndoor?.(p) ?? 0) : 0;
    this.indoor += ((b ? 1 : ext) - this.indoor) * (1 - Math.exp(-4 * dt));
    // v1.5.7: an enclosed room hides the city – except a tower's upper floors, whose windows look out over it
    this.enclosed = b && !(b.spec.tower && this.#levelOf(b, p) >= 1) ? b : null;
    const view = this.enclosed ? Math.min(this.indoorView, this.viewDist || Infinity) : this.viewDist;
    this.audio?.setIndoor?.(this.indoor);

    // culling + the shared interior light
    let lightB = null, lightD = Infinity;
    const f = this.focus ?? p;    // v1.5.7: main.js passes the camera (the controller stays put while you drive)
    for (const c of this.buildings) {
      const l = this.#local(c, f, {});
      const dx = Math.max(c.bounds.x0 - l.x, 0, l.x - c.bounds.x1), dz = Math.max(c.bounds.z0 - l.z, 0, l.z - c.bounds.z1);
      const d = Math.hypot(dx, dz);
      const near = d < CULL || c === b;
      if (view && c.root) {
        // v1.5.7: measured to the footprint (a tower's near wall, not its centre)
        const show = c === b || d <= view;
        if (c.root.visible !== show) c.root.visible = show;
      }
      if (c.casters) {
        const cast = !this.shadowNear || d <= this.shadowNear;
        if (cast !== c.shadowOn) { c.shadowOn = cast; for (const m of c.casters) m.castShadow = cast; }
      }
      let anchor = c.anchor;
      if (c.levelGroups) {          // v1.4 towers: only the floor you're on (or the lobby + the floor seen from the street)
        const pl = this.#levelOf(c, p), out = !inRect(c.spec.inner, l.x, l.z), roof = c.spec.roofLevel ?? 99;
        c.levelGroups.forEach((g, L) => { if (!g) return; const v = near && (L === pl || (out && pl === 0 && L < roof)); if (g.visible !== v) g.visible = v; });
        if (c.interior && !c.interior.visible) c.interior.visible = true;
        anchor = pl >= roof ? null : (c.anchors?.[pl] ?? c.anchor);
      } else if (c.interior && c.interior.visible !== near) c.interior.visible = near;
      const Ls = this.#lightOf(c);
      if (Ls && !c.spec.light && !anchor) anchor = this.#lampAt(c, c === b ? this.#levelOf(c, p) : 0);   // v2.8: a powered house's ceiling lamp, on your floor
      c._anchor = anchor; c._light = Ls;
      const lit = Ls && anchor;
      if (near && lit && (c === b ? -1 : d) < lightD) { lightD = c === b ? -1 : d; lightB = c; }
    }
    if (!lightB && this.extraLight) {   // v2.8: inside a powered Dead Harvest building – the shared lamp at its nearest lamp spot
      const x = this.extraLight(p);
      if (x) {
        const X = this._xb ??= { id: 'dh', spec: { light: HOUSE_LAMP }, _light: HOUSE_LAMP, panels: [], _anchor: new THREE.Object3D() };
        if (x.key !== this._xKey) { this._xKey = x.key; X._anchor.position.set(x.x, x.y, x.z); X._anchor.updateMatrixWorld(true); this._lightA = null; }
        lightB = X;
      } else this._xKey = null;
    }
    this.#updateLight(lightB, dt);
  }
  /** v2.8: the light a building shows now – its own spec (gated ones only while the gate is true), or HOUSE_LAMP while it has
   *  power (poweredOf → PorchLights state, i.e. the windows' rule); null = dark, use the torch */
  #lightOf(c) {
    const s = c.spec.light;
    if (s) return !s.gate || this.gates?.[c.id]?.() ? s : null;
    return this.poweredOf?.(c.id) ? HOUSE_LAMP : null;
  }
  /** a ceiling spot for HOUSE_LAMP: the middle of floor L, 2.2 m up (building frame) – made once per floor */
  #lampAt(c, L = 0) {
    const A = c.lampAts ??= [];
    if (!A[L]) {
      const r = c.spec.inner, o = new THREE.Object3D(); o.name = `HouseLamp_L${L}_NoCol`;
      o.position.set((r.x0 + r.x1) / 2, (c.floors?.[L] ?? c.floors?.[0] ?? 0) + 2.2, (r.z0 + r.z1) / 2); c.root.add(o); o.updateMatrixWorld(true);
      A[L] = o;
    }
    return A[L];
  }

  #updateLight(b, dt) {
    const L = this.light;
    if (!b) { if (L.visible) L.visible = false; return; }
    const s = b._light ?? b.spec.light;   // v2.8: HOUSE_LAMP for a powered house
    const anchor = b._anchor ?? b.anchor;
    if (!L.visible || this._lightB !== b || this._lightA !== anchor || this._lightS !== s) {
      L.visible = true; L.color.setHex(s.color); L.distance = s.distance; L.decay = s.decay;
      anchor.getWorldPosition(L.position); this._lightB = b; this._lightA = anchor; this._lightS = s; this._fl = { t: 0, off: 0, level: 1 };
    }
    const f = this._fl; f.t += dt;
    let level = 1;
    if (s.kind === 'warm') level = 0.92 + 0.08 * Math.sin(f.t * 7.1) * Math.sin(f.t * 3.3);
    else {   // dying fluorescent tube: mostly on, stutters, sometimes dark for a second or two
      if (f.off > 0) { f.off -= dt; level = Math.random() < 0.06 ? 0.6 : 0.03; }
      else {
        level = Math.random() < 0.035 ? 0.08 : 0.85 + Math.random() * 0.15;
        if (Math.random() < dt * 0.12) { f.off = 0.6 + Math.random() * 1.8; this.audio?.click?.(); }
      }
    }
    f.level += (level - f.level) * (s.kind === 'warm' ? 1 - Math.exp(-6 * dt) : 0.85);
    L.intensity = s.intensity * f.level;
    for (const m of b.panels) m.emissiveIntensity = f.level * 1.3;
  }

  /** DayNightCycle.post hook (after weather): darker ambient indoors, thinner fog, dimmer lightning wash */
  applyLighting(dn, weather) {
    const k = this.indoor; if (k < 0.002) return;
    const day = dn.daylight ?? 0;                          // v2.6: read before the indoor cut (sun-based, 0 at night)
    const nf = dn.nightFloor;                               // v1.5.1: no outdoor moonlight floor inside – interiors stay dark
    if (nf) { dn.hemi.intensity = Math.max(0, dn.hemi.intensity - nf.hemi * k); dn.sun.intensity = Math.max(0, dn.sun.intensity - nf.sun * k); dn.scene.environmentIntensity = Math.max(0, dn.scene.environmentIntensity - nf.env * k); }
    // v2.6: a little more daytime fill inside (the cut was 82 % hemi / 80 % environment at any hour – rooms read black at
    // noon on a phone). By day it eases to 70 % / 68 %; at night it is unchanged, so the flashlight still matters.
    // No lights are added: this only scales the two global ambient terms (INDOOR_FILL).
    dn.hemi.intensity *= 1 - (INDOOR_FILL.hemiNight - (INDOOR_FILL.hemiNight - INDOOR_FILL.hemiDay) * day) * k;
    dn.scene.environmentIntensity *= 1 - (INDOOR_FILL.envNight - (INDOOR_FILL.envNight - INDOOR_FILL.envDay) * day) * k;
    dn.scene.fog.density *= 1 - 0.55 * k;
    if (weather?.lightning) weather.lightning.intensity *= 1 - 0.6 * k;
  }

  /** prewarm shaders for both interior-light states + visible interiors (no hitch walking up to a building) */
  prewarm(renderer, scene, camera) {
    const vis = this.buildings.map((b) => b.interior?.visible);
    for (const b of this.buildings) if (b.interior) b.interior.visible = true;
    const lb = this.buildings.find((b) => b.spec.light && b.anchor);
    if (lb) { this.light.visible = true; this.light.intensity = 0.01; lb.anchor.getWorldPosition(this.light.position); renderer.compile(scene, camera); }
    this.light.visible = false; renderer.compile(scene, camera);
    this.buildings.forEach((b, i) => { if (b.interior) b.interior.visible = vis[i]; });
  }

  // ======================================================================== world data for other systems
  /** rain must not fall under these roofs: [{x0,x1,z0,z1,y}] world AABBs */
  roofs() {
    return this.buildings.map((b) => {
      const r = b.spec.roof, a = this.#toWorld(b, r.x0, r.z0), c = this.#toWorld(b, r.x1, r.z1);
      return { x0: Math.min(a.x, c.x), x1: Math.max(a.x, c.x), z0: Math.min(a.z, c.z), z1: Math.max(a.z, c.z), y: r.y + b.root.position.y };
    });
  }

  /** map outlines: [{ id, name, corners:[[x,z]×4], door:{x,z}, home }] */
  mapShapes() {
    return this.buildings.map((b) => {
      const r = b.bounds, pts = [[r.x0, r.z0], [r.x1, r.z0], [r.x1, r.z1], [r.x0, r.z1]].map(([x, z]) => { const w = this.#toWorld(b, x, z); return [w.x, w.z]; });
      const ir = b.spec.inner, ipts = [[ir.x0, ir.z0], [ir.x1, ir.z0], [ir.x1, ir.z1], [ir.x0, ir.z1]].map(([x, z]) => { const w = this.#toWorld(b, x, z); return [w.x, w.z]; });
      return { id: b.id, name: b.name, corners: pts, inner: ipts, door: b.door ? { x: b.door.world.x, z: b.door.world.z } : null, home: !!b.spec.home };
    });
  }

  /** world spots for sleepers / walkers in building `id` */
  spawns(id) {
    const b = this.buildings.find((x) => x.id === id); if (!b) return { sleepers: [], walker: null };
    const ry = b.root.rotation.y, F = (f = 0) => b.floors[f] ?? b.floors[0];   // v1.3: s.f = floor index
    const sleepers = (b.spec.sleepers ?? []).map((s) => ({ pos: this.#toWorld(b, s.x, s.z, F(s.f)), yaw: s.yaw + ry }));
    const walker = b.spec.walker ? this.#toWorld(b, b.spec.walker.x, b.spec.walker.z, F(b.spec.walker.f)) : null;
    return { sleepers, walker };
  }

  /** v1.3: supply-crate spots inside building `id` (world pos + yaw) – main.js drops supply_crate.glb there */
  crateSpots(id) {
    const b = this.buildings.find((x) => x.id === id); if (!b) return [];
    return (b.spec.crates ?? []).map((c) => { const f = b.floors[c.f ?? 0] ?? 0, q = this.fitInside(b, c.x, c.z, 0.45, 0.45, this.floorY(b, c.x, c.z, f) ?? f, 0.9); return { pos: this.#toWorld(b, q.x, q.z, q.y), yaw: b.root.rotation.y + (c.ry ?? 0) }; });   // v3.0.7b: on the real floor, inside the room
  }

  /** cheat teleport: just outside the front door, facing it (controller yaw: forward = (−sin, −cos)) */
  teleportSpot(id, roof = false) {
    const b = this.buildings.find((x) => x.id === id); if (!b) return null;
    if (roof && b.spec.roofSpot) {   // v1.4: a tower's rooftop, looking out over the parapet (front)
      const r = b.spec.roofSpot, pos = this.#toWorld(b, r.x, r.z, b.floors[r.f] + 0.05), ahead = this.#toWorld(b, r.x, 0);
      return { pos, yaw: Math.atan2(-(ahead.x - pos.x), -(ahead.z - pos.z)), name: `${b.name} rooftop`, roof: true };
    }
    const t = b.spec.teleport;
    const pos = this.#toWorld(b, t.x, t.z);
    const door = b.door ? b.door.world : b.center;
    return { pos, yaw: Math.atan2(-(door.x - pos.x), -(door.z - pos.z)), name: b.name };
  }

  // ======================================================================== save / load (plain JSON)
  serialize() {
    const doors = { ...(this._doorCache ?? {}) };   // v1.7: doors of streamed-out buildings keep their last state
    for (const d of this.doors) doors[d.id] = { o: d.target > 0 ? 1 : 0, hp: Math.round(d.hp), j: d.jamT > 0 ? Math.ceil(d.jamT) : 0 };
    return { doors };
  }
  restore(data) {
    const doors = data?.doors; if (!doors) return;
    this._doorCache = { ...doors };                  // v1.7: buildings that load later pick their doors up from here
    for (const d of this.doors) {
      const s = doors[d.id]; if (!s) continue;
      d.hp = Math.max(1, Math.min(d.maxHp, Number(s.hp) || d.maxHp));
      d.jamT = Math.max(0, Number(s.j) || 0);
      d.target = d.angle = s.o ? 1.5 : 0;
      this.#syncCollider(d);
    }
  }
}
