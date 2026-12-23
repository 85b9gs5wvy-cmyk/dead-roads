// BaseManager.js – the safehouse as a home base:
//   • supply locker (and front door) on the porch: deposit a rucksack (E) or open the Community & Base menu
//   • 3 upgradeable facilities: Sleeping Area, Infirmary, Workshop (paid with Materials)
//   • daily upkeep at dawn: Food per living survivor, Materials per facility level
//   • rucksack weight: slower movement and faster stamina drain until deposited
import * as THREE from 'three';
import { YARD, YardUpgrades, plotFood, OUTPOST_UTILITY } from './BaseUpgrades.js';   // v2.5c Step 2
import { AMMO_RECIPES, craftAmmo, canCraftAmmo } from './AmmoCrafting.js';
import { beds as bedCount, foodNeed } from './Survivors.js';   // v2.9 Phase B1

/**
 * v2.2a – the ONE source of truth for the starting safehouse: out of town, beside Highway 12 (south of the perimeter
 * loop). CityLayout (the building + its level yard), main.js (safehouse.glb, the new-game spawn, the map's home icon)
 * and the cheat menu's safehouse teleport all read these numbers. The house's front (local +Z) faces the highway (+x).
 *   x, z  – the house origin (footprint centre) · ry – its rotation · door – front door, local z · out – metres
 *   outside the door where a new game starts
 */
export const STARTING_SAFEHOUSE_POS = Object.freeze({ x: -33, z: -378, ry: Math.PI / 2, door: 4.0, out: 6, name: 'Safehouse (Highway 12)' });
/** world point `lz` m along the house's local +Z (front) axis, `lx` across it */
export function safehouseLocal(lx, lz) {
  const S = STARTING_SAFEHOUSE_POS, c = Math.cos(S.ry), s = Math.sin(S.ry);
  return { x: S.x + lx * c + lz * s, z: S.z - lx * s + lz * c };
}
/** where a NEW GAME starts: ~6 m outside the front door, on the ground, facing the house (and the road behind you) */
export function startingSpawn(heightAt = () => 0) {
  const S = STARTING_SAFEHOUSE_POS, p = safehouseLocal(0, S.door + S.out);
  return { pos: new THREE.Vector3(p.x, heightAt(p.x, p.z), p.z), yaw: S.ry };   // forward (−sin yaw, −cos yaw) → the front door
}

