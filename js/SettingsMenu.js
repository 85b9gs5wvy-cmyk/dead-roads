// SettingsMenu.js – Phase 8 Pause & Settings menu.
//   PC: Esc (leaving mouse-look opens it) or P · Touch: the ‖ button.  The world freezes while it is open.
//   Master / SFX / Horror-ambience volume · look sensitivity · invert Y · field of view (60–90°) · fullscreen ·
//   Controls & survival guide · Save & quit to the Main Menu.  Settings persist (Settings.js).
import { loadSettings, saveSettings, clampRenderDistance, clampDaySpeed, debugHudOn, RENDER_MIN, RENDER_MAX, DAY_SPEED_MIN, DAY_SPEED_MAX, DAY_SPEED_STEP } from './Settings.js';
import { showGuide } from './GuideModal.js';

const BASE_MOUSE = 0.0021, BASE_TOUCH = 0.0052;

const CSS = `
#p8pause { position: fixed; inset: 0; z-index: 38; display: none; place-items: center; background: rgba(6,5,4,.72); backdrop-filter: blur(3px); -webkit-backdrop-filter: blur(3px);
  font-family: "Segoe UI", system-ui, -apple-system, Roboto, sans-serif; color: #e9e1d2; }
#p8pause.show { display: grid; }
#p8pause .panel { width: min(460px, 94vw); max-height: 94vh; overflow: auto; background: rgba(20,17,13,.97); border: 1px solid rgba(233,225,210,.16); border-top: 3px solid #c9a25c;
  padding: 16px 20px 18px; box-shadow: 0 24px 70px rgba(0,0,0,.6); -webkit-overflow-scrolling: touch; }
#p8pause h2 { margin: 0 0 2px; font-size: 22px; letter-spacing: .35em; text-transform: uppercase; font-weight: 800; }
#p8pause .sub { font-size: 10px; letter-spacing: .25em; text-transform: uppercase; color: rgba(233,225,210,.45); margin-bottom: 12px; }
#p8pause h4 { margin: 14px 0 6px; font-size: 10px; letter-spacing: .3em; text-transform: uppercase; color: #c9a25c; }
#p8pause .row { display: grid; grid-template-columns: 9.5em 1fr 3.2em; align-items: center; gap: 10px; padding: 5px 0; font-size: 13px; }
#p8pause .row output { text-align: right; font: 600 12px ui-monospace, monospace; color: rgba(233,225,210,.8); }
#p8pause input[type=range] { -webkit-appearance: none; appearance: none; width: 100%; height: 26px; background: transparent; touch-action: none; }
#p8pause input[type=range]::-webkit-slider-runnable-track { height: 4px; background: rgba(233,225,210,.18); border-radius: 2px; }
#p8pause input[type=range]::-moz-range-track { height: 4px; background: rgba(233,225,210,.18); border-radius: 2px; }
#p8pause input[type=range]::-webkit-slider-thumb { -webkit-appearance: none; width: 18px; height: 18px; margin-top: -7px; border-radius: 50%; background: #e3c98c; border: 2px solid #16120e; }
#p8pause input[type=range]::-moz-range-thumb { width: 16px; height: 16px; border-radius: 50%; background: #e3c98c; border: 2px solid #16120e; }
#p8pause .tog { display: flex; justify-content: space-between; align-items: center; padding: 7px 0; font-size: 13px; cursor: pointer; }
#p8pause .sw { width: 40px; height: 22px; border-radius: 11px; background: rgba(255,255,255,.14); position: relative; flex: none; transition: background .15s; }
#p8pause .sw::after { content: ''; position: absolute; top: 3px; left: 3px; width: 16px; height: 16px; border-radius: 50%; background: #e9e1d2; transition: left .15s; }
#p8pause .tog.on .sw { background: #c9a25c; } #p8pause .tog.on .sw::after { left: 21px; }
#p8pause .btns { display: grid; gap: 8px; margin-top: 16px; }
#p8pause .btns .two { display: grid; grid-template-columns: 1fr 1fr; gap: 8px; }
#p8pause button.b { cursor: pointer; padding: 12px 14px; background: rgba(233,225,210,.05); border: 1px solid rgba(233,225,210,.22); color: #e9e1d2;
  font: 700 11px "Segoe UI", system-ui, sans-serif; letter-spacing: .22em; text-transform: uppercase; }
#p8pause button.b:hover { border-color: #c9a25c; background: rgba(201,162,92,.12); }
#p8pause button.main { border-color: #c9a25c; background: rgba(201,162,92,.18); }
#p8pause button.quit { border-color: rgba(200,67,47,.55); }
#p8pause button:disabled { opacity: .35; cursor: default; }
#p8pause .note { font-size: 10px; color: rgba(233,225,210,.4); margin-top: 10px; letter-spacing: .08em; }
@media (max-height: 520px) { #p8pause .panel { padding: 10px 16px 12px; } #p8pause h2 { font-size: 17px; } #p8pause h4 { margin: 8px 0 2px; } #p8pause .row { padding: 1px 0; } #p8pause .btns { margin-top: 10px; } }
`;

