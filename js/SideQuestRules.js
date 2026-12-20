// SideQuestRules.js – v2.5f Step 4 (Dead Harvest stage 2): the seven Dead Harvest weapon side quests on Dead Roads ground.
// Pure – no three.js. The state machine is Dead Harvest's SIDE_QUEST_RULES (Index.HTML.txt l.54216–54293, staged in
// staging/dead-harvest/quest-board-rules.json) ported line for line; only the quest list and the board are parameters,
// so sideQuestTest can run Dead Harvest's own reducer next to this one on random event streams and demand identical
// results. Save shape is Dead Harvest's too: { active, quests: { id: { st, prog, item } } } (SaveSystem key `sq`).
//
// The quest id stays the Dead Harvest weapon id (it is the save key and what the rules award); DR_GUN maps it onto the
// Dead Roads Arsenal gun that the quest unlocks – a second gun-unlock track beside the ContractSystem trust tiers.
import { HERO_SITES, heroToWorld } from './HeroSites.js';

/** Dead Harvest weapon id → Dead Roads Arsenal id */
export const DR_GUN = { revolver: 'revolver', shotgun: 'spas12_shotgun', pump: 'sawed_off_shotgun', smg: 'mp5k_smg', thompson: 'ppsh_smg', ak: 'ak47_rifle', sar: 'm16a4_rifle' };
/** a gun you already own pays this instead */
export const DUPLICATE_PAY = { ammo: 25, materials: 4 };

const A = HERO_SITES.anchor, at = (lx, lz) => { const p = heroToWorld(A, lx, lz); return { x: +p.x.toFixed(2), z: +p.z.toFixed(2) }; };

/** the seven quests, same ids / types / needs / radii / waves as Dead Harvest, moved onto Dead Roads places */
export const DR_SQ_DEFS = [
  { id: 'revolver', type: 'fetch', name: 'The Barn Ledger', hook: 'The Ridge Farm ledger blew off the porch and snagged on the farmhouse\u2019s north wall. Bring it back to any Quest Board.',
    landmark: 'Ridge Farmhouse, north wall', where: 'Ridge Farm', clue: { x: -48, z: 479.2 }, gun: { x: -30, z: 494 }, item: 'the farm ledger' },
  { id: 'shotgun', type: 'clear', name: 'Bay One', hook: 'Four infected are packed onto the Freight Warehouse loading apron. Put them down and the shotgun locker opens.',
    landmark: 'Freight Warehouse apron', where: 'Industrial & Rail Yard', need: 4, spot: { x: 110, z: -250 }, gun: { x: 110, z: -257.5 } },
  { id: 'pump', type: 'hold', name: 'The Log Ring', hook: 'Hold the painted ring in the Oakridge log yard. They come when you step in. Twenty seconds.',
    landmark: 'Oakridge log yard', where: 'Oakridge', need: 20, radius: 5.2, wave: 3, wave2: 2, spot: { x: -376, z: 130 }, gun: { x: -366, z: 126 } },
  { id: 'smg', type: 'search', name: "Nurse's Key", hook: 'The pharmacist locked an SMG away when the clinic closed. The key fell in the drop-off lane. Find it, then open the locker by the door.',
    landmark: 'County Pharmacy drop-off', where: 'Commercial Strip', clue: { x: 145, z: 6 }, gun: { x: 139, z: 7.4 }, item: 'the locker key' },
  { id: 'thompson', type: 'search', name: 'Last Call', hook: 'The Anchor lockbox code is scratched into the porch rail. Read it, then open the locker on the porch.',
    landmark: 'The Rusty Anchor porch', where: 'Route 9 roadhouse', clue: at(-6.5, 12.6), gun: at(5.6, 10.6), item: 'the lockbox code' },
  { id: 'ak', type: 'clear', name: 'Lobby Watch', hook: 'Five infected still pace the Pine Creek Hardware porch. Clear them and the gun-counter locker opens.',
    landmark: 'Pine Creek Hardware porch', where: 'Pine Creek', need: 5, spot: { x: 14, z: 690 }, gun: { x: 17.5, z: 693 } },
  { id: 'sar', type: 'hold', name: 'Triage Ring', hook: 'Stay inside the ring in front of Meridian Medical Plaza. A short wave walks out of the ambulance lane. Eighteen seconds.',
    landmark: 'Meridian Medical Plaza', where: 'Downtown', need: 18, radius: 5, wave: 3, wave2: 2, spot: { x: 4.2, z: 88.75 }, gun: { x: 9.6, z: 92.5 } },
];

