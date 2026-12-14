// main.js – the game. Phase 4: imported by MainMenu.js only after the player presses Start / Continue,
// with options on window.__GAME_OPTS = { quality, touch, continueSave }.
import * as THREE from 'three';
// Phase 8: post-processing, camera feel, pause/settings
import { PostFX, CameraFeel } from './PostFX.js';
import { SettingsMenu } from './SettingsMenu.js';
// v1.1: urban city district
import * as CITY from './CityLayout.js';
import { CityProps } from './CityProps.js';
// v1.2: enterable buildings, doors, indoor atmosphere
import { InteriorSystem } from './InteriorSystem.js';
import { ElevatorSystem } from './ElevatorSystem.js';   // v1.4 high-rise elevators

import { ModelLoader } from './ModelLoader.js';
import { FirstPersonController } from './FirstPersonController.js';
import { Environment, terrainHeight, groundHeight, addFlatPad } from './Environment.js';
// Phase 2
import { GameState } from './GameState.js';
import { HUD } from './HUD.js';
import { Particles } from './Particles.js';
import { WeaponSystem } from './WeaponSystem.js';
import { ZombieManager } from './ZombieManager.js';
import { ScavengeSystem } from './ScavengeSystem.js';
// Phase 3
import { DayNightCycle, ReflectionProbe } from './Environment.js';
import { AudioDirector } from './AudioDirector.js';
import { FlashlightSystem } from './FlashlightSystem.js';
import { CommunityManager, TRAITS } from './CommunityManager.js';
import { BaseManager, FACILITIES, CRAFTS } from './BaseManager.js';
// Phase 4
import { VehicleSystem, VehicleFleet, CRUISER } from './VehicleSystem.js';   // v1.5: + police cruisers
import { OutpostSystem } from './OutpostSystem.js';
import { SaveSystem, SaveManager } from './SaveSystem.js';
import { MobileControls } from './MobileControls.js';
// Phase 5
import { WeatherSystem } from './WeatherSystem.js';
import { SiegeManager } from './SiegeManager.js';
import { CheatMenu } from './CheatMenu.js';
// Phase 6
import { FollowerSystem } from './FollowerSystem.js';
import { MapSystem } from './MapSystem.js';
import { RadioSystem } from './RadioSystem.js';
// Phase 7
import { ThrowableSystem } from './ThrowableSystem.js';
import { PlagueHeartSystem } from './PlagueHeartSystem.js';

// -------------------------------------------------------------------------------------
// Quality presets – chosen in the Main Menu (or ?q=low|medium|high when main.js is opened directly)
// -------------------------------------------------------------------------------------
const PRESETS = {
  low:    { shadow: 512,  softShadows: false, grass: 9000,  pines: 160, dust: 250, ao: false, msaa: 0, dpr: 1,   bloom: false, texSize: 512,  far: 240,  fogMul: 1.55, torchShadow: false, extraZombies: false, rain: 1200, wetRoads: false, siegeMax: 5, post: false, cullDist: 75, streetLights: 0, lampCones: false, ibl: { size: 64, interval: 6 }, exposure: 1.0 },
  medium: { shadow: 1024, softShadows: false, grass: 26000, pines: 380, dust: 600, ao: false, msaa: 2, dpr: 1.5, bloom: true,  texSize: 1024, far: 650,  fogMul: 1.15, torchShadow: false, extraZombies: true,  rain: 3500, wetRoads: true,  siegeMax: 7, post: true,  cullDist: 120, streetLights: 5, lampCones: true, ibl: { size: 128, interval: 2.5 }, exposure: 1.0 },
  high:   { shadow: 2048, softShadows: true,  grass: 48000, pines: 600, dust: 900, ao: true,  msaa: 4, dpr: 2,   bloom: true,  texSize: 1024, far: 3000, fogMul: 1.0,  torchShadow: true,  extraZombies: true,  rain: 6000, wetRoads: true,  siegeMax: 9, post: true,  cullDist: 180, streetLights: 5, lampCones: true, ibl: { size: 256, interval: 1.2 }, exposure: 1.0 },
};
const OPTS = window.__GAME_OPTS ?? {};
const qName = OPTS.quality ?? new URLSearchParams(location.search).get('q') ?? 'high';
const IS_MOBILE = !!OPTS.touch || (typeof navigator !== 'undefined' && (
  navigator.maxTouchPoints > 0 || /iPhone|iPad|iPod|Android/i.test(navigator.userAgent)
));
const TOUCH = IS_MOBILE;

// Keep desktop presets untouched; on phones/tablets, cap shader-heavy settings so iOS WebGL never drops context
const Q = { ...(PRESETS[qName] ?? PRESETS.high) };
if (IS_MOBILE) {
  Q.dpr = Math.min(Q.dpr, 1.25);
  Q.shadow = Math.min(Q.shadow, 1024);
  Q.softShadows = false;
  Q.torchShadow = false;                         // avoids double shadow-caster PBR shader permutations on mobile
  Q.streetLights = Math.min(Q.streetLights, 2);  // keeps fragment shader instruction count fast on mobile GPUs
  Q.grass = Math.min(Q.grass, 14000);
  Q.texSize = 512;
  Q.ao = false;
  Q.msaa = 0;
  Q.ibl = { size: Math.min(Q.ibl.size, 64), interval: Math.max(Q.ibl.interval, 3) };
}

const nextFrame = () => new Promise((r) => requestAnimationFrame(r));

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
const renderer = new THREE.WebGLRenderer({
  antialias: !IS_MOBILE && Q.msaa === 0,
  powerPreference: 'high-performance',
});
renderer.setPixelRatio(Math.min(window.devicePixelRatio, Q.dpr));
renderer.setSize(window.innerWidth, window.innerHeight);
renderer.outputColorSpace = THREE.SRGBColorSpace;
renderer.toneMapping = THREE.ACESFilmicToneMapping;
renderer.toneMappingExposure = Q.exposure ?? 1.0;          // v1.5.2: ACES filmic, balanced for the IBL
renderer.shadowMap.enabled = Q.shadow > 0;
renderer.shadowMap.type = Q.softShadows ? THREE.PCFSoftShadowMap : THREE.PCFShadowMap;
document.body.appendChild(renderer.domElement);

renderer.domElement.addEventListener('webglcontextlost', (e) => {
  e.preventDefault();
  setStatus('Graphics memory low on mobile — try Medium or Low quality in settings.');
});

const scene = new THREE.Scene();
const camera = new THREE.PerspectiveCamera(72, window.innerWidth / window.innerHeight, 0.05, Q.far);   // draw distance by quality
const SKY_R = Math.min(1000, Q.far * 0.85);

// -------------------------------------------------------------------------------------
// Atmosphere: golden-hour overcast sky shader, matching exponential fog
// -------------------------------------------------------------------------------------
const SUN_DIR = new THREE.Vector3(0.55, 0.24, -0.80).normalize();
const FOG_COLOR = new THREE.Color(0x9c8a79);      // dusty, smoke-tinted haze
scene.fog = new THREE.FogExp2(FOG_COLOR, 0.0105 * Q.fogMul);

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
  const sky = new THREE.Mesh(new THREE.SphereGeometry(SKY_R, 48, 24), mat);
  sky.frustumCulled = false; sky.renderOrder = -10; sky.name = 'Sky';
  return sky;
}
const sky = makeSky();
scene.add(sky);

// v1.5.2: image-based lighting from a procedural city reflection probe (Environment.js)
const reflections = new ReflectionProbe(renderer, scene, Q.ibl);
try {
  reflections.update(0, { sky, force: true });
} catch (e) {
  console.warn('Initial reflection probe deferred:', e);
}
scene.environmentIntensity = 0.55;

// -------------------------------------------------------------------------------------
// Lights
// -------------------------------------------------------------------------------------
const hemi = new THREE.HemisphereLight(0xb7c3cf, 0x4a3f33, 0.9);
scene.add(hemi);

const SHADOW_EXTENT = Q.shadow <= 512 ? 28 : 38;
const sun = new THREE.DirectionalLight(0xffcf9a, 4.2);
sun.castShadow = true;
sun.shadow.mapSize.set(Q.shadow, Q.shadow);
Object.assign(sun.shadow.camera, { left: -SHADOW_EXTENT, right: SHADOW_EXTENT, top: SHADOW_EXTENT, bottom: -SHADOW_EXTENT, near: 1, far: 260 });
sun.shadow.camera.updateProjectionMatrix();
// v1.5.2: bias scaled to the shadow texel (no acne, no peter-panning) + soft PCF radius on Medium
{ const texel = (2 * SHADOW_EXTENT) / Math.max(1, Q.shadow);
  sun.shadow.bias = -0.00018; sun.shadow.normalBias = Math.min(0.07, texel * 0.62); sun.shadow.radius = Q.softShadows ? 1 : 2.5; }
scene.add(sun, sun.target);

