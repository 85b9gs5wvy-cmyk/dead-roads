// HUD.js – minimal survival HUD built in JS (no index.html edits needed):
// health + stamina bars, noise meter, resource counter, interaction prompt with progress ring,
// loot / warning toasts, damage vignette and a death screen.

const CSS = `
#p2hud { position: fixed; inset: 0; pointer-events: none; z-index: 6; font-family: "Segoe UI", system-ui, sans-serif; color: #e9e1d2; }
#p2hud.hidden { opacity: 0; }
.p2-vitals { position: absolute; left: 22px; bottom: 22px; width: 230px; display: grid; gap: 8px; }
.p2-row { display: grid; grid-template-columns: 62px 1fr 30px; align-items: center; gap: 8px; font-size: 10px; letter-spacing: .22em; text-transform: uppercase; color: rgba(233,225,210,.6); }
.p2-row b { font: 600 11px ui-monospace, monospace; color: #e9e1d2; text-align: right; letter-spacing: 0; }
.p2-track { height: 6px; background: rgba(0,0,0,.5); border: 1px solid rgba(255,255,255,.12); overflow: hidden; }
.p2-fill { height: 100%; transform-origin: left; transition: transform .15s linear; }
.p2-health .p2-fill { background: linear-gradient(90deg, #7d1f17, #c8432f); }
.p2-health.low .p2-fill { animation: p2pulse .8s ease-in-out infinite; }
.p2-stam .p2-fill { background: linear-gradient(90deg, #a88a4f, #e3c98c); }
.p2-stam.exhausted .p2-fill { background: #b5523b; }
@keyframes p2pulse { 50% { filter: brightness(1.8); } }
.p2-res { position: absolute; left: 22px; top: 18px; display: flex; gap: 16px; font-size: 10px; letter-spacing: .22em; text-transform: uppercase; color: rgba(233,225,210,.6); }
.p2-res div { display: flex; align-items: baseline; gap: 6px; }
.p2-res b { font: 700 16px ui-monospace, monospace; color: #e9e1d2; letter-spacing: 0; transition: color .3s; }
.p2-res b.bump { color: #e3c98c; }
.p2-res svg { width: 14px; height: 14px; align-self: center; opacity: .75; }
.p2-noise { position: absolute; left: 50%; top: calc(50% + 34px); transform: translateX(-50%); display: flex; gap: 3px; align-items: flex-end; opacity: 0; transition: opacity .25s; }
.p2-noise i { display: block; width: 4px; background: rgba(233,225,210,.85); border-radius: 1px; }
.p2-noise.loud i.on { background: #e0703f; }
.p2-noise i:not(.on) { opacity: .18; }
.p2-noise span { font-size: 9px; letter-spacing: .25em; margin-left: 6px; color: rgba(233,225,210,.7); text-transform: uppercase; }
.p2-prompt { position: absolute; left: 50%; top: calc(50% + 58px); transform: translateX(-50%); text-align: center; font-size: 12px; letter-spacing: .08em; opacity: 0; transition: opacity .2s; text-shadow: 0 1px 3px #000; }
.p2-prompt.show { opacity: 1; }
.p2-prompt .sub { font-size: 11px; color: rgba(233,225,210,.6); margin-top: 3px; }
.p2-prompt kbd { border: 1px solid rgba(233,225,210,.5); border-bottom-width: 2px; border-radius: 3px; padding: 0 5px; font: 600 10px ui-monospace, monospace; }
.p2-ring { position: absolute; left: 50%; top: 50%; width: 46px; height: 46px; transform: translate(-50%, -50%) rotate(-90deg); opacity: 0; transition: opacity .15s; }
.p2-ring.show { opacity: 1; }
.p2-ring circle { fill: none; stroke-width: 3; }
.p2-ring .bg { stroke: rgba(0,0,0,.45); }
.p2-ring .fg { stroke: #e3c98c; stroke-linecap: round; }
.p2-ring.fast .fg { stroke: #e0703f; }
.p2-toasts { position: absolute; right: 22px; bottom: 90px; display: grid; gap: 6px; justify-items: end; }
.p2-toast { background: rgba(14,12,10,.72); border-left: 3px solid #e3c98c; padding: 7px 12px; font-size: 12px; letter-spacing: .05em; animation: p2toast 3.2s ease forwards; }
.p2-toast.danger { border-color: #e0703f; color: #ffd9c4; font-weight: 600; }
@keyframes p2toast { 0% { opacity: 0; transform: translateX(14px); } 8%, 80% { opacity: 1; transform: none; } 100% { opacity: 0; } }
.p2-blood { position: absolute; inset: 0; background: radial-gradient(ellipse at center, transparent 45%, rgba(120,8,4,.75) 100%); opacity: 0; transition: opacity .5s; }
.p2-dead { position: fixed; inset: 0; z-index: 30; display: grid; place-content: center; gap: 14px; text-align: center; background: rgba(40,3,2,.72);
  opacity: 0; pointer-events: none; transition: opacity 1.2s; font-family: "Segoe UI", system-ui, sans-serif; color: #e9e1d2; cursor: pointer; }
.p2-dead.show { opacity: 1; pointer-events: auto; }
.p2-dead h2 { margin: 0; font-size: 34px; letter-spacing: .35em; text-transform: uppercase; }
.p2-dead p { margin: 0; color: rgba(233,225,210,.65); letter-spacing: .2em; font-size: 12px; text-transform: uppercase; }
`;

