// CheatMenu.js – Dev / testing menu. PC: F9 or ` (backquote). Touch: small DEV button by the menu button.
// Toggles live in game.cheats (session only – never saved). Quick actions call into the game systems.

const CSS = `
#cheatmenu { position: fixed; top: 14px; left: 50%; transform: translateX(-50%); z-index: 36; width: min(440px, 96vw); max-height: 88vh; -webkit-overflow-scrolling: touch; overscroll-behavior: contain; overflow: auto;
  background: rgba(16,14,12,.94); border: 1px solid rgba(233,225,210,.18); border-top: 3px solid #5fb36b; color: #e9e1d2;
  font-family: "Segoe UI", system-ui, sans-serif; display: none; }
#cheatmenu.show { display: block; }
#cheatmenu header { display: flex; justify-content: space-between; align-items: center; padding: 10px 14px; font-size: 11px; letter-spacing: .3em; text-transform: uppercase; color: #8fd59a; }
#cheatmenu header button { all: unset; cursor: pointer; font-size: 18px; color: #e9e1d2; padding: 0 4px; }
#cheatmenu details { border-top: 1px solid rgba(233,225,210,.08); }
#cheatmenu summary { cursor: pointer; padding: 9px 14px; font-size: 10px; letter-spacing: .3em; text-transform: uppercase; color: #c9a25c; list-style: none; }
#cheatmenu summary::-webkit-details-marker { display: none; }
#cheatmenu summary::before { content: '▸ '; } #cheatmenu details[open] summary::before { content: '▾ '; }
#cheatmenu .body { padding: 2px 14px 12px; display: grid; gap: 8px; }
#cheatmenu .tog { display: flex; justify-content: space-between; align-items: center; gap: 10px; font-size: 13px; cursor: pointer; }
#cheatmenu .tog small { display: block; font-size: 10px; color: rgba(233,225,210,.5); }
#cheatmenu .sw { width: 38px; height: 20px; border-radius: 10px; background: rgba(255,255,255,.12); position: relative; flex: none; transition: background .15s; }
#cheatmenu .sw::after { content: ''; position: absolute; top: 2px; left: 2px; width: 16px; height: 16px; border-radius: 50%; background: #e9e1d2; transition: left .15s; }
#cheatmenu .tog.on .sw { background: #4f9a5b; } #cheatmenu .tog.on .sw::after { left: 20px; }
#cheatmenu .row { display: grid; grid-auto-flow: column; grid-auto-columns: 1fr; gap: 6px; }
#cheatmenu .grid { display: grid; grid-template-columns: repeat(auto-fill, minmax(108px, 1fr)); gap: 6px; }
#cheatmenu .note { font-size: 10px; line-height: 1.4; color: rgba(233,225,210,.45); }
#cheatmenu .lbl { font-size: 10px; letter-spacing: .2em; text-transform: uppercase; color: rgba(233,225,210,.5); margin-top: 4px; }
#cheatmenu .b { cursor: pointer; padding: 8px 6px; background: rgba(233,225,210,.06); border: 1px solid rgba(233,225,210,.2); color: #e9e1d2;
  font: 600 10px "Segoe UI", system-ui, sans-serif; letter-spacing: .12em; text-transform: uppercase; }
#cheatmenu .b:hover, #cheatmenu .b:active { background: rgba(95,179,107,.25); border-color: #5fb36b; }
#cheatmenu .b.on { background: rgba(95,179,107,.3); border-color: #5fb36b; }
#cheatmenu .foot { padding: 8px 14px 12px; font-size: 10px; color: rgba(233,225,210,.4); }
#devbtn { position: fixed; z-index: 15; top: 12px; right: calc(3% + 56px); height: 34px; min-width: 52px; padding: 0 10px; border-radius: 8px; border: 1px solid rgba(143,213,154,.6);
  background: rgba(20,17,14,.55); color: #8fd59a; font: 700 11px ui-monospace, monospace; letter-spacing: .15em; touch-action: none; cursor: pointer; }
#devbtn.desk { top: 210px; right: 14px; height: 28px; font-size: 10px; }   /* v2.2: desktop too, under the minimap */
#devbtn:active { background: rgba(95,179,107,.35); }
/* v2.5: the cheat strip is a debug overlay – only with Pause → Display → Debug overlays (or ?debug in the URL) */
body:not(.debug-hud) #cheatbadge { display: none !important; }
#cheatbadge { position: fixed; z-index: 7; left: 50%; bottom: 8px; transform: translateX(-50%); font: 700 9px ui-monospace, monospace; letter-spacing: .2em;
  color: #8fd59a; opacity: .75; pointer-events: none; display: none; }
`;