// keep the shadow frustum centred on the player, snapped to whole shadow texels (no shimmer)
const _lr = new THREE.Vector3(), _lu = new THREE.Vector3(), _c = new THREE.Vector3();
_lr.crossVectors(SUN_DIR, new THREE.Vector3(0, 1, 0)).normalize(); _lu.crossVectors(_lr, SUN_DIR).normalize();
function updateSun(focus) {
  _lr.crossVectors(SUN_DIR, new THREE.Vector3(0, 1, 0)).normalize(); _lu.crossVectors(_lr, SUN_DIR).normalize();
  const texel = (2 * SHADOW_EXTENT) / Q.shadow;
  const a = Math.round(focus.dot(_lr) / texel) * texel, b = Math.round(focus.dot(_lu) / texel) * texel, c = focus.dot(SUN_DIR);
  _c.copy(_lr).multiplyScalar(a).addScaledVector(_lu, b).addScaledVector(SUN_DIR, c);
  sun.target.position.copy(_c);
  sun.position.copy(_c).addScaledVector(SUN_DIR, 120);
}

// -------------------------------------------------------------------------------------
// Post-processing (Phase 8: PostFX.js) – Medium/High: half-res bloom, grade, vignette, grain, lens & damage FX.
// Low: renders straight to the screen.
// -------------------------------------------------------------------------------------
const postfx = new PostFX({ renderer, scene, camera, quality: Q, qualityName: qName });

// -------------------------------------------------------------------------------------
// World + models
// -------------------------------------------------------------------------------------
// v1.1 Urban City District (see CityLayout.js): Main Avenue runs north–south at x = 0, 1st Street crosses at z = 6,
// Mill Street at z = −132. The safehouse is the fortified building on the SW corner of 1st & Main.
const HOUSE = { x: CITY.ENTERABLE.safehouse.x, z: CITY.ENTERABLE.safehouse.z, ry: CITY.ENTERABLE.safehouse.ry };   // corner lot, porch faces Main Avenue (+X)
addFlatPad(HOUSE.x, HOUSE.z, 8.5, 12);
const STORE = CITY.ENTERABLE.store, CLINIC = CITY.ENTERABLE.clinic;   // v1.2 enterable scavenge buildings
const HOUSE2 = CITY.ENTERABLE.house2, APART = CITY.ENTERABLE.apartment;  // v1.3 two-storey buildings
const OUTPOST = { x: 16, z: -72, ry: -Math.PI / 2 };       // the gated depot in the east block, door facing the avenue
const TRUCK = { x: -5.4, z: -14, yaw: Math.PI / 2 };        // parallel-parked at the curb outside the safehouse, nose north
addFlatPad(OUTPOST.x, OUTPOST.z, 7, 11);
const GAS = { x: -22.4, z: -150, ry: Math.PI / 2 };        // corner gas station at Mill & Main, forecourt on the avenue
addFlatPad(GAS.x + 3, GAS.z, 13, 18);
// Plague Heart sites: behind the gas station store, inside the depot yard, the far south corner lot
const HEARTS = [
  { id: 'gas', name: 'Gas Station', x: -33.9, z: -150, guards: 2 },
  { id: 'garage', name: 'Depot', x: 22, z: -64, guards: 2 },
  { id: 'south', name: 'Far South', x: 18, z: -189, guards: 3, sprinter: true },
];
for (const h of HEARTS) addFlatPad(h.x, h.z, 4, 8);

const env = new Environment(scene, { quality: Q, anisotropy: renderer.capabilities.getMaxAnisotropy(), onStatus: (m) => setStatus(m) });

const manager = new THREE.LoadingManager();
manager.onProgress = (url, loaded, total) => setStatus(`Loading models… ${loaded}/${total}`, 0.5 + 0.45 * (loaded / total));
const models = new ModelLoader({ manager, renderer, maxTextureSize: Q.texSize, lite: qName === 'low' });

const SPAWN = new THREE.Vector3(1.6, 0, 21), SPAWN_YAW = 0.28;
const controller = new FirstPersonController(camera, renderer.domElement, {
  heightAt: groundHeight, spawn: SPAWN, yaw: SPAWN_YAW,
});
scene.add(camera); // Phase 2: the crowbar viewmodel is parented to the camera
const camFeel = new CameraFeel(camera, controller);   // Phase 8: lean into strafes / turns

// Phase 2 systems (created in boot)
let game = null, hud = null, particles = null, zombies = null, weapon = null, scavenge = null;
// Phase 3 systems
const audio = new AudioDirector();
env.audio = audio;                                   // v1.5.1: shorting streetlights buzz
const interior = new InteriorSystem({ scene, controller, camera, audio, quality: Q, touch: TOUCH });   // v1.2 (hud / zombies wired in boot)
let flashlight = null, dayNight = null, community = null, base = null;
let paused = false;            // Community menu / KIA screen freeze the world
const LOCKER_LOCAL = new THREE.Vector3(-4.45, 0.6, 3.0);   // v1.2: inside the main room, against the left wall (faces into the room)
const ZOMBIE_SPAWNS = [[-4, 32], [5, -22], [-3, -48], [28, 22], [-20, 6], [28, -30], [3, -42],   // v1.1: streets & alleys
  [-12, -90], [9, -80], [24, -80],     // the depot
  [-24, -138], [-8, -164],             // the gas station
  [-28, 40], [16, -132]];
if (!Q.extraZombies) ZOMBIE_SPAWNS.splice(3, 3);   // low quality: fewer walkers on the street
// v1.4 downtown: avenues, alleys and the intersections round the towers
ZOMBIE_SPAWNS.push(...[[0, 100], [-60, 120], [60, 180], [28, 150], [-28, 200], [-4, 225], [40, 70], [-45, 140]].slice(0, Q.extraZombies ? 8 : 4));
const TOWER_IDS = ['officeTower', 'apartmentTower'];   // v1.4 high-rises (CityLayout.ENTERABLE)
let vehicle = null, outpost = null, saves = null, mobile = null;
let weather = null, siege = null, cheats = null;   // Phase 5
let followers = null, map = null, radio = null;     // Phase 6
let throwables = null, hearts = null;               // Phase 7
let settings = null;                                // Phase 8: pause / settings menu
let cityProps = null;                               // v1.1: instanced storefronts, cruisers, dumpsters, barricades
let elevators = null;                               // v1.4: tower elevators

/** Phase 6: shared pause + pointer-lock handling for overlays (cheat menu, map, trader) */
function overlayOpen(st) { st.lock = controller.enabled; st.paused = !paused; paused = true; controller.releaseLock(); }
function overlayClose(st) { if (st.paused) paused = false; st.paused = false; if (st.lock || TOUCH) controller.requestLock(); }

function rectOf(obj, pad = 0.2) {
  const b = new THREE.Box3().setFromObject(obj);
  return { x0: b.min.x - pad, x1: b.max.x + pad, z0: b.min.z - pad, z1: b.max.z + pad };
}

