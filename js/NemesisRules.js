// NemesisRules.js – v2.5g (Step 5): the Black Pine v0.20 FACTIONS + NEMESIS rules, ported line for line.
//   Source: staging/blackpine/factions-nemesis.bp.js (verbatim). Pure: no three.js, no DOM, no globals – the world
//   (days, play time, where the player is, live fighters) comes in through `clock` and arguments, and everything the
//   rules want shown (notes, memories, news, gifts) goes out as events. nemesistest replays random deeds through both
//   this port (with Black Pine's own tables) and the staged original in a sandbox and requires identical state.
//
//   What it keeps from Black Pine
//     • reputation −100…100 per faction → hostile / wary / neutral / friendly / allied; hurting a faction ripples to its
//       friends (−) and enemies (+, capped at 25 per faction); provoking (PROV) makes a faction hostile for a while.
//     • named captains (nemeses): rank 1–5 ★, two traits, a memory, grudges, heirs who swear vengeance.
//       Promotions: killing you, surviving a fight that hurt them, winning a skirmish with a rival faction.
//     • fury (notoriety) → bigger raid waves (raidMul) and revenge parties; daily drift back toward each faction's base.
//   Dead Roads tables (DR_*) live at the bottom; Black Pine's (BP_*) are kept for the parity test.

export const ATT = (r) => r <= -25 ? 'hostile' : r < 0 ? 'wary' : r < 25 ? 'neutral' : r < 60 ? 'friendly' : 'allied';
export const ATT_COL = { hostile: '#e0452f', wary: '#e0a526', neutral: '#aab3ba', friendly: '#7cc4ff', allied: '#58bf72' };
export const HK = (r) => 1 + 0.22 * (r - 1), DK = (r) => 1 + 0.08 * (r - 1);

/**
 * @param {object} T   tables: { defs, ids, rel, names, traits, tpool, roster, claim }
 * @param {object} o   { rng: () => [0,1), clock: () => ({ day, age }) }  day = completed days (Black Pine `days`), age = seconds
 */
