// BossSystem.js – v1.6 urban boss: the Juggernaut.
//   • Spawns up to two (ZombieManager type 'juggernaut', juggernaut.glb): one patrols downtown's avenues (Main → Harbor →
//     West → Center), one guards the far-south Plague Heart. Dead bosses never come back (saved).
//   • Ground-shaking footsteps (AudioDirector.juggernautStep + camera shake up close), a roar when it charges a noise,
//     a boss health bar while it is on you.
//   • On death it leaves its stash: E at the remains for Ammo, Meds and Materials (also saved until collected).
//   • markers() feeds MapSystem's skull icons; serialize() / restore() are plain JSON.
import * as THREE from 'three';

const ROUTES = {
  avenue: { name: 'Juggernaut', where: 'downtown', spawn: [-3, 100],
    patrol: [[-3, 72], [-3, 138], [-3, 206], [-58, 210], [-60, 140], [-58, 72]] },
  heart:  { name: 'Juggernaut', where: 'the far-south Plague Heart', spawn: [18, -183],
    patrol: [[13, -182], [23, -182], [23, -196], [13, -196]] },
  creek:  { name: 'Juggernaut', where: 'the Pine Creek Plague Heart', spawn: [-30, 742], always: true,   // v1.7
    patrol: [[-40, 742], [-20, 742], [-20, 760], [-40, 760]] },
  oak:    { name: 'Juggernaut', where: 'Oakridge', spawn: [-300, 150], always: true,   // v2.0: walks the town, the log yard and back
    patrol: [[-300, 168], [-300, 132], [-340, 140], [-363, 120], [-363, 160], [-330, 176]] },
};
/** v2.9.8: a Random world moves a route (the downtown avenue and the far-south heart are gone): { spawn, patrol, where } */
export function relocateRoute(id, r) { if (ROUTES[id] && r?.spawn && r.patrol?.length) Object.assign(ROUTES[id], r); return ROUTES[id] ?? null; }
export const routeOf = (id) => ROUTES[id] ?? null;
const LOOT = { ammo: 24, meds: 3, materials: 10 };

const CSS = `
#bossbar { position: fixed; left: 50%; top: 54px; transform: translateX(-50%); width: min(420px, 70vw); z-index: 8; pointer-events: none;
  font: 800 11px "Segoe UI", system-ui, sans-serif; letter-spacing: .28em; text-transform: uppercase; color: #f0d0c4; text-align: center;
  text-shadow: 0 1px 2px #000; opacity: 0; transition: opacity .35s; }
#bossbar.show { opacity: 1; }
#bossbar .bar { margin-top: 4px; height: 8px; border: 1px solid rgba(240,200,190,.55); background: rgba(20,6,6,.6); border-radius: 2px; overflow: hidden; }
#bossbar .bar i { display: block; height: 100%; background: linear-gradient(90deg, #6d0e0e, #d2442f); transition: width .2s; }
`;

export class BossSystem extends EventTarget {
  /**
   * @param {object} o { scene, loader, zombies, game, hud, audio, controller, camera, weapon, heightAt }
   * Events: 'changed' (a boss died / its stash was taken – save)
   */
  constructor(o) {
    super();
    Object.assign(this, o);
    this.bosses = [];                    // { id, z, dead, loot: 0|1, pos }
    this.saved = null;
    this.nemesis = null;                 // v2.5g FactionSystem: Juggernauts that kill you become named nemeses (persisted there)
    this._roarT = 0; this._toldT = -1e9; this._ePrev = false;
    const st = document.createElement('style'); st.textContent = CSS; document.head.appendChild(st);
    this.bar = document.createElement('div'); this.bar.id = 'bossbar';
    this.bar.innerHTML = '<span>The Juggernaut</span><div class="bar"><i></i></div>';
    document.body.appendChild(this.bar); this.barFill = this.bar.querySelector('i'); this.barName = this.bar.querySelector('span');
    const Z = this.zombies;
    Z.onHeavyStep = (z) => {
      const d = Math.hypot(z.pos.x - this.controller.position.x, z.pos.z - this.controller.position.z);
      if (d > 70) return;
      this.audio?.juggernautStep?.(Math.min(1, d / 70));
      if (d < 18) this.weapon?.addShake(0.32 * (1 - d / 18));
    };
    Z.onBossCharge = (z) => {
      if (this._roarT > 0) return; this._roarT = 6;
      const d = Math.hypot(z.pos.x - this.controller.position.x, z.pos.z - this.controller.position.z);
      this.audio?.juggernautRoar?.(Math.min(1, d / 90));
      if (d < 70 && performance.now() - this._toldT > 20000) { this._toldT = performance.now(); this.hud.toast('A Juggernaut is charging the noise…', true); }
    };
    Z.onBossDown = (z) => this.#down(z);
  }