async function placeModels() {
  const exclusions = [];
  const load = (url) => models.load(url).catch((e) => { console.error(`Could not load ${url}`, e); return null; });
  const crateUrl = './models/supply_crate.glb';
  const [house, car, crateA, crateB, crateC, ...extraCrates] = await Promise.all([
    load('./models/safehouse.glb'), load('./models/rusted_car.glb'),
    load(crateUrl), load(crateUrl), load(crateUrl),
    load(crateUrl), load(crateUrl), load(crateUrl), load(crateUrl),   // Phase 2: 4 more scavenge spots
  ]);
  const locker = await load('./models/supply_locker.glb');              // Phase 3
  setStatus('Loading models… truck & outpost', 0.82);
  const [truck, shed] = await Promise.all([load('./models/pickup_truck.glb'), load('./models/outpost_shed.glb')]);   // Phase 4
  setStatus('Loading models… gas station', 0.86);
  const [gas, ...gasCrateInst] = await Promise.all([load('./models/gas_station.glb'), load(crateUrl), load(crateUrl), load(crateUrl)]);   // Phase 5
  setStatus('Loading models… the corner market & the clinic', 0.87);
  const [store, clinic] = await Promise.all([load('./models/corner_store.glb'), load('./models/clinic_interior.glb')]);   // v1.2

  if (house) {
    const h = house.scene;
    h.position.set(HOUSE.x, terrainHeight(HOUSE.x, HOUSE.z), HOUSE.z); h.rotation.y = HOUSE.ry;
    scene.add(h); h.updateMatrixWorld(true);
    interior.add('safehouse', h);              // v1.2: colliders, door, nav graph, interior culling
    exclusions.push(rectOf(h, 0.1));
  }
  for (const [inst, E, id] of [[store, STORE, 'store'], [clinic, CLINIC, 'clinic']]) {
    if (!inst) continue;
    const r = inst.scene;
    r.position.set(E.x, groundHeight(E.x - Math.sin(E.ry) * 3, E.z - Math.cos(E.ry) * 3), E.z); r.rotation.y = E.ry;   // lot level
    scene.add(r); r.updateMatrixWorld(true);
    interior.add(id, r);
    exclusions.push(rectOf(r, 0.2));
  }
  if (car) {
    const c = car.scene;
    c.position.set(4.2, groundHeight(4.2, 5), 5); c.rotation.y = Math.PI / 2 - 0.5;   // v1.1: crashed in the 1st & Main intersection
    scene.add(c); c.updateMatrixWorld(true);
    controller.addColliders(c); exclusions.push(rectOf(c, 0.0));
  }
  const crates = [];
  if (crateA) { crateA.scene.position.set(2.7, groundHeight(2.7, 0.8), 0.8); crateA.scene.rotation.y = 0.55; crates.push(crateA.scene); }
  if (crateB && house) {
    const p = house.scene.localToWorld(new THREE.Vector3(3.0, 0, 8.0));
    crateB.scene.position.set(p.x, terrainHeight(p.x, p.z), p.z); crateB.scene.rotation.y = 1.9; crates.push(crateB.scene);
  }
  if (crateC && house) {
    const p = house.scene.localToWorld(new THREE.Vector3(-2.9, 0.56, 4.5));
    crateC.scene.position.copy(p); crateC.scene.rotation.y = HOUSE.ry + 0.12; crates.push(crateC.scene);
  }
  // Phase 2 crates: behind the car, back yard, side yard, under the dead tree
  const extraSpots = [];
  if (car) extraSpots.push([car.scene.localToWorld(new THREE.Vector3(-3.2, 0, 0.5)), 0.3]);
  if (house) {
    extraSpots.push([house.scene.localToWorld(new THREE.Vector3(-2.2, 0, -5.6)), 2.4]);
    extraSpots.push([house.scene.localToWorld(new THREE.Vector3(6.4, 0, -1.0)), -0.7]);
  }
  extraSpots.push([new THREE.Vector3(-13.1, 0, 4.7), 1.1]);   // on 1st Street
  extraSpots.forEach(([p, ry], i) => {
    const inst = extraCrates[i]; if (!inst) return;
    inst.scene.position.set(p.x, groundHeight(p.x, p.z), p.z); inst.scene.rotation.y = ry; crates.push(inst.scene);
  });
  for (const c of crates) { scene.add(c); c.updateMatrixWorld(true); controller.addColliders(c); exclusions.push(rectOf(c, 0.05)); }

  if (!house && !car && !crateA) {
    setStatus('Models failed to load – serve the folder over http (see README).');
  }
  if (locker && house) {   // Phase 3: deposit / character-swap station – v1.2: inside, against the main-room wall
    const p = house.scene.localToWorld(LOCKER_LOCAL.clone());
    locker.scene.position.copy(p); locker.scene.rotation.y = HOUSE.ry + Math.PI / 2;
    scene.add(locker.scene); locker.scene.updateMatrixWorld(true); controller.addColliders(locker.scene);
  }
  if (shed) {   // Phase 4 outpost building
    const s = shed.scene;
    s.position.set(OUTPOST.x, terrainHeight(OUTPOST.x, OUTPOST.z), OUTPOST.z); s.rotation.y = OUTPOST.ry;
    scene.add(s); s.updateMatrixWorld(true); exclusions.push(rectOf(s, 0.3));
    interior.add('outpost', s);                // v1.3: hinged door + watch / storage room (colliders come from the model)
  }
  if (truck) { scene.add(truck.scene); exclusions.push({ x0: TRUCK.x - 3, x1: TRUCK.x + 3, z0: TRUCK.z - 3, z1: TRUCK.z + 3 }); }
  const gasCrates = [];
  if (gas) {   // Phase 5 POI
    const g = gas.scene;
    g.position.set(GAS.x, terrainHeight(GAS.x, GAS.z), GAS.z); g.rotation.y = GAS.ry;
    scene.add(g); g.updateMatrixWorld(true); exclusions.push(rectOf(g, 0.5));
    interior.add('gas', g);                    // v1.3: the mart behind the pumps is enterable
    [[4.3, 0.2, 1.6], [-1.4, 8.6, 0.4], [3.9, 3.1, 2.4]].forEach(([lx, lz, ry], i) => {
      const inst = gasCrateInst[i]; if (!inst) return;
      const p = g.localToWorld(new THREE.Vector3(lx, 0.12, lz));
      inst.scene.position.copy(p); inst.scene.rotation.y = GAS.ry + ry;
      scene.add(inst.scene); inst.scene.updateMatrixWorld(true); controller.addColliders(inst.scene); exclusions.push(rectOf(inst.scene, 0.05));
      gasCrates.push(inst.scene);
    });
  }
  // v1.3: the two-storey house and the Miller Building (registered after every older building: save order)
  setStatus('Loading models… two-storey buildings', 0.875);
  const [house2, apart] = await Promise.all([load('./models/house_2story.glb'), load('./models/apartment_2story.glb')]);
  for (const [inst, E, id] of [[house2, HOUSE2, 'house2'], [apart, APART, 'apartment']]) {
    if (!inst) continue;
    const r = inst.scene;
    r.position.set(E.x, groundHeight(E.x - Math.sin(E.ry) * 3, E.z - Math.cos(E.ry) * 3), E.z); r.rotation.y = E.ry;
    scene.add(r); r.updateMatrixWorld(true);
    interior.add(id, r);
    exclusions.push(rectOf(r, 0.3));
  }
  // v1.4: the downtown high-rises (registered last: save order)
  setStatus('Loading models… downtown high-rises', 0.877);
  const towerInst = await Promise.all(TOWER_IDS.map((id) => load(`./models/${CITY.ENTERABLE[id].model}.glb`)));
  const towers = [];
  TOWER_IDS.forEach((id, i) => {
    const inst = towerInst[i], E = CITY.ENTERABLE[id]; if (!inst) return;
    const r = inst.scene;
    r.position.set(E.x, groundHeight(E.x - Math.sin(E.ry) * 3, E.z - Math.cos(E.ry) * 3), E.z); r.rotation.y = E.ry;
    scene.add(r); r.updateMatrixWorld(true);
    interior.add(id, r);
    exclusions.push(rectOf(r, 0.4));
    towers.push(r);
  });
  // v1.5: the downtown Police Precinct (registered after the towers: save order) + the drivable cruisers
  setStatus('Loading models… the police precinct', 0.878);
  const [precinct, ...cruiserInst] = await Promise.all([load('./models/police_station.glb'), ...CITY.CRUISERS.map(() => load('./models/police_cruiser.glb'))]);
  if (precinct) {
    const E = CITY.ENTERABLE.precinct, r = precinct.scene;
    r.position.set(E.x, groundHeight(E.x - Math.sin(E.ry) * 3, E.z - Math.cos(E.ry) * 3), E.z); r.rotation.y = E.ry;
    scene.add(r); r.updateMatrixWorld(true);
    interior.add('precinct', r);
    exclusions.push(rectOf(r, 0.4));
    towers.push(r);                                    // (bullets hit its walls, like the towers)
  }
  const cruisers = [];
  CITY.CRUISERS.forEach((c, i) => { const inst = cruiserInst[i]; if (!inst) return; scene.add(inst.scene); cruisers.push({ model: inst.scene, spot: c }); exclusions.push({ x0: c.x - 3, x1: c.x + 3, z0: c.z - 3, z1: c.z + 3 }); });
  const precinctCrates = [];
  for (const sp of interior.crateSpots('precinct')) {
    const inst = await load(crateUrl); if (!inst) continue;
    inst.scene.position.copy(sp.pos); inst.scene.rotation.y = sp.yaw;
    scene.add(inst.scene); inst.scene.updateMatrixWorld(true); controller.addColliders(inst.scene);
    precinctCrates.push(inst.scene);
  }
  // high-value supply crates inside the gas station and upstairs in the two-storey buildings (v1.4: + tower floors & roofs)
  const indoorCrates = [];
  for (const id of ['gas', 'house2', 'apartment', ...TOWER_IDS]) for (const sp of interior.crateSpots(id)) {
    const inst = await load(crateUrl); if (!inst) continue;
    inst.scene.position.copy(sp.pos); inst.scene.rotation.y = sp.yaw;
    scene.add(inst.scene); inst.scene.updateMatrixWorld(true); controller.addColliders(inst.scene);
    indoorCrates.push({ obj: inst.scene, id });
  }
  // v1.1: the city blocks – storefronts, cruisers, dumpsters, barricades (InstancedMesh) + their colliders
  setStatus('Building the city blocks…', 0.88);
  cityProps = await new CityProps({ scene, loader: models, quality: Q, heightAt: groundHeight, addCollider: (m) => controller.addColliders(m) }).build();
  for (const r of cityProps.footprints()) exclusions.push(r);
  // v1.2: the enterable buildings are not zombie line-of-sight blockers (InteriorSystem does that in 2D, far cheaper
  // than raycasting their merged meshes) but bullets still hit their walls and boards
  return { exclusions, crates, blockers: [car?.scene, ...cityProps.colliders].filter(Boolean), enterRoots: [house?.scene, store?.scene, clinic?.scene, shed?.scene, gas?.scene, house2?.scene, apart?.scene, ...towers].filter(Boolean), cruisers, precinctCrates, house: house?.scene, car: car?.scene, locker: locker?.scene, truck: truck?.scene, shed: shed?.scene, gas: gas?.scene, gasCrates, indoorCrates };
}
// -------------------------------------------------------------------------------------
// Boot
// -------------------------------------------------------------------------------------
async function boot() {
  setStatus('Generating procedural textures…', 0.05);
  await env.build();
  for (const r of env.colliderRoots) controller.addColliders(r);
  setStatus('Loading models…', 0.5);
  const { exclusions, crates, blockers, enterRoots, house, car, locker, truck, shed, gas, gasCrates, indoorCrates, cruisers, precinctCrates } = await placeModels();
  setStatus('Growing grass…', 0.9);
  await nextFrame();
  env.buildGrass(exclusions);

  // ---- Phase 2 ----------------------------------------------------------------------
  setStatus('Waking the dead…', 0.93);
  game = new GameState();
  hud = new HUD(game, controller);
  particles = new Particles(scene, { heightAt: groundHeight });
  zombies = new ZombieManager({ scene, loader: models, game, controller, heightAt: groundHeight, blockers: [...blockers, ...env.colliderRoots] });
  zombies.cullDist = Q.cullDist ?? 150;   // Phase 8: hide far zombies (fog hides them anyway)
  zombies.snap = (p) => { const [x, z] = CITY.snapWalkable(p.x, p.z); p.x = x; p.z = z; };   // v1.1
  // v1.2: doors + navigation through doorways for zombies and NPCs
  Object.assign(interior, { hud, zombies, game });
  zombies.nav = interior;
  interior.onNoise = (p, r) => game.emitNoise(p, r, { loudness: 0.45, source: 'door' });
  // v1.4: elevators in the towers (cab, landing doors, call buttons, breaker) – followers are wired in Phase 6
  elevators = new ElevatorSystem({ scene, controller, camera, hud, audio, game, interior, zombies, touch: TOUCH });
  for (const id of TOWER_IDS) { const b = interior.buildings.find((x) => x.id === id); if (b) elevators.add(id, b); }
  elevators.addEventListener('power', (e) => { if (e.detail.on) saves?.saveNow('power'); });
  await zombies.spawn(ZOMBIE_SPAWNS);
  weapon = new WeaponSystem({ camera, loader: models, controller, game, particles, zombies, world: [...blockers, ...enterRoots, ...crates, ...env.colliderRoots] });
  await weapon.init();
  scavenge = new ScavengeSystem({ camera, controller, game, hud, crates, weapon });
  interior.onShake = (k) => weapon.addShake(k);
  scavenge.occluded = (eye, p) => !interior.lineClear(eye, p);

  game.addEventListener('damaged', () => weapon.addShake(0.7));

  // ---- Phase 3 ----------------------------------------------------------------------
  setStatus('Gathering survivors…', 0.97);
  dayNight = new DayNightCycle({ scene, sun, hemi, sky, sunDir: SUN_DIR, env, lengthSec: 600, startHour: 16.5, densityMul: Q.fogMul });
  flashlight = new FlashlightSystem({ scene, camera, controller, audio, shadows: Q.torchShadow });
  interior.flashlightOn = () => flashlight.on;
  // v1.5.1: the torch emitter rides out in front of the gun – this tells it how far the nearest wall is
  { const ray = new THREE.Raycaster(); flashlight.probe = (o, d, far) => { ray.set(o, d); ray.far = far; const h = ray.intersectObjects(weapon.world, true)[0]; return h ? h.distance : null; }; }
  flashlight.isolateViewmodel(weapon.root);           // v1.5.1: no torch glare on the viewmodel
  community = new CommunityManager({ game, controller, weapon });
  base = new BaseManager({ game, community, controller, camera, hud, weapon, house, locker, audio });
  base.occluded = (eye, p) => !interior.lineClear(eye, p);
  for (const [k, n] of [['food', 4], ['meds', 1], ['materials', 4]]) game.addResource(k, n);   // starting stock
  hud.setSurvivor(community.active);
  community.addEventListener('switched', (e) => hud.setSurvivor(e.detail));

  // sleepers: slumped against the car, on the porch, behind the house
  if (car && house) {
    const sleepers = [
      { pos: car.localToWorld(new THREE.Vector3(0.4, 0, -1.3)), yaw: car.rotation.y + Math.PI },
      { pos: house.localToWorld(new THREE.Vector3(-3.6, 0.56, 5.45)), yaw: HOUSE.ry + Math.PI },   // beside the porch crate
      { pos: house.localToWorld(new THREE.Vector3(0.8, 0, -5.2)), yaw: HOUSE.ry + Math.PI },
    ];
    await zombies.addSleepers(sleepers);
  }
  zombies.isLit = (p) => flashlight.isLit(p);
  zombies.onKill = () => community.addKill();
  zombies.onJumpScare = (z, kind) => {
    audio.stinger(); hud.scare(); weapon.addShake(1.15);
    camera.fov -= 9; camera.updateProjectionMatrix();          // controller eases the FOV back
    flashlight.flickerT = 0.45;
    if (kind === 'ambush') hud.toast('AMBUSH!', true);
  };
  scavenge.onCrash = (c, ambush) => {
    audio.crash();
    if (ambush) setTimeout(() => { const d = new THREE.Vector3(); camera.getWorldDirection(d); zombies.ambush(controller.position, d); }, 350);
  };
  scavenge.onLoot = (kind) => { if (kind === 'rucksack') audio.rucksack(true); };
  weapon.onSwing = () => audio.swing();
  weapon.onHitZombie = (z, head) => audio.hitFlesh(head);
  weapon.onHitWorld = () => audio.clang();
  base.onOpenMenu = () => openMenu();
  dayNight.addEventListener('newDay', (e) => {
    game.day = e.detail;
    const lines = base.onNewDay(e.detail);
    hud.banner(`Day ${e.detail}`, lines);
  });
  dayNight.addEventListener('phase', (e) => {
    if (e.detail === 'Dusk') hud.toast('The light is going. Get your flashlight ready (F).');
    if (e.detail === 'Night') hud.toast('Night. They hunt by sound — and they can see your light.', true);
  });

  game.addEventListener('died', () => onSurvivorDied());
  game.addEventListener('damaged', (e) => postfx.flashHurt(Math.min(1.5, e.detail.amount / 15)));   // Phase 8

  // ---- Phase 4 ----------------------------------------------------------------------
  setStatus('Loading world… special infected', 0.985);
  await zombies.addSpecial('sprinter', new THREE.Vector3(-22, 0, -42));
  await zombies.addSpecial('screamer', new THREE.Vector3(6, 0, -58));
  zombies.onLockOn = () => { hud.toast('Something fast is coming…', true); weapon.addShake(0.3); };
  zombies.onScream = (z) => {
    const d = Math.hypot(z.pos.x - controller.position.x, z.pos.z - controller.position.z);
    const k = THREE.MathUtils.clamp(1 - d / 45, 0.25, 1);
    hud.screamFx(k); weapon.addShake(0.9 * k);
    hud.toast('A SCREAMER — the whole street heard that', true);
  };
  zombies.onLand = (z) => particles.splat(z.pos.x, z.pos.z, 1.1);

  if (truck) {
    // v1.5: the pickup + the downtown police cruisers behind one VehicleFleet (same API as the old single vehicle)
    const pickup = new VehicleSystem({ scene, model: truck, camera, controller, game, hud, audio, zombies, particles, heightAt: groundHeight, base });
    pickup.placeAt(TRUCK.x, TRUCK.z, TRUCK.yaw);
    pickup.fuel = 65;
    const cops = cruisers.map(({ model, spot }) => {
      const v = new VehicleSystem({ scene, model, camera, controller, game, hud, audio, zombies, particles, heightAt: groundHeight, base, cfg: CRUISER, name: spot.name });
      v.placeAt(spot.x, spot.z, spot.yaw); v.fuel = 55 + Math.round(Math.random() * 30); v.health = 80 + Math.round(Math.random() * 20);
      return v;
    });
    vehicle = new VehicleFleet([pickup, ...cops], { scene });
    for (const v of vehicle.list) v.touch = TOUCH;
    hud.vehicle = vehicle;
    vehicle.addEventListener('siren', (e) => { if (e.detail) hud.toast('SIREN ON — every zombie for blocks is coming to the car', true); else hud.toast('Siren off'); saves?.saveNow('siren'); });
    vehicle.addEventListener('enter', () => { weapon.root.visible = false; controller.sprinting = false; flashlight.on && flashlight.toggle(); hud.prompt(null); hud.progress(0); });
    vehicle.addEventListener('exit', () => {
      weapon.root.visible = true;
      // the E press that got us out must not also trigger the locker / crate / outpost next frame
      for (const sys of [base, scavenge, outpost, interior]) if (sys) sys._ePrev = true;
      saves?.saveNow('vehicle');
    });
    vehicle.addEventListener('crash', (e) => weapon.addShake(Math.min(1, e.detail / 12)));
    vehicle.addEventListener('roadkill', () => { weapon.addShake(0.45); weapon.hitStop = 0.05; community.addKill(); });
    const busy = weapon.busy; weapon.busy = () => busy() || vehicle.driving;
  }
  if (shed) {
    outpost = new OutpostSystem({ scene, model: shed, game, hud, zombies, controller, camera, base, audio, name: 'Route 9 Garage', cost: 6 });
    interior.gates = { outpost: () => outpost.claimed };   // v1.3: the shelter's lantern burns once it is yours
  }
  interior.gates = { ...(interior.gates ?? {}) };
  for (const id of TOWER_IDS) interior.gates[id] = () => !!elevators?.powered(id);   // v1.4: towers light up once the breaker is on
  saves = new SaveManager({ game, community, base, dayNight, scavenge, vehicle, outposts: outpost ? [outpost] : [], controller, hud });
  base.addEventListener('deposit', () => saves.saveNow('deposit'));
  base.addEventListener('upgraded', () => saves.saveNow('upgrade'));
  outpost?.addEventListener('claimed', () => saves.saveNow('outpost'));
  dayNight.addEventListener('newDay', () => saves.saveNow('dawn'));
  if (TOUCH) {
    mobile = new MobileControls({
      controller, weapon, hud, vehicle,
      onFlashlight: () => toggleLight(),
      onSiren: () => { if (vehicle?.driving && !vehicle.toggleSiren()) hud.toast('No siren in the pickup'); },   // v1.5
      onMenu: () => (hud.menuOpen ? closeMenu() : openMenu()),
      onMap: () => { if (map?.isOpen) map.close(); else if (map && !hud.menuOpen && !kiaOpen && !game.dead) map.open(); },
      throwables: null,   // set in Phase 7 setup
    });
    ui.overlay.querySelector('h2').textContent = 'Tap to play';
    const go = ui.overlay.querySelector('.go'); if (go) go.textContent = '— Tap anywhere —';
    const keys = ui.overlay.querySelector('.keys'); if (keys) keys.innerHTML = '<span>Left thumb</span><span>Move (push to the edge to sprint)</span><span>Right side</span><span>Drag to look</span><span>Buttons</span><span>Hit/Fire · Swap · Aim · Reload · torch · menu · Use/Search/Fast appear when you look at something</span><span>Throw</span><span>Tap: Molotov / Firecrackers · hold: switch</span><span>MAP</span><span>Tactical map · tap to set a waypoint</span><span>DEV</span><span>Cheat / testing menu</span>';
  }

  // ---- Phase 5 ----------------------------------------------------------------------
  setStatus('Loading world… weather & the gas station', 0.992);
  weather = new WeatherSystem({ scene, camera, dayNight, audio, game, quality: Q });
  weather.setRoofs(interior.roofs());                                            // v1.2: dry under the roofs
  { const wpost = dayNight.post; dayNight.post = () => { wpost?.(); interior.applyLighting(dayNight, weather); }; }   // v1.2: dark interiors
  siege = new SiegeManager({ game, zombies, base, community, dayNight, hud, audio, quality: Q });
  siege.isInside = (p) => interior.isInside('safehouse', p);                     // v1.2: a breach = one gets inside
  hud.weapon = weapon; hud.siege = siege;
  weather.addEventListener('change', (e) => { if (e.detail === 'storm') hud.toast('A storm is rolling in…'); });
  base.addEventListener('upgraded', () => siege.addNoise(18, 'construction'));
  siege.addEventListener('ended', () => saves.saveNow('siege'));
  // gas station: premium crates, sleepers by the pumps, a screamer on the forecourt
  for (const c of gasCrates) scavenge.add(c, { premium: true });
  if (gas) {
    await zombies.addSleepers([
      { pos: gas.localToWorld(new THREE.Vector3(-2.6, 0.12, 7.3)), yaw: GAS.ry },
      { pos: gas.localToWorld(new THREE.Vector3(-3.4, 0.12, -0.35)), yaw: GAS.ry },
    ]);
    await zombies.addSpecial('screamer', gas.localToWorld(new THREE.Vector3(1.2, 0, 4.5)));
  }
  // v1.2: searchable shelves / coolers / cabinets inside the enterable buildings (added after every crate so the
  // save's crate order stays stable) + their sleepers
  const LABEL = { food: 'the shelves', materials: 'the stock', meds: 'the cabinet', mixed: 'the shelves' };
  LABEL.armory = 'the armory';
  for (const b of interior.buildings) if (b.id !== 'precinct') for (const l of b.loot) scavenge.add(l.node, { bias: l.bias, label: LABEL[l.bias] });
  for (const c of indoorCrates) scavenge.add(c.obj, { premium: true });   // v1.3 – after all the v1.2 containers
  // v1.5: the precinct's lockers, booking desk, armory shelves and its two premium crates go last (older saves keep their order)
  for (const l of interior.buildings.find((b) => b.id === 'precinct')?.loot ?? []) scavenge.add(l.node, { bias: l.bias, label: LABEL[l.bias] });
  for (const c of precinctCrates) scavenge.add(c, { premium: true });
  for (const id of ['store', 'clinic', 'gas', 'house2', 'apartment', ...TOWER_IDS, 'precinct']) {
    const sp = interior.spawns(id);
    if (sp.sleepers.length) await zombies.addSleepers(sp.sleepers);
    if (sp.walker && Q.extraZombies) await zombies.addSpecial('walker', sp.walker);
  }
  // v1.5: armoured riot zombies – the precinct, the north barricades, the towers (fewer on Low)
  for (const [x, z] of CITY.riotSpots().slice(0, Q.extraZombies ? 8 : 4)) await zombies.addSpecial('riot', new THREE.Vector3(x, groundHeight(x, z), z));
  let armorTold = 0;
  zombies.onArmorHit = (z, point, dir, glance) => {
    const n = dir.clone().negate(); n.y = 0.3;
    particles.sparkBurst(point, n.normalize(), glance ? 14 : 24);
    if (glance) audio.ricochet(); else audio.clang();
    if (glance && performance.now() - armorTold > 20000) { armorTold = performance.now(); hud.toast('Riot armour — aim for the head, swing hard, or burn it off'); }
  };
  zombies.onArmorBreak = (z) => { if (Math.hypot(z.pos.x - controller.position.x, z.pos.z - controller.position.z) < 25) hud.toast('The riot armour gives way!'); };
  // weapons: audio, siege noise, ADS
  weapon.toast = (m) => hud.toast(m);
  weapon.onShot = (p, kind) => {
    if (kind === 'shotgun') audio.shotgun(); else audio.gunshot();
    if (Math.hypot(controller.position.x - base.center.x, controller.position.z - base.center.z) < 45) siege.addNoise(6, 'gunshots');
  };
  weapon.onDry = () => audio.dryFire();
  weapon.onReload = () => audio.reload();
  weapon.onSwap = (w) => { audio.weaponSwap(); flashlight?.isolateViewmodel(weapon.root); hud.toast(w === 'pistol' ? `9mm · ${weapon.mag}/${game.cheats.infAmmo ? '∞' : game.resources.ammo}` : w === 'shotgun' ? `12-gauge · ${weapon.shells} loaded` : 'Crowbar'); };
  weapon.onPump = () => audio.pump();
  weapon.onShellIn = () => audio.shellIn();
  game.addResource('ammo', 12);   // a little starting ammo (overwritten by a save)

  // dev / cheat menu
  const teleportTo = (name) => {
    if (vehicle?.driving) vehicle.exit();
    let p, yaw = controller.yaw;
    if (name === 'safehouse') { p = base.spawn.clone(); yaw = base.spawnYaw; }
    else if (name === 'outpost' && shed) { p = shed.localToWorld(new THREE.Vector3(0, 0, 6.5)); yaw = -Math.PI / 2; }
    else if (name === 'gas' && gas) { p = gas.localToWorld(new THREE.Vector3(0, 0, 13)); yaw = Math.PI / 2; }
    else if (name.startsWith('enter:')) {   // v1.2: right outside an enterable building's front door, facing it
      let id = name.slice(6);
      if (id === 'next') { const ids = interior.buildings.map((b) => b.id); id = ids[(teleportCycle = (teleportCycle + 1) % ids.length)]; }   // v1.3
      const t = interior.teleportSpot(id); if (!t) return;
      p = t.pos; yaw = t.yaw; name = t.name;
    }
    else if (name === 'precinct') {   // v1.5: outside the precinct doors, facing them
      const t = interior.teleportSpot('precinct'); if (!t) { hud.toast('The precinct is not loaded'); return; }
      p = t.pos; yaw = t.yaw; name = t.name;
    }
    else if (name === 'cruiser') {    // v1.5: beside the next drivable cruiser's driver door, facing the car
      const cops = vehicle?.cruisers ?? []; if (!cops.length) { hud.toast('No police cruisers loaded'); return; }
      const v = cops[(cruiserCycle = (cruiserCycle + 1) % cops.length)];
      p = v.root.localToWorld(new THREE.Vector3(-0.6, 0, -2.6)); p.y = groundHeight(p.x, p.z);
      yaw = Math.atan2(-(v.pos.x - p.x), -(v.pos.z - p.z)); name = v.name;
    }
    else if (name === 'tower:next') {   // v1.4: lobby door → rooftop → next tower's lobby → its rooftop …
      const stops = TOWER_IDS.flatMap((id) => [[id, false], [id, true]]).filter(([id]) => interior.buildings.some((b) => b.id === id));
      if (!stops.length) { hud.toast('The high-rises are not loaded'); return; }
      const [id, roof] = stops[(towerCycle = (towerCycle + 1) % stops.length)];
      const t = interior.teleportSpot(id, roof); if (!t) return;
      if (roof) elevators?.ensurePower(id);           // never stranded on a roof: the lift works
      p = t.pos; yaw = t.yaw; name = t.name;
    }
    else if (name === 'heart') {   // Phase 7: 10 m from the nearest living heart, facing it
      const h = hearts?.nextAlive(); if (!h) { hud.toast('No Plague Hearts left'); return; }
      const a = Math.atan2(controller.position.x - h.pos.x, controller.position.z - h.pos.z);
      p = new THREE.Vector3(h.pos.x + Math.sin(a) * 10, 0, h.pos.z + Math.cos(a) * 10);
      p.y = groundHeight(p.x, p.z); yaw = Math.atan2(p.x - h.pos.x, p.z - h.pos.z);   // controller yaw: forward = (−sin, −cos)
      name = `${h.name} Plague Heart`;
    }
    if (!p) return;
    elevators?.release();                             // v1.4: never stay locked in a lift ride after a teleport
    controller.position.set(p.x, Math.max(groundHeight(p.x, p.z), p.y), p.z);
    controller.velocity.set(0, 0, 0); controller.yaw = yaw; controller.pitch = 0;
    controller._eyeY = controller.position.y + controller.eyeHeight;
    hud.toast(`Teleported: ${name}`);
  };
  const cheatSt = {}, mapSt = {}, tradeSt = {};
  let teleportCycle = -1, towerCycle = -1, cruiserCycle = -1;
  cheats = new CheatMenu({
    game, controller, touch: TOUCH,
    actions: {
      time: (n) => { dayNight.hour = { day: 12, dusk: 19.4, night: 23 }[n]; dayNight.skip(0); env.refreshStreetlights?.(camera); reflections.update(0, { sky, dayNight, weather, force: true }); hud.toast(`Time → ${dayNight.clock}`); },   // v1.5.1: lamps switch at once
      weather: (n) => { weather.set(n, true); hud.toast(`Weather → ${weather.label}`); },
      addAll: () => { for (const k of Object.keys(game.resources)) game.addResource(k, 10); },
      refuel: () => { if (vehicle) { for (const v of vehicle.list ?? [vehicle]) v.fuel = 100; hud.toast('Every vehicle refuelled'); } },
      killNearby: () => hud.toast(`Killed ${zombies.killNearby(controller.position, 40)} zombies`),
      siege: () => { if (!siege.warn('noise')) hud.toast('A siege is already under way'); },
      radio: async () => { const kind = await radio.trigger(); hud.toast(kind === 'trader' ? 'Radio: a trader is on the air' : 'Radio: distress call'); },
      teleport: teleportTo,
      giveGear: () => {   // Phase 7
        game.addItem('shotgun', 1); game.addItem('molotov', 5); game.addItem('firecracker', 5); game.addItem('toolkit', 2);
        game.addResource('ammo', 30); weapon.shells = weapon.shellSize;
        hud.toast('Shotgun, 5 Molotovs, 5 Firecrackers, 2 Toolkits, +30 Ammo');
      },
      repairTruck: () => { if (vehicle) { for (const v of vehicle.list ?? [vehicle]) v.repair(true); hud.toast('Every vehicle repaired to 100%'); } },
    },
    onOpen: () => overlayOpen(cheatSt),
    onClose: () => overlayClose(cheatSt),
  });

  // ---- Phase 6 ----------------------------------------------------------------------
  setStatus('Loading world… your people', 0.993);
  followers = new FollowerSystem({ scene, loader: models, community, zombies, controller, camera, game, hud, audio, particles, base, vehicle, house, dayNight });
  scavenge.altCarrier = followers.carrier;
  if (elevators) elevators.followers = followers;     // v1.4: followers ride the lift with you
  followers.addEventListener('changed', () => saves.saveNow('follower'));
  followers.addEventListener('shot', (e) => { if (Math.hypot(e.detail.x - base.center.x, e.detail.z - base.center.z) < 45) siege.addNoise(2, 'gunshots'); });
  vehicle?.addEventListener('enter', () => followers.onVehicleEnter());
  vehicle?.addEventListener('exit', () => followers.onVehicleExit());
  const V = (x, y, z) => new THREE.Vector3(x, y, z);
  const pois = [{ name: 'Safehouse', kind: 'home', x: HOUSE.x, z: HOUSE.z }, { name: 'Depot', kind: 'outpost', x: OUTPOST.x, z: OUTPOST.z }, { name: 'Gas Station', kind: 'gas', x: GAS.x, z: GAS.z }];
  for (const sh of interior.mapShapes()) if (!sh.home && sh.id !== 'gas' && sh.id !== 'outpost') {   // v1.2/1.3: enterable scavenge buildings
    const cx = sh.inner.reduce((a, q) => a + q[0], 0) / 4, cz = sh.inner.reduce((a, q) => a + q[1], 0) / 4;
    pois.push({ name: sh.name, kind: TOWER_IDS.includes(sh.id) ? 'tower' : sh.id === 'precinct' ? 'precinct' : 'enter', x: cx, z: cz });   // v1.4 / v1.5 icons
  }
  map = new MapSystem({
    scene, camera, controller, hud, zombies, scavenge, vehicle, followers, outposts: outpost ? [outpost] : [], pois, heightAt: groundHeight, touch: TOUCH, city: CITY,
    enterables: interior.mapShapes(),
    canOpen: () => !!community && controller.enabled && !hud.menuOpen && !kiaOpen && !cheats?.isOpen && !radio?.isTrading && !game.dead,
    onOpen: () => { overlayOpen(mapSt); hud.prompt(null); },
    onClose: () => overlayClose(mapSt),
  });
  const sites = {};
  if (gas) sites.gas = { name: 'gas station', survivor: gas.localToWorld(V(1.6, 0.12, 9.6)), trader: gas.localToWorld(V(-4.5, 0.12, 8.0)), yaw: GAS.ry };
  if (shed) sites.outpost = { name: 'Route 9 Garage', survivor: shed.localToWorld(V(2.6, 0, 7.2)), trader: shed.localToWorld(V(-3.0, 0, 7.0)), yaw: OUTPOST.ry };
  radio = new RadioSystem({
    scene, loader: models, zombies, community, game, hud, audio, controller, camera, map, dayNight, sites,
    onOpen: () => { overlayOpen(tradeSt); hud.prompt(null); }, onClose: () => overlayClose(tradeSt),
  });
  map.radio = radio;
  radio.addEventListener('changed', () => saves.saveNow('radio'));
  community.addEventListener('recruited', () => saves.saveNow('recruit'));
  try { const w = await models.load('./models/survivor.glb'); models.dispose(w); } catch { /* actors report a missing model themselves */ }

  // ---- Phase 7 ----------------------------------------------------------------------
  setStatus('Loading world… something is growing in the valley', 0.995);
  throwables = new ThrowableSystem({ scene, camera, controller, game, zombies, particles, audio, hud, heightAt: groundHeight,
    isBusy: () => weapon.busy() || !!vehicle?.driving || paused });
  throwables.onBurn = () => weapon.addShake(0.15);
  hud.throwables = throwables; if (mobile) mobile.throwables = throwables;
  map.throwables = throwables;
  const heartSt = {};
  hearts = new PlagueHeartSystem({
    scene, loader: models, zombies, game, hud, audio, controller, particles, community, dayNight,
    spots: HEARTS.map((h) => ({ ...h, pos: new THREE.Vector3(h.x, groundHeight(h.x, h.z), h.z), yaw: Math.random() * 6.28 })),
    onOpen: () => overlayOpen(heartSt), onClose: () => overlayClose(heartSt),
    onNewGame: () => { SaveSystem.clear(); location.reload(); },
  });
  await hearts.init();
  weapon.extraTargets = hearts; throwables.hearts = hearts; map.hearts = hearts;
  hearts.addEventListener('destroyed', () => saves.saveNow('heart'));
  hearts.addEventListener('victory', () => saves.saveNow('victory'));
  base.addEventListener('crafted', () => saves.saveNow('craft'));
  vehicle?.addEventListener('repaired', () => saves.saveNow('repair'));
  game.addEventListener('inventory', (e) => { if (e.detail?.type === 'shotgun' && e.detail.n > 0) saves.saveNow('shotgun'); });

  // ---- Phase 8: pause & settings ---------------------------------------------------------
  const pauseSt = {};
  settings = new SettingsMenu({
    audio, controller, weapon, mobile, touch: TOUCH, quality: qName,
    canOpen: () => !!community && !kiaOpen && !game.dead && !hud.menuOpen && !cheats?.isOpen && !map?.isOpen && !radio?.isTrading && !hearts?.isVictoryOpen,
    canSave: () => !game.dead && !kiaOpen,
    onOpen: () => { pauseSt.paused = !paused; paused = true; hud.prompt(null); hud.progress(0); if (TOUCH) controller.releaseLock(); else if (controller.enabled) controller.releaseLock(); },
    onClose: () => {
      if (pauseSt.paused) paused = false; pauseSt.paused = false;
      controller.requestLock();
      // Chrome refuses pointer lock for ~1 s after Esc: fall back to "click to play"
      setTimeout(() => { if (!controller.enabled && !settings.isOpen) { ui.overlay.classList.remove('hidden'); } }, 350);
    },
    onSaveQuit: () => { saves.saveNow('quit'); setTimeout(() => location.reload(), 150); },
  });
  if (mobile) mobile.onPause = () => (settings.isOpen ? settings.close() : settings.open());
  document.addEventListener('visibilitychange', () => {
    if (document.hidden) { audio.setHidden(true); if (!settings.isOpen) settings.open(); saves?.saveNow('background'); }
    else { audio.setHidden(false, { stayPaused: settings.isOpen }); clock.getDelta(); }
  });

  // continue a saved game (after every system that stores state exists)
  saves.weapon = weapon; saves.weather = weather; saves.siege = siege;
  saves.followers = followers; saves.map = map; saves.radio = radio;
  saves.hearts = hearts;
  saves.interior = interior;   // v1.2: door states
  saves.elevators = elevators; // v1.4: cab floors + breaker power
  // v1.1: saves from before the city overhaul (or spots now inside a building) are moved somewhere safe
  saves.isValidPos = (x, z, y = 0) => CITY.isValidStandPoint(x, z) && interior.standOk(x, z, y);   // v1.3: y → upper floors
  saves.relocate = (what) => {
    if (what === 'vehicle') vehicle?.placeAt(TRUCK.x, TRUCK.z, TRUCK.yaw);
    else placeAtBase();
  };
  if (OPTS.continueSave) {
    setStatus('Loading world… restoring your community', 0.995);
    if (!saves.apply(SaveSystem.load())) hud.toast('Save could not be restored — starting fresh');
    else {
      zombies.resetAll(); hud.toast(`Welcome back, ${community.active.name}. Day ${dayNight.day}.`);
      if (saves.relocated) setTimeout(() => hud.banner('Route 9 has changed', ['The road has become a city district – you wake at the safehouse on 1st & Main.', 'Your community, supplies and progress are all intact.']), 1500);
    }
  }

  // warm up: yield frames so mobile GPU memory settles before shader compilation
  setStatus('Preparing city…', 0.998);
  await nextFrame();
  await nextFrame();
  controller.update(0.016);
  updateSun(controller.position);

  const gl = renderer.getContext?.();
  if (!gl || !gl.isContextLost?.()) {
    try {
      if (!IS_MOBILE) {
        interior.prewarm(renderer, scene, camera);
        renderer.compile(scene, camera);
      }
      postfx.render(0);
    } catch (e) {
      console.warn('Warm-up skipped due to mobile WebGL limits:', e);
    }
  }

  ui.loading.classList.add('hidden');
  ui.overlay.classList.remove('hidden');
  requestAnimationFrame(loop);
}

