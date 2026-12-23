// SaveSystem.js – localStorage persistence. No Three.js import, so the Main Menu can check
// for a save without loading the engine.
//
//   SaveSystem.has() / peek() / load() / save(data) / clear()
//   new SaveManager({...systems}).update(dt)   – autosaves every 60 s; saveNow(reason) on events
//
// Saved: survivors (alive/KIA + stats), active survivor, base facilities, resources, carried rucksack,
// crowbar condition, looted crates, vehicle (position, fuel, condition, trunk), outposts, time of day, player position,
// and (Phase 5) current weapon + magazine, weather, base-noise / siege counters,
// and (Phase 6) radio recruits, who is following you + their rucksack, the map waypoint, an active radio event,
// and (Phase 7) carried gear (shotgun, Molotovs, firecrackers, toolkits), loaded shells, Plague Hearts' health / victory,
// and (v1.2) whether each enterable building's door is open, its condition and how long it stays jammed.
// Truck condition is part of the vehicle record. v1.5: the record is the VehicleFleet's – the pickup's fields at the top level,
// `fleet: [cruiser, …]` (position, fuel, condition, trunk, siren 0/1) and `active` (index of the vehicle you drove last).
// v1.6: `fort` – door tier, windows [[tier, hp]×8], spike barricades [[tier, hp]×10], watchtower 0/1 + guard id;
// `bosses` – { list: [{ id, dead 0/1, loot 0/1 (stash taken), x, z }] }. Numbers and strings only (no object references).
// v2.5c Step 2: `upgrades` – the yard & plot tiers { v: 1, t: { walls, gate, barricades, plots, bench }, m: { recipe: batches } },
// only the non-zero entries, and the whole key omitted until something is built; `outposts[i].u` – an outpost's utility
// tier, only when > 0. Crafted ammo is plain `resources.ammo`. A save from before Step 2 has neither and loads as tier 0.

const KEY = 'deadroads.save.v1';
export const BACKUP_KEY = 'deadroads.save.v1.bak';   // v2.9: a copy of the last pre-Phase-B save, written once (SaveSystem.backupOnce)
export const WORLD = 'city-1';   // v1.1: positions in saves made before the city overhaul are re-checked on load

export const SaveSystem = {
  has() { try { return !!localStorage.getItem(KEY); } catch { return false; } },
  load() { try { return JSON.parse(localStorage.getItem(KEY) || 'null'); } catch { return null; } },
  save(data) { try { localStorage.setItem(KEY, JSON.stringify(data)); return true; } catch (e) { console.warn('Save failed', e); return false; } },
  clear() { try { localStorage.removeItem(KEY); } catch { /* private mode */ } },
  /** v2.9: before the first Phase B save touches it, keep a copy of a save that has no `cm` key yet (once – never overwritten) */
  backupOnce() {
    try {
      const raw = localStorage.getItem(KEY); if (!raw || localStorage.getItem(BACKUP_KEY)) return false;
      const d = JSON.parse(raw); if (d && 'cm' in d) return false;
      localStorage.setItem(BACKUP_KEY, raw); return true;
    } catch { return false; }
  },
  /** small summary for the main menu */
  peek() {
    const d = this.load(); if (!d) return null;
    const alive = (d.community?.survivors ?? []).filter((s) => s.status !== 'kia');
    if (!alive.length) return null;
    return { day: d.day ?? 1, hour: d.hour ?? 12, alive: alive.length, savedAt: d.savedAt, name: d.community.survivors[d.community.activeIndex]?.name, seed: Number.isFinite(d.seed) ? d.seed : null };   // v2.7: seed → Random world
  },
};

export class SaveManager {
  /**
   * @param {object} o  { game, community, base, dayNight, scavenge, vehicle, outposts[], controller, hud }
   */
  constructor(o) {
    Object.assign(this, o);
    this.interval = 60;
    this.timer = this.interval;
    this.enabled = true;
  }

