// Survivors.js – v2.9 (Phase B1): survivor skills, quirks, beds and the morale rules – pure data + functions, no Three.js.
//
//   Skills (State of Decay's four): Cardio, Wits, Fighting, Shooting – 0..7 stars each, raised by doing the thing:
//     Cardio   sprinting                 → +3 % max stamina, −3 % sprint drain per star
//     Wits     searching crates          → +6 % search speed per star
//     Fighting melee kills               → +4 % melee damage, −4 % weapon wear per star
//     Shooting gun kills (guards too)    → −5 % gun spread per star; guards / followers hit +4 % more often per star
//   Quirks: one per survivor, a small effect. Marcus, Lena and Jesse always have the same ones; everyone else's quirk
//   and starting skills come from a hash of their id, so they never change between loads.
//   Beds: the home base (+ Sleeping Area level) sets how many people the community can house; one extra person fits
//   (overcrowded: −5 morale each dawn). Ceiling 14. The player can set a lower cap.
//   Morale is QuestSystem's (0..100, drifts to 50 each dawn – unchanged); moraleDawn() adds the community reasons.
//
//   Save (`cm`, delta-only – absent until something differs from these defaults):
//     { v: 1, cap?: n, s?: { <id>: { k: [c, w, f, s], x: [c, w, f, s], j?: job } }, o?: [names offered] }   (k = stars, x = progress, j = job at home)

/** v2.9.7: a first name for buttons – “Dr. Ruth Okafor” → “Dr. Ruth”, never a bare “Dr.” */
export function shortName(n = '') { const w = String(n).split(' '); return /\.$/.test(w[0]) && w[1] ? `${w[0]} ${w[1]}` : w[0]; }

export const SKILLS = {
  c: { name: 'Cardio', desc: '+3 % max stamina and −3 % sprint drain per star' },
  w: { name: 'Wits', desc: '+6 % search speed per star' },
  f: { name: 'Fighting', desc: '+4 % melee damage and −4 % weapon wear per star' },
  s: { name: 'Shooting', desc: '−5 % gun spread per star · guards hit more often' },
};
export const SKILL_IDS = ['c', 'w', 'f', 's'];
export const MAX_STAR = 7;
/** progress needed to go from n stars to n + 1 (kills, searches, 10 s of sprinting each count 1) */
export const XP_NEED = [6, 10, 16, 24, 34, 46, 60];

export const QUIRKS = {
  nightowl:  { name: 'Night Owl', good: true, desc: 'At night: searches 10 % faster and sprinting drains 10 % less' },
  irongut:   { name: 'Iron Gut', good: true, desc: 'Eats half as much – upkeep counts them as ½ Food' },
  calm:      { name: 'Calm', good: true, desc: 'Steadies everyone: +2 morale each dawn' },
  tough:     { name: 'Tough', good: true, desc: 'Trauma builds 25 % slower' },
  hothead:   { name: 'Hothead', good: false, desc: 'Picks fights: −2 morale each dawn' },
  insomniac: { name: 'Insomniac', good: false, desc: 'Sleeps badly: fatigue recovers 40 % slower at base' },
  clumsy:    { name: 'Clumsy', good: false, desc: 'Fumbles: searching takes 15 % longer' },
  coward:    { name: 'Coward', good: false, desc: 'On guard, falls back inside at 50 health instead of 30' },
};
export const QUIRK_IDS = Object.keys(QUIRKS);

/** the starting three – fixed, story-fitting (old saves and new games alike) */
export const STARTERS = {
  marcus: { q: 'irongut', k: [1, 2, 3, 1] },   // tow-yard mechanic: eats what's there, swings a wrench
  lena:   { q: 'calm', k: [1, 3, 1, 1] },      // ER resident: steady, notices things
  jesse:  { q: 'nightowl', k: [3, 1, 1, 2] },  // cross-country coach: runs at dawn and dusk
};

/** stable 32-bit hash of a string */
export function hashId(id = '') { let h = 2166136261; for (const ch of String(id)) { h ^= ch.charCodeAt(0); h = Math.imul(h, 16777619) >>> 0; } return h >>> 0; }