export const FACILITIES = {
  sleeping: {
    name: 'Sleeping Area', costs: [4, 8, 14],
    effects: ['Bedrolls on the floor', 'Cots: resting survivors recover Fatigue 75% faster', 'Bunks: 2.5× Fatigue recovery', 'Quiet room: 3.25× Fatigue recovery'],
  },
  infirmary: {
    name: 'Infirmary', costs: [5, 9, 15],
    effects: ['A first-aid box', 'Treats Trauma 2× faster · heals you while at base', 'Treats Trauma 3× faster', 'Treats Trauma 4× faster · strong healing at base'],
  },
  workshop: {
    name: 'Workshop', costs: [4, 8, 14],
    effects: ['A toolbox', 'Repairs the crowbar over time · +10% melee damage', 'Faster repairs · +20% melee damage', 'Fastest repairs · +30% melee damage'],
  },
  // v2.9.4 (Phase B5): facilities built into the home's free slots (slot: true) – saved in `fac`, delta-only
  kitchen: { slot: true, name: 'Kitchen', costs: [6, 10, 16],
    effects: ['No kitchen – cooks work the house stove', 'Stove & larder: the Cook job ×1.5 · hot meals lift morale more', 'Range & cold store: the Cook job ×2', 'Canteen: the Cook job ×2.5'] },
  radio: { slot: true, name: 'Radio Room', costs: [6, 10, 16],
    effects: ['No radio room – the operator uses the hand set', 'Base set: the Radio operator job ×1.5 · more distress calls', 'Tall antenna: ×2 · more distress calls', 'Relay station: ×2.5 · the most distress calls'] },
  storage: { slot: true, name: 'Storage', costs: [5, 9, 14],
    effects: ['Piles in the corner', 'Shelving: going short of Food hurts 25 % less', 'Store room: shortfalls hurt 50 % less', 'Warehouse: shortfalls hurt 75 % less · facilities never fall apart from a Materials shortfall'] },
  training: { slot: true, name: 'Training Area', costs: [6, 11, 18],
    effects: ['No training', 'Targets & a heavy bag: people at home slowly train their weakest skill (up to 4 stars)', 'Faster training', 'Fastest training'] },
  generator: { slot: true, name: 'Generator Room', costs: [8, 12, 18],
    effects: ['No generator room', 'Insulated generator: the home has its own quiet power – 1 Fuel each dawn', 'Bigger tank: 1 Fuel every second dawn', 'Solar & batteries: free power'] },
  latrine: { slot: true, name: 'Latrine & Water', costs: [4, 8, 12],
    effects: ['A bucket out back', 'Latrine & rain tank: +1 morale each dawn', 'Wash house: +2 morale each dawn', 'Filtered water: +2 morale each dawn'] },
};
export const SLOT_FACILITIES = Object.keys(FACILITIES).filter((id) => FACILITIES[id].slot);
/** v2.9.4: free facility slots at each home (the three original facilities don't use one) */
export const HOME_SLOTS = { safehouse: 3, farmhouse: 4, ranger: 3, waterfront: 5, precinct: 5 };
/** in-game hours to build level 1 / 2 / 3; each Builder on the job speeds it up 50 % */
export const BUILD_HOURS = [2, 5, 10];
/** Workshop scrap: surplus broken down into Materials over in-game hours (Workshop needed; a Mechanic speeds it up) */
export const SCRAP = {
  ammo:        { name: '10 Ammo', take: { ammo: 10 }, get: 3, hours: 1 },
  molotov:     { name: 'a Molotov', inv: 'molotov', get: 1, hours: 0.5 },
  firecracker: { name: 'Firecrackers', inv: 'firecracker', get: 1, hours: 0.5 },
  toolkit:     { name: 'a Vehicle Toolkit', inv: 'toolkit', get: 3, hours: 1.5 },
};

// v1.6: base fortifications (FortificationSystem builds them, the Workshop menu and the doors / windows sell them).
//   costs[i] = Materials to go from tier i to tier i + 1
export const FORTS = {
  door:   { name: 'Front door', costs: [5, 9, 14], tiers: ['Bare door', 'Planked', 'Steel-braced', 'Armour-plated'],
            desc: ['Breaks after ~9 blows', 'Durability ×1.8 · soaks 15 % of every blow', 'Durability ×2.8 · soaks 30 %', 'Durability ×4.2 · soaks 45 %'] },
  window: { name: 'Windows (8)', costs: [2, 4, 6], hp: [35, 110, 220, 380], repair: 1, tiers: ['Old boards', 'Planked', 'Sheet metal', 'Steel shutters'] },
  spikes: { name: 'Spike barricades', slots: 10, costs: [3, 4], hp: [0, 90, 200], dps: [0, 9, 16], slow: [1, 0.5, 0.35], tiers: ['—', 'Wooden stakes', 'Metal spikes'] },
  tower:  { name: 'Watchtower', cost: 12, desc: 'A guard posted up top shoots anything that comes at the house (32 m, sieges included)' },
};

// Phase 7: Workshop crafting (carried gear → game.inventory)
export const CRAFTS = {
  molotov:     { name: 'Molotov Cocktail', desc: 'Throw (G) — burning patch, heavy damage over time', cost: { fuel: 1, materials: 1 } },
  firecracker: { name: 'Firecrackers', desc: 'Throw (G) — pops for 8 s and pulls zombies to it', cost: { materials: 2 } },
  toolkit:     { name: 'Vehicle Toolkit', desc: 'Hold E at the truck\'s hood to repair it to 100%', cost: { materials: 5 } },
};

