// GunSkins.js – v2.3 asset polish, stage 2: textures for the 29 arsenal guns.
// Every gun uses the same five materials (GunmetalSteel, TacticalPolymer, MilitaryODTan, WalnutWood, BrushedChrome),
// so each gets ONE shared textured material here, reused by every gun that loads: a whole arsenal costs at most five
// materials and fifteen textures, loaded the first time a gun with that material is equipped.
//   base  colour detail × the material colour (×1/0.7 to balance the 0.7 wear baseline in COLOR_0)
//   orm   G roughness, B metalness (absolute – the factors are 1)
//   nrm   tangent-space normal map (three.js derives tangents itself)
// Sizes: 512 px on desktop, 256 px on phones. Phone Low / Medium (stripMaps) keep only the colour map and use flat
// roughness / metalness; Ultra-Low (stripPBR) leaves the gun's own untextured material alone.
// The UVs and the wear vertex colours were added to the .glb files by tools/gun_polish.py.
import * as THREE from 'three';

const DIR = './models/textures/guns/';
const SETS = {
  GunmetalSteel:   { rough: 0.42, metal: 0.82, normal: 0.55 },
  TacticalPolymer: { rough: 0.66, metal: 0.0,  normal: 0.8 },
  MilitaryODTan:   { rough: 0.52, metal: 0.12, normal: 0.45 },
  WalnutWood:      { rough: 0.56, metal: 0.0,  normal: 0.6 },
  BrushedChrome:   { rough: 0.22, metal: 0.95, normal: 0.35 },
  CrowbarRed:      { rough: 0.5,  metal: 0.15, normal: 0.5 },    // v2.3d: the starting crowbar
  // v2.3e finishes: a recoloured set (colour from the .glb, tools/gun_polish.py VARIANT) on a shared texture set
  BluedSteel:      { tex: 'GunmetalSteel',   rough: 0.36, metal: 0.82, normal: 0.55 },
  ParkerizedSteel: { tex: 'GunmetalSteel',   rough: 0.6,  metal: 0.55, normal: 0.7 },
  PolymerFDE:      { tex: 'TacticalPolymer', rough: 0.62, metal: 0.0,  normal: 0.8 },
  PolymerOD:       { tex: 'TacticalPolymer', rough: 0.64, metal: 0.0,  normal: 0.8 },
  PolymerGrey:     { tex: 'TacticalPolymer', rough: 0.62, metal: 0.0,  normal: 0.8 },
  CerakoteFDE:     { tex: 'MilitaryODTan',   rough: 0.5,  metal: 0.1,  normal: 0.45 },
};
const shared = new Map();   // material name → MeshStandardMaterial
let texLoader = null;

const texCache = new Map();   // v2.3e: finishes share their base set's textures
function tex(file, srgb, aniso) {
  if (texCache.has(file)) return texCache.get(file);
  const t = (texLoader ??= new THREE.TextureLoader()).load(DIR + file); texCache.set(file, t);
  t.wrapS = t.wrapT = THREE.RepeatWrapping; t.anisotropy = aniso; t.colorSpace = srgb ? THREE.SRGBColorSpace : THREE.NoColorSpace;
  return t;
}

function skinFor(src, loader) {
  const name = src.name, S = SETS[name];
  if (!S || loader?.stripPBR) return null;
  if (shared.has(name)) return shared.get(name);
  const size = loader?.mobile ? 256 : 512, aniso = loader?.anisotropy ?? 4, lite = !!loader?.stripMaps, set = S.tex ?? name;
  const m = new THREE.MeshStandardMaterial({
    name, color: src.color.clone().multiplyScalar(1 / 0.7), vertexColors: true,
    map: tex(`${set}_${size}_base.jpg`, true, aniso),
    roughness: lite ? S.rough : 1, metalness: lite ? S.metal : 1,
    envMapIntensity: src.envMapIntensity ?? 1,
  });
  if (!lite) {
    const orm = tex(`${set}_${size}_orm.jpg`, false, aniso);
    m.roughnessMap = orm; m.metalnessMap = orm;
    m.normalMap = tex(`${set}_${size}_nrm.jpg`, false, aniso); m.normalScale.setScalar(S.normal);
  }
  shared.set(name, m);
  return m;
}

/** swap a loaded gun's materials for the shared textured ones (only meshes that carry the polish UVs) */
export function skinGun(root, loader) {
  root.traverse((o) => {
    if (!o.isMesh || !o.geometry.attributes.uv) return;
    const mats = Array.isArray(o.material) ? o.material : [o.material];
    const next = mats.map((mt) => skinFor(mt, loader) ?? mt);
    o.material = Array.isArray(o.material) ? next : next[0];
  });
  return root;
}
