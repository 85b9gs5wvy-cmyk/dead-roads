// FlashlightSystem.js – first-person torch (F): SpotLight that trails the view with hand-sway lag,
// a faint volumetric beam in the fog, horror flicker when zombies are close, and isLit() for
// waking sleeper zombies.
import * as THREE from 'three';

function beamCookie(size = 256) {
  // light "cookie": bright hotspot, dimmer ring, lens grime – projected by SpotLight.map
  const c = document.createElement('canvas'); c.width = c.height = size;
  const ctx = c.getContext('2d');
  const g = ctx.createRadialGradient(size / 2, size / 2, 0, size / 2, size / 2, size / 2);
  g.addColorStop(0, '#fff'); g.addColorStop(0.18, '#fdf6ea'); g.addColorStop(0.32, '#b9b2a6');
  g.addColorStop(0.48, '#d8d2c6'); g.addColorStop(0.62, '#6f6a62'); g.addColorStop(1, '#000');
  ctx.fillStyle = g; ctx.fillRect(0, 0, size, size);
  ctx.globalCompositeOperation = 'multiply';
  for (let i = 0; i < 40; i++) {
    const x = Math.random() * size, y = Math.random() * size, r = 4 + Math.random() * 18;
    const s = ctx.createRadialGradient(x, y, 0, x, y, r); s.addColorStop(0, 'rgba(120,115,110,0.6)'); s.addColorStop(1, 'rgba(255,255,255,0)');
    ctx.fillStyle = s; ctx.fillRect(x - r, y - r, r * 2, r * 2);
  }
  const t = new THREE.CanvasTexture(c); t.colorSpace = THREE.SRGBColorSpace; return t;
}

export class FlashlightSystem {
  constructor({ scene, camera, controller, audio = null, shadows = true }) {
    Object.assign(this, { scene, camera, controller, audio });
    this.on = false;
    this.power = 90;          // candela
    this.range = 34;
    this.angle = 0.42;

    const s = this.spot = new THREE.SpotLight(0xfff0d6, 0, this.range, this.angle, 0.55, 1.7);
    s.castShadow = shadows;
    s.shadow.mapSize.set(1024, 1024); s.shadow.bias = -0.0004; s.shadow.normalBias = 0.02;
    s.shadow.camera.near = 0.25; s.shadow.camera.far = this.range;
    if (shadows) s.map = beamCookie();      // cookie needs the shadow pass
    scene.add(s, s.target);

    // volumetric hint: additive cone that fades along its length and at grazing angles
    const L = 9, geo = new THREE.ConeGeometry(Math.tan(this.angle) * L, L, 32, 1, true);
    geo.translate(0, -L / 2, 0); geo.rotateX(-Math.PI / 2);   // apex at origin, opening toward +Z
    this.beamMat = new THREE.ShaderMaterial({
      transparent: true, depthWrite: false, blending: THREE.AdditiveBlending, side: THREE.DoubleSide, fog: false,
      uniforms: { uOpacity: { value: 0 }, uLen: { value: L } },
      vertexShader: `varying vec3 vP; varying vec3 vN; varying vec3 vV;
        void main(){ vP = position; vec4 mv = modelViewMatrix * vec4(position,1.0); vN = normalize(normalMatrix * normal); vV = normalize(-mv.xyz); gl_Position = projectionMatrix * mv; }`,
      fragmentShader: `uniform float uOpacity, uLen; varying vec3 vP; varying vec3 vN; varying vec3 vV;
        void main(){ float along = clamp(vP.z / uLen, 0.0, 1.0); float edge = pow(abs(dot(vN, vV)), 1.5);
          float a = uOpacity * (1.0 - along) * (1.0 - along) * edge * smoothstep(0.0, 0.08, along);
          gl_FragColor = vec4(vec3(1.0, 0.95, 0.85) * a, a); }`,
    });
    this.beam = new THREE.Mesh(geo, this.beamMat);
    this.beam.frustumCulled = false; this.beam.renderOrder = 5; this.beam.name = 'FlashlightBeam_NoCol';
    scene.add(this.beam);

    this.dir = new THREE.Vector3(0, 0, -1);
    this.pos = new THREE.Vector3();
    // v1.5.1: the emitter sits out in front of the gun (camera space, near the barrel / under-rail), so the cone starts
    // ahead of the receiver and never lights the back of the viewmodel. `probe(origin, dir, far)` (set by main) returns
    // the distance to the nearest wall so the emitter pulls back instead of poking through it.
    this.emit = new THREE.Vector3(0.16, -0.17, -0.85);
    this.probe = null; this._probeT = 0; this.clear = 2; this._fwd = 0.85; this._wallK = 1;
    this.vmCap = { value: 50 };        // radiance cap for the viewmodel materials (only bites in the dark with the torch on)
    this.flickerT = 0; this.flickerLevel = 1; this.boost = 0;
    this._f = new THREE.Vector3(); this._r = new THREE.Vector3(); this._u = new THREE.Vector3(); this._tmp = new THREE.Vector3();
  }

