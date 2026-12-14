// AudioDirector.js – 100 % procedural Web Audio: no sound files.
//   • ambient horror bed: wind, low drone, distant metallic groans, wood creaks (denser at night)
//   • positional (HRTF) zombie footsteps, moans, snarls and sleeper breathing – louder as they close in
//   • jump-scare stinger (dissonant cluster + screech + sub hit) and low-health heartbeat
//   • small SFX: swing, flesh hit, metal clang, crash, flashlight click, rucksack, UI
import * as THREE from 'three';

const rand = (a, b) => a + Math.random() * (b - a);

export class AudioDirector {
  constructor() {
    this.ctx = null;
    this.night = 0;           // 0..1 from the day/night cycle
    this.voices = new Map();  // zombie -> { panner, stepT, vocalT, lastState }
    this.volume = 0.9;
    this.vol = { master: 0.9, sfx: 1, ambience: 1 };   // Phase 8: Settings menu
    this._fwd = new THREE.Vector3(); this._up = new THREE.Vector3();
  }

  /** Must be called from a user gesture (click / key). Safe to call repeatedly. */
  start() {
    if (this.ctx) { if (this.ctx.state !== 'running') this.ctx.resume(); return; }
    const AC = window.AudioContext || window.webkitAudioContext;
    if (!AC) return;
    const ctx = this.ctx = new AC();
    this.master = ctx.createGain(); this.master.gain.value = this.volume;
    const comp = ctx.createDynamicsCompressor();
    comp.threshold.value = -16; comp.knee.value = 10; comp.ratio.value = 5; comp.attack.value = 0.004; comp.release.value = 0.25;
    this.master.connect(comp).connect(ctx.destination);

    this.reverb = ctx.createConvolver(); this.reverb.buffer = this.#impulse(3.2, 2.6);
    this.wet = ctx.createGain(); this.wet.gain.value = 0.55;
    this.reverb.connect(this.wet).connect(this.master);

    this.ambBus = this.#bus(0.9, 0.5);
    this.sfxBus = this.#bus(1.0, 0.25);
    this.zBus = this.#bus(1.0, 0.35);
    this.setVolumes(this.vol);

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
    const busy = 1 + this.night * 1.5;
    if (t > this._nextGroan) { this.#metalGroan(); this._nextGroan = t + rand(9, 22) / busy; }
    if (t > this._nextCreak) { this.#creak(); this._nextCreak = t + rand(8, 20) / busy; }
    if (t > this._nextHowl) { if (this.night > 0.4) this.#distantHowl(); this._nextHowl = t + rand(20, 45); }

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
        if (v.stepT <= 0) { this.#step(v.panner, z.speed > 2); v.stepT = z.speed > 2 ? rand(0.27, 0.34) : rand(0.55, 0.75); }
      }
      // vocals by state
      v.vocalT -= dt;
      if (v.vocalT <= 0) {
        if (z.state === 'Scream') { v.vocalT = 1; }
        else if (z.state === 'Chase') { this.#vocal(v.panner, z.type === 'sprinter' ? 'shriek' : 'snarl'); v.vocalT = z.type === 'sprinter' ? rand(0.8, 1.6) : rand(1.3, 2.6); }
        else if (z.state === 'Investigate') { this.#vocal(v.panner, 'moan'); v.vocalT = rand(3, 6); }
        else if (z.state === 'Sleep') { this.#breath(v.panner); v.vocalT = rand(4, 8); }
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

  click() { this.#tick(2600, 0.012, 0.25); this.#tick(1800, 0.02, 0.15, 0.05); }
  ui() { this.#tick(900, 0.05, 0.12); }

  swing() {
    if (!this.ready) return; const ctx = this.ctx, t = ctx.currentTime;
    const src = this.#src(this.white); const bp = ctx.createBiquadFilter(); bp.type = 'bandpass'; bp.Q.value = 2;
    bp.frequency.setValueAtTime(500, t); bp.frequency.exponentialRampToValueAtTime(2600, t + 0.14); bp.frequency.exponentialRampToValueAtTime(700, t + 0.3);
    const g = ctx.createGain(); this.#env(g.gain, t, 0.06, 0.35, 0.26);
    src.connect(bp).connect(g).connect(this.sfxBus); src.start(t); src.stop(t + 0.4);
  }

  hitFlesh(head = false) {
    if (!this.ready) return; const ctx = this.ctx, t = ctx.currentTime;
    const o = ctx.createOscillator(); o.frequency.setValueAtTime(head ? 120 : 95, t); o.frequency.exponentialRampToValueAtTime(40, t + 0.18);
    const g = ctx.createGain(); this.#env(g.gain, t, 0.003, 0.9, 0.22); o.connect(g).connect(this.sfxBus); o.start(t); o.stop(t + 0.3);
    this.#noiseHit(this.sfxBus, t, 0.22, 'lowpass', head ? 1400 : 900, 0.55);
    this.#noiseHit(this.sfxBus, t + 0.03, 0.15, 'bandpass', 2400, 0.12);   // wet crunch
  }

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
  /** 9mm shot: sharp crack + chest thump + long street echo */
  gunshot() {
    if (!this.ready) return; const ctx = this.ctx, t = ctx.currentTime;
    this.#noiseHit(this.sfxBus, t, 0.06, 'highpass', 1800, 1.0);                 // crack
    this.#noiseHit(this.sfxBus, t, 0.22, 'lowpass', 1400, 1.0);                  // body
    const o = ctx.createOscillator(); o.frequency.setValueAtTime(140, t); o.frequency.exponentialRampToValueAtTime(40, t + 0.18);
    const g = ctx.createGain(); this.#env(g.gain, t, 0.002, 1.0, 0.2); o.connect(g).connect(this.sfxBus); o.start(t); o.stop(t + 0.3);
    const echo = ctx.createGain(); echo.gain.value = 0.9; echo.connect(this.reverb);      // slap-back down the street
    this.#noiseHit(echo, t + 0.02, 0.5, 'bandpass', 900, 0.6);
    this.#noiseHit(echo, t + 0.32, 0.6, 'lowpass', 600, 0.25);
  }
  dryFire() { this.#tick(3200, 0.015, 0.35); }

  // ---- Phase 6: followers + radio -----------------------------------------------------
  /** someone else's 9mm: quieter with distance (0..1 = near..far), more of it is echo */
  gunshotAt(distance = 0.3) {
    if (!this.ready) return; const t = this.ctx.currentTime, k = Math.max(0.08, 1 - distance);
    this.#noiseHit(this.sfxBus, t, 0.05, 'highpass', 1500, 0.7 * k * k);
    this.#noiseHit(this.sfxBus, t, 0.2, 'lowpass', 1000 + 600 * k, 0.75 * k);
    const echo = this.ctx.createGain(); echo.gain.value = 0.9; echo.connect(this.reverb);
    this.#noiseHit(echo, t + 0.03, 0.5, 'bandpass', 800, 0.35 + 0.25 * k);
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
  /** 12-gauge: deep boom, long low tail */
  shotgun() {
    if (!this.ready) return; const ctx = this.ctx, t = ctx.currentTime;
    this.#noiseHit(this.sfxBus, t, 0.08, 'highpass', 1200, 1.0);
    this.#noiseHit(this.sfxBus, t, 0.45, 'lowpass', 900, 1.2);
    const o = ctx.createOscillator(); o.frequency.setValueAtTime(95, t); o.frequency.exponentialRampToValueAtTime(30, t + 0.3);
    const g = ctx.createGain(); this.#env(g.gain, t, 0.002, 1.3, 0.35); o.connect(g).connect(this.sfxBus); o.start(t); o.stop(t + 0.4);
    const echo = ctx.createGain(); echo.gain.value = 1; echo.connect(this.reverb);
    this.#noiseHit(echo, t + 0.03, 0.8, 'lowpass', 700, 0.8); this.#noiseHit(echo, t + 0.45, 0.9, 'lowpass', 450, 0.35);
  }
  /** pump: ka-chunk */
  pump(delay = 0.08) {
    if (!this.ready) return; const t = this.ctx.currentTime + delay;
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

  /** thunder: `distance` 0 (overhead crack) .. 1 (far rumble) */
  thunder(distance = 0.5) {
    if (!this.ready) return; const ctx = this.ctx, t = ctx.currentTime;
    const dur = 3 + distance * 3;
    const src = this.#src(this.brown); const lp = ctx.createBiquadFilter(); lp.type = 'lowpass';
    lp.frequency.setValueAtTime(distance < 0.3 ? 2400 : 900, t); lp.frequency.exponentialRampToValueAtTime(120, t + dur);
    const g = ctx.createGain(); g.gain.setValueAtTime(0.0001, t);
    g.gain.exponentialRampToValueAtTime(1.6 - distance * 0.8, t + (distance < 0.3 ? 0.03 : 0.4));
    // rolling: a few re-swells
    for (let k = 1; k < 4; k++) g.gain.exponentialRampToValueAtTime((1.2 - distance * 0.6) / (k + 0.5), t + k * dur / 4.5);
    g.gain.exponentialRampToValueAtTime(0.0001, t + dur);
    src.connect(lp).connect(g); g.connect(this.master); const w = ctx.createGain(); w.gain.value = 0.6; g.connect(w).connect(this.reverb);
    src.start(t, Math.random() * 2); src.stop(t + dur + 0.1);
    if (distance < 0.3) this.#noiseHit(this.sfxBus, t, 0.12, 'highpass', 2500, 0.9);   // close crack
  }

  /** looping rain bed, level 0..1 */
  setRain(level) {
    if (!this.ready) return; const ctx = this.ctx, t = ctx.currentTime;
    if (!this.rain) {
      const s = this.#src(this.white, true); const hp = ctx.createBiquadFilter(); hp.type = 'highpass'; hp.frequency.value = 900;
      const lp = ctx.createBiquadFilter(); lp.type = 'lowpass'; lp.frequency.value = 7000;
      const g = ctx.createGain(); g.gain.value = 0;
      const b = this.#src(this.brown, true); const bg = ctx.createGain(); bg.gain.value = 0.5;   // heavy low wash
      s.connect(hp).connect(lp).connect(g); b.connect(bg).connect(g); g.connect(this.ambBus);
      s.start(t); b.start(t); this.rain = g;
    }
    this.rain.gain.setTargetAtTime(level * 0.22, t, 1.2);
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
  engineStart() {
    if (!this.ready || this.engine) return;
    const ctx = this.ctx, t = ctx.currentTime;
    const lp = ctx.createBiquadFilter(); lp.type = 'lowpass'; lp.frequency.value = 400; lp.Q.value = 2;
    const g = ctx.createGain(); g.gain.setValueAtTime(0.0001, t); g.gain.exponentialRampToValueAtTime(0.08, t + 0.6);
    const a = ctx.createOscillator(); a.type = 'sawtooth'; a.frequency.value = 34;
    const b = ctx.createOscillator(); b.type = 'square'; b.frequency.value = 17;
    const bg = ctx.createGain(); bg.gain.value = 0.5;
    const n = this.#src(this.brown, true); const ng = ctx.createGain(); ng.gain.value = 0.5;
    const sh = this.#shaper(6);
    a.connect(sh); b.connect(bg).connect(sh); n.connect(ng).connect(sh);
    sh.connect(lp).connect(g).connect(this.sfxBus);
    a.start(t); b.start(t); n.start(t);
    this.engine = { a, b, n, lp, g };
    // starter crank
    for (let i = 0; i < 4; i++) this.#noiseHit(this.sfxBus, t + i * 0.09, 0.06, 'bandpass', 500, 0.25);
  }
  engineUpdate(rpm, throttle) {
    const e = this.engine; if (!e) return;
    const t = this.ctx.currentTime, f = 30 + rpm * 85 + throttle * 10;
    e.a.frequency.setTargetAtTime(f, t, 0.08); e.b.frequency.setTargetAtTime(f / 2, t, 0.08);
    e.lp.frequency.setTargetAtTime(300 + rpm * 900 + throttle * 600, t, 0.1);
    e.g.gain.setTargetAtTime(0.06 + 0.05 * throttle + 0.03 * rpm, t, 0.1);
  }
  engineStop() {
    const e = this.engine; if (!e) return; this.engine = null;
    const t = this.ctx.currentTime;
    e.g.gain.setTargetAtTime(0.0001, t, 0.15);
    for (const o of [e.a, e.b, e.n]) o.stop(t + 0.8);
  }

  /** heavy body / wall impact */
  thud(wall = false) {
    if (!this.ready) return; const ctx = this.ctx, t = ctx.currentTime;
    const o = ctx.createOscillator(); o.frequency.setValueAtTime(wall ? 70 : 110, t); o.frequency.exponentialRampToValueAtTime(30, t + 0.3);
    const g = ctx.createGain(); this.#env(g.gain, t, 0.004, 1.0, 0.35); o.connect(g).connect(this.sfxBus); o.start(t); o.stop(t + 0.45);
    this.#noiseHit(this.sfxBus, t, 0.25, 'lowpass', wall ? 900 : 1300, 0.8);
    if (wall) this.clang(); else this.#noiseHit(this.sfxBus, t + 0.04, 0.2, 'bandpass', 2200, 0.2);
  }

  /** sprinter lock-on: short raspy shriek */
  #screech(dest) {
    const ctx = this.ctx, t = ctx.currentTime, dur = 0.7;
    const o = ctx.createOscillator(); o.type = 'sawtooth';
    o.frequency.setValueAtTime(520, t); o.frequency.exponentialRampToValueAtTime(1500, t + 0.12); o.frequency.exponentialRampToValueAtTime(800, t + dur);
    const vib = ctx.createOscillator(); vib.frequency.value = 23; const vd = ctx.createGain(); vd.gain.value = 90; vib.connect(vd).connect(o.frequency);
    const n = this.#src(this.white); const nb = ctx.createBiquadFilter(); nb.type = 'bandpass'; nb.frequency.value = 2400; nb.Q.value = 1.2;
    const mix = ctx.createGain(); o.connect(mix); n.connect(nb).connect(mix);
    const f = ctx.createBiquadFilter(); f.type = 'bandpass'; f.frequency.value = 1700; f.Q.value = 2.5;
    const g = ctx.createGain(); this.#env(g.gain, t, 0.02, 0.7, dur);
    mix.connect(this.#shaper(60)).connect(f).connect(g).connect(dest);
    o.start(t); vib.start(t); n.start(t, Math.random()); o.stop(t + dur + 0.1); vib.stop(t + dur + 0.1); n.stop(t + dur + 0.1);
  }

  /** screamer: long blood-curdling shriek – positional plus a distorted "in your head" layer */
  #scream(dest) {
    const ctx = this.ctx, t = ctx.currentTime, dur = 2.6;
    const out = ctx.createGain(); out.gain.value = 1; out.connect(dest);
    const head = ctx.createGain(); head.gain.value = 0.35; head.connect(this.sfxBus);
    for (const [f0, type, amt] of [[420, 'sawtooth', 1], [630, 'sawtooth', 0.6], [1240, 'square', 0.25]]) {
      const o = ctx.createOscillator(); o.type = type;
      o.frequency.setValueAtTime(f0 * 0.7, t); o.frequency.exponentialRampToValueAtTime(f0 * 1.25, t + 0.3);
      o.frequency.linearRampToValueAtTime(f0 * 1.05, t + dur * 0.7); o.frequency.exponentialRampToValueAtTime(f0 * 0.6, t + dur);
      const vib = ctx.createOscillator(); vib.frequency.value = rand(8, 12); const vd = ctx.createGain(); vd.gain.value = f0 * 0.06; vib.connect(vd).connect(o.frequency);
      const g = ctx.createGain(); this.#env(g.gain, t, 0.15, 0.35 * amt, dur);
      o.connect(g); o.start(t); vib.start(t); o.stop(t + dur + 0.2); vib.stop(t + dur + 0.2);
      const f1 = ctx.createBiquadFilter(); f1.type = 'bandpass'; f1.frequency.value = 1100; f1.Q.value = 3;
      const f2 = ctx.createBiquadFilter(); f2.type = 'bandpass'; f2.frequency.value = 2600; f2.Q.value = 4;
      const sh = this.#shaper(90); g.connect(sh); sh.connect(f1).connect(out); sh.connect(f2).connect(out);
      const hp = ctx.createBiquadFilter(); hp.type = 'highpass'; hp.frequency.value = 1400; sh.connect(hp).connect(head);
    }
    this.#noiseHit(out, t, dur * 0.8, 'bandpass', 3000, 0.25);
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
    const ws = this.ctx.createWaveShaper(), n = 1024, c = new Float32Array(n);
    for (let i = 0; i < n; i++) { const x = (i / n) * 2 - 1; c[i] = ((1 + amount) * x) / (1 + amount * Math.abs(x)); }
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

  /** zombie voice: formant-filtered raspy saw + noise */
  #vocal(dest, kind, vol = 1) {
    const ctx = this.ctx, t = ctx.currentTime;
    const P = {
      moan: { f: rand(68, 92), dur: rand(1.3, 2.4), gain: 0.32, f1: 520, f2: 1050, dist: 4, glide: 0.82 },
      snarl: { f: rand(100, 135), dur: rand(0.5, 0.9), gain: 0.55, f1: 700, f2: 1400, dist: 25, glide: 0.7 },
      shriek: { f: rand(190, 240), dur: 0.55, gain: 0.6, f1: 850, f2: 1900, dist: 30, glide: 0.6 },
    }[kind];
    const o = ctx.createOscillator(); o.type = 'sawtooth';
    o.frequency.setValueAtTime(P.f, t); o.frequency.linearRampToValueAtTime(P.f * 1.15, t + P.dur * 0.25); o.frequency.linearRampToValueAtTime(P.f * P.glide, t + P.dur);
    const vib = ctx.createOscillator(); vib.frequency.value = rand(5, 9); const vd = ctx.createGain(); vd.gain.value = P.f * 0.05; vib.connect(vd).connect(o.frequency);
    const n = this.#src(this.white); const nb = ctx.createBiquadFilter(); nb.type = 'bandpass'; nb.frequency.value = 1600; nb.Q.value = 0.8; const ng = ctx.createGain(); ng.gain.value = 0.35;
    const mix = ctx.createGain(); o.connect(mix); n.connect(nb).connect(ng).connect(mix);
    const sh = this.#shaper(P.dist);
    const a = ctx.createBiquadFilter(); a.type = 'bandpass'; a.frequency.value = P.f1; a.Q.value = 5;
    const b = ctx.createBiquadFilter(); b.type = 'bandpass'; b.frequency.value = P.f2; b.Q.value = 6;
    const g = ctx.createGain(); this.#env(g.gain, t, P.dur * 0.2, P.gain * vol, P.dur * 0.8);
    mix.connect(sh); sh.connect(a).connect(g); sh.connect(b).connect(g); g.connect(dest);
    o.start(t); vib.start(t); n.start(t, Math.random()); const end = t + P.dur + 0.1; o.stop(end); vib.stop(end); n.stop(end);
  }

  #breath(dest) {
    const t = this.ctx.currentTime;
    this.#noiseHit(dest, t, 1.1, 'bandpass', 700, 0.08);
    this.#noiseHit(dest, t + 1.4, 0.9, 'bandpass', 520, 0.06);
  }

  #gurgle(dest) {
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
