// WorldSeed.js – v2.7: which world this session plays. No imports, no three.js – it must be readable before anything is built.
//
//   SEED === null   Classic: the hand-built county, exactly as before (every legacy save, every test).
//   SEED = integer  Random: WorldGen.js builds the new city, its roads, power grid and outlying sites from this number –
//                   the same seed always gives the same world, so a saved game reloads into the world it was saved in.
//
// Where the seed comes from (first match wins):
//   1. a saved game being continued: its `seed` (absent → Classic, so every pre-v2.7 save stays Classic)
//   2. New Game from the main menu: window.__GAME_OPTS.seed (MainMenu.js – null for a Classic world)
//   3. ?seed=<n> in the URL for a new game (testing / sharing a world), or DR_SEED in node tests
export const GEN_VERSION = 2;          // bump when WorldGen changes what a seed builds (saves record it as `gen`) · v2.9: 2 – the v2.7.1/v2.7.2 city changes (older Random saves are checked on Continue)
export const SEED_MAX = 999999;

const SAVE_KEY = 'deadroads.save.v1';   // SaveSystem.js KEY (read here directly – SaveSystem imports three.js-free code only, but this file imports nothing)

export function cleanSeed(v) {
  if (v === null || v === undefined || v === '') return null;
  const n = Math.floor(Math.abs(Number(v)));
  return Number.isFinite(n) ? n % (SEED_MAX + 1) : null;
}

function readSeed() {
  const g = typeof window !== 'undefined' ? window : null;
  if (!g) return cleanSeed(typeof process !== 'undefined' ? process.env?.DR_SEED : null);   // node tests
  const opts = g.__GAME_OPTS ?? {};
  if (opts.continueSave) {
    try { const d = JSON.parse(g.localStorage?.getItem(SAVE_KEY) || 'null'); return cleanSeed(d?.seed); } catch { return null; }
  }
  if (opts.seed !== null && opts.seed !== undefined) return cleanSeed(opts.seed);
  try { return cleanSeed(new g.URLSearchParams(g.location?.search ?? '').get('seed')); } catch { return null; }   // testers: ?seed= wins over a Classic pick
}

export const SEED = readSeed();
export const RANDOM_WORLD = SEED !== null;

/** a fresh seed for "New random world" with no number typed */
export function newSeed() { return 1 + Math.floor(Math.random() * SEED_MAX); }

/** FNV-1a of seed + tag: every stage draws from its own stream, so adding a stage never reshuffles the others */
export function hashSeed(seed, tag = '') {
  let h = 0x811c9dc5;
  const s = `${seed}|${tag}`;
  for (let i = 0; i < s.length; i++) { h ^= s.charCodeAt(i); h = Math.imul(h, 0x01000193) >>> 0; }
  return h >>> 0;
}
/** mulberry32 – a small, fast, well-mixed PRNG: () → [0, 1) */
export function rngFor(seed, tag = '') {
  let a = hashSeed(seed, tag) || 1;
  return () => { a = (a + 0x6d2b79f5) >>> 0; let t = a; t = Math.imul(t ^ (t >>> 15), t | 1); t ^= t + Math.imul(t ^ (t >>> 7), t | 61); return ((t ^ (t >>> 14)) >>> 0) / 4294967296; };
}
