// main.js – Phase 1: world, HD lighting/atmosphere, first-person controller, starter .glb props
import * as THREE from 'three';
import { EffectComposer } from 'three/addons/postprocessing/EffectComposer.js';
import { RenderPass } from 'three/addons/postprocessing/RenderPass.js';
import { UnrealBloomPass } from 'three/addons/postprocessing/UnrealBloomPass.js';
import { ShaderPass } from 'three/addons/postprocessing/ShaderPass.js';
import { OutputPass } from 'three/addons/postprocessing/OutputPass.js';
import { GTAOPass } from 'three/addons/postprocessing/GTAOPass.js';

import { ModelLoader } from './ModelLoader.js';
import { FirstPersonController } from './FirstPersonController.js';
import { Environment, terrainHeight, groundHeight, addFlatPad } from './Environment.js';

// -------------------------------------------------------------------------------------
// Quality presets  (?q=low | medium | high   – default high)
// -------------------------------------------------------------------------------------
const PRESETS = {
  low:    { shadow: 1024, grass: 14000, pines: 260, ao: false, msaa: 0, dpr: 1,   bloom: false, texSize: 512 },
  medium: { shadow: 2048, grass: 30000, pines: 420, ao: false, msaa: 4, dpr: 1.5, bloom: true,  texSize: 1024 },
  high:   { shadow: 2048, grass: 48000, pines: 600, ao: true,  msaa: 4, dpr: 2,   bloom: true,  texSize: 1024 },
};
const qName = new URLSearchParams(location.search).get('q') ?? 'high';
const Q = PRESETS[qName] ?? PRESETS.high;

// -------------------------------------------------------------------------------------
// DOM / HUD
// -------------------------------------------------------------------------------------
const $ = (id) => document.getElementById(id);
const ui = {
  loading: $('loading'), status: $('load-status'), bar: $('load-bar'),
  overlay: $('overlay'), hud: $('hud'), stamina: $('stamina'), staminaFill: $('stamina-fill'), fps: $('fps'),
};
const setStatus = (msg, frac) => { ui.status.textContent = msg; if (frac !== undefined) ui.bar.style.width = `${Math.round(frac * 100)}%`; };

// -------------------------------------------------------------------------------------
// Renderer
// -------------------------------------------------------------------------------------
const renderer = new THREE.WebGLRenderer({ antialias: Q.msaa === 0, powerPreference: 'high-performance' });
renderer.setPixelRatio(Math.min(window.devicePixelRatio, Q.dpr));
renderer.setSize(window.innerWidth, window.innerHeight);
renderer.outputColorSpace = THREE.SRGBColorSpace;
renderer.toneMapping = THREE.ACESFilmicToneMapping;
renderer.toneMappingExposure = 1.0;
renderer.shadowMap.enabled = true;
renderer.shadowMap.type = THREE.PCFSoftShadowMap;
document.body.appendChild(renderer.domElement);

const scene = new THREE.Scene();
const camera = new THREE.PerspectiveCamera(72, window.innerWidth / window.innerHeight, 0.05, 3000);

// -------------------------------------------------------------------------------------
// Atmosphere: golden-hour overcast sky shader, matching exponential fog
// -------------------------------------------------------------------------------------
const SUN_DIR = new THREE.Vector3(0.55, 0.24, -0.80).normalize();
const FOG_COLOR = new THREE.Color(0x9c8a79);      // dusty, smoke-tinted haze
scene.fog = new THREE.FogExp2(FOG_COLOR, 0.0105);