/** the profile a survivor has before they have done anything: { q, k: [c, w, f, s] } */
export function defaultProfile(id) {
  if (STARTERS[id]) return { q: STARTERS[id].q, k: [...STARTERS[id].k] };
  const h = hashId(id);
  return { q: QUIRK_IDS[h % QUIRK_IDS.length], k: SKILL_IDS.map((_, i) => (h >>> (5 + i * 3)) % 4) };   // 0..3 stars each
}

/** give a survivor its skills / quirk if it has none yet (new game, old save, a recruit) */
export function ensureProfile(s) {
  if (!s) return s;
  const d = defaultProfile(s.id);
  if (!s.quirk || !QUIRKS[s.quirk]) s.quirk = d.q;
  if (!s.sk) s.sk = { c: d.k[0], w: d.k[1], f: d.k[2], s: d.k[3] };
  if (!s.xp) s.xp = { c: 0, w: 0, f: 0, s: 0 };
  if (!s.job) s.job = 'guard';   // v2.9.2
  return s;
}

/** add skill progress; returns the number of stars gained (0 most of the time) */
export function addXP(s, skill, amount) {
  if (!s?.sk || !(skill in s.sk) || !(amount > 0)) return 0;
  let up = 0;
  s.xp[skill] = (s.xp[skill] ?? 0) + amount;
  while (s.sk[skill] < MAX_STAR && s.xp[skill] >= XP_NEED[s.sk[skill]]) { s.xp[skill] -= XP_NEED[s.sk[skill]]; s.sk[skill]++; up++; }
  if (s.sk[skill] >= MAX_STAR) s.xp[skill] = 0;
  return up;
}

/** what a survivor's skills + quirk do right now. env = { night: 0..1, morale: 0..100 } */
export function skillMods(s, env = {}) {
  const k = s?.sk ?? { c: 0, w: 0, f: 0, s: 0 }, q = s?.quirk, night = (env.night ?? 0) > 0.5;
  return {
    stamina: 1 + 0.03 * k.c,
    drain: (1 - 0.03 * k.c) * (q === 'nightowl' && night ? 0.9 : 1),
    search: (1 + 0.06 * k.w) * (q === 'nightowl' && night ? 1.1 : 1) * (q === 'clumsy' ? 1 / 1.15 : 1),
    damage: 1 + 0.04 * k.f,
    wear: 1 - 0.04 * k.f,
    spread: 1 - 0.05 * k.s,
    aim: 1 + 0.04 * k.s,          // guards / followers: hit chance multiplier
    trauma: q === 'tough' ? 0.75 : 1,
    rest: q === 'insomniac' ? 0.6 : 1,
    retreat: q === 'coward' ? 50 : 30,
    food: q === 'irongut' ? 0.5 : 1,
  };
}

// ---------------------------------------------------------------------------------------------------------- beds
export const CEILING = 14;
/** beds at each home: base + per Sleeping Area level */
export const HOME_BEDS = { safehouse: [4, 1], farmhouse: [5, 1], ranger: [5, 1], waterfront: [6, 2], precinct: [6, 2] };
export function beds(homeId = 'safehouse', sleepingLevel = 0, extra = 0) {
  const [b, per] = HOME_BEDS[homeId] ?? HOME_BEDS.safehouse;
  return Math.min(CEILING, b + per * Math.max(0, Math.min(3, sleepingLevel | 0)) + (extra | 0));
}
/** how many living survivors the community can hold: beds + one overcrowded, never above the ceiling or the player's cap */
export function communityLimit(bedCount, playerCap = null) {
  let n = Math.min(CEILING, bedCount + 1);
  if (Number.isFinite(playerCap) && playerCap >= 1) n = Math.min(n, playerCap);
  return n;
}