export class SettingsMenu {
  /**
   * @param {object} o { audio, controller, weapon, mobile, touch, quality,
   *                     canOpen(), onOpen(), onClose(), onSaveQuit(), canSave(), onRenderDistance(metres) }
   */
  constructor(o) {
    Object.assign(this, o);
    this.s = loadSettings();
    const st = document.createElement('style'); st.textContent = CSS; document.head.appendChild(st);
    this.el = document.createElement('div'); this.el.id = 'p8pause';
    document.body.appendChild(this.el);
    this.el.addEventListener('pointerdown', (e) => { if (e.target === this.el) this.close(); });
    // v2.6: a drag on a slider (day / night speed, FOV …) stays in this panel – never a camera turn, a shot or a swing
    for (const ev of ['pointerdown', 'pointermove', 'mousedown', 'touchstart', 'touchmove']) this.el.addEventListener(ev, (e) => { if (e.target !== this.el) e.stopPropagation(); }, { passive: true });
    window.addEventListener('keydown', (e) => {
      if (document.getElementById('p8guide')) return;          // the guide handles its own Esc
      if (e.code === 'Escape' && this.isOpen) { e.preventDefault(); this.close(); }
      else if (e.code === 'KeyP' && !e.repeat) { if (this.isOpen) this.close(); else this.open(); }
    });
    this.apply();
  }

  get isOpen() { return this.el.classList.contains('show'); }

  /** push the stored settings into the running game */
  apply() {
    const s = this.s, c = this.controller, w = this.weapon;
    this.audio?.setVolumes?.({ master: s.master, sfx: s.sfx, ambience: s.ambience });
    const mouse = BASE_MOUSE * s.sensitivity;
    if (w) w.baseSens = mouse; else c.sensitivity = mouse;
    if (this.mobile) this.mobile.sens = BASE_TOUCH * s.sensitivity;
    c.invertY = !!s.invertY;
    c.motionFx = s.motion !== false;   // v3.0.7
    document.body.classList.toggle('debug-hud', debugHudOn(s));   // v2.5: gates the DEV cheat strip
    if (w) w.baseFov = s.fov; c.baseFov = s.fov;
    if ('sprintFov' in c) c.sprintFov = s.fov + 8;
    if (this.dayNight) this.dayNight.speedMul = clampDaySpeed(s.daySpeed);   // v2.6
  }

  open() {
    if (this.isOpen || this.canOpen?.() === false) return false;
    this.#render();
    this.el.classList.add('show');
    this.audio?.suspend?.();
    this.onOpen?.();
    return true;
  }

  close() {
    if (!this.isOpen) return;
    this.el.classList.remove('show');
    this.audio?.resume?.();
    this.onClose?.();
  }