function makeSky() {
  const mat = new THREE.ShaderMaterial({
    side: THREE.BackSide, depthWrite: false, fog: false,
    uniforms: {
      sunDir: { value: SUN_DIR },
      zenith: { value: new THREE.Color(0x4e5866) },
      horizon: { value: new THREE.Color(0xc79f7c) },
      fogColor: { value: FOG_COLOR },
      sunColor: { value: new THREE.Color(1.0, 0.62, 0.33) },
      cloudCover: { value: 0.52 },
      time: { value: 0 },
    },
    vertexShader: /* glsl */`
      varying vec3 vDir;
      void main() {
        vDir = (modelMatrix * vec4(position, 1.0)).xyz - (modelMatrix * vec4(0.0, 0.0, 0.0, 1.0)).xyz;
        gl_Position = projectionMatrix * viewMatrix * modelMatrix * vec4(position, 1.0);
      }`,
    fragmentShader: /* glsl */`
      uniform vec3 sunDir, zenith, horizon, fogColor, sunColor;
      uniform float cloudCover, time;
      varying vec3 vDir;
      float hash(vec2 p) { return fract(sin(dot(p, vec2(127.1, 311.7))) * 43758.5453); }
      float noise(vec2 p) {
        vec2 i = floor(p), f = fract(p); f = f * f * (3.0 - 2.0 * f);
        return mix(mix(hash(i), hash(i + vec2(1, 0)), f.x), mix(hash(i + vec2(0, 1)), hash(i + vec2(1, 1)), f.x), f.y);
      }
      float fbm(vec2 p) { float s = 0.0, a = 0.5; for (int i = 0; i < 6; i++) { s += a * noise(p); p = p * 2.03 + vec2(1.7, 9.2); a *= 0.5; } return s; }
      void main() {
        vec3 d = normalize(vDir);
        float y = d.y, h = clamp(y, 0.0, 1.0);
        float sd = max(dot(d, sunDir), 0.0);
        vec3 col = mix(horizon, zenith, pow(h, 0.5));
        col += sunColor * (pow(sd, 5.0) * 0.45 + pow(sd, 48.0) * 0.8);
        float cover = 0.0;
        if (y > 0.0) {
          vec2 uv = d.xz / (y + 0.10) * 1.1 + vec2(time * 0.006, time * 0.002);
          float n = fbm(uv);
          cover = smoothstep(cloudCover - 0.16, cloudCover + 0.24, n) * smoothstep(0.0, 0.10, y);
          float n2 = fbm(uv + sunDir.xz * 0.08);
          float lit = clamp((n - n2) * 5.0 + 0.45, 0.0, 1.0);
          vec3 cloud = mix(vec3(0.17, 0.155, 0.15), vec3(0.78, 0.60, 0.46), lit) * (0.55 + 0.45 * h);
          cloud += sunColor * pow(sd, 7.0) * 0.9 * (1.0 - cover * 0.6);   // silver lining near the sun
          col = mix(col, cloud, cover);
        }
        col += sunColor * smoothstep(0.99935, 0.99970, sd) * 20.0 * (1.0 - cover * 0.85); // HDR sun disc -> bloom
        col = mix(fogColor, col, smoothstep(-0.03, 0.16, y));               // seamless horizon into fog
        gl_FragColor = vec4(col, 1.0);
        #include <tonemapping_fragment>
        #include <colorspace_fragment>
      }`,
  });
  const sky = new THREE.Mesh(new THREE.SphereGeometry(1000, 48, 24), mat);
  sky.frustumCulled = false; sky.renderOrder = -10; sky.name = 'Sky';
  return sky;
}
const sky = makeSky();
scene.add(sky);

// image-based lighting from the same sky
{
  const pmrem = new THREE.PMREMGenerator(renderer);
  const envScene = new THREE.Scene();
  const envSky = makeSky(); envSky.material.uniforms.cloudCover.value = 0.58;
  envScene.add(envSky);
  scene.environment = pmrem.fromScene(envScene, 0, 0.1, 2000).texture;
  scene.environmentIntensity = 0.55;
  pmrem.dispose();
}

// -------------------------------------------------------------------------------------
// Lights
// -------------------------------------------------------------------------------------
const hemi = new THREE.HemisphereLight(0xb7c3cf, 0x4a3f33, 0.9);
scene.add(hemi);

const SHADOW_EXTENT = 38;
const sun = new THREE.DirectionalLight(0xffcf9a, 4.2);
sun.castShadow = true;
sun.shadow.mapSize.set(Q.shadow, Q.shadow);
Object.assign(sun.shadow.camera, { left: -SHADOW_EXTENT, right: SHADOW_EXTENT, top: SHADOW_EXTENT, bottom: -SHADOW_EXTENT, near: 1, far: 260 });
sun.shadow.camera.updateProjectionMatrix();
sun.shadow.bias = -0.00025;
sun.shadow.normalBias = 0.035;
scene.add(sun, sun.target);

// keep the shadow frustum centred on the player, snapped to whole shadow texels (no shimmer)
const _lr = new THREE.Vector3(), _lu = new THREE.Vector3(), _c = new THREE.Vector3();
_lr.crossVectors(SUN_DIR, new THREE.Vector3(0, 1, 0)).normalize(); _lu.crossVectors(_lr, SUN_DIR).normalize();
function updateSun(focus) {
  const texel = (2 * SHADOW_EXTENT) / Q.shadow;
  const a = Math.round(focus.dot(_lr) / texel) * texel, b = Math.round(focus.dot(_lu) / texel) * texel, c = focus.dot(SUN_DIR);
  _c.copy(_lr).multiplyScalar(a).addScaledVector(_lu, b).addScaledVector(SUN_DIR, c);
  sun.target.position.copy(_c);
  sun.position.copy(_c).addScaledVector(SUN_DIR, 120);
}