// ---------------------------------------------------------------------------------------------------------- morale
/** morale bands (QuestSystem.morale 0..100) */
export function moraleBand(m) {
  if (m >= 75) return { id: 'thriving', name: 'Thriving', desc: '+10 % skill gain · +25 % fatigue recovery at base' };
  if (m >= 40) return { id: 'steady', name: 'Steady', desc: 'No effect' };
  if (m >= 20) return { id: 'unhappy', name: 'Unhappy', desc: 'Guards and followers shoot 10 % worse' };
  return { id: 'breaking', name: 'Breaking', desc: 'Each dawn someone may pack up and leave' };
}
/** the community's reasons at dawn → [{ n, why }] (ctx: living survivors, beds, food after upkeep, shortfalls, levels) */
export function moraleDawn(ctx) {
  const out = [], add = (n, why) => { if (n) out.push({ n, why }); };
  const living = ctx.living ?? [], L = living.length;
  if (ctx.foodShort) add(-Math.round(15 * (1 - 0.25 * (ctx.storage ?? 0))), 'not enough food');   // v2.9.4: Storage softens it
  if (ctx.matShort) add(-5, 'facilities falling apart');
  if (!ctx.foodShort && (ctx.foodLeft ?? 0) >= 2 * Math.max(1, ctx.foodNeed ?? L)) add(2, 'well fed');
  const over = Math.max(0, L - (ctx.beds ?? L));
  if (over) add(-5 * over, over === 1 ? 'overcrowded (1 without a bed)' : `overcrowded (${over} without a bed)`);
  else if ((ctx.beds ?? 0) - L >= 2) add(2, 'room to breathe');
  const calm = living.filter((s) => s.quirk === 'calm').length, hot = living.filter((s) => s.quirk === 'hothead').length;
  if (calm) add(Math.min(4, 2 * calm), calm === 1 ? 'a calm head' : 'calm heads');
  if (hot) add(-Math.min(4, 2 * hot), hot === 1 ? 'a hothead picking fights' : 'hotheads picking fights');
  if ((ctx.sleeping ?? 0) >= 2) add(1, 'decent beds');
  if (ctx.cooks >= 1) add(Math.min(2 + (ctx.kitchen ?? 0), Math.floor(ctx.cooks * (1 + 0.5 * (ctx.kitchen ?? 0)))), 'hot meals');   // v2.9.2: the Cook job · v2.9.4: + the Kitchen
  if (ctx.latrine > 0) add(Math.min(2, ctx.latrine), 'clean water');   // v2.9.4: Latrine & Water
  return out;
}
/** food upkeep with Iron Gut (½ each), rounded up – 0 when nobody is alive */
export function foodNeed(living) { const n = living.reduce((a, s) => a + skillMods(s).food, 0); return Math.ceil(n - 1e-9); }


// ---------------------------------------------------------------------------------------------------------- recruits (v2.9.1 Phase B2)
/** the ten radio regulars (they come first, in order) – then generated people; nobody is offered twice in one game */
export const PEOPLE = [
  { name: 'Tomás Vega', trait: 'Mechanic', bio: 'Kept the county snowplows running. Can fix almost anything with wire.' },
  { name: 'Aisha Grant', trait: 'Medic', bio: 'Paramedic out of Harlow. Has seen worse than this — just not as often.' },
  { name: 'Wade Pruitt', trait: 'Runner', bio: 'Delivered mail on Route 9 for twenty years. Knows every back road.' },
  { name: 'Mei Lin Ross', trait: 'Medic', bio: 'Veterinary nurse. Steady hands, steadier nerves.' },
  { name: 'Darnell Okafor', trait: 'Mechanic', bio: 'Ran the hardware store. Still carries the keys to it.' },
  { name: 'Kaylee Burke', trait: 'Runner', bio: 'High-school sprinter who outran the first wave and never stopped.' },
  { name: 'Hank Sorensen', trait: 'Mechanic', bio: 'Retired lineman. Climbed poles in ice storms for a living.' },
  { name: 'Rosa Delgado', trait: 'Runner', bio: 'Trail guide. Reads tracks — theirs and ours.' },
  { name: 'Eli Whitfield', trait: 'Medic', bio: 'Pharmacy tech who emptied the shelves before the looters did.' },
  { name: 'Grace Pham', trait: 'Mechanic', bio: 'Small-engine repair. Swears at carburettors until they work.' },
];
const FIRST = ['Abby', 'Ben', 'Carla', 'Dante', 'Erin', 'Felix', 'Gwen', 'Hector', 'Iris', 'Jonah', 'Kira', 'Luis', 'Maddie', 'Nate', 'Opal',
  'Pete', 'Quinn', 'Ruth', 'Sam', 'Tess', 'Uma', 'Victor', 'Wren', 'Xavier', 'Yara', 'Zeke', 'Bonnie', 'Cyrus', 'Dottie', 'Emmett'];