export function makeNemesisRules(T, { rng = Math.random, clock = () => ({ day: 0, age: 0 }) } = {}) {
  const { defs: FACD, ids: FIDS, rel: FREL, names: FNAMES, tpool: FTPOOL, roster: FROSTER } = T;
  const CLAIM = T.claim ?? 'Blackpine';
  const pick = (a) => a[rng() * a.length | 0];
  const FS = { rep: {}, rip: {}, c: {}, mem: {}, nem: [], news: [], fury: 0, nid: 1, lastDay: -1, gift: -9, trRep: 0, rl: {}, last: {}, you: { lost: 0, raids: 0, deaths: 0, camps: 0 } };
  const PROV = {}, FXH = {};
  let out = [];                                    // events since the last drain()
  const days = () => clock().day, age = () => clock().age;
  const note = (text, col, ms, ico) => out.push({ type: 'note', text, col, ms, ico });

  function defaults() {
    for (const f of FIDS) { FS.rep[f] = FACD[f].base; FS.rip[f] = 0; FS.c[f] = { mk: 0, ck: 0, lt: 0, cc: 0, sl: 0, pd: 0, tr: 0 }; FS.mem[f] = []; }
    FS.mem.you = []; FS.nem = []; FS.news = []; FS.fury = 0; FS.nid = 1; FS.lastDay = -1; FS.gift = -9; FS.trRep = 0; FS.rl = {}; FS.last = {};
    FS.you = { lost: 0, raids: 0, deaths: 0, camps: 0 };
  }
  defaults();
  const hostile = (f) => FS.rep[f] <= -25 || (PROV[f] || 0) > age();
  function mem(f, text, kind) { const L = FS.mem[f] || (FS.mem[f] = []); L.unshift({ d: days() + 1, t: text, k: kind || 'info' }); if (L.length > 40) L.length = 40; }

  // ---- reputation
  function adj(f, d, o) {
    o = o || {}; if (FS.rep[f] == null) return;
    const was = ATT(FS.rep[f]), before = FS.rep[f];
    FS.rep[f] = Math.max(-100, Math.min(100, before + d));
    if (!o.noRip && Math.abs(d) >= 1.5) for (const g of FIDS) {
      if (g === f) continue; const rl = FREL[f][g] || 0; if (!rl) continue;
      let dd = d * rl * 0.3;
      if (dd > 0) { dd = Math.min(dd, 25 - FS.rip[g]); if (dd <= 0) continue; FS.rip[g] += dd; }
      FS.rep[g] = Math.max(-100, Math.min(100, FS.rep[g] + dd));
      if (Math.abs(dd) >= 1.2 && days() - (FS.rl[g] || -9) >= 3) { FS.rl[g] = days(); mem(g, dd > 0 ? 'We hear you are hurting ' + FACD[f].n + '. Good.' : 'We hear you are hurting ' + FACD[f].n + ', who are our friends.', dd > 0 ? 'good' : 'bad'); }
    }
    const now = ATT(FS.rep[f]);
    if (now !== was) { note(FACD[f].n + ' now regard you as ' + now + '.', FACD[f].col, 5200, '⚑'); out.push({ type: 'attitude', f, was, now }); }
    else if (!o.quiet && Math.abs(d) >= 3) note(FACD[f].n + ' will remember this. (' + (d > 0 ? '+' : '') + Math.round(d) + ')', FACD[f].col, 3600, '⚑');
  }

  // ---- captains
  function mkNem(f, home, o) {
    o = o || {}; let nm, ep, tries = 0;
    do { nm = pick(FNAMES[f].a); ep = pick(FNAMES[f].e); tries++; } while (tries < 30 && FS.nem.some((q) => q.n === nm && q.ep === ep));
    const pool = FTPOOL[f].slice(), tr = [];
    for (let i = 0; i < 2 && pool.length; i++) tr.push(pool.splice(rng() * pool.length | 0, 1)[0]);
    const n = { id: FS.nid++, f, n: nm, ep: o.ep || ep, rank: o.rank || (rng() < 0.35 ? 2 : 1), tr, st: 'alive', home, k: 0, sv: 0, g: o.g || 0, mem: [], by: null, dd: null, heir: o.heir || null };
    FS.nem.push(n); out.push({ type: 'captain', n }); return n;
  }
  /** camps: [{ n, fid }] – Black Pine's RCAMPS */
  function roster(camps) {
    if (FS.nem.length) return;
    for (const f of FIDS) for (const [home, cnt] of FROSTER[f] ?? []) {
      let h = home; if (home === 'camp') { const c = camps.find((q) => q.fid === f); if (!c) continue; h = c.n; }
      for (let i = 0; i < cnt; i++) mkNem(f, h);
    }
  }
  /** fxAdopt's stat rules on a plain fighter { maxHp, hp, dmgK, accK, armorK, nades, meds, kit } */
  function adopt(e, n, o) {
    if (!e || !n || e.cap) return; o = o || {};
    e._b = { maxHp: e.maxHp, dmgK: e.dmgK, accK: e.accK, armorK: e.armorK, nades: e.nades, meds: e.meds, kit: e.kit }; e.cap = n; e.fid = n.f; n._live = e;
    const frac = o.keepHp ? Math.max(0.05, e.hp / (e.maxHp || 1)) : 1;
    e.maxHp = Math.round((e.maxHp || 80) * 1.25 * HK(n.rank) * (n.tr.includes('brute') ? 1.4 : 1)); e.hp = Math.round(e.maxHp * frac);
    e.dmgK = (e.dmgK || 1) * DK(n.rank) * (n.tr.includes('berserk') ? 1.3 : 1) * (n.tr.includes('vengeful') ? 1 + Math.min(0.5, n.g * 0.1) : 1);
    e.accK = (e.accK || 1) * (1 + 0.05 * (n.rank - 1)) * (n.tr.includes('sharp') ? 1.35 : 1);
    if (n.tr.includes('armored')) e.armorK = (e.armorK || 1) * 0.75;
    if (n.tr.includes('bomber')) { e.nades = (e.nades || 0) + 2; if (!e.kit || e.kit === 'melee') e.kit = 'beancan'; }
    if (n.tr.includes('medic')) e.meds = (e.meds || 0) + 2;
    out.push({ type: 'adopt', e, n });
  }
  function unadopt(e) {
    if (!e || !e.cap) return; const b = e._b;
    if (b) { e.maxHp = b.maxHp; e.hp = Math.min(e.hp, e.maxHp); e.dmgK = b.dmgK; e.accK = b.accK; e.armorK = b.armorK; e.nades = b.nades; e.meds = b.meds; e.kit = b.kit; }
    if (e.cap._live === e) e.cap._live = null; e.cap = null;
  }
  function promote(n, why) {
    if (n.rank >= 5) return; const e = n._live; n.rank++;
    if (e && e.hp > 0) { e.maxHp = Math.round(e.maxHp * HK(n.rank) / HK(n.rank - 1)); e.hp = Math.min(e.maxHp, e.hp + e.maxHp * 0.15); e.dmgK = (e.dmgK || 1) * DK(n.rank) / DK(n.rank - 1); }
    if (why) n.mem.unshift(why); if (n.mem.length > 6) n.mem.length = 6;
    out.push({ type: 'promote', n, why: why ?? null });
  }
  /** fxCapKilled – `near` = the player stood within 55 m (Black Pine pays scrap/medkit then) */
  function capKilled(e, f, near) {
    const n = e.cap; n.st = 'dead'; n.by = 'you'; n.dd = days() + 1; n._live = null; FS.c[f].ck++; FS.last[f] = n.n + ' ' + n.ep; adj(f, -10);
    mem(f, 'You killed ' + n.n + ' ' + n.ep + (e.camp ? ' at ' + e.camp.n : '') + '.', 'bad');
    for (const q of FS.nem) if (q.f === f && q.st === 'alive') { q.g++; q.mem.unshift('You killed ' + n.n + '. I will not forget.'); if (q.mem.length > 6) q.mem.length = 6; }
    const h = mkNem(f, n.home, { rank: n.rank, heir: n.n, g: 2 }); if (!h.tr.includes('vengeful')) h.tr[0] = 'vengeful'; h.mem.unshift('Swore vengeance for ' + n.n + '.');
    if (near) out.push({ type: 'bounty', rank: n.rank, scrap: 12 * n.rank, medkit: n.rank >= 3 ? 1 : 0 });
    if (f === 'hound' && e.camp) for (const r of e.camp.raiders) if (r && r.hp > 0 && !r._rage) { r._rage = 1; r.dmgK = (r.dmgK || 1) * 1.2; }
    note('★ ' + n.n + ' ' + n.ep + ' is dead. ' + FACD[f].n + ' will want vengeance.', FACD[f].col, 7500, '☠');
    out.push({ type: 'capdead', n, heir: h });
  }

  // ---- deeds
  const facOf = (e) => e ? (e.fid || (e.camp && e.camp.fid) || 'reav') : 'reav';
  /** fxHit: the player shot a member of a faction (`a.k === 'raider'` in Black Pine) → returns true if the camp should be alerted */
  function hit(a) {
    a._ph = age(); if (a.k !== 'raider') return false; const f = facOf(a); if (hostile(f)) return false;
    if (age() > (FXH[f] || 0)) { FXH[f] = age() + 45; adj(f, -5); mem(f, 'You attacked one of ours' + (a.camp ? ' at ' + a.camp.n : '') + ' without cause.', 'bad'); }
    PROV[f] = age() + 200; return !!a.camp;
  }
  /** fxDied – returns 'alert' when a peaceful camp should turn on the player */
  function died(e, near) {
    const f = facOf(e), you = age() - (e._ph || -99) < 30 || (e.siege && !e.camp);
    if (e.cap) { const n = e.cap; if (you) capKilled(e, f, near); else { n.st = 'dead'; n.dd = days() + 1; n._live = null; n.by = 'other'; mem(f, n.n + ' ' + n.ep + ' fell in a fight you had no part in.', 'info'); } return null; }
    if (!you) return null; const c = FS.c[f]; c.mk++; FS.fury = Math.min(40, FS.fury + (e.warlord ? 1.5 : 0.15));
    const was = hostile(f); let r = null;
    if (was) adj(f, -0.5, { noRip: 1, quiet: 1 }); else { adj(f, -6); PROV[f] = age() + 240; mem(f, 'You murdered one of ours while we were at peace' + (e.camp ? ' at ' + e.camp.n : '') + '.', 'bad'); if (e.camp) r = 'alert'; }
    if ([1, 5, 10, 25, 50, 100, 200].includes(c.mk)) mem(f, 'You have now killed ' + c.mk + ' of our people.', 'bad');
    return r;
  }
  function cleared(c) { const f = c.fid; if (!f) return; FS.c[f].cc++; FS.fury = Math.min(40, FS.fury + 6); FS.you.camps++; adj(f, -12); mem(f, 'You wiped out the garrison at ' + c.n + '.', 'bad'); mem('you', 'Cleared ' + c.n + ' (' + FACD[f].n + ').', 'good'); }
  /** fxCrate: looting a camp's stores. camps: [{ x, z, r, fid, n }] → 'alert' | null */
  function crate(o, camps) {
    for (const c of camps) {
      if (!c.fid || Math.hypot(o.x - c.x, o.z - c.z) >= c.r + 6) continue;
      const f = c.fid, h = hostile(f); FS.c[f].lt++; FS.fury = Math.min(40, FS.fury + 0.6);
      if (h) { adj(f, -1.5, { noRip: 1, quiet: 1 }); if (FS.c[f].lt % 3 === 1) mem(f, 'You plundered our stores at ' + c.n + '.', 'bad'); return null; }
      adj(f, -6); PROV[f] = age() + 200; mem(f, 'You looted our stores at ' + c.n + '.', 'bad'); note('“Thief!” The ' + FACD[f].n + ' garrison is on you.', FACD[f].col, 5200, '⚑'); return 'alert';
    }
    return null;
  }
  /** fxPlayerDied – `killer` is the nearest live hostile fighter within 60 m (or null) */
  function playerDied(killer) {
    FS.you.deaths++;
    if (!killer) { mem('you', 'You died on day ' + (days() + 1) + '.', 'bad'); return null; }
    const f = facOf(killer); FS.c[f].pd++;
    if (!killer.cap) { const n = mkNem(f, 'wander', { rank: 1, ep: pick(['the Slayer', 'Gravedigger', 'Last-Breath', 'the Victor', 'Scar']), g: 1 }); if (!n.tr.includes('vengeful')) n.tr[0] = 'vengeful'; killer.fid = f; adopt(killer, n, { keepHp: 1 }); }
    const n = killer.cap; n.k++; n.dd = days() + 1; n.mem.unshift('Killed you on day ' + (days() + 1) + '.'); promote(n);
    mem(f, n.n + ' ' + n.ep + ' killed you on day ' + (days() + 1) + '. Our fighters grow bolder.', 'good'); mem('you', 'Killed by ' + n.n + ' ' + n.ep + ' (' + FACD[f].n + ') on day ' + (days() + 1) + '.', 'bad');
    return n;
  }
  /** the community lost someone: the nearest hostile fighter (≤ 65 m) gets the credit */
  function settlerLost(killer) {
    FS.you.lost++;
    if (killer) { const f = facOf(killer); FS.c[f].sl++; mem(f, 'We killed one of ' + CLAIM + '\'s settlers' + (killer.cap ? ' (' + killer.cap.n + ' led the attack)' : '') + '.', 'good'); mem('you', 'A settler fell to the ' + FACD[f].n + '.', 'bad'); if (killer.cap) killer.cap.mem.unshift('Killed one of your settlers.'); }
    else mem('you', 'A settler died.', 'bad');
  }

  // ---- raid waves and revenge
  function waveFaction() {
    const w = [[FIDS[0], 3]];
    for (const g of FIDS.slice(1)) { const gr = -FS.rep[g] - 10 + FS.c[g].ck * 8; if (hostile(g) || gr > 0) w.push([g, 1 + Math.max(0, gr) / 25]); }
    let s = 0; for (const q of w) s += q[1]; let r = rng() * s;
    for (const q of w) { r -= q[1]; if (r <= 0) return q[0]; }
    return FIDS[0];
  }
  /** fxWave's captain choice: up to `want` idle wave captains of `f` */
  const waveCaps = (f, raidNo) => FS.nem.filter((n) => n.f === f && n.st === 'alive' && n.home === 'wave' && !(n._live && n._live.hp > 0)).slice(0, raidNo >= 3 ? 2 : 1);
  const raidMul = () => 1 + Math.min(0.6, FS.fury / 30);
  /** fxRevenge's choice of faction (null = no party). The caller checks peace / death / an active raid first. */
  function revengePick() {
    if (days() < 2 || FS.fury < 8) return null;
    let f = null, bs = 0;
    for (const g of FIDS) { if (!hostile(g)) continue; const s = -FS.rep[g] + FS.c[g].ck * 10 + FS.c[g].lt * 3; if (s > bs) { bs = s; f = g; } }
    return f;
  }
  const revengeSize = () => Math.min(6, 2 + Math.floor(FS.fury / 9));
  const revengeCap = (f) => FS.nem.find((q) => q.f === f && q.st === 'alive' && !(q._live && q._live.hp > 0) && (q.home === 'wave' || q.home === 'wander'));
  function revengeSent(f, cap, made) {
    mem(f, 'We sent a hunting party after you on day ' + (days() + 1) + '.', 'good'); mem('you', 'A ' + FACD[f].n + ' revenge party is hunting you.', 'bad');
    note((cap ? cap.n + ' ' + cap.ep + ' leads' : 'A') + ' revenge party from the ' + FACD[f].n + ' is hunting you! (' + made + ')', FACD[f].col, 8000, '☠');
    FS.fury = Math.max(0, FS.fury - 4);
  }
  /** a wave / roaming captain got away alive after a fight (Black Pine: a raid captain who despawned) */
  function survived(n) { n.sv++; promote(n, 'Survived the raid on day ' + (days() + 1) + ' and came back scarred.'); }
  function raidBroken() { FS.you.raids++; mem('you', 'Broke the raid on day ' + (days() + 1) + '.', 'good'); FS.fury = Math.max(0, FS.fury - 1); }

  // ---- daily upkeep: forgiveness, skirmishes, gifts
  function day() {
    FS.lastDay = days(); FS.fury = Math.max(0, FS.fury - 1);
    for (const f of FIDS) { const b = FACD[f].base, d = b - FS.rep[f]; FS.rep[f] += Math.max(-0.25, Math.min(0.25, d)); }
    if (rng() < 0.6) {
      const prs = []; for (let i = 0; i < FIDS.length; i++) for (let j = i + 1; j < FIDS.length; j++) if (FREL[FIDS[i]][FIDS[j]] === -1) prs.push([FIDS[i], FIDS[j]]);
      const [a, b] = pick(prs), ca = FS.nem.filter((n) => n.f === a && n.st === 'alive'), cb = FS.nem.filter((n) => n.f === b && n.st === 'alive');
      if (ca.length && cb.length) {
        const sa = ca.reduce((s, n) => s + n.rank, 0), sb = cb.reduce((s, n) => s + n.rank, 0), aw = rng() < sa / (sa + sb), W = aw ? ca : cb, L = aw ? cb : ca, wf = aw ? a : b, lf = aw ? b : a, w = pick(W), l = pick(L);
        promote(w, 'Won a skirmish against ' + l.n + ' on day ' + (days() + 1) + '.'); l.mem.unshift('Beaten by ' + w.n + ' on day ' + (days() + 1) + '.'); if (l.mem.length > 6) l.mem.length = 6; if (l._live && l._live.hp > 0) l._live.hp = Math.max(1, l._live.hp * 0.7);
        const t = FACD[wf].n + ' (' + w.n + ') beat the ' + FACD[lf].n + ' (' + l.n + ') in a skirmish.'; FS.news.unshift({ d: days() + 1, t }); if (FS.news.length > 8) FS.news.length = 8;
        note('Word on the road: ' + t, '#9aa0a5', 6000, '📰'); out.push({ type: 'news', t });
      }
    }
    if (FS.rep.ward >= 35 && days() - FS.gift >= 3) {
      FS.gift = days(); const id = pick(['medkit', 'bandage', 'ammo', 'rations']);
      out.push({ type: 'gift', f: 'ward', id }); mem('ward', 'We left supplies for you (' + (T.itemName?.(id) ?? id) + ').', 'good'); note('A ' + FACD.ward.n.split(' ')[0] + ' courier left supplies near you.', FACD.ward.col, 5200, '⚑');
    }
  }
  /** fxTick's day check (call every half second or so) */
  function tickDay() { if (FS.lastDay < 0) FS.lastDay = days(); else if (days() !== FS.lastDay) day(); }

  // ---- taunts and messages
  function line(n, f) {
    const c = FS.c[f], r = FS.rep[f];
    if (r >= 25) return pick(['Keep your trigger finger calm and we will keep ours.', 'You are all right, ' + CLAIM + '.', 'Move along, friend. Watch the east road.']);
    if (n.k > 0) return pick(['I buried you once, day ' + n.dd + '. Come and make me do it again.', 'Back from the dead? Good. I was bored.', 'Same face. I remember it.']);
    if (FS.last[f] && rng() < 0.5) return 'You gutted ' + FS.last[f] + '. Your boots will hang in his place.';
    if (c.lt > 0 && rng() < 0.5) return 'You are the thief. Those chests were ours.';
    if (c.sl > 0 && rng() < 0.4) return 'We put ' + c.sl + ' of your settlers in the ground. You are next.';
    if (n.sv > 0 && rng() < 0.4) return 'You hurt me last time, ' + CLAIM + '. I kept every scar.';
    return pick(T.taunts?.[f] || ['...']);
  }
  const sees = (camp, dp) => { const f = camp.fid; if (!f) return true; if (hostile(f)) return true; if (FS.rep[f] < 0) return dp < 14; return false; };
  function msg(e, rem) {
    if (e.cap) return '★ ' + e.cap.n + ' ' + e.cap.ep + ' (' + FACD[e.fid || FIDS[0]].n + ') is down!';
    const f = e.fid; if (!f || f === FIDS[0] || e.rogue) return null;
    if (e.warlord) return FACD[f].n + ' leader down!'; if (e.camp) return FACD[f].n + ' fighter down (' + rem + ' left at ' + e.camp.n + ').'; return FACD[f].n + ' raider down.';
  }
  const clearMsg = (c) => { const f = c.fid; if (!f || f === FIDS[0]) return null; return c.n + ' has fallen. The ' + FACD[f].n + ' will not forget this.'; };
  const retakeMsg = (c) => { const f = c.fid; return f && f !== FIDS[0] ? FACD[f].n + ' fighters have retaken ' + c.n + '.' : 'Raider reinforcements have retaken ' + c.n + '.'; };

  // ---- trade (Black Pine's Trading Post → Dead Roads' Freight Warehouse trader)
  const mult = () => { const r = FS.rep.trade; return r < 0 ? 1.25 : r < 25 ? 1 : r < 60 ? 0.9 : 0.8; };
  const price = (p, buy) => { const m = mult(); return Math.max(1, Math.round(buy ? p * m : p / m)); };
  function traded() { const c = FS.c.trade; c.tr++; if (FS.trRep < 30) { FS.trRep += 0.4; adj('trade', 0.4, { noRip: 1, quiet: 1 }); } if (c.tr % 10 === 0) mem('trade', 'You have traded ' + c.tr + ' times. The caravans know your name.', 'good'); }

  // ---- save / load (fxSave drops every `_` key: the live fighter links)
  const save = () => JSON.parse(JSON.stringify({ rep: FS.rep, rip: FS.rip, c: FS.c, mem: FS.mem, nem: FS.nem, news: FS.news, fury: FS.fury, nid: FS.nid, lastDay: FS.lastDay, gift: FS.gift, trRep: FS.trRep, rl: FS.rl, last: FS.last, you: FS.you }, (k, v) => k[0] === '_' ? undefined : v));
  function load(s, camps = []) {
    if (!s || !s.rep) return false;
    defaults();
    for (const f of FIDS) { if (s.rep[f] != null) FS.rep[f] = s.rep[f]; if (s.rip && s.rip[f] != null) FS.rip[f] = s.rip[f]; if (s.c && s.c[f]) Object.assign(FS.c[f], s.c[f]); if (s.mem && s.mem[f]) FS.mem[f] = s.mem[f]; }
    if (s.mem && s.mem.you) FS.mem.you = s.mem.you; FS.nem = (s.nem || []).filter((n) => n && FACD[n.f]); FS.news = s.news || []; FS.fury = +s.fury || 0; FS.nid = +s.nid || 1 + FS.nem.length;
    FS.lastDay = s.lastDay == null ? -1 : s.lastDay; FS.gift = s.gift == null ? -9 : s.gift; FS.trRep = +s.trRep || 0; FS.rl = s.rl || {}; FS.last = s.last || {}; if (s.you) Object.assign(FS.you, s.you);
    if (!FS.nem.length) roster(camps);
    return true;
  }
  const drain = () => { const o = out; out = []; return o; };

  return {
    FS, PROV, defs: FACD, ids: FIDS, hostile, att: (f) => ATT(FS.rep[f]), mem, adj, mkNem, roster, adopt, unadopt, promote, capKilled, hit, died, cleared, crate,
    playerDied, settlerLost, waveFaction, waveCaps, raidMul, revengePick, revengeSize, revengeCap, revengeSent, survived, raidBroken, day, tickDay,
    line, sees, msg, clearMsg, retakeMsg, mult, price, traded, save, load, defaults, drain, facOf,
  };
}

