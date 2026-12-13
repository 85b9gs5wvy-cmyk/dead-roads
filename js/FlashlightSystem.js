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
  update(dt, threat = 0, night = 1) {
    const cam = this.camera, c = this.controller;
    cam.getWorldDirection(this._f);
    this._r.set(1, 0, 0).applyQuaternion(cam.quaternion);
    this._u.set(0, 1, 0).applyQuaternion(cam.quaternion);

    // hand-sway lag: the beam trails the view and bobs with footsteps
    this.dir.lerp(this._f, 1 - Math.exp(-9 * dt)).normalize();
    const ph = c._bobPhase ?? 0, w = c._bobWeight ?? 0;
    this.dir.addScaledVector(this._r, Math.cos(ph) * 0.012 * w).addScaledVector(this._u, -Math.abs(Math.sin(ph)) * 0.01 * w).normalize();
    this.pos.copy(cam.position).addScaledVector(this._r, 0.22).addScaledVector(this._u, -0.2).addScaledVector(this._f, 0.1);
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
    const target = this.on ? this.power * this.flickerLevel : 0;
    this.spot.intensity += (target - this.spot.intensity) * (this.on ? 0.6 : 0.5);
    this.beamMat.uniforms.uOpacity.value = this.on ? 0.05 * this.flickerLevel * (0.25 + 0.75 * night) : 0;
    this.beam.visible = this.on;
  }

  /** Is a world point inside the lit beam? (used by sleeper zombies) */
  isLit(point, maxDist = 18) {
    if (!this.on || this.flickerLevel < 0.5) return false;
    const d = this._tmp.subVectors(point, this.pos); const dist = d.length();
    if (dist > maxDist || dist < 0.01) return false;
    return d.dot(this.dir) / dist > Math.cos(this.angle * 0.85);
  }
}