ui.overlay.addEventListener('click', () => { audio.start(); controller.requestLock(); });
controller.onLockChange = (locked) => {
  let modal = hud?.menuOpen || kiaOpen || cheats?.isOpen || map?.isOpen || radio?.isTrading || hearts?.isVictoryOpen || settings?.isOpen;
  // Phase 8: losing mouse-look (Esc) mid-game opens the Pause menu instead of the "click to play" card
  if (!locked && !modal && !TOUCH && settings?.open()) modal = true;
  ui.overlay.classList.toggle('hidden', locked || modal);
  ui.hud.classList.toggle('dim', !locked);
  hud?.setVisible(locked);
  mobile?.setVisible(locked);
  if (locked) audio.start();
};

/** F: headlights while driving, flashlight on foot */
function toggleLight() {
  if (vehicle?.driving) vehicle.toggleLights();
  else flashlight?.toggle();
}

// ---- Phase 3: community menu, permadeath ---------------------------------------------
let kiaOpen = false;

function placeAtBase() {
  elevators?.release();                              // v1.4: respawn / relocate never leaves you locked in a lift
  const p = base.spawn;
  controller.position.set(p.x, p.y, p.z);
  controller.position.y = Math.max(groundHeight(p.x, p.z), 0.56);
  controller.velocity.set(0, 0, 0);
  controller.yaw = base.spawnYaw; controller.pitch = 0;
  controller._eyeY = controller.position.y + controller.eyeHeight;
}

