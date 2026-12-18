// VehicleSkins.js – v2.3 asset polish, stage 3: textures for the five stylized cars.
// tools/vehicle_polish.py gave every car the same three materials – VehicleBody (paint, each car its own colour),
// VehicleParts (tyres, rims, trim, grille, underbody, seats, dash, carpet, tail lights; part colours in COLOR_0) and
// VehicleMetal (chrome) – plus UVs and grime vertex colours. Here they get ONE shared set of textures each, loaded once
// for the whole fleet (three sets, nine textures). The materials stay the car's own, so each keeps its paint colour.
//   base  colour detail × material colour × COLOR_0      orm  G roughness, B metalness      nrm  normal map
// Sizes: 512 px on desktop, 256 px on phones. Phone Low / Medium (stripMaps) keep only the colour map with flat
// roughness / metalness; Ultra-Low (stripPBR) leaves the cars as they load (still part-coloured by COLOR_0).
import * as THREE from 'three';

const DIR = './models/textures/vehicles/';
const SETS = {   // material → texture set, flat values for the colour-map-only tier, normal strength
  VehicleBody:  { set: 'VehiclePaint', rough: 0.45, metal: 0.3, normal: 0.6 },
  VehicleParts: { set: 'VehicleParts', rough: 0.76, metal: 0.0, normal: 0.7 },
  VehicleMetal: { set: 'VehicleMetal', rough: 0.3,  metal: 0.85, normal: 0.4 },
};
const cache = new Map();   // file → Texture (shared by every car)
let texLoader = null;

function tex(file, srgb, aniso) {
  if (cache.has(file)) return cache.get(file);
  const t = (texLoader ??= new THREE.TextureLoader()).load(DIR + file);
  t.wrapS = t.wrapT = THREE.RepeatWrapping; t.anisotropy = aniso; t.colorSpace = srgb ? THREE.SRGBColorSpace : THREE.NoColorSpace;
  cache.set(file, t);
  return t;
}

/** put the shared vehicle textures on a loaded stylized car's materials (meshes with the polish UVs only) */
export function skinVehicle(root, loader) {
  if (loader?.stripPBR) return root;
  const size = loader?.mobile ? 256 : 512, aniso = loader?.anisotropy ?? 4, lite = !!loader?.stripMaps, done = new Set();
  root.traverse((o) => {
    if (!o.isMesh || !o.geometry.attributes.uv) return;
    for (const m of Array.isArray(o.material) ? o.material : [o.material]) {
      const S = SETS[m?.name];
      if (!S || done.has(m)) continue;
      done.add(m);
      m.map = tex(`${S.set}_${size}_base.jpg`, true, aniso);
      m.vertexColors = !!o.geometry.attributes.color;
      if (lite) { m.roughness = S.rough; m.metalness = S.metal; }
      else {
        const orm = tex(`${S.set}_${size}_orm.jpg`, false, aniso);
        m.roughnessMap = orm; m.metalnessMap = orm; m.roughness = 1; m.metalness = 1;
        m.normalMap = tex(`${S.set}_${size}_nrm.jpg`, false, aniso); m.normalScale.setScalar(S.normal);
      }
      m.needsUpdate = true;
    }
  });
  return root;
}