// -------------------------------------------------------------------------------------
// Post-processing: MSAA HDR target -> GTAO -> bloom -> grade/vignette/grain -> ACES output
// -------------------------------------------------------------------------------------
const rt = new THREE.WebGLRenderTarget(window.innerWidth, window.innerHeight, { type: THREE.HalfFloatType, samples: Q.msaa });
const composer = new EffectComposer(renderer, rt);
composer.setPixelRatio(renderer.getPixelRatio());
composer.setSize(window.innerWidth, window.innerHeight);
composer.addPass(new RenderPass(scene, camera));

let gtao = null;
if (Q.ao) {
  try {
    gtao = new GTAOPass(scene, camera, window.innerWidth, window.innerHeight);
    gtao.output = GTAOPass.OUTPUT.Default;
    gtao.blendIntensity = 0.85;
    gtao.updateGtaoMaterial({ radius: 0.6, distanceExponent: 1.6, thickness: 1.5, scale: 1.0, samples: 12 });
    gtao.updatePdMaterial({ lumaPhi: 10, depthPhi: 2, normalPhi: 3, radius: 6, rings: 2, samples: 12 });
    composer.addPass(gtao);
  } catch (e) { console.warn('GTAO unavailable, continuing without it', e); gtao = null; }
}
if (Q.bloom) composer.addPass(new UnrealBloomPass(new THREE.Vector2(window.innerWidth, window.innerHeight), 0.32, 0.55, 0.9));

const gradePass = new ShaderPass({
  uniforms: { tDiffuse: { value: null }, time: { value: 0 }, res: { value: new THREE.Vector2() } },
  vertexShader: `varying vec2 vUv; void main(){ vUv = uv; gl_Position = projectionMatrix * modelViewMatrix * vec4(position,1.0); }`,
  fragmentShader: /* glsl */`
    uniform sampler2D tDiffuse; uniform float time; uniform vec2 res; varying vec2 vUv;
    void main() {
      vec3 c = texture2D(tDiffuse, vUv).rgb;
      float l = dot(c, vec3(0.2126, 0.7152, 0.0722));
      c = mix(vec3(l), c, 0.84);                                                   // muted, post-collapse palette
      c *= mix(vec3(0.90, 0.97, 1.04), vec3(1.05, 1.0, 0.90), smoothstep(0.02, 0.6, l)); // teal shadows / warm highlights
      vec2 q = vUv - 0.5; c *= 1.0 - dot(q, q) * 0.85;                             // vignette
      float g = fract(sin(dot(vUv * res + fract(time) * 917.0, vec2(12.9898, 78.233))) * 43758.5453) - 0.5;
      c += g * 0.016 * (0.25 + l);                                                 // film grain
      gl_FragColor = vec4(max(c, 0.0), 1.0);
    }`,
});
composer.addPass(gradePass);
composer.addPass(new OutputPass());

// -------------------------------------------------------------------------------------
// World + models
// -------------------------------------------------------------------------------------
const HOUSE = { x: -19, z: -8, ry: Math.PI / 2 };   // porch faces the road (+X)
const ROAD_EDGE = 5.6;                                // where the driveway meets the shoulder
addFlatPad(HOUSE.x, HOUSE.z, 8.5, 12);

const env = new Environment(scene, { quality: Q, anisotropy: renderer.capabilities.getMaxAnisotropy(), onStatus: (m) => setStatus(m) });

const manager = new THREE.LoadingManager();
manager.onProgress = (url, loaded, total) => setStatus(`Loading models… ${loaded}/${total}`, 0.5 + 0.45 * (loaded / total));
const models = new ModelLoader({ manager, renderer });

const controller = new FirstPersonController(camera, renderer.domElement, {
  heightAt: groundHeight, spawn: new THREE.Vector3(1.6, 0, 21), yaw: 0.28,
});

function rectOf(obj, pad = 0.2) {
  const b = new THREE.Box3().setFromObject(obj);
  return { x0: b.min.x - pad, x1: b.max.x + pad, z0: b.min.z - pad, z1: b.max.z + pad };
}

