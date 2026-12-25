// MainMenu.js – the only script index.html runs on page open.
// Pure HTML/CSS: no WebGL, no Three.js, no .glb fetches until the player presses Continue / New Game.
// On start it stores the chosen options on window.__GAME_OPTS and dynamically imports main.js.
import { SaveSystem } from './SaveSystem.js';
import { showGuide } from './GuideModal.js';   // Phase 8
import { loadSettings as loadShared, saveSettings as saveShared, isTouchDevice, clampRenderDistance, RENDER_MIN, RENDER_MAX } from './Settings.js';

function tierForScale(scale) {
  const s = Math.max(0, Math.min(100, Number(scale) || 0));
  if (s <= 20) return 'ultralow';
  if (s <= 45) return 'low';
  if (s <= 75) return 'medium';
  return 'high';
}

function tierLabel(tier) {
  return { ultralow: 'Ultra Low', low: 'Low', medium: 'Medium', high: 'High' }[tier] ?? 'Low';
}

/**
 * What "Auto" controls resolve to. v1.5.7: a desktop OS (Windows / Macintosh / Linux user agent) means
 * Keyboard & mouse even when the laptop has a touchscreen (isTouchDevice checks isDesktopOS first).
 * Phones, tablets and iPadOS still detect touch; picking "Touch" by hand always wins.
 */
export function detectTouch() { return isTouchDevice(); }

function loadSettings() {
  const s = loadShared();
  s.quality = tierForScale(s.qualityScale);
  s.controls = s.controls || 'auto';
  s.renderDistance = clampRenderDistance(s.renderDistance);
  return s;
}

function saveSettings(s) {
  saveShared({
    qualityScale: s.qualityScale,
    quality: s.quality,
    controls: s.controls,
    renderDistance: clampRenderDistance(s.renderDistance),
  });
}

const QUALITY_INFO = {
  ultralow: '256 px textures · strips heavy PBR maps · no shadows or reflections · short draw distance. Prevents mobile crashes.',
  low: '512 px textures · 512 px shadows · close fog & short draw distance · no post-processing. Light mobile mode.',
  medium: 'Balanced resolution & draw distance · 1024 px shadows · half-res bloom, film grain & lens effects.',
  high: 'Full 1024 px PBR detail & reflections · 2048 px soft shadows · full draw distance · ambient occlusion & bloom.',
};

// v2.7.3: the version on the title screen (bump with the ?v= cache key in index.html)
export const GAME_VERSION = 'v3.0.9';