// v1.7: where home is. Moving costs Materials and needs enough living survivors to hold the bigger place.
export const HOME_BASES = {
  safehouse: { name: 'Safehouse', materials: 0, survivors: 0, desc: 'The starting safehouse beside Highway 12, south of the city — fortifications and the watchtower live here' },
  precinct: { name: 'Police Precinct', materials: 45, survivors: 3, desc: 'Downtown, brick walls and an armoury next door' },
  waterfront: { name: 'Waterfront Warehouse', building: 'mill', materials: 40, survivors: 4, desc: 'The Millbrook mill on the Bramble River — big, solid, a long way from downtown' },   // v2.0
  ranger: { name: 'Ranger Station', building: 'ranger', materials: 40, survivors: 4, desc: 'Oakridge, up in the pines — the fire tower sees everything coming' },   // v2.0
  farmhouse: { name: 'Farmhouse Compound', materials: 35, survivors: 4, desc: 'Ridge Farm out on Route 9 — quiet, far from the hordes, close to fuel' },
};

export class BaseManager extends EventTarget {
  /**
   * @param {object} o
   * @param {GameState} o.game @param {CommunityManager} o.community @param {FirstPersonController} o.controller
   * @param {THREE.Camera} o.camera @param {HUD} o.hud @param {WeaponSystem} o.weapon
   * @param {THREE.Object3D} o.house safehouse root @param {THREE.Object3D|null} o.locker supply locker root
   * @param {AudioDirector} [o.audio]
   */
  constructor({ game, community, controller, camera, hud, weapon, house, locker, audio = null }) {
    super();
    Object.assign(this, { game, community, controller, camera, hud, weapon, house, locker, audio });
    this.levels = Object.fromEntries(Object.keys(FACILITIES).map((id) => [id, 0]));   // v2.9.4: + the slot facilities
    this.build = null;            // v2.9.4: { id, to, need, done } – one build at a time, in in-game hours
    this.scrap = [];              // v2.9.4: Workshop scrap queue [{ id, done }]
    this.genRoomOn = false;       // v2.9.4: the Generator Room had its Fuel this dawn
    this.bonusFood = 0;            // Phase 4: claimed outposts deliver food each dawn
    this.radius = 16;
    this.onOpenMenu = null;
    this.meshes = [];
    this._ray = new THREE.Raycaster(); this._o = new THREE.Vector3(); this._d = new THREE.Vector3();
    this._ePrev = false;

    const register = (root, kind) => root?.traverse((o) => { if (o.isMesh) { o.userData.baseKind = kind; this.meshes.push(o); } });
    register(locker, 'locker');
    register(house?.getObjectByName('Door_NoCol'), 'door');   // v1.1 models only – v1.2's front door opens (InteriorSystem)

    this.center = new THREE.Vector3(); if (house) house.getWorldPosition(this.center);
    // where survivors come out when you switch / respawn: v1.2 – inside the main room by the work lamp, facing the front door
    this.spawn = house ? house.localToWorld(new THREE.Vector3(0.8, 0.6, 1.8)) : new THREE.Vector3();
    this.spawnYaw = house ? house.rotation.y + Math.PI : 0;
    this.homeId = 'safehouse';
    this.sites = { safehouse: { center: this.center.clone(), spawn: this.spawn.clone(), spawnYaw: this.spawnYaw, locker: locker ? { pos: locker.position.clone(), yaw: locker.rotation.y } : null } };
    this.onRelocate = null;   // (id) – main.js re-points the siege, map marker, locker colliders
    // v2.5c Step 2: yard & plot upgrades (walls / gate / barricades / garden plots at the safehouse, the reloading bench at home)
    this.yard = new YardUpgrades();
    this.outposts = [];       // main.js: every OutpostSystem – their utility tiers add to the dawn delivery
  }