async function placeModels() {
  const exclusions = [];
  const load = (url) => models.load(url).catch((e) => { console.error(`Could not load ${url}`, e); return null; });
  const [house, car, crateA, crateB, crateC] = await Promise.all([
    load('./models/safehouse.glb'), load('./models/rusted_car.glb'),
    load('./models/supply_crate.glb'), load('./models/supply_crate.glb'), load('./models/supply_crate.glb'),
  ]);

  if (house) {
    const h = house.scene;
    h.position.set(HOUSE.x, terrainHeight(HOUSE.x, HOUSE.z), HOUSE.z); h.rotation.y = HOUSE.ry;
    scene.add(h); h.updateMatrixWorld(true);
    controller.addColliders(h); exclusions.push(rectOf(h, 0.1));
    // dirt driveway from the road to the porch steps
    const steps = h.localToWorld(new THREE.Vector3(0, 0, 7.0));
    env.addDriveway(-ROAD_EDGE, steps.x, steps.z, 1.25);
  }
  if (car) {
    const c = car.scene;
    c.position.set(5.5, terrainHeight(5.5, 4), 4); c.rotation.y = Math.PI / 2 - 0.36; // nosed toward the ditch
    scene.add(c); c.updateMatrixWorld(true);
    controller.addColliders(c); exclusions.push(rectOf(c, 0.0));
  }
  const crates = [];
  if (crateA) { crateA.scene.position.set(2.7, groundHeight(2.7, 0.8), 0.8); crateA.scene.rotation.y = 0.55; crates.push(crateA.scene); }
  if (crateB && house) {
    const p = house.scene.localToWorld(new THREE.Vector3(2.7, 0, 7.9));
    crateB.scene.position.set(p.x, terrainHeight(p.x, p.z), p.z); crateB.scene.rotation.y = 1.9; crates.push(crateB.scene);
  }
  if (crateC && house) {
    const p = house.scene.localToWorld(new THREE.Vector3(-2.9, 0.56, 4.5));
    crateC.scene.position.copy(p); crateC.scene.rotation.y = HOUSE.ry + 0.12; crates.push(crateC.scene);
  }
  for (const c of crates) { scene.add(c); c.updateMatrixWorld(true); controller.addColliders(c); exclusions.push(rectOf(c, 0.05)); }

  if (!house && !car && !crateA) {
    setStatus('Models failed to load – serve the folder over http (see README).');
  }
  return exclusions;
}
// -------------------------------------------------------------------------------------
// Boot
// -------------------------------------------------------------------------------------
async function boot() {
  setStatus('Generating procedural textures…', 0.05);
  await env.build();
  for (const r of env.colliderRoots) controller.addColliders(r);
  setStatus('Loading models…', 0.5);
  const exclusions = await placeModels();
  setStatus('Growing grass…', 0.96);
  await new Promise((r) => requestAnimationFrame(r));
  env.buildGrass(exclusions);

  // warm up: compile shaders + first shadow pass before showing the scene
  controller.update(0.016); updateSun(controller.position);
  renderer.compile(scene, camera);
  composer.render();

  ui.loading.classList.add('hidden');
  ui.overlay.classList.remove('hidden');
  requestAnimationFrame(loop);
}

ui.overlay.addEventListener('click', () => controller.requestLock());
controller.onLockChange = (locked) => {
  ui.overlay.classList.toggle('hidden', locked);
  ui.hud.classList.toggle('dim', !locked);
};

// exposure tweak while tuning:  [  and  ]
window.addEventListener('keydown', (e) => {
  if (e.code === 'BracketLeft') renderer.toneMappingExposure = Math.max(0.3, renderer.toneMappingExposure - 0.05);
  if (e.code === 'BracketRight') renderer.toneMappingExposure = Math.min(2.5, renderer.toneMappingExposure + 0.05);
});

window.addEventListener('resize', () => {
  const w = window.innerWidth, h = window.innerHeight;
  camera.aspect = w / h; camera.updateProjectionMatrix();
  renderer.setSize(w, h); composer.setSize(w, h);
  gradePass.uniforms.res.value.set(w, h);
});
gradePass.uniforms.res.value.set(window.innerWidth, window.innerHeight);

// -------------------------------------------------------------------------------------
// Loop
// -------------------------------------------------------------------------------------
const clock = new THREE.Clock();
let fpsAcc = 0, fpsFrames = 0;
function loop() {
  requestAnimationFrame(loop);
  const dt = Math.min(clock.getDelta(), 0.1), t = clock.elapsedTime;

  controller.update(dt);
  models.update(dt);
  env.update(dt, t, camera);
  updateSun(controller.position);
  sky.position.copy(camera.position);
  sky.material.uniforms.time.value = t;
  gradePass.uniforms.time.value = t;

  // HUD: stamina bar fades out when full
  const s = controller.staminaFraction;
  ui.staminaFill.style.transform = `scaleX(${s})`;
  ui.stamina.classList.toggle('full', s > 0.995 && !controller.sprinting);
  ui.stamina.classList.toggle('exhausted', controller.exhausted);

  composer.render(dt);

  fpsAcc += dt; fpsFrames++;
  if (fpsAcc > 0.5) { ui.fps.textContent = `${Math.round(fpsFrames / fpsAcc)} fps · ${qName}`; fpsAcc = 0; fpsFrames = 0; }
}

boot().catch((e) => { console.error(e); setStatus(`Startup error: ${e.message}`); });