  collect() {
    const { game, community, base, dayNight, scavenge, vehicle, outposts = [], controller } = this;
    const p = controller.position;
    return {
      v: 1, savedAt: Date.now(), world: WORLD,
      ...(this.seed ?? {}),   // v2.7: { seed, gen } in a Random world (set by main.js); absent in Classic, so Classic saves keep their exact shape
      day: dayNight.day, hour: dayNight.hour,
      resources: { ...game.resources }, rucksack: game.rucksack, durability: game.weaponDurability,
      community: {
        activeIndex: community.activeIndex,
        survivors: community.survivors.map((s) => ({ id: s.id, name: s.name, trait: s.trait, bio: s.bio, recruited: !!s.recruited,
          health: s.health, stamina: s.stamina, trauma: s.trauma, fatigue: s.fatigue, status: s.status, kills: s.kills, diedDay: s.diedDay, ...(s.left ? { left: 1 } : {}) })),   // v2.9: left = gone at low morale, not dead
      },
      cm: this.cmSerialize?.() ?? undefined,   // v2.9 Phase B1: skills / player cap – delta-only (absent while every survivor is at their defaults)
      base: { sleeping: base.levels.sleeping, infirmary: base.levels.infirmary, workshop: base.levels.workshop },   // v2.9.4: the original three (same shape as ever)
      fac: base.facSerialize?.() ?? undefined,   // v2.9.4 Phase B5: slot facilities, the build in progress, the scrap pile – delta-only
      upgrades: base.yard?.serialize?.() ?? undefined,  // v2.5c Step 2: delta – absent while nothing is built
      crates: scavenge.serialize(),
      vehicle: vehicle?.serialize() ?? null,
      outposts: outposts.map((o) => o.serialize()),
      player: { x: p.x, y: p.y, z: p.z, yaw: controller.yaw, driving: !!vehicle?.driving && !vehicle?.active?.rosterId },   // v2.6: a roster car is put back by RosterSystem (lazy), the player beside it
      // Phase 5 – plain values only (no object references → no circular JSON)
      weapon: this.weapon?.serialize() ?? null,
      weather: this.weather?.serialize() ?? null,
      siege: this.siege?.serialize() ?? null,
      // Phase 6 – plain values only
      followers: this.followers?.serialize() ?? null,
      waypoint: this.map?.serialize() ?? null,
      mapLore: this.map?.loreState?.() ?? undefined,   // v2.5: found lore pins + layer switch (omitted when untouched)
      grid: this.grid?.serialize?.() ?? undefined,      // v2.5b: county grid – delta-only (omitted while the county is pristine)
      sq: this.sideQuests?.serialize?.() ?? undefined,  // v2.5f: weapon side quests – Dead Harvest shape, omitted until one is touched
      fx: this.factions?.serialize?.() ?? undefined,
      vr: this.roster?.serialize?.() ?? undefined,       // v2.6: vehicle roster – unlocked cars + the ones you moved (compact)
      we: this.events?.serialize?.() ?? undefined,       // v2.6: world-event cooldowns (roadblocks, flares, hordes, drops)   // v2.5g: Black Pine factions + nemeses (+ camp flags), omitted until something happens
      radio: this.radio?.serialize() ?? null,
      // Phase 7 – plain values only
      inventory: { ...(game.inventory ?? {}) },
      hearts: this.hearts?.serialize() ?? null,
      // v1.2 – door states of the enterable buildings: { doors: { id: { o: 0|1, hp, j } } }
      interiors: this.interior?.serialize() ?? null,
      elevators: this.elevators?.serialize() ?? null,   // v1.4: { id: { f: stop, p: power } }
      fort: this.fort?.serialize() ?? null,             // v1.6
      cratesKeyed: this.scavenge?.serializeKeyed?.() ?? {},
      homeBase: base.homeId ?? 'safehouse',
      utility: this.utility?.serialize() ?? null,          // v2.1: generators / switches / fuse boxes / cellars / the keypad code
      quests: this.quests?.serialize() ?? null,
      contracts: this.contracts?.serialize() ?? null,     // v2.4: NPC contracts, trust, gun tier, trader stock (absent in older saves)             // v1.8: personal quest, morale, influence                  // v1.7: relocated home   // v1.7: countryside / streamed-landmark loot by key
      bosses: this.bosses?.serialize() ?? null,         // v1.6
    };
  }

  saveNow(reason = 'auto') {
    if (!this.enabled || this.game.dead) return false;
    const data = this.collect();
    let body;
    try { body = JSON.stringify({ ...data, savedAt: 0 }); } catch (e) { console.error('Save aborted – not plain JSON', e); return false; }   // v1.6 guard
    // v2.5: an autosave that would write exactly what is already stored is skipped (no localStorage churn on iOS while
    // you stand still); event saves (contract, relocation, quit …) always write.
    if (reason === 'auto' && body === this._lastBody) { this.timer = this.interval; return true; }
    const ok = SaveSystem.save(data);
    if (ok) this._lastBody = body;
    if (ok) this.hud?.saved?.(reason);
    this.timer = this.interval;
    return ok;
  }

  update(dt) {
    this.timer -= dt;
    if (this.timer <= 0) this.saveNow('auto');
  }