const ICONS = {
  food: '<svg viewBox="0 0 16 16"><rect x="3" y="4" width="10" height="10" rx="1.5" fill="none" stroke="currentColor" stroke-width="1.5"/><path d="M3 7h10" stroke="currentColor" stroke-width="1.2"/><ellipse cx="8" cy="4" rx="5" ry="1.4" fill="none" stroke="currentColor" stroke-width="1.2"/></svg>',
  meds: '<svg viewBox="0 0 16 16"><rect x="2" y="2" width="12" height="12" rx="2" fill="none" stroke="currentColor" stroke-width="1.5"/><path d="M8 5v6M5 8h6" stroke="currentColor" stroke-width="2"/></svg>',
  materials: '<svg viewBox="0 0 16 16"><path d="M2 12l6-8 6 8z" fill="none" stroke="currentColor" stroke-width="1.5"/><path d="M5 12V9h6v3" fill="none" stroke="currentColor" stroke-width="1.2"/></svg>',
};

export class HUD {
  constructor(game, controller) {
    this.game = game; this.controller = controller;
    const style = document.createElement('style'); style.textContent = CSS; document.head.appendChild(style);
    const old = document.getElementById('stamina'); if (old) old.style.display = 'none'; // Phase 1 bar replaced

    const root = document.createElement('div'); root.id = 'p2hud'; root.className = 'hidden';
    root.innerHTML = `
      <div class="p2-blood"></div>
      <div class="p2-res">
        <div title="Food">${ICONS.food}FOOD <b data-r="food">0</b></div>
        <div title="Meds">${ICONS.meds}MEDS <b data-r="meds">0</b></div>
        <div title="Materials">${ICONS.materials}MATS <b data-r="materials">0</b></div>
      </div>
      <div class="p2-vitals">
        <div class="p2-row p2-health"><span>Health</span><div class="p2-track"><div class="p2-fill"></div></div><b>100</b></div>
        <div class="p2-row p2-stam"><span>Stamina</span><div class="p2-track"><div class="p2-fill"></div></div><b>100</b></div>
      </div>
      <div class="p2-noise"><i style="height:4px"></i><i style="height:7px"></i><i style="height:10px"></i><i style="height:13px"></i><i style="height:16px"></i><span>noise</span></div>
      <svg class="p2-ring" viewBox="0 0 46 46"><circle class="bg" cx="23" cy="23" r="19"/><circle class="fg" cx="23" cy="23" r="19" stroke-dasharray="119.4" stroke-dashoffset="119.4"/></svg>
      <div class="p2-prompt"><div class="main"></div><div class="sub"></div></div>
      <div class="p2-toasts"></div>`;
    document.body.appendChild(root);
    this.root = root;
    this.el = {
      blood: root.querySelector('.p2-blood'),
      hp: root.querySelector('.p2-health'), hpFill: root.querySelector('.p2-health .p2-fill'), hpNum: root.querySelector('.p2-health b'),
      st: root.querySelector('.p2-stam'), stFill: root.querySelector('.p2-stam .p2-fill'), stNum: root.querySelector('.p2-stam b'),
      noise: root.querySelector('.p2-noise'), noiseBars: [...root.querySelectorAll('.p2-noise i')], noiseLabel: root.querySelector('.p2-noise span'),
      ring: root.querySelector('.p2-ring'), ringFg: root.querySelector('.p2-ring .fg'),
      prompt: root.querySelector('.p2-prompt'), promptMain: root.querySelector('.p2-prompt .main'), promptSub: root.querySelector('.p2-prompt .sub'),
      toasts: root.querySelector('.p2-toasts'),
    };

    this.dead = document.createElement('div'); this.dead.className = 'p2-dead';
    this.dead.innerHTML = '<h2>You were bitten</h2><p>Click to try again</p>';
    document.body.appendChild(this.dead);

    // extend the Phase 1 controls list
    const keys = document.querySelector('#overlay .keys');
    if (keys) keys.insertAdjacentHTML('beforeend', `
      <span><kbd>LMB</kbd></span><span>Swing crowbar (uses stamina)</span>
      <span><kbd>E</kbd> hold</span><span>Search crate quietly (4 s)</span>
      <span><kbd>Shift</kbd>+<kbd>E</kbd></span><span>Fast search (1.5 s, may crash loudly)</span>
      <span><kbd>H</kbd></span><span>Use meds (+35 health)</span>`);

    game.addEventListener('resources', (e) => {
      const { type, n } = e.detail;
      const b = root.querySelector(`b[data-r="${type}"]`);
      if (b) { b.textContent = game.resources[type]; if (n > 0) { b.classList.add('bump'); setTimeout(() => b.classList.remove('bump'), 600); } }
    });
    game.addEventListener('damaged', () => { this._blood = 1; });
    this._blood = 0;
  }