// ------------------------------------------------------------------- Black Pine's tables (the parity test runs these)
export const BP_TABLES = {
  claim: 'Blackpine',
  defs: {
    you: { n: 'Blackpine Claim', col: '#4aa3ff', base: 0 },
    reav: { n: 'Ash Reavers', col: '#e0452f', base: -60, sortie: 1 }, synd: { n: 'Iron Syndicate', col: '#e0a526', base: -20, sortie: 1 },
    hound: { n: 'Hound Pack', col: '#b45ad8', base: -70, sortie: 1 }, trade: { n: 'Ironroad Traders', col: '#e2c24a', base: 8 }, ward: { n: 'Greenline Wardens', col: '#58bf72', base: 0 },
  },
  ids: ['reav', 'synd', 'hound', 'trade', 'ward'],
  rel: { reav: { synd: -1, hound: 0, trade: -1, ward: -1 }, synd: { reav: -1, hound: -1, trade: 1, ward: -1 }, hound: { reav: 0, synd: -1, trade: -1, ward: -1 }, trade: { reav: -1, synd: 1, hound: -1, ward: 1 }, ward: { reav: -1, synd: -1, hound: -1, trade: 1 } },
  names: {
    reav: { a: ['Skarn', 'Vexa', 'Brannoch', 'Kessler', 'Dagger', 'Moro', 'Ilsa', 'Torvek', 'Rusk', 'Hallow'], e: ['the Flayer', 'Ashmouth', 'the Burner', 'One-Eye', 'Cinderhand', 'Gravetooth', 'the Butcher', 'Black Tom'] },
    synd: { a: ['Mercer', 'Voss', 'Rook', 'Hale', 'Kade', 'Strand', 'Calloway', 'Drummond', 'Pike'], e: ['the Broker', 'Ledger', 'Dead-Eye', 'the Accountant', 'Steelhand', 'Paymaster', 'Kingpin'] },
    hound: { a: ['Gnash', 'Maul', 'Fenrir', 'Sorrow', 'Bite', 'Howl', 'Rend', 'Cur', 'Marrow'], e: ['the Rabid', 'Bloodtongue', 'Chain-Teeth', 'the Pit-Born', 'Ripjaw', 'Leash-Breaker'] },
    trade: { a: ['Ostrander', 'Marguerite', 'Teague', 'Haldane', 'Okafor', 'Brightwater'], e: ['the Fair', 'Silvertongue', 'Goldscale', 'the Honest', 'Long-Road'] },
    ward: { a: ['Sgt. Hale', 'Capt. Reyes', 'Marshal Boone', 'Lt. Adeyemi', 'Warden Pryce', 'Sgt. Kowalski'], e: ['of the Line', 'Greenwatch', 'the Steady', 'Firstlight'] },
  },
  traits: { brute: ['Brute', '+40% health'], berserk: ['Berserker', '+30% damage'], armored: ['Armored', 'takes 25% less damage'], sharp: ['Sharpshooter', '+35% accuracy'], bomber: ['Bomber', 'carries extra explosives'], vengeful: ['Vengeful', 'hits harder the more you have wronged his faction'], medic: ['Field medic', 'patches himself up'] },
  tpool: { reav: ['berserk', 'bomber', 'brute', 'vengeful'], synd: ['sharp', 'armored', 'bomber', 'medic'], hound: ['berserk', 'brute', 'vengeful'], trade: ['armored', 'sharp', 'medic'], ward: ['sharp', 'armored', 'medic', 'vengeful'] },
  roster: { reav: [['camp', 2], ['wave', 2]], synd: [['camp', 2], ['wave', 1]], hound: [['camp', 2], ['wave', 1]], trade: [['camp', 1]], ward: [['camp', 2]] },
  taunts: { reav: ['Burn it all!', 'Blackpine scum.', 'Your cupboard is going up!'], synd: ['Nothing personal. You are just bad for business.', 'The contract on you just went up.'], hound: ['*howls*', 'Blood for the pit!', 'Run, little claim.'], trade: ['You are not welcome here.', 'Guards!'], ward: ['Drop your weapon. Last warning.', 'The Line does not forgive thieves.'] },
  itemName: (id) => ({ medkit: 'Medkit', bandage: 'Bandage', ammo: 'Ammo', rations: 'Rations' }[id] ?? id),
};