export class CheatMenu {
  /**
   * @param {object} o { game, controller, actions: {time(name), weather(name), addAll(), refuel(), killNearby(), siege(), radio(), teleport(name)},
   *                     onOpen(), onClose(), touch }
   */
  constructor({ game, controller, actions, onOpen, onClose, touch = false, canOpen = null }) {
    Object.assign(this, { game, controller, actions, onOpen, onClose, canOpen });
    const st = document.createElement('style'); st.textContent = CSS; document.head.appendChild(st);
    const el = this.el = document.createElement('div'); el.id = 'cheatmenu';
    const tog = (key, title, sub) => `<div class="tog" data-cheat="${key}"><div>${title}<small>${sub}</small></div><div class="sw"></div></div>`;
    el.innerHTML = `
      <header><span>Dev / cheat menu</span><button data-close title="Close (F9)">×</button></header>
      <details open><summary>Player &amp; arsenal</summary><div class="body">
        ${tog('god', 'God mode', 'No damage, no trauma')}
        ${tog('infAmmo', 'Infinite ammo & fuel', 'Magazine never empties · tanks stay full')}
        ${tog('infStamina', 'Max stamina / no fatigue', 'Sprint and swing forever · fatigue stays at 0')}
        ${tog('ghost', 'Ghost mode', 'Zombies ignore you – free roam & inspect')}
        <div class="grid"><button class="b" data-act="unlockArsenal" title="All 29 arsenal guns + 600 Ammo · 4 / Q to cycle">Unlock all 29 weapons</button><button class="b" data-act="add500">+500 Materials · Fuel · Ammo · Meds</button><button class="b" data-act="killNearby">Kill nearby zombies</button><button class="b" data-act="dayNight">Toggle day / night</button></div>
      </div></details>
      <details><summary>Community tests (Phase B)</summary><div class="body"><div class="grid">
        <button class="b" data-act="bRecruit">Recruit card</button><button class="b" data-act="bInjure">Injure me</button><button class="b" data-act="bInfect">Infect me (turning)</button>
        <button class="b" data-act="bSkip">+6 in-game hours</button><button class="b" data-act="bRaid">Raid an outpost</button><button class="b" data-act="bSample">+1 heart sample</button>
        <button class="b" data-act="bFinish">Finish the build</button><button class="b" data-act="cHerd">Call a herd</button></div></div></details>
      <details open><summary>Vehicle spawner</summary><div class="body">
        <div class="grid"><button class="b" data-spawn="pickup">Pickup truck</button><button class="b" data-spawn="cruiser">Police cruiser</button><button class="b" data-spawn="car2">Hatchback</button><button class="b" data-spawn="jeep2">Jeep 4×4</button><button class="b" data-spawn="microbus4">Microbus</button><button class="b" data-spawn="sedan1">Sedan</button><button class="b" data-spawn="sportcar2">Sports car</button></div>
        <div class="row"><button class="b" data-act="clearVehicles">Clear spawned vehicles</button></div>
        <div class="note">~6 m ahead of you, facing your way · full tank, trunk, ENTER prompt · up to 6 (the oldest makes room) · not saved</div>
      </div></details>
      <details open><summary>Quick teleports</summary><div class="body">
        <div class="grid"><button class="b" data-tp="city" title="v2.7 – Random world only: Main Street in the new city">New city (Random world)</button><button class="b" data-tp="plant" title="v2.7 – Random world only: the Riverside Power Station gate (main power)">Power station (Random world)</button></div>
        <div class="grid"><button class="b" data-tp="start" title="v2.2a – outside the front door of the starting safehouse beside Highway 12 (BaseManager.STARTING_SAFEHOUSE_POS)">Safehouse / home (outside city)</button><button class="b" data-tp="downtown">Downtown plaza</button><button class="b" data-tp="suburbs" title="Each press: Maple Heights → Elm Park → Westfield → Northgate">Suburbs ▸</button><button class="b" data-tp="industrial">Industrial rail yard</button><button class="b" data-tp="town">Pine Creek</button><button class="b" data-tp="millbrook">Millbrook</button><button class="b" data-tp="oakridge">Oakridge</button><button class="b" data-tp="heart:nearest">Nearest Plague Heart</button></div>
      </div></details>
      <details><summary>World &amp; performance</summary><div class="body">
        ${tog('perf', 'FPS & draw-call counter', 'Frame time, draw calls, triangles, memory – bottom-left')}
        <div class="lbl">Time of day</div>
        <div class="row"><button class="b" data-time="day">Day</button><button class="b" data-time="dusk">Dusk</button><button class="b" data-time="night">Night</button></div>
        <div class="lbl">Weather</div>
        <div class="row"><button class="b" data-weather="clear">Clear</button><button class="b" data-weather="rain">Rain</button><button class="b" data-weather="storm">Storm</button><button class="b" data-weather="fog">Fog</button></div>
      </div></details>
      <details><summary>More actions</summary><div class="body">
        <div class="grid"><button class="b" data-act="addAll">+10 all resources</button><button class="b" data-act="refuel">Refuel every vehicle</button><button class="b" data-act="fixGuns" title="v3.0.5: guns back to 100 %, any jam cleared">Clean every gun</button><button class="b" data-act="repairTruck">Repair every vehicle</button><button class="b" data-act="siege">Trigger base siege</button><button class="b" data-act="radio">Trigger radio call</button><button class="b" data-act="worldEvent" title="v2.6 – next world event: roadblock, flare, horde or supply drop">Trigger world event</button><button class="b" data-act="quest">Personal quest call</button><button class="b" data-act="giveGear">Give shotgun &amp; throwables</button><button class="b" data-act="maxFort" title="v1.6 – armoured door, steel window shutters, 10 metal spike barricades, watchtower + guard">Max base fortifications</button></div>
      </div></details>
      <details><summary>More teleports</summary><div class="body">
        <div class="lbl">Teleport</div>
        <div class="grid"><button class="b" data-tp="safehouse" title="Wherever home is now (BaseManager) – the countryside safehouse unless you relocated">Current home base</button><button class="b" data-tp="outpost">Outpost</button><button class="b" data-tp="gas">Gas station</button></div>
        <div class="grid"><button class="b" data-tp="heart">Next Plague Heart</button><button class="b" data-tp="industrial" title="v2.0 – Yard Road in the Industrial &amp; Rail Yard, south of the city">Teleport: Industrial Yard</button><button class="b" data-tp="oakridge" title="v2.0 – the ranger station in Oakridge, up the west ridges">Teleport: Oakridge</button><button class="b" data-tp="millbrook" title="v2.0 – Mill Valley Road in Millbrook, across the Bramble River">Teleport: Millbrook</button><button class="b" data-tp="town" title="v1.7 – Creek Street, Pine Creek (end of Route 9)">Teleport: Tiny Town</button><button class="b" data-tp="farmhouse" title="v1.7 – the Ridge Farmhouse porch, Route 9 North">Teleport: Farmhouse</button><button class="b" data-tp="suburbs" title="v1.7 – each press: Maple Heights (west) / Elm Park (east)">Teleport: New Suburbs ▸</button><button class="b" data-tp="boss" title="v1.6 – each press: 12 m from the next living Juggernaut, facing it">Teleport to Juggernaut ▸</button></div>
        <div class="lbl">Teleport to enterable building</div>
        <div class="grid"><button class="b" data-tp="dist:dtw" title="v2.1 – Westgate Avenue in Downtown West (high-rises)">Teleport: Downtown West</button><button class="b" data-tp="dist:med" title="v2.1 – Mercy Avenue, the Medical Quarter (pharmacies, diners, gas)">Teleport: Medical Quarter</button><button class="b" data-tp="dist:eside" title="v2.1 – 1st Street East, the Eastside commercial strip">Teleport: Eastside Strip</button><button class="b" data-tp="dist:wf" title="v2.1 – Westfield Drive (cul-de-sacs)">Teleport: Westfield Suburbs</button><button class="b" data-tp="dist:ng" title="v2.1 – Northgate Lane, the north suburbs">Teleport: Northgate</button><button class="b" data-tp="dist:rw" title="v2.1 – Yard Road West, the West Rail Yard">Teleport: West Rail Yard</button><button class="b" data-tp="docks" title="v2.1 – the river quay and pier east of the yard">Teleport: Rail Yard Docks</button><button class="b" data-tp="dist:park" title="v2.1 – Westfield Park">Teleport: Westfield Park</button></div>
        <div class="grid"><button class="b" data-tp="poi:next" title="v2.1 – each press: the next of the 14 countryside spots (farms, highway gas stations, police roadblocks, rural sheds), standing on its road">Teleport: Countryside Spot ▸</button><button class="b" data-tp="poi:farm" title="v2.1 – each press: the next farm">Farm ▸</button><button class="b" data-tp="poi:roadblock" title="v2.1 – each press: the next police roadblock">Roadblock ▸</button><button class="b" data-tp="poi:shed" title="v2.1 – each press: the next claimable rural shed">Rural Shed ▸</button><button class="b" data-tp="poi:gas" title="v2.1 – each press: the next highway gas station">Highway Gas ▸</button></div>
        <div class="grid"><button class="b" data-tp="enter:next" title="Each press: the next one – safehouse, market, clinic, garage, gas station, house, Miller Building">Next enterable building ▸</button></div>
        <div class="grid"><button class="b" data-tp="tower:next" title="v1.4 – each press: office tower lobby → its rooftop → apartment tower lobby → its rooftop (the lift gets power)">Teleport to High-Rise / Rooftop ▸</button></div>
        <div class="grid"><button class="b" data-tp="precinct" title="v1.5 – outside the downtown Police Precinct">Teleport to Police Precinct</button><button class="b" data-tp="cruiser" title="v1.5 – each press: the next drivable cruiser (beside its driver door)">Teleport to Police Cruiser ▸</button></div>
      </div></details>
      <div class="foot">F9 or \` to close · cheats are not saved</div>`;
    document.body.appendChild(el);
    this.badge = document.createElement('div'); this.badge.id = 'cheatbadge'; document.body.appendChild(this.badge);

    const press = (sel, fn) => el.querySelectorAll(sel).forEach((b) => b.addEventListener('click', (e) => { e.stopPropagation(); fn(b); this.#refresh(); }));
    press('[data-cheat]', (b) => { const k = b.dataset.cheat; game.cheats[k] = !game.cheats[k]; });
    press('[data-time]', (b) => actions.time?.(b.dataset.time));
    press('[data-weather]', (b) => actions.weather?.(b.dataset.weather));
    press('[data-act]', (b) => actions[b.dataset.act]?.());
    press('[data-tp]', (b) => { actions.teleport?.(b.dataset.tp); this.close(); });
    press('[data-spawn]', (b) => { this.close(); actions.spawnVehicle?.(b.dataset.spawn); });   // v2.2: close first so you see it arrive
    el.querySelector('[data-close]').addEventListener('click', () => this.close());

    window.addEventListener('keydown', (e) => {
      if (e.code === 'F9' || e.code === 'Backquote') { e.preventDefault(); this.toggle(); }
      else if (e.code === 'Escape' && this.isOpen) { e.preventDefault(); this.close(); }   // v2.6.2.1: Esc closes the dev menu
    });
    {   // v2.2: the DEV button on every device (desktop: under the minimap; touch: by the menu button)
      const b = document.createElement('button'); b.id = 'devbtn'; b.textContent = 'DEV'; b.title = 'Dev / cheat menu (F9)';
      if (!touch) b.classList.add('desk');
      let down = false;
      b.addEventListener('pointerdown', (e) => { e.preventDefault(); e.stopPropagation(); down = true; this.toggle(); });
      b.addEventListener('click', (e) => { e.preventDefault(); e.stopPropagation(); if (down && e.detail !== 0) { down = false; return; } down = false; this.toggle(); });   // v2.6.2.1: also handle click / keyboard / programmatic .click()
      document.body.appendChild(b);
    }
    this.#refresh();
  }

  get isOpen() { return this.el.classList.contains('show'); }
  toggle() { if (this.isOpen) this.close(); else this.open(); }
  open() { if (this.canOpen && !this.canOpen()) return; this.el.classList.add('show');   // v2.6.2.1: never stack over another open menu
    this.#refresh(); this.onOpen?.(); }
  close() { if (!this.isOpen) return; this.el.classList.remove('show'); this.onClose?.(); }

  #refresh() {
    const c = this.game.cheats;
    this.el.querySelectorAll('[data-cheat]').forEach((t) => t.classList.toggle('on', !!c[t.dataset.cheat]));
    const on = Object.entries({ god: 'GOD', infStamina: 'STAMINA', ghost: 'GHOST', infAmmo: 'AMMO' }).filter(([k]) => c[k]).map(([, v]) => v);
    this.badge.style.display = on.length ? 'block' : 'none';
    this.badge.textContent = `DEV · ${on.join(' · ')}`;
  }
}