const LAST = ['Adler', 'Baptiste', 'Castro', 'Doyle', 'Ellison', 'Finch', 'Garza', 'Holloway', 'Ibarra', 'Jensen', 'Kowalski', 'Lindqvist',
  'Moreau', 'Nakamura', 'Oduya', 'Pryor', 'Quintero', 'Riordan', 'Salas', 'Thorne', 'Underwood', 'Varga', 'Whitlock', 'Yoon', 'Zielinski'];
/** a line of story per trait (the generated people) */
const BIOS = {
  Mechanic: ['Fixed tractors for half the valley.', 'Kept a fleet of school buses alive on duct tape.', 'Ran a tyre shop off Route 9.'],
  Medic: ['Night-shift nurse at Harlow General.', 'Army medic, two tours, one bad knee.', 'Ran first aid at the county fair every summer.'],
  Runner: ['Courier on a bicycle until the roads got bad.', 'Marathon runner who never thought it would matter.', 'Delivered pizzas — fast, and knows every street.'],
  Cook: ['Line cook at the Dockside Diner.', 'Fed a family of nine on nothing for years.', 'Ran the church soup kitchen.'],
  Gardener: ['Grew prize pumpkins two years running.', 'Worked the orchards up past Oakridge.', 'Kept bees, chickens and a vegetable patch.'],
  Builder: ['Framed houses for twenty years.', 'Roofer. Not scared of heights or hard work.', 'Poured concrete for the new overpass.'],
  'Radio Ham': ['Licensed ham operator; built his own antenna.', 'Dispatcher for the county sheriff.', 'Late-night DJ on the valley station.'],
  Marksman: ['Competition shooter with a shelf of trophies.', 'Hunted deer every fall since she was twelve.', 'Range officer at the gun club.'],
  Scrapper: ['Ran the scrapyard. Knows where everything useful hides.', 'Picked through foreclosures for a living.', 'Flea-market picker with a sharp eye.'],
  Lookout: ['Fire-tower watcher in the summers.', 'Night security guard at the depot.', 'Birdwatcher with binoculars and patience.'],
};
export const NEW_TRAITS = ['Cook', 'Gardener', 'Builder', 'Radio Ham', 'Marksman', 'Scrapper', 'Lookout'];
/** the next person to offer (radio call, flare, holdout): a regular nobody has met yet, else a generated name that is free.
 *  taken = names already in the community (alive, dead or gone) or offered before; r = a 0..1 roll */
export function nextPerson(taken, r = Math.random) {
  const t = taken instanceof Set ? taken : new Set(taken ?? []);
  const reg = PEOPLE.find((p) => !t.has(p.name));
  if (reg && r() < 0.6) return { ...reg };
  for (let k = 0; k < 400; k++) {
    const name = `${FIRST[Math.floor(r() * FIRST.length) % FIRST.length]} ${LAST[Math.floor(r() * LAST.length) % LAST.length]}`;
    if (t.has(name)) continue;
    const traits = ['Mechanic', 'Medic', 'Runner', ...NEW_TRAITS], trait = traits[Math.floor(r() * traits.length) % traits.length];
    const bios = BIOS[trait] ?? BIOS.Runner;
    return { name, trait, bio: bios[Math.floor(r() * bios.length) % bios.length] };
  }
  return reg ? { ...reg } : null;
}
/** the card the player sees before deciding: trait, quirk and starting skills come from the person's id, so what the
 *  card shows is exactly what joins */
export function preview(person) { const d = defaultProfile(person.id); return { quirk: d.q, k: d.k }; }


// ---------------------------------------------------------------------------------------------------------- base jobs (v2.9.2 Phase B3)
/** what someone at home does. needs(ctx) → null or why not (ctx: { infirmary, workshop, plots }); trait = the specialist
 *  who counts double; at = where they stand, in the safehouse's frame (front = +Z; inside floor ≈ 0.6) – 'hidden' = indoors
 *  out of sight; 'garden' = the garden plots */
