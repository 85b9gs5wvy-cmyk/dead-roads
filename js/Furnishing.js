// Furnishing.js – v2.1: furniture + basement / utility props inside (and against) the enterable buildings and bases.
//   Placements come from FurnishData.js (tools/furnish_solver.py – solved against each building's own colliders, so nothing
//   clips). Furnish happens whenever InteriorSystem.add() runs: at boot for the city, on stream-in for the outer towns.
//   Every prop is a ModelLoader clone (one geometry + material set per model in memory, however many rooms use it),
//   parented to the building root, so it streams out with the building. Colliders are tagged with the building id.
//
// UtilitySystem: the basement props do something –
//   generator      E: start / stop. Burns 1 Fuel to start and 1 Fuel every 2.5 min; it's loud (draws zombies).
//   knife switch   E: throws the building's mains. Switch on + (generator running OR the county grid – GridSystem) = POWER.
//                  v2.5b: it is the building's main breaker on the grid: the first energising and random trips open it.
//   fuse box       E: first time, salvage spare fuses and copper (+3 Materials). v2.5b: after a grid surge it may be
//                  blown – replace the fuses (1 Material) before the grid can reach the building again.
//   CRT monitor    E: powered → a camera sweep (zombies within 70 m and where the nearest is) and the cellar keypad code.
//   rotary phone   E: the line still works – sometimes a survivor needs a favour (a personal quest).
//   cellar door    padlocked → hold E to break it (noisy) · keypad → needs the code from a powered monitor.
//                  Unlocked, it's a premium stash (searched like any crate, saved by key).
import * as THREE from 'three';
import { FURNISH } from './FurnishData.js';

/** v2.1: extra id → layout aliases (the countryside POI buildings register theirs at boot) */
export const FURNISH_ALIAS = {};
/** which FurnishData layout an interior id uses (aliases share their source building's layout) */
export function furnishKey(id) {
  if (FURNISH[id]) return id;
  if (FURNISH_ALIAS[id]) return FURNISH[FURNISH_ALIAS[id]] ? FURNISH_ALIAS[id] : null;
  if (/^suburb\d|^oak_cabin/.test(id)) return 'suburban';
  return { mb_house: 'house2', aptA: 'apartment', aptB: 'apartment', pharmacy: 'clinic', stripmart: 'store', mb_store: 'store', store2: 'store', freight: 'mill' }[id] ?? null;
}

export class Furnishing {
  /** @param {object} o { loader, controller, scavenge, utility } */
  constructor(o) { Object.assign(this, o); this.done = new Map(); }