  #render() {
    const s = this.s, pct = (v) => `${Math.round(v * 100)}%`;
    const slider = (key, label, min, max, step, fmt) => `<div class="row"><label for="p8-${key}">${label}</label>
      <input id="p8-${key}" type="range" min="${min}" max="${max}" step="${step}" value="${s[key]}" data-k="${key}"><output data-o="${key}">${fmt(s[key])}</output></div>`;
    const fullscreen = !!document.fullscreenElement;
    this.el.innerHTML = `<div class="panel" role="dialog" aria-label="Paused">
      <h2>Paused</h2><div class="sub">${this.quality ?? ''} quality · the world is frozen</div>
      <h4>Audio</h4>
      ${slider('master', 'Master volume', 0, 1, 0.01, pct)}
      ${slider('sfx', 'Sound effects', 0, 1, 0.01, pct)}
      ${slider('ambience', 'Horror ambience', 0, 1, 0.01, pct)}
      <h4>Controls</h4>
      ${slider('sensitivity', this.touch ? 'Touch look speed' : 'Mouse sensitivity', 0.3, 2.5, 0.05, (v) => `${Number(v).toFixed(2)}×`)}
      <div class="tog ${s.invertY ? 'on' : ''}" data-tog="invertY"><span>Invert Y-axis</span><div class="sw"></div></div>
      <div class="tog ${s.motion !== false ? 'on' : ''}" data-tog="motion"><span>Camera lean &amp; flinch</span><div class="sw"></div></div>
      <h4>Display</h4>
      ${slider('fov', 'Field of view', 60, 90, 1, (v) => `${v}°`)}
      ${slider('renderDistance', 'Render distance', RENDER_MIN, RENDER_MAX, 10, (v) => `${v}m`)}
      ${this.dayNight ? slider('daySpeed', 'Day / night speed', DAY_SPEED_MIN, DAY_SPEED_MAX, DAY_SPEED_STEP, (v) => `${Number(v).toFixed(2).replace(/0$/, '')}×`) : ''}
      ${document.fullscreenEnabled ? `<div class="tog ${fullscreen ? 'on' : ''}" data-tog="fullscreen"><span>Fullscreen</span><div class="sw"></div></div>` : ''}
      <div class="tog ${s.debugHud ? 'on' : ''}" data-tog="debugHud"><span>Debug overlays (cheat status strip)</span><div class="sw"></div></div>
      <div class="btns">
        <button class="b main" data-act="resume">Resume</button>
        <div class="two"><button class="b" data-act="guide">Controls &amp; guide</button><button class="b quit" data-act="quit" ${this.canSave?.() === false ? 'disabled' : ''}>Save &amp; quit</button></div>
      </div>
      <div class="note">${this.touch ? 'Tap ‖ to pause' : 'Esc or P to pause / resume'} · Save &amp; quit returns to the Main Menu.</div></div>`;
    this.el.querySelectorAll('input[type=range]').forEach((r) => r.addEventListener('input', () => {
      const k = r.dataset.k;
      const v = k === 'fov' || k === 'renderDistance' ? Math.round(+r.value) : +r.value;
      this.s = saveSettings({ [k]: k === 'renderDistance' ? clampRenderDistance(v) : k === 'daySpeed' ? clampDaySpeed(v) : v });
      const o = this.el.querySelector(`[data-o="${k}"]`);
      o.textContent = k === 'fov' ? `${v}°` : k === 'renderDistance' ? `${this.s.renderDistance}m` : k === 'sensitivity' ? `${v.toFixed(2)}×` : k === 'daySpeed' ? `${this.s.daySpeed.toFixed(2).replace(/0$/, '')}×` : `${Math.round(v * 100)}%`;
      this.apply();
      if (k === 'renderDistance') this.onRenderDistance?.(this.s.renderDistance);
      if (k === 'sfx' || k === 'master') this.audio?.click?.();
    }));
    this.el.querySelectorAll('[data-tog]').forEach((t) => t.addEventListener('click', async () => {
      if (t.dataset.tog === 'motion') { this.s = saveSettings({ motion: this.s.motion === false }); this.apply(); t.classList.toggle('on', this.s.motion !== false); }   // v3.0.7
      else if (t.dataset.tog === 'invertY') { this.s = saveSettings({ invertY: !this.s.invertY }); this.apply(); t.classList.toggle('on', this.s.invertY); }
      else if (t.dataset.tog === 'debugHud') { this.s = saveSettings({ debugHud: !this.s.debugHud }); this.apply(); t.classList.toggle('on', this.s.debugHud); }
      else {
        try { if (document.fullscreenElement) await document.exitFullscreen(); else await document.documentElement.requestFullscreen({ navigationUI: 'hide' }); } catch { /* not allowed */ }
        t.classList.toggle('on', !!document.fullscreenElement);
      }
    }));
    this.el.querySelector('[data-act="resume"]').addEventListener('click', () => this.close());
    this.el.querySelector('[data-act="guide"]').addEventListener('click', () => showGuide({ touch: this.touch }));
    const q = this.el.querySelector('[data-act="quit"]');
    q.addEventListener('click', () => {
      if (!q.dataset.confirm) { q.dataset.confirm = '1'; q.textContent = 'Sure? Tap again'; return; }
      q.disabled = true; q.textContent = 'Saving…';
      this.onSaveQuit?.();
    });
  }
}
