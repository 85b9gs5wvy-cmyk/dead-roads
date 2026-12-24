// WeatherSystem.js – dynamic horror weather: Clear → Overcast → Rain → Thunderstorm (and back).
//   • GPU-animated rain streaks around the camera (count scales with the quality preset)
//   • darker sky, heavier fog, wet roads (Medium/High only – skipped on Low for mobile FPS)
//   • lightning: blinding multi-pulse flashes that light the whole street and silhouette zombies in the fog,
//     followed by a delayed thunderclap (delay = distance)
//   • rain masks sound a little (GameState.noiseMul)
// Lighting is layered on top of DayNightCycle through its `post` hook, so the two never fight.
import * as THREE from 'three';

const PRESETS = {
  clear:    { cloud: 0.0, rain: 0.0, storm: 0.0, fog: 0 },
  overcast: { cloud: 0.55, rain: 0.0, storm: 0.0, fog: 0 },
  rain:     { cloud: 0.75, rain: 0.7, storm: 0.0, fog: 0 },
  storm:    { cloud: 0.95, rain: 1.0, storm: 1.0, fog: 0 },
  fog:      { cloud: 0.45, rain: 0.0, storm: 0.0, fog: 1 },   // v3.0.3: thick ground fog – they are on you before you see them
};
const NEXT = { clear: ['overcast', 'fog'], overcast: ['clear', 'rain', 'rain', 'fog'], rain: ['overcast', 'storm'], storm: ['rain', 'overcast'], fog: ['clear', 'overcast'] };
export const WEATHER_LABEL = { clear: 'Clear', overcast: 'Overcast', rain: 'Rain', storm: 'Storm', fog: 'Fog' };
/** v3.0.3: how far zombies see in this weather (rain and fog cut it) and how far sounds carry (rain masks a little,
 *  a thunderclap masks a lot for 3 s) – pure, so it can be tuned and tested */
export function weatherSense(cur, maskT = 0) {
  const sight = 1 - 0.25 * (cur.rain ?? 0) - 0.45 * (cur.fog ?? 0);
  const noise = (1 - 0.2 * (cur.rain ?? 0)) * (maskT > 0 ? 0.5 : 1);
  return { sight: Math.max(0.35, sight), noise };
}

function rainMesh(count) {
  const BX = 22, BY = 14;
  const pos = new Float32Array(count * 6), end = new Float32Array(count * 2);
  for (let i = 0; i < count; i++) {
    const x = (Math.random() * 2 - 1) * BX, y = (Math.random() * 2 - 1) * BY, z = (Math.random() * 2 - 1) * BX;
    pos.set([x, y, z, x, y, z], i * 6); end[i * 2 + 1] = 1;
  }
  const g = new THREE.BufferGeometry();
  g.setAttribute('position', new THREE.BufferAttribute(pos, 3));
  g.setAttribute('aEnd', new THREE.BufferAttribute(end, 1));
  const mat = new THREE.ShaderMaterial({
    transparent: true, depthWrite: false, fog: false,
    uniforms: { uTime: { value: 0 }, uCam: { value: new THREE.Vector3() }, uBox: { value: new THREE.Vector2(BX, BY) },
      uSpeed: { value: 16 }, uLen: { value: 0.9 }, uWind: { value: new THREE.Vector2(0.18, 0.06) }, uOpacity: { value: 0 }, uColor: { value: new THREE.Color(0.7, 0.75, 0.8) },
      // v1.2: no rain under roofs – up to 12 (v1.4) world AABBs (x0, z0, x1, z1) with their roof height
      uRoof: { value: Array.from({ length: 12 }, () => new THREE.Vector4(1, 1, 0, 0)) }, uRoofY: { value: new Array(12).fill(0) } },
    vertexShader: /* glsl */`
      attribute float aEnd; uniform float uTime, uSpeed, uLen; uniform vec3 uCam; uniform vec2 uBox, uWind; varying float vA;
      uniform vec4 uRoof[12]; uniform float uRoofY[12];
      void main() {
        vec3 p = position;
        float fall = uTime * uSpeed + p.x * 13.1;
        p.y = mod(p.y - fall - uCam.y + uBox.y, 2.0 * uBox.y) - uBox.y + uCam.y;
        p.x = mod(p.x - uCam.x + uBox.x, 2.0 * uBox.x) - uBox.x + uCam.x;
        p.z = mod(p.z - uCam.z + uBox.x, 2.0 * uBox.x) - uBox.x + uCam.z;
        p.y += aEnd * uLen; p.xz -= aEnd * uWind * uLen * 3.0;
        float d = length(p.xz - uCam.xz);
        vA = (1.0 - aEnd * 0.7) * (1.0 - smoothstep(uBox.x * 0.45, uBox.x, d));
        for (int i = 0; i < 12; i++) {
          vec4 r = uRoof[i];
          if (p.x > r.x && p.x < r.z && p.z > r.y && p.z < r.w && p.y < uRoofY[i]) vA = 0.0;
        }
        gl_Position = projectionMatrix * viewMatrix * vec4(p, 1.0);
      }`,
    fragmentShader: /* glsl */`
      uniform float uOpacity; uniform vec3 uColor; varying float vA;
      void main() { gl_FragColor = vec4(uColor, vA * uOpacity); }`,
  });
  const m = new THREE.LineSegments(g, mat); m.frustumCulled = false; m.renderOrder = 6; m.name = 'Rain_NoCol';
  return m;
}

