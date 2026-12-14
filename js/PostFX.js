// PostFX.js – Phase 8 cinematic post-processing + performance overlay.
//
//   Medium / High:  HDR render → (High: GTAO) → HALF-RESOLUTION bloom → final pass → ACES output
//     final pass = colour grade + vignette + film grain + wet-lens raindrops (storms) + red hit flash
//                  + low-health desaturation / tunnel vignette / radial blur
//   Low:            no composer at all – the renderer draws straight to the screen (tone mapping included).
//                   HUD.js supplies cheap CSS versions of the lens & damage effects instead.
//
//   CameraFeel – subtle roll when strafing / turning on foot (the truck leans in VehicleSystem).
//   Perf overlay – FPS, frame time, draw calls, triangles, geometries/textures (Cheat Menu → "FPS & draw calls").
import * as THREE from 'three';
import { EffectComposer } from 'three/addons/postprocessing/EffectComposer.js';
import { RenderPass } from 'three/addons/postprocessing/RenderPass.js';
import { UnrealBloomPass } from 'three/addons/postprocessing/UnrealBloomPass.js';
import { ShaderPass } from 'three/addons/postprocessing/ShaderPass.js';
import { OutputPass } from 'three/addons/postprocessing/OutputPass.js';
import { GTAOPass } from 'three/addons/postprocessing/GTAOPass.js';

const FINAL = {
  uniforms: {
    tDiffuse: { value: null }, time: { value: 0 }, res: { value: new THREE.Vector2(1, 1) },
    rain: { value: 0 }, low: { value: 0 }, hurt: { value: 0 },
  },
  vertexShader: 'varying vec2 vUv; void main(){ vUv = uv; gl_Position = projectionMatrix * modelViewMatrix * vec4(position,1.0); }',
  fragmentShader: /* glsl */`
    uniform sampler2D tDiffuse; uniform float time, rain, low, hurt; uniform vec2 res; varying vec2 vUv;
    float hash(vec2 p) { return fract(sin(dot(p, vec2(127.1, 311.7))) * 43758.5453); }
    // one layer of beading raindrops on the lens: returns a refraction offset
    vec2 drops(vec2 uv, float t, float scale) {
      vec2 g = uv * vec2(res.x / res.y, 1.0) * scale;
      vec2 id = floor(g), f = fract(g) - 0.5;
      float h = hash(id);
      float life = fract(t * (0.12 + 0.1 * h) + h * 7.0);
      vec2 c = vec2(hash(id + 3.1) - 0.5, hash(id + 7.7) - 0.5) * 0.5; c.y += life * life * 0.35;   // slide down slowly
      float r = (0.1 + 0.16 * hash(id + 1.3)) * (1.0 - life * 0.7);
      vec2 d = f - c;
      float m = smoothstep(r, r * 0.55, length(d * vec2(1.0, 0.85))) * step(0.42, h);
      return d * m * 1.4 / scale;
    }
    void main() {
      vec2 q = vUv - 0.5, uv = vUv;
      if (rain > 0.001) {                                   // wet lens: drops gather toward the edges
        float edge = smoothstep(0.16, 0.62, length(q * vec2(1.0, 1.25)));
        uv += (drops(vUv, time, 6.0) + drops(vUv + 0.37, time * 1.3, 11.0)) * rain * edge;
      }
      vec3 c = texture2D(tDiffuse, uv).rgb;
      if (low > 0.001) {                                    // dying: smear toward the centre (radial blur)
        vec2 dir = q * 0.022 * low * (0.7 + 0.3 * sin(time * 7.0));
        c = (c + texture2D(tDiffuse, uv - dir).rgb + texture2D(tDiffuse, uv - dir * 2.0).rgb + texture2D(tDiffuse, uv - dir * 3.0).rgb) * 0.25;
      }
      float l = dot(c, vec3(0.2126, 0.7152, 0.0722));
      c = mix(vec3(l), c, 0.84 * (1.0 - 0.8 * low));                                  // muted palette, drains to grey near death
      c *= mix(vec3(0.90, 0.97, 1.04), vec3(1.05, 1.0, 0.90), smoothstep(0.02, 0.6, l)); // teal shadows / warm highlights
      float v = dot(q, q);
      c *= 1.0 - v * (0.85 + 1.9 * low);                                                 // vignette tightens into tunnel vision
      float red = clamp(hurt * 0.75 + low * 0.3 * (0.65 + 0.35 * sin(time * 6.5)), 0.0, 1.0) * smoothstep(0.03, 0.35, v);
      c = mix(c, c * vec3(1.35, 0.45, 0.4) + vec3(0.05, 0.0, 0.0), red);               // blood at the edges
      if (rain > 0.001) c *= 1.0 - 0.07 * rain * smoothstep(0.25, 0.6, length(q));
      float g = fract(sin(dot(vUv * res + fract(time) * 917.0, vec2(12.9898, 78.233))) * 43758.5453) - 0.5;
      c += g * 0.017 * (0.25 + l);                                                       // film grain
      gl_FragColor = vec4(max(c, 0.0), 1.0);
    }`,
};