const CSS = `
#mainmenu .ver { margin: -6px 0 14px; font: 600 11px "Segoe UI", system-ui, sans-serif; letter-spacing: .3em; color: rgba(233,225,210,.45); }
#mainmenu { position: fixed; inset: 0; z-index: 40; overflow: hidden; color: #e9e1d2; font-family: "Segoe UI", system-ui, -apple-system, Roboto, sans-serif;
  background: radial-gradient(ellipse at 50% 120%, #3a2a1e 0%, #15110e 45%, #070605 100%); display: grid; place-items: center; }
#mainmenu .fog { position: absolute; inset: -20%; pointer-events: none; opacity: .5;
  background: radial-gradient(ellipse at 20% 70%, rgba(160,140,120,.25), transparent 45%), radial-gradient(ellipse at 80% 60%, rgba(120,110,100,.22), transparent 50%),
              radial-gradient(ellipse at 50% 90%, rgba(190,150,110,.25), transparent 55%);
  animation: mmfog 28s ease-in-out infinite alternate; filter: blur(8px); }
#mainmenu .fog.b { animation-duration: 41s; animation-direction: alternate-reverse; opacity: .35; transform: scale(1.3); }
@keyframes mmfog { from { transform: translate3d(-6%, 2%, 0) scale(1.1); } to { transform: translate3d(6%, -3%, 0) scale(1.25); } }
#mainmenu .grain { position: absolute; inset: 0; pointer-events: none; opacity: .08; mix-blend-mode: overlay;
  background-image: url("data:image/svg+xml;utf8,<svg xmlns='http://www.w3.org/2000/svg' width='160' height='160'><filter id='n'><feTurbulence type='fractalNoise' baseFrequency='.9' numOctaves='2'/></filter><rect width='100%' height='100%' filter='url(%23n)'/></svg>"); }
#mainmenu .vignette { position: absolute; inset: 0; pointer-events: none; background: radial-gradient(ellipse at center, transparent 40%, rgba(0,0,0,.85) 100%); }
#mainmenu .wrap { position: relative; width: min(560px, 92vw); max-height: 96vh; overflow: auto; display: grid; gap: 20px; padding: 10px; }
#mainmenu h1 { margin: 0; font-size: clamp(36px, 8vw, 74px); font-weight: 900; letter-spacing: .3em; text-transform: uppercase; text-align: center;
  text-shadow: 0 0 40px rgba(201,162,92,.25), 0 3px 0 #000; animation: mmflicker 7s infinite; }
@keyframes mmflicker { 0%, 93%, 100% { opacity: 1; } 94% { opacity: .55; } 95% { opacity: 1; } 97% { opacity: .7; } }
#mainmenu .tag { text-align: center; font-size: 11px; letter-spacing: .45em; color: rgba(233,225,210,.55); text-transform: uppercase; margin-top: -10px; }
#mainmenu .btns { display: grid; gap: 10px; }
#mainmenu button.big { cursor: pointer; padding: 15px 18px; font: 700 14px "Segoe UI", system-ui, sans-serif; letter-spacing: .3em; text-transform: uppercase; text-align: left;
  color: #e9e1d2; background: rgba(233,225,210,.05); border: 1px solid rgba(233,225,210,.18); border-left: 3px solid #c9a25c; transition: background .15s, padding .15s; }
#mainmenu button.big:hover, #mainmenu button.big:focus-visible { background: rgba(201,162,92,.18); padding-left: 24px; outline: none; }
#mainmenu .seedrow input { width: 100%; box-sizing: border-box; padding: 12px 14px; margin: 2px 0 6px; font: 600 14px "Segoe UI", system-ui, sans-serif; letter-spacing: .2em; color: #e9e1d2; background: rgba(0,0,0,.35); border: 1px solid rgba(201,162,92,.45); border-radius: 6px; }
#mainmenu button.big small { display: block; margin-top: 4px; font-weight: 500; font-size: 11px; letter-spacing: .12em; text-transform: none; color: rgba(233,225,210,.6); }
#mainmenu button.big.warn { border-left-color: #c8432f; }
#mainmenu button.big.guide { border-left-color: rgba(233,225,210,.45); }
#mainmenu .group { display: grid; gap: 8px; }
#mainmenu .label-row { display: flex; justify-content: space-between; align-items: baseline; }
#mainmenu .label { font-size: 10px; letter-spacing: .35em; text-transform: uppercase; color: #c9a25c; }
#mainmenu .qval { font: 700 11px ui-monospace, monospace; letter-spacing: .14em; text-transform: uppercase; color: #fff; }
#mainmenu .slider-box { display: grid; gap: 6px; padding: 10px 12px; background: rgba(233,225,210,.04); border: 1px solid rgba(233,225,210,.18); }
#mainmenu input[type="range"] { -webkit-appearance: none; appearance: none; width: 100%; height: 6px; background: rgba(233,225,210,.18); outline: none; cursor: pointer; border-radius: 3px; }
#mainmenu input[type="range"]::-webkit-slider-thumb { -webkit-appearance: none; appearance: none; width: 20px; height: 20px; border-radius: 50%; background: #c9a25c; border: 2px solid #15110e; box-shadow: 0 0 8px rgba(0,0,0,.7); cursor: pointer; }
#mainmenu input[type="range"]::-moz-range-thumb { width: 20px; height: 20px; border-radius: 50%; background: #c9a25c; border: 2px solid #15110e; box-shadow: 0 0 8px rgba(0,0,0,.7); cursor: pointer; }
#mainmenu .ticks { display: flex; justify-content: space-between; gap: 4px; }
#mainmenu .ticks button { cursor: pointer; background: none; border: 0; padding: 2px 4px; font: 600 10px "Segoe UI", system-ui, sans-serif; letter-spacing: .12em; text-transform: uppercase; color: rgba(233,225,210,.55); }
#mainmenu .ticks button.on { color: #c9a25c; }
#mainmenu .seg { display: grid; grid-auto-flow: column; grid-auto-columns: 1fr; border: 1px solid rgba(233,225,210,.18); }
#mainmenu .seg button { cursor: pointer; padding: 10px 6px; background: transparent; color: rgba(233,225,210,.7); border: 0; border-right: 1px solid rgba(233,225,210,.12);
  font: 600 11px "Segoe UI", system-ui, sans-serif; letter-spacing: .2em; text-transform: uppercase; }
#mainmenu .seg button:last-child { border-right: 0; }
#mainmenu .seg button.on { background: rgba(201,162,92,.22); color: #fff; }
#mainmenu .hint { font-size: 11px; color: rgba(233,225,210,.55); line-height: 1.5; min-height: 2.6em; }
@media (max-height: 560px) {   /* phones in landscape: two columns, smaller title */
  #mainmenu .wrap { width: min(900px, 94vw); grid-template-columns: 1fr 1fr; gap: 10px 28px; align-items: start; }
  #mainmenu h1 { font-size: 34px; letter-spacing: .25em; grid-column: 1 / -1; }
  #mainmenu .tag { grid-column: 1 / -1; margin-top: -4px; }
  #mainmenu .btns { grid-row: span 2; }
  #mainmenu .foot { grid-column: 1 / -1; }
  #mainmenu button.big { padding: 11px 14px; }
  #mainmenu .hint { min-height: 0; }
}
#mainmenu .foot { font-size: 10px; letter-spacing: .2em; text-transform: uppercase; color: rgba(233,225,210,.35); text-align: center; }
`;