export class WeatherSystem extends EventTarget {
  /**
   * @param {object} o { scene, camera, dayNight, audio, game, quality: { rain: count, wetRoads: bool } }
   */
  constructor({ scene, camera, dayNight, audio = null, game, quality = {} }) {
    super();
    Object.assign(this, { scene, camera, dayNight, audio, game });
    this.state = 'clear';
    this.cur = { ...PRESETS.clear };
    this.blendRate = 1 / 20;                         // ~20 s transitions
    this.timer = 150 + Math.random() * 150;          // until the next change
    this.auto = true;
    this.flashLevel = 0; this._pulses = []; this._nextStrike = 8; this._thunderIn = -1; this._thunderDist = 0.5;

    this.rain = rainMesh(quality.rain ?? 4000);
    scene.add(this.rain);
    this.lightning = new THREE.DirectionalLight(0xcfdcff, 0);
    scene.add(this.lightning, this.lightning.target);

    this.wetMats = [];
    if (quality.wetRoads !== false) {
      for (const [name, rough, dark] of [['Road', 0.62, 0.28], ['Terrain', 0.25, 0.18]]) {
        const m = scene.getObjectByName(name)?.material;
        // v1.7: on phones the wet asphalt keeps some roughness – a mirror-smooth road turns every streetlight into
        // sub-pixel specular glints that sparkle (and bloom into RGB speckles) on iOS
        if (m) this.wetMats.push({ m, rough: quality.mobile ? Math.min(rough, 0.35) : rough, dark, baseEnv: m.envMapIntensity ?? 1, envGain: quality.mobile ? 0.6 : 1.6 });
      }
    }
    this._grey = new THREE.Color(0x4a4f55); this._flashCol = new THREE.Color(0xb8c8ff);
    dayNight.post = () => this.#applyLighting();
  }

  get label() { return WEATHER_LABEL[this.state]; }

  /** v1.2: roofs that keep the rain out – [{ x0, x1, z0, z1, y }] (world, max 12) */
  setRoofs(list = []) {
    const u = this.rain.material.uniforms;
    for (let i = 0; i < 12; i++) {
      const r = list[i];
      if (r) { u.uRoof.value[i].set(r.x0, r.z0, r.x1, r.z1); u.uRoofY.value[i] = r.y; } else { u.uRoof.value[i].set(1, 1, 0, 0); u.uRoofY.value[i] = 0; }
    }
  }

  /** Switch weather. instant=true snaps (cheat menu), otherwise it rolls in over ~20 s. */
  set(name, instant = false) {
    if (!PRESETS[name]) return;
    this.state = name;
    if (instant) Object.assign(this.cur, PRESETS[name]);
    this.timer = 180 + Math.random() * 180;
    this.dispatchEvent(new CustomEvent('change', { detail: name }));
  }