// ------------------------------------------------------------------- Dead Roads' tables
// `horde` comes first: it is Black Pine's always-hostile first faction (FIDS[0], the default wave faction), here the
// infected themselves. Its nemeses ride zombie_shambler.glb (or a Juggernaut) with a rank tint. The three human
// factions ride survivor.glb tinted per faction. Ash River, Ironroad and Greenline names are Black Pine's; the Ash
// River really runs through the Dead Roads county.
export const DR_TABLES = {
  claim: 'survivor',
  defs: {
    you: { n: 'Your community', col: '#4aa3ff', base: 0 },
    horde: { n: 'The Plague', col: '#c9a0ff', base: -100, sortie: 1, desc: 'The infected. Some of them learn. The ones that kill you get names, and they come back stronger.' },
    reav: { n: 'Ash Reavers', col: '#e0452f', base: -60, sortie: 1, desc: 'River raiders camped east of the city. They loot what the dead leave and shoot whoever comes for it.' },
    trade: { n: 'Ironroad Traders', col: '#e2c24a', base: 8, desc: 'Caravan people with a stop on the north road. Fair with friends, closed to thieves.' },
    ward: { n: 'Greenline Wardens', col: '#58bf72', base: 0, desc: 'A militia checkpoint west of town. Help them and they leave supplies. Rob them and the checkpoint turns on you.' },
  },
  ids: ['horde', 'reav', 'trade', 'ward'],
  rel: { horde: { reav: 0, trade: 0, ward: 0 }, reav: { horde: 0, trade: -1, ward: -1 }, trade: { horde: 0, reav: -1, ward: 1 }, ward: { horde: 0, reav: -1, trade: 1 } },
  names: {
    horde: { a: ['Gutter', 'Hollow Jim', 'Mother Ash', 'Ratchet', 'The Mailman', 'Sallow', 'Big Lyle', 'Tallow', 'Knock-Knock', 'Patches'], e: ['the Hungry', 'Stitchface', 'the Drowned', 'Bonesaw', 'the Grinner', 'Long-Arms', 'the Choir', 'Wet Teeth'] },
    reav: BP_TABLES.names.reav, trade: BP_TABLES.names.trade, ward: BP_TABLES.names.ward,
  },
  traits: BP_TABLES.traits,
  // the infected never get guns, grenades or bandages: only the traits that change a body
  tpool: { horde: ['brute', 'berserk', 'armored', 'vengeful'], reav: ['berserk', 'brute', 'vengeful', 'sharp'], trade: ['armored', 'sharp', 'medic'], ward: ['sharp', 'armored', 'medic', 'vengeful'] },
  roster: { horde: [['wave', 2], ['wander', 1]], reav: [['camp', 2], ['wave', 1]], trade: [['camp', 1]], ward: [['camp', 1]] },
  taunts: { horde: ['*a wet, clicking laugh*', '*it says your name, almost*', '*it remembers the smell of you*'], reav: ['Burn it all!', 'Town scum.', 'Your safehouse is going up!'], trade: ['You are not welcome here.', 'Guards!'], ward: ['Drop your weapon. Last warning.', 'The Line does not forgive thieves.'] },
  itemName: (id) => ({ medkit: 'Meds', bandage: 'Meds', ammo: 'Ammo', rations: 'Food' }[id] ?? id),
};
/** Black Pine gift ids → Dead Roads resources */
export const DR_GIFT = { medkit: ['meds', 2], bandage: ['meds', 1], ammo: ['ammo', 30], rations: ['food', 2] };
