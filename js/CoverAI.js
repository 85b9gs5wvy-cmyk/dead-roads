// CoverAI.js – v2.5g (Step 5): Black Pine's raider guns, line of sight, wall ray test and "get behind something"
// cover AI, ported from staging/blackpine/cover-ai.bp.js. Pure: no three.js. nemesistest runs the staged original in a
// sandbox and checks blockDist / sees / the cover choice / the gun numbers match.
//
//   blockDist(ray, world)  exact ray-vs-box test (thin walls can't be skipped) + terrain sampled every 0.6 m.
//       world.boxes takes Black Pine boxes {x0,x1,z0,z1,y,h | found,top} and Dead Roads collider boxes
//       {box:{min,max}, inverse:{elements}, cx, cz, reach, ...} (oriented: the ray is taken into the box's frame).
//   sees(a, b, world)      turretSees: eye 1.2 m above a, chest 1.15 m above b.
//   coverDecide(e, cands, world, now, rng)   aiCover without the barricade drop (deferred): under fire with a clear
//       line → walk to the nearest spot behind something that blocks the shooter, hold 3.5–6 s, peek, repeat.
//   wallCover(e, colliders) Dead Roads' candidates: real walls, cars and barricades ≥ 1 m tall within 14 m, the spot
//       0.8 m past the far face from the shooter.
//   RGUN / gunAcc / gunPref Black Pine's raider gun table and its accuracy fall-off and preferred range.

export const RGUN = { pistol: { dmg: 6, rate: 0.85, range: 30, mag: 12, acc: 0.42, len: 0.3 }, revolver: { dmg: 10, rate: 1.25, range: 34, mag: 6, acc: 0.48, len: 0.38 }, shotgun: { dmg: 15, rate: 1.5, range: 17, mag: 6, acc: 0.62, len: 0.7 }, pump: { dmg: 17, rate: 1.2, range: 20, mag: 6, acc: 0.64, len: 0.74 }, smg: { dmg: 4, rate: 0.14, range: 26, mag: 25, acc: 0.3, len: 0.45 }, thompson: { dmg: 5.5, rate: 0.15, range: 32, mag: 20, acc: 0.34, len: 0.52 }, sar: { dmg: 9, rate: 0.36, range: 48, mag: 16, acc: 0.42, len: 0.76 }, rifle: { dmg: 12, rate: 0.8, range: 62, mag: 10, acc: 0.45, len: 0.85 }, ak: { dmg: 6.5, rate: 0.16, range: 48, mag: 30, acc: 0.36, len: 0.8 } };
/** gunSiege's hit chance at distance dp */
export const gunAcc = (G, dp, accK = 1) => Math.max(0.1, G.acc * (1 - dp / (G.range * 1.2))) * (accK || 1);
/** gunSiege's preferred fighting distance */
export const gunPref = (G, role) => G.range * (role === 'marksman' ? 0.62 : 0.45);
/** gunSiege's shot cadence: next shot after rate × (0.9…1.3) */
export const gunGap = (G, rng = Math.random) => G.rate * (0.9 + rng() * 0.4);

const BIG = 1e9;
const sl = (o, d, lo, hi) => { if (Math.abs(d) < 1e-9) return o > lo && o < hi ? [-BIG, BIG] : null; const a = (lo - o) / d, b = (hi - o) / d; return a < b ? [a, b] : [b, a]; };

/** how far along the (unit) ray it gets before terrain or a wall stops it (≤ max) */
export function blockDist(ox, oy, oz, dx, dy, dz, max, world) {
  let best = max;
  const H = world.H;
  if (H) for (let u = 0.6; u < best; u += 0.6) { const x = ox + dx * u, y = oy + dy * u, z = oz + dz * u; if (y < H(x, z) - 0.05) { best = u; break; } }
  const x1 = ox + dx * best, z1 = oz + dz * best;
  const minX = Math.min(ox, x1) - 0.2, maxX = Math.max(ox, x1) + 0.2, minZ = Math.min(oz, z1) - 0.2, maxZ = Math.max(oz, z1) + 0.2;
  for (const c of world.boxes) {
    if (c.ramp || (c.d && (c.d.open || c.d._gone))) continue;
    if (c.inverse) {   // Dead Roads oriented collider (an open door's collider is switched `off`)
      if (c.off) continue;
      if (c.cx + c.reach < minX || c.cx - c.reach > maxX || c.cz + c.reach < minZ || c.cz - c.reach > maxZ) continue;
      const e = c.inverse.elements, b = c.box;
      const lx = e[0] * ox + e[4] * oy + e[8] * oz + e[12], ly = e[1] * ox + e[5] * oy + e[9] * oz + e[13], lz = e[2] * ox + e[6] * oy + e[10] * oz + e[14];
      const ldx = e[0] * dx + e[4] * dy + e[8] * dz, ldy = e[1] * dx + e[5] * dy + e[9] * dz, ldz = e[2] * dx + e[6] * dy + e[10] * dz;
      const sx = sl(lx, ldx, b.min.x - 0.12, b.max.x + 0.12); if (!sx) continue;
      const sz = sl(lz, ldz, b.min.z - 0.12, b.max.z + 0.12); if (!sz) continue;
      const sy = sl(ly, ldy, b.min.y - 0.08, b.max.y); if (!sy) continue;
      const t0 = Math.max(0.6, sx[0], sz[0], sy[0]), t1 = Math.min(best, sx[1], sz[1], sy[1]);
      if (t0 < t1) best = t0;
      continue;
    }
    if (c.x1 < minX - 0.12 || c.x0 > maxX + 0.12 || c.z1 < minZ - 0.12 || c.z0 > maxZ + 0.12) continue;   // Black Pine's grid query, done as a bounds test
    let ylo = -BIG, yhi = BIG;
    if (c.found) { ylo = c.top - 2.45; yhi = c.top - 0.04; } else if (c.y !== undefined) { ylo = c.y - 0.08; yhi = c.y + (c.h || 3.05); }
    const sx = sl(ox, dx, c.x0 - 0.12, c.x1 + 0.12); if (!sx) continue;
    const sz = sl(oz, dz, c.z0 - 0.12, c.z1 + 0.12); if (!sz) continue;
    const sy = sl(oy, dy, ylo, yhi); if (!sy) continue;
    const t0 = Math.max(0.6, sx[0], sz[0], sy[0]), t1 = Math.min(best, sx[1], sz[1], sy[1]); if (t0 >= t1) continue;
    if (c.winWall) { for (let u = t0; u <= t1; u += 0.1) { const x = ox + dx * u, y = oy + dy * u, z = oz + dz * u; if (y > c.y + 1.02 && y < c.y + 2.22 && Math.hypot(x - c.wx, z - c.wz) < 0.52) continue; best = u; break; } }
    else best = t0;
  }
  return best;
}