  // ---- v2.5c Step 2: yard & plot upgrades, ammo crafting ---------------------------------------------------------------
  /** within the starting safehouse's yard (the walls / plots are built round that house, wherever home is) */
  get atSafehouse() {
    const S = this.sites.safehouse?.center ?? this.center, p = this.controller.position;
    return Math.hypot(p.x - S.x, p.z - S.z) < 24;
  }
  /** people who can work on a build: you + everyone resting at home (CommunityManager.workforce) */
  get crew() { return this.community.workforce?.() ?? this.community.living.length; }
  yardCtx() { return { materials: this.game.resources.materials, crew: this.crew, workshop: this.levels.workshop, atSafehouse: this.atSafehouse, atBase: this.atBase }; }
  yardCheck(id) { return this.yard.check(id, this.yardCtx()); }
  yardUpgrade(id) {
    const r = this.yard.upgrade(id, this.yardCtx(), (cost) => this.game.addResource('materials', -cost));
    if (!r.ok) return r;
    this.audio?.upgrade();
    this.dispatchEvent(new CustomEvent('yard', { detail: { id, tier: r.tier } }));   // PerimeterSystem / FarmYards rebuild · save
    return r;
  }
  /** the bench you can use where you stand: the home bench, or a claimed outpost's workbench */
  benchAt() {
    let best = { tier: this.atBase ? this.yard.tier('bench') : 0, where: this.atBase ? this.homeName : null };
    for (const o of this.outposts) {
      const t = o.benchTier?.() ?? 0;
      if (t > best.tier && o.playerNear?.()) best = { tier: t, where: o.name };
    }
    return best;
  }
  ammoCheck(id) { const b = this.benchAt(); return canCraftAmmo(id, { benchTier: b.tier, resources: this.game.resources, cheats: this.game.cheats }); }
  craftAmmo(id) {
    const b = this.benchAt(), r = craftAmmo(id, this.game, b.tier);
    if (!r.ok) return r;
    this.yard.logCraft(id);
    this.audio?.upgrade();
    this.dispatchEvent(new CustomEvent('crafted', { detail: `ammo:${id}` }));
    return { ...r, where: b.where, name: AMMO_RECIPES[id].name };
  }
  /** what arrives at dawn on top of the claims' food: garden plots + outpost utilities */
  dawnExtras() {
    const pt = this.yard.tier('plots'), food = plotFood(pt, this.crew) + (pt > 0 ? Math.min(pt + 1, Math.floor(this.community.jobPower?.('gardener') ?? 0)) : 0);   // v2.9.2: the Gardener job (≤ tier + 1)
    let ofood = 0, omats = 0;
    for (const o of this.outposts) { if (!o.claimed) continue; const u = o.utility ?? 0; ofood += OUTPOST_UTILITY.food[u]; omats += OUTPOST_UTILITY.materials[u]; }
    return { plots: food, outpostFood: ofood, outpostMaterials: omats };
  }

  get homeName() { return HOME_BASES[this.homeId]?.name ?? 'Safehouse'; }
  /** v1.7: can the community move home to `id`? */
  canRelocate(id) {
    const B = HOME_BASES[id];
    if (!B || !this.sites[id]) return { ok: false, why: 'Unknown base' };
    if (id === this.homeId) return { ok: false, why: 'Already home' };
    if (this.game.rucksack) return { ok: false, why: 'Deposit your rucksack first' };
    const living = this.community.living.length;
    if (living < B.survivors) return { ok: false, why: `Needs ${B.survivors} survivors (you have ${living})` };
    if (this.game.resources.materials < B.materials) return { ok: false, why: `Needs ${B.materials} Materials` };
    return { ok: true };
  }
  /** v1.7: move home. free = restoring a save */
  relocate(id, { free = false } = {}) {
    if (!free) { const c = this.canRelocate(id); if (!c.ok) return c; this.game.addResource('materials', -HOME_BASES[id].materials); }
    const S = this.sites[id]; if (!S) return { ok: false, why: 'Unknown base' };
    this.homeId = id;
    this.center.copy(S.center); this.spawn.copy(S.spawn); this.spawnYaw = S.spawnYaw;
    if (this.locker && S.locker) { this.locker.position.copy(S.locker.pos); this.locker.rotation.y = S.locker.yaw; this.locker.updateMatrixWorld(true); }
    this.onRelocate?.(id);
    this.dispatchEvent(new CustomEvent('relocated', { detail: id }));
    return { ok: true };
  }

