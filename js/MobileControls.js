// MobileControls.js – touch layer (only created on touch devices or when forced in the Main Menu).
//   On foot : floating left thumbstick (rim = sprint) · drag anywhere on the right to look ·
//             Attack / Torch / Menu buttons · context buttons (Use, Search, Fast) only when looking at something
//   Driving : Left / Right steer · Gas · Brake/Reverse · Lights · Exit
// Everything feeds the existing systems through controller.keys / controller.analog, so no game
// system needs to know whether input came from a keyboard or a thumb.

const CSS = `
#touchui { position: fixed; inset: 0; z-index: 9; pointer-events: none; user-select: none; -webkit-user-select: none; -webkit-touch-callout: none; }
#touchui.off { display: none; }
#touchui .zone { position: absolute; top: 0; bottom: 0; pointer-events: auto; touch-action: none; }
#touchui .zone.left { left: 0; width: 42%; }
#touchui .zone.right { right: 0; width: 58%; }
#touchui .stick { position: absolute; width: 120px; height: 120px; margin: -60px 0 0 -60px; border-radius: 50%; border: 2px solid rgba(233,225,210,.25);
  background: radial-gradient(circle, rgba(233,225,210,.06), rgba(233,225,210,.02)); display: none; }
#touchui .stick.show { display: block; }
#touchui .stick.sprint { border-color: rgba(227,201,140,.7); }
#touchui .knob { position: absolute; left: 50%; top: 50%; width: 52px; height: 52px; margin: -26px 0 0 -26px; border-radius: 50%; background: rgba(233,225,210,.35); }
#touchui .stick-hint { position: absolute; left: 7%; bottom: 14%; width: 96px; height: 96px; border-radius: 50%; border: 2px dashed rgba(233,225,210,.15); }
#touchui .btn { position: absolute; pointer-events: auto; touch-action: none; display: grid; place-items: center; border-radius: 50%;
  background: rgba(20,17,14,.38); border: 1.5px solid rgba(233,225,210,.32); color: rgba(233,225,210,.9);
  font: 700 10px "Segoe UI", system-ui, sans-serif; letter-spacing: .12em; text-transform: uppercase; text-align: center; line-height: 1.1; }
#touchui .btn.on { background: rgba(201,162,92,.45); border-color: #e3c98c; }
#touchui .btn.hide { display: none; }
#touchui .btn svg { width: 24px; height: 24px; display: block; margin: 0 auto 2px; }
#touchui .reload, #touchui .swap { font-size: 9.5px; letter-spacing: .06em; }
#touchui .attack { right: 4%; bottom: 10%; width: 86px; height: 86px; font-size: 11px; }
#touchui .torch { right: calc(4% + 96px); bottom: 7%; width: 56px; height: 56px; }
#touchui .menu { right: 3%; top: 12px; width: 48px; height: 48px; border-radius: 12px; }
#touchui .throw { right: calc(4% + 228px); bottom: 7%; width: 52px; height: 52px; font-size: 9px; letter-spacing: .06em; border-color: rgba(255,150,70,.55); }
#touchui .throw small { display: block; font-size: 8px; opacity: .75; letter-spacing: .04em; margin-top: 1px; }
#touchui .pause { right: calc(3% + 170px); top: 12px; width: 40px; height: 30px; border-radius: 8px; font-size: 13px; letter-spacing: 0; }
#touchui .map { right: calc(3% + 116px); top: 12px; width: 46px; height: 30px; border-radius: 8px; font-size: 10px; letter-spacing: .15em; }
#touchui .use { right: calc(4% + 14px); bottom: calc(10% + 100px); width: 62px; height: 62px; }
#touchui .fast { right: calc(4% + 92px); bottom: calc(10% + 106px); width: 56px; height: 56px; border-color: rgba(224,112,63,.7); }
#touchui .jump { right: calc(4% + 166px); bottom: 7%; width: 50px; height: 50px; }
#touchui .swap { right: calc(4% + 166px); bottom: calc(7% + 62px); width: 50px; height: 50px; }
#touchui .aim { right: calc(4% + 99px); bottom: calc(7% + 64px); width: 50px; height: 50px; }
#touchui .reload { right: calc(4% + 166px); bottom: calc(7% + 124px); width: 50px; height: 50px; }
#touchui .crouch { right: calc(4% + 228px); bottom: calc(7% + 64px); width: 52px; height: 52px; font-size: 9px; letter-spacing: .06em; }
#touchui .attack.stab { background: rgba(120,24,24,.55); border-color: #e06a5a; }
/* driving cluster */
#touchui .steerL { left: 4%; bottom: 10%; width: 84px; height: 84px; border-radius: 18px; }
#touchui .steerR { left: calc(4% + 96px); bottom: 10%; width: 84px; height: 84px; border-radius: 18px; }
#touchui .gas { right: 4%; bottom: 10%; width: 92px; height: 110px; border-radius: 18px; }
#touchui .brake { right: calc(4% + 104px); bottom: 10%; width: 80px; height: 80px; border-radius: 18px; }
#touchui .lights { right: calc(4% + 104px); bottom: calc(10% + 92px); width: 56px; height: 56px; }
#touchui .exit { right: 4%; bottom: calc(10% + 122px); width: 74px; height: 50px; border-radius: 12px; font-size: 13px; letter-spacing: .14em;
  background: rgba(240,200,60,.92); color: #1a1408; border: 2px solid #fff3c0; }
/* v1.7: high-contrast ENTER next to a vehicle door */
#touchui .enter { right: calc(4% + 4px); bottom: calc(10% + 190px); width: 84px; height: 54px; border-radius: 14px; font-size: 14px; letter-spacing: .16em;
  background: rgba(240,200,60,.95); color: #1a1408; border: 2px solid #fff3c0; box-shadow: 0 0 14px rgba(240,200,60,.5); }
/* v2.5: next to a car door ENTER takes the USE slot (it used to float up over the minimap); USE / FAST step left */
#touchui.has-enter .enter { right: 4%; bottom: calc(10% + 98px); }
#touchui.has-enter .use { right: calc(4% + 96px); }
#touchui.has-enter .fast { right: calc(4% + 166px); bottom: calc(10% + 170px); }
#touchui .siren { right: calc(4% + 168px); bottom: calc(10% + 92px); width: 62px; height: 56px; border-radius: 14px; font-size: 11px; }
#touchui .siren.on { background: linear-gradient(90deg, rgba(220,40,40,.75), rgba(50,80,230,.75)); }
`;

