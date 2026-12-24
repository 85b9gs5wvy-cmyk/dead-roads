// AudioDirector.js – 100 % procedural Web Audio: no sound files.
//   • ambient horror bed: wind, low drone, distant metallic groans, wood creaks (denser at night)
//   • positional (HRTF) zombie footsteps, moans, snarls and sleeper breathing – louder as they close in
//   • jump-scare stinger (dissonant cluster + screech + sub hit) and low-health heartbeat
//   • small SFX: swing, flesh hit, metal clang, crash, flashlight click, rucksack, UI
import * as THREE from 'three';

const rand = (a, b) => a + Math.random() * (b - a);

// v1.1: optional real samples. Drop files named like these into ./audio/ (mp3 or ogg) and they replace the
// procedural version automatically – no code changes. An optional ./audio/index.json (["gunshot.mp3", …]) skips probing.
export const SAMPLE_NAMES = ['gunshot', 'gunshot_far', 'shotgun', 'pump', 'reload', 'dry_fire', 'shell_in', 'swing', 'hit_flesh', 'clang', 'crash',
  'thud', 'zombie_moan', 'zombie_snarl', 'zombie_attack', 'sprinter_shriek', 'screamer', 'zombie_death', 'heart_shriek', 'thunder', 'rain_loop',
  'wind_loop', 'engine_loop', 'tire_screech', 'molotov', 'fire_loop', 'firecracker', 'radio', 'stinger', 'siren',
  'door_open', 'door_close', 'door_bang', 'door_break',   // v1.2
  'elevator_hum', 'elevator_ding', 'breaker',              // v1.4
  'ricochet'];                                             // v1.5 (the cruiser siren uses 'siren')

export class AudioDirector {
  constructor() {
    this.ctx = null;
    this.night = 0;           // 0..1 from the day/night cycle
    this.voices = new Map();  // zombie -> { panner, stepT, vocalT, lastState }
    this.volume = 0.9;
    this.vol = { master: 0.9, sfx: 1, ambience: 1 };   // Phase 8: Settings menu
    this.samples = new Map();                          // v1.1: name -> AudioBuffer (real recordings, optional)
    this.sampleBase = './audio/';
    this._fwd = new THREE.Vector3(); this._up = new THREE.Vector3();
  }

  /** Must be called from a user gesture (click / key). Safe to call repeatedly. */
  start(ctxOverride = null) {
    if (this.ctx) { if (this.ctx.state !== 'running' && !this._held) this.ctx.resume(); return; }
    const AC = window.AudioContext || window.webkitAudioContext;
    if (!AC && !ctxOverride) return;
    const ctx = this.ctx = ctxOverride ?? new AC();
    this.master = ctx.createGain(); this.master.gain.value = this.volume;
    const comp = ctx.createDynamicsCompressor();
    comp.threshold.value = -16; comp.knee.value = 10; comp.ratio.value = 5; comp.attack.value = 0.004; comp.release.value = 0.25;
    this.master.connect(comp).connect(ctx.destination);

    this.reverb = ctx.createConvolver(); this.reverb.buffer = this.#impulse(3.2, 2.6);
    this.wet = ctx.createGain(); this.wet.gain.value = 0.55;
    this.reverb.connect(this.wet).connect(this.master);

    // v1.2: everything "outdoors" (wind, rain, city bed, thunder) runs through a filter that closes when you go inside
    this.outdoor = ctx.createBiquadFilter(); this.outdoor.type = 'lowpass'; this.outdoor.frequency.value = 20000; this.outdoor.Q.value = 0.4;
    this.outdoorGain = ctx.createGain(); this.outdoorGain.gain.value = 1;
    this.outdoor.connect(this.outdoorGain).connect(this.master);
    const outWet = ctx.createGain(); outWet.gain.value = 0.5; this.outdoorGain.connect(outWet).connect(this.reverb);
    this.ambBus = ctx.createGain(); this.ambBus.gain.value = 0.9; this.ambBus.connect(this.outdoor);
    this.sfxBus = this.#bus(1.0, 0.25);
    this.zBus = this.#bus(1.0, 0.35);
    // v1.1: urban street echo – two slap-back taps off the building fronts, darkened, feeding the reverb
    this.street = ctx.createGain(); this.street.gain.value = 1;
    for (const [d, fb, g] of [[0.11, 0.3, 0.55], [0.23, 0.22, 0.4]]) {
      const dl = ctx.createDelay(1); dl.delayTime.value = d;
      const lp = ctx.createBiquadFilter(); lp.type = 'lowpass'; lp.frequency.value = 2200;
      const f = ctx.createGain(); f.gain.value = fb; const out = ctx.createGain(); out.gain.value = g;
      this.street.connect(dl).connect(lp); lp.connect(f).connect(dl); lp.connect(out); out.connect(this.sfxBus); out.connect(this.reverb);
    }
    this.setVolumes(this.vol);
    if (!ctxOverride) setTimeout(() => this.#loadSamples(), 2500);   // after the world is up – never blocks the start

    this.white = this.#noise(2, 'white');
    this.brown = this.#noise(6, 'brown');
    this.#ambience();
    this._nextGroan = ctx.currentTime + rand(4, 9);
    this._nextCreak = ctx.currentTime + rand(6, 14);
    this._nextHowl = ctx.currentTime + rand(15, 30);
    this._beatT = 0; this._lastSting = -10;
  }

  get ready() { return !!this.ctx && this.ctx.state === 'running'; }

  // ---- Phase 8: settings + pausing -----------------------------------------------------
  /** master / sfx (weapons, impacts, zombies) / ambience (wind, drones, rain, distant horror), each 0..1 */
  setVolumes({ master = this.vol.master, sfx = this.vol.sfx, ambience = this.vol.ambience } = {}) {
    this.vol = { master, sfx, ambience };
    if (!this.ctx) return;
    const t = this.ctx.currentTime, set = (g, v) => g && g.gain.setTargetAtTime(v, t, 0.05);
    set(this.master, master); set(this.sfxBus, 1.0 * sfx); set(this.zBus, 1.0 * sfx); set(this.ambBus, 0.9 * ambience);
  }
  /** freeze all sound (pause menu, tab hidden, phone locked) */
  suspend() { if (this.ctx && this.ctx.state === 'running') { this._held = true; this.ctx.suspend().catch(() => {}); } }
  resume() { if (this.ctx && this.ctx.state !== 'running' && this._held !== 'hidden') { this._held = false; this.ctx.resume().catch(() => {}); } }
  /** tab hidden / visible: always wins over the pause menu */
  setHidden(hidden, { stayPaused = false } = {}) {
    if (!this.ctx) return;
    if (hidden) { if (this._held !== 'hidden') this._wasRunning = this.ctx.state === 'running' || this._held === true; this._held = 'hidden'; this.ctx.suspend().catch(() => {}); }
    else { this._held = stayPaused; if (this._wasRunning && !stayPaused) this.ctx.resume().catch(() => {}); }
  }

  // ---- v1.1: hybrid real-sample support ----------------------------------------------------
  async #loadSamples() {
    if (!this.ctx || typeof fetch !== 'function') return;
    let list = null;
    try { const r = await fetch(`${this.sampleBase}index.json`, { cache: 'no-cache' }); if (r.ok) list = await r.json(); } catch { /* no manifest */ }
    const files = Array.isArray(list) ? list : Array.isArray(list?.files) ? list.files : null;
    const load = async (name, url) => {
      try {
        const r = await fetch(url); if (!r.ok) return false;
        const buf = await this.ctx.decodeAudioData(await r.arrayBuffer());
        this.samples.set(name, buf); return true;
      } catch { return false; }
    };
    if (files) { for (const f of files) { const m = String(f).match(/^(.+)\.(mp3|ogg|wav|m4a)$/i); if (m) load(m[1], this.sampleBase + f); } return; }
    // no manifest: quietly probe each known name (HEAD first, so a missing file costs almost nothing)
    for (const name of SAMPLE_NAMES) {
      for (const ext of ['mp3', 'ogg']) {
        const url = `${this.sampleBase}${name}.${ext}`;
        try { const h = await fetch(url, { method: 'HEAD' }); if (h.ok && await load(name, url)) break; } catch { /* offline / blocked */ }
      }
    }
  }