  toggle() {
    this.on = !this.on;
    this.audio?.click();
    if (this.on) this.camera.getWorldDirection(this.dir);
    return this.on;
  }

  /** @param threat 0..1 – how close the nearest zombie is (drives flicker); @param night 0..1 */
  update(dt, threat = 0, night = 1, dark = night) {
    const cam = this.camera, c = this.controller;
    cam.getWorldDirection(this._f);
    this._r.set(1, 0, 0).applyQuaternion(cam.quaternion);
    this._u.set(0, 1, 0).applyQuaternion(cam.quaternion);

    // hand-sway lag: the beam trails the view and bobs with footsteps
    this.dir.lerp(this._f, 1 - Math.exp(-9 * dt)).normalize();
    const ph = c._bobPhase ?? 0, w = c._bobWeight ?? 0;
    this.dir.addScaledVector(this._r, Math.cos(ph) * 0.012 * w).addScaledVector(this._u, -Math.abs(Math.sin(ph)) * 0.01 * w).normalize();
    this._probeT -= dt;
    if (this.probe && this._probeT <= 0) {           // how far until a wall? (10 Hz)
      this._probeT = 0.1;
      const d = this.probe(cam.getWorldPosition(this._tmp), this._f, 1.2);
      this.clear = d ?? 2;
    }
    const want = THREE.MathUtils.clamp(this.clear - 0.12, 0.5, -this.emit.z);
    this._fwd += (want - this._fwd) * Math.min(1, dt * 14);
    this._wallK = THREE.MathUtils.clamp((this.clear - 0.3) / 0.4, 0.25, 1);   // nose to a wall: dim rather than leak
    cam.getWorldPosition(this.pos).addScaledVector(this._r, this.emit.x).addScaledVector(this._u, this.emit.y).addScaledVector(this._f, this._fwd);
    this.spot.position.copy(this.pos);
    this.spot.target.position.copy(this.pos).addScaledVector(this.dir, 10);
    this.beam.position.copy(this.pos);
    this.beam.lookAt(this._tmp.copy(this.pos).add(this.dir));

    // horror flicker: frequent when something is close, very rare otherwise
    const rate = 0.015 + 2.5 * threat * threat;
    if (this.flickerT <= 0 && Math.random() < rate * dt) this.flickerT = 0.06 + Math.random() * (0.15 + 0.35 * threat);
    if (this.flickerT > 0) {
      this.flickerT -= dt;
      this.flickerLevel = Math.random() < 0.5 ? Math.random() * 0.25 : 0.6 + Math.random() * 0.4;
      if (this.flickerT <= 0) this.flickerLevel = 1;
    }
    const target = this.on ? this.power * this.flickerLevel * this._wallK : 0;
    // viewmodel cap: in the dark with the torch on, the gun can never blow out to white / trip the bloom threshold
    const vm = this.on ? 0.45 + 6 * (1 - THREE.MathUtils.clamp(dark, 0, 1)) ** 2 : 50;
    this.vmCap.value += (vm - this.vmCap.value) * Math.min(1, dt * 8);
    this.spot.intensity += (target - this.spot.intensity) * (this.on ? 0.6 : 0.5);
    this.beamMat.uniforms.uOpacity.value = this.on ? 0.05 * this.flickerLevel * (0.25 + 0.75 * night) : 0;
    this.beam.visible = this.on;
  }

  /**
   * v1.5.1 viewmodel glare isolation: give the first-person weapon meshes their own material copies whose final
   * radiance is capped by `vmCap` – a near-field ceiling that keeps the receiver naturally shaded in the dark instead
   * of glowing white (and never above the bloom threshold). Safe to call again after a weapon swap.
   */
  isolateViewmodel(root) {
    const cap = this.vmCap;
    root.traverse((o) => {
      if (!o.isMesh || o.userData.vmIsolated) return;
      o.userData.vmIsolated = true;
      const patch = (m) => {
        if (!m || !(m.isMeshStandardMaterial || m.isMeshPhongMaterial || m.isMeshLambertMaterial)) return m;
        const c = m.clone();
        c.onBeforeCompile = (sh) => {
          sh.uniforms.uVMCap = cap;
          sh.fragmentShader = 'uniform float uVMCap;\n' + sh.fragmentShader.replace('#include <opaque_fragment>', 'outgoingLight = min(outgoingLight, vec3(uVMCap));\n#include <opaque_fragment>');
        };
        c.customProgramCacheKey = () => 'vmcap';
        return c;
      };
      o.material = Array.isArray(o.material) ? o.material.map(patch) : patch(o.material);
    });
  }

  /** Is a world point inside the lit beam? (used by sleeper zombies) */
  isLit(point, maxDist = 18) {
    if (!this.on || this.flickerLevel < 0.5) return false;
    const d = this._tmp.subVectors(point, this.pos); const dist = d.length();
    if (dist > maxDist || dist < 0.01) return false;
    return d.dot(this.dir) / dist > Math.cos(this.angle * 0.85);
  }
}
