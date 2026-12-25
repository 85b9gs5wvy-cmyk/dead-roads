// main.js – the game. Phase 4: imported by MainMenu.js only after the player presses Start / Continue,
// with options on window.__GAME_OPTS = { quality, qualityScale, touch, continueSave }.
import * as THREE from 'three';
import { PostFX, CameraFeel } from './PostFX.js';
import { SettingsMenu } from './SettingsMenu.js';
import * as CITY from './CityLayout.js';
import { CityProps } from './CityProps.js';
import { InteriorSystem, INTERIOR_SPECS } from './InteriorSystem.js';
import { ElevatorSystem } from './ElevatorSystem.js';

import { ModelLoader } from './ModelLoader.js';
import { FirstPersonController } from './FirstPersonController.js';
import { Environment, terrainHeight, groundHeight, addFlatPad, addFootPad, townY, millY, oakY, levelHere } from './Environment.js';
import { GameState } from './GameState.js';
import { HUD } from './HUD.js';
import { Particles } from './Particles.js';
import { WeaponSystem } from './WeaponSystem.js';
import { ZombieManager } from './ZombieManager.js';
import { ScavengeSystem } from './ScavengeSystem.js';
import { DayNightCycle, ReflectionProbe } from './Environment.js';
import { AudioDirector } from './AudioDirector.js';
import { FlashlightSystem } from './FlashlightSystem.js';
import { CommunityManager, TRAITS, MAX_COMMUNITY } from './CommunityManager.js';
import { BaseManager, FACILITIES, CRAFTS, HOME_BASES, STARTING_SAFEHOUSE_POS, startingSpawn, SCRAP, BUILD_HOURS } from './BaseManager.js';
import { VehicleSystem, VehicleFleet, CRUISER, CFG as TRUCK_CFG, makeHitTargets } from './VehicleSystem.js';
import { STYLIZED, adapt as adaptStylized } from './StylizedVehicles.js';   // v2.1
import { skinVehicle } from './VehicleSkins.js';   // v2.3 stage 3: shared paint / parts / chrome textures
import { Furnishing, UtilitySystem, FURNISH_ALIAS, furnishKey as furnishKeyOf } from './Furnishing.js';      // v2.1 Stage B
import { FURNISH } from './FurnishData.js';   // v2.9.9: does a layout already have its own knife switch?
import { FarTerrain } from './FarTerrain.js';                     // v2.1 Stage C
import { POIs } from './POIs.js';
import { Districts } from './Districts.js';                       // v2.1 Stage D
import { OutpostSystem } from './OutpostSystem.js';
import { SaveSystem, SaveManager } from './SaveSystem.js';
import { MobileControls } from './MobileControls.js';
import { WeatherSystem } from './WeatherSystem.js';
import { SiegeManager } from './SiegeManager.js';
import { CheatMenu } from './CheatMenu.js';
import { FollowerSystem } from './FollowerSystem.js';
import { MapSystem } from './MapSystem.js';
import { RadioSystem } from './RadioSystem.js';
import { ThrowableSystem } from './ThrowableSystem.js';
import { PlagueHeartSystem } from './PlagueHeartSystem.js';
import { loadSettings, clampRenderDistance, isTouchDevice, isMobileDevice } from './Settings.js';
import { collectMeshes, LandmarkStreamer } from './Culling.js';
import { TEX_KEYS } from './ModelLoader.js';
import { FortificationSystem } from './FortificationSystem.js';   // v1.6
import { BossSystem, relocateRoute } from './BossSystem.js';
import { Landscape } from './Landscape.js';
import { planRoadside, Roadside } from './Roadside.js';
import { planCityDetail, citySigns } from './CityDetail.js';   // v3.1.3: rooftops, shopfronts, a park, a plaza, construction sites, overgrown lots   // v3.1.1: farmsteads, a church, a trailer park, a junkyard, a rest stop, billboards   // v3.1.0: hedgerows, woods, field parcels, boulders, reeds (Random worlds)
import { HerdSystem } from './HerdSystem.js';   // v3.0.1: herds that cross the map                     // v1.6
import { Chatter, CHAT } from './Chatter.js';   // v3.0.6: the people with you talk
import { FeelFX, markFor, relAngle } from './FeelFX.js';   // v3.0.7: hit markers, hurt arcs (lean / flinch live in the controller)
import { fatigueFx } from './TripCosts.js';   // v3.0.5: trip costs (fatigue here; vehicles / guns / locks in their systems)
// v3.0.5: past 45 fatigue your eyes get heavy – every 6–12 s the screen dips dark for a moment (a slow blink)
let _blinkEl = null, _blinkT = 8, _blinkA = 0;
let chatter = null, _killT = [], _storyNear = null;   // v3.0.6
let feel = null;   // v3.0.7
function tiredBlink(level, dt) {
  if (level <= 0 && !_blinkA) return;
  if (!_blinkEl) { _blinkEl = document.createElement('div'); _blinkEl.id = 'tired-blink'; _blinkEl.style.cssText = 'position:fixed;inset:0;pointer-events:none;z-index:6;background:radial-gradient(ellipse at center, rgba(0,0,0,.35) 0%, #000 75%);opacity:0'; document.body.appendChild(_blinkEl); }
  if (_blinkA > 0) _blinkA = Math.max(0, _blinkA - dt);
  else if (level > 0 && (_blinkT -= dt) <= 0) { _blinkT = 6 + Math.random() * 6 * (1.4 - 0.6 * level); _blinkA = 0.55; }
  _blinkEl.style.opacity = _blinkA > 0 ? (Math.sin((1 - _blinkA / 0.55) * Math.PI) * (0.45 + 0.4 * level)).toFixed(3) : '0';
}
import { Countryside } from './Countryside.js';
import { GrassField } from './GrassField.js';
import { PerimeterSystem, PERIM } from './PerimeterSystem.js';                 // v2.5c Step 2: yard walls / gate / barricades
import { YARD, YARD_IDS, OUTPOST_UTILITY } from './BaseUpgrades.js';          // v2.5c Step 2
import { AMMO_RECIPES, AMMO_IDS, ammoYield, roundsYield, perRound, recipeFor } from './AmmoCrafting.js';   // v2.5c Step 2                    // v2.5c: streamed countryside grass                   // v1.7
import { LandmarkLoader } from './LandmarkLoader.js';
import { QuestSystem } from './QuestSystem.js';                   // v1.8
import { ContractSystem } from './ContractSystem.js';             // v2.4: NPC contracts, Quest Boards, gun tiers
import { Roads } from './Roads.js';                               // v2.0
import { LORE_PINS } from './LorePins.js';
import { bandLabels } from './WorldBands.js';
import { FarmYards } from './FarmYards.js';
import { claimableBases, enforceHearts, MIN_CLAIMED } from './SafeZones.js';   // v2.5c
import { GridVisuals } from './GridVisuals.js';
import { PorchLights, porchLocal } from './PorchLights.js';   // v2.8
import { OutpostDuty } from './OutpostDuty.js';   // v2.9.3
import { RiskSystem, runOdds, runLoot } from './RiskSystem.js';   // v2.9.5
import { skillMods, serializeCM, restoreCM, moraleDawn, moraleBand, communityLimit, SKILLS, QUIRKS, XP_NEED, nextPerson, preview, offeredFrom, JOBS, jobBlocked, autoAssign, dawnEvents, shortName } from './Survivors.js';   // v2.9 Phase B1 · v2.9.1 B2
import { GEN_VERSION } from './WorldSeed.js';
import { HERO_SITES, heroRects, WORLD, heroToWorld } from './HeroSites.js';   // v2.7: WORLD = the Random world plan (null in Classic)                   // v2.5f Step 4: Dead Harvest hero plots
import { HeroPlotSystem } from './HeroPlots.js';
import { CityScatter } from './CityScatter.js';
import { StreetLamps } from './StreetLamps.js';   // v2.9.7: the new city's street lamps (Random worlds only)   // v2.7.2: the new city's collapsed-city layer (Random worlds only)
import { FactionSystem } from './FactionSystem.js';                        // v2.5g Step 5: Black Pine factions, nemeses, traitor camps
import { CAMPS, campRects } from './FactionSites.js';                      // v2.5g
import { RosterSystem } from './VehicleRoster.js';                         // v2.6 Step 6: more of the existing cars, out in the county
import { WorldEvents } from './WorldEvents.js';                            // v2.6 Step 6: roadblocks, flares, hordes, supply drops
import { SideQuestSystem } from './SideQuestSystem.js';                    // v2.5f Step 4: Dead Harvest weapon side quests                     // v2.5e Step 3: windows / lamps / Route 9 poles follow the grid
import { DR_SQ_DEFS } from './SideQuestRules.js';   // v2.9.8: Random worlds move the two downtown side jobs
import { GridSystem } from './GridSystem.js';                       // v2.5b: Dead Harvest power grid (js/PowerGrid.js) wired to the county                         // v2.5: farm / mill sub-areas (instanced, distance-culled)                       // v2.5: open-world bands (Old Town Core … Outer Quarantine Rim)                         // v2.5: discovery / lore pin layer
import { Towns } from './Towns.js';                               // v2.0             // v1.7

// -------------------------------------------------------------------------------------
// Quality presets & continuous Quality Slider builder (0 = Ultra Low / Potato .. 100 = High)
// -------------------------------------------------------------------------------------
const PRESETS = {   // v1.7: Q.mobile (set below) – WeatherSystem keeps wet roads matte on phones
  ultralow: { shadow: 0,    softShadows: false, grass: 1800,  pines: 60,  dust: 80,  ao: false, msaa: 0, dpr: 0.85, bloom: false, texSize: 256,  stripPBR: true,  far: 165,  fogMul: 1.85, torchShadow: false, extraZombies: false, rain: 500,  wetRoads: false, siegeMax: 4, post: false, cullDist: 55,  streetLights: 0, lampCones: false, ibl: null,                         exposure: 1.05 },
  low:      { shadow: 512,  softShadows: false, grass: 9000,  pines: 160, dust: 250, ao: false, msaa: 0, dpr: 1.0,  bloom: false, texSize: 512,  stripPBR: false, far: 240,  fogMul: 1.55, torchShadow: false, extraZombies: false, rain: 1200, wetRoads: false, siegeMax: 5, post: false, cullDist: 75,  streetLights: 0, lampCones: false, ibl: { size: 64, interval: 6 },    exposure: 1.0 },
  medium:   { shadow: 1024, softShadows: false, grass: 26000, pines: 380, dust: 600, ao: false, msaa: 2, dpr: 1.5,  bloom: true,  texSize: 1024, stripPBR: false, far: 650,  fogMul: 1.15, torchShadow: false, extraZombies: true,  rain: 3500, wetRoads: true,  siegeMax: 7, post: true,  cullDist: 120, streetLights: 5, lampCones: true,  ibl: { size: 128, interval: 2.5 }, exposure: 1.0 },
  high:     { shadow: 2048, softShadows: true,  grass: 48000, pines: 600, dust: 900, ao: true,  msaa: 4, dpr: 2.0,  bloom: true,  texSize: 1024, stripPBR: false, far: 3000, fogMul: 1.0,  torchShadow: true,  extraZombies: true,  rain: 6000, wetRoads: true,  siegeMax: 9, post: true,  cullDist: 180, streetLights: 5, lampCones: true,  ibl: { size: 256, interval: 1.2 }, exposure: 1.0 },
};

function buildQualityFromScale(scale) {
  const s = THREE.MathUtils.clamp(Number(scale) || 0, 0, 100);
  if (s <= 20) return { ...PRESETS.ultralow };
  if (s <= 45) {
    const t = (s - 20) / 25;
    return {
      ...PRESETS.low,
      dpr: THREE.MathUtils.lerp(0.9, 1.0, t),
      grass: Math.round(THREE.MathUtils.lerp(3000, 9000, t)),
      far: Math.round(THREE.MathUtils.lerp(180, 240, t)),
      cullDist: Math.round(THREE.MathUtils.lerp(60, 75, t)),
    };
  }
  if (s <= 75) {
    const t = (s - 45) / 30;
    return {
      ...PRESETS.medium,
      dpr: THREE.MathUtils.lerp(1.1, 1.5, t),
      grass: Math.round(THREE.MathUtils.lerp(12000, 26000, t)),
      far: Math.round(THREE.MathUtils.lerp(320, 650, t)),
      cullDist: Math.round(THREE.MathUtils.lerp(90, 120, t)),
    };
  }
  const t = (s - 75) / 25;
  return {
    ...PRESETS.high,
    dpr: THREE.MathUtils.lerp(1.5, 2.0, t),
    grass: Math.round(THREE.MathUtils.lerp(30000, 48000, t)),
    far: Math.round(THREE.MathUtils.lerp(900, 3000, t)),
  };
}

const OPTS = window.__GAME_OPTS ?? {};
// v1.5.7: the Main Menu's controls choice decides the touch UI (a touchscreen laptop on "Auto" / "Keyboard & mouse"
// no longer gets the mobile layout). Phones / tablets keep the mobile memory caps whatever controls they pick.
const DEVICE_MOBILE = isMobileDevice();
const TOUCH = typeof OPTS.touch === 'boolean' ? OPTS.touch : isTouchDevice();
const IS_MOBILE = TOUCH || DEVICE_MOBILE;

const urlQ = new URLSearchParams(location.search).get('q');
const rawScale = OPTS.qualityScale ?? (urlQ !== null && !Number.isNaN(Number(urlQ)) ? Number(urlQ) : null);

let qName = OPTS.quality ?? urlQ ?? (IS_MOBILE ? 'ultralow' : 'high');
let Q;
if (rawScale !== null) {
  Q = buildQualityFromScale(rawScale);
  qName = rawScale <= 20 ? 'ultra-low' : rawScale <= 45 ? 'low' : rawScale <= 75 ? 'medium' : 'high';
} else {
  Q = { ...(PRESETS[qName] ?? (IS_MOBILE ? PRESETS.ultralow : PRESETS.high)) };
}

// Keep mobile safe even if user pushes slider to Medium/High, while allowing Ultra Low to run unrestricted
if (IS_MOBILE && qName !== 'ultralow' && qName !== 'ultra-low') {
  Q.dpr = Math.min(Q.dpr, 1.15);
  Q.shadow = Math.min(Q.shadow, 512);
  Q.softShadows = false;
  Q.torchShadow = false;
  Q.streetLights = Math.min(Q.streetLights, 2);
  Q.texSize = Math.min(Q.texSize || 512, 512);
  Q.ao = false;
  Q.msaa = 0;
  if (Q.ibl) Q.ibl = { size: 64, interval: 4 };
}

// -------------------------------------------------------------------------------------
// v1.5.7 culling / shadow / texture budgets
// -------------------------------------------------------------------------------------
const TIER = qName === 'ultra-low' ? 'ultralow' : qName;
const LOW_MED = TIER === 'low' || TIER === 'medium';
const SHADOW_SPLIT = LOW_MED && Q.shadow > 0;   // only casters within SHADOW_NEAR draw into the shadow map
const SHADOW_NEAR = 25;                         // m
const INDOOR_VIEW = 28;                         // m – the street right outside the windows of an enclosed building
const MOBILE_STRIP = IS_MOBILE && (LOW_MED || TIER === 'ultralow');   // normal + ORM maps off on every model
let renderDist = clampRenderDistance(OPTS.renderDistance ?? loadSettings().renderDistance);

Q.mobile = IS_MOBILE;   // v1.7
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
  antialias: !IS_MOBILE && Q.msaa === 0 && !Q.stripPBR,
  powerPreference: 'high-performance',
});
renderer.setPixelRatio(Math.min(window.devicePixelRatio, Q.dpr));
renderer.setSize(window.innerWidth, window.innerHeight);
renderer.outputColorSpace = THREE.SRGBColorSpace;
renderer.toneMapping = THREE.ACESFilmicToneMapping;
renderer.toneMappingExposure = Q.exposure ?? 1.0;
renderer.shadowMap.enabled = Q.shadow > 0;
renderer.shadowMap.type = Q.softShadows ? THREE.PCFSoftShadowMap : THREE.PCFShadowMap;
document.body.appendChild(renderer.domElement);

renderer.domElement.addEventListener('webglcontextlost', (e) => {
  e.preventDefault();
  setStatus('Graphics memory low — lower the Quality Slider on the Main Menu and reload.');
});

const scene = new THREE.Scene();
const camera = new THREE.PerspectiveCamera(72, window.innerWidth / window.innerHeight, 0.05, Q.far);
const SKY_R = Math.min(1000, Q.far * 0.85);