  /** Apply a save to a freshly built world. Returns false if it had no living survivors. */
  apply(d) {
    if (!d) return false;
    const { game, community, base, dayNight, scavenge, vehicle, outposts = [], controller } = this;
    const saved = d.community?.survivors ?? [];
    // Phase 6: radio recruits are not in the starting roster – re-create them first
    for (const o of saved) {
      if (!o.recruited || community.survivors.some((s) => s.id === o.id)) continue;
      community.survivors.push({ id: o.id, name: o.name, trait: o.trait, bio: o.bio ?? '', recruited: true, health: 100, stamina: 100, trauma: 0, fatigue: 0, status: 'base', kills: 0, diedDay: null });
    }
    for (const s of community.survivors) {
      const o = saved.find((x) => x.id === s.id); if (!o) continue;
      Object.assign(s, { health: o.health, stamina: o.stamina, trauma: o.trauma, fatigue: o.fatigue, status: o.status === 'active' ? 'base' : o.status, kills: o.kills ?? 0, diedDay: o.diedDay ?? null });
      if (o.left) s.left = true;
    }
    this.cmRestore?.(d.cm);   // v2.9: skills + the player's cap (missing → every survivor's defaults: old saves and Classic alike)
    let idx = d.community?.activeIndex ?? 0;
    if (community.survivors[idx]?.status === 'kia') idx = community.survivors.findIndex((s) => s.status !== 'kia');
    if (idx < 0) return false;
    community.survivors.forEach((s) => { if (s.status === 'active') s.status = 'base'; });
    community.activeIndex = idx; community.survivors[idx].status = 'active';
    community.clampAll?.();   // v2.5: a save made mid-frame could hold health above the Trauma cap (97/96)
    community.applyActive();
    this.hud?.setSurvivor?.(community.active);

    game.setResources(d.resources ?? {});
    game.setRucksack(d.rucksack ?? null);
    game.weaponDurability = d.durability ?? 100;
    Object.assign(base.levels, d.base ?? {});
    base.facRestore?.(d.fac);   // v2.9.4: missing → no slot facilities, nothing building
    base.yard?.restore?.(d.upgrades);   // v2.5c Step 2: missing (older saves) → every tier 0; main.js applyYard() builds the rest
    if (d.homeBase && d.homeBase !== base.homeId && base.sites?.[d.homeBase]) base.relocate(d.homeBase, { free: true });   // v1.7
    dayNight.day = d.day ?? 1; dayNight.hour = d.hour ?? 16.5; game.day = dayNight.day; dayNight.apply();
    scavenge.restore(d.crates ?? []);
    scavenge.restoreKeyed?.(d.cratesKeyed);   // v1.7
    if (vehicle && d.vehicle) vehicle.restore(d.vehicle);
    (d.outposts ?? []).forEach((o, i) => outposts[i]?.restore(o));
    if (d.inventory && game.setInventory) game.setInventory(d.inventory);   // Phase 7 – before the weapon, so a saved shotgun can be in hand
    this.hearts?.restore(d.hearts);
    this.weapon?.restore(d.weapon);
    this.weather?.restore(d.weather);
    this.siege?.restore(d.siege);
    this.followers?.restore(d.followers);
    this.map?.restore(d.waypoint);
    this.map?.restoreLore?.(d.mapLore);     // v2.5: old saves have none – nothing changes
    this.grid?.restore?.(d.grid);           // v2.5b: old saves have none – the grid starts down, as in a new game
    this.sideQuests?.restore?.(d.sq);       // v2.5f: missing → every side quest available (Dead Harvest sqLoad migration)
    this.factions?.restore?.(d.fx);
    this.roster?.restore?.(d.vr);           // v2.6: missing → the six free cars at their spots, nothing unlocked yet
    this.events?.restore?.(d.we);           // v2.6: missing → fresh cooldowns         // v2.5g: missing → base standings, a fresh roster of captains (Black Pine fxLoad)
    this.radio?.restore(d.radio);
    this.fort?.restore(d.fort);             // v1.6: door armour first, so the saved door hp fits the reinforced maximum
    this.bosses?.restore(d.bosses);
    this.quests?.restore(d.quests);           // v1.8
    this.contracts?.restore(d.contracts);     // v2.4 – after the weapon (owned guns) and bosses / hearts; missing → fresh, tier from owned guns
    this.utility?.restore(d.utility);         // v2.1
    this.interior?.restore(d.interiors);
    this.elevators?.restore(d.elevators);   // v1.4: cab floors + power first, so the player's Y lands on the right cab
    // v1.1: a save from the old rural map (or any spot that is now inside a building / off the map) is moved
    // somewhere safe instead of trapping the player or the truck in a wall
    const oldWorld = d.world !== WORLD, ok = (x, z, y = 0) => !this.isValidPos || this.isValidPos(x, z, y);
    if (vehicle && d.vehicle && (oldWorld || !ok(d.vehicle.x, d.vehicle.z))) this.relocate?.('vehicle');
    const p = d.player;
    if (p) {
      if (p.driving && vehicle && !oldWorld) vehicle.placePlayerBeside();
      else if (oldWorld || !Number.isFinite(p.y) || !ok(p.x, p.z, p.y)) this.relocate?.('player');
      // v2.9: a Random save from an older world layout (gen < GEN_VERSION) that would stand you inside something new
      else if (Number.isFinite(d.seed) && (d.gen ?? 1) < (this.genVersion ?? 1) && this.blockedAt?.(p.x, p.y, p.z)) { this.relocate?.('player'); this.genMoved = true; }
      else {
        // v1.3: restore the exact height (2nd floors, balconies) – a hair above the floor so the first frame snaps onto it
        controller.position.set(p.x, p.y + 0.05, p.z); controller.yaw = p.yaw ?? controller.yaw;
        controller.velocity?.set(0, 0, 0);
      }
      this.elevators?.settlePlayer?.();      // v1.4: saved inside a lift → the cab is parked at that floor under you
      controller._eyeY = controller.position.y + controller.eyeHeight;
    }
    this.relocated = oldWorld;
    return true;
  }
}