const ICON = {
  attack: '<svg viewBox="0 0 24 24"><path d="M4 20 16 8m0 0 1-4 3 2-2 3z" fill="none" stroke="currentColor" stroke-width="2.2" stroke-linecap="round"/></svg>',
  torch: '<svg viewBox="0 0 24 24"><path d="M9 3h6v6l-2 3v9h-2v-9L9 9z" fill="none" stroke="currentColor" stroke-width="1.8"/></svg>',
  menu: '<svg viewBox="0 0 24 24"><path d="M4 6h16M4 12h16M4 18h16" stroke="currentColor" stroke-width="2"/></svg>',
};

export class MobileControls {
  /**
   * @param {object} o { controller, weapon, hud, vehicle, onFlashlight(), onMenu(), onMap(), throwables, lookSensitivity }
   */
  constructor({ controller, weapon, hud, vehicle = null, onFlashlight, onMenu, onMap = null, onSiren = null, throwables = null, lookSensitivity = 0.0052 }) {
    Object.assign(this, { controller, weapon, hud, vehicle, onFlashlight, onMenu, onMap, onSiren, throwables, sens: lookSensitivity });
    controller.touchMode = true;
    hud.setTouch(true);
    const st = document.createElement('style'); st.textContent = CSS; document.head.appendChild(st);
    const el = this.el = document.createElement('div'); el.id = 'touchui'; el.className = 'off';
    el.innerHTML = `
      <div class="zone left"></div><div class="zone right"></div>
      <div class="stick-hint"></div><div class="stick"><div class="knob"></div></div>
      <div class="btn attack" data-b="attack">${ICON.attack}Hit</div>
      <div class="btn torch" data-b="torch">${ICON.torch}</div>
      <div class="btn menu" data-b="menu">${ICON.menu}</div>
      <div class="btn map" data-b="map">Map</div>
      <div class="btn pause" data-b="pause" aria-label="Pause">‖</div>
      <div class="btn jump" data-b="jump">Jump</div>
      <div class="btn crouch" data-b="crouch">Crouch</div>
      <div class="btn swap" data-b="swap">Swap</div>
      <div class="btn throw hide" data-b="throw">Throw<small></small></div>
      <div class="btn aim hide" data-b="aim">Aim</div>
      <div class="btn reload hide" data-b="reload">Reload</div>
      <div class="btn use hide" data-b="use">Use</div>
      <div class="btn fast hide" data-b="fast">Fast</div>
      <div class="btn steerL hide" data-b="steerL">◀</div>
      <div class="btn steerR hide" data-b="steerR">▶</div>
      <div class="btn gas hide" data-b="gas">Gas</div>
      <div class="btn brake hide" data-b="brake">Brake<br>Rev</div>
      <div class="btn lights hide" data-b="lights">Lights</div>
      <div class="btn exit hide" data-b="exit">EXIT</div>
      <div class="btn enter hide" data-b="enter">ENTER</div>
      <div class="btn siren hide" data-b="siren">Siren</div>`;
    document.body.appendChild(el);
    // v2.6: iOS turns a tap into pointer events AND (≈300 ms later) synthetic mouse events + a click on whatever lies
    // under the finger. preventDefault() on touchstart is the one thing that stops the synthetic ones – so no tap on this
    // layer can reach WeaponSystem's mouse listener (Use / Search / Gas / Exit firing the gun).
    el.addEventListener('touchstart', (e) => { if (e.cancelable) e.preventDefault(); }, { passive: false });
    this.b = {}; el.querySelectorAll('[data-b]').forEach((x) => { this.b[x.dataset.b] = x; });
    this.stick = el.querySelector('.stick'); this.knob = el.querySelector('.knob'); this.hint = el.querySelector('.stick-hint');
    this.stickId = null; this.lookId = null; this.R = 56;

    // thumbstick (floating: appears where the thumb lands)
    const left = el.querySelector('.zone.left');
    left.addEventListener('pointerdown', (e) => {
      e.preventDefault(); if (this.stickId !== null) return;
      this.stickId = e.pointerId; left.setPointerCapture(e.pointerId);
      this.origin = { x: e.clientX, y: e.clientY };
      this.stick.style.left = `${e.clientX}px`; this.stick.style.top = `${e.clientY}px`;
      this.stick.classList.add('show'); this.hint.style.display = 'none';
      this.#stickMove(e);
    });
    left.addEventListener('pointermove', (e) => { if (e.pointerId === this.stickId) { e.preventDefault(); this.#stickMove(e); } });
    const stickEnd = (e) => {
      if (e.pointerId !== this.stickId) return;
      this.stickId = null; this.stick.classList.remove('show', 'sprint'); this.hint.style.display = '';
      controller.analog = null; controller.analogSprint = false; this.knob.style.transform = '';
    };
    left.addEventListener('pointerup', stickEnd); left.addEventListener('pointercancel', stickEnd);

    // look: drag anywhere on the right
    const right = el.querySelector('.zone.right');
    right.addEventListener('pointerdown', (e) => {
      e.preventDefault(); if (this.lookId !== null) return;
      this.lookId = e.pointerId; right.setPointerCapture(e.pointerId); this.last = { x: e.clientX, y: e.clientY };
    });
    right.addEventListener('pointermove', (e) => {
      if (e.pointerId !== this.lookId || !controller.enabled) return;
      e.preventDefault();
      const dx = e.clientX - this.last.x, dy = e.clientY - this.last.y; this.last = { x: e.clientX, y: e.clientY };
      controller.yaw -= dx * this.sens; controller.pitch = Math.max(-1.53, Math.min(1.53, controller.pitch - dy * this.sens * (controller.invertY ? -1 : 1)));
    });
    const lookEnd = (e) => { if (e.pointerId === this.lookId) this.lookId = null; };
    right.addEventListener('pointerup', lookEnd); right.addEventListener('pointercancel', lookEnd);

    // buttons
    const hold = (name, keys) => this.#hold(this.b[name], keys);
    const tap = (name, fn) => this.#tap(this.b[name], fn);
    this.guardMs = 350;   // v2.6: after a Use / Search / Enter / Exit / menu tap, Attack is ignored this long (no bleed)
    tap('attack', () => { this.weapon.trigger = true; return this.weapon.primary ? this.weapon.primary() : this.weapon.trySwing(); });
    for (const ev of ['pointerup', 'pointercancel', 'pointerleave']) this.b.attack.addEventListener(ev, () => { this.weapon.trigger = false; });   // v2.1: hold to fire automatics
    tap('swap', () => this.weapon.toggleWeapon?.());
    tap('aim', () => { this.weapon.aiming = !this.weapon.aiming; });
    tap('reload', () => this.weapon.reload?.());
    tap('torch', () => this.onFlashlight?.());
    tap('crouch', () => this.controller.toggleCrouch?.());   // v1.6 stealth
    tap('menu', () => this.onMenu?.());
    tap('map', () => this.onMap?.());   // Phase 6
    tap('pause', () => this.onPause?.()); // Phase 8
    // Phase 7: Throw – tap throws, long-press switches Molotov / Firecrackers
    {
      const b = this.b.throw; let timer = null, cycled = false;
      b.addEventListener('pointerdown', (e) => { e.preventDefault(); e.stopPropagation(); this.weapon.guard?.(this.guardMs); b.classList.add('on'); cycled = false;
        timer = setTimeout(() => { cycled = true; this.throwables?.cycle(); }, 450); });
      const up = (e) => { e?.preventDefault?.(); b.classList.remove('on'); if (timer) { clearTimeout(timer); timer = null; if (!cycled) this.throwables?.throw(); } };
      b.addEventListener('pointerup', up); b.addEventListener('pointercancel', () => { clearTimeout(timer); timer = null; b.classList.remove('on'); });
    }
    hold('jump', ['Space']);
    hold('use', ['KeyE']);
    hold('fast', ['KeyE', 'ShiftLeft']);
    hold('steerL', ['KeyA']); hold('steerR', ['KeyD']); hold('gas', ['KeyW']); hold('brake', ['KeyS']);
    tap('lights', () => this.onFlashlight?.());
    tap('exit', () => { if (this.vehicle?.driving) this.vehicle.exit(); });                   // v1.7: straight to exit()
    tap('enter', () => { const v = this.vehicle?.enterable?.(this.controller.position); if (v) v.enter(); });   // v1.7
    tap('siren', () => this.onSiren?.());   // v1.5: police cruisers
  }

  setVisible(v) { this.el.classList.toggle('off', !v); if (!v) this.#releaseAll(); }

  #stickMove(e) {
    let dx = e.clientX - this.origin.x, dy = e.clientY - this.origin.y;
    const d = Math.hypot(dx, dy), R = this.R;
    if (d > R) { dx *= R / d; dy *= R / d; }
    this.knob.style.transform = `translate(${dx}px, ${dy}px)`;
    const mag = Math.min(1, d / R);
    this.controller.analog = { x: dx / R, y: -dy / R };
    this.controller.analogSprint = mag > 0.92 && -dy / R > 0.5;
    this.stick.classList.toggle('sprint', this.controller.analogSprint);
  }

  #hold(btn, keys) {
    const keySet = this.controller.keys;
    const down = (e) => { e.preventDefault(); e.stopPropagation(); this.weapon.guard?.(this.guardMs); btn.setPointerCapture?.(e.pointerId); btn.classList.add('on'); keys.forEach((k) => keySet.add(k)); };
    const up = (e) => { e.preventDefault(); btn.classList.remove('on'); keys.forEach((k) => keySet.delete(k)); };
    btn.addEventListener('pointerdown', down);
    btn.addEventListener('pointerup', up); btn.addEventListener('pointercancel', up); btn.addEventListener('lostpointercapture', up);
    btn._release = () => { btn.classList.remove('on'); keys.forEach((k) => keySet.delete(k)); };
  }

  #tap(btn, fn) {
    btn.addEventListener('pointerdown', (e) => { e.preventDefault(); e.stopPropagation(); if (btn !== this.b.attack) this.weapon.guard?.(this.guardMs); btn.classList.add('on'); fn(); });
    const up = () => btn.classList.remove('on');
    btn.addEventListener('pointerup', up); btn.addEventListener('pointercancel', up);
  }

  #pulse(code) {
    this.controller.keys.add(code);
    setTimeout(() => this.controller.keys.delete(code), 120);
  }