  async furnish(id, root) {
    // v2.9.9: extraFor(id) (main.js) adds fixtures a layout lacks – Harlow's buildings get their own knife switch (breaker),
    // appended after the layout so the existing `${id}:furn${i}` loot keys never shift
    const key = furnishKey(id), extra = this.extraFor?.(id) ?? []; if ((!key && !extra.length) || !root) return;
    const gen = (this.done.get(id) ?? 0) + 1; this.done.set(id, gen);   // a newer furnish (re-stream) supersedes an older one
    const list = [...(key ? FURNISH[key] : []), ...extra];
    for (const [i, r] of list.entries()) {
      let inst; try { inst = await this.loader.load(`./models/${r.m}.glb`); } catch { continue; }
      if (this.done.get(id) !== gen || !root.parent) return;          // unloaded meanwhile
      const holder = new THREE.Group(); holder.name = `Furn_${r.m}_NoCol`;
      const m = inst.scene; m.scale.setScalar(r.s); if (r.up) m.rotation.x = Math.PI / 2;
      m.updateMatrixWorld(true); const bb = new THREE.Box3().setFromObject(m); m.position.y -= bb.min.y;   // sits on its base
      // v3.0.7b: a floor-standing piece stands on the building's REAL floor (its measured Col_floor slab), inside the room and
      // clear of walls – the solver's heights were for one model and drift on others (floating bathtubs, chairs, crates)
      let px = r.x, py = r.y, pz = r.z;
      if (this.interior && r.col && (STANDS.test(r.m) && !/^upper_/.test(r.m)) && (!r.use || r.use === 'generator')) {
        const cx = r.cx ?? 0, cz = r.cz ?? 0, fy = this.interior.floorY(id, r.x + cx, r.z + cz, r.y);
        const q = this.interior.fitInside(id, r.x + cx, r.z + cz, r.col[0] / 2, r.col[2] / 2, fy ?? r.y, r.col[1]);
        px = q.x - cx; pz = q.z - cz; py = q.y;
      }
      holder.add(m); holder.position.set(px, py, pz); holder.rotation.y = r.ry;
      holder.traverse((o) => { if (o.isMesh) { o.castShadow = true; o.receiveShadow = true; o.name = `${o.name || 'furn'}_NoCol`; } });
      root.add(holder); holder.updateMatrixWorld(true);
      if (!r.nocol) {   // an axis-aligned blocker in building space (the solver's rotated footprint)
        const c = new THREE.Mesh(new THREE.BoxGeometry(r.col[0], r.col[1], r.col[2]), new THREE.MeshBasicMaterial());
        c.visible = false; c.name = 'FurnCollider'; c.position.set(px + (r.cx ?? 0), py + r.col[1] / 2, pz + (r.cz ?? 0));   // v3.0.7b: follows the snapped spot
        root.add(c); c.updateMatrixWorld(true); this.controller.addColliders(c, id);
      }
      if (r.loot) this.scavenge?.addKeyed(`${id}:furn${i}`, holder, { bias: r.loot, label: LABEL[r.m] ?? 'the furniture' });
      if (r.use) {
        let lock = null;
        if (r.lock) {   // the padlock hangs off the bulkhead's lip; the keypad goes on the wall beside it
          try {
            const L = await this.loader.load(`./models/${r.lock === 'padlock' ? 'fire_brigade_padlock' : 'access_keypad'}.glb`);
            const lm = L.scene; lm.scale.setScalar(r.lock === 'padlock' ? 0.7 : 1.0);
            if (r.lock === 'padlock') { lm.position.set(0, 0.22, -0.86); lm.rotation.y = Math.PI; } else { lm.position.set(0.95, 1.25, 0.86); lm.rotation.y = Math.PI; }
            lm.traverse((o) => { if (o.isMesh) o.name = `${o.name || 'lock'}_NoCol`; });
            holder.add(lm); lock = lm;
          } catch { /* lock model missing */ }
        }
        this.utility?.register(id, `${id}:${r.use}${i}`, holder, r.use, { lock: r.lock, lockObj: lock, stashKey: `${id}:cellar` });
      }
    }
  }
  unfurnish(id) { this.done.set(id, (this.done.get(id) ?? 0) + 1); this.utility?.unregister(id); }
}
/** v3.0.7b: furniture that stands on the floor (snapped to it); wall-mounted things (upper cabinets, switches, fuse boxes,
 *  phones, monitors on desks) keep the solver's height */
const STANDS = /^(chair|sofa|bed|bathtub|table|desk|shelf|bookshelf|wardrobe|dresser|fridge|stove|toilet|cabinet|supply_crate|crate|box|barrel|generator|lockers?)/;
const LABEL = { upper_cabinet_90deg: 'the cupboards', bed_1: 'under the mattress', bed_2: 'under the mattress' };

const CODE_DIGITS = () => String(1000 + Math.floor(Math.random() * 9000));

export class UtilitySystem {
  /** @param {object} o { camera, controller, game, hud, audio, zombies, scavenge, quests } */
  constructor(o) {
    Object.assign(this, o);
    this.items = new Map();       // key → { id, obj, use, lock, lockObj, stashKey }
    this.state = {};              // building id → { gen, fuelT, sw, fuses, open }
    this.code = CODE_DIGITS(); this.codeKnown = false;
    this._ePrev = false; this._hold = 0; this._noiseT = 0; this._said = false;
    this.onChange = null;         // save hook
  }
  st(id) { return (this.state[id] ??= { gen: false, fuelT: 0, sw: false, fuses: false, open: false }); }
  /** v2.5b: knife switch closed AND (own generator running OR the county grid reaches it – GridSystem / PowerGrid) */
  powered(id) { const s = this.state[id]; return !!(s && s.sw && (s.gen || this.grid?.feeds(id))); }

  register(id, key, obj, use, extra = {}) {
    this.items.set(key, { id, key, obj, use, ...extra });
    if (use === 'cellar' && this.st(id).open) this.#openCellar(this.items.get(key), true);
  }
  unregister(id) { for (const [k, it] of this.items) if (it.id === id) this.items.delete(k); }