// -------------------------------------------------------------------------------------
// Atmosphere: golden-hour overcast sky shader, matching exponential fog
// -------------------------------------------------------------------------------------
const SUN_DIR = new THREE.Vector3(0.55, 0.24, -0.80).normalize();
const FOG_COLOR = new THREE.Color(0x9c8a79);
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
          cloud += sunColor * pow(sd, 7.0) * 0.9 * (1.0 - cover * 0.6);
          col = mix(col, cloud, cover);
        }
        col += sunColor * smoothstep(0.99935, 0.99970, sd) * 20.0 * (1.0 - cover * 0.85);
        col = mix(fogColor, col, smoothstep(-0.03, 0.16, y));
        gl_FragColor = vec4(col, 1.0);
        #include <tonemapping_fragment>
        #include <colorspace_fragment>
      }`,
  });
  const sky = new THREE.Mesh(new THREE.SphereGeometry(SKY_R, 32, 16), mat);
  sky.frustumCulled = false; sky.renderOrder = -10; sky.name = 'Sky';
  return sky;
}
const sky = makeSky();
scene.add(sky);

let reflections = null;
if (Q.ibl) {
  reflections = new ReflectionProbe(renderer, scene, Q.ibl);
  try {
    reflections.update(0, { sky, force: true });
  } catch (e) {
    console.warn('Initial reflection probe deferred:', e);
  }
  scene.environmentIntensity = 0.55;
}

// -------------------------------------------------------------------------------------
// Lights
// -------------------------------------------------------------------------------------
const hemi = new THREE.HemisphereLight(0xb7c3cf, 0x4a3f33, Q.ibl ? 0.9 : 1.35);
scene.add(hemi);

const SHADOW_EXTENT = LOW_MED ? 22 : (Q.shadow <= 512 ? 28 : 38);   // v1.5.7: 22 m on Low / Medium
const sun = new THREE.DirectionalLight(0xffcf9a, Q.ibl ? 4.2 : 3.2);
sun.castShadow = Q.shadow > 0;
if (Q.shadow > 0) {
  sun.shadow.mapSize.set(Q.shadow, Q.shadow);
  Object.assign(sun.shadow.camera, { left: -SHADOW_EXTENT, right: SHADOW_EXTENT, top: SHADOW_EXTENT, bottom: -SHADOW_EXTENT, near: 1, far: 260 });
  sun.shadow.camera.updateProjectionMatrix();
  const texel = (2 * SHADOW_EXTENT) / Math.max(1, Q.shadow);
  sun.shadow.bias = -0.00018; sun.shadow.normalBias = Math.min(0.07, texel * 0.62); sun.shadow.radius = Q.softShadows ? 1 : 2.5;
}
scene.add(sun, sun.target);

const _lr = new THREE.Vector3(), _lu = new THREE.Vector3(), _c = new THREE.Vector3();
_lr.crossVectors(SUN_DIR, new THREE.Vector3(0, 1, 0)).normalize(); _lu.crossVectors(_lr, SUN_DIR).normalize();
function updateSun(focus) {
  _lr.crossVectors(SUN_DIR, new THREE.Vector3(0, 1, 0)).normalize(); _lu.crossVectors(_lr, SUN_DIR).normalize();
  const texel = (2 * SHADOW_EXTENT) / Math.max(1, Q.shadow);
  const a = Math.round(focus.dot(_lr) / texel) * texel, b = Math.round(focus.dot(_lu) / texel) * texel, c = focus.dot(SUN_DIR);
  _c.copy(_lr).multiplyScalar(a).addScaledVector(_lu, b).addScaledVector(SUN_DIR, c);
  sun.target.position.copy(_c);
  sun.position.copy(_c).addScaledVector(SUN_DIR, 120);
}

// -------------------------------------------------------------------------------------
// Post-processing
// -------------------------------------------------------------------------------------
const postfx = new PostFX({ renderer, scene, camera, quality: Q, qualityName: qName, mobile: IS_MOBILE });

// -------------------------------------------------------------------------------------
// World + models
// -------------------------------------------------------------------------------------
const HOUSE = { x: STARTING_SAFEHOUSE_POS.x, z: STARTING_SAFEHOUSE_POS.z, ry: STARTING_SAFEHOUSE_POS.ry };   // v2.2a: one source of truth (BaseManager)
addFlatPad(HOUSE.x, HOUSE.z, 22, 34, levelHere(HOUSE.x, HOUSE.z));   // v2.2: out of town – a wide level yard (fortifications, watchtower, guards, the truck)
const STORE = CITY.ENTERABLE.store, CLINIC = CITY.ENTERABLE.clinic;
const HOUSE2 = CITY.ENTERABLE.house2, APART = CITY.ENTERABLE.apartment;
const OUTPOST = { x: 16, z: -72, ry: -Math.PI / 2 };
const TRUCK = { x: -10, z: -366, yaw: 0 };   // v2.2: on the safehouse drive, nose to Highway 12
addFlatPad(OUTPOST.x, OUTPOST.z, 7, 11);
const GAS = { x: -22.4, z: -150, ry: Math.PI / 2 };
addFlatPad(GAS.x + 3, GAS.z, 13, 18);
const HEARTS = [
  { id: 'gas', name: 'Gas Station', x: -33.9, z: -150, guards: 2 },
  { id: 'garage', name: 'Depot', x: 110, z: -113, guards: 2 },   // v2.5c: was (22, −64) – 10 m from the Route 9 Garage; now an open Eastside lot 104 m away (id kept: saves)
  { id: 'south', name: 'Far South', x: 18, z: -189, guards: 3, sprinter: true },
  { id: 'creek', name: 'Pine Creek', x: -30, z: 751, guards: 3, sprinter: true },   // v1.7: guarded by a Juggernaut
  { id: 'millbrook', name: 'Millbrook', x: 322, z: -98, guards: 3, sprinter: true },   // v2.0
  { id: 'oakridge', name: 'Oakridge', x: -300, z: 170, guards: 3, sprinter: true },     // v2.0: a Juggernaut walks past it
];
if (WORLD) ['gas', 'garage', 'south'].forEach((id, i) => { const h = HEARTS.find((q) => q.id === id), to = WORLD.hearts[i]; if (h && to) Object.assign(h, to, { name: `${WORLD.name} outskirts` }); });   // v2.7: the old downtown is gone – its three hearts beat at the new city's edge (ids kept: saves)
const SAFE_BASES = claimableBases({ CITY, house: HOUSE, outpost: OUTPOST });   // v2.5c: claimable bases keep hearts and their waves away
// v2.9.6 (B7): a Random world grows one heart inside the North Depot Warehouse – its explicit plague_heart_room socket
// (HeroSitesDH depot.heartRoom: clear floor, reachable from the front door – tested against models/dh_depot.json)
if (WORLD) { const D = HERO_SITES.depot, k = D?.heartRoom, h = HEARTS.find((q) => q.id === 'south'); if (D && k && h) { const w = heroToWorld(D, k[0], k[1]); Object.assign(h, { x: w.x, z: w.z, room: 'depot', name: D.name, guards: 3 }); } }
enforceHearts(HEARTS.filter((h) => !h.room), SAFE_BASES);   // a room heart sits where its socket says
for (const h of HEARTS) addFlatPad(h.x, h.z, 4, 8, h.z > 600 ? townY() : CITY.inMillbrook(h.x, h.z) ? millY() : CITY.inOakridge(h.x, h.z) ? oakY() : 0);
addFlatPad(-49, 497, 24, 35);   // v1.7: Ridge Farm yard (farmhouse, barn, silo)
// v2.7: a Random world's new city stands on ONE level pad (its buildings and the power station level to the same height)
const CITY_Y = WORLD ? levelHere(WORLD.city.x, WORLD.city.z) : 0;
if (WORLD && !WORLD.downtown) addFlatPad(WORLD.city.x, WORLD.city.z, Math.hypot(WORLD.city.rect.x1 - WORLD.city.x, WORLD.city.rect.z1 - WORLD.city.z) + 6, Math.hypot(WORLD.city.rect.x1 - WORLD.city.x, WORLD.city.rect.z1 - WORLD.city.z) + 86, CITY_Y);
for (const S of Object.values(HERO_SITES)) addFlatPad(S.x, S.z, S.pad.r0, S.pad.r1, S.city ? CITY_Y : levelHere(S.x, S.z));   // v2.5f: Dead Harvest hero plots
for (const C of CAMPS) addFlatPad(C.x, C.z, 20, 30, levelHere(C.x, C.z));   // v2.5g: Black Pine faction camps

const env = new Environment(scene, { quality: Q, anisotropy: Q.stripPBR ? 1 : renderer.capabilities.getMaxAnisotropy(), onStatus: (m) => setStatus(m), shadowSplit: SHADOW_SPLIT, shadowNear: SHADOW_NEAR });

const manager = new THREE.LoadingManager();
manager.onProgress = (url, loaded, total) => setStatus(`Loading models… ${loaded}/${total}`, 0.5 + 0.45 * (loaded / total));
const models = new ModelLoader({
  manager,
  renderer,
  maxTextureSize: Q.texSize,
  lite: Q.texSize <= 512,
  stripPBR: !!Q.stripPBR,
  stripMaps: MOBILE_STRIP && !Q.stripPBR,   // v1.5.7: mobile Low / Medium
  mobile: IS_MOBILE,
});

// v2.2a: a new game starts ~6 m outside the countryside safehouse's front door, facing it (was a downtown street corner)
const { pos: SPAWN, yaw: SPAWN_YAW } = startingSpawn(groundHeight);
const controller = new FirstPersonController(camera, renderer.domElement, {
  heightAt: groundHeight, spawn: SPAWN, yaw: SPAWN_YAW,
});
scene.add(camera);
const camFeel = new CameraFeel(camera, controller);

let game = null, hud = null, particles = null, zombies = null, weapon = null, scavenge = null;
const audio = new AudioDirector();
env.audio = audio;
const interior = new InteriorSystem({ scene, controller, camera, audio, quality: Q, touch: TOUCH });
// v2.1: every building that InteriorSystem takes in gets furnished – queued until the loot / utility systems exist
let furnishing = null, utility = null; const _toFurnish = [];
{ const add0 = interior.add.bind(interior); interior.add = (id, root) => { const b = add0(id, root); if (furnishing) furnishing.furnish(id, root); else _toFurnish.push([id, root]); return b; }; }
// v2.8: a porch light at every enterable building's front door – amber with power, dark without (PorchLights; GridVisuals
// drives it on the grid tick). Streamed buildings add / drop theirs with the building; gates = outposts (claimed), towers.
const porch = new PorchLights({ scene, quality: Q, gateOf: (key) => interior.gates?.[key] });
{ const add1 = interior.add.bind(interior), rm1 = interior.remove.bind(interior);
  interior.add = (id, root) => { const b = add1(id, root); if (b) porch.set(id, interior.porchAnchor(b, porchLocal)); return b; };
  interior.remove = (id) => { porch.remove(id); return rm1(id); }; }
interior.setViewDistance(renderDist);
interior.setIndoorView(INDOOR_VIEW);
interior.setShadowNear(SHADOW_SPLIT ? SHADOW_NEAR : 0);
let flashlight = null, dayNight = null, community = null, base = null;
let paused = false;
const LOCKER_LOCAL = new THREE.Vector3(-4.45, 0.6, 3.0);
const ZOMBIE_SPAWNS = [[-4, 32], [5, -22], [-3, -48], [28, 22], [-20, 6], [28, -30], [3, -42],
  [-12, -90], [9, -80], [24, -80],
  [-24, -138], [-8, -164],
  [-28, 40], [16, -132]];
if (!Q.extraZombies) ZOMBIE_SPAWNS.splice(3, 3);
ZOMBIE_SPAWNS.push(...[[0, 100], [-60, 120], [60, 180], [28, 150], [-28, 200], [-4, 225], [40, 70], [-45, 140]].slice(0, Q.extraZombies ? 8 : 4));
// v1.7 street hordes in Maple Heights / Elm Park
ZOMBIE_SPAWNS.push(...[[-70, 6], [-89, -18], [70, -132], [89, -152], [-118, 8], [110, -134]].slice(0, Q.extraZombies ? 6 : 4));
const SUBURB_IDS = CITY.HOUSES.map((h) => h.id);
// v1.7 Route 9 North: along the highway, the fields and the woods
ZOMBIE_SPAWNS.push(...[[0, -262], [-150, -296], [160, -302], [346, 120], [-352, 420], [200, -96], [-170, 40]].slice(0, Q.extraZombies ? 7 : 4));   // v2.0 county roads
// v2.1: every countryside point of interest gets a horde (the farm / gas / shed pads are levelled first)
for (const P of CITY.POIS) {
  if (P.kind !== 'roadblock') addFlatPad(P.x, P.z, P.kind === 'farm' ? 54 : 16, P.kind === 'farm' ? 78 : 30, levelHere(P.x, P.z));
  ZOMBIE_SPAWNS.push([P.x + 16, P.z + 10]);
}
// v3.1.1: roadside places (Random worlds) – planned before the terrain pads so their yards are levelled; the farmhouses and
// barns join OUTER_LANDMARKS (streamed, enterable, map pins, level footprints below)
const ROADSIDE = WORLD ? planRoadside({ seed: WORLD.seed ?? 1, heightAt: groundHeight }) : null;
if (ROADSIDE) { CITY.OUTER_LANDMARKS.push(...ROADSIDE.landmarks); for (const P of ROADSIDE.pads) addFlatPad(P.x, P.z, P.r0, P.r1, levelHere(P.x, P.z)); }
// v3.1.3: the new city's open ground, rooftops and shopfronts – planned now, before CityScatter builds (it drops the street
// clutter that stood where a park / plaza / site goes)
const CITYDETAIL = WORLD ? planCityDetail(WORLD) : null;
// v3.0.8b: every roadside landmark's footprint is kept level at the height LandmarkLoader sets it to (Environment.addFootPad,
// applied after the road blend) – on a slope by a highway the gas stations floated up to 1.25 m over their forecourt.
// The Random city's lots ('nc') sit in its flat zone already.
for (const L of CITY.OUTER_LANDMARKS) {
  const F = CITY.FOOT?.[L.model] ?? (L.body?.length ? { x0: Math.min(...L.body.map((b) => b.x0)), x1: Math.max(...L.body.map((b) => b.x1)), z0: Math.min(...L.body.map((b) => b.z0)), z1: Math.max(...L.body.map((b) => b.z1)) } : null);   // v3.1.1: no FOOT → its collision body (farmhouse, barn)
  if (!F || L.dist === 'nc') continue;
  const s = Math.sin(L.ry ?? 0), c = Math.cos(L.ry ?? 0);
  addFootPad(L.x, L.z, L.ry ?? 0, F, groundHeight(L.x - s * 4, L.z - c * 4));
}
ZOMBIE_SPAWNS.push(...[[60, -232], [150, -262], [130, 30], [170, -45], [100, -246]].slice(0, Q.extraZombies ? 5 : 3));   // v2.0 industrial yard + strip
ZOMBIE_SPAWNS.push(...[[-330, 100], [-376, 150], [-310, 140], [-348, 176]].slice(0, Q.extraZombies ? 4 : 3));   // v2.0 Oakridge
ZOMBIE_SPAWNS.push(...[[268, -90], [300, -50], [262, -45], [330, -86]].slice(0, Q.extraZombies ? 4 : 3));   // v2.0 Millbrook
ZOMBIE_SPAWNS.push(...[[-12, 700], [30, 726], [-44, 722], [8, 760]].slice(0, Q.extraZombies ? 4 : 3));   // v1.7 Pine Creek
// v2.1 Stage D: the new districts (on their streets)
// v2.2 balance: one roamer per neighbourhood (two in the busier ones), spread out – the buildings bring their own sleepers
ZOMBIE_SPAWNS.push(...[[-140, 140], [150, 140], [110, -72], [-150, -132], [-140, 300], [-100, -252], [-176, 210], [120, 210], [-225, -110], [140, -196]].slice(0, Q.extraZombies ? 10 : 6));
// v2.9.8: a Random world's cleared old downtown is empty ground – its roamer spawns go. Half of them walk the new city's
// streets instead (one every ~45 m of street, spread out); the other half are simply gone (fewer bodies, phones gain)
if (WORLD) {
  const old = ZOMBIE_SPAWNS.filter(([x, z]) => CITY.inOldDowntown(x, z, 6)), keep = ZOMBIE_SPAWNS.filter(([x, z]) => !CITY.inOldDowntown(x, z, 6)), pts = [];
  for (const r of WORLD.roads.filter((q) => q.city)) for (let i = 1; i < r.pts.length; i++) { const [ax, az] = r.pts[i - 1], [bx, bz] = r.pts[i], L = Math.hypot(bx - ax, bz - az); for (let t = 20; t < L - 20; t += 45) pts.push([Math.round(ax + (bx - ax) * t / L), Math.round(az + (bz - az) * t / L)]); }
  const n = Math.min(Math.ceil(old.length / 2), pts.length), moved = Array.from({ length: n }, (_, i) => pts[Math.floor(i * pts.length / Math.max(1, n))]);
  ZOMBIE_SPAWNS.length = 0; ZOMBIE_SPAWNS.push(...keep, ...moved);
}
ZOMBIE_SPAWNS.push(...[[4, 290], [-60, 330], [86, 318], [30, 420], [-70, 420], [2, 560], [-40, 600], [60, 620]].slice(0, Q.extraZombies ? 8 : 5));
const TOWER_IDS = ['officeTower', 'apartmentTower'];
let vehicle = null, outpost = null, saves = null, mobile = null;
let weather = null, siege = null, cheats = null;
let followers = null, map = null, radio = null;
let throwables = null, hearts = null;
let settings = null;
let cityProps = null;
let elevators = null;
let fort = null, bosses = null;   // v1.6
let perimeter = null;            // v2.5c Step 2
let streamer = null;              // v1.7: landmark GPU streaming
let contracts = null;   // v2.4
let country = null, outer = null, quests = null, roads = null, towns = null, far = null, pois = null, districts = null, cityScatter = null, cityLamps = null;   // v2.9.7 cityLamps   // v2.7.2 cityScatter
let farmYards = null;   // v2.5
let landscape = null;   // v3.1.0
let roadside = null;   // v3.1.1
let citydetail = null;   // v3.1.3
let grassField = null;  // v2.5c
let gridVis = null;     // v2.5e
let heroes = null, sideQuests = null;   // v2.5f
let duty = null;   // v2.9.3 (B4): survivors stationed at outposts
let genRoomHome = null;
let risk = null;   // v2.9.5 (B6): injuries, infection, runs, heat
let herds = null;   // v3.0.1
const moraleFlags = { crisis: false, thriving: false };
// v2.9.7: the Community menu's Log tab – radio lines and dawn reports from this session, newest first (not saved)
const eventLog = [];
function logEvent(text) { if (!text) return; eventLog.unshift({ day: dayNight?.day ?? 1, text: String(text).replace(/<[^>]+>/g, '') }); if (eventLog.length > 40) eventLog.length = 40; }   // v2.9.6: one crisis / good-spell broadcast until morale moves away again   // v2.9.4: the home building whose generator the Generator Room runs
let factions = null;                    // v2.5g
let roster = null, worldEvents = null, makeVehicle = null;   // v2.6
let gridSys = null;     // v2.5b   // v2.1: far terrain + countryside POIs
const ruralOutposts = [];   // v2.0: roads   // v1.8: quests // v1.7: Route 9 North props, lazily streamed outer landmarks

function overlayOpen(st) { st.lock = controller.enabled; st.paused = !paused; paused = true; controller.releaseLock(); if (weapon) weapon.trigger = false; }
function overlayClose(st) { hud?.prompt(null); if (st.paused) paused = false; st.paused = false; if (st.lock || TOUCH) controller.requestLock(); weapon?.guard?.(400); }   // v2.6: the tap that closed a menu never fires the gun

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
    load(crateUrl), load(crateUrl), load(crateUrl), load(crateUrl),
  ]);
  const locker = await load('./models/supply_locker.glb');
  setStatus('Loading models… truck & outpost', 0.82);
  const [truck, shed] = await Promise.all([load('./models/pickup_truck.glb'), load('./models/outpost_shed.glb')]);
  setStatus('Loading models… gas station', 0.86);
  const [gas, ...gasCrateInst] = await Promise.all([load('./models/gas_station.glb'), load(crateUrl), load(crateUrl), load(crateUrl)]);
  setStatus('Loading models… the corner market & the clinic', 0.87);
  const [store, clinic] = await Promise.all([load('./models/corner_store.glb'), load('./models/clinic_interior.glb')]);

  if (house) {
    const h = house.scene;
    h.position.set(HOUSE.x, terrainHeight(HOUSE.x, HOUSE.z), HOUSE.z); h.rotation.y = HOUSE.ry;
    scene.add(h); h.updateMatrixWorld(true);
    interior.add('safehouse', h);
    exclusions.push(rectOf(h, 0.1));
  }
  for (const [inst, E, id] of [[store, STORE, 'store'], [clinic, CLINIC, 'clinic']]) {
    if (!inst) continue;
    const r = inst.scene;
    r.position.set(E.x, groundHeight(E.x - Math.sin(E.ry) * 3, E.z - Math.cos(E.ry) * 3), E.z); r.rotation.y = E.ry;
    scene.add(r); r.updateMatrixWorld(true);
    interior.add(id, r);
    exclusions.push(rectOf(r, 0.2));
  }
  if (car) {
    const c = car.scene;
    c.position.set(4.2, groundHeight(4.2, 5), 5); c.rotation.y = Math.PI / 2 - 0.5;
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
  const extraSpots = [];
  if (car) extraSpots.push([car.scene.localToWorld(new THREE.Vector3(-3.2, 0, 0.5)), 0.3]);
  if (house) {
    extraSpots.push([house.scene.localToWorld(new THREE.Vector3(-2.2, 0, -5.6)), 2.4]);
    extraSpots.push([house.scene.localToWorld(new THREE.Vector3(6.4, 0, -1.0)), -0.7]);
  }
  extraSpots.push([new THREE.Vector3(-13.1, 0, 4.7), 1.1]);
  extraSpots.forEach(([p, ry], i) => {
    const inst = extraCrates[i]; if (!inst) return;
    inst.scene.position.set(p.x, groundHeight(p.x, p.z), p.z); inst.scene.rotation.y = ry; crates.push(inst.scene);
  });
  for (const c of crates) { scene.add(c); c.updateMatrixWorld(true); controller.addColliders(c); exclusions.push(rectOf(c, 0.05)); }

  if (!house && !car && !crateA) {
    setStatus('Models failed to load – serve the folder over http (see README).');
  }
  if (locker && house) {
    const p = house.scene.localToWorld(LOCKER_LOCAL.clone());
    locker.scene.position.copy(p); locker.scene.rotation.y = HOUSE.ry + Math.PI / 2;
    scene.add(locker.scene); locker.scene.updateMatrixWorld(true); controller.addColliders(locker.scene, 'locker');   // v1.7: tagged – it moves with home
  }
  if (shed) {
    const s = shed.scene;
    s.position.set(OUTPOST.x, terrainHeight(OUTPOST.x, OUTPOST.z), OUTPOST.z); s.rotation.y = OUTPOST.ry;
    scene.add(s); s.updateMatrixWorld(true); exclusions.push(rectOf(s, 0.3));
    interior.add('outpost', s);
  }
  if (truck) { scene.add(truck.scene); exclusions.push({ x0: TRUCK.x - 3, x1: TRUCK.x + 3, z0: TRUCK.z - 3, z1: TRUCK.z + 3 }); }
  const gasCrates = [];
  if (gas) {
    const g = gas.scene;
    g.position.set(GAS.x, terrainHeight(GAS.x, GAS.z), GAS.z); g.rotation.y = GAS.ry;
    scene.add(g); g.updateMatrixWorld(true); exclusions.push(rectOf(g, 0.5));
    interior.add('gas', g);
    [[4.3, 0.2, 1.6], [-1.4, 8.6, 0.4], [3.9, 3.1, 2.4]].forEach(([lx, lz, ry], i) => {
      const inst = gasCrateInst[i]; if (!inst) return;
      const p = g.localToWorld(new THREE.Vector3(lx, 0.12, lz));
      inst.scene.position.copy(p); inst.scene.rotation.y = GAS.ry + ry;
      scene.add(inst.scene); inst.scene.updateMatrixWorld(true); controller.addColliders(inst.scene); exclusions.push(rectOf(inst.scene, 0.05));
      gasCrates.push(inst.scene);
    });
  }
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
  setStatus('Loading models… the police precinct', 0.878);
  const [precinct, ...cruiserInst] = await Promise.all([load('./models/police_station.glb'), ...CITY.CRUISERS.map(() => load('./models/police_cruiser.glb'))]);
  if (precinct) {
    const E = CITY.ENTERABLE.precinct, r = precinct.scene;
    r.position.set(E.x, groundHeight(E.x - Math.sin(E.ry) * 3, E.z - Math.cos(E.ry) * 3), E.z); r.rotation.y = E.ry;
    scene.add(r); r.updateMatrixWorld(true);
    interior.add('precinct', r);
    exclusions.push(rectOf(r, 0.4));
    towers.push(r);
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
  const indoorCrates = [];
  for (const id of ['gas', 'house2', 'apartment', ...TOWER_IDS]) for (const sp of interior.crateSpots(id)) {
    const inst = await load(crateUrl); if (!inst) continue;
    inst.scene.position.copy(sp.pos); inst.scene.rotation.y = sp.yaw;
    scene.add(inst.scene); inst.scene.updateMatrixWorld(true); controller.addColliders(inst.scene);
    indoorCrates.push({ obj: inst.scene, id });
  }
  // ---- v1.7 suburban houses: one GLB, nine clones (shared GPU data), siding tinted per house ------------------------
  setStatus('Loading models… the suburbs', 0.879);
  const suburbInst = await Promise.all(CITY.HOUSES.map(() => load('./models/suburban_house.glb')));
  const suburbs = [], suburbCrates = [], sidingTint = new Map();
  CITY.HOUSES.forEach((h, i) => {
    const inst = suburbInst[i]; if (!inst) return;
    INTERIOR_SPECS[h.id] ??= { ...INTERIOR_SPECS.suburban, name: `${h.street} house` };
    const r = inst.scene;
    r.position.set(h.x, groundHeight(h.x, h.z + (h.ry === 0 ? -5 : 5)), h.z); r.rotation.y = h.ry;
    r.traverse((o) => {
      if (!o.isMesh || o.material?.name !== 'Siding') return;
      const key = h.tint.join(',');
      if (!sidingTint.has(key)) { const m = o.material.clone(); m.color.setRGB(...h.tint); sidingTint.set(key, m); }
      o.material = sidingTint.get(key);
    });
    scene.add(r); r.updateMatrixWorld(true);
    interior.add(h.id, r);
    exclusions.push(rectOf(r, 0.3));
    exclusions.push({ x0: h.drive.x - 1.5, x1: h.drive.x + 1.5, z0: h.drive.z0, z1: h.drive.z1 });
    suburbs.push(r);
  });
  for (const id of SUBURB_IDS) for (const sp of interior.crateSpots(id)) {
    const inst = await load(crateUrl); if (!inst) continue;
    inst.scene.position.copy(sp.pos); inst.scene.rotation.y = sp.yaw;
    scene.add(inst.scene); inst.scene.updateMatrixWorld(true); controller.addColliders(inst.scene);
    suburbCrates.push(inst.scene);
  }
  setStatus('Building the city blocks…', 0.88);
  cityProps = await new CityProps({ scene, loader: models, quality: Q, heightAt: groundHeight, addCollider: (m) => controller.addColliders(m, 'cityprops'),   // v2.7: tagged (a Random world drops them)
    shadowSplit: SHADOW_SPLIT, shadowNear: SHADOW_NEAR }).build();
  cityProps.setCullDistance(renderDist);
  for (const r of cityProps.footprints()) exclusions.push(r);
  setStatus('Planting the countryside…', 0.885);
  setStatus('Paving the county roads…', 0.88);
  roads = new Roads({ scene, env, addCollider: (m) => controller.addColliders(m), shadows: Q.shadow >= 2048 && !IS_MOBILE }).build();   // v2.0
  towns = await new Towns({ scene, loader: models, quality: Q, heightAt: groundHeight, addCollider: (m) => controller.addColliders(m), shadows: Q.shadow >= 2048 && !IS_MOBILE }).build();
  setStatus('Raising the new districts…', 0.888);   // v2.1 Stage D: the 3x central city
  districts = await new Districts({ scene, loader: models, heightAt: groundHeight, addCollider: (m) => controller.addColliders(m, 'district'), shadows: Q.shadow >= 2048 && !IS_MOBILE, shadowSplit: SHADOW_SPLIT, shadowNear: SHADOW_NEAR }).build();
  for (const L of CITY.districtLots()) { const c = CITY.lotCorners(L); exclusions.push({ x0: Math.min(...c.map((q) => q[0])) - 0.3, x1: Math.max(...c.map((q) => q[0])) + 0.3, z0: Math.min(...c.map((q) => q[1])) - 0.3, z1: Math.max(...c.map((q) => q[1])) + 0.3 }); }
  setStatus('Laying out the open world…', 0.89);
  pois = await new POIs({ scene, loader: models, heightAt: groundHeight, addCollider: (m) => controller.addColliders(m) }).build();   // v2.1
  if (WORLD) { setStatus('Wrecking the new city…', 0.891); cityScatter = await new CityScatter({ scene, loader: models, heightAt: groundHeight, controller, quality: Q, plan: WORLD }).build(); cityLamps = new StreetLamps({ scene, heightAt: groundHeight, poles: WORLD.poles, env }).build(); }   // v2.7.2 · v2.9.7 lamps
  farmYards = new FarmYards({ scene, loader: models, heightAt: groundHeight, addCollider: (m, tag) => controller.addColliders(m, tag), shadows: Q.shadow >= 2048 && !IS_MOBILE }).build();   // v2.5: paddocks, hay yards, gardens, the mill's grain yard
  far = new FarTerrain({ scene, material: env.groundMat, controller, quality: Q, shadows: Q.shadow >= 2048 && !IS_MOBILE });
  if (WORLD) {   // v3.1.0: the county and the land along every road – hedgerows, woods, parcels, boulders, reeds
    setStatus?.('Growing the county…', 0.88);
    const tier = Q.post === false && (Q.grass ?? Infinity) <= 1800 ? 'ultra' : IS_MOBILE || Q.post === false ? 'low' : 'high';
    landscape = new Landscape({ scene, controller, heightAt: groundHeight, seed: WORLD.seed ?? 1, tier, shadows: Q.shadow >= 2048 && !IS_MOBILE, keep: ROADSIDE?.places ?? [] }).build();
    roadside = await new Roadside({ scene, plan: ROADSIDE, heightAt: groundHeight, controller, loader: models, shadows: Q.shadow >= 2048 && !IS_MOBILE }).build();   // v3.1.1
    console.info(`v3.1.1 roadside: ${ROADSIDE.places.map((p) => p.name).join(', ')} · ${ROADSIDE.boards.length} billboards`);
    if (CITYDETAIL) {   // v3.1.3: Roadside's builder draws the city areas (one mesh each) and the rooftop / awning quarters
      citydetail = await new Roadside({ scene, plan: { places: CITYDETAIL.places, boards: [], smoke: [] }, heightAt: groundHeight, controller, loader: models, shadows: Q.shadow >= 2048 && !IS_MOBILE }).build();
      citySigns(scene, CITYDETAIL.signs, groundHeight);
      console.info(`v3.1.3 city detail: ${CITYDETAIL.places.map((p) => p.type).join(', ')} · ${CITYDETAIL.signs.length} signs · ${CITYDETAIL.removed} street props moved out of the way`);
    }
    console.info(`v3.1.0 landscape: ${landscape.count} plants / rocks / fences (${tier}), ${landscape.cols} colliders, ${landscape.ms} ms`);
  }
  country = await new Countryside({ scene, env, quality: Q, heightAt: groundHeight, townY: townY(), addCollider: (m) => controller.addColliders(m), loader: models, shadows: Q.shadow >= 2048 && !IS_MOBILE }).build();
  // v2.7: a Random world keeps only the new city – the old downtown's buildings, props, crates, cruisers and street meshes go
  const gone = WORLD ? clearOldDowntown({ crates, gasCrates, indoorCrates, suburbCrates, precinctCrates }, cruisers) : new Set();
  for (const c of [...suburbCrates.map((x) => ({ scene: x })), car, locker, ...crates.map((x) => ({ scene: x })), ...gasCrates.map((x) => ({ scene: x })), ...indoorCrates.map((x) => ({ scene: x.obj })), ...precinctCrates.map((x) => ({ scene: x }))]) addCullRoot(c?.scene);
  return { exclusions, crates, blockers: [car?.scene, ...(districts?.colliders ?? []), ...cityProps.colliders].filter((o) => o && !gone.has(o)), enterRoots: [house?.scene, store?.scene, clinic?.scene, shed?.scene, gas?.scene, house2?.scene, apart?.scene, ...towers, ...suburbs].filter((o) => o && !gone.has(o)), suburbCrates, cruisers, precinctCrates, house: house?.scene, car: car?.scene, locker: locker?.scene, truck: truck?.scene, shed: shed?.scene, gas: gas?.scene, gasCrates, indoorCrates };
}

/**
 * v2.7: a Random world – take the old downtown out once the city has been built, so only the new city remains.
 * Goes: every interior building standing in the old downtown footprint (CITY.inOldDowntown: the v1 grid, downtown, the
 * suburbs and the Stage D districts) – stores, clinic, houses, towers, precinct, the downtown gas station, suburb homes –
 * with its colliders; the CityProps blocks and props; downtown crates and cruisers; the street, sidewalk, marking, street-
 * light and traffic-light meshes; every untagged collider left in that footprint. Stays: the Route 9 Garage (the starter job
 * sends you to Dale there), the safehouse, the county roads that pass by, the rail yard and the strip.
 * Returns the removed roots (so the bullet world / blockers lists drop them).
 */
function clearOldDowntown(lists, cruisers) {
  const inOld = (x, z) => CITY.inOldDowntown(x, z, 2), keep = new Set(['outpost', 'safehouse']);
  const nearKeep = (x, z) => Math.hypot(x - OUTPOST.x, z - OUTPOST.z) < 28 || Math.hypot(x - HOUSE.x, z - HOUSE.z) < 40;
  const gone = new Set(), drop = (o) => { if (!o) return; scene.remove(o); gone.add(o); };
  const isNew = (id) => /^nc_/.test(id) || !!HERO_SITES[id];   // v2.9.9: the new city may stand on this ground now
  for (const b of [...interior.buildings]) {
    const p = b.root.position; if (keep.has(b.id) || isNew(b.id) || !inOld(p.x, p.z) || nearKeep(p.x, p.z)) continue;
    drop(b.root); interior.remove(b.id);   // v2.8: remove() – its doors went too (they stayed in interior.doors: ghost "open door" prompts on empty lots), colliders, porch light
  }
  for (const arr of Object.values(lists)) for (let i = arr.length - 1; i >= 0; i--) {
    const o = arr[i]?.obj ?? arr[i]; const p = o?.position; if (!p || !inOld(p.x, p.z) || nearKeep(p.x, p.z)) continue;
    drop(o); arr.splice(i, 1);
  }
  for (let i = cruisers.length - 1; i >= 0; i--) { const c = cruisers[i], p = c.model.position; if (inOld(p.x, p.z)) { drop(c.model); cruisers.splice(i, 1); } }
  cityProps?.hide(); controller.removeColliders('cityprops');
  for (const n of ['Road', 'Sidewalks_NoCol', 'RoadMarkings_NoCol', 'StreetLights_NoCol', 'LampHeads_NoCol', 'TrafficLights_NoCol', 'TrafficLenses_NoCol', 'LampPools_NoCol', 'LampCones_NoCol']) {
    let o; while ((o = scene.getObjectByName(n))) { o.parent?.remove(o); gone.add(o); }
  }
  scene.traverse((o) => { if (/^LampLen/.test(o.name)) o.visible = false; });
  env.dropLamps?.(() => true);   // v2.8: those street lamps are gone – their light pool / buzz must not pick the empty spots
  controller.colliders = controller.colliders.filter((c) => c.tag || !inOld(c.cx, c.cz) || nearKeep(c.cx, c.cz));
  // the map stops drawing the old grid (its avenues / streets / alleys only fed the street meshes and the map)
  CITY.AVENUES.length = 0; CITY.STREETS.length = 0; CITY.ALLEYS.length = 0;
  console.info(`v2.7 Random world: old downtown cleared (${gone.size} objects, ${WORLD.removed?.roads ?? 0} streets)`);
  return gone;
}

// -------------------------------------------------------------------------------------
// Boot
// -------------------------------------------------------------------------------------
async function boot() {
  setStatus('Generating procedural textures…', 0.05);
  await env.build();
  for (const r of env.colliderRoots) controller.addColliders(r);
  setStatus('Loading models…', 0.5);
  const { exclusions, crates, blockers, enterRoots, house, car, locker, truck, shed, gas, gasCrates, indoorCrates, cruisers, precinctCrates, suburbCrates } = await placeModels();
  setStatus('Growing grass…', 0.9);
  await nextFrame();
  env.buildGrass(exclusions);
  // v2.5c: grass out past the district (spawn farm, meadows), streamed round the camera – never in an enterable interior
  const _fp = new WeakMap(), _bx = new THREE.Box3();
  grassField = new GrassField({ scene, env, quality: Q, exclusions: [...exclusions, ...heroRects(1), ...campRects(1)], footprints: () => interior.buildings.map((b) => {
    let r = _fp.get(b); if (!r) { _bx.setFromObject(b.root); r = { x0: _bx.min.x - 0.6, x1: _bx.max.x + 0.6, z0: _bx.min.z - 0.6, z1: _bx.max.z + 0.6 }; _fp.set(b, r); }
    return r;
  }) });

  // ---- Phase 2 ----------------------------------------------------------------------
  setStatus('Waking the dead…', 0.93);
  game = new GameState();
  hud = new HUD(game, controller);
  particles = new Particles(scene, { heightAt: groundHeight });
  zombies = new ZombieManager({ scene, loader: models, game, controller, heightAt: groundHeight, blockers: [...blockers, ...env.colliderRoots] });
  if (WORLD) for (const o of WORLD.scatter) if (o.k === 'blood') zombies.addFeedSpot(o.x, o.z, false);   // v3.0.0: old bodies on the street draw feeders
  zombies.cullDist = Math.min(Q.cullDist ?? 150, renderDist);   // v1.5.7: never past the render distance
  // v2.2 density budget: fewer zombies may be up around you at once on phones / low settings (respawns wait their turn)
  Object.assign(zombies.density, IS_MOBILE || !Q.extraZombies ? { nearCap: 14, stackMax: 3 } : { nearCap: 22, stackMax: 4 });
  if (SHADOW_SPLIT) zombies.shadowDist = SHADOW_NEAR;
  zombies.snap = (p) => { const [x, z] = CITY.snapWalkable(p.x, p.z); p.x = x; p.z = z; };
  Object.assign(interior, { hud, zombies, game });
  zombies.nav = interior;
  interior.onNoise = (p, r) => game.emitNoise(p, r, { loudness: 0.45, source: 'door' });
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
  dayNight = new DayNightCycle({ scene, sun, hemi, sky, sunDir: SUN_DIR, env, lengthSec: 600, startHour: 16.5, densityMul: Q.fogMul, hemiMul: Q.ibl ? 1 : 1.5 });
  flashlight = new FlashlightSystem({ scene, camera, controller, audio, shadows: Q.torchShadow });
  interior.flashlightOn = () => flashlight.on;
  { const ray = new THREE.Raycaster(); flashlight.probe = (o, d, far) => { ray.set(o, d); ray.far = far; const h = ray.intersectObjects(weapon.world, true)[0]; return h ? h.distance : null; }; }
  // v2.5: characters close in front of the torch dim it (no white-blown faces in conversations / close-ups)
  flashlight.subjects = function* () {
    for (const n of zombies.npcs ?? []) if (n && !n.hidden && n.pos) yield n.pos;
    for (const S of contracts?.stations ?? []) if (S.actor?.pos) yield S.actor.pos;
    const p = controller.position;
    for (const z of zombies.zombies) if (z.state !== 'Dead' && z.root?.visible && Math.abs(z.pos.x - p.x) < 4 && Math.abs(z.pos.z - p.z) < 4) yield z.pos;
  };
  flashlight.isolateViewmodel(weapon.root);
  community = new CommunityManager({ game, controller, weapon });
  base = new BaseManager({ game, community, controller, camera, hud, weapon, house, locker, audio });
  base.occluded = (eye, p) => !interior.lineClear(eye, p);
  // ---- v1.7: other homes the community can move to -------------------------------------
  {
    const pb = interior.buildings.find((b) => b.id === 'precinct');
    if (pb) {
      const F = pb.floors?.[0] ?? 0.15, W = (x, y, z) => pb.root.localToWorld(new THREE.Vector3(x, y, z));
      base.sites.precinct = { center: W(0, 0, -7), spawn: W(0, F + 0.05, -1.8), spawnYaw: pb.root.rotation.y + Math.PI, locker: { pos: W(-2.8, F, -0.8), yaw: pb.root.rotation.y + Math.PI } };
    }
    const ml = CITY.OUTER_LANDMARKS.find((l) => l.id === 'mill');   // v2.0: Waterfront Warehouse – spawn + locker outside the street door
    if (ml) {
      const c = Math.cos(ml.ry), sn = Math.sin(ml.ry), y0 = millY();
      const W = (lx, ly, lz) => new THREE.Vector3(ml.x + lx * c + lz * sn, y0 + ly, ml.z - lx * sn + lz * c);
      base.sites.waterfront = { center: W(0, 0, -8), spawn: W(-0.6, 0.06, 1.6), spawnYaw: ml.ry + Math.PI, locker: { pos: W(3.6, 0, 1.0), yaw: ml.ry + Math.PI } };
    }
    const rs = CITY.OUTER_LANDMARKS.find((l) => l.id === 'ranger');   // v2.0: Ranger Station – spawn + locker on the porch
    if (rs) {
      const c = Math.cos(rs.ry), sn = Math.sin(rs.ry), y0 = oakY();
      const W = (lx, ly, lz) => new THREE.Vector3(rs.x + lx * c + lz * sn, y0 + ly, rs.z - lx * sn + lz * c);
      base.sites.ranger = { center: W(0, 0, -5), spawn: W(-1.6, 0.46, 1.3), spawnYaw: rs.ry + Math.PI, locker: { pos: W(3.6, 0.4, 1.2), yaw: rs.ry + Math.PI } };
    }
    const fh = CITY.OUTER_LANDMARKS.find((l) => l.id === 'farmhouse');
    if (fh) {
      const c = Math.cos(fh.ry), sn = Math.sin(fh.ry), y0 = groundHeight(fh.x - sn * 4, fh.z - fh.ry * 0 - Math.cos(fh.ry) * 4);
      const W = (lx, ly, lz) => new THREE.Vector3(fh.x + lx * c + lz * sn, y0 + ly, fh.z - lx * sn + lz * c);
      base.sites.farmhouse = { center: W(0, 0, -4), spawn: W(-1.5, 0.56, 1.3), spawnYaw: fh.ry + Math.PI, locker: { pos: W(3.6, 0.5, 1.9), yaw: fh.ry + Math.PI } };
    }
  }
  base.onRelocate = (id) => {
    if (locker) {
      controller.removeColliders('locker'); controller.addColliders(locker, 'locker');
      const cr = cullRoots.find((r) => r.obj === locker); if (cr) new THREE.Box3().setFromObject(locker).getCenter(cr.center);
    }
    if (siege) {
      siege.fort = id === 'safehouse' ? fort : null;   // the window raids only make sense at the fortified safehouse
      siege.isInside = (p) => interior.isInside(HOME_BASES[id]?.building ?? id, p);   // v2.0: the base id may differ from its building's
    }
    const hp = homePoi(); if (hp) { hp.x = base.center.x; hp.z = base.center.z; hp.name = base.homeName; }
    map?.invalidate?.();
    pointFollowersHome(id);   // v2.9.7: guard posts and job stations move with the community
  };
  for (const [k, n] of [['food', 4], ['meds', 1], ['materials', 4]]) game.addResource(k, n);
  hud.setSurvivor(community.active);
  community.addEventListener('switched', (e) => hud.setSurvivor(e.detail));

  if (car && house) {
    const sleepers = [
      { pos: car.localToWorld(new THREE.Vector3(0.4, 0, -1.3)), yaw: car.rotation.y + Math.PI },
      { pos: house.localToWorld(new THREE.Vector3(-3.6, 0.56, 5.45)), yaw: HOUSE.ry + Math.PI },
      { pos: house.localToWorld(new THREE.Vector3(0.8, 0, -5.2)), yaw: HOUSE.ry + Math.PI },
    ];
    await zombies.addSleepers(sleepers);
  }
  zombies.isLit = (p) => flashlight.isLit(p);
  zombies.onKill = () => { community.addKill(); _killT.push(performance.now() / 1000); };   // v3.0.6: recent kills (a fight won → chatter)
  // v3.0.2: a bloater bursts – gore, a splat and a sickly green cloud you don't want to stand in (one cheap sphere each)
  { const cloudGeo = new THREE.SphereGeometry(1, 14, 10), cloudMat = new THREE.MeshBasicMaterial({ color: 0x8fae3a, transparent: true, opacity: 0.3, depthWrite: false, fog: true });
    zombies.onBurst = (c) => {
      const p = new THREE.Vector3(c.x, c.y + 1, c.z);
      particles?.bloodBurst(p, new THREE.Vector3(0, 1, 0), 60); particles?.splat(c.x, c.z, 2.2);
      const m = new THREE.Mesh(cloudGeo, cloudMat.clone()); m.name = 'BurstCloud_NoCol'; m.position.set(c.x, c.y + 0.9, c.z); m.scale.set(0.5, 0.35, 0.5); scene.add(m); c.mesh = m;
      const bd = Math.hypot(controller.position.x - c.x, controller.position.z - c.z); audio?.burst?.(Math.min(1, bd / 40)); if (bd < 12) hud.toast('The bloater bursts — get out of the cloud!');
    };
    zombies.onCloudGone = (c) => { if (c.mesh) { scene.remove(c.mesh); c.mesh.material.dispose(); c.mesh = null; } };
  }
  zombies.onJumpScare = (z, kind) => {
    audio.stinger(); hud.scare(); weapon.addShake(1.15);
    camera.fov -= 9; camera.updateProjectionMatrix();
    flashlight.flickerT = 0.45;
    if (kind === 'ambush') hud.toast('AMBUSH!', true);
  };
  scavenge.onCrash = (c, ambush) => {
    audio.crash();
    if (ambush) setTimeout(() => { const d = new THREE.Vector3(); camera.getWorldDirection(d); zombies.ambush(controller.position, d); }, 350);
  };
  scavenge.onLoot = (kind) => { if (kind === 'rucksack') audio.rucksack(true); };
  scavenge.onPry = () => { audio.clang?.(); weapon.addShake?.(0.08); };   // v3.0.5: prying a padlock
  weapon.onJam = () => chatter?.sayNow('jam');   // v3.0.6: your follower shouts when your gun jams
  // v3.0.7: hit markers – every damage call goes through here; only the player's own shots / swings get a marker
  feel = new FeelFX();
  { const d0 = zombies.damage.bind(zombies);
    zombies.damage = (z, amount, point, dir, head = false, byNpc = null, kind = 'bullet') => {
      const was = z?.state, r = d0(z, amount, point, dir, head, byNpc, kind);
      const m = markFor({ kind, byNpc, head, killed: was !== 'Dead' && z?.state === 'Dead' });
      if (m) { feel.hit(m); if (m === 'kill') audio.killConfirm?.(); }
      return r;
    }; }
  game.addEventListener('damaged', (e) => {   // v3.0.7: an arc toward whatever hurt you, and a flinch away from it
    const f = e.detail?.from, k = Math.min(1, (e.detail?.amount ?? 10) / 25);
    if (f && Number.isFinite(f.x)) { feel.hurt(f); controller.flinch?.(Math.sin(relAngle(f, controller.position, controller.yaw)), k); }
    else controller.flinch?.(0, k);
  });
  weapon.onSwing = () => audio.swing();
  weapon.onHitZombie = (z, head, kind) => { if (kind === 'melee') audio.meleeImpact(); audio.hitFlesh(head); };
  weapon.onHitWorld = () => audio.clang();
  base.onOpenMenu = () => openMenu();
  dayNight.addEventListener('newDay', (e) => {
    game.day = e.detail;
    const dutyLines = duty?.onDawn(e.detail) ?? [];   // v2.9.3: outpost produce first (it counts toward upkeep), then any raid
    let up = null; const u0 = (ev) => { up = ev.detail; }; base.addEventListener('upkeep', u0);
    const lines = base.onNewDay(e.detail); lines.push(...dutyLines);
    { const n = weapon.cleanAll?.(base.levels?.workshop ?? 0); if (n) lines.push(`The Workshop cleaned ${n === 1 ? 'your gun' : `${n} guns`} overnight`); }   // v3.0.5
    base.removeEventListener('upkeep', u0);
    // v2.9 Phase B1: the community's reasons for morale today (food, crowding, quirks …), then a departure at rock bottom
    if (quests) {
      const R = moraleDawn({ living: community.living, beds: community.beds(), foodShort: !!up?.foodShort, matShort: !!up?.matShort, foodLeft: game.resources.food, foodNeed: base.upkeepForecast().food, sleeping: base.levels.sleeping, cooks: community.jobPower('cook'), kitchen: base.levels.kitchen, latrine: base.levels.latrine, storage: base.levels.storage });
      for (const r of R) quests.adjustMorale(r.n, r.why);
      const sum = R.reduce((a, r) => a + r.n, 0); if (sum) lines.push(`Morale ${sum > 0 ? '+' : ''}${sum} — ${R.map((r) => r.why).join(', ')}`);
      if (quests.morale < 20 && Math.random() < 0.3) {
        const s = community.markLeft(e.detail);
        if (s) { lines.push(`${s.name} packed up and left in the night`); quests.adjustMorale(-5, `${s.name} left`); radio?.broadcast?.('Community', `“${shortName(s.name)}'s bunk is empty. Took a bag and went before dawn.”`, 7); }
      }
    }
    { const ql = quests?.onNewDay(); if (ql) lines.push(ql); }   // v1.8 morale
    // v2.9.6 (B7): the night's community events – an argument, a morale crisis, a good spell (each at most once a day)
    if (quests) for (const ev of dawnEvents(community.living, quests.morale, moraleFlags)) {
      if (ev.kind === 'argument') {
        const A = shortName(ev.a.name), Bn = shortName(ev.b.name);
        quests.adjustMorale(-3, `${A} and ${Bn} argued`); ev.a.fatigue = Math.min(60, (ev.a.fatigue ?? 0) + 5); ev.b.fatigue = Math.min(60, (ev.b.fatigue ?? 0) + 5);
        lines.push(`${A} and ${Bn} were at each other's throats last night`);
        radio?.broadcast?.('Community', `“${A} started on ${Bn} again. Nobody slept much.”`, 6);
      } else if (ev.kind === 'crisis') { moraleFlags.crisis = true; radio?.broadcast?.('Community', '“People are talking about leaving. We need a win — food, a rescue, anything.”', 7); }
      else if (ev.kind === 'thriving') { moraleFlags.thriving = true; radio?.broadcast?.('Community', '“Spirits are up. People are actually laughing again.”', 6); }
    }
    if (quests && quests.morale >= 25) moraleFlags.crisis = false;   // can warn again after a recovery
    if (quests && quests.morale < 70) moraleFlags.thriving = false;
    for (const l of [...lines].reverse()) logEvent(l);   // v2.9.7: Log tab
    hud.banner(`Day ${e.detail}`, lines);
  });
  dayNight.addEventListener('phase', (e) => {
    if (e.detail === 'Dusk') hud.toast('The light is going. Get your flashlight ready (F).');
    if (e.detail === 'Night') hud.toast('Night. They hunt by sound — and they can see your light.', true);
  });

  game.addEventListener('died', () => onSurvivorDied());
  game.addEventListener('damaged', (e) => postfx.flashHurt(Math.min(1.5, e.detail.amount / 15)));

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
    const pickup = new VehicleSystem({ scene, model: truck, camera, controller, game, hud, audio, zombies, particles, heightAt: groundHeight, base });
    pickup.placeAt(TRUCK.x, TRUCK.z, TRUCK.yaw);
    pickup.fuel = 65;
    const cops = cruisers.map(({ model, spot }) => {
      const v = new VehicleSystem({ scene, model, camera, controller, game, hud, audio, zombies, particles, heightAt: groundHeight, base, cfg: CRUISER, name: spot.name });
      v.placeAt(spot.x, spot.z, spot.yaw); v.fuel = 55 + Math.round(Math.random() * 30); v.health = 80 + Math.round(Math.random() * 20);
      return v;
    });
    // v2.1: five driveable stylized cars around the county (appended after the cruisers, so older saves keep their order)
    const styl = [];
    for (const spec of STYLIZED) {
      try {
        const { scene: sc } = await models.load(spec.model), { model, cfg } = adaptStylized(skinVehicle(sc, models), spec), spot = CITY.STYLIZED_SPOTS[spec.id];
        scene.add(model);
        const v = new VehicleSystem({ scene, model, camera, controller, game, hud, audio, zombies, particles, heightAt: groundHeight, base, cfg, name: spec.label });
        v.placeAt(spot.x, spot.z, spot.yaw); v.fuel = 35 + Math.round(Math.random() * 40); v.health = 70 + Math.round(Math.random() * 30);
        styl.push(v);
      } catch (e) { console.warn(`${spec.model} failed`, e); }
    }
    vehicle = new VehicleFleet([pickup, ...cops, ...styl], { scene });
    for (const v of vehicle.list) addCullRoot(v.root, { vehicle: v });   // v1.5.7
    for (const v of vehicle.list) v.touch = TOUCH;
    hud.vehicle = vehicle;
    vehicle.addEventListener('siren', (e) => { if (e.detail) hud.toast('SIREN ON — every zombie for blocks is coming to the car', true); else hud.toast('Siren off'); saves?.saveNow('siren'); });
    vehicle.addEventListener('enter', () => { weapon.guard?.(600); weapon.root.visible = false; controller.sprinting = false; controller.crouched = false; flashlight.on && flashlight.toggle(); hud.prompt(null); hud.progress(0); });
    vehicle.addEventListener('exit', () => {
      weapon.guard?.(600);   // v2.6: the Exit tap (and its synthetic click) never fires the gun you are holding
      weapon.root.visible = true;
      for (const sys of [base, scavenge, outpost, interior]) if (sys) sys._ePrev = true;
      saves?.saveNow('vehicle');
    });
    vehicle.addEventListener('crash', (e) => weapon.addShake(Math.min(1, e.detail / 12)));
    vehicle.addEventListener('roadkill', () => { weapon.addShake(0.45); weapon.hitStop = 0.05; community.addKill(); });
    // v2.6: one factory for every extra car (roster) – the same rigs, skins and configs as the cars above
    makeVehicle = async (kind, name) => {
      let model, cfg;
      if (kind === 'pickup') { model = (await models.load('./models/pickup_truck.glb')).scene; cfg = { ...TRUCK_CFG, sharedLights: true }; name ??= 'Pickup truck'; }
      else if (kind === 'cruiser') { model = (await models.load('./models/police_cruiser.glb')).scene; cfg = { ...CRUISER, sharedLights: true }; name ??= 'Police cruiser'; }
      else { const spec = STYLIZED.find((q) => q.id === kind); if (!spec) return null; ({ model, cfg } = adaptStylized(skinVehicle((await models.load(spec.model)).scene, models), spec)); name ??= spec.label; }
      scene.add(model);
      return new VehicleSystem({ scene, model, camera, controller, game, hud, audio, zombies, particles, heightAt: groundHeight, base, cfg, name });
    };
    const busy = weapon.busy; weapon.busy = () => busy() || vehicle.driving;
    weapon.blocked = () => vehicle.driving || paused || !controller.enabled;   // v2.6: no trigger held through a car or a menu
  }
  if (shed) {
    outpost = new OutpostSystem({ scene, model: shed, game, hud, zombies, controller, camera, base, audio, name: 'Route 9 Garage', cost: 6, isMain: true });   // v2.9.3: isMain – its staff bring in Materials
    interior.gates = { outpost: () => outpost.claimed };
    // v2.1: the five rural sheds are claimable Outposts too
    for (const { P, model } of pois?.sheds ?? []) {
      INTERIOR_SPECS[P.id] ??= { ...INTERIOR_SPECS.outpost, name: P.name };
      interior.add(P.id, model);
      const op = new OutpostSystem({ scene, model, game, hud, zombies, controller, camera, base, audio, name: P.name, cost: 5 });
      interior.gates[P.id] = () => op.claimed; ruralOutposts.push(op);
    }
    for (const op of [outpost, ...ruralOutposts]) op.safeRadius = Math.max(op.safeRadius ?? 0, MIN_CLAIMED);   // v2.5c: a claimed outpost always blocks spawns this far out
  }
  interior.gates = { ...(interior.gates ?? {}) };
  for (const id of TOWER_IDS) interior.gates[id] = () => !!elevators?.powered(id);
  saves = new SaveManager({ game, community, base, dayNight, scavenge, vehicle, outposts: outpost ? [outpost] : [], controller, hud });
  base.addEventListener('deposit', () => saves.saveNow('deposit'));
  base.addEventListener('upgraded', () => saves.saveNow('upgrade'));
  outpost?.addEventListener('claimed', () => saves.saveNow('outpost'));
  for (const op of ruralOutposts) { saves.outposts.push(op); op.addEventListener('claimed', () => saves.saveNow('outpost')); }   // v2.1 – appended, so older saves keep their order
  dayNight.addEventListener('newDay', () => saves.saveNow('dawn'));
  if (TOUCH) {
    mobile = new MobileControls({
      controller, weapon, hud, vehicle,
      onFlashlight: () => toggleLight(),
      onSiren: () => { if (vehicle?.driving && !vehicle.toggleSiren()) hud.toast('No siren in the pickup'); },
      onMenu: () => (hud.menuOpen ? closeMenu() : openMenu()),
      onMap: () => { if (map?.isOpen) map.close(); else if (map && !hud.menuOpen && !kiaOpen && !game.dead) map.open(); },
      throwables: null,
    });
    ui.overlay.querySelector('h2').textContent = 'Tap to play';
    const go = ui.overlay.querySelector('.go'); if (go) go.textContent = '— Tap anywhere —';
    const keys = ui.overlay.querySelector('.keys'); if (keys) keys.innerHTML = '<span>Left thumb</span><span>Move (push to the edge to sprint)</span><span>Right side</span><span>Drag to look</span><span>Buttons</span><span>Hit/Fire · Swap · Aim · Reload · torch · menu · Use/Search/Fast appear when you look at something</span><span>Throw</span><span>Tap: Molotov / Firecrackers · hold: switch</span><span>Crouch</span><span>Sneak · Stab = silent takedown from behind</span><span>MAP</span><span>Tactical map · tap to set a waypoint</span><span>DEV</span><span>Cheat / testing menu</span>';
  }

  // ---- Phase 5 ----------------------------------------------------------------------
  setStatus('Loading world… weather & the gas station', 0.992);
  weather = new WeatherSystem({ scene, camera, dayNight, audio, game, quality: Q });
  weather.setRoofs(interior.roofs());
  { const wpost = dayNight.post; dayNight.post = () => { wpost?.(); interior.applyLighting(dayNight, weather); applyViewFog(); }; }
  siege = new SiegeManager({ game, zombies, base, community, dayNight, hud, audio, quality: Q });
  siege.isInside = (p) => interior.isInside(base.homeId ?? 'safehouse', p);
  // ---- v1.6: base fortifications -------------------------------------------------------
  if (house) {
    fort = new FortificationSystem({ scene, house, controller, camera, game, hud, audio, interior, zombies, base, community, particles, touch: TOUCH });
    zombies.hazard = (z, dt) => fort.hazard(z, dt);
    interior.reinforceInfo = () => fort.reinforceInfo();
    interior.onReinforce = () => fort.reinforceDoor();
    siege.fort = base.homeId === 'safehouse' ? fort : null;
    fort.addEventListener('changed', () => saves?.saveNow('fort'));
  }
  // ---- v2.5c Step 2: yard walls / gate / barricades, garden plots, outpost utilities, ammo crafting -------------------
  perimeter = new PerimeterSystem({ scene, controller, zombies, heightAt: groundHeight, siege, vehicle, hud, audio });
  { const spikes = zombies.hazard; zombies.hazard = (z, dt) => Math.min(spikes ? spikes(z, dt) : 1, perimeter.hazard(z, dt)); }
  base.outposts = saves.outposts;
  for (const op of saves.outposts) { op.onMenu = (o) => openOutpost(o); op.addEventListener('upgraded', () => saves.saveNow('outpost')); }
  base.addEventListener('yard', () => { applyYard(); saves.saveNow('yard'); siege.addNoise(12, 'construction'); });
  hud.weapon = weapon; hud.siege = siege;
  weather.addEventListener('change', (e) => { if (e.detail === 'storm') hud.toast('A storm is rolling in…'); else if (e.detail === 'fog') hud.toast('Fog is coming in. They\'ll be close before you see them.'); });   // v3.0.3
  base.addEventListener('upgraded', () => siege.addNoise(18, 'construction'));
  siege.addEventListener('ended', () => saves.saveNow('siege'));
  vehicle?.addEventListener?.('trunk', () => saves?.saveNow('trunk'));   // v1.8: trunk contents are saved the moment they change
  for (const c of gasCrates) scavenge.add(c, { premium: true });
  if (gas) {
    await zombies.addSleepers([
      { pos: gas.localToWorld(new THREE.Vector3(-2.6, 0.12, 7.3)), yaw: GAS.ry },
      { pos: gas.localToWorld(new THREE.Vector3(-3.4, 0.12, -0.35)), yaw: GAS.ry },
    ]);
    await zombies.addSpecial('screamer', gas.localToWorld(new THREE.Vector3(1.2, 0, 4.5)));
  }
  const LABEL = { food: 'the shelves', materials: 'the stock', meds: 'the cabinet', mixed: 'the shelves' };
  LABEL.armory = 'the armory';
  for (const b of interior.buildings) if (b.id !== 'precinct' && !b.spec.suburb) for (const l of b.loot) scavenge.add(l.node, { bias: l.bias, label: LABEL[l.bias] });
  for (const c of indoorCrates) scavenge.add(c.obj, { premium: true });
  for (const l of interior.buildings.find((b) => b.id === 'precinct')?.loot ?? []) scavenge.add(l.node, { bias: l.bias, label: LABEL[l.bias] });
  for (const c of precinctCrates) scavenge.add(c, { premium: true });
  // v1.7: suburban kitchens / bedrooms / closets and their crates come last, so v1.6 saves keep their crate indices
  LABEL.food = 'the kitchen';
  for (const b of interior.buildings) if (b.spec.suburb) for (const l of b.loot) scavenge.add(l.node, { bias: l.bias, label: l.bias === 'food' ? 'the kitchen' : l.bias === 'meds' ? 'the nightstand' : l.bias === 'materials' ? 'the closet' : 'the drawers' });
  LABEL.food = 'the shelves';
  for (const c of suburbCrates) scavenge.add(c, { premium: true });
  // v1.7 countryside crates + the streamed outer landmarks (all saved by key, so the index list above never shifts)
  for (const c of country?.crates ?? []) scavenge.addKeyed(c.key, c.obj, c.opts);
  for (const c of roadside?.crates ?? []) scavenge.addKeyed(c.key, c.obj, c.opts);   // v3.1.1: a crate at every roadside place
  for (const c of citydetail?.crates ?? []) scavenge.addKeyed(c.key, c.obj, c.opts);   // v3.1.3: the construction site office
  for (const c of towns?.crates ?? []) scavenge.addKeyed(c.key, c.obj, c.opts);
  for (const c of districts?.crates ?? []) scavenge.addKeyed(c.key, c.obj, c.opts);   // v2.1 Stage D street crates
  for (const c of pois?.crates ?? []) scavenge.addKeyed(c.key, c.obj, c.opts);    // v2.1 countryside POI crates (by key)   // v2.0: industrial yard + strip crates (saved by key)
  // v2.2: the 35 district buildings share a sleeper budget (1–2 each, 16 in all on phones / 28 elsewhere); only every
  // third one brings a walker – the countryside and town landmarks keep their full residents
  let districtSleepers = 0; const districtSleeperCap = IS_MOBILE || !Q.extraZombies ? 16 : 28;
  const sleeperFilter = (it, list) => {
    if (!it.dist) return list;
    const want = it.dist === 'rw' || /clinic|corner/.test(it.model) ? 2 : 1, n = Math.max(0, Math.min(want, list.length, districtSleeperCap - districtSleepers));
    districtSleepers += n; return list.slice(0, n);
  };
  const walkerFilter = (it) => !it.dist || [...it.id].reduce((a, c) => a + c.charCodeAt(0), 0) % 3 === 0;
  outer = new LandmarkLoader({ scene, loader: models, interior, controller, scavenge, zombies, heightAt: groundHeight, world: weapon.world, extraZombies: Q.extraZombies,
    labels: { food: 'the pantry', meds: 'the medicine cabinet', materials: 'the tools', mixed: 'the drawers', fuel: 'the fuel cans' }, sleeperFilter, walkerFilter });
  // v2.9.9: Harlow's swap-in buildings – at most 3 full models at once on Low / phones (5 elsewhere); while one is in, its
  // instanced shell is hidden (Districts.hideSwap) so the building is never drawn twice
  outer.swapCap = Q.post === false && (Q.grass ?? Infinity) <= 1800 ? 2 : IS_MOBILE || Q.post === false ? 3 : 5;   // Ultra Low 2 · Low / phones 3 · else 5
  outer.onLoaded = (id) => { if (districts?.swap?.has(id)) districts.hideSwap(id, true); };
  outer.onUnloaded = (id) => { if (districts?.swap?.has(id)) districts.hideSwap(id, false); };
  INTERIOR_SPECS.store2 ??= { ...INTERIOR_SPECS.store, name: 'Pine Creek General' };   // v1.7: the same corner_store.glb
  INTERIOR_SPECS.mb_diner ??= { ...INTERIOR_SPECS.diner, name: 'Dockside Diner' };          // v2.0 Millbrook reuses models
  INTERIOR_SPECS.mb_store ??= { ...INTERIOR_SPECS.store, name: 'Millbrook Grocer' };
  INTERIOR_SPECS.mb_house ??= { ...INTERIOR_SPECS.house2, name: 'River House' };
  for (const L of CITY.OUTER_LANDMARKS) if (L.spec && INTERIOR_SPECS[L.spec]) { INTERIOR_SPECS[L.id] ??= { ...INTERIOR_SPECS[L.spec], name: L.name }; FURNISH_ALIAS[L.id] = L.spec; }   // v2.1 POI buildings
  INTERIOR_SPECS.freight ??= { ...INTERIOR_SPECS.mill, name: 'Freight Warehouse' };             // v2.0 Stage D
  INTERIOR_SPECS.pharmacy ??= { ...INTERIOR_SPECS.clinic, name: 'County Pharmacy' };
  INTERIOR_SPECS.stripmart ??= { ...INTERIOR_SPECS.store, name: 'Strip Mart' };
  INTERIOR_SPECS.aptA ??= { ...INTERIOR_SPECS.apartment, name: 'Commerce Apartments A' };
  INTERIOR_SPECS.aptB ??= { ...INTERIOR_SPECS.apartment, name: 'Commerce Apartments B' };
  INTERIOR_SPECS.oak_cabin1 ??= { ...INTERIOR_SPECS.suburban, suburb: false, name: 'Hillside Cabin' };   // v2.0 Oakridge
  INTERIOR_SPECS.oak_cabin2 ??= { ...INTERIOR_SPECS.suburban, suburb: false, name: 'Ridge Cabin' };
  for (const L of CITY.OUTER_LANDMARKS) outer.add(L);
  for (const id of ['store', 'clinic', 'gas', 'house2', 'apartment', ...TOWER_IDS, 'precinct', ...SUBURB_IDS]) {
    const sp = interior.spawns(id);
    if (sp.sleepers.length) await zombies.addSleepers(sp.sleepers);
    if (sp.walker && Q.extraZombies) await zombies.addSpecial('walker', sp.walker);
  }
  for (const [x, z] of CITY.riotSpots().slice(0, Q.extraZombies ? 8 : 4)) await zombies.addSpecial('riot', new THREE.Vector3(x, groundHeight(x, z), z));
  let armorTold = 0;
  zombies.onArmorHit = (z, point, dir, glance) => {
    const n = dir.clone().negate(); n.y = 0.3;
    particles.sparkBurst(point, n.normalize(), glance ? 14 : 24);
    if (glance) audio.ricochet(); else audio.clang();
    if (glance && performance.now() - armorTold > 20000) {
      armorTold = performance.now();
      hud.toast(z.cfg.boss ? 'Scrap plating — 9 mm glances off. Headshots, the shotgun or fire.' : 'Riot armour — aim for the head, swing hard, or burn it off');
    }
  };
  zombies.onArmorBreak = (z) => { if (Math.hypot(z.pos.x - controller.position.x, z.pos.z - controller.position.z) < 25) hud.toast('The riot armour gives way!'); };
  weapon.toast = (m) => hud.toast(m);
  weapon.onShot = (p, kind) => {
    if (kind === 'shotgun') audio.shotgun(); else audio.gunshot();
    if (Math.hypot(controller.position.x - base.center.x, controller.position.z - base.center.z) < 45) siege.addNoise(6, 'gunshots');
  };
  weapon.onArmShot = (d) => {   // v2.1 arsenal: class-specific report, suppressors barely carry
    audio.arsenalShot(d.cls, !!d.suppressed);
    if (!d.suppressed && Math.hypot(controller.position.x - base.center.x, controller.position.z - base.center.z) < 45) siege.addNoise(d.cls === 'minigun' ? 2 : 6, 'gunshots');
  };
  scavenge.arsenal = weapon;
  weapon.onDry = () => audio.dryFire();
  weapon.onReload = () => audio.reload();
  weapon.onSwap = (w) => { audio.weaponSwap(); flashlight?.isolateViewmodel(weapon.root); hud.toast(w === 'pistol' ? `9mm · ${weapon.mag}/${game.cheats.infAmmo ? '∞' : game.resources.ammo}` : w === 'shotgun' ? `12-gauge · ${weapon.shells} loaded` : w === 'arm' && weapon.armDef ? `${weapon.armDef.name} · ${weapon.armMags[weapon.armId] ?? 0} loaded` : 'Crowbar'); };
  weapon.onPump = () => audio.pump();
  weapon.onShellIn = () => audio.shellIn();
  game.addResource('ammo', 12);

  // ---- v2.2 cheat vehicle spawner: any driveable car ~6.5 m ahead of you, facing your way, on the ground, full tank.
  // Model clones share the cached geometry; pickups / cruisers borrow the fleet's shared headlight pair (no new lights,
  // so no shader recompiles). Soft cap of 6 – the oldest one you are not driving makes room. Never saved.
  const spawnedVehicles = [];
  const removeSpawned = (v) => {
    vehicle?.remove(v);
    const ci = cullRoots.findIndex((c) => c.vehicle === v); if (ci >= 0) cullRoots.splice(ci, 1);
    const si = spawnedVehicles.indexOf(v); if (si >= 0) spawnedVehicles.splice(si, 1);
  };
  let spawning = false;
  const spawnVehicle = async (kind) => {
    if (!vehicle) { hud.toast('Vehicles are not loaded'); return; }
    if (vehicle.driving) { hud.toast('Get out of the vehicle first'); return; }
    if (interior.enclosed) { hud.toast('Step outside first'); return; }
    if (spawning) return; spawning = true;
    try {
      while (spawnedVehicles.length >= 6) { const old = spawnedVehicles.find((v) => !v.driving); if (!old) { hud.toast('Spawn cap reached (6)'); return; } removeSpawned(old); }
      let model, cfg, name;
      if (kind === 'pickup') { model = (await models.load('./models/pickup_truck.glb')).scene; cfg = { ...TRUCK_CFG, sharedLights: true }; name = 'Pickup truck'; }
      else if (kind === 'cruiser') { model = (await models.load('./models/police_cruiser.glb')).scene; cfg = { ...CRUISER, sharedLights: true }; name = 'Police cruiser'; }
      else {
        const spec = STYLIZED.find((q) => q.id === kind); if (!spec) return;
        ({ model, cfg } = adaptStylized((await models.load(spec.model)).scene, spec)); name = spec.label;
      }
      scene.add(model);
      const v = new VehicleSystem({ scene, model, camera, controller, game, hud, audio, zombies, particles, heightAt: groundHeight, base, cfg, name });
      const yaw = controller.yaw, fx = -Math.sin(yaw), fz = -Math.cos(yaw), P = controller.position;
      v.spawned = true; v.touch = TOUCH; v.fuel = 100; v.health = 100;
      v.placeAt(P.x + fx * 6.5, P.z + fz * 6.5, yaw + Math.PI / 2);   // nose (cos yaw, −sin yaw) = your forward
      vehicle.add(v); addCullRoot(v.root, { vehicle: v }); spawnedVehicles.push(v);
      hud.toast(`${name} spawned ahead · full tank (${spawnedVehicles.length}/6)`);
    } catch (e) { console.warn('spawn failed', e); hud.toast('Could not spawn that vehicle'); }
    finally { spawning = false; }
  };
  const teleportTo = (name) => {
    if (vehicle?.driving) vehicle.exit();
    let p, yaw = controller.yaw;
    if (name === 'safehouse') { p = base.spawn.clone(); yaw = base.spawnYaw; }
    else if (name === 'start') {   // v2.2a: outside the starting safehouse's front door (BaseManager.STARTING_SAFEHOUSE_POS), even when home has moved
      const s = startingSpawn(groundHeight); p = s.pos; yaw = s.yaw; name = STARTING_SAFEHOUSE_POS.name;
    }
    else if (name === 'city' || name === 'plant') {   // v2.7: the Random world's new city (Main Street at Centre Street) / power station gate
      if (!WORLD) { hud.toast('Classic world – the new city only exists in a Random world'); return; }
      const [x, z] = name === 'city' ? [WORLD.city.x + 3, WORLD.city.z - 75 + 3] : WORLD.station.gate;
      p = new THREE.Vector3(x, 0, z); p.y = groundHeight(x, z); name = name === 'city' ? WORLD.name : 'Riverside Power Station';
    }
    else if (name === 'downtown') {   // v2.2: Main Avenue at Union Street, between the towers
      p = new THREE.Vector3(-3.5, 0, 128); p.y = groundHeight(p.x, p.z); yaw = 0; name = 'Downtown Plaza';
    }
    else if (name === 'heart:nearest') {   // v2.2
      const pos = controller.position; let best = null, bd = Infinity;
      for (const h of hearts?.markers?.() ?? []) { if (h.dead) continue; const d = Math.hypot(h.x - pos.x, h.z - pos.z); if (d < bd) { bd = d; best = h; } }
      if (!best) { hud.toast('No Plague Hearts left'); return; }
      const a = Math.atan2(pos.x - best.x, pos.z - best.z), [sx, sz] = CITY.snapWalkable(best.x + Math.sin(a) * 12, best.z + Math.cos(a) * 12);
      p = new THREE.Vector3(sx, 0, sz); p.y = groundHeight(sx, sz); yaw = Math.atan2(p.x - best.x, p.z - best.z); name = `${best.name} Plague Heart`;
    }
    else if (name === 'outpost' && shed) { p = shed.localToWorld(new THREE.Vector3(0, 0, 6.5)); yaw = -Math.PI / 2; }
    else if (name === 'gas' && gas) { p = gas.localToWorld(new THREE.Vector3(0, 0, 13)); yaw = Math.PI / 2; }
    else if (name.startsWith('enter:')) {
      let id = name.slice(6);
      if (id === 'next') { const ids = interior.buildings.map((b) => b.id); id = ids[(teleportCycle = (teleportCycle + 1) % ids.length)]; }
      const t = interior.teleportSpot(id); if (!t) return;
      p = t.pos; yaw = t.yaw; name = t.name;
    }
    else if (name === 'precinct') {
      const t = interior.teleportSpot('precinct'); if (!t) { hud.toast('The precinct is not loaded'); return; }
      p = t.pos; yaw = t.yaw; name = t.name;
    }
    else if (name === 'cruiser') {
      const cops = vehicle?.cruisers ?? []; if (!cops.length) { hud.toast('No police cruisers loaded'); return; }
      const v = cops[(cruiserCycle = (cruiserCycle + 1) % cops.length)];
      p = v.root.localToWorld(new THREE.Vector3(-0.6, 0, -2.6)); p.y = groundHeight(p.x, p.z);
      yaw = Math.atan2(-(v.pos.x - p.x), -(v.pos.z - p.z)); name = v.name;
    }
    else if (name === 'tower:next') {
      const stops = TOWER_IDS.flatMap((id) => [[id, false], [id, true]]).filter(([id]) => interior.buildings.some((b) => b.id === id));
      if (!stops.length) { hud.toast('The high-rises are not loaded'); return; }
      const [id, roof] = stops[(towerCycle = (towerCycle + 1) % stops.length)];
      const t = interior.teleportSpot(id, roof); if (!t) return;
      if (roof) elevators?.ensurePower(id);
      p = t.pos; yaw = t.yaw; name = t.name;
    }
    else if (name === 'industrial') {   // v2.0: Yard Road by the freight warehouse
      p = new THREE.Vector3(96, 0, -252); p.y = groundHeight(p.x, p.z); yaw = Math.PI / 2; name = 'Industrial Yard';
    }
    else if (name.startsWith('dist:') || name === 'docks') {   // v2.1 Stage D: the new districts
      const at = { dtw: [-136, 146, -Math.PI / 2, 'Downtown West'], med: [154, 146, Math.PI / 2, 'Medical Quarter'], eside: [100, 9, -Math.PI / 2, 'Eastside Strip'], wf: [-176, -128, Math.PI / 2, 'Westfield'],
        ng: [-150, 304, Math.PI / 2, 'Northgate'], rw: [-120, -249, Math.PI / 2, 'West Rail Yard'], park: [-150, 24, 0, 'Westfield Park'], docks: [204, -240, -Math.PI / 2, 'Rail Yard Docks'] }[name === 'docks' ? 'docks' : name.slice(5)];
      if (!at) return;
      p = new THREE.Vector3(at[0], 0, at[1]); p.y = groundHeight(p.x, p.z); yaw = at[2]; name = at[3];
    }
    else if (name.startsWith('poi:')) {   // v2.1: the countryside spots, standing on the nearest road, facing the spot
      const kind = name.slice(4), list = CITY.POIS.filter((P) => kind === 'next' || P.kind === kind); if (!list.length) return;
      poiCycle[kind] = ((poiCycle[kind] ?? -1) + 1) % list.length;
      const P = list[poiCycle[kind]];
      let best = null, bd = Infinity;
      for (const r of CITY.ROADS) for (const q of r.samples) { const d = Math.hypot(q[0] - P.x, q[1] - P.z); if (d < bd && d > 10) { bd = d; best = q; } }
      p = new THREE.Vector3(best ? best[0] : P.x + 12, 0, best ? best[1] : P.z); p.y = groundHeight(p.x, p.z);
      yaw = Math.atan2(p.x - P.x, p.z - P.z); name = P.name;
    }
    else if (name === 'oakridge') {   // v2.0: in front of the ranger station
      p = new THREE.Vector3(-322, 0, 108.6); p.y = groundHeight(p.x, p.z); yaw = Math.PI; name = 'Oakridge';
    }
    else if (name === 'millbrook') {   // v2.0: Mill Valley Road in front of the mill
      p = new THREE.Vector3(272, 0, -74); p.y = groundHeight(p.x, p.z); yaw = 0; name = 'Millbrook';
    }
    else if (name === 'town') {   // v1.7: Creek Street, Pine Creek
      p = new THREE.Vector3(-10, 0, CITY.CREEK_ST.z + 5.4); p.y = groundHeight(p.x, p.z); yaw = 0; name = 'Pine Creek';
    }
    else if (name === 'farmhouse') {   // v1.7: on the drive in front of the Ridge Farmhouse porch
      p = new THREE.Vector3(-37.5, 0, 487.5); p.y = groundHeight(p.x, p.z); yaw = Math.PI / 2; name = 'Ridge Farmhouse';
    }
    else if (name === 'suburbs') {   // v1.7: Maple Heights / Elm Park; v2.2: + Westfield and Northgate
      suburbCycle = (suburbCycle + 1) % 4;
      const [x, z, yw, nm] = [[-58, 6, Math.PI / 2, 'Maple Heights'], [70, -132, -Math.PI / 2, 'Elm Park'], [-176, -128, Math.PI / 2, 'Westfield'], [-150, 304, Math.PI / 2, 'Northgate']][suburbCycle];
      p = new THREE.Vector3(x, groundHeight(x, z), z); yaw = yw; name = nm;
    }
    else if (name === 'boss') {   // v1.6
      const z = bosses?.nextAlive(); if (!z) { hud.toast('No Juggernauts left'); return; }
      const a = Math.atan2(controller.position.x - z.pos.x, controller.position.z - z.pos.z);
      const [sx, sz] = CITY.snapWalkable(z.pos.x + Math.sin(a) * 12, z.pos.z + Math.cos(a) * 12);
      p = new THREE.Vector3(sx, 0, sz); p.y = groundHeight(sx, sz);
      yaw = Math.atan2(p.x - z.pos.x, p.z - z.pos.z); name = 'Juggernaut';
    }
    else if (name === 'heart') {
      const h = hearts?.nextAlive(); if (!h) { hud.toast('No Plague Hearts left'); return; }
      const a = Math.atan2(controller.position.x - h.pos.x, controller.position.z - h.pos.z);
      p = new THREE.Vector3(h.pos.x + Math.sin(a) * 10, 0, h.pos.z + Math.cos(a) * 10);
      p.y = groundHeight(p.x, p.z); yaw = Math.atan2(p.x - h.pos.x, p.z - h.pos.z);
      name = `${h.name} Plague Heart`;
    }
    if (!p) return;
    elevators?.release();
    controller.position.set(p.x, Math.max(groundHeight(p.x, p.z), p.y), p.z);
    controller.velocity.set(0, 0, 0); controller.yaw = yaw; controller.pitch = 0;
    controller._eyeY = controller.position.y + controller.eyeHeight;
    hud.prompt(null);   // v2.6.2.1: no pre-teleport prompt lingers
    if (gridVis) gridVis.dirty = true;   // v2.8: porch lights / windows re-picked for the new spot on the next frame
    hud.toast(`Teleported: ${name}`);
  };
  const cheatSt = {}, mapSt = {}, tradeSt = {};
  let teleportCycle = -1, towerCycle = -1, cruiserCycle = -1, suburbCycle = -1;
  const poiCycle = {};   // v2.1
  cheats = new CheatMenu({
    game, controller, touch: TOUCH,
    actions: {
      time: (n) => { dayNight.hour = { day: 12, dusk: 19.4, night: 23 }[n]; dayNight.skip(0); env.refreshStreetlights?.(camera); cityLamps?.update(0, true); reflections?.update(0, { sky, dayNight, weather, force: true }); hud.toast(`Time → ${dayNight.clock}`); },
      weather: (n) => { weather.set(n, true); hud.toast(`Weather → ${weather.label}`); },
      addAll: () => { for (const k of Object.keys(game.resources)) game.addResource(k, 10); },
      // v2.9.6: Phase B test tools (Cheat menu → Community tests)
      bRecruit: () => { closeCheatsForCard(); flareRecruit(); },
      bInjure: () => { const s = community.active; s.injured = true; s.injT = 0; hud.toast(`${s.name}: injured (test)`); },
      bInfect: () => { const s = community.active; s.inf = 99; risk?.onHit(s, 1, { type: 'sprinter', cfg: {} }); hud.toast(`${s.name}: infection ${Math.round(s.inf)} % (test)`); },
      bSkip: () => { dayNight.skip(6); hud.toast('Time → +6 h (builds, runs, infection clocks move on)'); },
      bRaid: () => { const r = duty?.testRaid(); hud.toast(r ?? 'No staffed outpost to raid — station someone first'); },
      bSample: () => { risk?.onHeartDestroyed(); },
      bFinish: () => { if (base.build) base._finishBuild(); else hud.toast('Nothing is being built'); },
      cHerd: () => { const h = herds?.callNear(controller.position); hud.toast(h ? `A herd of ${h.alive} is 110 m away, coming your way` : 'No herd left'); },   // v3.0.1   // v2.9.7: done at once, even with the menu open (the game clock is paused)
      refuel: () => { if (vehicle) { for (const v of vehicle.list ?? [vehicle]) v.fuel = 100; hud.toast('Every vehicle refuelled'); } },
      fixGuns: () => { weapon.wear = {}; weapon.jammed = null; weapon.clearT = 0; hud.toast('Every gun cleaned — 100%'); },   // v3.0.5
      killNearby: () => hud.toast(`Killed ${zombies.killNearby(controller.position, 40)} zombies`),
      siege: () => { if (!siege.warn('noise')) hud.toast('A siege is already under way'); },
      quest: () => { const r = quests?.offerByRadio(); hud.toast(r ? 'Radio: a survivor needs a favour' : quests?.active ? 'A personal quest is already active' : 'Nobody is resting at base to ask'); },
      worldEvent: async () => {   // v2.6
        if (!worldEvents) return;
        if (worldEvents.active) { hud.toast(`A ${worldEvents.active.kind} event is already running`); return; }
        const order = ['ambush', 'flare', 'horde', 'drop'], k = order[(worldEvents.S.n ?? 0) % 4];
        const e = await worldEvents.start(k); hud.toast(e ? `World event: ${k}` : `No room for a ${k} here – try somewhere else`);
      },
      radio: async () => { const kind = await radio.trigger(); hud.toast(kind === 'trader' ? 'Radio: a trader is on the air' : 'Radio: distress call'); },
      teleport: teleportTo,
      // v2.2 test kit
      add500: () => { for (const k of ['materials', 'fuel', 'ammo', 'meds']) game.addResource(k, 500); hud.toast('+500 Materials · Fuel · Ammo · Meds'); },
      dayNight: () => { const night = dayNight.hour >= 19.5 || dayNight.hour < 5.5; dayNight.hour = night ? 12 : 23; dayNight.skip(0); env.refreshStreetlights?.(camera); cityLamps?.update(0, true); reflections?.update(0, { sky, dayNight, weather, force: true }); hud.toast(night ? 'Time → day' : 'Time → night'); },
      spawnVehicle: (kind) => spawnVehicle(kind),
      clearVehicles: () => { const n = spawnedVehicles.length; while (spawnedVehicles.length) removeSpawned(spawnedVehicles[0]); hud.toast(n ? `Removed ${n} spawned vehicle${n === 1 ? '' : 's'}` : 'No spawned vehicles'); },
      unlockArsenal: () => { const n = weapon.unlockAll(); game.addResource('ammo', 600); hud.toast(n ? `All 29 weapons unlocked (+600 Ammo) — 4 / Q to cycle` : 'You already have every weapon'); saves?.saveNow('arsenal'); },   // v2.1
      giveGear: () => {
        game.addItem('shotgun', 1); game.addItem('molotov', 5); game.addItem('firecracker', 5); game.addItem('toolkit', 2);
        game.addResource('ammo', 30); weapon.shells = weapon.shellSize;
        hud.toast('Shotgun, 5 Molotovs, 5 Firecrackers, 2 Toolkits, +30 Ammo');
      },
      maxFort: () => { if (!fort) { hud.toast('The safehouse is not loaded'); return; } fort.maxAll(); hud.toast('Fortifications maxed: armoured door, steel shutters, metal spikes, watchtower'); },
      repairTruck: () => { if (vehicle) { for (const v of vehicle.list ?? [vehicle]) v.repair(true); hud.toast('Every vehicle repaired to 100%'); } },
    },
    onOpen: () => overlayOpen(cheatSt),
    onClose: () => overlayClose(cheatSt),
    // v2.6.2.1: F9 / ` / DEV never stack the dev menu over another open menu (the click-to-play #overlay is fine)
    canOpen: () => !(hud?.menuOpen || kiaOpen || map?.isOpen || radio?.isTrading || contracts?.isOpen || hearts?.isVictoryOpen || settings?.isOpen || document.getElementById('p8guide')),
  });

  // ---- Phase 6 ----------------------------------------------------------------------
  setStatus('Loading world… your people', 0.993);
  followers = new FollowerSystem({ scene, loader: models, community, zombies, controller, camera, game, hud, audio, particles, base, vehicle, house, dayNight, heightAt: groundHeight });   // v2.9.7 heightAt (stations at a moved home)
  scavenge.altCarrier = followers.carrier;
  followers.tower = fort;   // v1.6: watchtower post
  if (elevators) elevators.followers = followers;
  followers.addEventListener('changed', () => saves.saveNow('follower'));
  followers.addEventListener('shot', (e) => { if (Math.hypot(e.detail.x - base.center.x, e.detail.z - base.center.z) < 45) siege.addNoise(2, 'gunshots'); });
  vehicle?.addEventListener('enter', () => followers.onVehicleEnter());
  vehicle?.addEventListener('exit', () => followers.onVehicleExit());
  const V = (x, y, z) => new THREE.Vector3(x, y, z);
  const mapPois = [{ name: base.homeName, kind: 'home', x: base.center.x, z: base.center.z }, { name: 'Depot', kind: 'outpost', x: OUTPOST.x, z: OUTPOST.z }, { name: 'Gas Station', kind: 'gas', x: GAS.x, z: GAS.z }];
  for (const sh of interior.mapShapes()) if (!sh.home && sh.id !== 'gas' && sh.id !== 'outpost') {
    const cx = sh.inner.reduce((a, q) => a + q[0], 0) / 4, cz = sh.inner.reduce((a, q) => a + q[1], 0) / 4;
    mapPois.push({ name: sh.name, kind: TOWER_IDS.includes(sh.id) ? 'tower' : sh.id === 'precinct' ? 'precinct' : SUBURB_IDS.includes(sh.id) ? 'house' : 'enter', x: cx, z: cz });
  }
  // v1.7 countryside: the farm (streamed – markers stay), the lookout, the fields, the woods
  for (const L of CITY.OUTER_LANDMARKS) mapPois.push({ gen: L.dist === 'nc' || undefined, name: L.name, kind: L.dist && /suburban|house_2/.test(L.model) ? 'house' : 'enter', x: L.x + Math.sin(L.ry) * 4, z: L.z + Math.cos(L.ry) * 4 });
  for (const P of ROADSIDE?.places ?? []) if (P.type !== 'farm' && (!P.trace || P.type === 'camp')) mapPois.push({ name: P.name, kind: 'area', x: P.x, z: P.z });
  for (const P of CITYDETAIL?.places ?? []) if (P.name) mapPois.push({ name: P.name, kind: 'area', x: P.x, z: P.z });   // v3.1.3: the park, plaza, construction sites   // (crashes / roadblocks / poles: no pin – you find them)   // v3.1.1: the church, trailer park, junkyard, rest stop (the farms' buildings are pinned above)
  // v2.1 Stage D: district names; v2.1: the countryside points of interest (rural sheds are bases once claimed)
  for (const D of CITY.CITY_DISTRICTS) mapPois.push({ name: D.name, kind: 'area', x: (D.x0 + D.x1) / 2, z: D.id === 'park' ? 30 : (D.z0 + D.z1) / 2 });
  mapPois.push({ name: CITY.QUAY.name, kind: 'area', x: 206, z: -226 });
  for (const P of CITY.POIS) if (P.kind === 'roadblock' || P.kind === 'shed') mapPois.push({ name: P.name, kind: P.kind, x: P.x, z: P.z, ref: ruralOutposts.find((o) => o.name === P.name) ?? null });
  mapPois.push({ name: CITY.INDUSTRIAL.name, kind: 'area', x: 60, z: -280 }, { name: CITY.COMMERCIAL.name, kind: 'area', x: 186, z: 36 });   // v2.0 Stage D
  mapPois.push({ name: CITY.OAKRIDGE.name, kind: 'area', x: -330, z: 90, tier: 1 }, { name: 'Log Yard', kind: 'area', x: -376, z: 84 }, { name: 'Oakridge Plague Heart', kind: 'area', x: -300, z: 182 });   // v2.0
  mapPois.push({ name: CITY.MILLBROOK.name, kind: 'area', x: 300, z: -100, tier: 1 }, { name: 'Millbrook Pier', kind: 'area', x: 232, z: -78 }, { name: 'Millbrook Plague Heart', kind: 'area', x: 322, z: -106 });   // v2.0
  mapPois.push({ name: CITY.PINE_CREEK.name, kind: 'area', x: -46, z: 700, tier: 1 }, { name: 'Pine Creek Plague Heart', kind: 'area', x: -30, z: 760 });
  mapPois.push({ name: CITY.LOOKOUT.name, kind: 'area', x: CITY.LOOKOUT.x + 6, z: CITY.LOOKOUT.z }, { name: 'The Deep Woods', kind: 'area', x: -100, z: 580 }, { name: 'Route 9 North', kind: 'area', x: -24, z: 268 });
  for (const f of CITY.FIELDS) mapPois.push({ name: f.name, kind: 'area', x: (f.x0 + f.x1) / 2, z: (f.z0 + f.z1) / 2 });
  // v1.7 neighbourhood labels
  mapPois.push({ name: CITY.WEST_SUBURB.name, kind: 'area', x: -88, z: 30 }, { name: CITY.EAST_SUBURB.name, kind: 'area', x: 88, z: -100 });
  for (const b of bandLabels()) mapPois.push({ name: b.name, kind: 'area', tier: 'band', x: b.x, z: b.z });   // v2.5: world-view band names
  // v2.8: a Random world – no pins or area names left over in the cleared old downtown (the gas station, the districts,
  // the suburbs); home, outposts, sheds, roadblocks and the world-view band names stay
  if (WORLD) { const keepK = new Set(['home', 'outpost', 'shed', 'roadblock']); for (let i = mapPois.length - 1; i >= 0; i--) { const q = mapPois[i]; if (q.gen) continue; if ((q.tier === 'band' ? CITY.inOldDowntown(q.x, q.z, 30) : !keepK.has(q.kind) && CITY.inOldDowntown(q.x, q.z, 2))) mapPois.splice(i, 1); else if (q.kind === 'outpost' && q.name === 'Depot' && CITY.inOldDowntown(q.x, q.z, 2)) q.name = 'Route 9 Garage'; } }   // v2.9.8: “Old Town Core” label gone; the garage outpost still stands, so its pin stays – under its own name
  map = new MapSystem({ base, oldCity: !WORLD,   // v2.7: a Random world's map has no old downtown   // v2.2a: home icon follows BaseManager
    scene, camera, controller, hud, zombies, scavenge, vehicle, followers, outposts: [outpost, ...ruralOutposts].filter(Boolean), pois: mapPois, heightAt: groundHeight, touch: TOUCH, city: CITY,
    enterables: interior.mapShapes(),
    canOpen: () => !!community && controller.enabled && !hud.menuOpen && !kiaOpen && !cheats?.isOpen && !radio?.isTrading && !contracts?.isOpen && !game.dead && !hud.recruitBusy,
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
  { const bc = radio.broadcast.bind(radio); radio.broadcast = (who, text, sec) => { logEvent(`${who}: ${text}`); return bc(who, text, sec); }; }   // v2.9.7: radio lines go in the Log tab
  // ---- v1.8: survivor personal quests + morale --------------------------------------------
  quests = new QuestSystem({ scene, loader: models, zombies, scavenge, community, game, base, hud, audio, map, controller, heightAt: groundHeight,
    addColliders: (o, tag) => controller.addColliders(o, tag), removeColliders: (tag) => controller.removeColliders(tag) });
  radio.questHook = quests;
  { const k0 = zombies.onKill; zombies.onKill = (z) => { k0?.(z); quests.onKill(z); }; }
  scavenge.onSearched = (c) => quests.onSearched(c);
  quests.addEventListener('changed', () => saves?.saveNow('quest'));
  siege.addEventListener('ended', (e) => quests.siegeResult(!!e.detail?.won));
  radio.addEventListener('changed', () => saves.saveNow('radio'));
  community.addEventListener('recruited', () => saves.saveNow('recruit'));
  try { const w = await models.load('./models/survivor.glb'); models.dispose(w); } catch { /* actors report a missing model themselves */ }

  // ---- Phase 7 ----------------------------------------------------------------------
  setStatus('Loading world… something is growing in the valley', 0.995);
  throwables = new ThrowableSystem({ scene, camera, controller, game, zombies, particles, audio, hud, heightAt: groundHeight,
    isBusy: () => weapon.busy() || !!vehicle?.driving || paused,
    lowFx: Q.post === false });   // v2.6.2.1: Low / Ultra Low – dimmer, fewer Molotov flames (gameplay unchanged)
  throwables.onBurn = () => weapon.addShake(0.15);
  hud.throwables = throwables; if (mobile) mobile.throwables = throwables;
  map.throwables = throwables;
  const heartSt = {};
  hearts = new PlagueHeartSystem({
    scene, loader: models, zombies, game, hud, audio, controller, particles, community, dayNight,
    spots: HEARTS.map((h) => ({ ...h, pos: new THREE.Vector3(h.x, groundHeight(h.x, h.z), h.z), yaw: Math.random() * 6.28 })),
    doors: () => interior.mapShapes().map((b) => b.door).filter(Boolean),   // v2.6: socketHeart keeps doorways clear
    safeBases: SAFE_BASES,   // v2.5c: waves never land inside SAFE.wave of a claimable base
    onOpen: () => overlayOpen(heartSt), onClose: () => overlayClose(heartSt),
    onNewGame: () => { SaveSystem.clear(); location.reload(); },
  });
  await hearts.init();
  // v2.6: bullets, pellets and crowbars hit vehicles too (on foot). The hearts' hook is widened into a composite: hearts
  // first, then any vehicle within 90 m (meshes cached per vehicle, refreshed when the fleet changes). ~6 % of a hit's
  // damage dents the body – a sedan soaks up 30–40 rifle rounds before it is wrecked.
  weapon.extraTargets = makeHitTargets({ hearts, vehicles: () => vehicle?.list ?? [], player: () => controller.position, particles });
  throwables.hearts = hearts; map.hearts = hearts;
  hearts.addEventListener('destroyed', () => { risk?.onHeartDestroyed(); saves.saveNow('heart'); });   // v2.9.5: a sample for a Plague Cure
  // ---- v1.6: the Juggernauts --------------------------------------------------------------
  setStatus('Loading world… something heavy is walking downtown', 0.996);
  bosses = new BossSystem({ scene, loader: models, zombies, game, hud, audio, controller, camera, weapon, heightAt: groundHeight });
  if (WORLD) relocateBosses();   // v2.9.8
  await bosses.init(2);
  // v3.0.1: herds – a few big groups wandering the county; real zombies only while you are close (HerdSystem)
  try {
    const tier = Q.post === false && (Q.grass ?? Infinity) <= 1800 ? 'ultra' : IS_MOBILE || Q.post === false ? 'low' : 'high';
    herds = await new HerdSystem({ zombies, controller, heightAt: groundHeight, bounds: { x0: CITY.COUNTY.x0 + 30, x1: CITY.COUNTY.x1 - 30, z0: CITY.COUNTY.z0 + 30, z1: CITY.COUNTY.z1 - 30 }, tier,
      home: () => base.center, night: () => 1 - (env.lightLevel ?? 1),
      onSpotted: (h) => { const c = ['N', 'NE', 'E', 'SE', 'S', 'SW', 'W', 'NW'][Math.round(((h.dir * 180 / Math.PI + 360) % 360) / 45) % 8]; hud.toast(`A herd — about ${h.alive} of them — moving ${c}. It's on your map.`); audio?.stinger?.(); } }).build();
    map.herds = herds;
  } catch (err) { console.warn('herds unavailable', err); }
  map.bosses = bosses;
  map.setLorePins(LORE_PINS);   // v2.5: County Grid Sector 7 and later – the Lore toggle shows once there are pins
  bosses.addEventListener('changed', () => saves.saveNow('boss'));
  weapon.onTakedown = () => { audio.takedown?.(); hud.toast('Silent takedown'); };
  hearts.addEventListener('victory', () => saves.saveNow('victory'));
  base.addEventListener('crafted', () => saves.saveNow('craft'));
  vehicle?.addEventListener('repaired', () => saves.saveNow('repair'));
  game.addEventListener('inventory', (e) => { if (e.detail?.type === 'shotgun' && e.detail.n > 0) saves.saveNow('shotgun'); });
  { const l0 = scavenge.onLoot; scavenge.onLoot = (k) => { l0?.(k); if (k === 'arsenal') saves.saveNow('arsenal'); }; }   // v2.1: a new gun is saved at once

  // ---- Phase 8: pause & settings ---------------------------------------------------------
  const pauseSt = {};
  settings = new SettingsMenu({
    audio, controller, weapon, mobile, touch: TOUCH, quality: qName, dayNight,   // v2.6: the day / night speed slider
    canOpen: () => !!community && !kiaOpen && !game.dead && !hud.menuOpen && !cheats?.isOpen && !map?.isOpen && !radio?.isTrading && !contracts?.isOpen && !hearts?.isVictoryOpen && !hud.recruitBusy,   // v2.9.8: never over (or right after) the recruit card
    canSave: () => !game.dead && !kiaOpen,
    onOpen: () => { pauseSt.paused = !paused; paused = true; hud.prompt(null); hud.progress(0); if (TOUCH) controller.releaseLock(); else if (controller.enabled) controller.releaseLock(); },
    onClose: () => {
      if (pauseSt.paused) paused = false; pauseSt.paused = false;
      controller.requestLock();
      setTimeout(() => { if (!controller.enabled && !settings.isOpen) { ui.overlay.classList.remove('hidden'); } }, 350);
    },
    onSaveQuit: () => { saves.saveNow('quit'); setTimeout(() => location.reload(), 150); },
  });
  if (mobile) mobile.onPause = () => (settings.isOpen ? settings.close() : settings.open());
  settings.onRenderDistance = (v) => setRenderDistance(v);   // v1.5.7: the pause-menu slider applies live
  document.addEventListener('visibilitychange', () => {
    if (document.hidden) { audio.setHidden(true); if (!settings.isOpen) settings.open(); saves?.saveNow('background'); }
    else { audio.setHidden(false, { stayPaused: settings.isOpen }); clock.getDelta(); }
  });

  saves.weapon = weapon; saves.weather = weather; saves.siege = siege;
  saves.followers = followers; saves.map = map; saves.radio = radio;
  saves.hearts = hearts;
  saves.interior = interior;
  saves.elevators = elevators;
  saves.fort = fort; saves.bosses = bosses;   // v1.6
  saves.quests = quests;                      // v1.8
  // ---- v2.4: NPC contracts + Quest Boards + gun tiers ---------------------------------------------------------------
  {
    const anchors = {};
    for (const [id, E] of Object.entries(CITY.ENTERABLE)) if (!WORLD || interior.buildings.some((b) => b.id === id)) anchors[id] = { x: E.x, z: E.z, ry: E.ry, name: E.name };   // v2.7: never a removed downtown building
    for (const L of CITY.OUTER_LANDMARKS) anchors[L.id] = { x: L.x, z: L.z, ry: L.ry, name: L.name };
    anchors.outpost = { x: OUTPOST.x, z: OUTPOST.z, ry: OUTPOST.ry, name: 'Route 9 Garage' };
    anchors.gas = { x: GAS.x, z: GAS.z, ry: GAS.ry, name: 'the Gas Station' };
    // v2.9.7: a Random world cleared the old downtown – contacts and jobs that lived there move to the new city's
    // matching building (Sgt. Boone never spawned; Gas Station jobs pointed at an empty lot). Anchor = the front edge.
    if (WORLD) {
      const front = (id) => { const S = HERO_SITES[id]; if (!S?.rect) return null; const w = heroToWorld(S, 0, S.rect.z1 + 0.5); return { x: w.x, z: w.z, ry: S.ry, name: S.name }; };
      for (const [old, now] of [['precinct', 'police'], ['pharmacy', 'hospital'], ['aptA', 'apartments']]) if (!anchors[old] || CITY.inOldDowntown(anchors[old].x, anchors[old].z, 2)) { const a = front(now); if (a) anchors[old] = a; }   // v2.9.8: also when still pointing into the cleared ground
      // v3.0.8b: Gas Station jobs go to the city's own station (Harlow Fuel – a generated 'nc' gas_station lot), else the
      // nearest highway station; with neither they're hidden (no anchor → ContractSystem offers no gas fetch / fuse job).
      // (The v2.9.7 filter looked for l.kind === 'gas', which no landmark has – so the jobs never moved.)
      const C = WORLD.city ?? { x: 0, z: 0 }, isGas = (l) => l.model === 'gas_station' || l.spec === 'gas' || l.kind === 'gas';
      const gas = CITY.OUTER_LANDMARKS.filter(isGas).sort((a, b) => (b.dist === 'nc') - (a.dist === 'nc') || Math.hypot(a.x - C.x, a.z - C.z) - Math.hypot(b.x - C.x, b.z - C.z))[0];
      if (gas) anchors.gas = { x: gas.x, z: gas.z, ry: gas.ry, name: gas.name };   // the building's origin, like the Classic GAS anchor (the fetch crate / fuse spots are offsets from it)
      else delete anchors.gas;
    }
    const conSt = {};
    contracts = new ContractSystem({ scene, loader: models, zombies, scavenge, community, game, base, hud, audio, map, controller, camera, weapon, interior,
      hearts, bosses, quests, outposts: [outpost, ...ruralOutposts].filter(Boolean), anchors, heightAt: groundHeight, touch: TOUCH,
      anchorName: (id) => anchors[id]?.name ?? '',
      addColliders: (o, tag) => controller.addColliders(o, tag), removeColliders: (tag) => controller.removeColliders(tag),
      onOpen: () => { overlayOpen(conSt); hud.prompt(null); }, onClose: () => overlayClose(conSt) });
    weapon.lootAllow = (opts) => contracts.lootAllow(opts);   // crates / armouries roll only unlocked tiers (+1 at armouries)
    map.contracts = contracts;
    { const k0 = zombies.onKill; zombies.onKill = (z) => { k0?.(z); contracts.onKill(z); }; }
    { const s0 = scavenge.onSearched; scavenge.onSearched = (c) => { s0?.(c); contracts.onSearched(c); }; }
    contracts.addEventListener('changed', () => saves?.saveNow('contract'));
    // ---- v2.9 Phase B1: skills grow from what each survivor does; beds set the community size; morale has reasons ------
    community.bedsFn = () => base.beds() + (duty?.extraBeds() ?? 0);   // v2.9.3: + outpost beds for the people stationed there
    { const k1 = zombies.onKill; zombies.onKill = (z) => {
        k1?.(z);
        if (z.killBy) { const s = community.survivors.find((q) => q.id === z.killBy.sid); if (s) community.gainXP(s, 's', 1); }   // a guard / follower's shot
        else if (z.killKind === 'melee' || z.killKind === 'heavy') community.gainXP(community.active, 'f', 1);
        else if (z.killKind === 'bullet' || z.killKind === 'buckshot') community.gainXP(community.active, 's', 1);
      }; }
    { const s1 = scavenge.onSearched; scavenge.onSearched = (c) => { s1?.(c); community.gainXP(community.active, 'w', 1); }; }
    community.addEventListener('skillup', (e) => { const { s, name, stars } = e.detail; hud.toast(`${shortName(s.name)} · ${name} ${'★'.repeat(stars)}${'☆'.repeat(Math.max(0, 7 - stars))}`); saves?.saveNow('skill'); });
    community.addEventListener('kia', (e) => quests?.adjustMorale(-15, `${e.detail.name} died`));
    community.addEventListener('recruited', (e) => quests?.adjustMorale(5, `${e.detail.name} joined`));
    followers.aimOf = (sid) => community.aimOf(community.survivors.find((q) => q.id === sid));
    followers.retreatAt = (s) => skillMods(s).retreat;
    saves.cmSerialize = () => serializeCM(community.survivors, community.playerCap, community.offered);
    saves.cmRestore = (d) => { community.playerCap = restoreCM(community.survivors, d); community.offered = offeredFrom(d); };
    // ---- v2.9.1 Phase B2: recruiting – the recruit card for radio calls, holdouts and flares; specialists' small perks ---
    followers.rangeOf = (s) => (s.trait === 'Lookout' ? 6 : 0);
    radio.rateMul = () => { const L = base.levels.radio ?? 0; return 1 + 0.25 * Math.min(2 + L, community.jobPower('radio') * (1 + 0.5 * L)); };   // v2.9.2: the Radio operator job · v2.9.4: × the Radio Room
    radio.distressBias = () => 0.1 * (base.levels.radio ?? 0);
    base.clock = () => dayNight.day * 24 + dayNight.hour;   // v2.9.4: builds + scrap run on in-game hours
    base.addEventListener('building', () => saves?.saveNow('build'));
    base.addEventListener('scrapped', (e) => { hud.toast(`Scrap broken down: +${e.detail.get} Materials`); saves?.saveNow('scrap'); });
    base.addEventListener('upgraded', (e) => { hud.toast(`${FACILITIES[e.detail.id].name} level ${e.detail.level} is finished`); radio?.broadcast?.('Community', `“${FACILITIES[e.detail.id].name}'s done. Come and see.”`, 5); });   // v2.9.6: on the radio too
    followers.gardenSpot = () => farmYards?._plot ?? null;   // v2.9.2: where the Gardener job works
    base.vehicles = () => vehicle?.list ?? [];             // v2.9.2: the Mechanic job fixes cars parked at home
    community.addEventListener('jobs', () => saves?.saveNow('jobs'));
    radio.onOffer = (person, source, done) => offerRecruit(person, radio.ev?.site?.holdout ? 'holdout' : source, done);
    radio.holdouts = () => {   // someone holed up in a house / city building 120–420 m away (not home, not an outpost or a tower)
      const p = controller.position, out = [];
      for (const b of interior.buildings) {
        const d0 = b.door; if (!d0 || b.spec.home || b.id === 'outpost' || interior.gates?.[b.id] || !b.root.parent || !b.spec.inner) continue;
        const dist = Math.hypot(b.root.position.x - p.x, b.root.position.z - p.z); if (dist < 120 || dist > 420) continue;
        const r = b.spec.inner, nm = /^\d/.test(b.name) ? b.name : `the ${b.name}`;
        out.push({ holdout: true, name: nm, survivor: b.root.localToWorld(new THREE.Vector3((r.x0 + r.x1) / 2, (b.floors?.[0] ?? 0) + 0.05, (r.z0 + r.z1) / 2)),
          pack: b.root.localToWorld(new THREE.Vector3(d0.c.x + d0.n.x * 4, 0, d0.c.z + d0.n.z * 4)), yaw: 0 });
      }
      return [...out, ...(heroes?.holdoutSites?.(p.x, p.z, 120, 420) ?? [])];
    };
    community.addEventListener('left', () => saves?.saveNow('left'));
    // ---- v2.9.3 Phase B4: outposts you staff – slots, produce, safe zone, beds, raids (not sieges) ------------------------
    duty = new OutpostDuty({ community, outposts: () => [outpost, ...ruralOutposts], zombies, game, hud, radio, quests, controller, heightAt: groundHeight });
    followers.outpostSpot = (s) => duty.spotOf(s);
    followers.outpostOf = (s) => duty.list()[s.post];
    duty.addEventListener('changed', () => saves?.saveNow('outpost'));
    for (const op of [outpost, ...ruralOutposts]) op?.addEventListener('lost', () => { duty.sync(); saves?.saveNow('outpost'); });
    community.addEventListener('switched', (e) => { if (e.detail?.job === 'outpost') duty.recall(e.detail); else duty.sync(); });   // playing someone takes them off their post
    // ---- v2.9.5 Phase B6: injuries, infection + cures, scavenging runs, Heat from forced entry ------------------------------
    risk = new RiskSystem({ community, game, base, hud, radio, quests, zombies, controller, interior, siege, clock: () => dayNight.day * 24 + dayNight.hour, day: () => dayNight.day, onTurn: (s) => onTurned(s) });
    game.addEventListener('damaged', (e) => { const z = zombies.lastAttacker && performance.now() - (zombies.lastAttackT ?? 0) < 250 ? zombies.lastAttacker : null; risk.onHit(community.active, e.detail.amount, z); });
    followers.onSurvivorHit = (s, amount, z) => risk.onHit(s, amount, z);
    game.addEventListener('noise', (e) => { const n = risk.heatFromNoise(e.detail.source, !!interior.enclosed); if (n) risk.addHeat(n, e.detail.position ?? controller.position); });
    risk.addEventListener('changed', () => saves?.saveNow('risk'));

    saves.genVersion = GEN_VERSION;
    // v2.5f Step 4: the seven Dead Harvest weapon side quests, on every Quest Board ("Side jobs")
    // v2.9.8: Random worlds – the two side jobs set in the cleared downtown (County Pharmacy, Meridian Medical Plaza) move
    // to the new city's St. Mercy Hospital front (one job at a time, so they can share it); with no hospital they are hidden
    if (WORLD) {
      const H = HERO_SITES.hospital, at = (lx, dz) => { const w = heroToWorld(H, lx, H.rect.z1 + dz); return { x: Math.round(w.x * 10) / 10, z: Math.round(w.z * 10) / 10 }; };
      for (let i = DR_SQ_DEFS.length - 1; i >= 0; i--) {
        const q = DR_SQ_DEFS[i], p0 = q.spot ?? q.clue; if (!p0 || !CITY.inOldDowntown(p0.x, p0.z, 2)) continue;
        if (!H?.rect) { DR_SQ_DEFS.splice(i, 1); continue; }
        if (q.type === 'search') Object.assign(q, { clue: at(-6, 2.5), gun: at(-2.5, 1.2), landmark: `${H.name} ambulance bay`, where: WORLD.name });
        else Object.assign(q, { spot: at(4, 4), gun: at(7.5, 1.2), landmark: `${H.name} front lot`, where: WORLD.name, hook: q.hook.replace('Meridian Medical Plaza', H.name) });
      }
    }
    sideQuests = new SideQuestSystem({ scene, zombies, weapon, game, hud, map, controller, heightAt: groundHeight, audio, contracts });
    contracts.sideQuests = sideQuests; saves.sideQuests = sideQuests;
    { const k0 = zombies.onKill; zombies.onKill = (z) => { k0?.(z); sideQuests.onKill(z); }; }
    sideQuests.addEventListener('changed', () => saves?.saveNow('sidequest'));
    dayNight.addEventListener('newDay', () => contracts.onNewDay());
    saves.contracts = contracts;
    // a Quest Board at every claimable base: each home site (beside its supply locker) and every outpost shed
    // v2.5c: the starting safehouse's board stands OUT IN THE YARD beside the new-game spawn (it was beside the supply
    // locker indoors, where the wider v2.5b board often found no free spot); every other home tries its locker first and
    // falls back to the yard in front of the building
    const yard = (A) => () => (A ? { x: A.x, y: groundHeight(A.x, A.z), z: A.z, yaw: A.ry } : null);
    const front = { safehouse: HOUSE, precinct: CITY.ENTERABLE.precinct, waterfront: CITY.OUTER_LANDMARKS.find((l) => l.id === 'mill'), ranger: CITY.OUTER_LANDMARKS.find((l) => l.id === 'ranger'), farmhouse: CITY.OUTER_LANDMARKS.find((l) => l.id === 'farmhouse') };
    const YARD_SAFEHOUSE = [[4.6, 8.4], [-4.6, 8.4], [5.4, 11.5], [-5.4, 11.5], [3.8, 6.4], [-3.8, 6.4], [6.8, 9.6], [-6.8, 9.6]];
    const YARD_FRONT = [[4.6, 3.6], [-4.6, 3.6], [6.2, 5.2], [-6.2, 5.2], [0, 6.4], [8, 3.4], [-8, 3.4]];
    for (const [id, site] of Object.entries(base.sites)) {
      const bld = HOME_BASES[id]?.building ?? id;
      const locker = () => (site.locker ? { x: site.locker.pos.x, y: site.locker.pos.y, z: site.locker.pos.z, yaw: site.locker.yaw } : { x: site.spawn.x, y: site.spawn.y, z: site.spawn.z, yaw: site.spawnYaw ?? 0 });
      const outside = { anchor: yard(front[id]), offsets: id === 'safehouse' ? YARD_SAFEHOUSE : YARD_FRONT };
      contracts.addBoardSite({ key: `home_${id}`, name: HOME_BASES[id]?.name ?? 'Home', kind: 'home',
        ...(id === 'safehouse' ? { anchor: outside.anchor, offsets: outside.offsets, alt: [{ anchor: locker }] } : { anchor: locker, alt: front[id] ? [outside] : [] }),
        needs: () => interior.buildings.some((b) => b.id === bld),
        usable: () => base.homeId === id, why: () => `Move your community here to use this board (base menu → Home)` });
    }
    for (const op of [outpost, ...ruralOutposts].filter(Boolean)) {
      contracts.addBoardSite({ key: `op_${op.name.replace(/\W+/g, '_')}`, name: op.name, kind: 'outpost',
        anchor: () => ({ x: op.model.position.x, y: op.model.position.y, z: op.model.position.z, yaw: op.model.rotation.y }),
        offsets: [[-3.4, 2.6], [-3.6, 0.4], [3.4, -1.8], [-3.4, -2.2], [0.6, -4.4], [-1.8, 4.6], [3.2, 5.2], [-4.6, 3.6]],
        usable: () => op.claimed, why: () => `Claim ${op.name} to use its board` });
    }
  }
  // ---- v2.1 Stage B: furniture + basement / utility props, power, cellars --------------------------------------------
  utility = new UtilitySystem({ camera, controller, game, hud, audio, zombies, scavenge, quests });
  furnishing = new Furnishing({ loader: models, controller, scavenge, utility, interior });   // v3.0.7b: interior → props snap to the real floor
  interior.debugDoors = /[?&#]debug\b/.test(location.search + location.hash);   // v3.0.7b: [door] lines in the console
  window.drDoors = () => { const a = interior.auditDoors(); console.table(a.map((d) => ({ ...d, issues: d.issues.join('; ') || 'ok' }))); return a; };   // v3.0.7b: door self-check
  utility.onForced = (pos) => risk?.addHeat(12, pos);   // v2.9.5: a smashed padlock heats the area
  // v2.9.9: every enterable Harlow building (Random worlds) is on its own breaker: a knife switch on its back wall, left
  // corner (clear of the stairs, which sit on the right in the two-storey templates). UtilitySystem registers it, GridSystem
  // makes it a building on the feeder, and the door prompt / porch / lamps follow it (Powered · No power)
  if (WORLD) {
    const nc = new Set(CITY.OUTER_LANDMARKS.filter((L) => L.dist === 'nc' && L.spec).map((L) => L.id));
    furnishing.extraFor = (id) => {
      if (!nc.has(id)) return [];
      const sp = INTERIOR_SPECS[id], k = furnishKeyOf(id); if (!sp?.inner || (k && FURNISH[k]?.some((r) => r.use === 'switch'))) return [];
      return [{ m: 'knife_switch', x: sp.inner.x0 + 1.4, y: (sp.floors?.[0] ?? 0) + 1.25, z: sp.inner.z0 + 0.1, ry: Math.PI, s: 1.5, col: [0.225, 0.375, 0.238], cx: 0, cz: -0.119, up: 1, use: 'switch', nocol: 1 }];
    };
  }
  for (const [id, root] of _toFurnish.splice(0)) furnishing.furnish(id, root);
  if (outer) { const u0 = outer.onUnloaded; outer.onUnloaded = (id) => { u0?.(id); furnishing.unfurnish(id); }; }
  utility.onChange = () => saves?.saveNow('utility');
  saves.utility = utility;
  // v2.5b: the county grid (Dead Harvest power grid) – substation in the Industrial & Rail Yard, knife switches = breakers
  gridSys = await new GridSystem({ scene, loader: models, controller, game, hud, audio, utility, radio, heightAt: groundHeight,
    addColliders: (o, tag) => controller.addColliders(o, tag) }).build();
  gridSys.onChange = () => saves?.saveNow('grid');
  if (radio) radio.gridHook = gridSys;
  saves.grid = gridSys;
  saves.seed = WORLD ? { seed: WORLD.seed, gen: WORLD.gen } : null;   // v2.7: a Random world's seed goes into every save (WorldSeed reads it back on Continue)
  // v2.5f Step 4: the Dead Harvest hero plots (The Rusty Anchor on Route 9, Riverside Power Station on Highway 12)
  heroes = new HeroPlotSystem({ scene, loader: models, controller, utility, scavenge, audio, heightAt: groundHeight, quality: { ...Q, mobile: IS_MOBILE }, onSealed: (sd) => interior.addSealedDoors([sd]), porch, avoidPoles: WORLD?.poles ?? null }).build();   // v2.7: utility – each city building's breaker + fuse box
  gridSys.insideOf = (id) => { const p = controller.position; return heroes.isInside(id, p.x, p.y, p.z) || interior.inside?.id === id; };   // v2.7: breaker cue
  const dhPowered = (id) => !!porch.stateOf(`porch:${id.slice(5)}`);   // v2.8: 'hero:<site>' → its porch (= its windows) is lit
  interior.extraIndoor = (p) => { const id = heroes.insideId(p.x, p.y, p.z); return id ? (dhPowered(id) ? 0.6 : 1) : 0; };   // v2.8: only while it really has power (was: breaker closed)
  interior.extraLight = (p) => { const id = heroes.insideId(p.x, p.y, p.z); return id && dhPowered(id) ? heroes.lampNear(id, p.x, p.y, p.z) : null; };   // v2.8: its ceiling lamps work
  heroes.powerTag = (site) => (porch.stateOf(`porch:${site}`) ? ' · Powered' : porch.stateOf(`porch:${site}`) === null ? ' · No power' : '');   // v2.7: Dead Harvest interiors dim like ours – a bit less while their lights are on
  map.pois.push(...heroes.pins());
  if (WORLD) map.pois.push({ name: WORLD.name, kind: 'area', x: WORLD.city.x, z: WORLD.city.z });   // v2.7: the new city
  interior.addSealedDoors(heroes.sealedDoors());
  // v2.5e Step 3: lights that follow the live grid (subscribes to gridSys.on – no PointLights, shared emissive materials)
  // v2.5g Step 5: Black Pine factions & nemeses – three camps (Ash Reavers / Greenline Wardens / Ironroad Traders),
  // named infected that remember you, Juggernauts promoted in place, siege captains, revenge parties, traitor camps
  factions = new FactionSystem({ scene, loader: models, zombies, game, hud, radio, audio, controller, heightAt: groundHeight, dayNight, siege, bases: SAFE_BASES });
  bosses.nemesis = factions; siege.nemesis = factions;
  for (const b of bosses.bosses) if (b.z) factions.bossSpawned(b.id, b.z);
  { const k0 = zombies.onKill; zombies.onKill = (z) => { if (!z.cfg?.human) k0?.(z); factions.onKill(z); }; }   // raiders are not zombie kills
  if (contracts) contracts.factions = factions;
  map.factions = factions; saves.factions = factions;
  // v2.6 Step 6: the vehicle roster (the existing cars parked around the county, four of them earned) and world events
  if (vehicle && makeVehicle) {
    roster = new RosterSystem({ make: makeVehicle, fleet: vehicle, touch: TOUCH, controller, hud, radio, map,
      addCull: (v) => addCullRoot(v.root, { vehicle: v }),
      dropCull: (v) => { const ci = cullRoots.findIndex((c) => c.vehicle === v); if (ci >= 0) cullRoots.splice(ci, 1); },
      sq: (id) => sideQuests?.state?.quests?.[id]?.st, rep: (f) => factions?.M?.FS?.rep?.[f], hostile: (f) => !!factions?.M?.hostile?.(f), tier: () => contracts?.tier ?? 1 });
    map.roster = roster; saves.roster = roster;
    roster.addEventListener('changed', () => saves?.saveNow('roster'));
  }
  worldEvents = new WorldEvents({ scene, loader: models, zombies, siege, factions, radio, hud, map, controller, camera, heightAt: groundHeight, game, bases: SAFE_BASES, dayNight });
  if (radio) radio.eventsHook = worldEvents;
  saves.events = worldEvents;
  worldEvents.addEventListener('changed', () => saves?.saveNow('event'));
  worldEvents.onRescue = (kind) => { if (kind === 'flare' || kind === 'stranger') flareRecruit(); };   // v2.9.1 (B2) · v3.0.6: a stranger you helped may ask to come along
  worldEvents.onHelped = () => quests?.adjustMorale?.(2, 'you helped a stranger on the road');   // v3.0.6
  worldEvents.onStrangerKilled = (bait) => { if (!bait) quests?.adjustMorale?.(-4, 'you killed a stranger who meant no harm'); };
  factions.addEventListener('changed', () => saves?.saveNow('factions'));
  gridVis = new GridVisuals({ scene, gridSys, env, interior, heroes, countryside: country, districts, towns, quality: Q, porch }).build();
  // v2.8: houses with power light inside (InteriorSystem.HOUSE_LAMP, the shared lamp); wired buildings' door prompts say so
  interior.poweredOf = (id) => !!porch.stateOf(id);
  interior.powerTag = (id) => (porch.wired(id, gridVis.view) ? (porch.stateOf(id) ? ' · Powered' : ' · No power') : '');
  window.__GRIDVIS = gridVis;
  // v2.2a: a save made in the old 1st Street safehouse yard (the house has moved out of town) wakes you at home instead
  // v2.9: a Random save from an older layout (gen < 2) standing inside a collider now (a new building, a wreck) is moved home
  { const _bp = new THREE.Vector3();
    saves.blockedAt = (x, y, z) => controller.colliders.some((c) => !c.ramp && !String(c.tag ?? '').startsWith('herohull:') && Math.hypot(c.cx - x, c.cz - z) < c.reach && y + 0.9 > c.bottom && y + 0.9 < c.top && c.box.containsPoint(_bp.set(x, y + 0.9, z).applyMatrix4(c.inverse))); }
  saves.isValidPos = (x, z, y = 0) => CITY.isValidStandPoint(x, z) && interior.standOk(x, z, y) && !CITY.inZone(CITY.LOTS.safehouse, x, z, 1);
  saves.relocate = (what) => {
    if (what === 'vehicle') vehicle?.placeAt(TRUCK.x, TRUCK.z, TRUCK.yaw);
    else placeAtBase();
  };
  if (OPTS.continueSave) {
    setStatus('Loading world… restoring your community', 0.995);
    if (SaveSystem.backupOnce()) console.info('v2.9: your pre-Phase-B save was copied to deadroads.save.v1.bak');   // once, before anything rewrites it
    if (!saves.apply(SaveSystem.load())) hud.toast('Save could not be restored — starting fresh');
    else {
      duty?.reconcile();   // v2.9.3: who is stationed where (outposts[i].a) → their jobs
      pointFollowersHome();   // v2.9.7: a save made at another home – posts and stations there, not at the safehouse
      zombies.resetAll(); hud.toast(`Welcome back, ${community.active.name}. Day ${dayNight.day}.`);
      if (saves.relocated) setTimeout(() => hud.banner('The map has changed', ['You wake at your home base.', 'Your community, supplies and progress are all intact.']), 1500);
      else if (saves.genMoved) setTimeout(() => hud.toast('The city has changed since this save — you wake at your front door.'), 1500);   // v2.9: one line, no pop-up
    }
  } else {   // v2.2a: NEW GAME – outside the countryside safehouse's front door, facing it, on the ground
    const s = startingSpawn(groundHeight);
    controller.position.copy(s.pos); controller.velocity.set(0, 0, 0); controller.yaw = s.yaw; controller.pitch = 0;
    controller._eyeY = controller.position.y + controller.eyeHeight;
  }

  applyYard();   // v2.5c Step 2: walls / gate / barricades / garden plots from the (restored) tiers – nothing at tier 0
  setStatus('Preparing city…', 0.998);
  await nextFrame();
  await nextFrame();
  controller.update(0.016);
  updateSun(controller.position);

  const gl = renderer.getContext?.();
  if (!gl || !gl.isContextLost?.()) {
    try {
      if (!IS_MOBILE && !Q.stripPBR) {
        interior.prewarm(renderer, scene, camera);
        renderer.compile(scene, camera);
      }
      // v1.7: heavy landmarks stream their GPU memory with distance (renderDistance + 50 m)
      streamer = new LandmarkStreamer(renderer, { texKeys: TEX_KEYS, perFrame: IS_MOBILE ? 2 : 6 });
      for (const id of [...TOWER_IDS, 'precinct']) {
        const b = interior.buildings.find((x) => x.id === id); if (!b) continue;
        streamer.add(id, b.root, b.root.position, { extent: 16, scene });
      }
      streamer.update(controller.position.x, controller.position.z, renderDist + 50);
      updateCulling(0, true);   // v1.5.7: after the shader warm-up, before the first frame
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
  let modal = hud?.menuOpen || hud?.recruitOpen || kiaOpen || cheats?.isOpen || map?.isOpen || radio?.isTrading || contracts?.isOpen || hearts?.isVictoryOpen || settings?.isOpen;
  if (!locked && !modal && !TOUCH && settings?.open()) modal = true;
  ui.overlay.classList.toggle('hidden', locked || modal);
  ui.hud.classList.toggle('dim', !locked);
  hud?.setVisible(locked);
  mobile?.setVisible(locked);
  if (locked) audio.start();
};

function toggleLight() {
  if (vehicle?.driving) vehicle.toggleLights();
  else flashlight?.toggle();
}

let kiaOpen = false;

function homePoi() { return map?.pois?.find((p) => p.kind === 'home') ?? null; }

function placeAtBase() {
  elevators?.release();
  const p = base.spawn;
  controller.position.set(p.x, p.y, p.z);
  controller.position.y = Math.max(groundHeight(p.x, p.z), p.y - 0.04);   // v1.7: the farmhouse porch / precinct floor
  controller.velocity.set(0, 0, 0);
  controller.yaw = base.spawnYaw; controller.pitch = 0;
  controller._eyeY = controller.position.y + controller.eyeHeight;
}

// ---- v2.5c Step 2 --------------------------------------------------------------------------------------------------------
/** the walled yard round the starting safehouse, grown by the barricade ring – FarmYards puts the garden plots outside it */
const HOME_PLOT_ANCHOR = { x: STARTING_SAFEHOUSE_POS.x, z: STARTING_SAFEHOUSE_POS.z, ry: STARTING_SAFEHOUSE_POS.ry,
  body: [{ x0: PERIM.x0 - 4, x1: PERIM.x1 + 4, z0: PERIM.z0 - 4, z1: PERIM.z1 + 4 }] };
function applyYard() {
  const t = base?.yard?.tiers; if (!t) return;
  perimeter?.setTiers(t);
  farmYards?.homePlot(HOME_PLOT_ANCHOR, t.plots);
}
function yardModel() {
  return { ids: YARD_IDS, defs: YARD, tiers: { ...base.yard.tiers }, check: (id) => base.yardCheck(id), crew: base.crew, crewNames: community.crewNames?.() ?? [],
    atSafehouse: base.atSafehouse, dawn: base.dawnExtras() };
}
function ammoModel() {
  const bench = base.benchAt();
  return { bench, ammo: game.resources.ammo ?? 0, infinite: !!game.cheats?.infAmmo,
    recipes: AMMO_IDS.map((id) => ({ id, ...AMMO_RECIPES[id], perRound: perRound(id), rounds: roundsYield(id, Math.max(1, bench.tier)), ammo: ammoYield(id, Math.max(1, bench.tier)), for: recipeFor(id), check: base.ammoCheck(id) })) };
}
function craftAmmoUi(id) {
  const r = base.craftAmmo(id);
  hud.toast(r.ok ? `Crafted ${r.rounds} × ${r.name} (+${r.ammo} Ammo) at the ${r.where}` : r.why);
  return r;
}
function openOutpost(op) {
  if (!community || kiaOpen || game.dead || hud.menuOpen) return;
  paused = true; audio.ui(); hud.prompt(null); hud.progress(0);
  const model = () => ({ name: op.name, tier: op.utility, U: OUTPOST_UTILITY, check: op.utilityCheck(base.crew), crew: base.crew, materials: game.resources.materials, ammo: ammoModel() });
  const handlers = {
    onUtility: () => { const r = op.upgradeUtility(base.crew); hud.toast(r.ok ? `${op.name}: ${OUTPOST_UTILITY.tiers[r.tier]}` : r.why); hud.showOutpostMenu(model(), handlers); },
    onAmmo: (id) => { craftAmmoUi(id); hud.showOutpostMenu(model(), handlers); },
    onClose: () => closeMenu(),
  };
  hud.showOutpostMenu(model(), handlers);
  controller.releaseLock();
}

// v2.9.1 (Phase B2): someone you rescued asks to join – Recruit (bed rule), Give supplies (+5 morale) or Turn away
const recruitSt = {};
function offerRecruit(person, source, done) {
  if (!person || hud.recruitOpen) { done?.('away'); return; }
  const P = preview(person);
  overlayOpen(recruitSt); hud.prompt(null);
  hud.showRecruitCard({ person, trait: TRAITS[person.trait], quirk: QUIRKS[P.quirk], k: P.k, skills: SKILLS, beds: community.beds(), living: community.living.length, limit: community.limit(), source, food: game.resources.food ?? 0 }, (choice) => {
    hud.hideRecruitCard(); overlayClose(recruitSt);
    const first = shortName(person.name);
    if (choice === 'recruit') {
      const s = community.addSurvivor(person);
      if (s) { hud.banner(`${person.name} joined`, [`${person.trait} · ${QUIRKS[s.quirk]?.name ?? ''} · ${person.bio}`, `${first} heads home — find them on guard there, or in the Tab menu`]); audio.upgrade?.(); }
      else hud.toast('No bed for anyone else — build a bigger Sleeping Area, move home or raise your cap');
    } else if (choice === 'supplies') {
      const n = Math.min(2, game.resources.food ?? 0); if (n) game.addResource('food', -n);
      quests?.adjustMorale(5, `helped ${first} on their way`); hud.subtitle(person.name, '“I won’t forget this. Stay safe.”', 5);
    } else hud.subtitle(person.name, '“Right. Good luck, then.”', 4);
    saves?.saveNow('recruit'); done?.(choice);
  });
}
/** v2.9.1: a flare traveller you saved asks to come along */
function flareRecruit() {
  const taken = new Set([...community.survivors.map((s) => s.name), ...community.offered]);
  const p = nextPerson(taken); if (!p) return;
  const person = { ...p, id: `f${Date.now().toString(36)}` }; community.offered.add(person.name);
  setTimeout(() => offerRecruit(person, 'flare'), 1200);   // after the reward toast
}

function menuModel() {
  return {
    survivors: community.survivors, activeIndex: community.activeIndex, canLeave: community.living.length > 1, leaving: menuLeaving,   // v2.9.1
    canSwitch: (i) => community.canSwitch(i), maxHealth: (s) => community.maxHealth(s), maxStamina: (s) => community.maxStamina(s),
    staminaBase: (s) => community.staminaBase(s), traits: TRAITS,
    resources: game.resources, levels: base.levels, facilities: FACILITIES, forecast: base.upkeepForecast(),
    build: base.build ? { ...base.build, name: FACILITIES[base.build.id].name, left: Math.max(0, base.build.need - base.build.done) / (1 + 0.5 * Math.min(4, community.jobPower('builder'))), rush: base.rushCost() } : null,   // v2.9.4
    slots: { used: base.slotsUsed(), total: base.slots() }, canUpgrade: (id) => base.canUpgrade(id), buildHours: BUILD_HOURS,
    scrap: { recipes: SCRAP, queue: base.scrap.map((q) => ({ name: SCRAP[q.id].name, left: Math.max(0, SCRAP[q.id].hours - q.done) })), can: (id) => base.canScrap(id) },
    atBase: base.atBase, rucksack: game.rucksack, durability: game.weaponDurability, day: dayNight.day,
    siegeNoise: siege?.noise,
    canEnlist: followers ? (s) => followers.canEnlist(s) : null,
    crafts: CRAFTS, canCraft: (id) => base.canCraft(id), craftCost: (id) => base.craftCost(id), inventory: game.inventory,
    fort: base.homeId === 'safehouse' ? fort?.menuModel() ?? null : null,   // v1.6 (v1.7: only while the safehouse is home)
    quest: quests?.menuModel() ?? null,   // v1.8
    yard: yardModel(), ammo: ammoModel(),  // v2.5c Step 2
    // v2.9 Phase B1: skills, quirks, beds, the player's cap, morale band + reasons
    community: { beds: community.beds(), living: community.living.length, limit: community.limit(), cap: community.playerCap, ceiling: MAX_COMMUNITY, skills: SKILLS, quirks: QUIRKS, xpNeed: XP_NEED,
      band: moraleBand(quests?.morale ?? 50), jobs: JOBS, jobWhy: (j) => jobBlocked(j, jobCtx()) },   // v2.9.2: the job picker
    outposts: duty?.menuModel() ?? null,   // v2.9.3
    events: eventLog,   // v2.9.7: Log tab
    risk: risk ? { can: (s, w) => risk.canTreat(s, w), canSend: (s) => risk.canSend(s), odds: (s, g) => runOdds(s, g), loot: (s, f) => [runLoot(s, f, 0), runLoot(s, f, 0.99)], gearOk: risk.gearOk(), now: dayNight.day * 24 + dayNight.hour,
      brew: risk.canBrew(), samples: game.inventory.samples ?? 0, cures: game.inventory.cure ?? 0, pendingRun: menuRun } : null,   // v2.9.5
    home: { name: base.homeName, options: Object.entries(HOME_BASES).filter(([id]) => base.sites[id]).map(([id, B]) => ({ id, ...B, current: id === base.homeId, ...base.canRelocate(id) })) },
  };
}

/** v2.9.2: what the base has for the job picker */
const jobCtx = () => ({ infirmary: base.levels.infirmary, workshop: base.levels.workshop, plots: base.yard?.tier?.('plots') ?? 0 });
let menuLeaving = null;
let menuRun = null;   // v2.9.5: { idx, focus, gear } – the run card waiting for Confirm   // v2.9.1: the survivor whose "Ask to leave" waits for a confirming tap
function openMenu() {
  if (!community || kiaOpen || game.dead) return;
  menuLeaving = null; menuRun = null;
  paused = true; audio.ui();
  hud.prompt(null); hud.progress(0);
  const handlers = {
    onSwitch: (i) => {
      if (community.switchTo(i)) { if (vehicle?.driving) vehicle.exit(); placeAtBase(); hud.toast(`Now playing ${community.active.name}`); audio.ui(); }
      hud.showBaseMenu(menuModel(), handlers);
    },
    onUpgrade: (id) => { const r = base.upgrade(id); hud.toast(r.ok ? `Building ${FACILITIES[id].name} — about ${r.hours} h (Builders speed it up)` : r.why); hud.showBaseMenu(menuModel(), handlers); },   // v2.9.4: build time
    onRush: () => { const r = base.rush(); if (!r.ok) hud.toast(r.why); hud.showBaseMenu(menuModel(), handlers); },
    onScrap: (id) => { const r = base.addScrap(id); hud.toast(r.ok ? `${SCRAP[id].name} on the scrap pile — +${SCRAP[id].get} Materials when it's broken down` : r.why); hud.showBaseMenu(menuModel(), handlers); },
    onEnlist: (i) => { followers?.enlist(community.survivors[i]); hud.showBaseMenu(menuModel(), handlers); },
    onDismiss: () => { followers?.dismiss(); hud.showBaseMenu(menuModel(), handlers); },
    onCraft: (id) => { const r = base.craft(id); hud.toast(r.ok ? `Crafted: ${CRAFTS[id].name}` : r.why); hud.showBaseMenu(menuModel(), handlers); },
    onQuest: (a) => {   // v1.8: 'talk:<i>' or 'abandon'
      if (a === 'abandon') quests?.abandon();
      else { const r = quests?.offer(+a.split(':')[1]); if (r && !r.ok) hud.toast(r.why); }
      hud.showBaseMenu(menuModel(), handlers);
    },
    onHome: (id) => {   // v1.7
      const r = base.relocate(id);
      if (r.ok) { hud.toast(`Home is now the ${HOME_BASES[id].name}`); saves?.saveNow('relocate'); closeMenu(); placeAtBase(); return; }
      hud.toast(r.why); hud.showBaseMenu(menuModel(), handlers);
    },
    onYard: (id) => { const r = base.yardUpgrade(id); hud.toast(r.ok ? `${YARD[id].name}: ${YARD[id].tiers[r.tier]}` : r.why); hud.showBaseMenu(menuModel(), handlers); },   // v2.5c
    onAmmo: (id) => { craftAmmoUi(id); hud.showBaseMenu(menuModel(), handlers); },                                                                                  // v2.5c
    onFort: (a) => { const r = fort?.act(a) ?? { ok: false, why: '' }; if (!r.ok && r.why) hud.toast(r.why); hud.showBaseMenu(menuModel(), handlers); },   // v1.6
    onLeave: (i) => {   // v2.9.1: two taps – ask, then confirm
      if (menuLeaving !== i) { menuLeaving = i; hud.showBaseMenu(menuModel(), handlers); return; }
      menuLeaving = null; const s = community.survivors[i], take = community.dismiss(s, dayNight.day);
      if (take) { quests?.adjustMorale(-3, `asked ${shortName(s.name)} to leave`); hud.toast(`${s.name} packs a bag and leaves${take.food || take.meds ? ` (took ${take.food} Food, ${take.meds} Meds)` : ''}`); }
      hud.showBaseMenu(menuModel(), handlers);
    },
    onJob: (i, j) => { community.setJob(community.survivors[i], j); hud.showBaseMenu(menuModel(), handlers); },   // v2.9.2
    onAuto: () => { const A = autoAssign(community.survivors, jobCtx(), (s) => community.maxHealth(s)); for (const s of community.survivors) if (A[s.id]) s.job = A[s.id]; community.setJob(null); hud.toast('Jobs assigned — specialists to their work, the worn out to bed, the rest on guard'); hud.showBaseMenu(menuModel(), handlers); },
    onRecall: () => { for (const s of community.survivors) if (s.status === 'base' && s.job !== 'outpost' && s.job !== 'run') s.job = 'guard'; community.setJob(null); hud.toast('Everyone at home is on guard'); hud.showBaseMenu(menuModel(), handlers); },
    onStation: (oi, si) => { const r = duty.assign(community.survivors[si], oi); hud.toast(r.ok ? `${community.survivors[si].name} heads out to ${duty.list()[oi].name}` : r.why); hud.showBaseMenu(menuModel(), handlers); },   // v2.9.3
    onUnstation: (si) => { const s = community.survivors[si]; if (duty.recall(s)) hud.toast(`${s.name} comes home`); hud.showBaseMenu(menuModel(), handlers); },
    onRecallOutposts: () => { const n = duty.recallAll(); hud.toast(n ? `${n} coming home from the outposts` : 'Nobody is out at an outpost'); hud.showBaseMenu(menuModel(), handlers); },
    onTreat: (i, what) => { const s = community.survivors[i], r = risk.treat(s, what); hud.toast(r.ok ? `${shortName(s.name)}: ${what === 'injury' ? 'injury treated' : 'infection cured'}` : r.why); hud.showBaseMenu(menuModel(), handlers); },   // v2.9.5
    onBrew: () => { const r = risk.brew(); hud.toast(r.ok ? 'Plague Cure brewed' : r.why); hud.showBaseMenu(menuModel(), handlers); },
    onRun: (i, act, v) => {   // 'open' → the card · 'focus' / 'gear' → change it · 'go' → send · 'cancel'
      if (act === 'open') menuRun = { idx: i, focus: 'food', gear: risk.gearOk() };
      else if (act === 'focus' && menuRun) menuRun.focus = v;
      else if (act === 'gear' && menuRun) menuRun.gear = !menuRun.gear && risk.gearOk();
      else if (act === 'cancel') menuRun = null;
      else if (act === 'go' && menuRun) { const s = community.survivors[menuRun.idx], r = risk.send(s, menuRun.focus, menuRun.gear); hud.toast(r.ok ? `${s.name} heads out for ${menuRun.focus} — back in about ${Math.round(r.hours)} h` : r.why); menuRun = null; }
      hud.showBaseMenu(menuModel(), handlers);
    },
    onCap: (d) => {   // v2.9: the player's own community cap – between the people you have now and beds + 1
      const hi = communityLimit(community.beds()), lo = Math.max(1, community.living.length), cur = community.playerCap ?? hi;
      const next = Math.max(lo, Math.min(hi, cur + d)); community.playerCap = next >= hi ? null : next;
      saves?.saveNow('cap'); hud.showBaseMenu(menuModel(), handlers);
    },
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
  if (left.length) saves?.saveNow('kia'); else SaveSystem.clear();
  kiaOpen = true;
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

/** v2.9.5 (B6): someone turned. You → control passes to your follower (where you stand), else someone at home; nobody left →
 *  the existing death / game-over screen. Anyone else → a zombie where they are and they are gone for good. */
function onTurned(s) {
  const first = shortName(s.name);
  if (s === community.active) {
    const p = controller.position.clone(), fIdx = community.survivors.findIndex((q) => q.status === 'follower'), hIdx = community.survivors.findIndex((q) => q.status === 'base' && q !== s && q.job !== 'run');
    // v2.9.7: nobody at home or following – someone out at an outpost or on a run comes home and takes over
    let oIdx = -1;
    if (fIdx < 0 && hIdx < 0) {
      oIdx = community.survivors.findIndex((q) => q !== s && q.status === 'base' && (q.job === 'outpost' || q.job === 'run'));
      if (oIdx < 0) { onSurvivorDied(); return; }
      const q = community.survivors[oIdx];
      if (q.job === 'outpost') duty?.recall(q); else { q.job = q.run?.prev && q.run.prev !== 'run' ? q.run.prev : 'guard'; q.run = undefined; }
    }
    const takeIdx = fIdx >= 0 ? fIdx : hIdx >= 0 ? hIdx : oIdx;
    community.markKIA(dayNight.day);
    hud.banner(`${s.name} turned`, ['The infection took them.', `${community.survivors[takeIdx].name} takes over${fIdx >= 0 ? '' : oIdx >= 0 ? ' — back home early' : ' at home'}`]);
    if (fIdx >= 0) { community.survivors[fIdx].status = 'base'; game.reset(); community.switchTo(fIdx, { force: true }); zombies.addSpecial?.('walker', p); }
    else continueAs(takeIdx);
    saves?.saveNow('turned');
    return;
  }
  const a = followers?.actors?.get?.(s.id), op = s.job === 'outpost' ? duty?.list()[s.post] : null;
  const at = a?.root?.visible ? a.pos.clone() : op ? op.center.clone() : base.center.clone();
  community.markDead(s, dayNight.day);
  zombies.addSpecial?.('walker', at.add(new THREE.Vector3(1.5, 0, 1.5)));
  hud.toast(`${first} turned — put them down`, true);
  duty?.sync(); saves?.saveNow('turned');
}

/** v2.9.7: tell FollowerSystem where home is now – the safehouse keeps its hand-placed posts, any other home gets a ring
 *  sized to its building (the streamed interior's root, else the base radius) */
function pointFollowersHome(id = base.homeId) {
  if (!followers) return;
  if (id === 'safehouse') { followers.setHome(null); return; }
  const bid = HOME_BASES[id]?.building ?? id, b = interior.buildings.find((q) => q.id === bid)?.root;
  let r = Math.min(20, Math.max(6, (base.radius ?? 16) * 0.45)), ry = 0;
  let box = null;
  if (b) { const B3 = new THREE.Box3().setFromObject(b), sz = B3.getSize(new THREE.Vector3()); if (Number.isFinite(sz.x) && sz.x > 0) { r = Math.min(24, Math.max(sz.x, sz.z) / 2); box = { x0: B3.min.x, x1: B3.max.x, z0: B3.min.z, z1: B3.max.z }; } ry = b.rotation?.y ?? 0; }
  followers.setHome({ center: base.center.clone(), ry, r, box });   // v2.9.8: box – workers walk round it
}

/** v2.9.8: Random worlds – the downtown Juggernaut walks the new city's main street instead of the cleared field, and the
 *  far-south one circles the new outskirts heart that replaced the far-south heart (its room heart is indoors now) */
function relocateBosses() {
  const streets = WORLD.roads.filter((r) => r.city).map((r) => ({ r, L: r.pts.reduce((a, p, i) => a + (i ? Math.hypot(p[0] - r.pts[i - 1][0], p[1] - r.pts[i - 1][1]) : 0), 0) })).sort((a, b) => b.L - a.L);
  const main = streets[0]?.r;
  if (main) {
    const along = (f) => { let want = f * streets[0].L; for (let i = 1; i < main.pts.length; i++) { const [ax, az] = main.pts[i - 1], [bx, bz] = main.pts[i], L = Math.hypot(bx - ax, bz - az); if (want <= L) return [ax + (bx - ax) * want / L, az + (bz - az) * want / L]; want -= L; } return main.pts[main.pts.length - 1]; };
    const patrol = [0.15, 0.35, 0.55, 0.75, 0.55, 0.35].map(along);
    relocateRoute('avenue', { spawn: patrol[1], patrol, where: `${WORLD.name}'s main street` });
  }
  const h = WORLD.hearts?.[0];
  if (h) relocateRoute('heart', { spawn: [h.x + 6, h.z], patrol: [[h.x - 5, h.z + 6], [h.x + 6, h.z + 6], [h.x + 6, h.z - 7], [h.x - 5, h.z - 7]], where: `the ${WORLD.name} outskirts Plague Heart` });
}

/** v2.9.6: the cheat menu steps aside for the recruit card */
function closeCheatsForCard() { if (cheats?.isOpen) cheats.toggle?.(); }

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

window.addEventListener('keydown', (e) => {
  if (e.code === 'BracketLeft') renderer.toneMappingExposure = Math.max(0.3, renderer.toneMappingExposure - 0.05);
  if (e.code === 'BracketRight') renderer.toneMappingExposure = Math.min(2.5, renderer.toneMappingExposure + 0.05);
  if (e.code === 'Tab') {
    e.preventDefault();
    if (!community || kiaOpen) return;
    if (hud.menuOpen) closeMenu(); else if (controller.enabled) openMenu();
  }
  if (e.code === 'KeyF' && flashlight && controller.enabled) toggleLight();
  if (e.code === 'KeyC' && vehicle?.driving) vehicle.toggleCamera();
  else if (e.code === 'KeyC' && controller.enabled && game && !game.dead) audio.crouch?.(controller.toggleCrouch());   // v1.6 stealth
  if (e.code === 'KeyH' && vehicle?.driving && !vehicle.toggleSiren()) hud.toast('No siren in the pickup — find a police cruiser downtown');
  if (e.code === 'KeyR' && vehicle?.driving && !vehicle.refuel()) hud.toast(game.resources.fuel > 0 ? 'Tank is full' : 'No fuel cans');
  if (e.code === 'KeyT' && dayNight && controller.enabled) { dayNight.skip(1); hud.toast(`Time skipped → ${dayNight.clock}`); }
  if (e.code === 'KeyH' && game && controller.enabled && !vehicle?.driving) {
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
// v1.6: crouch badge + silent takedown prompt
// -------------------------------------------------------------------------------------
const stealthEl = document.createElement('div');
stealthEl.id = 'stealthbadge';
stealthEl.style.cssText = 'position:fixed;left:50%;bottom:118px;transform:translateX(-50%);z-index:7;pointer-events:none;display:none;' +
  'padding:3px 10px;border-radius:10px;background:rgba(10,12,16,.55);border:1px solid rgba(160,190,220,.35);color:#cfe0f0;' +
  'font:700 10px "Segoe UI",system-ui,sans-serif;letter-spacing:.22em;text-transform:uppercase;';
document.body.appendChild(stealthEl);
const _look = new THREE.Vector3();
let takedownShown = false;
function updateStealth(driving) {
  const c = controller.crouched && !driving && !game?.dead;
  let t = null;
  if (c && weapon?.current === 'crowbar' && controller.enabled && !weapon.swinging) {
    camera.getWorldDirection(_look);
    t = zombies.takedownTarget(controller.position, _look);
  }
  if (weapon) weapon.takedownTarget = t;
  if (t) { hud.prompt(TOUCH ? '<kbd>Stab</kbd> — Silent Takedown' : '<kbd>Left-Click</kbd> — Silent Takedown', t.state === 'Sleep' ? 'It never wakes up' : 'It hasn\'t noticed you', 'takedown'); takedownShown = true; }
  else if (takedownShown) { takedownShown = false; if (hud.promptKind === 'takedown') hud.prompt(null); }
  const text = !c ? '' : t ? 'Crouched · takedown ready' : 'Crouched · quiet';
  if (stealthEl.textContent !== text) { stealthEl.textContent = text; stealthEl.style.display = text ? 'block' : 'none'; stealthEl.style.borderColor = t ? 'rgba(230,110,90,.7)' : 'rgba(160,190,220,.35)'; }
}

// -------------------------------------------------------------------------------------
// v1.5.7: indoor & distance visibility culling, shadow LOD
// -------------------------------------------------------------------------------------
const cullRoots = [];   // crates, the wreck, the locker, vehicles: { obj, vehicle, center, r, meshes, casters, shown, cast }
const _cam = new THREE.Vector3();
const _camPrev = { x: null, z: null }, _camVel = { x: 0, z: 0 };   // v2.5: streaming look-ahead
const cullState = { x: Infinity, z: Infinity, t: 0, indoor: null, rd: 0 };
interior.focus = _cam;

function addCullRoot(obj, { vehicle = null } = {}) {
  if (!obj) return;
  obj.updateMatrixWorld(true);
  const sphere = new THREE.Box3().setFromObject(obj).getBoundingSphere(new THREE.Sphere());
  // vehicles: hide the meshes, never the root – its headlight SpotLights must stay counted (no shader recompiles);
  // leave the bed sacks / headlight beams to VehicleSystem, which shows and hides those itself
  const skip = vehicle ? (o) => !o.visible || /Sack/i.test(o.name) || !!o.material?.isShaderMaterial : null;
  const { meshes, casters } = collectMeshes(obj, skip);
  cullRoots.push({ obj, vehicle, center: sphere.center, r: vehicle ? Math.min(sphere.radius, 4) : sphere.radius, meshes, casters, shown: true, cast: true });
}

function setRenderDistance(v) {
  renderDist = clampRenderDistance(v);
  interior.setViewDistance(renderDist);
  cityProps?.setCullDistance(renderDist);
  if (zombies) zombies.cullDist = Math.min(Q.cullDist ?? 150, renderDist);
  dayNight?.apply();
  updateCulling(0, true);
}

/** Fog floor so the world has faded out by the cull radius (no pop-in). Desktop High at 240 m is unchanged. */
function applyViewFog() {
  if (!scene.fog) return;
  // v1.7: ≈1 % visible at the outdoor cull radius (was 3 %): at night the culled end of an avenue no longer leaves a
  // bright cut-out against the horizon – buildings are fully dissolved in fog before they pop
  const out = 2.15 / renderDist, ind = 1.87 / (2 * INDOOR_VIEW);
  const k = interior.enclosed ? interior.indoor : 0;
  scene.fog.density = Math.max(scene.fog.density, out + (ind - out) * k);
}

function updateCulling(dt, force = false) {
  if (!cityProps) return;
  camera.getWorldPosition(_cam);
  const driving = !!vehicle?.driving;
  const indoor = !driving && !!interior.enclosed;
  cullState.t -= dt;
  const moved = Math.hypot(_cam.x - cullState.x, _cam.z - cullState.z);
  if (!force && indoor === cullState.indoor && renderDist === cullState.rd && moved < 2 && cullState.t > 0) return;
  Object.assign(cullState, { x: _cam.x, z: _cam.z, t: 0.25, indoor, rd: renderDist });
  const view = indoor ? Math.min(INDOOR_VIEW, renderDist) : renderDist;
  const props = cityProps.cull(_cam.x, _cam.z, view);
  const envDrawn = env.cullView(_cam.x, _cam.z, { view, indoor });
  country?.cull(_cam.x, _cam.z, view);   // v1.7
  landscape?.cull(_cam.x, _cam.z, view, indoor);   // v3.1.0
  roadside?.cull(_cam.x, _cam.z, view, indoor);    // v3.1.1
  citydetail?.cull(_cam.x, _cam.z, view, indoor);  // v3.1.3
  roads?.cull(_cam.x, _cam.z, view);     // v2.0
  towns?.cull(_cam.x, _cam.z, view);
  pois?.cull(_cam.x, _cam.z, view);       // v2.1
  cityScatter?.cull(_cam.x, _cam.z, view);   // v2.7.2
  farmYards?.cull(_cam.x, _cam.z, view);  // v2.5
  gridSys?.cull(_cam.x, _cam.z, view);    // v2.5b: the substation
  districts?.cull(_cam.x, _cam.z, view);  // v2.1 Stage D
  gridVis?.cull(_cam.x, _cam.z, view);    // v2.5e: lit windows / bulbs / insulators – same distance rule
  heroes?.cull(_cam.x, _cam.z, view);     // v2.5f: hero plots load near, hide past their view
  if (zombies) zombies.viewDist = indoor ? INDOOR_VIEW : Infinity;
  let roots = 0;
  for (const c of cullRoots) {
    const cx = c.vehicle ? c.vehicle.pos.x : c.center.x, cz = c.vehicle ? c.vehicle.pos.z : c.center.z;
    const d = Math.max(0, Math.hypot(_cam.x - cx, _cam.z - cz) - c.r);
    const show = d <= view || !!c.vehicle?.driving;
    if (show !== c.shown) {
      c.shown = show;
      if (c.vehicle) for (const m of c.meshes) m.visible = show; else c.obj.visible = show;
    }
    if (show) roots++;
    const cast = !SHADOW_SPLIT || d <= SHADOW_NEAR;
    if (cast !== c.cast) { c.cast = cast; for (const m of c.casters) m.castShadow = cast; }
  }
  grassField?.update(_cam.x, _cam.z, indoor);   // v2.5c (also every 0.25 s from the loop below while it fills)
  window.__CULL = { indoor, view, props, env: envDrawn, grassField: grassField?.stats, roots, of: cullRoots.length, stream: `${streamer?.summary ?? ''} ${outer?.summary ?? ''} ${far?.summary ?? ''}`.trim(), districts: districts?.drawn ?? 0 };   // console / perf debugging
}

const clock = new THREE.Clock();
const _gfp = new THREE.Vector3();   // v2.5c
let fpsAcc = 0, fpsFrames = 0, sprintNoiseT = 0, shelterTold = false;
function loop() {
  requestAnimationFrame(loop);
  const dt = Math.min(clock.getDelta(), 0.1), t = clock.elapsedTime;

  const ts = weapon ? weapon.timeScale : 1;
  const driving = !!vehicle?.driving;
  if (paused) { /* frozen */ }
  else if (driving) { /* VehicleSystem drives the camera */ }
  else if (!game?.dead) controller.update(dt);
  else {
    camera.position.y += (controller.position.y + 0.35 - camera.position.y) * (1 - Math.exp(-3 * dt));
    camera.rotation.z += (0.7 - camera.rotation.z) * (1 - Math.exp(-2 * dt));
  }
  camFeel.update(dt, !paused && !driving && !game?.dead);
  vehicle?.update(dt, { paused, lowFx: Q.post === false });
  if (grassField && !paused && (grassField._t = (grassField._t ?? 0) - dt) <= 0) { grassField._t = 0.12; camera.getWorldPosition(_gfp); grassField.update(_gfp.x, _gfp.z, !vehicle?.driving && !!interior.enclosed); }   // v2.5c: one cell per tick
  if (zombies) zombies.damageMul = driving ? 0.5 : 1;
  weapon?.update(dt);
  if (zombies) zombies.playerCrouched = controller.crouched && !driving;   // v1.6 stealth
  if (!paused) {
    if (zombies) { zombies.night = 1 - (env.lightLevel ?? 1); zombies.sightMul = weather?.sightMul ?? 1; }   // v3.0.0: they hear further in the dark · v3.0.3: rain / fog cut their sight
    zombies?.update(dt * ts, controller.position);
    if (!driving) scavenge?.update(dt);
    utility?.update(dt, { paused, driving });   // v2.1: generators, switches, monitors, phones, cellars
    gridSys?.update(dt, { paused });            // v2.5b: county grid wave, breaker trips, surges
    gridVis?.update(dt);                        // v2.5e: lit / dark / surge-warning dips
    particles?.update(dt * ts);
    throwables?.update(dt * ts);
    dayNight?.update(dt);
    weather?.update(dt, t);
    siege?.update(dt);
  }
  if (game) {
    const ch = game.cheats;
    if (ch.infStamina) { controller.stamina = controller.maxStamina; controller.exhausted = false; if (community?.active) community.active.fatigue = 0; }   // v2.2: no fatigue either
    if (ch.infAmmo && vehicle) for (const v of vehicle.list ?? [vehicle]) v.fuel = 100;
    if (zombies) zombies.ignorePlayer = ch.ghost;
    if (!!ch.perf !== !!postfx.perfOn) postfx.showPerf(!!ch.perf);
    if (siege && vehicle?.driving && Math.abs(vehicle.speed) > 1 && Math.hypot(vehicle.pos.x - base.center.x, vehicle.pos.z - base.center.z) < 40) siege.addNoise(0.6 * dt, 'engine');
    for (const v of vehicle?.cruisers ?? []) if (siege && v.siren && Math.hypot(v.pos.x - base.center.x, v.pos.z - base.center.z) < 60) siege.addNoise(2.5 * dt, 'siren');
    hud.weatherLabel = weather?.label ?? '';
  }
  if (community && !paused) {
    community.env.night = dayNight.night; community.env.morale = quests?.morale ?? 50;   // v2.9: quirks + morale bands
    scavenge.searchMul = community.mods().search ?? 1;                                     // v2.9: Wits
    feel?.update(dt, controller.position, controller.yaw);   // v3.0.7
    roadside?.update(dt);   // v3.1.2: smoke columns
    { const fx = fatigueFx(game.cheats?.infStamina ? 0 : community.active?.fatigue ?? 0); weapon.swayMul = fx.sway; weapon.reloadMul = fx.reload; tiredBlink(fx.blink, dt); }   // v3.0.5: tired hands, heavy eyes
    if (followers) {   // v3.0.6: chatter – the follower (close by), or someone at base when you come home
      chatter ??= new Chatter({ hud });
      const p = controller.position, fs = followers.followerSurvivor, fa = followers.followerActor;
      const fNear = fs && fa && !fa.dead && Math.hypot(fa.pos.x - p.x, fa.pos.z - p.z) < CHAT.near ? fs : null;
      const st = WORLD?.story?.pieces?.find((q) => Math.hypot(q.x - p.x, q.z - p.z) < 22)?.kind ?? null;
      const home = community.living.filter((s) => s.status === 'base');
      const now = performance.now() / 1000; _killT = _killT.filter((t) => now - t < 25);
      if (_killT.length >= 4 && !zombies.nearestThreat(p, 30)) { _killT = []; chatter.sayNow('won'); }
      chatter.update(dt, {
        follower: fNear, followerHp: fs ? (fs.health ?? 100) / Math.max(1, community.maxHealth(fs)) : 1, you: community.active?.name, hp: game.health / Math.max(1, game.maxHealth),
        night: (dayNight.night ?? 0) > 0.5, weather: weather?.state ?? 'clear', herdNear: !!herds?.herds?.some((h) => h.live && Math.hypot(h.x - p.x, h.z - p.z) < 70),
        driving: !!driving, carHealth: vehicle?.health ?? 100, fuel: vehicle?.fuel ?? 100, fatigue: community.active?.fatigue ?? 0, story: st,
        atBase: !!base.atBase, greeter: home.length ? home[Math.floor(now) % home.length] : null, moving: Math.hypot(controller.velocity.x, controller.velocity.z) > 0.5, paused,
      });
    }
    community.update(dt, { atBase: base.atBase, levels: base.levels });
    if (!driving) base.update(dt, { paused }); else { controller.speedMul = 1; }
    interior.update(dt, { paused, driving });
    heroes?.swingDoors?.();   // v2.9.8: Dead Harvest doors swing every frame (they stepped on the cull tick)
    if (followers && base.homeId !== 'safehouse' && !followers.foot && ((followers._homeT = (followers._homeT ?? 0) + dt) > 4)) { followers._homeT = 0; pointFollowersHome(); }   // v2.9.8: the new home streamed in – now walk round it
    elevators?.update(dt, { paused, driving });
    if (outpost?.claimed && interior.inside?.id === 'outpost' && !game.dead && game.health < game.maxHealth) {
      game.health = Math.min(game.maxHealth, game.health + dt * 0.8);
      if (!shelterTold) { shelterTold = true; hud.toast('Shelter: you catch your breath here (slowly heals)'); }
    }
    outpost?.update(dt, t, !driving);
    for (const op of ruralOutposts) if (Math.hypot(op.center.x - controller.position.x, op.center.z - controller.position.z) < 60) op.update(dt, t, !driving);
    followers?.update(dt, { paused, driving });
    radio?.update(dt, { paused, driving });
    if (!paused) quests?.update(dt);   // v1.8
    contracts?.update(dt, { paused, driving });   // v2.4
    sideQuests?.update(dt, { paused, driving });  // v2.5f
    factions?.update(dt, { paused, driving });    // v2.5g
    roster?.update(paused ? 0 : dt);              // v2.6
    worldEvents?.update(dt, { paused, driving }); // v2.6
    duty?.update(dt);                             // v2.9.3: a raid you can see
    if (risk && !game.dead) { risk.tick(); risk.update(dt); }   // v2.9.5: infection clock, runs coming back, heat
    // v2.9.4: the Generator Room keeps the home building's own generator running (no fuel ticks, no noise – Furnishing)
    if (utility) {
      const hb = HOME_BASES[base.homeId]?.building ?? base.homeId, us = utility.st(hb);
      if (genRoomHome && genRoomHome !== hb) { const o = utility.st(genRoomHome); if (o.room) { o.room = false; o.gen = false; } }
      if (base.genRoomOn) { if (!us.room || !us.gen) { us.room = true; us.gen = true; us.sw = true; utility.onChange?.(); } genRoomHome = hb; }   // v2.9.7: the room also closes the knife switch – the house lights up by itself
      else if (us.room) { us.room = false; us.gen = false; utility.onChange?.(); genRoomHome = null; }
    }
    hearts?.update(dt, { paused });
    fort?.update(dt, { paused, driving, view: renderDist, focus: _cam });   // v1.6
    if (!paused) perimeter?.update(dt);   // v2.5c: the yard gate
    bosses?.update(dt, { paused, driving });
    if (!paused) herds?.update(dt, controller.position);   // v3.0.1
    { let lv = 0, at = null; for (const h of herds?.herds ?? []) if (h.live && h.alive > 0) { const d = Math.hypot(controller.position.x - h.x, controller.position.z - h.z), k = Math.max(0, 1 - d / 140) * Math.min(1, h.alive / 8); if (k > lv) { lv = k; at = { x: h.x, y: controller.position.y, z: h.z }; } } audio?.herd?.(lv, at); }   // v3.0.3: the herd's groan
    for (const c of zombies?.clouds ?? []) if (c.mesh) { const k = c.r * Math.min(1, 0.5 + c.age / 1.2); c.mesh.scale.set(k, k * 0.55, k); c.mesh.material.opacity = 0.3 * Math.min(1, c.t / 2); }   // v3.0.2 clouds
    updateStealth(driving);
    saves?.update(dt);
    let nearest = 99;
    for (const z of zombies.zombies) if (z.state !== 'Dead') nearest = Math.min(nearest, Math.hypot(z.pos.x - controller.position.x, z.pos.z - controller.position.z));
    flashlight.update(dt, THREE.MathUtils.clamp(1 - (nearest - 1.5) / 6, 0, 1), dayNight.night, Math.max(dayNight.night, interior.indoor), interior.indoor);   // v2.7.3: indoor → gentler beam
    hud.info.flashlight = flashlight.on; hud.info.clock = dayNight.clock; hud.info.day = dayNight.day; hud.info.phase = dayNight.phase;
    audio.night = dayNight.night;
    { const cz = camera.position.z; audio.country = THREE.MathUtils.clamp((cz - 236) / 50, 0, 1) * (CITY.inTown(camera.position.x, cz, 10) ? 0.55 : 1); }   // v1.8 countryside bed
    audio.update(dt, camera, { zombies: zombies.zombies, healthFrac: game.health / 100, dead: game.dead });
  }
  if (game) {
    if (controller.sprinting) {
      sprintNoiseT -= dt;
      if (sprintNoiseT <= 0) { game.emitNoise(controller.position, 13, { loudness: 0.5, source: 'footsteps' }); sprintNoiseT = 0.45; }
    } else if (!driving && !paused && controller.grounded && Math.hypot(controller.velocity.x, controller.velocity.z) > 0.6) {
      // v1.6: walking is audible up close; crouched footsteps carry 60 % less far
      sprintNoiseT -= dt;
      if (sprintNoiseT <= 0) { game.emitNoise(controller.position, controller.crouched ? 2.4 : 6, { loudness: controller.crouched ? 0.06 : 0.15, source: 'footsteps' }); sprintNoiseT = 0.6; }
    } else sprintNoiseT = 0;
    game.update(dt);
    hud.update(dt);
    map?.update(dt);
    mobile?.update();
  }
  models.update(dt);
  env.update(dt, t, camera);
  cityLamps?.update(dt);   // v2.9.7
  cityProps?.update(dt, t);
  updateCulling(dt);
  // v2.5: camera velocity (smoothed; teleports / respawns ignored) – the streamers pre-warm what lies ahead of you
  if (dt > 0) {
    const vx = (_cam.x - (_camPrev.x ?? _cam.x)) / dt, vz = (_cam.z - (_camPrev.z ?? _cam.z)) / dt, k = Math.min(1, dt * 3);
    if (Math.hypot(vx, vz) < 90) { _camVel.x += (vx - _camVel.x) * k; _camVel.z += (vz - _camVel.z) * k; } else { _camVel.x = 0; _camVel.z = 0; }
    _camPrev.x = _cam.x; _camPrev.z = _cam.z;
  }
  streamer?.update(_cam.x, _cam.z, renderDist + 50, _camVel.x, _camVel.z);   // v1.7
  far?.update(_cam.x, _cam.z, renderDist, _camVel.x, _camVel.z);              // v2.1: open-world terrain chunks – every frame, at the outdoor view distance
  if (!paused) outer?.update(_cam.x, _cam.z, renderDist + 60, _camVel.x, _camVel.z);   // v2.0: streaming radius render distance + 60 m
  updateSun(controller.position);
  reflections?.update(dt, { sky, dayNight, weather, lamps: (env.lightLevel !== undefined ? 1 - Math.min(1, env.lightLevel * 2) : 1) * (gridVis ? gridVis.mainsLevel : 1) });   // v2.5e: the far town glow follows the grid
  sky.position.copy(camera.position);
  sky.material.uniforms.time.value = t;

  const s = controller.staminaFraction;
  ui.staminaFill.style.transform = `scaleX(${s})`;
  ui.stamina.classList.toggle('full', s > 0.995 && !controller.sprinting);
  ui.stamina.classList.toggle('exhausted', controller.exhausted);

  const lensRain = driving ? 0 : (weather?.cur?.rain ?? 0) * (1 - interior.indoor);
  if (hud) { hud.postEnabled = postfx.enabled; hud.rain = lensRain; }
  if (game) postfx.update(dt, { rain: lensRain, healthFrac: game.health / Math.max(1, game.maxHealth || 100), dead: game.dead });
  postfx.render(dt);

  fpsAcc += dt; fpsFrames++;
  if (fpsAcc > 0.5) { ui.fps.textContent = `${Math.round(fpsFrames / fpsAcc)} fps · ${qName}`; fpsAcc = 0; fpsFrames = 0; }
}

boot().catch((e) => { console.error(e); setStatus(`Startup error: ${e.message}`); });