// BaseManager.js – the safehouse as a home base:
//   • supply locker (and front door) on the porch: deposit a rucksack (E) or open the Community & Base menu
//   • 3 upgradeable facilities: Sleeping Area, Infirmary, Workshop (paid with Materials)
//   • daily upkeep at dawn: Food per living survivor, Materials per facility level
//   • rucksack weight: slower movement and faster stamina drain until deposited
import * as THREE from 'three';
import { YARD, YardUpgrades, plotFood, OUTPOST_UTILITY } from './BaseUpgrades.js';   // v2.5c Step 2
import { AMMO_RECIPES, craftAmmo, canCraftAmmo } from './AmmoCrafting.js';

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
    this.levels = { sleeping: 0, infirmary: 0, workshop: 0 };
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
    const food = plotFood(this.yard.tier('plots'), this.crew);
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
  upkeepForecast() {
    const food = this.community.living.length;
    const materials = this.levels.sleeping + this.levels.infirmary + this.levels.workshop;
    return { food, materials };
  }

  upgrade(id) {
    const f = FACILITIES[id], lvl = this.levels[id];
    if (!f || lvl >= 3) return { ok: false, why: 'Fully upgraded' };
    const cost = f.costs[lvl];
    if (this.game.resources.materials < cost) return { ok: false, why: `Needs ${cost} Materials` };
    this.game.addResource('materials', -cost);
    this.levels[id]++;
    this.audio?.upgrade();
    this.dispatchEvent(new CustomEvent('upgraded', { detail: { id, level: this.levels[id] } }));
    return { ok: true };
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
    if (foodShort) {
      for (const s of this.community.living) { s.fatigue = Math.min(60, s.fatigue + 15); s.trauma = Math.min(60, s.trauma + 8); }
      lines.push('Not enough food — everyone is weaker today');
    }
    if (matShort) {
      const worst = Object.entries(this.levels).sort((a, b) => b[1] - a[1])[0];
      if (worst && worst[1] > 0) { this.levels[worst[0]]--; lines.push(`${FACILITIES[worst[0]].name} fell into disrepair`); }
    }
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
    const c = this.controller, g = this.game, m = this.community.mods();
    // rucksack weight + trait modifiers
    const heavy = !!g.rucksack;
    c.speedMul = (heavy ? 0.72 : 1) * m.speed;
    c.drainMul = (heavy ? 1.7 : 1) * m.drain;
    // workshop: repairs + melee bonus
    this.weapon.damageMul = m.damage * (1 + 0.1 * this.levels.workshop);
    if (this.levels.workshop > 0 && g.weaponDurability < 100) g.weaponDurability = Math.min(100, g.weaponDurability + dt * 0.25 * this.levels.workshop * m.repair);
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