function menuModel() {
  return {
    survivors: community.survivors, activeIndex: community.activeIndex,
    canSwitch: (i) => community.canSwitch(i), maxHealth: (s) => community.maxHealth(s), maxStamina: (s) => community.maxStamina(s),
    staminaBase: (s) => community.staminaBase(s), traits: TRAITS,
    resources: game.resources, levels: base.levels, facilities: FACILITIES, forecast: base.upkeepForecast(),
    atBase: base.atBase, rucksack: game.rucksack, durability: game.weaponDurability, day: dayNight.day,
    siegeNoise: siege?.noise,
    canEnlist: followers ? (s) => followers.canEnlist(s) : null,
    crafts: CRAFTS, canCraft: (id) => base.canCraft(id), craftCost: (id) => base.craftCost(id), inventory: game.inventory,
  };
}

function openMenu() {
  if (!community || kiaOpen || game.dead) return;
  paused = true; audio.ui();
  hud.prompt(null); hud.progress(0);
  const handlers = {
    onSwitch: (i) => {
      if (community.switchTo(i)) { if (vehicle?.driving) vehicle.exit(); placeAtBase(); hud.toast(`Now playing ${community.active.name}`); audio.ui(); }
      hud.showBaseMenu(menuModel(), handlers);
    },
    onUpgrade: (id) => { const r = base.upgrade(id); if (!r.ok) hud.toast(r.why); hud.showBaseMenu(menuModel(), handlers); },
    onEnlist: (i) => { followers?.enlist(community.survivors[i]); hud.showBaseMenu(menuModel(), handlers); },
    onDismiss: () => { followers?.dismiss(); hud.showBaseMenu(menuModel(), handlers); },
    onCraft: (id) => { const r = base.craft(id); hud.toast(r.ok ? `Crafted: ${CRAFTS[id].name}` : r.why); hud.showBaseMenu(menuModel(), handlers); },
    onClose: () => closeMenu(),
  };
  hud.showBaseMenu(menuModel(), handlers);
  controller.releaseLock();
}