/** turretSees(d, e): from 1.2 m above d to 1.15 m above e */
export function sees(d, e, world) {
  const x0 = d.x, y0 = d.y + 1.2, z0 = d.z, dx = e.x - x0, dy = (e.y || 0) + 1.15 - y0, dz = e.z - z0, L = Math.hypot(dx, dy, dz);
  if (L < 1.3) return true;
  const m = L - 0.35; return blockDist(x0, y0, z0, dx / L, dy / L, dz / L, m, world) >= m;
}

/** underFire: remember who shot and from where (cover lasts 4 s after the last shot) */
export function underFire(e, sx, sz, sy, now, H) { if (!e) return; e.fireT = now + 4; e.fx = sx; e.fz = sz; e.fy = sy == null ? (H ? H(sx, sz) : 0) : sy; }
/** a spot is cover when the shooter can't see it */
export const coverSpot = (e, x, z, world) => !sees({ x: e.fx, y: e.fy, z: e.fz }, { x, y: world.H ? world.H(x, z) : 0, z }, world);

/**
 * aiCover's decision (Black Pine: barricade spots `cands` = [{x, z}] → spot 1.25 m past it). Mutates e.cvHold / e.cvCd.
 * @returns {null | {hold:true} | {go:{x,z}} } – null: fight normally
 */
export function coverDecide(e, cands, world, now, rng = Math.random, { spotOf = null } = {}) {
  if (!(e.fireT > now) && !(e.cvHold > now)) return null;
  if (e.cvHold > now) {
    if (coverSpot(e, e.x, e.z, world)) return { hold: true };
    e.cvHold = 0; return null;
  }
  const fd = Math.hypot(e.fx - e.x, e.fz - e.z);
  if (fd < 5 || now < (e.cvCd || 0) || coverSpot(e, e.x, e.z, world)) return null;
  let best = null, bd = 14;
  for (const d of cands) {
    const s = spotOf ? spotOf(d, e) : (() => { const dx = d.x - e.fx, dz = d.z - e.fz, l = Math.hypot(dx, dz) || 1; return { x: d.x + dx / l * 1.25, z: d.z + dz / l * 1.25 }; })();
    if (!s) continue;
    const q = Math.hypot(s.x - e.x, s.z - e.z);
    if (q < bd && Math.hypot(s.x - e.fx, s.z - e.fz) > 5 && coverSpot(e, s.x, s.z, world)) { bd = q; best = s; }
  }
  if (best) { if (bd < 0.8) { e.cvHold = now + 3.5 + rng() * 2.5; e.cvCd = now + 9; return { hold: true }; } return { go: best }; }
  e.cvCd = now + 3;                    // Black Pine would set down a Wood Barricade here – deferred (no AI building in Dead Roads)
  return null;
}

/** Dead Roads cover candidates: colliders ≥ 1 m tall within `r` of e (cars, walls, barricades, crates) */
export function wallCands(e, colliders, r = 16) {
  const out = [];
  for (const c of colliders) {
    if (c.ramp || c.off || c.top - c.bottom < 1.0 || c.reach > 14) continue;
    if (Math.abs(c.cx - e.x) > r + c.reach || Math.abs(c.cz - e.z) > r + c.reach) continue;
    if (Math.hypot(c.cx - e.x, c.cz - e.z) > r + c.reach) continue;
    out.push(c);
  }
  return out;
}
/** the spot 0.8 m past the far face of collider c, seen from the shooter (OBB half-extent projected on the line) */
export function wallSpot(c, e) {
  const dx = c.cx - e.fx, dz = c.cz - e.fz, l = Math.hypot(dx, dz) || 1, ux = dx / l, uz = dz / l;
  const m = c.matrix?.elements, b = c.box;
  let half = (c.reach - 1);
  if (m && b) {
    const hx = (b.max.x - b.min.x) / 2, hz = (b.max.z - b.min.z) / 2;
    half = Math.abs(ux * m[0] + uz * m[2]) * hx + Math.abs(ux * m[8] + uz * m[10]) * hz;
  }
  return { x: c.cx + ux * (half + 0.8), z: c.cz + uz * (half + 0.8) };
}