  setVisible(v) { this.root.classList.toggle('hidden', !v); }
  showDeath(v) { this.dead.classList.toggle('show', v); }

  prompt(main, sub = '') {
    if (!main) { this.el.prompt.classList.remove('show'); return; }
    if (this.el.promptMain.innerHTML !== main) this.el.promptMain.innerHTML = main;
    if (this.el.promptSub.innerHTML !== sub) this.el.promptSub.innerHTML = sub;
    this.el.prompt.classList.add('show');
  }

  progress(frac, fast = false) {
    const show = frac > 0;
    this.el.ring.classList.toggle('show', show);
    this.el.ring.classList.toggle('fast', fast);
    this.el.ringFg.setAttribute('stroke-dashoffset', String(119.4 * (1 - Math.min(1, frac))));
  }

  toast(text, danger = false) {
    const t = document.createElement('div'); t.className = 'p2-toast' + (danger ? ' danger' : ''); t.textContent = text;
    this.el.toasts.appendChild(t); setTimeout(() => t.remove(), 3300);
    while (this.el.toasts.children.length > 5) this.el.toasts.firstChild.remove();
  }

  update(dt) {
    const g = this.game, c = this.controller;
    const hp = g.health / g.maxHealth;
    this.el.hpFill.style.transform = `scaleX(${hp})`; this.el.hpNum.textContent = Math.ceil(g.health);
    this.el.hp.classList.toggle('low', hp < 0.3);
    const st = c.staminaFraction;
    this.el.stFill.style.transform = `scaleX(${st})`; this.el.stNum.textContent = Math.round(c.stamina);
    this.el.st.classList.toggle('exhausted', c.exhausted);

    // noise meter: 5 bars, only visible while there is noise
    const n = g.noise;
    this.el.noise.style.opacity = n > 0.04 ? Math.min(1, n * 2.2).toFixed(2) : '0';
    const lit = Math.ceil(n * 5);
    this.el.noiseBars.forEach((b, i) => b.classList.toggle('on', i < lit));
    this.el.noise.classList.toggle('loud', n > 0.7);
    this.el.noiseLabel.textContent = g.noiseSource === 'crash' ? 'crash!' : 'noise';

    this._blood = Math.max(0, this._blood - dt * 1.4);
    const lowHp = hp < 0.3 ? 0.25 + 0.15 * Math.sin(performance.now() / 260) : 0;
    this.el.blood.style.opacity = Math.max(this._blood, lowHp).toFixed(3);
  }
}