  update(dt, t) {
    // auto cycle
    if (this.auto) { this.timer -= dt; if (this.timer <= 0) { const opts = NEXT[this.state]; this.set(opts[(Math.random() * opts.length) | 0]); } }
    const target = PRESETS[this.state], k = Math.min(1, dt * this.blendRate * 3);
    for (const key of ['cloud', 'rain', 'storm', 'fog']) this.cur[key] = (this.cur[key] ?? 0) + ((target[key] ?? 0) - (this.cur[key] ?? 0)) * k;   // v3.0.3: + fog

    // rain streaks
    const u = this.rain.material.uniforms, day = this.dayNight.daylight;
    u.uTime.value = t; u.uCam.value.copy(this.camera.position);
    u.uOpacity.value = this.cur.rain * (0.22 + 0.25 * day) + this.flashLevel * 0.5 * this.cur.rain;
    u.uSpeed.value = 14 + 6 * this.cur.storm;
    this.rain.visible = this.cur.rain > 0.02;
    this.audio?.setRain(this.cur.rain);
    this.maskT = Math.max(0, (this.maskT ?? 0) - dt);
    const ws = weatherSense(this.cur, this.maskT); this.game.noiseMul = ws.noise; this.sightMul = ws.sight;   // v3.0.3: thunder masks you, rain / fog blind them

    // wet surfaces
    const wet = Math.min(1, this.cur.rain * 1.2);
    for (const w of this.wetMats) {
      w.m.roughness = 1 - w.rough * wet;
      w.m.envMapIntensity = w.baseEnv * (1 + (w.envGain ?? 1.6) * wet);
      w.m.color.setScalar(1 - w.dark * wet);
    }

    // lightning
    if (this.cur.storm > 0.6) {
      this._nextStrike -= dt;
      if (this._nextStrike <= 0) { this.strike(); this._nextStrike = 5 + Math.random() * 12; }
    }
    this.flashLevel = 0;
    this._pulses = this._pulses.filter((p) => (p.t -= dt) > -p.len);
    for (const p of this._pulses) if (p.t <= 0) this.flashLevel = Math.max(this.flashLevel, p.amp * (1 + p.t / p.len));
    if (this._thunderIn >= 0) { this._thunderIn -= dt; if (this._thunderIn < 0) this.audio?.thunder(this._thunderDist); }
  }

  /** Lightning strike: 2-4 flickering pulses, thunder after a distance-based delay. */
  strike() {
    this.maskT = 3;   // v3.0.3: the thunder that follows covers your noise for a moment
    const n = 2 + ((Math.random() * 3) | 0);
    let at = 0;
    for (let i = 0; i < n; i++) { this._pulses.push({ t: at, len: 0.07 + Math.random() * 0.12, amp: i === 0 ? 1 : 0.4 + Math.random() * 0.6 }); at += 0.05 + Math.random() * 0.12; }
    const a = Math.random() * Math.PI * 2;
    this.lightning.position.set(Math.cos(a) * 80, 120, Math.sin(a) * 80).add(this.camera.position);
    this.lightning.target.position.copy(this.camera.position);
    this._thunderDist = Math.random();
    this._thunderIn = 0.3 + this._thunderDist * 3.2;
    this.dispatchEvent(new CustomEvent('lightning'));
  }

  /** runs right after DayNightCycle.apply() each frame */
  #applyLighting() {
    const dn = this.dayNight, c = this.cur.cloud, r = this.cur.rain, f = this.flashLevel;
    dn.sun.intensity *= 1 - 0.7 * c;
    dn.hemi.intensity = dn.hemi.intensity * (1 - 0.3 * c) + f * 3.2;
    const fog = dn.scene.fog;
    fog.density *= (1 + 0.9 * r + 0.25 * c) * (1 + 1.6 * (this.cur.fog ?? 0));   // v3.0.3: + thick fog
    fog.color.lerp(this._grey.clone().multiplyScalar(0.15 + 0.85 * dn.daylight), 0.35 * c);
    if (f > 0) fog.color.lerp(this._flashCol, Math.min(0.75, f * 0.6));
    const u = dn.sky.material.uniforms;
    u.cloudCover.value = Math.min(0.97, u.cloudCover.value + 0.4 * c);
    u.zenith.value.multiplyScalar(1 - 0.45 * c); u.horizon.value.multiplyScalar(1 - 0.35 * c);
    if (f > 0) { u.horizon.value.lerp(this._flashCol, f * 0.6); u.zenith.value.lerp(this._flashCol, f * 0.4); }
    dn.scene.environmentIntensity *= 1 - 0.4 * c;
    this.lightning.intensity = f * 7;
  }

  serialize() { return { state: this.state, timer: this.timer }; }
  restore(d) { if (!d) return; this.set(d.state ?? 'clear', true); this.timer = d.timer ?? this.timer; }
}