function closeMenu() {
  hud.hideBaseMenu(); paused = false;
  controller.requestLock();
}

function onSurvivorDied() {
  const dead = community.active;
  const left = community.markKIA(dayNight.day);
  game.setRucksack(null);
  if (vehicle?.driving) vehicle.exit();
  // permadeath is saved immediately (no refresh-to-undo); a wiped community deletes the save
  if (left.length) saves?.saveNow('kia'); else SaveSystem.clear();
  kiaOpen = true;                       // world keeps running for a moment while the camera slumps
  hud.prompt(null); hud.progress(0);
  audio.stinger();
  setTimeout(() => {
    paused = true;
    controller.releaseLock();
    hud.showKIA(dead, {
      day: dayNight.day,
      survivors: left.map((s) => ({ ...s, idx: community.survivors.indexOf(s) })),
      onPick: (i) => continueAs(i),
      onRestart: () => { SaveSystem.clear(); location.reload(); },
    });
  }, 1400);
}

function continueAs(i) {
  game.reset();
  community.switchTo(i, { force: true });
  placeAtBase();
  zombies.resetAll();
  hud.hideKIA(); kiaOpen = false; paused = false;
  hud.toast(`${community.active.name} picks up where they left off`);
  saves?.saveNow('switch');
  controller.requestLock();
}