export const JOBS = {
  guard:    { name: 'Guard', desc: 'Holds a post round the house and shoots anything that comes close' },
  rest:     { name: 'Rest', desc: 'Sleeps it off indoors: fatigue and trauma recover twice as fast', at: 'hidden' },
  medic:    { name: 'Medic', trait: 'Medic', desc: 'Everyone at home heals Trauma 50 % faster', needs: (c) => (c.infirmary > 0 ? null : 'needs an Infirmary'), at: [-3.2, 0.6, -2.2] },
  mechanic: { name: 'Mechanic', trait: 'Mechanic', desc: 'Repairs your crowbar faster and fixes vehicles parked at home', needs: (c) => (c.workshop > 0 ? null : 'needs a Workshop'), at: [6.6, 0, -2.4] },
  gardener: { name: 'Gardener', trait: 'Gardener', desc: '+1 Food at dawn from the garden plots', needs: (c) => (c.plots > 0 ? null : 'needs garden plots'), at: 'garden' },
  cook:     { name: 'Cook', trait: 'Cook', desc: 'The community eats 1 Food less each dawn (never below half) · +1 morale', at: [3.2, 0.6, -2.4] },
  builder:  { name: 'Builder', trait: 'Builder', desc: 'One more pair of hands for yard and facility work', at: [-6.2, 0, 0.8] },
  radio:    { name: 'Radio operator', trait: 'Radio Ham', desc: 'Radio calls, traders and distress calls come 25 % sooner', at: [-3.2, 0.6, 2.0] },
};
export const JOB_IDS = Object.keys(JOBS);
/** can survivor-at-home take this job? → null or the reason */
export function jobBlocked(job, ctx = {}) { const J = JOBS[job]; if (!J) return 'unknown job'; return J.needs ? J.needs(ctx) : null; }
/** a job's strength at home: each worker on it counts 1, its specialist 2 (Unhappy: × 0.75 – people drag their feet) */
export function jobPower(survivors, job, morale = 50) {
  const J = JOBS[job]; let n = 0;
  for (const s of survivors) if (s.status === 'base' && (s.job ?? 'guard') === job) n += J?.trait && s.trait === J.trait ? 2 : 1;
  return morale < 40 ? n * 0.75 : n;
}
/** Auto-assign: specialists to their job (when the base can use it), the badly hurt or worn out to Rest, everyone else
 *  on guard – and at least a third of the people at home stay on guard. Returns { id: job }. */
export function autoAssign(survivors, ctx = {}, maxHealth = () => 100) {
  const home = survivors.filter((s) => s.status === 'base' && s.job !== 'outpost' && s.job !== 'run'), out = {};   // v2.9.3: outpost duty is set in Outposts
  const keepGuards = home.length >= 2 ? Math.ceil(home.length / 3) : home.length;
  for (const s of home) out[s.id] = 'guard';
  const hurt = (s) => s.health < 0.5 * maxHealth(s) || (s.fatigue ?? 0) > 40;
  const spec = home.filter((s) => !hurt(s)).map((s) => [s, JOB_IDS.find((j) => JOBS[j].trait === s.trait && !jobBlocked(j, ctx))]).filter(([, j]) => j);
  const free = () => home.filter((s) => out[s.id] === 'guard').length;
  for (const s of home.filter(hurt)) if (free() > keepGuards) out[s.id] = 'rest';
  for (const [s, j] of spec) if (out[s.id] === 'guard' && free() > keepGuards) out[s.id] = j;
  return out;
}

// ---------------------------------------------------------------------------------------------------------- dawn events (v2.9.6 Phase B7)
/** what happens in the community overnight – at most one of each kind a day, so the radio never spams a small screen:
 *  { kind: 'argument', a, b } when a Hothead at home has someone to fight with (40 %); { kind: 'crisis' } the first dawn
 *  morale is under 20; { kind: 'thriving' } the first dawn it is 75+. state = { crisis, thriving } (flags kept by main.js) */
