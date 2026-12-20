// SafeZones.js – v2.5c: minimum exclusion radii around every CLAIMABLE base (the home sites you can move to, the
// Route 9 Garage outpost, the five rural sheds). Plague Hearts may not sit inside SAFE.heart of one, and the children a
// heart calls (its waves) are never dropped inside SAFE.wave of one – they arrive from outside and have to walk in.
//
// Why: v2.0–v2.5b put the Depot heart 10 m from the Route 9 Garage, so claiming the garage (no spawns within 30 m)
// still had a heart, its two guards and its waves standing in the forecourt. The heart now sits in an Eastside lot
// (104 m away) and these rules stop it happening again: enforceHearts() checks every heart at boot and pushes any
// offender straight out along the base → heart line (logging it), and pushOut() is applied to every wave position.
// Ambient spawns already respect claimed outposts (ZombieManager.safeZones); MIN_CLAIMED makes sure every claimed
// outpost blocks at least that radius.
export const SAFE = { heart: 55, wave: 40 };
export const MIN_CLAIMED = 30;

/** the claimable bases as plain points */
export function claimableBases({ CITY, house, outpost }) {
  const L = (id) => CITY.OUTER_LANDMARKS.find((l) => l.id === id);
  const out = [];
  if (house) out.push({ id: 'safehouse', x: house.x, z: house.z });
  if (CITY.ENTERABLE?.precinct) out.push({ id: 'precinct', x: CITY.ENTERABLE.precinct.x, z: CITY.ENTERABLE.precinct.z });
  for (const id of ['mill', 'ranger', 'farmhouse']) { const l = L(id); if (l) out.push({ id, x: l.x, z: l.z }); }
  if (outpost) out.push({ id: 'outpost', x: outpost.x, z: outpost.z });
  for (const p of CITY.POIS ?? []) if (p.kind === 'shed') out.push({ id: p.id, x: p.x, z: p.z });
  return out;
}

/** nearest base and its distance */
export function nearestBase(x, z, bases) {
  let best = null, d = Infinity;
  for (const b of bases) { const k = Math.hypot(b.x - x, b.z - z); if (k < d) { d = k; best = b; } }
  return { base: best, d };
}

/** push (x, z) radially out of every base's radius r (a few passes for overlapping zones) → { x, z, moved } */
export function pushOut(x, z, bases, r) {
  let moved = false;
  for (let pass = 0; pass < 4; pass++) {
    let any = false;
    for (const b of bases) {
      const dx = x - b.x, dz = z - b.z, d = Math.hypot(dx, dz);
      if (d >= r) continue;
      const ux = d > 1e-3 ? dx / d : 1, uz = d > 1e-3 ? dz / d : 0;
      x = b.x + ux * (r + 0.5); z = b.z + uz * (r + 0.5); any = moved = true;
    }
    if (!any) break;
  }
  return { x, z, moved };
}

/** check every heart spot at boot; offenders are pushed out and reported (the data should never need it) */
export function enforceHearts(spots, bases, r = SAFE.heart, log = console.warn) {
  const report = [];
  for (const h of spots) {
    const { base, d } = nearestBase(h.x, h.z, bases);
    if (d >= r) continue;
    const p = pushOut(h.x, h.z, bases, r);
    report.push({ id: h.id, from: [h.x, h.z], to: [p.x, p.z], base: base.id, d });
    log?.(`SafeZones: heart "${h.id}" was ${d.toFixed(1)} m from ${base.id} – moved to ${p.x.toFixed(1)}, ${p.z.toFixed(1)}`);
    h.x = p.x; h.z = p.z;
  }
  return report;
}