  /** spawn the bosses that are still alive (call once the world is built; `count` 1 or 2) */
  async init(count = 2) {
    const base = Object.keys(ROUTES).filter((k) => !ROUTES[k].always);
    const ids = [...base.slice(0, Math.max(1, Math.min(2, count))), ...Object.keys(ROUTES).filter((k) => ROUTES[k].always)];
    const saved = this.saved ?? {};
    for (const id of ids) {
      const r = ROUTES[id], s = saved[id];
      const b = { id, z: null, dead: !!s?.dead, loot: s?.loot ? 1 : 0, pos: s && Number.isFinite(s.x) ? new THREE.Vector3(s.x, 0, s.z) : null, crate: null };
      this.bosses.push(b);
      if (b.dead) { if (!b.loot && b.pos) await this.#dropStash(b); continue; }
      const at = new THREE.Vector3(r.spawn[0], 0, r.spawn[1]); at.y = this.heightAt(at.x, at.z);
      try {
        const z = await this.zombies.addSpecial('juggernaut', at);
        z.bossId = id; z.patrol = r.patrol.map(([x, zz]) => new THREE.Vector3(x, 0, zz)); z.home.copy(at);
        b.z = z;
        this.nemesis?.bossSpawned?.(id, z);   // v2.5g: a Juggernaut that killed you keeps its name, rank and stats
      } catch (e) { console.warn('juggernaut.glb missing – no boss', e); }
    }
  }

  /** restore() may run before init(): keep the data until the bosses exist */
  restore(d) {
    const list = Array.isArray(d?.list) ? d.list : [];
    this.saved = {};
    for (const e of list) if (e && typeof e.id === 'string') this.saved[e.id] = { dead: !!e.dead, loot: e.loot ? 1 : 0, x: Number(e.x), z: Number(e.z) };
    for (const b of this.bosses) {   // already spawned (cheat / late restore): apply now
      const s = this.saved[b.id]; if (!s) continue;
      if (s.dead && !b.dead) { b.dead = true; b.loot = s.loot; b.pos = new THREE.Vector3(s.x, 0, s.z); if (b.z) { b.z.state = 'Dead'; b.z.hp = 0; b.z.root.visible = false; this.zombies._hitDirty = true; } if (!b.loot) this.#dropStash(b); }
    }
  }

  serialize() {
    return { list: this.bosses.map((b) => ({ id: b.id, dead: b.dead ? 1 : 0, loot: b.loot ? 1 : 0, x: b.pos ? Math.round(b.pos.x * 10) / 10 : null, z: b.pos ? Math.round(b.pos.z * 10) / 10 : null })) };
  }

  get alive() { return this.bosses.filter((b) => !b.dead && b.z && b.z.state !== 'Dead'); }

  /** MapSystem: skull icons for living bosses, a loot marker for an untouched stash */
  markers() {
    const out = [];
    for (const b of this.bosses) {
      if (!b.dead && b.z) out.push({ x: b.z.pos.x, z: b.z.pos.z, name: this.nemesis?.bossName?.(b.z) ?? ROUTES[b.id].name, hunting: b.z.state === 'Chase' || b.z.state === 'Attack' || (b.z.state === 'Investigate' && b.z.rush), dead: false });
      else if (b.dead && !b.loot && b.pos) out.push({ x: b.pos.x, z: b.pos.z, name: 'Juggernaut stash', dead: true });
    }
    return out;
  }

  /** Cheat: where to stand to face the next living boss */
  nextAlive() { const l = this.alive; if (!l.length) return null; this._cyc = ((this._cyc ?? -1) + 1) % l.length; return l[this._cyc].z; }

  async #down(z) {
    const b = this.bosses.find((x) => x.z === z); if (!b || b.dead) return;
    b.dead = true; b.pos = z.pos.clone();
    this.audio?.juggernautRoar?.(0.2, true);
    const nm = this.nemesis?.bossName?.(z);
    this.hud.banner(nm ? `${nm.replace(/\s*[★☆]+$/, '')} is down` : 'The Juggernaut is down', ['It was carrying a stash — search its remains (E)', `+${LOOT.ammo} Ammo · +${LOOT.meds} Meds · +${LOOT.materials} Materials`]);
    this.weapon?.addShake(0.8);
    this.dispatchEvent(new CustomEvent('changed'));
    await this.#dropStash(b);
  }

  async #dropStash(b) {
    if (b.crate || b.loot) return;
    try {
      const inst = await this.loader.load('./models/supply_crate.glb');
      const c = inst.scene; c.scale.setScalar(0.8);
      const p = b.pos.clone().add(new THREE.Vector3(1.2, 0, 0.6)); p.y = this.heightAt(p.x, p.z);
      c.position.copy(p); c.rotation.y = Math.random() * 6.28;
      this.scene.add(c); b.crate = c;
    } catch { b.crate = null; }
  }