// exposure tweak while tuning:  [  and  ]
window.addEventListener('keydown', (e) => {
  if (e.code === 'BracketLeft') renderer.toneMappingExposure = Math.max(0.3, renderer.toneMappingExposure - 0.05);
  if (e.code === 'BracketRight') renderer.toneMappingExposure = Math.min(2.5, renderer.toneMappingExposure + 0.05);
  // Phase 3 keys
  if (e.code === 'Tab') {
    e.preventDefault();
    if (!community || kiaOpen) return;
    if (hud.menuOpen) closeMenu(); else if (controller.enabled) openMenu();
  }
  if (e.code === 'KeyF' && flashlight && controller.enabled) toggleLight();
  if (e.code === 'KeyC' && vehicle?.driving) vehicle.toggleCamera();
  if (e.code === 'KeyH' && vehicle?.driving && !vehicle.toggleSiren()) hud.toast('No siren in the pickup — find a police cruiser downtown');   // v1.5
  if (e.code === 'KeyR' && vehicle?.driving && !vehicle.refuel()) hud.toast(game.resources.fuel > 0 ? 'Tank is full' : 'No fuel cans');
  if (e.code === 'KeyT' && dayNight && controller.enabled) { dayNight.skip(1); hud.toast(`Time skipped → ${dayNight.clock}`); }
  if (e.code === 'KeyH' && game && controller.enabled && !vehicle?.driving) {   // (v1.5: in a vehicle H is the siren)
    if (game.useMeds()) hud.toast('Patched up  +35 health');
    else hud.toast(game.resources.meds > 0 ? 'Already at full health' : 'No meds');
  }
});