/**
 * The Dead Harvest rules, verbatim in behaviour. `defs` = the quest list, `board()` = where a fetch item goes back to
 * (Dead Harvest: SQ_BOARD; Dead Roads: the nearest Quest Board – any board takes a turn-in).
 */
export function makeSideQuestRules(defs, board = () => null) {
  const SQ_DEFS = defs;
  function sqById(id) { for (const q of SQ_DEFS) if (q.id === id) return q; return null; }
  function sqBlank() { const quests = {}; for (const q of SQ_DEFS) quests[q.id] = { st: 'available', prog: 0, item: 0 }; return { active: '', quests }; }
  function sqCopy(state) { const quests = {}; for (const id in state.quests) quests[id] = Object.assign({ st: 'available', prog: 0, item: 0 }, state.quests[id]); const s = { active: state.active || '', quests }; for (const q of SQ_DEFS) if (!s.quests[q.id]) s.quests[q.id] = { st: 'available', prog: 0, item: 0 }; return s; }
  function sqLoad(raw) {
    const s = sqBlank();
    if (!raw || typeof raw !== 'object') return s;
    const src = raw.quests && typeof raw.quests === 'object' ? raw.quests : {};
    let active = '';
    for (const q of SQ_DEFS) {
      const r = src[q.id]; if (!r || typeof r !== 'object') continue;
      if (r.st !== 'active' && r.st !== 'complete' && r.st !== 'available') continue;
      s.quests[q.id] = { st: r.st, prog: Math.max(0, +r.prog || 0), item: r.item ? 1 : 0 };
      if (r.st === 'active' && !active) active = q.id;
    }
    if (active) { s.active = active; for (const q of SQ_DEFS) if (q.id !== active && s.quests[q.id].st === 'active') s.quests[q.id] = { st: 'available', prog: 0, item: 0 }; }
    else s.active = '';
    return s;
  }
  function sqSnap(state) { const quests = {}; for (const q of SQ_DEFS) { const r = state.quests[q.id] || { st: 'available', prog: 0, item: 0 }; quests[q.id] = { st: r.st, prog: q.type === 'hold' ? Math.round(r.prog * 10) / 10 : r.prog | 0, item: r.item ? 1 : 0 }; } return { active: state.active || '', quests }; }
  function sqFinish(state, id) { const s = sqCopy(state); s.quests[id].st = 'complete'; const q = sqById(id); if (q && q.need) s.quests[id].prog = Math.max(s.quests[id].prog, q.need); if (s.active === id) s.active = ''; return { state: s, award: id, done: true, ok: true, why: 'complete' }; }
  const no = (s0, why) => ({ state: sqCopy(s0), award: '', done: false, ok: false, why });
  function sqReduce(state, ev) {
    const s0 = state && state.quests ? state : sqBlank();
    const id = ev && ev.id; const q = sqById(id); const st = q && s0.quests[id];
    if (!q || !st) return no(s0, 'missing');
    if (ev.type === 'accept') {
      if (st.st === 'complete') return no(s0, 'done');
      if (s0.active && s0.active !== id) return no(s0, 'busy');
      const s = sqCopy(s0); s.active = id; s.quests[id] = { st: 'active', prog: 0, item: 0 }; return { state: s, award: '', done: false, ok: true, why: 'accepted' };
    }
    if (ev.type === 'drop') {
      if (st.st !== 'active') return no(s0, 'idle');
      const s = sqCopy(s0); s.quests[id] = { st: 'available', prog: 0, item: 0 }; if (s.active === id) s.active = ''; return { state: s, award: '', done: false, ok: true, why: 'dropped' };
    }
    if (st.st !== 'active') return no(s0, 'idle');
    if (ev.type === 'take') {
      if (q.type !== 'fetch' && q.type !== 'search') return no(s0, 'kind');
      if (st.item) return no(s0, 'held');
      const s = sqCopy(s0); s.quests[id].item = 1; return { state: s, award: '', done: false, ok: true, why: 'took' };
    }
    if (ev.type === 'turnin') {
      if (q.type !== 'fetch') return no(s0, 'kind');
      if (!st.item) return no(s0, 'empty');
      return sqFinish(s0, id);
    }
    if (ev.type === 'open') {
      if (q.type !== 'search') return no(s0, 'kind');
      if (!st.item) return no(s0, 'locked');
      return sqFinish(s0, id);
    }
    if (ev.type === 'kill') {
      if (q.type !== 'clear') return no(s0, 'kind');
      const s = sqCopy(s0); s.quests[id].prog = st.prog + 1; if (s.quests[id].prog >= q.need) return sqFinish(s, id); return { state: s, award: '', done: false, ok: true, why: 'kill' };
    }
    if (ev.type === 'hold') {
      if (q.type !== 'hold') return no(s0, 'kind');
      if (!ev.inside) return no(s0, 'out');
      const s = sqCopy(s0); s.quests[id].prog = st.prog + (+ev.dt || 0); if (s.quests[id].prog >= q.need) return sqFinish(s, id); return { state: s, award: '', done: false, ok: true, why: 'tick' };
    }
    return no(s0, 'unknown');
  }
  function sqLocked(state, id) { const st = state && state.quests && state.quests[id]; return !!(st && st.st !== 'complete' && sqById(id)); }
  function sqCanOpen(state, id) { const q = sqById(id), st = state && state.quests && state.quests[id]; return !!(q && q.type === 'search' && st && st.st === 'active' && st.item); }
  function sqStatus(state, id) { const st = state && state.quests && state.quests[id]; return !st || st.st === 'available' ? 'Available' : st.st === 'active' ? 'Active' : 'Complete'; }
  function sqMarker(state) {
    if (!state || !state.active) return null; const q = sqById(state.active), st = state.quests[state.active];
    if (!q || !st || st.st !== 'active') return null;
    const B = board();
    if (q.type === 'fetch') return st.item ? (B ? { x: B.x, z: B.z } : null) : { x: q.clue.x, z: q.clue.z };
    if (q.type === 'search') return st.item ? { x: q.gun.x, z: q.gun.z } : { x: q.clue.x, z: q.clue.z };
    return q.spot ? { x: q.spot.x, z: q.spot.z } : null;
  }
  function sqLine(state) {
    if (!state || !state.active) return ''; const q = sqById(state.active), st = state.quests[state.active]; if (!q || !st || st.st !== 'active') return '';
    if (q.type === 'clear') return q.name + ' \u2014 ' + Math.min(st.prog | 0, q.need) + '/' + q.need + ' at ' + q.landmark;
    if (q.type === 'hold') return q.name + ' \u2014 ' + Math.min(q.need, Math.floor(st.prog)) + '/' + q.need + 's inside the ring';
    if (q.type === 'fetch') return st.item ? q.name + ' \u2014 bring it back to a Quest Board' : q.name + ' \u2014 ' + q.landmark;
    return st.item ? q.name + ' \u2014 open the locker' : q.name + ' \u2014 ' + q.landmark;
  }
  /** delta save: null while nothing has been touched (older saves look the same) */
  function sqSave(state) { const s = sqSnap(state); return !s.active && SQ_DEFS.every((q) => s.quests[q.id].st === 'available') ? null : s; }
  return { SQ_DEFS, sqById, sqBlank, sqCopy, sqLoad, sqSnap, sqSave, sqReduce, sqLocked, sqCanOpen, sqStatus, sqMarker, sqLine };
}