  update(dt, { paused = false, driving = false } = {}) {
    this._roarT = Math.max(0, this._roarT - dt);
    // boss bar: the nearest awake boss within 35 m
    let show = null, bd = 35;
    const p = this.controller.position;
    for (const b of this.alive) {
      const z = b.z, d = Math.hypot(z.pos.x - p.x, z.pos.z - p.z);
      const awake = z.state === 'Chase' || z.state === 'Attack' || (z.state === 'Investigate' && z.rush) || z.hp < z.cfg.health;
      if (awake && d < bd) { bd = d; show = z; }
    }
    this.bar.classList.toggle('show', !!show && !paused);
    if (show !== this._barZ) { this._barZ = show; if (this.barName) this.barName.textContent = (show && this.nemesis?.bossName?.(show)) || 'The Juggernaut'; }   // v2.5g
    if (show) this.barFill.style.width = `${Math.max(0, (100 * show.hp) / show.cfg.health).toFixed(1)}%`;
    // the stash
    if (paused || driving || !this.controller.enabled || this.game.dead) { this._ePrev = this.controller.keys.has('KeyE'); return; }
    const e = this.controller.keys.has('KeyE'), pressed = e && !this._ePrev; this._ePrev = e;
    for (const b of this.bosses) {
      if (!b.crate) continue;
      const c = b.crate.position;
      if (Math.hypot(c.x - p.x, c.z - p.z) > 2.2 || this.hud.promptKind) continue;
      this.hud.prompt('<kbd>E</kbd> — search the Juggernaut\'s stash', `+${LOOT.ammo} Ammo · +${LOOT.meds} Meds · +${LOOT.materials} Materials`, 'interact');
      if (pressed) {
        for (const [k, n] of Object.entries(LOOT)) this.game.addResource(k, n);
        this.audio?.rucksack?.(true);
        this.scene.remove(b.crate); b.crate = null; b.loot = 1;
        this.hud.prompt(null);
        this.hud.toast(`Stash: +${LOOT.ammo} Ammo · +${LOOT.meds} Meds · +${LOOT.materials} Materials`);
        this.dispatchEvent(new CustomEvent('changed'));
      }
      break;
    }
  }
}