  get atBase() {
    const p = this.controller.position;
    return Math.hypot(p.x - this.center.x, p.z - this.center.z) < this.radius;
  }

  // ---------------------------------------------------------------------------------
  /** v2.9: beds at the current home (+ its Sleeping Area) – how many people live here without crowding */
  beds() { return bedCount(this.homeId ?? 'safehouse', this.levels.sleeping); }
  upkeepForecast() {
    const raw = foodNeed(this.community.living), food = Math.max(Math.ceil(raw / 2), raw - Math.floor((this.community.jobPower?.('cook') ?? 0) * (1 + 0.5 * (this.levels.kitchen ?? 0))));   // v2.9.4: × the Kitchen   // v2.9: 1 Food per survivor, ½ for Iron Gut (rounded up) · v2.9.2: the Cook job, never below half
    const materials = Object.values(this.levels).reduce((a, n) => a + n, 0);   // v2.9.4: 1 per level of every facility
    return { food, materials };
  }

  // ---- v2.9.4 (Phase B5): slots, build time, Rush ----------------------------------------------------------------------
  slots() { return HOME_SLOTS[this.homeId ?? 'safehouse'] ?? 3; }
  slotsUsed() { return SLOT_FACILITIES.filter((id) => this.levels[id] > 0 || this.build?.id === id).length; }
  /** can facility `id` be built / upgraded now? → { ok, why?, cost, hours } */
  canUpgrade(id) {
    const f = FACILITIES[id], lvl = this.levels[id] ?? 0;
    if (!f || lvl >= 3) return { ok: false, why: 'Fully upgraded' };
    const cost = f.costs[lvl], hours = BUILD_HOURS[lvl];
    if (this.build) return { ok: false, why: `Already building: ${FACILITIES[this.build.id].name}`, cost, hours };
    if (f.slot && lvl === 0 && this.slotsUsed() >= this.slots()) return { ok: false, why: `No free slot (${this.slots()} at the ${this.homeName})`, cost, hours };
    if (this.game.resources.materials < cost) return { ok: false, why: `Needs ${cost} Materials`, cost, hours };
    return { ok: true, cost, hours };
  }
  /** start building the next level (pays now; it is done after BUILD_HOURS in-game hours, sooner with Builders) */
  upgrade(id) {
    const c = this.canUpgrade(id); if (!c.ok) return c;
    this.game.addResource('materials', -c.cost);
    this.build = { id, to: this.levels[id] + 1, need: c.hours, done: 0 };
    this.audio?.upgrade?.();
    this.dispatchEvent(new CustomEvent('building', { detail: { ...this.build } }));
    return { ok: true, hours: c.hours, building: true };
  }
  rushCost() { const b = this.build; return b ? Math.ceil(FACILITIES[b.id].costs[b.to - 1] * 0.5) : 0; }
  /** finish the current build now for +50 % Materials */
  rush() {
    const b = this.build; if (!b) return { ok: false, why: 'Nothing is being built' };
    const cost = this.rushCost(); if (this.game.resources.materials < cost) return { ok: false, why: `Rush needs ${cost} Materials` };
    this.game.addResource('materials', -cost); this._finishBuild(); return { ok: true };
  }
  _finishBuild() {
    const b = this.build; if (!b) return; this.build = null;
    this.levels[b.id] = Math.max(this.levels[b.id], b.to);
    if (b.id === 'generator') this.genRoomOn = true;   // the first day's power is on the house
    this.audio?.upgrade?.();
    this.dispatchEvent(new CustomEvent('upgraded', { detail: { id: b.id, level: this.levels[b.id] } }));
  }
  /** in-game hours since the last call (clock() = day × 24 + hour – time skips, sleep and the cheat clock all count; never negative) */
  _hours() {
    const now = this.clock?.(); if (!Number.isFinite(now)) return 0;
    const last = this._clock ?? now; this._clock = now;
    return Math.max(0, Math.min(48, now - last));
  }
  /** builds and the scrap queue move on with in-game time (BaseManager.update, every frame – paused or not) */
  tickWork() {
    const dh = this._hours(); if (!dh) return;
    if (this.build) {
      this.build.done += dh * (1 + 0.5 * Math.min(4, this.community.jobPower?.('builder') ?? 0));
      if (this.build.done >= this.build.need) this._finishBuild();
    }
    if (this.scrap.length && this.levels.workshop > 0) {
      const q = this.scrap[0], R = SCRAP[q.id];
      q.done += dh * (1 + 0.5 * Math.min(3, this.community.jobPower?.('mechanic') ?? 0));
      if (q.done >= R.hours) { this.scrap.shift(); this.game.addResource('materials', R.get); this.dispatchEvent(new CustomEvent('scrapped', { detail: { id: q.id, get: R.get } })); }
    }
  }
  canScrap(id) {
    const R = SCRAP[id]; if (!R) return { ok: false, why: '' };
    if (this.levels.workshop <= 0) return { ok: false, why: 'Needs a Workshop' };
    if (this.scrap.length >= 5) return { ok: false, why: 'The scrap pile is full (5)' };
    if (R.take) for (const [k, n] of Object.entries(R.take)) if ((this.game.resources[k] ?? 0) < n) return { ok: false, why: `Needs ${n} ${k}` };
    if (R.inv && !((this.game.inventory?.[R.inv] ?? 0) > 0)) return { ok: false, why: 'None to spare' };
    return { ok: true };
  }
  /** put something on the Workshop scrap pile (taken now, Materials when it is broken down) */
  addScrap(id) {
    const c = this.canScrap(id); if (!c.ok) return c; const R = SCRAP[id];
    if (R.take) for (const [k, n] of Object.entries(R.take)) this.game.addResource(k, -n);
    if (R.inv) this.game.inventory[R.inv]--;
    this.scrap.push({ id, done: 0 });
    return { ok: true };
  }
  /** `fac` save record: slot-facility levels, the build and the scrap pile – absent while all are empty */
  facSerialize() {
    const l = Object.fromEntries(SLOT_FACILITIES.filter((id) => this.levels[id] > 0).map((id) => [id, this.levels[id]]));
    const out = { v: 1, ...(Object.keys(l).length ? { l } : {}), ...(this.build ? { b: { ...this.build } } : {}), ...(this.scrap.length ? { s: this.scrap.map((q) => [q.id, Math.round(q.done * 100) / 100]) } : {}), ...(this.genRoomOn && this.levels.generator > 0 ? { g: 1 } : {}) };
    return Object.keys(out).length > 1 ? out : undefined;
  }
  facRestore(d) {
    for (const id of SLOT_FACILITIES) this.levels[id] = 0;
    this.build = null; this.scrap = []; this._clock = undefined;
    if (!d || typeof d !== 'object') return;
    for (const [id, n] of Object.entries(d.l ?? {})) if (SLOT_FACILITIES.includes(id)) this.levels[id] = Math.max(0, Math.min(3, n | 0));
    const b = d.b; if (b && FACILITIES[b.id] && b.to >= 1 && b.to <= 3) this.build = { id: b.id, to: b.to | 0, need: Number(b.need) || BUILD_HOURS[b.to - 1], done: Math.max(0, Number(b.done) || 0) };
    this.genRoomOn = !!d.g && this.levels.generator > 0;
    if (Array.isArray(d.s)) this.scrap = d.s.filter((q) => Array.isArray(q) && SCRAP[q[0]]).slice(0, 5).map(([id, done]) => ({ id, done: Math.max(0, Number(done) || 0) }));
  }