function ago(ms) {
  if (!ms) return '';
  const m = Math.round((Date.now() - ms) / 60000);
  if (m < 1) return 'just now'; if (m < 60) return `${m} min ago`;
  const h = Math.round(m / 60); return h < 48 ? `${h} h ago` : `${Math.round(h / 24)} days ago`;
}

function build() {
  const style = document.createElement('style'); style.textContent = CSS; document.head.appendChild(style);
  const settings = loadSettings();
  const touchDetected = detectTouch();
  const el = document.createElement('div'); el.id = 'mainmenu';
  document.body.appendChild(el);

  const render = () => {
    const peek = SaveSystem.peek();
    const scale = settings.qualityScale;
    const tier = tierForScale(scale);

    el.innerHTML = `
      <div class="fog"></div><div class="fog b"></div><div class="grain"></div><div class="vignette"></div>
      <div class="wrap">
        <h1>Dead Roads</h1>
        <div class="tag">Route 9 · after the fall</div>
        <div class="ver">${GAME_VERSION}</div>
        <div class="btns">
          ${peek ? `<button class="big" data-act="continue">Continue<small>${peek.name ?? 'Survivor'} · Day ${peek.day} · ${peek.alive} alive · saved ${ago(peek.savedAt)}${peek.seed !== null && peek.seed !== undefined ? ` · Random world #${peek.seed}` : ''}</small></button>` : ''}
          <button class="big ${peek ? 'warn' : ''}" data-act="new">New Game<small>${peek ? 'Starts a fresh community — your current save will be overwritten' : 'Three survivors, one safehouse, a long night ahead'}</small></button>
          <button class="big guide" data-act="guide">Controls &amp; survival guide<small>Searching, noise, rucksacks, permadeath, Plague Hearts</small></button>
        </div>
        <div class="group">
          <div class="label-row">
            <div class="label">Graphics quality</div>
            <div class="qval" id="mm-qval">${tierLabel(tier)} · ${scale}%</div>
          </div>
          <div class="slider-box">
            <input type="range" id="mm-qslider" min="0" max="100" step="5" value="${scale}" aria-label="Graphics quality">
            <div class="ticks">
              <button type="button" data-snap="15" class="${tier === 'ultralow' ? 'on' : ''}">Ultra Low</button>
              <button type="button" data-snap="35" class="${tier === 'low' ? 'on' : ''}">Low</button>
              <button type="button" data-snap="60" class="${tier === 'medium' ? 'on' : ''}">Medium</button>
              <button type="button" data-snap="100" class="${tier === 'high' ? 'on' : ''}">High</button>
            </div>
          </div>
          <div class="hint" id="mm-qhint">${QUALITY_INFO[tier]}</div>
        </div>
        <div class="group">
          <div class="label-row">
            <div class="label">Render distance</div>
            <div class="qval" id="mm-rdval">${settings.renderDistance}m</div>
          </div>
          <div class="slider-box">
            <input type="range" id="mm-rd" min="${RENDER_MIN}" max="${RENDER_MAX}" step="10" value="${settings.renderDistance}" aria-label="Render distance">
          </div>
          <div class="hint">How far buildings stay solid before they dissolve into fog. Phones default to 110 m; drop it if the tab reloads.</div>
        </div>
        <div class="group"><div class="label">Controls</div>
          <div class="seg" data-seg="controls">${[['auto', `Auto (${touchDetected ? 'touch' : 'keyboard'})`], ['desktop', 'Keyboard & mouse'], ['touch', 'Touch']].map(([v, t]) => `<button data-v="${v}" class="${settings.controls === v ? 'on' : ''}">${t}</button>`).join('')}</div>
          <div class="hint">${touchDetected ? 'Touch screen detected. Play in landscape.' : 'Keyboard & mouse detected. Choose Touch to test the mobile layout.'}</div></div>
        <div class="foot">Headphones recommended</div>
      </div>`;

    const slider = el.querySelector('#mm-qslider');
    const qval = el.querySelector('#mm-qval');
    const qhint = el.querySelector('#mm-qhint');
    const syncSliderUI = (val) => {
      const s = Math.max(0, Math.min(100, Number(val) || 0));
      const t = tierForScale(s);
      settings.qualityScale = s;
      settings.quality = t;
      saveSettings(settings);
      if (qval) qval.textContent = `${tierLabel(t)} · ${s}%`;
      if (qhint) qhint.textContent = QUALITY_INFO[t];
      el.querySelectorAll('[data-snap]').forEach((btn) => {
        btn.classList.toggle('on', tierForScale(btn.dataset.snap) === t);
      });
    };

    slider?.addEventListener('input', (e) => syncSliderUI(e.target.value));
    el.querySelectorAll('[data-snap]').forEach((btn) => btn.addEventListener('click', () => {
      if (slider) slider.value = btn.dataset.snap;
      syncSliderUI(btn.dataset.snap);
    }));
    const rd = el.querySelector('#mm-rd');
    const rdval = el.querySelector('#mm-rdval');
    rd?.addEventListener('input', (e) => {
      const v = clampRenderDistance(e.target.value);
      settings.renderDistance = v;
      saveSettings(settings);
      if (rdval) rdval.textContent = `${v}m`;
    });

    el.querySelectorAll('[data-seg] button').forEach((b) => b.addEventListener('click', () => {
      settings[b.parentElement.dataset.seg] = b.dataset.v; saveSettings(settings); render();
    }));
    el.querySelector('[data-act="continue"]')?.addEventListener('click', () => start(true));
    el.querySelector('[data-act="guide"]').addEventListener('click', () => showGuide({ touch: settings.controls === 'touch' || (settings.controls === 'auto' && touchDetected) }));
    const nb = el.querySelector('[data-act="new"]');
    nb.addEventListener('click', () => {
      if (peek && !nb.dataset.confirm) { nb.dataset.confirm = '1'; nb.innerHTML = 'Are you sure?<small>Tap again to abandon your community and start over</small>'; return; }
      chooseWorld();
    });
  };

  // v2.7: which world – the hand-built Classic county, or a Random world built from a seed (blank = a new random one).
  // The seed is handed to main.js in __GAME_OPTS; WorldSeed.js reads it before the world is built, and every save keeps it.
  const chooseWorld = () => {
    const box = el.querySelector('.btns');
    box.innerHTML = `
      <button class="big" data-act="classic">Classic county<small>The hand-built county, its towns and downtown – the world you know</small></button>
      <button class="big" data-act="random">Random world<small>A new city, power station, roads and grid placed by a seed – the same seed always builds the same world</small></button>
      <div class="seedrow"><input id="mm-seed" inputmode="numeric" pattern="[0-9]*" maxlength="6" placeholder="Seed (blank = random)" aria-label="World seed"></div>
      <button class="big guide" data-act="back">Back</button>`;
    box.querySelector('[data-act="classic"]').addEventListener('click', () => start(false, null));
    box.querySelector('[data-act="random"]').addEventListener('click', () => {
      const v = String(box.querySelector('#mm-seed').value || '').replace(/[^0-9]/g, '');
      start(false, v ? Number(v) % 1000000 : 1 + Math.floor(Math.random() * 999999));
    });
    box.querySelector('[data-act="back"]').addEventListener('click', () => render());
  };

  const start = async (continueSave, seed = null) => {
    const touch = settings.controls === 'touch' || (settings.controls === 'auto' && touchDetected);
    if (!continueSave) SaveSystem.clear();
    window.__GAME_OPTS = {
      quality: tierForScale(settings.qualityScale),
      qualityScale: settings.qualityScale,
      renderDistance: clampRenderDistance(settings.renderDistance),
      touch,
      continueSave,
      ...(continueSave ? {} : { seed }),   // v2.7: null = Classic, a number = that Random world (a continued save brings its own)
    };
    if (touch) {   // fullscreen + landscape where the browser allows it (needs this user gesture)
      try { await document.documentElement.requestFullscreen?.({ navigationUI: 'hide' }); } catch { /* ignore */ }
      try { await screen.orientation?.lock?.('landscape'); } catch { /* ignore */ }
    }
    el.remove();
    const loading = document.getElementById('loading');
    loading?.classList.remove('hidden');
    const status = document.getElementById('load-status'); if (status) status.textContent = 'Loading world…';
    try {
      await import('./main.js');   // the engine, renderer and world are created only now
    } catch (e) {
      console.error(e);
      if (status) { status.style.color = '#e08a6a'; status.textContent = `Error: ${e.message}`; }
    }
  };

  render();
}

build();