  #releaseAll() {
    for (const b of Object.values(this.b)) b._release?.();
    this.controller.analog = null; this.controller.analogSprint = false; this.stickId = null; this.lookId = null;
    this.stick.classList.remove('show');
  }

  update() {
    const driving = !!this.vehicle?.driving;
    const show = (name, v) => this.b[name].classList.toggle('hide', !v);
    for (const n of ['attack', 'torch', 'jump', 'crouch']) show(n, !driving);
    // v2.6: a hidden button never gets its pointerup – entering a car with a finger on Attack left the trigger held, and
    // the automatic in your hands kept firing when you got out. Hiding it lets go.
    if (driving !== this._wasDriving) { this._wasDriving = driving; this.weapon.trigger = false; this.b.attack.classList.remove('on'); this.weapon.guard?.(500); }
    this.b.crouch.classList.toggle('on', !!this.controller.crouched);
    const gun = !driving && !!this.weapon.isGun;
    show('swap', !driving && (!!this.weapon.hasPistol || !!this.weapon.hasShotgun || (this.weapon.owned?.size ?? 0) > 0)); show('aim', gun); show('reload', gun);
    const th = this.throwables, inv = th?.game?.inventory ?? {};
    const anyT = (inv.molotov ?? 0) + (inv.firecracker ?? 0) > 0;
    show('throw', !driving && !!th && anyT);
    if (th && anyT) { const t = `${th.selected === 'molotov' ? 'Molotov' : 'Crackers'} ${th.count}`; const sm = this.b.throw.querySelector('small'); if (sm.textContent !== t) sm.textContent = t; }
    this.b.aim.classList.toggle('on', !!this.weapon.aiming);
    const stab = !gun && !!this.weapon.takedownTarget;   // v1.6: silent takedown ready
    this.b.attack.classList.toggle('stab', stab);
    const atk = gun ? 'Fire' : stab ? 'Stab' : 'Hit';
    if (this.b.attack.lastChild.nodeValue !== atk) this.b.attack.lastChild.nodeValue = atk;
    for (const n of ['steerL', 'steerR', 'gas', 'brake', 'lights', 'exit']) show(n, driving);
    // v1.7: ENTER within 3.5 m of a driver / passenger door – no need to aim at the car
    const near = !driving && this.controller.enabled && !!this.vehicle?.enterable?.(this.controller.position);
    show('enter', near); this.el.classList.toggle('has-enter', near);
    this.el.querySelector('.zone.left').style.display = driving ? 'none' : '';
    this.hint.style.display = driving || this.stickId !== null ? 'none' : '';
    const kind = driving ? null : this.hud.promptKind;
    show('use', kind === 'interact' || kind === 'crate' || kind === 'reinforce' || kind === 'vehicle');
    show('fast', kind === 'crate' || kind === 'reinforce');
    const fl = kind === 'reinforce' ? 'Fix' : 'Fast';
    if (this.b.fast.textContent !== fl) this.b.fast.textContent = fl;
    const label = kind === 'crate' ? 'Search' : 'Use';
    if (this.b.use.textContent !== label) this.b.use.textContent = label;
    this.b.torch.classList.toggle('on', !!this.hud.info?.flashlight);
    this.b.lights.classList.toggle('on', !!this.vehicle?.lights);
    show('siren', driving && !!this.vehicle?.cfg?.siren);
    this.b.siren.classList.toggle('on', !!this.vehicle?.siren);
  }
}