window.addEventListener('resize', () => {
  const w = window.innerWidth, h = window.innerHeight;
  camera.aspect = w / h; camera.updateProjectionMatrix();
  renderer.setSize(w, h); postfx.setSize(w, h);
});

// -------------------------------------------------------------------------------------
// Loop
// -------------------------------------------------------------------------------------
const clock = new THREE.Clock();
let fpsAcc = 0, fpsFrames = 0, sprintNoiseT = 0, shelterTold = false;
function loop() {
  requestAnimationFrame(loop);
  const dt = Math.min(clock.getDelta(), 0.1), t = clock.elapsedTime;

  const ts = weapon ? weapon.timeScale : 1;          // hit-stop slows the world, not the player
  const driving = !!vehicle?.driving;
  if (paused) { /* menu or KIA screen: world frozen, keep rendering */ }
  else if (driving) { /* VehicleSystem drives the camera */ }
  else if (!game?.dead) controller.update(dt);
  else {                                               // bitten: slump to the ground
    camera.position.y += (controller.position.y + 0.35 - camera.position.y) * (1 - Math.exp(-3 * dt));
    camera.rotation.z += (0.7 - camera.rotation.z) * (1 - Math.exp(-2 * dt));
  }
  camFeel.update(dt, !paused && !driving && !game?.dead);   // Phase 8: subtle lean into strafes / turns
  vehicle?.update(dt, { paused, lowFx: Q.post === false });   // Phase 4: driving / interaction / headlights (v1.5: whole fleet + sirens)
  if (zombies) zombies.damageMul = driving ? 0.5 : 1;
  weapon?.update(dt);                                  // viewmodel + screen shake (after the camera is placed)
  if (!paused) {
    zombies?.update(dt * ts, controller.position);
    if (!driving) scavenge?.update(dt);
    particles?.update(dt * ts);
    throwables?.update(dt * ts);                       // Phase 7: Molotovs / firecrackers
    dayNight?.update(dt);          // also applies WeatherSystem lighting via dayNight.post
    weather?.update(dt, t);
    siege?.update(dt);
  }
  // Phase 5: cheats + engine noise near home
  if (game) {
    const ch = game.cheats;
    if (ch.infStamina) { controller.stamina = controller.maxStamina; controller.exhausted = false; }
    if (ch.infAmmo && vehicle) for (const v of vehicle.list ?? [vehicle]) v.fuel = 100;
    if (zombies) zombies.ignorePlayer = ch.ghost;
    if (!!ch.perf !== !!postfx.perfOn) postfx.showPerf(!!ch.perf);   // Phase 8: FPS & draw-call counter
    if (siege && vehicle?.driving && Math.abs(vehicle.speed) > 1 && Math.hypot(vehicle.pos.x - base.center.x, vehicle.pos.z - base.center.z) < 40) siege.addNoise(0.6 * dt, 'engine');
    for (const v of vehicle?.cruisers ?? []) if (siege && v.siren && Math.hypot(v.pos.x - base.center.x, v.pos.z - base.center.z) < 60) siege.addNoise(2.5 * dt, 'siren');   // v1.5: a siren at home draws a siege
    hud.weatherLabel = weather?.label ?? '';
  }
  if (community && !paused) {
    community.update(dt, { atBase: base.atBase, levels: base.levels });
    if (!driving) base.update(dt, { paused }); else { controller.speedMul = 1; }
    interior.update(dt, { paused, driving });           // v1.2: doors, indoor atmosphere, interior culling
    elevators?.update(dt, { paused, driving });         // v1.4: cabs, landing doors, buttons, breaker, stairwell doors
    // v1.3: a claimed outpost is a real shelter – resting inside slowly patches you up
    if (outpost?.claimed && interior.inside?.id === 'outpost' && !game.dead && game.health < game.maxHealth) {
      game.health = Math.min(game.maxHealth, game.health + dt * 0.8);
      if (!shelterTold) { shelterTold = true; hud.toast('Shelter: you catch your breath here (slowly heals)'); }
    }
    outpost?.update(dt, t, !driving);
    followers?.update(dt, { paused, driving });          // Phase 6 (after crates/locker so its prompt wins when you look at someone)
    radio?.update(dt, { paused, driving });
    hearts?.update(dt, { paused });
    saves?.update(dt);
    // flashlight flickers when anything is close – sleepers included
    let nearest = 99;
    for (const z of zombies.zombies) if (z.state !== 'Dead') nearest = Math.min(nearest, Math.hypot(z.pos.x - controller.position.x, z.pos.z - controller.position.z));
    flashlight.update(dt, THREE.MathUtils.clamp(1 - (nearest - 1.5) / 6, 0, 1), dayNight.night, Math.max(dayNight.night, interior.indoor));
    hud.info.flashlight = flashlight.on; hud.info.clock = dayNight.clock; hud.info.day = dayNight.day; hud.info.phase = dayNight.phase;
    audio.night = dayNight.night;
    audio.update(dt, camera, { zombies: zombies.zombies, healthFrac: game.health / 100, dead: game.dead });
  }
  if (game) {
    if (controller.sprinting) {                        // sprinting footsteps are audible to nearby zombies
      sprintNoiseT -= dt;
      if (sprintNoiseT <= 0) { game.emitNoise(controller.position, 13, { loudness: 0.5, source: 'footsteps' }); sprintNoiseT = 0.45; }
    } else sprintNoiseT = 0;
    game.update(dt);
    hud.update(dt);
    map?.update(dt);                                   // waypoint beacon + compass (+ live map redraw while open)
    mobile?.update();
  }
  models.update(dt);
  env.update(dt, t, camera);
  cityProps?.update(dt, t);                            // v1.1: cruiser lightbars
  updateSun(controller.position);
  reflections.update(dt, { sky, dayNight, weather, lamps: env.lightLevel !== undefined ? 1 - Math.min(1, env.lightLevel * 2) : 1 });   // v1.5.2 IBL
  sky.position.copy(camera.position);
  sky.material.uniforms.time.value = t;

  // HUD: stamina bar fades out when full
  const s = controller.staminaFraction;
  ui.staminaFill.style.transform = `scaleX(${s})`;
  ui.stamina.classList.toggle('full', s > 0.995 && !controller.sprinting);
  ui.stamina.classList.toggle('exhausted', controller.exhausted);

  // Phase 8: screen effects follow the weather and your health
  const lensRain = driving ? 0 : (weather?.cur?.rain ?? 0) * (1 - interior.indoor);   // v1.2: dry indoors
  if (hud) { hud.postEnabled = postfx.enabled; hud.rain = lensRain; }
  if (game) postfx.update(dt, { rain: lensRain, healthFrac: game.health / Math.max(1, game.maxHealth || 100), dead: game.dead });
  postfx.render(dt);

  fpsAcc += dt; fpsFrames++;
  if (fpsAcc > 0.5) { ui.fps.textContent = `${Math.round(fpsFrames / fpsAcc)} fps · ${qName}`; fpsAcc = 0; fpsFrames = 0; }
}

boot().catch((e) => { console.error(e); setStatus(`Startup error: ${e.message}`); });