  // ---- Phase 7: crafting -----------------------------------------------------------------
  craftCost(id) {
    const c = { ...(CRAFTS[id]?.cost ?? {}) };
    if (id === 'toolkit') c.materials = Math.max(3, c.materials - this.levels.workshop);   // a better Workshop wastes less
    return c;
  }

  canCraft(id) {
    const inv = this.game.inventory ?? {}, cap = this.game.constructor.ITEM_CAP?.[id] ?? 99;
    if (!CRAFTS[id]) return { ok: false, why: '' };
    if (!this.atBase) return { ok: false, why: 'Only at the safehouse Workshop' };
    if ((inv[id] ?? 0) >= cap) return { ok: false, why: `You can carry ${cap}` };
    for (const [k, n] of Object.entries(this.craftCost(id))) if ((this.game.resources[k] ?? 0) < n) return { ok: false, why: `Needs ${n} ${k[0].toUpperCase() + k.slice(1)}` };
    return { ok: true };
  }

  craft(id) {
    const ok = this.canCraft(id); if (!ok.ok) return ok;
    for (const [k, n] of Object.entries(this.craftCost(id))) this.game.addResource(k, -n);
    this.game.addItem(id, 1);
    this.audio?.upgrade();
    this.dispatchEvent(new CustomEvent('crafted', { detail: id }));
    return { ok: true };
  }