  #target() {
    const cam = this.camera, p = cam.getWorldPosition(new THREE.Vector3()), f = cam.getWorldDirection(new THREE.Vector3());
    let best = null, bs = 0;
    for (const it of this.items.values()) {
      if (!it.obj.parent) continue;
      if (it.use === 'cellar' && this.st(it.id).open) continue;            // an open cellar is a crate now
      const c = it.obj.getWorldPosition(new THREE.Vector3()); c.y += it.custom?.dy ?? (it.use === 'generator' || it.use === 'cellar' ? 0.4 : 0.1);
      const d = c.distanceTo(p); if (d > (it.use === 'cellar' ? 2.6 : 2.1)) continue;
      // v2.9.8: nose to a door the marker (at 1.1 m) is steeply below the eye – judge a door by its horizontal bearing
      // within 1.2 m, so the prompt stays up right against it
      const hd = Math.hypot(c.x - p.x, c.z - p.z), flat = it.custom?.door && hd < 1.2, fl = Math.hypot(f.x, f.z) || 1;
      const dot = flat ? (hd < 0.3 ? 1 : ((c.x - p.x) * f.x + (c.z - p.z) * f.z) / (hd * fl)) : c.sub(p).normalize().dot(f); if (dot < (flat ? 0.45 : 0.72)) continue;
      const score = dot - d * 0.1; if (score > bs) { bs = score; best = it; }
    }
    return best;
  }

  update(dt, { paused = false, driving = false } = {}) {
    // generators run on whether you're looking or not
    for (const [id, s] of Object.entries(this.state)) {
      if (!s.gen || s.room) continue;   // v2.9.4: a Generator Room runs on its dawn Fuel and makes no noise
      s.fuelT += dt;
      if (s.fuelT >= 150) { s.fuelT = 0; if ((this.game.resources.fuel ?? 0) >= 1) this.game.addResource('fuel', -1); else { s.gen = false; this.hud.toast('A generator coughs and dies — out of Fuel'); this.onChange?.(); } }
      this._noiseT -= dt;
      if (this._noiseT <= 0) {
        this._noiseT = 5;
        const it = [...this.items.values()].find((x) => x.id === id && x.use === 'generator');
        if (it?.obj.parent) this.game.emitNoise(it.obj.getWorldPosition(new THREE.Vector3()), 22, { loudness: 0.5, source: 'generator' });
      }
    }
    const c = this.controller, e = c.keys.has('KeyE'), pressed = e && !this._ePrev; this._ePrev = e;
    if (paused || driving || !c.enabled || this.game.dead) { this.#say(null); if (this._hold) this.hud.progress(0); this._hold = 0; return; }
    const kind = this.hud.promptKind;
    if (kind && !this._said) { if (this._hold) this.hud.progress(0); this._hold = 0; return; }                      // someone else (a crate, a door) has the prompt
    const it = this.#target();
    if (!it) { this.#say(null); if (this._hold) this.hud.progress(0); this._hold = 0; return; }
    if (it.custom) { const [m, sub] = it.custom.say(); this.#say(m, sub); if (pressed) it.custom.act(); return; }   // v2.5b: e.g. the substation steps (GridSystem)
    const s = this.st(it.id), P = this.powered(it.id);
    switch (it.use) {
      case 'generator':
        this.#say(`<kbd>E</kbd> — ${s.gen ? 'stop' : 'start'} the generator`, s.gen ? 'Running · 1 Fuel every 2½ min · loud' : this.grid?.feeds(it.id) ? 'The county grid reaches this building – no need' : `Needs Fuel (you have ${this.game.resources.fuel ?? 0})`);
        if (pressed) {
          if (s.gen) { s.gen = false; this.hud.toast('Generator off'); }
          else if ((this.game.resources.fuel ?? 0) < 1) this.hud.toast('No Fuel for the generator');
          else { this.game.addResource('fuel', -1); s.gen = true; s.fuelT = 0; this.audio?.engineStart?.(); this.hud.toast(s.sw ? 'The generator roars — POWER ON' : 'The generator roars — now throw the knife switch'); }
          this.onChange?.();
        }
        break;
      case 'switch':
        {
          const grid = !!this.grid?.feeds(it.id), blown = !!this.grid?.blown(it.id);
          this.#say(`<kbd>E</kbd> — ${s.sw ? 'open' : 'throw'} the knife switch`, P ? (s.gen ? 'Mains live · generator' : 'Mains live · county grid') : s.gen ? 'Generator running' : blown ? 'Grid fuses blown – fix the fuse box' : this.grid && !this.grid.down ? 'Grid energising…' : 'No generator running · county grid down');
          if (pressed) { s.sw = !s.sw; this.audio?.clang?.(); this.hud.toast(s.sw ? (s.gen || grid ? `Clack — the lights hum. POWER ON${grid && !s.gen ? ' (county grid)' : ''}` : 'Clack… nothing. No generator, no grid') : 'Mains off'); this.onChange?.(); }
        }
        break;
      case 'fuses':
        if (this.grid?.blown(it.id)) {   // v2.5b: a surge blew this box – the grid cannot reach the building until it is fixed
          this.#say('<kbd>E</kbd> — replace the blown fuses', `1 Material (you have ${this.game.resources.materials ?? 0}) · the county grid needs them`);
          if (pressed) {
            if ((this.game.resources.materials ?? 0) < 1) this.hud.toast('You need 1 Material for the fuses');
            else { this.game.addResource('materials', -1); this.grid.replaceFuses(it.id); this.audio?.clang?.(); this.hud.toast('Fresh fuses — the grid can reach this building again'); this.onChange?.(); }
          }
          break;
        }
        this.#say(`<kbd>E</kbd> — ${s.fuses ? 'check' : 'strip'} the fuse box`, s.fuses ? 'Already stripped' : 'Spare fuses and copper wire');
        if (pressed) { if (!s.fuses) { s.fuses = true; this.game.addResource('materials', 3); this.hud.toast('+3 Materials — spare fuses and copper'); this.onChange?.(); } else this.hud.toast('Nothing left in the fuse box'); }
        break;
      case 'monitor':
        this.#say(`<kbd>E</kbd> — watch the security monitor`, P ? 'Cameras online' : 'No power');
        if (pressed) {
          if (!P) { this.hud.toast(this.grid && !this.grid.down ? 'Dead screen — throw the knife switch' : 'Dead screen — start the generator and throw the knife switch'); break; }
          const at = it.obj.getWorldPosition(new THREE.Vector3()); let n = 0, near = null, nd = 1e9;
          for (const z of this.zombies.zombies ?? []) { if (z.hp <= 0) continue; const d = Math.hypot(z.pos.x - at.x, z.pos.z - at.z); if (d < 70) { n++; if (d < nd) { nd = d; near = z; } } }
          const dir = near ? ['east', 'north-east', 'north', 'north-west', 'west', 'south-west', 'south', 'south-east'][((Math.round(Math.atan2(near.pos.z - at.z, near.pos.x - at.x) / (Math.PI / 4)) % 8) + 8) % 8] : null;
          this.hud.toast(n ? `Cameras: ${n} zombie${n > 1 ? 's' : ''} within 70 m — nearest ${Math.round(nd)} m ${dir}` : 'Cameras: all quiet within 70 m', n > 4);
          if (!this.codeKnown) { this.codeKnown = true; this.hud.toast(`A sticky note on the monitor: "FARM CELLAR ${this.code}"`); this.onChange?.(); }
        }
        break;
      case 'phone':
        this.#say(`<kbd>E</kbd> — pick up the phone`, 'The landline still has a dial tone');
        if (pressed) {
          const q = this.quests?.offerByRadio?.();
          this.hud.toast(q ? 'The phone rings out — then a voice. Someone at home needs a favour.' : this.quests?.active ? `Dial tone. You already promised ${this.quests.active.giver} something.` : ['Dial tone… then static.', 'A recorded message loops: "…shelter at the high school…"', 'Breathing on the line. Then nothing.'][Math.floor(Math.random() * 3)]);
        }
        break;
      case 'cellar':
        if (it.lock === 'padlock') {
          this.#say(`<kbd>E</kbd> hold — break the padlock`, 'Loud. Anything nearby will hear it');
          if (e) {
            this._hold += dt; this.hud.progress(Math.min(1, this._hold / 2.5));
            if (this._hold >= 2.5) { this._hold = 0; this.hud.progress(0); this.audio?.clang?.(); this.game.emitNoise(it.obj.getWorldPosition(new THREE.Vector3()), 30, { loudness: 0.8, source: 'impact' }); this.onForced?.(it.obj.getWorldPosition(new THREE.Vector3())); this.#openCellar(it); }
          } else if (this._hold) { this._hold = 0; this.hud.progress(0); }
        } else {
          this.#say(`<kbd>E</kbd> — ${this.codeKnown ? `key in ${this.code}` : 'try the keypad'}`, this.codeKnown ? 'You saw the code on a security monitor' : 'A 4-digit code. A powered security monitor might show it');
          if (pressed) { if (this.codeKnown) { this.audio?.upgrade?.(); this.#openCellar(it); } else { this.audio?.dryFire?.(); this.hud.toast('BZZT — wrong code'); } }
        }
        break;
    }
  }

  #openCellar(it, quiet = false) {
    const s = this.st(it.id); s.open = true;
    if (it.lockObj && it.lock === 'padlock') it.lockObj.visible = false;
    if (it.obj.parent) this.scavenge?.addKeyed(it.stashKey, it.obj, { premium: true, label: 'the cellar stash' });
    if (!quiet) { this.hud.toast('The cellar is open — search it'); this.onChange?.(); }
  }

  #say(main, sub) {
    if (!main) { if (this._said) { this.hud.prompt(null); this._said = false; } return; }
    this.hud.prompt(main, sub); this._said = true;
  }

  serialize() { return { state: JSON.parse(JSON.stringify(this.state)), code: this.code, codeKnown: this.codeKnown }; }
  restore(d) {
    if (!d) return;
    this.state = d.state ?? {}; if (d.code) this.code = d.code; this.codeKnown = !!d.codeKnown;
    for (const it of this.items.values()) if (it.use === 'cellar' && this.st(it.id).open) this.#openCellar(it, true);
  }
}