  /** play a real sample if one was found; returns the source (or null → caller falls back to synthesis) */
  #sample(name, { dest = this.sfxBus, gain = 1, rate = 1, loop = false, when = 0 } = {}) {
    const buf = this.samples.get(name); if (!buf || !this.ready) return null;
    const ctx = this.ctx, s = ctx.createBufferSource(); s.buffer = buf; s.loop = loop;
    s.playbackRate.value = rate * (loop ? 1 : 0.96 + Math.random() * 0.08);
    const g = ctx.createGain(); g.gain.value = gain; s.connect(g).connect(dest); s.start(ctx.currentTime + when);
    s._gain = g; return s;
  }
  hasSample(name) { return this.samples.has(name); }

  // -----------------------------------------------------------------------------------
  // per-frame: listener, ambience scheduling, zombie voices, heartbeat
  update(dt, camera, { zombies = [], healthFrac = 1, dead = false } = {}) {
    if (!this.ready) return;
    const ctx = this.ctx, t = ctx.currentTime, L = ctx.listener;
    camera.getWorldDirection(this._fwd); this._up.set(0, 1, 0).applyQuaternion(camera.quaternion);
    const p = camera.position;
    if (L.positionX) {
      L.positionX.setTargetAtTime(p.x, t, 0.02); L.positionY.setTargetAtTime(p.y, t, 0.02); L.positionZ.setTargetAtTime(p.z, t, 0.02);
      L.forwardX.setTargetAtTime(this._fwd.x, t, 0.02); L.forwardY.setTargetAtTime(this._fwd.y, t, 0.02); L.forwardZ.setTargetAtTime(this._fwd.z, t, 0.02);
      L.upX.setTargetAtTime(this._up.x, t, 0.02); L.upY.setTargetAtTime(this._up.y, t, 0.02); L.upZ.setTargetAtTime(this._up.z, t, 0.02);
    } else {
      L.setPosition(p.x, p.y, p.z); L.setOrientation(this._fwd.x, this._fwd.y, this._fwd.z, this._up.x, this._up.y, this._up.z);
    }

    // ambience: night makes the drone louder and events more frequent
    this.droneGain.gain.setTargetAtTime(0.025 + 0.06 * this.night, t, 1.5);
    this.windGain.gain.setTargetAtTime(0.10 + 0.05 * this.night, t, 2);
    const C = this.country ?? 0;   // v1.8: 0 in town, 1 out on Route 9 / the farm / the woods
    if (C > 0.01 && !this.countryBed) this.#countryBed();
    if (this.countryBed) {
      const B = this.countryBed;
      B.wind.gain.setTargetAtTime(0.16 * C * (1 + 0.4 * this.night), t, 1.5);
      B.crickets.gain.setTargetAtTime(0.05 * C * Math.max(0, this.night - 0.25) / 0.75, t, 2);
      B.birds = C * (1 - this.night);
      if (t > (this._nextOwl ?? 0)) { if (C > 0.5 && this.night > 0.5) this.#owl(); this._nextOwl = t + rand(18, 40); }
      if (t > (this._nextBird ?? 0)) { if (B.birds > 0.5) this.#bird(); this._nextBird = t + rand(4, 11); }
      if (t > (this._nextCoyote ?? 0)) { if (C > 0.5 && this.night > 0.6) this.#coyote(); this._nextCoyote = t + rand(50, 110); }
    }
    this.droneGain.gain.setTargetAtTime((0.025 + 0.06 * this.night) * (1 - 0.6 * C), t, 1.5);
    const busy = (1 + this.night * 1.5) * (1 - 0.7 * C);   // fewer city groans / sirens out in the fields
    if (busy < 0.4) { this._nextGroan = Math.max(this._nextGroan, t + 5); this._nextSiren = Math.max(this._nextSiren ?? 0, t + 20); }
    if (t > this._nextGroan) { this.#metalGroan(); this._nextGroan = t + rand(9, 22) / busy; }
    if (t > this._nextCreak) { this.#creak(); this._nextCreak = t + rand(8, 20) / busy; }
    if (t > this._nextHowl) { if (this.night > 0.4) this.#distantHowl(); this._nextHowl = t + rand(20, 45); }
    // v1.1 city: a dying siren somewhere across town, rain dripping off fire escapes and awnings
    if (t > (this._nextSiren ?? t + 30)) { this.#distantSiren(); this._nextSiren = t + rand(45, 110); }
    this._nextSiren ??= t + rand(25, 50);
    if (this.rainLevel > 0.25 && t > (this._nextDrip ?? 0)) { this.#drip(); this._nextDrip = t + rand(0.15, 0.9) / this.rainLevel; }

    // zombies
    const seen = new Set();
    for (const z of zombies) {
      const d = p.distanceTo(z.pos);
      if (d > 38 && z.state !== 'Dead') continue;
      seen.add(z);
      let v = this.voices.get(z);
      if (!v) {
        const panner = ctx.createPanner();
        Object.assign(panner, { panningModel: 'HRTF', distanceModel: 'inverse', refDistance: 1.6, maxDistance: 60, rolloffFactor: 1.25 });
        panner.connect(this.zBus);
        v = { panner, stepT: rand(0, 0.5), vocalT: rand(1, 5), lastState: z.state };
        this.voices.set(z, v);
      }
      const y = z.pos.y + 1.55;
      if (v.panner.positionX) { v.panner.positionX.setTargetAtTime(z.pos.x, t, 0.03); v.panner.positionY.setTargetAtTime(y, t, 0.03); v.panner.positionZ.setTargetAtTime(z.pos.z, t, 0.03); }
      else v.panner.setPosition(z.pos.x, y, z.pos.z);

      if (z.state !== v.lastState) {
        if (z.state === 'Dead') this.#gurgle(v.panner);
        else if (z.state === 'Attack') this.#vocal(v.panner, 'shriek');
        else if (z.state === 'Scream') this.#scream(v.panner);                                   // Phase 4
        else if (z.state === 'Chase' && z.type === 'sprinter' && v.lastState !== 'Attack') this.#screech(v.panner);
        else if (z.state === 'Chase' && v.lastState !== 'Attack') this.#vocal(v.panner, 'snarl');
        v.lastState = z.state;
      }
      if (z.state === 'Dead') continue;
      // footsteps
      if (z.speed > 0.2) {
        v.stepT -= dt;
        if (v.stepT <= 0) {
          if (z.cfg?.crawl) { this.#drag(v.panner); v.stepT = rand(0.7, 1.0); }   // v3.0.3: a body hauled over the ground
          else { this.#step(v.panner, z.speed > 2); v.stepT = z.speed > 2 ? rand(0.27, 0.34) : rand(0.55, 0.75); }
        }
      }
      if (z.state === 'Feed' && z.feeding) { v.chewT = (v.chewT ?? rand(0, 1)) - dt; if (v.chewT <= 0) { this.#chew(v.panner); v.chewT = rand(0.9, 2.4); } v.vocalT = Math.max(v.vocalT, 2); continue; }   // v3.0.3: wet tearing, no moans
      // vocals by state
      v.vocalT -= dt;
      if (v.vocalT <= 0) {
        if (z.state === 'Scream') { v.vocalT = 1; }
        else if (z.state === 'Chase') { this.#vocal(v.panner, z.type === 'sprinter' ? 'shriek' : 'snarl'); v.vocalT = z.type === 'sprinter' ? rand(0.8, 1.6) : rand(1.3, 2.6); }
        else if (z.state === 'Investigate') { this.#vocal(v.panner, 'moan'); v.vocalT = rand(3, 6); }
        else if (z.state === 'Sleep') { this.#breath(v.panner); v.vocalT = rand(4, 8); }
        else if (z.cfg?.burst && Math.random() < 0.5) { this.#bubble(v.panner); v.vocalT = rand(3, 7); }   // v3.0.3: the bloater gurgles
        else { this.#vocal(v.panner, 'moan', 0.55); v.vocalT = rand(6, 14); }
      }
    }
    for (const [z, v] of this.voices) if (!seen.has(z)) { v.panner.disconnect(); this.voices.delete(z); }

    // heartbeat under 35 % health
    if (!dead && healthFrac < 0.35) {
      const k = 1 - healthFrac / 0.35;
      this._beatT -= dt;
      if (this._beatT <= 0) { this.#heartbeat(0.35 + 0.65 * k); this._beatT = 60 / (68 + 62 * k); }
    } else this._beatT = 0;
  }

  // -----------------------------------------------------------------------------------
  // public one-shots
  stinger() {
    if (!this.ready) return;
    const ctx = this.ctx, t = ctx.currentTime;
    if (t - this._lastSting < 2) return;
    this._lastSting = t;
    const out = ctx.createGain(); out.gain.value = 1; out.connect(this.sfxBus);
    // dissonant brass-like cluster through a closing filter
    const lp = ctx.createBiquadFilter(); lp.type = 'lowpass'; lp.frequency.setValueAtTime(7000, t); lp.frequency.exponentialRampToValueAtTime(900, t + 1.4);
    const cg = ctx.createGain(); this.#env(cg.gain, t, 0.008, 0.16, 1.7);
    lp.connect(cg).connect(out);
    for (const f of [233.1, 246.9, 349.2, 370.0, 493.9, 523.3, 740.0]) {
      const o = ctx.createOscillator(); o.type = 'sawtooth'; o.frequency.value = f * rand(0.995, 1.005);
      o.connect(lp); o.start(t); o.stop(t + 1.8);
    }
    // screech: rising saw with fast vibrato, distorted
    const s = ctx.createOscillator(); s.type = 'sawtooth';
    s.frequency.setValueAtTime(1300, t); s.frequency.exponentialRampToValueAtTime(3300, t + 0.22); s.frequency.exponentialRampToValueAtTime(1700, t + 0.95);
    const vib = ctx.createOscillator(); vib.frequency.value = 31; const vd = ctx.createGain(); vd.gain.value = 140; vib.connect(vd).connect(s.frequency);
    const hp = ctx.createBiquadFilter(); hp.type = 'highpass'; hp.frequency.value = 900;
    const sg = ctx.createGain(); this.#env(sg.gain, t, 0.01, 0.12, 1.0);
    s.connect(this.#shaper(40)).connect(hp).connect(sg).connect(out);
    s.start(t); s.stop(t + 1.1); vib.start(t); vib.stop(t + 1.1);
    // noise slash + sub-bass hit
    this.#noiseHit(out, t, 0.35, 'highpass', 2200, 0.22);
    const b = ctx.createOscillator(); b.type = 'sine'; b.frequency.setValueAtTime(80, t); b.frequency.exponentialRampToValueAtTime(32, t + 0.9);
    const bg = ctx.createGain(); this.#env(bg.gain, t, 0.005, 0.9, 1.0); b.connect(bg).connect(this.master); b.start(t); b.stop(t + 1.1);
  }

  /** v2.7: a main breaker trips while you are inside – the mains hum dies with a clunk, then a slow, detuned low drone
   *  swells in the dark and fades over ~6 s (quieter than the jump-scare stinger, and never more than one at a time) */
  breakerTrip() {
    if (!this.ready) return;
    const ctx = this.ctx, t = ctx.currentTime;
    if (t - (this._lastTrip ?? -99) < 8) return;
    this._lastTrip = t;
    const out = ctx.createGain(); out.gain.value = 0.9; out.connect(this.sfxBus);
    // the hum dying: a 60 Hz buzz whose pitch and level sag to nothing in 0.6 s
    const hum = ctx.createOscillator(); hum.type = 'sawtooth'; hum.frequency.setValueAtTime(120, t); hum.frequency.exponentialRampToValueAtTime(30, t + 0.6);
    const hg = ctx.createGain(); this.#env(hg.gain, t, 0.005, 0.08, 0.6);
    const hlp = ctx.createBiquadFilter(); hlp.type = 'lowpass'; hlp.frequency.value = 600;
    hum.connect(hlp).connect(hg).connect(out); hum.start(t); hum.stop(t + 0.7);
    // the clunk of the breaker
    this.#noiseHit(out, t + 0.02, 0.5, 'lowpass', 700, 0.12);
    // the drone: three detuned low saws through a slowly opening filter, swelling and fading in the dark
    const lp = ctx.createBiquadFilter(); lp.type = 'lowpass'; lp.frequency.setValueAtTime(180, t + 0.6); lp.frequency.linearRampToValueAtTime(520, t + 3.5); lp.frequency.linearRampToValueAtTime(160, t + 6.5);
    const dg = ctx.createGain(); dg.gain.setValueAtTime(0.0001, t + 0.6); dg.gain.exponentialRampToValueAtTime(0.22, t + 2.6); dg.gain.exponentialRampToValueAtTime(0.0001, t + 6.6);
    lp.connect(dg).connect(out);
    for (const f of [55, 58.3, 82.4]) { const o = ctx.createOscillator(); o.type = 'sawtooth'; o.frequency.value = f * rand(0.99, 1.01); o.connect(lp); o.start(t + 0.6); o.stop(t + 6.8); }
  }

  click() { this.#tick(2600, 0.012, 0.25); this.#tick(1800, 0.02, 0.15, 0.05); }
  ui() { this.#tick(900, 0.05, 0.12); }

  swing() {
    if (!this.ready) return; const ctx = this.ctx, t = ctx.currentTime;
    const src = this.#src(this.white); const bp = ctx.createBiquadFilter(); bp.type = 'bandpass'; bp.Q.value = 2;
    bp.frequency.setValueAtTime(500, t); bp.frequency.exponentialRampToValueAtTime(2600, t + 0.14); bp.frequency.exponentialRampToValueAtTime(700, t + 0.3);
    const g = ctx.createGain(); this.#env(g.gain, t, 0.06, 0.35, 0.26);
    src.connect(bp).connect(g).connect(this.sfxBus); src.start(t); src.stop(t + 0.4);
    // v1.8: the iron's body – a low "vwoom" sweeping past the ear, panned left→right
    const b = this.#src(this.brown), lp = ctx.createBiquadFilter(); lp.type = 'bandpass'; lp.Q.value = 1.2;
    lp.frequency.setValueAtTime(180, t); lp.frequency.exponentialRampToValueAtTime(520, t + 0.12); lp.frequency.exponentialRampToValueAtTime(160, t + 0.3);
    const bg = ctx.createGain(); this.#env(bg.gain, t + 0.02, 0.08, 0.5, 0.22); const pn = ctx.createStereoPanner();
    pn.pan.setValueAtTime(-0.6, t); pn.pan.linearRampToValueAtTime(0.6, t + 0.3);
    b.connect(lp).connect(bg).connect(pn).connect(this.sfxBus); b.start(t, Math.random() * 3); b.stop(t + 0.45);
  }

  hitFlesh(head = false) {
    if (!this.ready) return; const ctx = this.ctx, t = ctx.currentTime;
    const o = ctx.createOscillator(); o.frequency.setValueAtTime(head ? 120 : 95, t); o.frequency.exponentialRampToValueAtTime(40, t + 0.18);
    const g = ctx.createGain(); this.#env(g.gain, t, 0.003, 0.9, 0.22); o.connect(g).connect(this.sfxBus); o.start(t); o.stop(t + 0.3);
    this.#noiseHit(this.sfxBus, t, 0.22, 'lowpass', head ? 1400 : 900, 0.55);
    this.#noiseHit(this.sfxBus, t + 0.03, 0.15, 'bandpass', 2400, 0.12);   // wet crunch
    // v1.8: a bone crack (two very fast clicks) and – on a melee blow – the crowbar's dull ring
    this.#tick(head ? 2100 : 1700, 0.012, 0.5, 0.006); this.#tick(head ? 1500 : 1250, 0.016, 0.35, 0.02);
    if (this._melee) { this.#ring(rand(820, 900), 0.22, 0.05, 0.004); this.#ring(rand(2100, 2300), 0.12, 0.025, 0.004); this._melee = false; }
  }
  /** v1.8: call right before hitFlesh() for a crowbar blow so it rings */
  meleeImpact() { this._melee = true; }

  /** v3.0.7: a kill lands – a dull low thump under a soft click (on top of the flesh hit) */
  killConfirm() { if (!this.ready) return; this.#tick(220, 0.06, 0.55, 0.02); this.#tick(1100, 0.018, 0.25, 0.0); }

  clang() {
    if (!this.ready) return; const ctx = this.ctx, t = ctx.currentTime;
    for (const [f, d, a] of [[523, 1.2, 0.18], [1243, 0.9, 0.12], [1781, 0.7, 0.1], [2693, 0.45, 0.08], [3830, 0.3, 0.06]]) {
      const o = ctx.createOscillator(); o.type = 'sine'; o.frequency.value = f * rand(0.97, 1.03);
      const g = ctx.createGain(); this.#env(g.gain, t, 0.002, a, d); o.connect(g).connect(this.sfxBus); o.start(t); o.stop(t + d + 0.1);
    }
    this.#noiseHit(this.sfxBus, t, 0.05, 'highpass', 3000, 0.3);
  }

  crash() {
    if (!this.ready) return; const ctx = this.ctx, t = ctx.currentTime;
    this.#noiseHit(this.sfxBus, t, 0.6, 'lowpass', 1800, 0.9);
    for (let i = 0; i < 9; i++) {            // clattering debris
      const tt = t + 0.05 + i * rand(0.04, 0.11);
      this.#noiseHit(this.sfxBus, tt, rand(0.03, 0.09), 'bandpass', rand(1200, 4500), rand(0.15, 0.35));
      if (i % 3 === 0) { const o = ctx.createOscillator(); o.frequency.value = rand(700, 1900); const g = ctx.createGain(); this.#env(g.gain, tt, 0.002, 0.06, 0.4); o.connect(g).connect(this.sfxBus); o.start(tt); o.stop(tt + 0.5); }
    }
  }

  rucksack(pickup = true) {
    if (!this.ready) return; const t = this.ctx.currentTime;
    this.#noiseHit(this.sfxBus, t, 0.25, 'lowpass', pickup ? 700 : 450, 0.6);
    this.#noiseHit(this.sfxBus, t + 0.12, 0.12, 'bandpass', 1600, 0.15);
  }

  upgrade() { if (!this.ready) return; const t = this.ctx.currentTime; for (let i = 0; i < 6; i++) this.#noiseHit(this.sfxBus, t + i * 0.07, 0.03, 'bandpass', 3000, 0.25); this.clang(); }

  // ---- Phase 5: firearms + weather ----------------------------------------------------
  /** v1.1 – one gunshot: transient crack + body + sub-bass punch through a waveshaper, then the street echo.
   *  k = loudness 0..1 (distance), heavy = shotgun */
  #gun(k = 1, heavy = false) {
    const ctx = this.ctx, t = ctx.currentTime;
    const out = ctx.createGain(); out.gain.value = k; out.connect(this.sfxBus);
    const send = ctx.createGain(); send.gain.value = heavy ? 0.95 : 0.8; out.connect(send).connect(this.street);
    const grit = this.#shaper(heavy ? 9 : 14); const gg = ctx.createGain(); gg.gain.value = heavy ? 0.75 : 0.65; grit.connect(gg).connect(out);
    // 1) crack: very short high-passed noise burst (the supersonic snap), hard-clipped
    const c = this.#src(this.white), chp = ctx.createBiquadFilter(); chp.type = 'highpass'; chp.frequency.value = heavy ? 1600 : 2600;
    const cg = ctx.createGain(); this.#env(cg.gain, t, 0.0008, heavy ? 1.3 : 1.6, heavy ? 0.05 : 0.035);
    c.connect(chp).connect(cg).connect(grit); c.start(t, Math.random()); c.stop(t + 0.15);
    // 2) body: mid-band blast
    const b = this.#src(this.white), bp = ctx.createBiquadFilter(); bp.type = 'bandpass'; bp.frequency.value = heavy ? 700 : 1150; bp.Q.value = 0.7;
    const bg = ctx.createGain(); this.#env(bg.gain, t, 0.002, heavy ? 1.5 : 1.15, heavy ? 0.32 : 0.16);
    b.connect(bp).connect(bg).connect(grit); b.start(t, Math.random()); b.stop(t + 0.5);
    // 3) sub punch: fast pitch-drop sine – the thump in your chest
    const o = ctx.createOscillator(); o.type = 'sine';
    o.frequency.setValueAtTime(heavy ? 120 : 165, t); o.frequency.exponentialRampToValueAtTime(heavy ? 30 : 42, t + (heavy ? 0.26 : 0.14));
    const og = ctx.createGain(); this.#env(og.gain, t, 0.0015, heavy ? 1.7 : 1.3, heavy ? 0.34 : 0.2);
    const sat = this.#shaper(3); o.connect(og).connect(sat).connect(out); o.start(t); o.stop(t + 0.5);
    // 4) mechanical click of the action under it all
    this.#noiseHit(out, t + 0.004, 0.02, 'bandpass', 4200, 0.25);
    // 5) street tail: low rumble rolling down the block
    const tail = this.#src(this.brown), tl = ctx.createBiquadFilter(); tl.type = 'lowpass'; tl.frequency.setValueAtTime(900, t); tl.frequency.exponentialRampToValueAtTime(180, t + 1.2);
    const tg = ctx.createGain(); tg.gain.setValueAtTime(0.0001, t); tg.gain.exponentialRampToValueAtTime(heavy ? 0.7 : 0.45, t + 0.03); tg.gain.exponentialRampToValueAtTime(0.0001, t + (heavy ? 1.6 : 1.1));
    tail.connect(tl).connect(tg); tg.connect(this.reverb); tg.connect(send);
    tail.start(t, Math.random() * 3); tail.stop(t + 1.8);
  }

  /** 9mm shot */
  gunshot() {
    if (!this.ready) return;
    if (this.#sample('gunshot', { gain: 1.1 })) { this.#sample('gunshot', { dest: this.street, gain: 0.5 }); return; }
    this.#gun(1, false);
    this.#pistolExtras();
  }
  /** v2.1 arsenal: one report per weapon class, built from the same #gun layers with a different weight, plus a
   *  signature on top. Suppressed guns are a low-passed thump with the action clacking – barely any street echo. */
  arsenalShot(cls, suppressed = false) {
    if (!this.ready) return;
    const ctx = this.ctx, t = ctx.currentTime;
    if (suppressed) {
      const lp = ctx.createBiquadFilter(); lp.type = 'lowpass'; lp.frequency.value = 900; const g = ctx.createGain(); g.gain.value = 0.5;
      lp.connect(g).connect(this.sfxBus);
      this.#noiseHit(lp, t, 0.06, 'bandpass', 700, 0.9);                       // the "phut"
      const o = ctx.createOscillator(); o.frequency.setValueAtTime(110, t); o.frequency.exponentialRampToValueAtTime(45, t + 0.08);
      const og = ctx.createGain(); this.#env(og.gain, t, 0.002, 0.5, 0.09); o.connect(og).connect(lp); o.start(t); o.stop(t + 0.15);
      this.#noiseHit(this.sfxBus, t + 0.01, 0.025, 'bandpass', 3800, 0.22);    // slide / bolt clack
      this.#noiseHit(this.sfxBus, t + 0.05, 0.02, 'bandpass', 2600, 0.12);
      return;
    }
    switch (cls) {
      case 'handgun': this.#gun(0.95, false); this.#pistolExtras(); break;
      case 'magnum': this.#gun(1.15, true); this.#noiseHit(this.sfxBus, t, 0.012, 'highpass', 5200, 0.7); this.#ring(1700, 0.12, 0.02, 0.02); break;
      case 'smg': {   // light, snappy, high – they come in bursts
        const lp = ctx.createGain(); lp.gain.value = 0.62; lp.connect(this.sfxBus);
        const save = this.sfxBus; this.sfxBus = lp; this.#gun(0.75, false); this.sfxBus = save;
        this.#noiseHit(this.sfxBus, t, 0.01, 'highpass', 6000, 0.35); break;
      }
      case 'rifle': this.#gun(1.05, false); this.#noiseHit(this.sfxBus, t, 0.014, 'highpass', 4800, 0.8);   // supersonic crack + a fuller body
        this.#noiseHit(this.sfxBus, t + 0.005, 0.09, 'bandpass', 520, 0.45); break;
      case 'marksman': this.#gun(1.2, false); this.#noiseHit(this.sfxBus, t, 0.016, 'highpass', 5200, 0.9); this.#noiseHit(this.sfxBus, t + 0.25, 0.05, 'bandpass', 2400, 0.2); break;
      case 'lmg': this.#gun(1.1, true); this.#noiseHit(this.sfxBus, t + 0.01, 0.03, 'bandpass', 3200, 0.3); break;   // belt link rattle
      case 'shotgun': this.shotgun(); break;
      case 'sniper': {   // a huge report, a long rolling echo, then the bolt
        this.#gun(1.4, true); this.#noiseHit(this.sfxBus, t, 0.02, 'highpass', 4400, 1.1);
        const tail = this.#src(this.brown), lp = ctx.createBiquadFilter(); lp.type = 'lowpass'; lp.frequency.setValueAtTime(700, t); lp.frequency.exponentialRampToValueAtTime(120, t + 2.6);
        const tg = ctx.createGain(); tg.gain.setValueAtTime(0.0001, t); tg.gain.exponentialRampToValueAtTime(0.9, t + 0.05); tg.gain.exponentialRampToValueAtTime(0.0001, t + 2.8);
        tail.connect(lp).connect(tg); tg.connect(this.reverb); tg.connect(this.street); tail.start(t, Math.random() * 3); tail.stop(t + 3);
        for (const [d, f] of [[0.55, 2600], [0.7, 1900], [0.86, 3100]]) this.#noiseHit(this.sfxBus, t + d, 0.04, 'bandpass', f, 0.28);   // bolt: up, back, forward
        break;
      }
      case 'minigun': {   // a buzzing roar: very short, dense shots + the motor whine
        const g = ctx.createGain(); g.gain.value = 0.55; g.connect(this.sfxBus);
        const save = this.sfxBus; this.sfxBus = g; this.#gun(0.6, false); this.sfxBus = save;
        const o = ctx.createOscillator(); o.type = 'sawtooth'; o.frequency.value = rand(410, 440); const og = ctx.createGain(); this.#env(og.gain, t, 0.005, 0.05, 0.05);
        o.connect(og).connect(this.sfxBus); o.start(t); o.stop(t + 0.08); break;
      }
      default: this.#gun(1, false);
    }
  }

  /** v1.8: the 9mm's own character – slide cycling and a casing bouncing off the asphalt */
  #pistolExtras() {
    const t = this.ctx.currentTime;
    this.#noiseHit(this.sfxBus, t, 0.012, 'highpass', 6500, 0.55);                 // supersonic snap on top
    this.#noiseHit(this.sfxBus, t + 0.045, 0.035, 'bandpass', 3100, 0.22);         // slide back
    this.#noiseHit(this.sfxBus, t + 0.075, 0.03, 'bandpass', 2300, 0.18);          // slide home
    for (const [d, f, a] of [[0.34, 7200, 0.07], [0.41, 6100, 0.05], [0.47, 6800, 0.035], [0.52, 5900, 0.02]]) this.#ring(f * rand(0.96, 1.04), 0.06, a, d);   // brass
  }
  /** short sine ping (casings, metal) */
  #ring(freq, dur, peak, delay = 0) {
    const ctx = this.ctx, t = ctx.currentTime + delay, o = ctx.createOscillator(); o.type = 'sine'; o.frequency.value = freq;
    const g = ctx.createGain(); this.#env(g.gain, t, 0.001, peak, dur); o.connect(g).connect(this.sfxBus); o.start(t); o.stop(t + dur + 0.05);
  }
  dryFire() { if (this.#sample('dry_fire')) return; this.#tick(3200, 0.015, 0.35); }

  // ---- Phase 6: followers + radio -----------------------------------------------------
  /** someone else's gun: quieter and duller with distance (0..1 = near..far), more of it is street echo */
  gunshotAt(distance = 0.3) {
    if (!this.ready) return; const k = Math.max(0.06, 1 - distance);
    if (this.#sample(distance > 0.5 && this.hasSample('gunshot_far') ? 'gunshot_far' : 'gunshot', { gain: k * 0.9 })) return;
    const ctx = this.ctx, t = ctx.currentTime;
    const lp = ctx.createBiquadFilter(); lp.type = 'lowpass'; lp.frequency.value = 900 + 7000 * k * k;
    const g = ctx.createGain(); g.gain.value = 1; lp.connect(g).connect(this.sfxBus);
    const save = this.sfxBus; this.sfxBus = lp; this.#gun(k * 0.85, false); this.sfxBus = save;
    const e = ctx.createGain(); e.gain.value = 0.5 + 0.4 * (1 - k); e.connect(this.reverb);
    this.#noiseHit(e, t + 0.05, 0.7, 'lowpass', 600, 0.4);
  }

  /** hand-held radio: squelch, a bed of crackling static for `seconds`, squelch tail */
  radio(seconds = 4) {
    if (!this.ready) return; const ctx = this.ctx, t = ctx.currentTime;
    this.#noiseHit(this.sfxBus, t, 0.09, 'bandpass', 2400, 0.5);                       // key-up squelch
    const src = this.#src(this.white, true);
    const bp = ctx.createBiquadFilter(); bp.type = 'bandpass'; bp.frequency.value = 1700; bp.Q.value = 0.9;
    const g = ctx.createGain(); g.gain.setValueAtTime(0.0001, t);
    g.gain.exponentialRampToValueAtTime(0.11, t + 0.08);
    // fading in and out like a weak signal
    for (let k = 1; k < seconds * 3; k++) g.gain.exponentialRampToValueAtTime(0.03 + Math.random() * 0.1, t + k / 3);
    g.gain.exponentialRampToValueAtTime(0.0001, t + seconds);
    src.connect(bp).connect(g).connect(this.sfxBus); src.start(t); src.stop(t + seconds + 0.05);
    for (let k = 0; k < seconds * 7; k++) this.#noiseHit(this.sfxBus, t + Math.random() * seconds, 0.012, 'highpass', 4000, 0.12 + Math.random() * 0.2);   // crackles
    // a murmur of a voice under the static (formant-ish buzz)
    const o = ctx.createOscillator(); o.type = 'sawtooth'; o.frequency.setValueAtTime(118, t);
    for (let k = 1; k < seconds * 4; k++) o.frequency.linearRampToValueAtTime(100 + Math.random() * 45, t + k / 4);
    const f = ctx.createBiquadFilter(); f.type = 'bandpass'; f.frequency.value = 900; f.Q.value = 3;
    const vg = ctx.createGain(); vg.gain.setValueAtTime(0.0001, t);
    for (let k = 0; k < seconds * 3; k++) { const tt = t + 0.3 + k / 3; vg.gain.setTargetAtTime(Math.random() < 0.7 ? 0.05 : 0.0001, tt, 0.04); }
    vg.gain.setTargetAtTime(0.0001, t + seconds - 0.3, 0.05);
    o.connect(f).connect(vg).connect(this.sfxBus); o.start(t + 0.2); o.stop(t + seconds);
    this.#noiseHit(this.sfxBus, t + seconds, 0.14, 'bandpass', 2000, 0.45);           // squelch tail
  }

  // ---- Phase 7: shotgun, throwables, plague hearts, repairs ------------------------------
  /** 12-gauge: everything bigger – lower crack, longer body, a sub punch you feel, more echo */
  shotgun() {
    if (!this.ready) return;
    if (this.#sample('shotgun', { gain: 1.15 })) { this.#sample('shotgun', { dest: this.street, gain: 0.6 }); return; }
    this.#gun(1, true);
    // v1.8: a second, deeper boom and the pellet spray tearing the air, then the hull hitting the ground
    const ctx = this.ctx, t = ctx.currentTime;
    const o = ctx.createOscillator(); o.type = 'sine'; o.frequency.setValueAtTime(78, t + 0.012); o.frequency.exponentialRampToValueAtTime(24, t + 0.42);
    const g = ctx.createGain(); this.#env(g.gain, t + 0.012, 0.004, 1.2, 0.45); const sat = this.#shaper(4); o.connect(g).connect(sat).connect(this.sfxBus); o.start(t); o.stop(t + 0.6);
    const sp = this.#src(this.white), hp = ctx.createBiquadFilter(); hp.type = 'highpass'; hp.frequency.setValueAtTime(5200, t); hp.frequency.exponentialRampToValueAtTime(1800, t + 0.25);
    const sg = ctx.createGain(); this.#env(sg.gain, t + 0.01, 0.002, 0.32, 0.24); sp.connect(hp).connect(sg).connect(this.sfxBus); sp.start(t, Math.random()); sp.stop(t + 0.4);
    this.#noiseHit(this.sfxBus, t + 0.62, 0.05, 'lowpass', 900, 0.12); this.#ring(1350, 0.05, 0.02, 0.63);   // plastic hull, brass base
  }
  /** pump: ka-chunk */
  pump(delay = 0.08) {
    if (!this.ready) return; if (this.#sample('pump', { when: delay })) return;
    const t = this.ctx.currentTime + delay;
    this.#noiseHit(this.sfxBus, t, 0.05, 'bandpass', 1400, 0.6); this.#noiseHit(this.sfxBus, t + 0.16, 0.06, 'bandpass', 1000, 0.7);
    this.#tick(2600, 0.02, 0.25, delay + 0.17);
  }
  shellIn() { if (!this.ready) return; this.#noiseHit(this.sfxBus, this.ctx.currentTime, 0.04, 'bandpass', 2200, 0.4); this.#tick(1700, 0.02, 0.15, 0.03); }
  throwItem() { if (!this.ready) return; const t = this.ctx.currentTime; this.#noiseHit(this.sfxBus, t, 0.25, 'bandpass', 700, 0.25); }
  /** glass shatter + whoomph of fuel catching (distance 0..1) */
  molotov(distance = 0.3) {
    if (!this.ready) return; const t = this.ctx.currentTime, k = Math.max(0.15, 1 - distance);
    for (let i = 0; i < 6; i++) this.#noiseHit(this.sfxBus, t + i * 0.018, 0.05, 'highpass', 4000 + i * 500, 0.5 * k);
    this.#noiseHit(this.sfxBus, t + 0.05, 0.7, 'lowpass', 500, 1.1 * k);
  }
  /** crackling fire for `seconds` (one-shot bed) */
  fire(seconds = 9, distance = 0.3) {
    if (!this.ready) return; const ctx = this.ctx, t = ctx.currentTime, k = Math.max(0.1, 1 - distance);
    const src = this.#src(this.brown, true); const lp = ctx.createBiquadFilter(); lp.type = 'lowpass'; lp.frequency.value = 600;
    const g = ctx.createGain(); g.gain.setValueAtTime(0.0001, t); g.gain.exponentialRampToValueAtTime(0.35 * k, t + 0.4);
    g.gain.setValueAtTime(0.35 * k, t + seconds - 1.5); g.gain.exponentialRampToValueAtTime(0.0001, t + seconds);
    src.connect(lp).connect(g).connect(this.sfxBus); src.start(t); src.stop(t + seconds + 0.1);
    for (let i = 0; i < seconds * 9; i++) this.#noiseHit(this.sfxBus, t + Math.random() * seconds, 0.015, 'highpass', 3000, (0.1 + Math.random() * 0.25) * k);
  }
  /** one firecracker pop */
  pop(distance = 0.3) {
    if (!this.ready) return; const t = this.ctx.currentTime, k = Math.max(0.12, 1 - distance);
    this.#noiseHit(this.sfxBus, t, 0.03, 'highpass', 2000, 0.8 * k); this.#noiseHit(this.sfxBus, t, 0.12, 'bandpass', 900, 0.4 * k);
  }
  /** plague heart wounded: wet, layered shriek */
  heartShriek(distance = 0.2) {
    if (!this.ready) return; const ctx = this.ctx, t = ctx.currentTime, k = Math.max(0.25, 1 - distance);
    for (const [f0, f1, d] of [[520, 260, 1.6], [780, 300, 1.3], [180, 90, 1.8]]) {
      const o = ctx.createOscillator(); o.type = 'sawtooth'; o.frequency.setValueAtTime(f0, t); o.frequency.exponentialRampToValueAtTime(f1, t + d);
      const lfo = ctx.createOscillator(); lfo.frequency.value = 23; const lg = ctx.createGain(); lg.gain.value = f0 * 0.06; lfo.connect(lg).connect(o.frequency);
      const bp = ctx.createBiquadFilter(); bp.type = 'bandpass'; bp.frequency.value = f0 * 1.5; bp.Q.value = 2;
      const g = ctx.createGain(); this.#env(g.gain, t, 0.05, 0.45 * k, d);
      o.connect(bp).connect(g); g.connect(this.sfxBus); const w = ctx.createGain(); w.gain.value = 0.7; g.connect(w).connect(this.reverb);
      o.start(t); lfo.start(t); o.stop(t + d + 0.1); lfo.stop(t + d + 0.1);
    }
    this.#noiseHit(this.sfxBus, t, 0.6, 'lowpass', 400, 0.8 * k);
  }
  /** slow organic heartbeat (call once per beat) */
  heartBeat(distance = 0.5) {
    if (!this.ready) return; const ctx = this.ctx, t = ctx.currentTime, k = Math.max(0, 1 - distance);
    if (k <= 0.02) return;
    for (const [dt, amp] of [[0, 1], [0.22, 0.7]]) {
      const o = ctx.createOscillator(); o.frequency.setValueAtTime(58, t + dt); o.frequency.exponentialRampToValueAtTime(34, t + dt + 0.2);
      const g = ctx.createGain(); this.#env(g.gain, t + dt, 0.01, 0.6 * amp * k * k, 0.25); o.connect(g).connect(this.sfxBus); o.start(t + dt); o.stop(t + dt + 0.3);
    }
  }
  /** heart destroyed: tearing, collapsing boom */
  heartDeath() {
    if (!this.ready) return; const t = this.ctx.currentTime;
    this.heartShriek(0); this.#noiseHit(this.sfxBus, t + 0.3, 1.6, 'lowpass', 300, 1.4); this.thunder(0.6);
  }
  // ---- v1.6 ------------------------------------------------------------------------------
  /** Juggernaut footstep: a sub-bass thump you feel more than hear, plus gravel grit (distance 0 near … 1 far) */
  juggernautStep(distance = 0.5) {
    if (!this.ready) return; const ctx = this.ctx, t = ctx.currentTime, k = Math.max(0, 1 - distance);
    if (k < 0.03) return;
    const o = ctx.createOscillator(); o.type = 'sine'; o.frequency.setValueAtTime(rand(52, 60), t); o.frequency.exponentialRampToValueAtTime(26, t + 0.35);
    const g = ctx.createGain(); this.#env(g.gain, t, 0.008, 0.95 * k * k, 0.45); o.connect(g).connect(this.sfxBus); o.start(t); o.stop(t + 0.5);
    this.#noiseHit(this.sfxBus, t, 0.22, 'lowpass', 260, 0.7 * k);
    this.#noiseHit(this.sfxBus, t + 0.02, 0.12, 'bandpass', rand(900, 1500), 0.12 * k);
    // v1.8: the ground answers – a sub-octave boom into the reverb and loose debris rattling after it
    const ctx2 = this.ctx, o2 = ctx2.createOscillator(); o2.frequency.setValueAtTime(34, t); o2.frequency.exponentialRampToValueAtTime(18, t + 0.5);
    const g2 = ctx2.createGain(); this.#env(g2.gain, t, 0.01, 0.8 * k, 0.55); const sat = this.#shaper(2); o2.connect(g2).connect(sat); sat.connect(this.sfxBus); sat.connect(this.reverb); o2.start(t); o2.stop(t + 0.7);
    if (k > 0.35) for (let i = 0; i < 4; i++) this.#noiseHit(this.sfxBus, t + 0.09 + i * rand(0.03, 0.06), 0.03, 'bandpass', rand(2500, 4200), 0.05 * k);
  }
  /** Juggernaut bellow when it charges a noise (dying = the death groan) */
  juggernautRoar(distance = 0.4, dying = false) {
    if (!this.ready) return; const ctx = this.ctx, t = ctx.currentTime, k = Math.max(0.15, 1 - distance), d = dying ? 2.6 : 1.7;
    for (const [f0, f1, type, amp] of [[95, 58, 'sawtooth', 0.42], [142, 80, 'square', 0.16], [63, 41, 'sawtooth', 0.36]]) {
      const o = ctx.createOscillator(); o.type = type; o.frequency.setValueAtTime(f0, t); o.frequency.linearRampToValueAtTime(f0 * 1.12, t + 0.3); o.frequency.exponentialRampToValueAtTime(f1, t + d);
      const lfo = ctx.createOscillator(); lfo.frequency.value = rand(11, 17); const lg = ctx.createGain(); lg.gain.value = f0 * 0.08; lfo.connect(lg).connect(o.frequency);
      const lp = ctx.createBiquadFilter(); lp.type = 'lowpass'; lp.frequency.value = 700; lp.Q.value = 3;
      const g = ctx.createGain(); this.#env(g.gain, t, 0.12, amp * k, d);
      o.connect(lp).connect(g); g.connect(this.sfxBus); const w = ctx.createGain(); w.gain.value = 0.6; g.connect(w).connect(this.reverb);
      o.start(t); lfo.start(t); o.stop(t + d + 0.1); lfo.stop(t + d + 0.1);
    }
    this.#noiseHit(this.sfxBus, t, d * 0.8, 'bandpass', 420, 0.5 * k);
    // v1.8: a wet, rattling growl under the bellow and a chest-deep pulse at the start
    const gr = this.#src(this.brown), gb = ctx.createBiquadFilter(); gb.type = 'bandpass'; gb.frequency.value = 230; gb.Q.value = 1.4;
    const gm = ctx.createGain(); gm.gain.value = 0; const am = ctx.createOscillator(); am.type = 'square'; am.frequency.value = rand(24, 32);
    const ad = ctx.createGain(); ad.gain.value = 0.6 * k; am.connect(ad).connect(gm.gain);
    const ge = ctx.createGain(); this.#env(ge.gain, t, 0.15, 1, d * 0.9);
    gr.connect(gb).connect(gm).connect(ge).connect(this.sfxBus); gr.start(t, Math.random() * 3); am.start(t); gr.stop(t + d + 0.1); am.stop(t + d + 0.1);
    const sub = ctx.createOscillator(); sub.frequency.setValueAtTime(40, t); sub.frequency.exponentialRampToValueAtTime(28, t + 0.8);
    const sg = ctx.createGain(); this.#env(sg.gain, t, 0.05, 0.7 * k, 0.8); sub.connect(sg).connect(this.sfxBus); sub.start(t); sub.stop(t + 1);
  }
  /** a zombie clawing at a barricaded window (frac = how much is left; metal rings) */
  windowBash(distance = 0.3, frac = 1, metal = false) {
    if (!this.ready) return; const t = this.ctx.currentTime, k = Math.max(0.1, 1 - distance);
    this.#noiseHit(this.sfxBus, t, 0.14, 'lowpass', metal ? 900 : 520, 0.55 * k);
    this.#noiseHit(this.sfxBus, t + 0.03, 0.06, 'bandpass', metal ? 2600 : 1400, (0.25 + 0.3 * (1 - frac)) * k);   // splintering as it weakens
    if (metal) this.#tick(rand(700, 950), 0.25, 0.08 * k, 0.01);
  }
  /** flesh on spikes */
  spikeHit(distance = 0.3) {
    if (!this.ready) return; const t = this.ctx.currentTime, k = Math.max(0.1, 1 - distance);
    this.#noiseHit(this.sfxBus, t, 0.09, 'bandpass', 1900, 0.3 * k);
    this.#noiseHit(this.sfxBus, t + 0.04, 0.16, 'lowpass', 600, 0.35 * k);
  }
  /** silent takedown: a muffled crunch only you hear */
  takedown() {
    if (!this.ready) return; const t = this.ctx.currentTime;
    this.#noiseHit(this.sfxBus, t, 0.18, 'bandpass', 1100, 0.14);               // v1.8: grab – cloth and a scuffle
    this.#noiseHit(this.sfxBus, t + 0.16, 0.12, 'lowpass', 700, 0.45);           // the blow, muffled
    this.#tick(1900, 0.01, 0.6, 0.19); this.#tick(1400, 0.014, 0.45, 0.205); this.#tick(2300, 0.008, 0.3, 0.215);   // neck snap
    const ctx = this.ctx, o = ctx.createOscillator(); o.frequency.setValueAtTime(70, t + 0.55); o.frequency.exponentialRampToValueAtTime(34, t + 0.8);
    const g = ctx.createGain(); this.#env(g.gain, t + 0.55, 0.01, 0.55, 0.3); o.connect(g).connect(this.sfxBus); o.start(t + 0.5); o.stop(t + 0.95);   // body slumps
    this.#noiseHit(this.sfxBus, t + 0.56, 0.2, 'lowpass', 400, 0.3);
    this.#noiseHit(this.sfxBus, t + 0.9, 0.35, 'bandpass', 1500, 0.05);          // your held breath, out
  }
  /** crouch / stand: cloth rustle */
  crouch(down = true) { if (!this.ready) return; this.#noiseHit(this.sfxBus, this.ctx.currentTime, down ? 0.22 : 0.16, 'bandpass', down ? 900 : 1300, 0.12); }

  /** wrench ratchet while repairing */
  ratchet() { if (!this.ready) return; for (let i = 0; i < 5; i++) this.#tick(2900 - i * 60, 0.012, 0.2, i * 0.045); }

  /** trade accepted: coins-and-canvas shuffle */
  trade() { if (!this.ready) return; const t = this.ctx.currentTime; this.#noiseHit(this.sfxBus, t, 0.18, 'bandpass', 900, 0.35); this.#tick(2200, 0.03, 0.2, 0.12); this.#tick(2600, 0.03, 0.15, 0.2); }
  reload() {
    if (!this.ready) return; const t = this.ctx.currentTime;
    this.#noiseHit(this.sfxBus, t + 0.05, 0.04, 'bandpass', 2600, 0.35);      // mag out
    this.#noiseHit(this.sfxBus, t + 0.75, 0.05, 'bandpass', 1900, 0.5);       // mag in
    this.#noiseHit(this.sfxBus, t + 1.15, 0.03, 'highpass', 3500, 0.5);       // slide release
    this.#noiseHit(this.sfxBus, t + 1.18, 0.06, 'bandpass', 1500, 0.4);
  }
  weaponSwap() { if (!this.ready) return; this.#noiseHit(this.sfxBus, this.ctx.currentTime, 0.12, 'bandpass', 1200, 0.2); }

  /** thunder: `distance` 0 (overhead crack) .. 1 (far rumble) – v1.1: crack, then rolling low-frequency claps */
  thunder(distance = 0.5) {
    if (!this.ready) return;
    if (this.#sample('thunder', { dest: this.outdoor, gain: 1.3 - distance * 0.7, rate: 1 - distance * 0.15 })) return;
    const ctx = this.ctx, t = ctx.currentTime, dur = 4 + distance * 4;
    const out = ctx.createGain(); out.gain.value = 1; out.connect(this.outdoor);
    const wet = ctx.createGain(); wet.gain.value = 0.7; out.connect(wet).connect(this.reverb);
    if (distance < 0.35) {   // overhead: a tearing crack first
      this.#noiseHit(out, t, 0.18, 'highpass', 1800, 1.2 - distance);
      this.#noiseHit(out, t + 0.02, 0.4, 'bandpass', 600, 1.0);
    }
    // rolling body: a run of low claps, each a darker brown-noise burst
    const claps = 4 + Math.floor(Math.random() * 3);
    for (let i = 0; i < claps; i++) {
      const tt = t + (distance < 0.35 ? 0.15 : 0.35) + i * (0.35 + Math.random() * 0.6) * (1 + distance);
      const s = this.#src(this.brown), lp = ctx.createBiquadFilter(); lp.type = 'lowpass';
      lp.frequency.setValueAtTime(320 - distance * 140, tt); lp.frequency.exponentialRampToValueAtTime(70, tt + 1.4);
      const g = ctx.createGain(); this.#env(g.gain, tt, 0.06 + distance * 0.1, (1.5 - distance * 0.8) / (1 + i * 0.35), 1.2 + distance);
      s.connect(lp).connect(g).connect(out); s.start(tt, Math.random() * 4); s.stop(tt + 2.6 + distance);
    }
    // sub rumble swelling under it
    const o = ctx.createOscillator(); o.type = 'sine'; o.frequency.setValueAtTime(42, t); o.frequency.linearRampToValueAtTime(28, t + dur);
    const og = ctx.createGain(); og.gain.setValueAtTime(0.0001, t); og.gain.exponentialRampToValueAtTime(0.55 - distance * 0.25, t + 0.8 + distance); og.gain.exponentialRampToValueAtTime(0.0001, t + dur);
    o.connect(og).connect(out); o.start(t); o.stop(t + dur + 0.1);
  }

  /** looping rain bed, level 0..1 – v1.1: hiss + patter + low wash (or rain_loop.mp3) */
  setRain(level) {
    if (!this.ready) return; const ctx = this.ctx, t = ctx.currentTime;
    this.rainLevel = level;
    if (!this.rain) {
      const g = ctx.createGain(); g.gain.value = 0; g.connect(this.ambBus);
      const loop = this.#sample('rain_loop', { dest: g, loop: true });
      if (!loop) {
        // fine hiss
        const h = this.#src(this.white, true), hp = ctx.createBiquadFilter(); hp.type = 'highpass'; hp.frequency.value = 3200;
        const hg = ctx.createGain(); hg.gain.value = 0.55; h.connect(hp).connect(hg).connect(g);
        // patter on pavement: mid band, amplitude-jittered by slow noise
        const m = this.#src(this.white, true), bp = ctx.createBiquadFilter(); bp.type = 'bandpass'; bp.frequency.value = 1300; bp.Q.value = 0.6;
        const mg = ctx.createGain(); mg.gain.value = 0.6;
        const jit = this.#src(this.brown, true), jg = ctx.createGain(); jg.gain.value = 0.35; jit.connect(jg).connect(mg.gain);
        m.connect(bp).connect(mg).connect(g);
        // heavy low wash (gutters, roofs)
        const w = this.#src(this.brown, true), lp = ctx.createBiquadFilter(); lp.type = 'lowpass'; lp.frequency.value = 420;
        const wg = ctx.createGain(); wg.gain.value = 0.9; w.connect(lp).connect(wg).connect(g);
        for (const s of [h, m, jit, w]) s.start(t, Math.random() * 2);
      }
      this.rain = g;
    }
    this.rain.gain.setTargetAtTime(level * 0.3, t, 1.2);
  }

  /** siege warning: slow war-drum pulses */
  siegeDrums(count = 6) {
    if (!this.ready) return; const ctx = this.ctx, t = ctx.currentTime;
    for (let i = 0; i < count; i++) {
      const tt = t + i * 0.55;
      const o = ctx.createOscillator(); o.frequency.setValueAtTime(70, tt); o.frequency.exponentialRampToValueAtTime(38, tt + 0.35);
      const g = ctx.createGain(); this.#env(g.gain, tt, 0.005, 0.8, 0.45); o.connect(g).connect(this.sfxBus); o.start(tt); o.stop(tt + 0.5);
      this.#noiseHit(this.sfxBus, tt, 0.15, 'lowpass', 500, 0.4);
    }
  }

  // ---- Phase 4: vehicle + special zombies ---------------------------------------------
  /** v1.1 engine: firing-pulse V8 rumble (RPM-reactive), sub crank, pulsing exhaust and a rattle under load */
  engineStart() {
    if (!this.ready || this.engine) return;
    const ctx = this.ctx, t = ctx.currentTime;
    const g = ctx.createGain(); g.gain.setValueAtTime(0.0001, t); g.gain.exponentialRampToValueAtTime(0.13, t + 0.9);
    g.connect(this.sfxBus);
    const sample = this.#sample('engine_loop', { dest: g, loop: true, gain: 0.9 });
    // starter crank whether or not there's a sample
    for (let i = 0; i < 5; i++) this.#noiseHit(this.sfxBus, t + i * 0.085, 0.07, 'bandpass', 420 + i * 30, 0.32);
    if (sample) { this.engine = { sample, g }; return; }
    // firing pulses: a narrow pulse train (sawtooth through a waveshaper) low-passed – throaty, not a buzz
    const fire = ctx.createOscillator(); fire.type = 'sawtooth'; fire.frequency.value = 34;
    const fire2 = ctx.createOscillator(); fire2.type = 'sawtooth'; fire2.frequency.value = 34 * 1.007;   // uneven banks
    const sh = this.#shaper(5), lp = ctx.createBiquadFilter(); lp.type = 'lowpass'; lp.frequency.value = 380; lp.Q.value = 3.5;
    const fg = ctx.createGain(); fg.gain.value = 0.55; fire.connect(fg); fire2.connect(fg); fg.connect(sh).connect(lp);
    // sub crank rumble
    const sub = ctx.createOscillator(); sub.type = 'sine'; sub.frequency.value = 17; const sg = ctx.createGain(); sg.gain.value = 0.8; sub.connect(sg).connect(lp);
    // exhaust: brown noise band, amplitude-pulsed at the firing rate
    const ex = this.#src(this.brown, true), exb = ctx.createBiquadFilter(); exb.type = 'bandpass'; exb.frequency.value = 220; exb.Q.value = 0.9;
    const exg = ctx.createGain(); exg.gain.value = 0.6; const am = ctx.createGain(); am.gain.value = 0.45; fire.connect(am).connect(exg.gain);
    ex.connect(exb).connect(exg).connect(lp);
    // rattle: loose heat shield / tailgate, only under throttle
    const rt = this.#src(this.white, true), rb = ctx.createBiquadFilter(); rb.type = 'bandpass'; rb.frequency.value = 2600; rb.Q.value = 2;
    const rg = ctx.createGain(); rg.gain.value = 0; const rtrem = ctx.createOscillator(); rtrem.type = 'square'; rtrem.frequency.value = 60;
    const rtd = ctx.createGain(); rtd.gain.value = 0.5; const ramp = ctx.createGain(); ramp.gain.value = 0.5; rtrem.connect(rtd).connect(ramp.gain);
    rt.connect(rb).connect(ramp).connect(rg).connect(g);
    lp.connect(g);
    // v1.8: gearbox whine (rises with road speed) and intake roar (opens up under throttle)
    const wh = ctx.createOscillator(); wh.type = 'triangle'; wh.frequency.value = 180; const whg = ctx.createGain(); whg.gain.value = 0;
    const whf = ctx.createBiquadFilter(); whf.type = 'bandpass'; whf.frequency.value = 900; whf.Q.value = 4; wh.connect(whf).connect(whg).connect(g);
    const ir = this.#src(this.white, true), irb = ctx.createBiquadFilter(); irb.type = 'bandpass'; irb.frequency.value = 600; irb.Q.value = 1.1;
    const irg = ctx.createGain(); irg.gain.value = 0; ir.connect(irb).connect(irg).connect(g);
    for (const n of [fire, fire2, sub, ex, rt, rtrem, wh, ir]) n.start(t);
    this.engine = { fire, fire2, sub, ex, rt, rtrem, lp, exb, rg, g, wh, whg, ir, irb, irg, lastThr: 0 };
  }
  engineUpdate(rpm, throttle) {
    const e = this.engine; if (!e) return;
    const t = this.ctx.currentTime;
    if (e.sample) { e.sample.playbackRate.setTargetAtTime(0.65 + rpm * 1.15 + throttle * 0.1, t, 0.08); e.g.gain.setTargetAtTime(0.1 + 0.07 * throttle + 0.04 * rpm, t, 0.1); return; }
    const f = 30 + rpm * 95 + throttle * 8;              // firing frequency (Hz)
    e.fire.frequency.setTargetAtTime(f, t, 0.07); e.fire2.frequency.setTargetAtTime(f * 1.007, t, 0.07); e.rtrem.frequency.setTargetAtTime(f * 2.5, t, 0.07);
    e.sub.frequency.setTargetAtTime(f / 2, t, 0.07);
    e.lp.frequency.setTargetAtTime(260 + rpm * 900 + throttle * 700, t, 0.08);
    e.exb.frequency.setTargetAtTime(160 + rpm * 420, t, 0.1);
    e.rg.gain.setTargetAtTime(throttle * (0.04 + 0.1 * rpm), t, 0.06);
    e.g.gain.setTargetAtTime(0.09 + 0.07 * throttle + 0.05 * rpm, t, 0.09);
    if (e.wh) {   // v1.8
      e.wh.frequency.setTargetAtTime(140 + rpm * 1100, t, 0.12); e.whg.gain.setTargetAtTime(0.05 * rpm * (0.4 + 0.6 * throttle), t, 0.15);
      e.irb.frequency.setTargetAtTime(420 + rpm * 1300, t, 0.1); e.irg.gain.setTargetAtTime(throttle * (0.05 + 0.12 * rpm), t, 0.06);
      if (throttle > 0.8 && e.lastThr < 0.3 && rpm < 0.5) this.#noiseHit(this.sfxBus, t, 0.35, 'lowpass', 300, 0.25);   // stab of the pedal: a bark from the exhaust
      e.lastThr = throttle;
    }
  }
  engineStop() {
    const e = this.engine; if (!e) return; this.engine = null;
    const t = this.ctx.currentTime;
    e.g.gain.setTargetAtTime(0.0001, t, 0.18);
    if (e.sample) { e.sample.stop(t + 1); return; }
    e.fire.frequency.setTargetAtTime(12, t, 0.25); e.fire2.frequency.setTargetAtTime(11, t, 0.25);   // winds down
    for (const o of [e.fire, e.fire2, e.sub, e.ex, e.rt, e.rtrem, e.wh, e.ir].filter(Boolean)) o.stop(t + 1.2);
    this.setSkid(0);
  }

  /** v1.1: continuous tire screech, level 0..1 (hard braking / sliding) */
  setSkid(level) {
    if (!this.ready) return; const ctx = this.ctx, t = ctx.currentTime;
    if (!this.skid) {
      if (level <= 0.01) return;
      const g = ctx.createGain(); g.gain.value = 0; g.connect(this.sfxBus);
      if (!this.#sample('tire_screech', { dest: g, loop: true })) {
        const n = this.#src(this.white, true);
        const b1 = ctx.createBiquadFilter(); b1.type = 'bandpass'; b1.frequency.value = 2100; b1.Q.value = 9;
        const b2 = ctx.createBiquadFilter(); b2.type = 'bandpass'; b2.frequency.value = 3300; b2.Q.value = 12;
        const wob = ctx.createOscillator(); wob.frequency.value = 7; const wd = ctx.createGain(); wd.gain.value = 160; wob.connect(wd).connect(b1.frequency);
        const sq = ctx.createOscillator(); sq.type = 'sawtooth'; sq.frequency.value = 1050; const sw = ctx.createOscillator(); sw.frequency.value = 9;
        const swd = ctx.createGain(); swd.gain.value = 40; sw.connect(swd).connect(sq.frequency); const sqg = ctx.createGain(); sqg.gain.value = 0.05;
        n.connect(b1).connect(g); n.connect(b2).connect(g); sq.connect(sqg).connect(b1);
        for (const o of [n, wob, sq, sw]) o.start(t);
      }
      this.skid = g;
    }
    this.skid.gain.setTargetAtTime(Math.min(1, level) * 0.5, t, level > this._skidLevel ? 0.03 : 0.12);
    this._skidLevel = level;
  }

  // ---- v1.2: indoors + doors ---------------------------------------------------------------------
  /** k = 0 outside … 1 inside: rain, wind and thunder become a muffled roar through the walls */
  setIndoor(k) {
    if (!this.ctx || Math.abs(k - (this._indoor ?? 0)) < 0.004) return;
    this._indoor = k; const t = this.ctx.currentTime;
    this.outdoor.frequency.setTargetAtTime(20000 * Math.pow(0.032, k), t, 0.08);
    this.outdoorGain.gain.setTargetAtTime(1 - 0.5 * k, t, 0.08);
  }

  #doorOut(distance) {
    const ctx = this.ctx, g = ctx.createGain(); g.gain.value = Math.max(0.05, 1 - distance) ** 1.3;
    const lp = ctx.createBiquadFilter(); lp.type = 'lowpass'; lp.frequency.value = 900 + 9000 * (1 - distance) ** 2;
    g.connect(lp).connect(this.sfxBus);
    if (distance > 0.15) { const w = ctx.createGain(); w.gain.value = 0.4 * distance; g.connect(w).connect(this.reverb); }
    return g;
  }

  /** hinge creak (stick-slip squeal) + latch */
  doorCreak(open = true, distance = 0) {
    if (!this.ready) return;
    const out = this.#doorOut(distance);
    if (this.#sample(open ? 'door_open' : 'door_close', { dest: out, gain: 0.9 })) return;
    const ctx = this.ctx, t = ctx.currentTime, dur = rand(0.55, 0.9);
    if (open) { this.#noiseHit(out, t, 0.03, 'bandpass', 2600, 0.35); this.#noiseHit(out, t + 0.01, 0.06, 'lowpass', 500, 0.3); }
    const o = ctx.createOscillator(); o.type = 'sawtooth';
    const f0 = rand(170, 260); o.frequency.setValueAtTime(f0, t + 0.05);
    o.frequency.linearRampToValueAtTime(f0 * (open ? 1.9 : 0.7), t + 0.05 + dur * 0.6); o.frequency.linearRampToValueAtTime(f0 * (open ? 1.4 : 1.1), t + 0.05 + dur);
    const jit = ctx.createOscillator(); jit.type = 'square'; jit.frequency.value = rand(23, 38);
    const am = ctx.createGain(); am.gain.value = 0.5; const jd = ctx.createGain(); jd.gain.value = 0.5; jit.connect(jd).connect(am.gain);
    const bp = ctx.createBiquadFilter(); bp.type = 'bandpass'; bp.frequency.value = 1100; bp.Q.value = 6;
    const bp2 = ctx.createBiquadFilter(); bp2.type = 'bandpass'; bp2.frequency.value = 2400; bp2.Q.value = 9;
    const g = ctx.createGain(); g.gain.setValueAtTime(0.0001, t); g.gain.exponentialRampToValueAtTime(0.16, t + 0.12); g.gain.setValueAtTime(0.16, t + dur * 0.7); g.gain.exponentialRampToValueAtTime(0.0001, t + 0.05 + dur);
    o.connect(am); am.connect(bp).connect(g); am.connect(bp2).connect(g); g.connect(out);
    o.start(t + 0.04); jit.start(t + 0.04); o.stop(t + dur + 0.2); jit.stop(t + dur + 0.2);
  }

  // ---- v1.5.1 streetlights ------------------------------------------------------------------------
  /** a shorting streetlight overhead: 120 Hz ballast buzz (level 0..1) + crackles when it drops out (spark = true) */
  lampBuzz(level, spark = false) {
    if (!this.ready) return;
    const ctx = this.ctx, t = ctx.currentTime;
    if (!this._buzz && level > 0.01) {
      const g = ctx.createGain(); g.gain.value = 0; g.connect(this.outdoor ?? this.sfxBus);
      const nodes = [];
      for (const [f, a, type] of [[120, 0.5, 'sawtooth'], [240, 0.22, 'square'], [360, 0.08, 'sawtooth']]) {
        const o = ctx.createOscillator(); o.type = type; o.frequency.value = f;
        const bp = ctx.createBiquadFilter(); bp.type = 'bandpass'; bp.frequency.value = f * 2.5; bp.Q.value = 1.2;
        const og = ctx.createGain(); og.gain.value = a; o.connect(bp).connect(og).connect(g); o.start(t); nodes.push(o);
      }
      this._buzz = { g, nodes, lastSpark: 0 };
    }
    const b = this._buzz; if (!b) return;
    b.g.gain.setTargetAtTime(0.05 * Math.max(0, level) * (spark ? 0.3 : 1), t, 0.05);
    if (spark && level > 0.05 && t - b.lastSpark > 0.09 && Math.random() < 0.5) {    // arcing crackle
      b.lastSpark = t;
      this.#noiseHit(this.outdoor ?? this.sfxBus, t, 0.02 + Math.random() * 0.03, 'highpass', 2500 + Math.random() * 3000, 0.12 * level);
    }
    if (level <= 0.01) { b.g.gain.setTargetAtTime(0, t, 0.1); for (const n of b.nodes) try { n.stop(t + 0.6); } catch { /* stopped */ } this._buzz = null; }
  }

  // ---- v1.5 police cruisers & riot armour ------------------------------------------------------
  /**
   * a cruiser's siren: two-tone American "wail" (slow rising / falling sweep) with a yelp edge. One loop per car,
   * kept up to date with its distance (0 near … 1 far: quieter and duller). on=false fades it out.
   */
  policeSiren(car, on, distance = 0) {
    if (!this.ready) return;
    const ctx = this.ctx, t = ctx.currentTime;
    this._sirens ??= new Map();
    let s = this._sirens.get(car);
    const vol = 0.42 * Math.max(0.04, 1 - distance) ** 1.4;
    if (!on) {
      if (!s) return; this._sirens.delete(car);
      s.g.gain.cancelScheduledValues(t); s.g.gain.setTargetAtTime(0, t, 0.15);
      for (const n of s.nodes) try { n.stop(t + 1.0); } catch { /* stopped */ }
      return;
    }
    if (s) { s.g.gain.setTargetAtTime(vol, t, 0.2); s.lp.frequency.setTargetAtTime(1200 + 7000 * (1 - distance) ** 2, t, 0.2); return; }
    const g = ctx.createGain(); g.gain.value = 0; g.gain.setTargetAtTime(vol, t, 0.1);
    const lp = ctx.createBiquadFilter(); lp.type = 'lowpass'; lp.frequency.value = 1200 + 7000 * (1 - distance) ** 2;
    g.connect(lp).connect(this.outdoor ?? this.sfxBus);
    const w = ctx.createGain(); w.gain.value = 0.25; lp.connect(w).connect(this.reverb);
    const nodes = [];
    const smp = this.#sample('siren', { dest: g, loop: true, gain: 1 });
    if (smp) nodes.push(smp);
    else {
      const lfo = ctx.createOscillator(); lfo.type = 'triangle'; lfo.frequency.value = 0.24;       // ~4 s rise and fall
      const depth = ctx.createGain(); depth.gain.value = 340; lfo.connect(depth);
      for (const [type, mul, a] of [['sawtooth', 1, 0.16], ['square', 2.003, 0.05]]) {
        const o = ctx.createOscillator(); o.type = type; o.frequency.value = 980 * mul;
        const dm = ctx.createGain(); dm.gain.value = mul; depth.connect(dm).connect(o.frequency);
        const bp = ctx.createBiquadFilter(); bp.type = 'bandpass'; bp.frequency.value = 1300; bp.Q.value = 0.7;
        const og = ctx.createGain(); og.gain.value = a; o.connect(bp).connect(og).connect(g); o.start(t); nodes.push(o);
      }
      lfo.start(t); nodes.push(lfo);
    }
    this._sirens.set(car, { g, lp, nodes });
  }

  /** a round bouncing off riot armour: a sharp metallic ping + whine */
  ricochet() {
    if (!this.ready) return; if (this.#sample('ricochet', { gain: 0.8 })) return;
    const ctx = this.ctx, t = ctx.currentTime;
    const o = ctx.createOscillator(); o.type = 'sine';
    const f = rand(2200, 3400); o.frequency.setValueAtTime(f, t); o.frequency.exponentialRampToValueAtTime(f * 0.45, t + 0.35);
    const g = ctx.createGain(); this.#env(g.gain, t, 0.002, 0.16, 0.38); o.connect(g).connect(this.sfxBus); o.start(t); o.stop(t + 0.45);
    this.#noiseHit(this.sfxBus, t, 0.05, 'highpass', 4200, 0.35);
    this.#noiseHit(this.sfxBus, t, 0.03, 'bandpass', 1600, 0.25);
  }

  // ---- v1.4 elevators ----------------------------------------------------------------------
  /** mechanical hum + cable whine while a cab moves (on = true starts, false fades out). distance 0..1 */
  elevatorHum(on, distance = 0) {
    if (!this.ready) return;
    const ctx = this.ctx, t = ctx.currentTime;
    if (!on) {
      const h = this._hum; this._hum = null; if (!h) return;
      h.g.gain.cancelScheduledValues(t); h.g.gain.setTargetAtTime(0, t, 0.12);
      for (const n of h.nodes) try { n.stop(t + 0.8); } catch { /* already stopped */ }
      return;
    }
    if (this._hum) { this._hum.g.gain.setTargetAtTime(0.5 * Math.max(0.08, 1 - distance), t, 0.2); return; }
    const g = ctx.createGain(); g.gain.value = 0; g.connect(this.sfxBus);
    g.gain.setTargetAtTime(0.5 * Math.max(0.08, 1 - distance), t, 0.25);
    const nodes = [];
    const smp = this.#sample('elevator_hum', { dest: g, loop: true });
    if (smp) nodes.push(smp);
    else {
      for (const [f, a, type] of [[49, 0.5, 'sawtooth'], [98.5, 0.22, 'sine'], [147, 0.08, 'triangle']]) {   // motor + mains harmonics
        const o = ctx.createOscillator(); o.type = type; o.frequency.value = f;
        const lp = ctx.createBiquadFilter(); lp.type = 'lowpass'; lp.frequency.value = 320;
        const og = ctx.createGain(); og.gain.value = a; o.connect(lp).connect(og).connect(g); o.start(t); nodes.push(o);
      }
      const n = this.#src(this.brown, true), bp = ctx.createBiquadFilter(); bp.type = 'bandpass'; bp.frequency.value = 220; bp.Q.value = 0.8;
      const ng = ctx.createGain(); ng.gain.value = 0.6; n.connect(bp).connect(ng).connect(g); n.start(t); nodes.push(n);
      const w = ctx.createOscillator(); w.type = 'sine'; w.frequency.value = 1180;                      // cable / guide-shoe whine
      const wl = ctx.createOscillator(); wl.frequency.value = 0.35; const wd = ctx.createGain(); wd.gain.value = 60; wl.connect(wd).connect(w.frequency);
      const wg = ctx.createGain(); wg.gain.value = 0.018; w.connect(wg).connect(g); w.start(t); wl.start(t); nodes.push(w, wl);
    }
    this._hum = { g, nodes };
  }

  /** the arrival chime – a loud two-tone ding that carries (distance 0..1) */
  elevatorDing(distance = 0) {
    if (!this.ready) return;
    const out = this.#doorOut(distance * 0.8);
    if (this.#sample('elevator_ding', { dest: out, gain: 1 })) return;
    const ctx = this.ctx, t = ctx.currentTime;
    for (const [f, at] of [[1318.5, 0], [1046.5, 0.32]]) {
      for (const [m, a, d] of [[1, 0.32, 1.6], [2.76, 0.08, 0.7], [5.4, 0.03, 0.35]]) {
        const o = ctx.createOscillator(); o.type = 'sine'; o.frequency.value = f * m;
        const g = ctx.createGain(); this.#env(g.gain, t + at, 0.003, a, d); o.connect(g).connect(out); o.start(t + at); o.stop(t + at + d + 0.1);
      }
    }
  }

  /** big knife-switch breaker: clunk + a buzz as the circuits come alive */
  breaker() {
    if (!this.ready) return;
    if (this.#sample('breaker', { gain: 1 })) return;
    const ctx = this.ctx, t = ctx.currentTime;
    const o = ctx.createOscillator(); o.frequency.setValueAtTime(160, t); o.frequency.exponentialRampToValueAtTime(50, t + 0.12);
    const g = ctx.createGain(); this.#env(g.gain, t, 0.002, 0.8, 0.16); o.connect(g).connect(this.sfxBus); o.start(t); o.stop(t + 0.25);
    this.#noiseHit(this.sfxBus, t, 0.06, 'bandpass', 2400, 0.5);
    const b = ctx.createOscillator(); b.type = 'sawtooth'; b.frequency.value = 60;
    const bl = ctx.createBiquadFilter(); bl.type = 'bandpass'; bl.frequency.value = 240; bl.Q.value = 3;
    const bg = ctx.createGain(); this.#env(bg.gain, t + 0.15, 0.05, 0.12, 0.9); b.connect(bl).connect(bg).connect(this.sfxBus); b.start(t + 0.15); b.stop(t + 1.2);
  }

  /** elevator buttons */
  button() { this.#tick(3100, 0.01, 0.2); }

  /** door meets the frame */
  doorShut(distance = 0) {
    if (!this.ready) return; const ctx = this.ctx, t = ctx.currentTime, out = this.#doorOut(distance);
    const o = ctx.createOscillator(); o.frequency.setValueAtTime(120, t); o.frequency.exponentialRampToValueAtTime(45, t + 0.15);
    const g = ctx.createGain(); this.#env(g.gain, t, 0.002, 0.7, 0.18); o.connect(g).connect(out); o.start(t); o.stop(t + 0.3);
    this.#noiseHit(out, t, 0.12, 'lowpass', 700, 0.6); this.#noiseHit(out, t + 0.03, 0.03, 'bandpass', 3000, 0.25);
  }

  /** a zombie slamming into a closed door – splinters more as the door weakens (frac = hp left) */
  doorBang(distance = 0, frac = 1) {
    if (!this.ready) return;
    const out = this.#doorOut(distance);
    if (this.#sample('door_bang', { dest: out, gain: 1, rate: 0.9 + Math.random() * 0.2 })) return;
    const ctx = this.ctx, t = ctx.currentTime;
    const o = ctx.createOscillator(); o.frequency.setValueAtTime(rand(85, 110), t); o.frequency.exponentialRampToValueAtTime(34, t + 0.28);
    const g = ctx.createGain(); this.#env(g.gain, t, 0.003, 1.2, 0.36);
    const sh = this.#shaper(4); o.connect(g).connect(sh).connect(out); o.start(t); o.stop(t + 0.45);
    this.#noiseHit(out, t, 0.32, 'lowpass', 600, 1.0);
    this.#noiseHit(out, t + 0.005, 0.08, 'bandpass', 1500, 0.45);
    const crack = 1 - frac;                                            // wood starts to give
    if (crack > 0.2) for (let i = 0; i < 1 + Math.floor(crack * 4); i++) this.#noiseHit(out, t + 0.02 + i * rand(0.02, 0.05), 0.04, 'bandpass', rand(1800, 3800), 0.25 + 0.4 * crack);
    this.#noiseHit(out, t + 0.06, 0.25, 'highpass', 4000, 0.06);       // dust / rattle
  }

  /** the door bursts in */
  doorBreak(distance = 0) {
    if (!this.ready) return;
    const out = this.#doorOut(distance);
    if (this.#sample('door_break', { dest: out, gain: 1.1 })) return;
    const ctx = this.ctx, t = ctx.currentTime;
    const o = ctx.createOscillator(); o.frequency.setValueAtTime(140, t); o.frequency.exponentialRampToValueAtTime(28, t + 0.5);
    const g = ctx.createGain(); this.#env(g.gain, t, 0.002, 1.5, 0.6); o.connect(g).connect(this.#shaper(6)).connect(out); o.start(t); o.stop(t + 0.7);
    this.#noiseHit(out, t, 0.7, 'lowpass', 1200, 1.2);
    for (let i = 0; i < 7; i++) this.#noiseHit(out, t + i * rand(0.015, 0.06), rand(0.03, 0.08), 'bandpass', rand(1500, 4500), rand(0.4, 0.8));
    this.#noiseHit(out, t + 0.35, 0.18, 'lowpass', 500, 0.5);          // door hits the wall
  }

  /** heavy body / wall impact */
  thud(wall = false) {
    if (!this.ready) return; const ctx = this.ctx, t = ctx.currentTime;
    const o = ctx.createOscillator(); o.frequency.setValueAtTime(wall ? 70 : 110, t); o.frequency.exponentialRampToValueAtTime(30, t + 0.3);
    const g = ctx.createGain(); this.#env(g.gain, t, 0.004, 1.0, 0.35); o.connect(g).connect(this.sfxBus); o.start(t); o.stop(t + 0.45);
    this.#noiseHit(this.sfxBus, t, 0.25, 'lowpass', wall ? 900 : 1300, 0.8);
    if (wall) this.clang(); else this.#noiseHit(this.sfxBus, t + 0.04, 0.2, 'bandpass', 2200, 0.2);
  }

  /** sprinter lock-on: raspy formant shriek with vocal fry */
  #screech(dest) {
    if (this.#sample('sprinter_shriek', { dest, gain: 1 })) return;
    this.#voice(dest, { f0: rand(260, 320), dur: 0.75, vowel: [[800, 1400, 2700], [500, 2300, 3200]], gain: 0.9, grit: 70, fry: 0.7, rise: 1.9, fall: 1.1, breath: 0.55 });
  }

  /** screamer: long blood-curdling shriek – positional, plus a distorted "in your head" layer */
  #scream(dest) {
    if (this.#sample('screamer', { dest, gain: 1.1 })) { this.#sample('screamer', { dest: this.sfxBus, gain: 0.3 }); return; }
    const ctx = this.ctx, t = ctx.currentTime, dur = 2.6;
    const head = ctx.createGain(); head.gain.value = 0.3; head.connect(this.sfxBus);
    for (const [f0, amt, d] of [[430, 1, dest], [645, 0.55, dest], [430, 0.5, head]]) {
      this.#voice(d, { f0, dur, vowel: [[650, 1100, 2900], [380, 2400, 3300], [700, 1200, 2600]], gain: 0.75 * amt, grit: 110, fry: 0.35, rise: 1.4, fall: 0.55, breath: 0.7, attack: 0.12 });
    }
    this.#noiseHit(dest, t, dur * 0.8, 'bandpass', 3000, 0.25);
  }

  // -----------------------------------------------------------------------------------
  // building blocks
  #bus(dry, wet) {
    const g = this.ctx.createGain(); g.gain.value = dry; g.connect(this.master);
    const s = this.ctx.createGain(); s.gain.value = wet; g.connect(s).connect(this.reverb);
    return g;
  }

  #noise(seconds, kind) {
    const ctx = this.ctx, n = Math.floor(ctx.sampleRate * seconds);
    const buf = ctx.createBuffer(2, n, ctx.sampleRate);
    for (let ch = 0; ch < 2; ch++) {
      const d = buf.getChannelData(ch); let last = 0;
      for (let i = 0; i < n; i++) {
        const w = Math.random() * 2 - 1;
        if (kind === 'brown') { last = (last + 0.02 * w) / 1.02; d[i] = last * 3.5; } else d[i] = w;
      }
    }
    return buf;
  }

  #impulse(seconds, decay) {
    const ctx = this.ctx, n = Math.floor(ctx.sampleRate * seconds), buf = ctx.createBuffer(2, n, ctx.sampleRate);
    for (let ch = 0; ch < 2; ch++) { const d = buf.getChannelData(ch); for (let i = 0; i < n; i++) d[i] = (Math.random() * 2 - 1) * Math.pow(1 - i / n, decay); }
    return buf;
  }

  #shaper(amount) {
    // odd length so silence maps exactly onto the curve's centre (an even length leaves a DC offset that never dies)
    const ws = this.ctx.createWaveShaper(), n = 1025, c = new Float32Array(n);
    for (let i = 0; i < n; i++) { const x = (i / (n - 1)) * 2 - 1; c[i] = ((1 + amount) * x) / (1 + amount * Math.abs(x)); }
    ws.curve = c; return ws;
  }

  #src(buf, loop = false) { const s = this.ctx.createBufferSource(); s.buffer = buf; s.loop = loop; return s; }

  #env(param, t, attack, peak, decay) {
    param.cancelScheduledValues(t);
    param.setValueAtTime(0.0001, t);
    param.exponentialRampToValueAtTime(Math.max(0.0002, peak), t + attack);
    param.exponentialRampToValueAtTime(0.0001, t + attack + decay);
  }

  #noiseHit(dest, t, dur, type, freq, peak) {
    const ctx = this.ctx, s = this.#src(this.white); const f = ctx.createBiquadFilter(); f.type = type; f.frequency.value = freq;
    const g = ctx.createGain(); this.#env(g.gain, t, 0.003, peak, dur);
    s.connect(f).connect(g).connect(dest); s.start(t, Math.random() * 1.5); s.stop(t + dur + 0.05);
  }

  #tick(freq, dur, peak, delay = 0) {
    if (!this.ready) return; const ctx = this.ctx, t = ctx.currentTime + delay;
    const o = ctx.createOscillator(); o.type = 'square'; o.frequency.value = freq;
    const g = ctx.createGain(); this.#env(g.gain, t, 0.001, peak * 0.3, dur); o.connect(g).connect(this.sfxBus); o.start(t); o.stop(t + dur + 0.05);
  }

  // ---- v1.8 countryside: open wind through grass and pines, crickets at night, owls, birds by day, a far coyote
  #countryBed() {
    const ctx = this.ctx, t = ctx.currentTime;
    const wind = ctx.createGain(); wind.gain.value = 0; wind.connect(this.ambBus);
    for (const [f, q, pan, rate] of [[260, 0.6, -0.7, 0.04], [620, 0.9, 0.7, 0.061], [1800, 2.2, 0, 0.09]]) {
      const s = this.#src(this.brown, true), bp = ctx.createBiquadFilter(); bp.type = 'bandpass'; bp.frequency.value = f; bp.Q.value = q;
      const lfo = ctx.createOscillator(); lfo.frequency.value = rate; const ld = ctx.createGain(); ld.gain.value = f * 0.5; lfo.connect(ld).connect(bp.frequency);
      const g = ctx.createGain(); g.gain.value = 0.5; const gl = ctx.createOscillator(); gl.frequency.value = rate * 0.6; const gd = ctx.createGain(); gd.gain.value = 0.45; gl.connect(gd).connect(g.gain);
      const p = ctx.createStereoPanner(); p.pan.value = pan;
      s.connect(bp).connect(g).connect(p).connect(wind); s.start(t, Math.random() * 5); lfo.start(t); gl.start(t);
    }
    // crickets: a 4.6 kHz carrier chopped into chirps (fast AM inside a slow AM), two of them out of step
    const crickets = ctx.createGain(); crickets.gain.value = 0; crickets.connect(this.ambBus);
    for (const [f, chirp, pulse, pan] of [[4600, 2.2, 32, -0.5], [4380, 1.7, 28, 0.6]]) {
      const o = ctx.createOscillator(); o.frequency.value = f;
      const a = ctx.createGain(); a.gain.value = 0; const p1 = ctx.createOscillator(); p1.type = 'square'; p1.frequency.value = pulse; const p1g = ctx.createGain(); p1g.gain.value = 0.5; p1.connect(p1g).connect(a.gain);
      const b = ctx.createGain(); b.gain.value = 0; const c1 = ctx.createOscillator(); c1.type = 'square'; c1.frequency.value = chirp; const c1g = ctx.createGain(); c1g.gain.value = 0.5; c1.connect(c1g).connect(b.gain);
      const p = ctx.createStereoPanner(); p.pan.value = pan;
      o.connect(a).connect(b).connect(p).connect(crickets); for (const n of [o, p1, c1]) n.start(t + Math.random());
    }
    this.countryBed = { wind, crickets, birds: 0 };
  }
  #owl() {   // hoo… hoo-hoo
    const ctx = this.ctx, t0 = ctx.currentTime, pan = ctx.createStereoPanner(); pan.pan.value = rand(-0.9, 0.9); pan.connect(this.ambBus);
    const w = ctx.createGain(); w.gain.value = 0.5; pan.connect(w).connect(this.reverb);
    for (const [d, len] of [[0, 0.45], [0.7, 0.18], [0.95, 0.5]]) {
      const t = t0 + d, o = ctx.createOscillator(); o.frequency.setValueAtTime(390, t); o.frequency.linearRampToValueAtTime(370, t + len);
      const g = ctx.createGain(); this.#env(g.gain, t, 0.06, 0.05, len); o.connect(g).connect(pan); o.start(t); o.stop(t + len + 0.1);
    }
  }
  #bird() {   // a short sparrow-ish trill
    const ctx = this.ctx, t0 = ctx.currentTime, pan = ctx.createStereoPanner(); pan.pan.value = rand(-1, 1); pan.connect(this.ambBus);
    const n = 3 + Math.floor(Math.random() * 5), f0 = rand(2800, 4200);
    for (let i = 0; i < n; i++) {
      const t = t0 + i * 0.075, o = ctx.createOscillator(); o.frequency.setValueAtTime(f0 * rand(0.9, 1.1), t); o.frequency.exponentialRampToValueAtTime(f0 * rand(1.2, 1.5), t + 0.05);
      const g = ctx.createGain(); this.#env(g.gain, t, 0.005, 0.018, 0.05); o.connect(g).connect(pan); o.start(t); o.stop(t + 0.08);
    }
  }
  #coyote() {   // a far, wavering yip-howl, mostly reverb
    const ctx = this.ctx, t = ctx.currentTime, o = ctx.createOscillator(); o.type = 'triangle';
    o.frequency.setValueAtTime(520, t); o.frequency.linearRampToValueAtTime(880, t + 0.6); o.frequency.linearRampToValueAtTime(760, t + 1.6); o.frequency.exponentialRampToValueAtTime(420, t + 2.4);
    const vib = ctx.createOscillator(); vib.frequency.value = 6; const vd = ctx.createGain(); vd.gain.value = 18; vib.connect(vd).connect(o.frequency);
    const g = ctx.createGain(); this.#env(g.gain, t, 0.3, 0.012, 2.2); const pan = ctx.createStereoPanner(); pan.pan.value = rand(-1, 1);
    o.connect(g).connect(pan); pan.connect(this.reverb); const d = ctx.createGain(); d.gain.value = 0.3; pan.connect(d).connect(this.ambBus);
    o.start(t); vib.start(t); o.stop(t + 2.6); vib.stop(t + 2.6);
  }

  #ambience() {
    const ctx = this.ctx, t = ctx.currentTime;
    // wind: two brown-noise layers through drifting band-passes, slowly panned
    this.windGain = ctx.createGain(); this.windGain.gain.value = 0.1; this.windGain.connect(this.ambBus);
    for (const [f, q, pan, rate] of [[380, 0.8, -0.5, 0.05], [900, 1.6, 0.6, 0.083]]) {
      const s = this.#src(this.brown, true);
      const bp = ctx.createBiquadFilter(); bp.type = 'bandpass'; bp.frequency.value = f; bp.Q.value = q;
      const lfo = ctx.createOscillator(); lfo.frequency.value = rate; const ld = ctx.createGain(); ld.gain.value = f * 0.6; lfo.connect(ld).connect(bp.frequency);
      const gl = ctx.createOscillator(); gl.frequency.value = rate * 0.7; const gd = ctx.createGain(); gd.gain.value = 0.35;
      const g = ctx.createGain(); g.gain.value = 0.6; gl.connect(gd).connect(g.gain);
      const p = ctx.createStereoPanner(); p.pan.value = pan;
      s.connect(bp).connect(g).connect(p).connect(this.windGain);
      s.start(t, Math.random() * 4); lfo.start(t); gl.start(t);
    }
    // sub drone: slightly detuned saws, heavily low-passed
    this.droneGain = ctx.createGain(); this.droneGain.gain.value = 0.03; this.droneGain.connect(this.ambBus);
    const lp = ctx.createBiquadFilter(); lp.type = 'lowpass'; lp.frequency.value = 150; lp.Q.value = 3;
    lp.connect(this.droneGain);
    for (const [f, type] of [[43.65, 'sawtooth'], [43.9, 'sawtooth'], [65.4, 'sine'], [92.5, 'triangle']]) {
      const o = ctx.createOscillator(); o.type = type; o.frequency.value = f;
      const g = ctx.createGain(); g.gain.value = type === 'sine' ? 0.6 : 0.35;
      o.connect(g).connect(lp); o.start(t);
    }
    const sweep = ctx.createOscillator(); sweep.frequency.value = 0.03; const sd = ctx.createGain(); sd.gain.value = 60; sweep.connect(sd).connect(lp.frequency); sweep.start(t);
    // v1.1 city wind: a deep low gust layer rolling between the buildings + a thin whistle through the alleys
    if (!this.#sample('wind_loop', { dest: this.windGain, loop: true, gain: 1.2 })) {
      const lo = this.#src(this.brown, true), llp = ctx.createBiquadFilter(); llp.type = 'lowpass'; llp.frequency.value = 140;
      const lg = ctx.createGain(); lg.gain.value = 1.1; const gust = ctx.createOscillator(); gust.frequency.value = 0.045; const gd = ctx.createGain(); gd.gain.value = 0.6;
      gust.connect(gd).connect(lg.gain); lo.connect(llp).connect(lg).connect(this.windGain); lo.start(t, Math.random() * 5); gust.start(t);
      const wh = this.#src(this.white, true), wbp = ctx.createBiquadFilter(); wbp.type = 'bandpass'; wbp.frequency.value = 1100; wbp.Q.value = 22;
      const wl = ctx.createOscillator(); wl.frequency.value = 0.07; const wld = ctx.createGain(); wld.gain.value = 380; wl.connect(wld).connect(wbp.frequency);
      const wg = ctx.createGain(); wg.gain.value = 0.0; const wgl = ctx.createOscillator(); wgl.frequency.value = 0.031; const wgd = ctx.createGain(); wgd.gain.value = 0.22; wgl.connect(wgd).connect(wg.gain);
      const pan = ctx.createStereoPanner(); pan.pan.value = 0.3;
      wh.connect(wbp).connect(wg).connect(pan).connect(this.windGain); wh.start(t, Math.random()); wl.start(t); wgl.start(t);
    }
  }

  /** far-off siren winding down somewhere across the city */
  #distantSiren() {
    if (this.#sample('siren', { dest: this.reverb, gain: 0.25 })) return;
    const ctx = this.ctx, t = ctx.currentTime, dur = rand(6, 10);
    const o = ctx.createOscillator(); o.type = 'triangle';
    const lfo = ctx.createOscillator(); lfo.frequency.setValueAtTime(rand(0.2, 0.35), t); const ld = ctx.createGain(); ld.gain.value = 260; lfo.connect(ld).connect(o.frequency);
    o.frequency.setValueAtTime(820, t); o.frequency.linearRampToValueAtTime(560, t + dur);      // battery dying
    const lp = ctx.createBiquadFilter(); lp.type = 'lowpass'; lp.frequency.value = 1400;
    const g = ctx.createGain(); g.gain.setValueAtTime(0.0001, t); g.gain.exponentialRampToValueAtTime(0.018, t + 1.5); g.gain.exponentialRampToValueAtTime(0.0001, t + dur);
    const p = ctx.createStereoPanner(); p.pan.value = rand(-1, 1);
    o.connect(lp).connect(g).connect(p); p.connect(this.reverb); const d = ctx.createGain(); d.gain.value = 0.4; p.connect(d).connect(this.ambBus);
    o.start(t); lfo.start(t); o.stop(t + dur + 0.1); lfo.stop(t + dur + 0.1);
  }

  /** single rain drip off an awning / fire escape (metal or puddle) */
  #drip() {
    const ctx = this.ctx, t = ctx.currentTime, metal = Math.random() < 0.35;
    const o = ctx.createOscillator(); o.type = 'sine'; const f = metal ? rand(2200, 3800) : rand(900, 1600);
    o.frequency.setValueAtTime(f, t); o.frequency.exponentialRampToValueAtTime(f * (metal ? 0.9 : 1.6), t + 0.06);
    const g = ctx.createGain(); this.#env(g.gain, t, 0.002, 0.04 * (0.4 + this.rainLevel), metal ? 0.25 : 0.07);
    const p = ctx.createStereoPanner(); p.pan.value = rand(-1, 1);
    o.connect(g).connect(p).connect(this.ambBus); o.start(t); o.stop(t + 0.35);
  }

  #metalGroan() {
    const ctx = this.ctx, t = ctx.currentTime, dur = rand(2.8, 5);
    const f0 = rand(85, 170);
    const car = ctx.createOscillator(); car.type = 'triangle';
    car.frequency.setValueAtTime(f0, t); car.frequency.linearRampToValueAtTime(f0 * rand(0.78, 0.9), t + dur);
    const mod = ctx.createOscillator(); mod.frequency.value = f0 * 1.414; const md = ctx.createGain(); md.gain.value = f0 * rand(0.6, 1.4);
    mod.connect(md).connect(car.frequency);
    const bp = ctx.createBiquadFilter(); bp.type = 'bandpass'; bp.frequency.value = rand(500, 1300); bp.Q.value = 7;
    const g = ctx.createGain(); g.gain.setValueAtTime(0.0001, t); g.gain.exponentialRampToValueAtTime(0.06, t + dur * 0.35); g.gain.exponentialRampToValueAtTime(0.0001, t + dur);
    const p = ctx.createStereoPanner(); p.pan.value = rand(-0.9, 0.9);
    car.connect(bp).connect(g).connect(p); p.connect(this.reverb); const dry = ctx.createGain(); dry.gain.value = 0.3; p.connect(dry).connect(this.ambBus);
    car.start(t); mod.start(t); car.stop(t + dur + 0.1); mod.stop(t + dur + 0.1);
  }

  #creak() {
    const ctx = this.ctx, t = ctx.currentTime, dur = rand(0.6, 1.4);
    const o = ctx.createOscillator(); o.type = 'sawtooth';
    const f = rand(160, 320); o.frequency.setValueAtTime(f, t);
    for (let k = 1; k < 10; k++) o.frequency.linearRampToValueAtTime(f * rand(0.8, 1.25), t + (dur * k) / 10);
    const trem = ctx.createOscillator(); trem.type = 'square'; trem.frequency.value = rand(18, 40);
    const tg = ctx.createGain(); tg.gain.value = 0.5; const amp = ctx.createGain(); amp.gain.value = 0.5; trem.connect(tg).connect(amp.gain);
    const bp = ctx.createBiquadFilter(); bp.type = 'bandpass'; bp.frequency.value = rand(700, 1400); bp.Q.value = 9;
    const g = ctx.createGain(); this.#env(g.gain, t, dur * 0.3, 0.05, dur * 0.7);
    const p = ctx.createStereoPanner(); p.pan.value = rand(-1, 1);
    o.connect(amp).connect(bp).connect(g).connect(p).connect(this.ambBus);
    o.start(t); trem.start(t); o.stop(t + dur + 0.1); trem.stop(t + dur + 0.1);
  }

  #distantHowl() {
    const ctx = this.ctx, t = ctx.currentTime, dur = rand(2.5, 4);
    const o = ctx.createOscillator(); o.type = 'sawtooth';
    o.frequency.setValueAtTime(rand(150, 200), t); o.frequency.linearRampToValueAtTime(rand(260, 330), t + dur * 0.4); o.frequency.linearRampToValueAtTime(rand(110, 150), t + dur);
    const f1 = ctx.createBiquadFilter(); f1.type = 'bandpass'; f1.frequency.value = 650; f1.Q.value = 6;
    const g = ctx.createGain(); g.gain.setValueAtTime(0.0001, t); g.gain.exponentialRampToValueAtTime(0.035, t + dur * 0.3); g.gain.exponentialRampToValueAtTime(0.0001, t + dur);
    const p = ctx.createStereoPanner(); p.pan.value = rand(-1, 1);
    o.connect(f1).connect(g).connect(p).connect(this.reverb);
    o.start(t); o.stop(t + dur + 0.1);
  }

  #step(dest, run) {
    const t = this.ctx.currentTime;
    this.#noiseHit(dest, t, run ? 0.09 : 0.13, 'lowpass', run ? 420 : 300, run ? 0.9 : 0.5);
    if (Math.random() < 0.5) this.#noiseHit(dest, t + 0.02, 0.05, 'bandpass', 2500, run ? 0.12 : 0.06);  // gravel scuff
  }

  /**
   * v1.1 – the organic voice engine used by every zombie sound:
   *   two detuned saws (+ a sub an octave down) with pitch drift & jitter → vocal-fry amplitude roughness →
   *   waveshaper grit → a 3-formant vowel bank that morphs between vowels → envelope. Breath noise rides along.
   */
  #voice(dest, { f0, dur, vowel, gain = 0.5, grit = 20, fry = 0.5, rise = 1.15, fall = 0.8, breath = 0.35, sub = 0, attack = null }) {
    const ctx = this.ctx, t = ctx.currentTime;
    const src = ctx.createGain(); src.gain.value = 0.5;
    const oscs = [];
    for (const det of [1, 1.013]) {
      const o = ctx.createOscillator(); o.type = 'sawtooth';
      o.frequency.setValueAtTime(f0 * det, t);
      o.frequency.linearRampToValueAtTime(f0 * det * rise, t + dur * 0.28);
      o.frequency.linearRampToValueAtTime(f0 * det * fall, t + dur);
      o.connect(src); oscs.push(o);
    }
    const jit = ctx.createOscillator(); jit.frequency.value = rand(5, 9); const jd = ctx.createGain(); jd.gain.value = f0 * 0.06; jit.connect(jd);
    for (const o of oscs) jd.connect(o.frequency);
    if (sub) { const s2 = ctx.createOscillator(); s2.type = 'triangle'; s2.frequency.setValueAtTime(f0 / 2, t); s2.frequency.linearRampToValueAtTime(f0 / 2 * fall, t + dur); const sg = ctx.createGain(); sg.gain.value = sub; s2.connect(sg).connect(src); oscs.push(s2); }
    // vocal fry: fast irregular amplitude roughness
    const fryG = ctx.createGain(); fryG.gain.value = 1 - fry * 0.5;
    const fo = ctx.createOscillator(); fo.type = 'square'; fo.frequency.value = rand(26, 46); const fd = ctx.createGain(); fd.gain.value = fry * 0.5; fo.connect(fd).connect(fryG.gain);
    src.connect(fryG);
    const n = this.#src(this.white), nb = ctx.createBiquadFilter(); nb.type = 'bandpass'; nb.frequency.value = 1800; nb.Q.value = 0.7;
    const ng = ctx.createGain(); ng.gain.value = breath; n.connect(nb).connect(ng).connect(fryG);
    const sh = this.#shaper(grit); fryG.connect(sh);
    // formant bank (parallel band-passes) gliding from the first vowel to the last
    const env = ctx.createGain(); this.#env(env.gain, t, attack ?? Math.min(0.12, dur * 0.18), gain, dur);
    const amps = [1, 0.7, 0.35];
    for (let k = 0; k < 3; k++) {
      const f = ctx.createBiquadFilter(); f.type = 'bandpass'; f.Q.value = [5, 7, 9][k];
      f.frequency.setValueAtTime(vowel[0][k], t);
      vowel.slice(1).forEach((v, i) => f.frequency.linearRampToValueAtTime(v[k], t + dur * (i + 1) / (vowel.length - 1 || 1)));
      const a = ctx.createGain(); a.gain.value = amps[k] * 2.2;
      sh.connect(f).connect(a).connect(env);
    }
    const lowBody = ctx.createBiquadFilter(); lowBody.type = 'lowpass'; lowBody.frequency.value = 420;
    const lb = ctx.createGain(); lb.gain.value = 0.35; sh.connect(lowBody).connect(lb).connect(env);   // chest resonance
    env.connect(dest);
    const end = t + dur + 0.15;
    for (const o of [...oscs, jit, fo]) { o.start(t); o.stop(end); }
    n.start(t, Math.random()); n.stop(end);
  }

  /** zombie voice by kind – guttural moans, wet snarls, attack shrieks */
  #vocal(dest, kind, vol = 1) {
    const name = { moan: 'zombie_moan', snarl: 'zombie_snarl', shriek: 'zombie_attack' }[kind];
    if (this.#sample(name, { dest, gain: vol, rate: 0.9 + Math.random() * 0.2 })) return;
    if (kind === 'moan') this.#voice(dest, { f0: rand(62, 88), dur: rand(1.4, 2.6), vowel: [[420, 850, 2300], [330, 700, 2350], [520, 900, 2200]], gain: 0.42 * vol, grit: 8, fry: 0.75, rise: 1.12, fall: 0.78, breath: 0.45, sub: 0.6 });
    else if (kind === 'snarl') {
      this.#voice(dest, { f0: rand(95, 130), dur: rand(0.5, 0.85), vowel: [[700, 1200, 2600], [620, 1050, 2500]], gain: 0.62 * vol, grit: 35, fry: 0.9, rise: 1.3, fall: 0.7, breath: 0.7, sub: 0.4 });
      this.#noiseHit(dest, this.ctx.currentTime + 0.05, 0.35, 'bandpass', 600, 0.18 * vol);   // wet gargle
    } else this.#voice(dest, { f0: rand(170, 230), dur: 0.6, vowel: [[750, 1250, 2700], [820, 1400, 2900]], gain: 0.75 * vol, grit: 55, fry: 0.6, rise: 1.5, fall: 0.85, breath: 0.6 });
  }

  #breath(dest) {
    const t = this.ctx.currentTime;
    this.#noiseHit(dest, t, 1.1, 'bandpass', 700, 0.08);
    this.#noiseHit(dest, t + 1.4, 0.9, 'bandpass', 520, 0.06);
  }

  // ---- v3.0.3: feeding, crawling, bloaters, herds ----------------------------------------------------------------------
  /** wet tearing and chewing */
  #chew(dest) {
    const t = this.ctx.currentTime;
    this.#noiseHit(dest, t, 0.16, 'bandpass', 900 + Math.random() * 500, 0.35);
    this.#noiseHit(dest, t + 0.12, 0.1, 'lowpass', 380, 0.4);
    if (Math.random() < 0.4) this.#noiseHit(dest, t + 0.25, 0.22, 'bandpass', 1800, 0.18);   // a rip
  }
  /** a body dragged over the ground */
  #drag(dest) {
    const t = this.ctx.currentTime;
    this.#noiseHit(dest, t, 0.42, 'lowpass', 520, 0.45); this.#noiseHit(dest, t + 0.05, 0.3, 'bandpass', 2200, 0.08);
  }
  /** wet bubbling from a bloater */
  #bubble(dest) {
    const ctx = this.ctx, t = ctx.currentTime;
    for (let i = 0; i < 4; i++) { const o = ctx.createOscillator(), g = ctx.createGain(), at = t + i * rand(0.06, 0.14); o.type = 'sine'; o.frequency.setValueAtTime(rand(140, 260), at); o.frequency.exponentialRampToValueAtTime(rand(60, 90), at + 0.12); this.#env(g.gain, at, 0.01, 0.28, 0.14); o.connect(g).connect(dest); o.start(at); o.stop(at + 0.2); }
  }
  /** a bloater bursts (distance 0..1: 0 = on top of you) */
  burst(distance = 0.3) {
    if (!this.ready) return; const t = this.ctx.currentTime, k = 1 - Math.min(1, distance);
    this.#noiseHit(this.sfxBus, t, 0.5, 'lowpass', 260, 0.9 * k + 0.1); this.#noiseHit(this.sfxBus, t + 0.02, 0.35, 'bandpass', 1400, 0.35 * k);
    for (let i = 0; i < 6; i++) this.#noiseHit(this.sfxBus, t + 0.25 + i * rand(0.05, 0.15), 0.08, 'bandpass', rand(600, 1600), 0.12 * k);   // spatter
  }
  /** a herd nearby: a low, many-throated groan, louder the closer it is (level 0..1, at: its centre) */
  herd(level, at) {
    if (!this.ready) return;
    const ctx = this.ctx, t = ctx.currentTime;
    if (!this._herdBed && level > 0.01) {
      const p = ctx.createPanner(); Object.assign(p, { panningModel: 'HRTF', distanceModel: 'inverse', refDistance: 18, maxDistance: 220, rolloffFactor: 0.8 }); p.connect(this.zBus);
      const g = ctx.createGain(); g.gain.value = 0; g.connect(p);
      const f = ctx.createBiquadFilter(); f.type = 'bandpass'; f.frequency.value = 220; f.Q.value = 0.7; f.connect(g);
      const n = this.#src(this.white); n.loop = true; n.connect(f); n.start();
      const voices = [72, 81, 95, 103].map((hz) => { const o = ctx.createOscillator(); o.type = 'sawtooth'; o.frequency.value = hz; const og = ctx.createGain(); og.gain.value = 0.05; o.connect(og).connect(f); o.start(); return o; });
      this._herdBed = { p, g, n, voices };
    }
    const B = this._herdBed; if (!B) return;
    B.g.gain.setTargetAtTime(0.32 * level, t, 1.2);
    if (at) { if (B.p.positionX) { B.p.positionX.setTargetAtTime(at.x, t, 0.3); B.p.positionY.setTargetAtTime((at.y ?? 0) + 1.5, t, 0.3); B.p.positionZ.setTargetAtTime(at.z, t, 0.3); } else B.p.setPosition(at.x, (at.y ?? 0) + 1.5, at.z); }
    for (const o of B.voices) o.frequency.setTargetAtTime(o.frequency.value * (0.97 + Math.random() * 0.06), t, 0.8);
  }
  #gurgle(dest) {
    if (this.#sample('zombie_death', { dest })) return;
    const ctx = this.ctx, t = ctx.currentTime;
    const o = ctx.createOscillator(); o.type = 'sawtooth'; o.frequency.setValueAtTime(110, t); o.frequency.exponentialRampToValueAtTime(45, t + 1.2);
    const am = ctx.createOscillator(); am.frequency.value = 14; const ad = ctx.createGain(); ad.gain.value = 0.5; const amp = ctx.createGain(); amp.gain.value = 0.5; am.connect(ad).connect(amp.gain);
    const f = ctx.createBiquadFilter(); f.type = 'lowpass'; f.frequency.value = 600;
    const g = ctx.createGain(); this.#env(g.gain, t, 0.05, 0.4, 1.2);
    o.connect(amp).connect(f).connect(g).connect(dest); o.start(t); am.start(t); o.stop(t + 1.4); am.stop(t + 1.4);
  }

  #heartbeat(vol) {
    const ctx = this.ctx, t = ctx.currentTime;
    for (const [dt, a] of [[0, 1], [0.17, 0.7]]) {
      const o = ctx.createOscillator(); o.type = 'sine';
      o.frequency.setValueAtTime(62, t + dt); o.frequency.exponentialRampToValueAtTime(38, t + dt + 0.14);
      const g = ctx.createGain(); this.#env(g.gain, t + dt, 0.012, 0.9 * a * vol, 0.16);
      const lp = ctx.createBiquadFilter(); lp.type = 'lowpass'; lp.frequency.value = 140;
      o.connect(lp).connect(g).connect(this.master); o.start(t + dt); o.stop(t + dt + 0.25);
    }
  }
}