  /** Daily upkeep – call at dawn. Returns a short report. */
  onNewDay(day) {
    const need = this.upkeepForecast(), res = this.game.resources;
    const lines = [`Day ${day} — upkeep: −${need.food} Food, −${need.materials} Materials`];
    if (this.bonusFood > 0) { this.game.addResource('food', this.bonusFood); lines.push(`Outposts delivered +${this.bonusFood} Food`); }
    const X = this.dawnExtras();   // v2.5c: garden plots and outpost utilities – before upkeep, like the outposts' food
    if (X.plots > 0) { this.game.addResource('food', X.plots); lines.push(`${YARD.plots.tiers[this.yard.tier('plots')]} gave +${X.plots} Food`); }
    if (X.outpostFood > 0) { this.game.addResource('food', X.outpostFood); lines.push(`Outpost stoves and barrels: +${X.outpostFood} Food`); }
    if (X.outpostMaterials > 0) { this.game.addResource('materials', X.outpostMaterials); lines.push(`Outpost generators: +${X.outpostMaterials} Materials`); }
    const foodShort = res.food < need.food, matShort = res.materials < need.materials;
    this.game.addResource('food', -Math.min(res.food, need.food));
    this.game.addResource('materials', -Math.min(res.materials, need.materials));
    const st = 1 - 0.25 * (this.levels.storage ?? 0);   // v2.9.4: Storage softens shortfalls
    if (foodShort) {
      for (const s of this.community.living) { s.fatigue = Math.min(60, s.fatigue + 15 * st); s.trauma = Math.min(60, s.trauma + 8 * st); }
      lines.push('Not enough food — everyone is weaker today');
    }
    if (matShort && (this.levels.storage ?? 0) < 3) {
      const worst = Object.entries(this.levels).sort((a, b) => b[1] - a[1])[0];
      if (worst && worst[1] > 0) { this.levels[worst[0]]--; lines.push(`${FACILITIES[worst[0]].name} fell into disrepair`); }
    }
    // v2.9.4: the Generator Room – the home's own quiet power for the day (L1: 1 Fuel each dawn · L2: every second dawn · L3: free)
    const gl = this.levels.generator ?? 0;
    if (gl > 0) {
      const fuel = gl >= 3 ? 0 : gl === 2 ? (day % 2 ? 1 : 0) : 1;
      if ((res.fuel ?? 0) >= fuel) { if (fuel) this.game.addResource('fuel', -fuel); this.genRoomOn = true; lines.push(`Generator Room running${fuel ? ` (−${fuel} Fuel)` : ''}`); }
      else { this.genRoomOn = false; lines.push('Generator Room is out of Fuel — the home has no power of its own today'); }
    } else this.genRoomOn = false;
    this.dispatchEvent(new CustomEvent('upkeep', { detail: { day, lines, foodShort, matShort } }));
    return lines;
  }