export function dawnEvents(living, morale, state = {}, r = Math.random) {
  const out = [], home = living.filter((s) => s.status === 'base' && s.job !== 'run' && s.job !== 'outpost');
  const hot = home.filter((s) => s.quirk === 'hothead');
  if (hot.length && home.length >= 2 && r() < 0.4) {
    const a = hot[Math.floor(r() * hot.length) % hot.length], others = home.filter((s) => s !== a), b = others[Math.floor(r() * others.length) % others.length];
    out.push({ kind: 'argument', a, b });
  }
  if (morale < 20 && !state.crisis) out.push({ kind: 'crisis' });
  if (morale >= 75 && !state.thriving) out.push({ kind: 'thriving' });
  return out;
}

// ---------------------------------------------------------------------------------------------------------- save
/** the `cm` record, or undefined when nothing differs from the defaults (delta-only) */
export function serializeCM(survivors, cap = null, offered = null) {
  const s = {};
  for (const v of survivors) {
    if (!v.sk) continue;
    const d = defaultProfile(v.id), k = SKILL_IDS.map((id) => v.sk[id] | 0), x = SKILL_IDS.map((id) => Math.round((v.xp?.[id] ?? 0) * 10) / 10);
    const j = v.job && v.job !== 'guard' && JOBS[v.job] ? v.job : null;   // v2.9.2: their job at home (guard = default, not written)
    // v2.9.5 (B6): injury, infection, the hour they turn, a scavenging run under way – only what is set
    const a = { ...((v.inf ?? 0) > 0 ? { i: Math.round(v.inf * 10) / 10 } : {}), ...(Number.isFinite(v.turnAt) ? { t: Math.round(v.turnAt * 100) / 100 } : {}), ...(v.injured ? { n: 1 } : {}),
      ...(v.run ? { r: { f: v.run.f, u: Math.round(v.run.u * 100) / 100, g: v.run.g ? 1 : 0, p: v.run.prev ?? 'guard' } } : {}) };
    const hasA = Object.keys(a).length > 0;
    if (k.every((n, i) => n === d.k[i]) && x.every((n) => n === 0) && !j && !hasA) continue;
    s[v.id] = { k, x, ...(j ? { j } : {}), ...(hasA ? { a } : {}) };
  }
  const has = Object.keys(s).length > 0, capOk = Number.isFinite(cap) && cap >= 1, o = offered ? [...offered] : [];
  if (!has && !capOk && !o.length) return undefined;
  return { v: 1, ...(capOk ? { cap } : {}), ...(has ? { s } : {}), ...(o.length ? { o } : {}) };   // o (v2.9.1): names already offered
}
/** apply a `cm` record (missing → defaults) to the survivors; returns the player's cap or null */
export function restoreCM(survivors, d) {
  for (const v of survivors) { delete v.sk; delete v.xp; v.job = 'guard'; v.inf = 0; v.turnAt = undefined; v.injured = false; v.run = undefined; ensureProfile(v); }
  if (!d || typeof d !== 'object') return null;
  for (const v of survivors) {
    const r = d.s?.[v.id]; if (!r) continue;
    if (typeof r.j === 'string' && JOBS[r.j]) v.job = r.j;   // v2.9.2
    const A = r.a; if (A && typeof A === 'object') {   // v2.9.5
      if (Number.isFinite(A.i)) v.inf = Math.max(0, Math.min(100, A.i));
      if (Number.isFinite(A.t)) v.turnAt = A.t;
      if (A.n) v.injured = true;
      if (A.r && typeof A.r.f === 'string' && Number.isFinite(A.r.u)) { v.run = { f: A.r.f, u: A.r.u, g: A.r.g ? 1 : 0, prev: JOBS[A.r.p] ? A.r.p : 'guard' }; v.job = 'run'; }
    }
    SKILL_IDS.forEach((id, i) => {
      v.sk[id] = Math.max(0, Math.min(MAX_STAR, Number(r.k?.[i]) | 0));
      v.xp[id] = Math.max(0, Number(r.x?.[i]) || 0);
    });
  }
  return Number.isFinite(d.cap) && d.cap >= 1 ? Math.min(CEILING, d.cap | 0) : null;
}
/** the names a save says were already offered (v2.9.1) */
export function offeredFrom(d) { return new Set(Array.isArray(d?.o) ? d.o.filter((n) => typeof n === 'string') : []); }