export class PostFX {
  /**
   * @param {object} o { renderer, scene, camera, quality: { post, bloom, ao, msaa }, qualityName }
   */
  constructor({ renderer, scene, camera, quality, qualityName = '' }) {
    Object.assign(this, { renderer, scene, camera, quality, qualityName });
    this.enabled = quality.post !== false;
    this.rain = 0; this.low = 0; this.hurt = 0; this.time = 0;
    renderer.info.autoReset = false;              // we count a whole frame (all passes) ourselves
    if (!this.enabled) return;

    const w = innerWidth, h = innerHeight;
    const rt = new THREE.WebGLRenderTarget(w, h, { type: THREE.HalfFloatType, samples: quality.msaa ?? 0 });
    const composer = this.composer = new EffectComposer(renderer, rt);
    composer.setPixelRatio(renderer.getPixelRatio());
    composer.setSize(w, h);
    composer.addPass(new RenderPass(scene, camera));
    if (quality.ao) {
      try {
        const g = this.gtao = new GTAOPass(scene, camera, w, h);
        g.output = GTAOPass.OUTPUT.Default; g.blendIntensity = 0.85;
        g.updateGtaoMaterial({ radius: 0.6, distanceExponent: 1.6, thickness: 1.5, scale: 1.0, samples: 12 });
        g.updatePdMaterial({ lumaPhi: 10, depthPhi: 2, normalPhi: 3, radius: 6, rings: 2, samples: 12 });
        composer.addPass(g);
      } catch (e) { console.warn('GTAO unavailable', e); this.gtao = null; }
    }
    if (quality.bloom !== false) {
      // half-resolution bloom: emissive hearts, muzzle flashes, fire, headlights and lightning glow cheaply
      const b = this.bloom = new UnrealBloomPass(new THREE.Vector2(w / 2, h / 2), 0.5, 0.55, 0.82);
      const set = b.setSize.bind(b);
      b.setSize = (W, H) => set(Math.max(1, W >> 1), Math.max(1, H >> 1));
      b.setSize(w * renderer.getPixelRatio(), h * renderer.getPixelRatio());
      composer.addPass(b);
    }
    this.final = new ShaderPass(FINAL);
    composer.addPass(this.final);
    composer.addPass(new OutputPass());
    this.final.uniforms.res.value.set(w, h);
  }

  setSize(w, h) {
    if (!this.enabled) return;
    this.composer.setSize(w, h);
    this.final.uniforms.res.value.set(w, h);
  }

  /** per-frame state: rain 0..1, healthFrac 0..1, dead */
  update(dt, { rain = 0, healthFrac = 1, dead = false } = {}) {
    this.time += dt;
    this.rain += (rain - this.rain) * (1 - Math.exp(-1.5 * dt));
    const lowTarget = dead ? 1 : THREE.MathUtils.clamp((0.35 - healthFrac) / 0.3, 0, 1);
    this.low += (lowTarget - this.low) * (1 - Math.exp(-3 * dt));
    this.hurt = Math.max(0, this.hurt - dt * 2.4);
    if (!this.enabled) return;
    const u = this.final.uniforms;
    u.time.value = this.time % 1000; u.rain.value = this.rain; u.low.value = this.low; u.hurt.value = this.hurt;
  }

  flashHurt(amount = 1) { this.hurt = Math.min(1, this.hurt + 0.55 * amount); }

  render(dt) {
    this.renderer.info.reset();
    if (this.enabled) this.composer.render(dt);
    else this.renderer.render(this.scene, this.camera);
    this.#perf(dt);
  }

  // ------------------------------------------------------------------ perf overlay
  showPerf(on) {
    if (on && !this.perfEl) {
      this.perfEl = document.createElement('div');
      this.perfEl.style.cssText = 'position:fixed;left:8px;bottom:8px;z-index:30;pointer-events:none;padding:5px 8px;background:rgba(0,0,0,.55);border:1px solid rgba(143,213,154,.35);' +
        'color:#8fd59a;font:600 11px/1.45 ui-monospace,monospace;white-space:pre;border-radius:4px';
      document.body.appendChild(this.perfEl);
      this._acc = 0; this._n = 0; this._worst = 0;
    }
    if (this.perfEl) this.perfEl.style.display = on ? 'block' : 'none';
    this.perfOn = on;
  }

  #perf(dt) {
    if (!this.perfOn || !this.perfEl) return;
    this._acc += dt; this._n++; this._worst = Math.max(this._worst, dt);
    if (this._acc < 0.5) return;
    const i = this.renderer.info, fps = this._n / this._acc;
    this.perfEl.textContent =
      `${fps.toFixed(0).padStart(3)} fps  ${(1000 * this._acc / this._n).toFixed(1)} ms (worst ${(this._worst * 1000).toFixed(0)})\n` +
      `${String(i.render.calls).padStart(4)} draw calls  ${(i.render.triangles / 1000).toFixed(0)}k tris\n` +
      `${i.memory.geometries} geometries  ${i.memory.textures} textures  ${i.programs?.length ?? '?'} shaders\n` +
      `${this.qualityName} · DPR ${this.renderer.getPixelRatio().toFixed(2)} · post ${this.enabled ? (this.bloom ? 'bloom½' : 'on') : 'off'}`;
    this._acc = 0; this._n = 0; this._worst = 0;
  }
}

/** Subtle camera roll on foot: lean into strafes and quick turns. Call after the controller places the camera. */
export class CameraFeel {
  constructor(camera, controller) { Object.assign(this, { camera, controller }); this.roll = 0; this._yaw = controller.yaw; }
  update(dt, active = true) {
    const c = this.controller;
    let dyaw = c.yaw - this._yaw; this._yaw = c.yaw;
    dyaw = Math.atan2(Math.sin(dyaw), Math.cos(dyaw));
    let target = 0;
    if (active && dt > 0) {
      const right = c.velocity.x * Math.cos(c.yaw) - c.velocity.z * Math.sin(c.yaw);   // m/s along the camera's right
      target = THREE.MathUtils.clamp(-right * 0.0042, -0.022, 0.022) + THREE.MathUtils.clamp(-(dyaw / dt) * 0.0035, -0.018, 0.018);
    }
    this.roll += (target - this.roll) * (1 - Math.exp(-7 * dt));
    if (active) this.camera.rotation.z += this.roll;
  }
}

export { FINAL as FINAL_SHADER };   // exposed for the shader-compile check in tests