  depositRucksack() {
    const r = this.game.rucksack; if (!r) return false;
    this.game.addResource(r.type, r.amount);
    this.game.setRucksack(null);
    this.audio?.rucksack(false);
    this.hud.toast(`Stored ${r.amount} ${r.label} in the locker`);
    this.dispatchEvent(new CustomEvent('deposit', { detail: r }));   // Phase 4: triggers a save
    return true;
  }

  // ---------------------------------------------------------------------------------
  update(dt, { paused = false } = {}) {
    this.tickWork();   // v2.9.4: builds + scrap follow in-game time
    const c = this.controller, g = this.game, m = this.community.mods();
    // rucksack weight + trait modifiers
    const heavy = !!g.rucksack;
    c.speedMul = (heavy ? 0.72 : 1) * m.speed;
    c.drainMul = (heavy ? 1.7 : 1) * m.drain;
    // workshop: repairs + melee bonus
    this.weapon.damageMul = m.damage * (1 + 0.1 * this.levels.workshop);
    this.weapon.spreadMul = m.spread ?? 1;   // v2.9: Shooting
    const mech = this.levels.workshop > 0 ? Math.min(3, this.community.jobPower?.('mechanic') ?? 0) : 0;   // v2.9.2: the Mechanic job
    if (this.levels.workshop > 0 && g.weaponDurability < 100) g.weaponDurability = Math.min(100, g.weaponDurability + dt * 0.25 * this.levels.workshop * m.repair * (1 + 0.5 * mech));
    if (mech > 0) for (const v of this.vehicles?.() ?? []) if (!v.driving && v.health < 100 && Math.hypot(v.pos.x - this.center.x, v.pos.z - this.center.z) < this.radius + 20) v.health = Math.min(100, v.health + dt * 0.02 * mech);   // ~1.2 % a minute per mechanic
    // infirmary heals the active survivor while home
    const home = this.atBase;
    if (home && this.levels.infirmary > 0 && !g.dead) g.health = Math.min(g.maxHealth, g.health + dt * 0.35 * this.levels.infirmary);

    if (paused || !c.enabled || g.dead) { this._ePrev = c.keys.has('KeyE'); return; }
    // look at the locker / door
    this.camera.getWorldPosition(this._o); this.camera.getWorldDirection(this._d);
    this._ray.set(this._o, this._d); this._ray.far = 2.8;
    let hit = this.meshes.length ? this._ray.intersectObjects(this.meshes, false)[0] : null;
    if (hit && this.occluded?.(this._o, hit.point)) hit = null;          // v1.2: not through the safehouse walls
    const e = c.keys.has('KeyE'), pressed = e && !this._ePrev; this._ePrev = e;
    if (!hit) return;
    if (g.rucksack) {
      this.hud.prompt(`<kbd>E</kbd> — deposit ${g.rucksack.label} rucksack ×${g.rucksack.amount}`, 'Stock goes to the community stockpile', 'interact');
      if (pressed) this.depositRucksack();
    } else {
      this.hud.prompt(`<kbd>E</kbd> — Community &amp; Base`, 'Switch survivors · upgrade facilities · also <kbd>Tab</kbd>', 'interact');
      if (pressed) this.onOpenMenu?.();
    }
  }
}
