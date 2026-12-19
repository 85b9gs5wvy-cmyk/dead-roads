// WorldBands.js – v2.5: the open world (±2600 m) read as five bands instead of one uniform far land.
//
//   core      Old Town Core         – the central city, its districts and the three towns (Millbrook, Oakridge, Pine Creek)
//   highway   Highway Belt          – a ~140 m strip either side of the three highways and Route 9 outside the core
//   basin     Farmland Basin        – the low, open rolling land: hedgerow oaks, hay rolls, few pines, few rocks
//   ridges    Highland Ridges       – wherever the far-land ridge mask rises (and the Oakridge pine ridges): pines, boulders
//   rim       Outer Quarantine Rim  – the last 260 m before the world edge: thinning woods, the quarantine fence on the line
//
// bandAt(x, z) is pure and deterministic (FarTerrain, the map and anything else may call it freely; ~1 µs). Only
// FarTerrain uses it to build anything – the detailed core ground (Environment) is untouched, so no existing placement
// moves. BANDS[id].flora tunes FarTerrain's per-chunk scatter; bandLabels() gives one map label per band.
import * as CITY from './CityLayout.js';
import { ridgeMask } from './Environment.js';

export const BANDS = {
  core:    { name: 'Old Town Core',        flora: { tries: 1.0, pine: 0.62, oak: 0.5, rock: 0.12, hay: 0 } },
  highway: { name: 'Highway Belt',         flora: { tries: 0.55, pine: 0.7, oak: 0.48, rock: 0.05, hay: 0 } },
  basin:   { name: 'Farmland Basin',       flora: { tries: 0.75, pine: 0.8, oak: 0.44, rock: 0.05, hay: 0.12 } },
  ridges:  { name: 'Highland Ridges',      flora: { tries: 1.25, pine: 0.3, oak: 0.6, rock: 0.24, hay: 0 } },
  rim:     { name: 'Outer Quarantine Rim', flora: { tries: 0.5, pine: 0.55, oak: 0.5, rock: 0.14, hay: 0 } },
};
export const RIM = 260;            // m inside the world edge
export const FENCE_INSET = 3;      // the quarantine fence stands this far inside the edge (the invisible wall is on it)

// ---- distance to the nearest highway, on a 40 m grid (built once, lazily; capped at 200 m)
const CELL = 40, CAP = 200;
let _hd = null, _gx0 = 0, _gz0 = 0, _gn = 0;
function hwGrid() {
  if (_hd) return _hd;
  const W = CITY.WORLD_BOUNDS; _gx0 = W.x0; _gz0 = W.z0; _gn = Math.ceil((W.x1 - W.x0) / CELL) + 1;
  _hd = new Float32Array(_gn * _gn).fill(CAP);
  const pts = [];
  for (const r of CITY.ROADS ?? []) if (/^hwy/.test(r.id)) for (const s of r.samples ?? []) pts.push(s);
  const H = CITY.HIGHWAY; for (let z = H.z0; z <= H.z1; z += 10) pts.push([CITY.highwayX(z), z]);   // Route 9
  const reach = Math.ceil(CAP / CELL);
  for (const [px, pz] of pts) {
    const ci = Math.round((px - _gx0) / CELL), cj = Math.round((pz - _gz0) / CELL);
    for (let j = cj - reach; j <= cj + reach; j++) for (let i = ci - reach; i <= ci + reach; i++) {
      if (i < 0 || j < 0 || i >= _gn || j >= _gn) continue;
      const d = Math.hypot(_gx0 + i * CELL - px, _gz0 + j * CELL - pz), k = j * _gn + i;
      if (d < _hd[k]) _hd[k] = d;
    }
  }
  return _hd;
}
/** approximate distance (m, ±20) to the nearest highway, capped at 200 */
export function highwayNear(x, z) {
  const g = hwGrid(), fx = (x - _gx0) / CELL, fz = (z - _gz0) / CELL, i = Math.floor(fx), j = Math.floor(fz);
  if (i < 0 || j < 0 || i >= _gn - 1 || j >= _gn - 1) return CAP;
  const a = fx - i, b = fz - j, k = j * _gn + i;
  return (g[k] * (1 - a) + g[k + 1] * a) * (1 - b) + (g[k + _gn] * (1 - a) + g[k + _gn + 1] * a) * b;
}
/** metres to the world edge (negative outside) */
export function edgeDist(x, z) { const W = CITY.WORLD_BOUNDS; return Math.min(x - W.x0, W.x1 - x, z - W.z0, W.z1 - z); }

export function bandAt(x, z) {
  if (edgeDist(x, z) < RIM) return 'rim';
  const C = CITY.CENTRAL;
  if ((x >= C.x0 && x <= C.x1 && z >= C.z0 && z <= C.z1) || CITY.inTown(x, z, 30) || CITY.inMillbrook(x, z, 30) || CITY.inOakridge(x, z, 30)) return 'core';
  if (highwayNear(x, z) < 140) return 'highway';
  if (ridgeMask(x, z) > 0.3 || (x < -200 && CITY.outsideCounty(x, z) < 300)) return 'ridges';
  return 'basin';
}

/** one label per band for the world map: the sample nearest a preferred spot that really lies in that band */
let _labels = null;
export function bandLabels() {
  if (_labels) return _labels;
  const want = { core: [-40, 40], highway: [1500, 120], basin: [900, 1050], ridges: [-1450, 350], rim: [0, -2470] };
  _labels = [];
  for (const [id, [px, pz]] of Object.entries(want)) {
    let best = null;
    for (let r = 0; r <= 900 && !best; r += 60) for (let a = 0; a < 16; a++) {
      const x = px + Math.cos(a * Math.PI / 8) * r, z = pz + Math.sin(a * Math.PI / 8) * r;
      if (edgeDist(x, z) < 20) continue;
      if (bandAt(x, z) === id) { best = { x, z }; break; }
      if (r === 0) break;
    }
    if (best) _labels.push({ id, name: BANDS[id].name, x: best.x, z: best.z });
  }
  return _labels;
}
