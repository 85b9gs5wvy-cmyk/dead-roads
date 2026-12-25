// ContractSystem.js – v2.4: the NPC quest & trade loop, Quest Boards, and tiered gun unlocks.
//
//   • Six stationed contacts stand at fixed places on the map (survivor.glb, tinted per role – they are only built
//     when you are within ~90 m and freed again past ~140 m, so they cost nothing elsewhere). Walk up and press E
//     (touch: Use) to talk: each offers contracts and a barter table.
//   • Contracts (max 3 at a time), all plain JSON in the save:
//       fetch   – scavenge run: a marked crate inside a store / clinic / pharmacy / hardware / gas station; search it
//       clear   – a pack has settled at a diner / warehouse / town block; kill them all
//       heart   – purge a living Plague Heart
//       power   – start a generator (Fuel), re-fuse a fuse box (Materials), throw a knife switch, punch a keypad code
//       rescue  – reach a cornered survivor, clear the pack, escort them to any of your bases (they join if there's room)
//       bounty  – kill a Juggernaut
//     When the job is done it reads READY: turn it in with the contact who gave it, or at any of your Quest Boards.
//   • Trust (reputation) + milestones unlock four gun tiers. Crates only roll guns from unlocked tiers (police
//     armouries one tier ahead); contacts sell unlocked guns for Materials ("scrap"), Ammo, Fuel and spare gear, and
//     every third contract (and every bounty) pays out a gun.
//   • A Quest Board stands at every claimable base (each home site, the Route 9 Garage, the five rural sheds): Use it
//     to see active contracts (track / turn in / abandon), the arsenal tiers, and where every contact is.
//     v2.5b: models/quest_board.glb is the Dead Harvest side-quest notice board (staging/dead-harvest, baked 1:1 –
//     2.76 m wide, 2.68 m tall, front = +Z, origin at the foot; wood reuses models/textures/guns/WalnutWood_256_*).
//     The procedural placeholder below only stands in until it has loaded, and is swapped for it in place.
//     Boards are placed by a free-spot search: clear of colliders, ≥ 2.4 m from every door.
import * as THREE from 'three';
import { NpcActor, SURVIVOR_URL } from './FollowerSystem.js';
import { ARSENAL, ARSENAL_IDS, CLASS_LABEL } from './Arsenal.js';

// ------------------------------------------------------------------ gun tiers
/** v2.6: points behind / beside the Quest Board (board-local, front = +Z) that must be clear before it is placed */
export const BOARD_BACK = [[-1.3, -0.6], [0, -0.6], [1.3, -0.6], [-1.45, 0], [1.45, 0]];
export const TIERS = [
  { n: 1, name: 'Starter · Scavenge', guns: ['glock17_pistol', 'm1911_pistol', 'luger_p08', 'revolver', 'uzi_smg', 'sten_smg', 'sawed_off_shotgun', 'mp5k_smg'] },
  { n: 2, name: 'Farm & Outpost', guns: ['deagle_pistol', 'usp45_silenced', 'p90_smg', 'ppsh_smg', 'kriss_vector', 'spas12_shotgun', 'ak47_rifle', 'm16a4_rifle', 'm1_garand'] },
  { n: 3, name: 'Plague Hearts & the Juggernaut', guns: ['scar_h', 'g36_rifle', 'famas_rifle', 'fn2000_rifle', 'xm8_rifle', 'vss_sniper', 'aa12_shotgun', 'm249_lmg'] },
  { n: 4, name: 'Endgame Arsenal', guns: ['m60_lmg', 'l115_awp', 'barrett_m82', 'minigun'] },
];
export const GUN_TIER = Object.fromEntries(TIERS.flatMap((t) => t.guns.map((g) => [g, t.n])));
export const tierOf = (id) => GUN_TIER[id] ?? 1;
const PRICE = { 1: { materials: 6, ammo: 10 }, 2: { materials: 10, ammo: 16, fuel: 1 }, 3: { materials: 16, ammo: 26, fuel: 2 }, 4: { materials: 24, ammo: 40, fuel: 3, toolkit: 1 } };
/** what each tier needs (checked live; the highest satisfied tier sticks) */
const REQ = {
  2: [{ k: 'trust', n: 25, label: 'Trust 25' }, { k: 'farmOutpost', n: 1, label: 'Claim an outpost, or finish 2 jobs for Dale / Ruth' }],
  3: [{ k: 'trust', n: 70, label: 'Trust 70' }, { k: 'heartOrBoss', n: 1, label: 'Destroy a Plague Heart or kill a Juggernaut' }],
  4: [{ k: 'trust', n: 140, label: 'Trust 140' }, { k: 'bountyOrBoss', n: 1, label: 'Collect a Juggernaut bounty or kill a Juggernaut' }, { k: 'hearts', n: 2, label: 'Destroy 2 Plague Hearts' }],
};

// ------------------------------------------------------------------ the contacts
// anchor = a building / landmark id (main.js passes their x, z, ry); spot = metres in its local frame (+Z = its front)
const NPCS = [
  { id: 'dale', name: 'Dale Hutchins', role: 'Mechanic', anchor: 'outpost', spot: [-3.6, 4.4], color: '#e0a050', letter: 'M',
    look: { jacket: 0x3f4b57, cap: 0xc07a2a, hair: 0x3a2a1c, skin: 0xc49a7e, capOn: true }, kinds: ['power', 'power', 'fetch'],
    fetch: ['hardware', 'gas', 'stripmart'], line: 'Lights, pumps, generators — if it hums, I can make it hum again. Need hands, though.',
    trades: [{ give: { materials: 4 }, get: { fuel: 2 } }, { give: { fuel: 2 }, get: { toolkit: 1 } }, { give: { ammo: 12 }, get: { materials: 5 } }], guns: ['shotgun', 'smg'] },
  { id: 'imani', name: 'Dr. Imani Hale', role: 'Medic', anchor: 'pharmacy', spot: [4.6, 3.4], color: '#7fd0c0', letter: '+',
    look: { jacket: 0xd8d4cc, cap: 0x2f6f6a, hair: 0x15100c, skin: 0x8a5e45, capOn: false }, kinds: ['fetch', 'rescue', 'fetch'],
    fetch: ['clinic', 'pharmacy', 'store'], line: 'People are still out there, hiding in back rooms. And I need supplies to keep the ones we find alive.',
    trades: [{ give: { food: 4 }, get: { meds: 2 } }, { give: { materials: 4 }, get: { meds: 2 } }, { give: { meds: 3 }, get: { ammo: 14 } }], guns: [] },
  { id: 'ruth', name: 'Ruth Sorrel', role: 'Farmer', anchor: 'farmhouse', spot: [-5.2, 5.4], color: '#b9d77a', letter: 'F',
    look: { jacket: 0x6d7a4a, cap: 0x8a6a3a, hair: 0x9a8a78, skin: 0xe2c2aa, capOn: true }, kinds: ['fetch', 'clear', 'rescue'],
    fetch: ['store2', 'mb_store', 'stripmart'], clear: ['pinecreek', 'diner', 'millbrook'], line: 'Ridge Farm feeds a lot of mouths. Keep the roads clear and the pantries full and I\'ll make it worth your while.',
    trades: [{ give: { materials: 3 }, get: { food: 5 } }, { give: { ammo: 8 }, get: { food: 5 } }, { give: { molotov: 1 }, get: { food: 4 } }], guns: ['handgun'] },
  { id: 'boone', name: 'Sgt. Reid Boone', role: 'Guardsman', anchor: 'precinct', spot: [6.0, 3.6], color: '#8fb0ff', letter: 'G',
    look: { jacket: 0x4a5536, cap: 0x2b3122, hair: 0x2a1d14, skin: 0xcfa58a, capOn: true }, kinds: ['clear', 'heart', 'clear'],
    clear: ['diner', 'mb_diner', 'mill', 'freight', 'downtown'], line: 'Guard unit\'s gone. I\'m what\'s left. Clear the nests and I\'ll open the armoury to you.',
    trades: [{ give: { materials: 6 }, get: { ammo: 18 } }, { give: { food: 5 }, get: { ammo: 14 } }, { give: { firecracker: 2 }, get: { ammo: 12 } }], guns: ['rifle', 'marksman', 'lmg'] },
  { id: 'vic', name: 'Vic Santos', role: 'Arms Dealer', anchor: 'mb_store', spot: [5.2, 4.2], color: '#f0c35a', letter: '$',
    look: { jacket: 0x7a3f5c, cap: 0x2b2b2b, hair: 0x15100c, skin: 0xa8765a, capOn: false }, kinds: ['clear', 'fetch'],
    fetch: ['mb_store', 'pharmacy', 'gas'], clear: ['millbrook', 'mill', 'freight'], line: 'Everything\'s for sale. Some of it you have to earn the right to buy.',
    trades: [{ give: { materials: 5 }, get: { ammo: 15 } }, { give: { fuel: 2 }, get: { ammo: 14 } }, { give: { toolkit: 1 }, get: { ammo: 22 } }, { give: { meds: 2 }, get: { ammo: 12 } }], guns: ['*'] },
  { id: 'hollis', name: 'Hollis Crane', role: 'Bounty Hunter', anchor: 'ranger', spot: [-5.0, 5.6], color: '#d8b8ff', letter: 'B',
    look: { jacket: 0x5c4630, cap: 0x3c3c3c, hair: 0x6b6b6b, skin: 0xc79a80, capOn: true }, kinds: ['bounty', 'heart', 'clear'],
    clear: ['downtown', 'freight', 'pinecreek'], line: 'Big ones pay big. Bring me proof a Juggernaut\'s down and you\'ll carry hardware nobody else has.',
    trades: [{ give: { materials: 8 }, get: { ammo: 24 } }, { give: { molotov: 2 }, get: { ammo: 16 } }], guns: ['sniper', 'magnum', 'marksman', 'minigun'] },
];
const NPC = Object.fromEntries(NPCS.map((n) => [n.id, n]));
const STARTER = { npc: 'dale', materials: 3, trust: 3 };   // v2.5c: first job – go and meet the mechanic at the Route 9 Garage

// ------------------------------------------------------------------ job sites
const FETCH = {
  hardware: { name: 'Pine Creek Hardware', item: 'a roll of hand tools' }, gas: { name: 'the Gas Station', item: 'two jerry cans' },
  stripmart: { name: 'the Strip Mart', item: 'a box of batteries' }, clinic: { name: 'the Clinic', item: 'a cooler of insulin' },
  pharmacy: { name: 'County Pharmacy', item: 'a crate of antibiotics' }, store: { name: 'the Corner Market', item: 'a case of canned food' },
  store2: { name: 'Pine Creek General', item: 'seed packets and twine' }, mb_store: { name: 'the Millbrook Grocer', item: 'a sack of flour' },
};
// clear: a building id (pack outside its front) or a town block
const CLEAR = {
  diner: { name: "Rosie's Diner", at: [0, 7] }, mb_diner: { name: 'the Dockside Diner', at: [0, 7] }, mill: { name: 'the Mill Warehouse', at: [0, 8] },
  freight: { name: 'the Freight Warehouse', at: [0, 8] }, downtown: { name: 'Main Avenue downtown', x: 0, z: 40 },
  pinecreek: { name: 'the Pine Creek main street', x: 6.6, z: 744 }, millbrook: { name: 'the Millbrook docks', x: 232, z: -78 },
};
const POWER = [
  { device: 'generator', model: 'portable_generator', anchor: 'freight', spot: [13.5, 3], name: 'the Freight Warehouse yard', cost: { fuel: 1 }, verb: 'start the generator' },
  { device: 'fuse', model: 'fuse_box', anchor: 'mill', spot: [-14.5, 3.5], name: 'the Mill Warehouse', cost: { materials: 2 }, verb: 'replace the fuses' },
  { device: 'switch', model: 'knife_switch', anchor: 'hardware', spot: [10.5, 3], name: 'Pine Creek Hardware', cost: {}, verb: 'throw the knife switch', loud: true },
  { device: 'keypad', model: 'access_keypad', anchor: 'ranger', spot: [6.5, 3.5], name: 'the Ranger Station', cost: {}, verb: 'punch in the relay code', loud: true },
  { device: 'generator', model: 'portable_generator', anchor: 'stripmart', spot: [-7.5, 3], name: 'the Strip Mart lot', cost: { fuel: 1 }, verb: 'start the generator' },
  { device: 'fuse', model: 'fuse_box', anchor: 'gas', spot: [6.5, 6], name: 'the Gas Station', cost: { materials: 2 }, verb: 'replace the fuses' },
];
const RESCUE = [
  { anchor: 'oak_cabin1', spot: [0, 4], name: 'Hillside Cabin' }, { anchor: 'barn', spot: [0, 5], name: 'the Red Barn' },
  { anchor: 'stripmart', spot: [3, 5], name: 'the Strip Mart' }, { anchor: 'mb_house', spot: [0, 4], name: 'the River House' },
  { anchor: 'aptA', spot: [0, 4], name: 'Commerce Apartments' }, { anchor: 'diner', spot: [3, 5], name: "Rosie's Diner" },
];
const PEOPLE = [
  { name: 'Noor Haddad', trait: 'Medic', bio: 'ER nurse. Kept a ward running for three days after the power went.' },
  { name: 'Colt Brannigan', trait: 'Runner', bio: 'Rodeo rider. Doesn\'t sit still, doesn\'t scare easy.' },
  { name: 'Yuki Tanaka', trait: 'Mechanic', bio: 'Ran the county radio shop. Rewires anything.' },
  { name: 'Ben Osei', trait: 'Runner', bio: 'Long-haul trucker who knows every back road in three counties.' },
  { name: 'Lottie Marsh', trait: 'Medic', bio: 'Midwife. Calm voice, steady hands.' },
  { name: 'Ramon Ibarra', trait: 'Mechanic', bio: 'Fixed tractors for every farm on Route 9.' },
];
const MAX_ACTIVE = 3;
const KIND_LABEL = { fetch: 'Scavenge run', clear: 'Clear area', heart: 'Plague Heart purge', power: 'Power-up', rescue: 'Rescue & escort', bounty: 'Juggernaut bounty' };
const RES = { food: 'Food', meds: 'Meds', materials: 'Materials', fuel: 'Fuel', ammo: 'Ammo', molotov: 'Molotov', firecracker: 'Firecrackers', toolkit: 'Toolkit' };
const ITEMS = new Set(['molotov', 'firecracker', 'toolkit']);
const fmt = (o) => Object.entries(o).filter(([, n]) => n).map(([k, n]) => `${n} ${RES[k] ?? k}`).join(' + ') || 'free';
const rint = (a, b, r = Math.random) => a + Math.floor(r() * (b - a + 1));
const esc = (s) => String(s).replace(/[&<>"]/g, (c) => ({ '&': '&amp;', '<': '&lt;', '>': '&gt;', '"': '&quot;' }[c]));

// ------------------------------------------------------------------ UI
const CSS = `
#drq { position: fixed; inset: 0; z-index: 35; display: none; place-items: center; background: rgba(8,7,6,.72); font-family: "Segoe UI", system-ui, sans-serif; color: #e9e1d2; }
#drq.show { display: grid; }
body.dr-panel > :not(#drq):not(canvas):not(script):not(style):not(#rotate-hint):not(#p8guide) { visibility: hidden !important; }
#drq .panel { width: min(560px, 96vw); max-height: 92vh; display: flex; flex-direction: column; background: #1a1712; border: 1px solid rgba(233,225,210,.2); border-top: 3px solid var(--acc, #c9a25c); box-shadow: 0 20px 60px rgba(0,0,0,.6); }
#drq .hd { padding: 12px 16px 8px; display: flex; justify-content: space-between; gap: 10px; align-items: flex-start; }
#drq h3 { margin: 0; font-size: 17px; font-weight: 600; } #drq h3 small { display: block; font-size: 10px; letter-spacing: .22em; text-transform: uppercase; color: var(--acc, #c9a25c); margin-top: 3px; font-weight: 600; }
#drq .x { min-width: 40px; }
#drq .quote { font-style: italic; color: rgba(233,225,210,.6); font-size: 12px; padding: 0 16px 8px; }
#drq .tabs { display: flex; gap: 0; border-bottom: 1px solid rgba(233,225,210,.12); padding: 0 10px; }
#drq .tabs button { border: 0; border-bottom: 2px solid transparent; background: none; padding: 10px 12px; min-height: 40px; color: rgba(233,225,210,.55); }
#drq .tabs button.on { color: #e9e1d2; border-bottom-color: var(--acc, #c9a25c); }
#drq .body { overflow: auto; -webkit-overflow-scrolling: touch; padding: 6px 16px 14px; }
#drq .card { border: 1px solid rgba(233,225,210,.12); background: rgba(233,225,210,.03); padding: 10px 12px; margin: 8px 0; }
#drq .card .t { font-size: 14px; font-weight: 600; } #drq .card .k { font-size: 9px; letter-spacing: .2em; text-transform: uppercase; color: var(--acc, #c9a25c); }
#drq .card.starter { border-color: rgba(227,201,140,.55); border-left: 3px solid #e3c98c; background: rgba(227,201,140,.08); }   /* v2.5c: the first job */
#drq .card p { margin: 5px 0; font-size: 12px; color: rgba(233,225,210,.7); line-height: 1.4; }
#drq .card .rw { font-size: 11px; color: #9fd9a8; } #drq .card .st { font-size: 11px; color: #ffd98a; } #drq .card .st.ready { color: #78c98a; font-weight: 700; }
#drq .row { display: flex; flex-wrap: wrap; gap: 6px; margin-top: 8px; }
#drq button { cursor: pointer; padding: 8px 12px; min-height: 38px; background: rgba(233,225,210,.06); border: 1px solid rgba(233,225,210,.25); color: #e9e1d2;
  font: 600 10px "Segoe UI", system-ui, sans-serif; letter-spacing: .13em; text-transform: uppercase; }
#drq button.go { border-color: var(--acc, #c9a25c); background: rgba(201,162,92,.14); }
#drq button:disabled { opacity: .35; cursor: default; }
#drq .offer { display: grid; grid-template-columns: 1fr auto; gap: 10px; align-items: center; padding: 8px 0; border-top: 1px solid rgba(233,225,210,.08); font-size: 13px; }
#drq .give { color: #e3a07a; } #drq .get { color: #9fd9a8; } #drq .offer small { display: block; font-size: 10px; color: rgba(233,225,210,.45); letter-spacing: .06em; }
#drq .stock { display: flex; flex-wrap: wrap; gap: 3px 12px; font-size: 11px; color: rgba(233,225,210,.55); margin: 4px 0 6px; } #drq .stock b { color: #e9e1d2; margin-left: 3px; }
#drq h4 { margin: 14px 0 4px; font-size: 10px; letter-spacing: .24em; text-transform: uppercase; color: rgba(233,225,210,.55); font-weight: 600; }
#drq .tier { border-left: 3px solid rgba(233,225,210,.2); padding: 6px 10px; margin: 8px 0; } #drq .tier.on { border-left-color: #78c98a; }
#drq .tier .n { font-weight: 600; font-size: 13px; } #drq .tier .req { font-size: 11px; color: rgba(233,225,210,.6); margin: 3px 0; } #drq .tier .req b { color: #78c98a; }
#drq .chips { display: flex; flex-wrap: wrap; gap: 4px; margin-top: 5px; }
#drq .chip { font-size: 10px; padding: 3px 6px; border: 1px solid rgba(233,225,210,.18); color: rgba(233,225,210,.5); }
#drq .chip.own { color: #78c98a; border-color: rgba(120,201,138,.5); } #drq .chip.av { color: #ffd98a; border-color: rgba(255,217,138,.45); }
#drq .flash { min-height: 16px; font-size: 12px; color: #9fd9a8; padding: 0 16px 8px; }
#drq .empty { font-size: 12px; color: rgba(233,225,210,.45); padding: 12px 0; }
@media (max-height: 520px) { #drq .panel { max-height: 96vh; } #drq .quote { display: none; } #drq .hd { padding: 8px 12px 4px; } #drq .body { padding: 4px 12px 10px; } }
#contractpill { position: fixed; left: 12px; top: 128px; z-index: 7; pointer-events: none; max-width: min(300px, 60vw); font: 600 11px "Segoe UI", system-ui, sans-serif;
  color: #f0e6cc; background: rgba(18,16,12,.62); border: 1px solid rgba(143,176,255,.4); border-radius: 4px; padding: 5px 8px; text-shadow: 0 1px 2px #000; display: none; }
#contractpill.show { display: block; } #contractpill b { color: #9fd9ff; } #contractpill .ok { color: #78c98a; }
body.touch #contractpill { top: 150px; font-size: 10px; }
`;

// ------------------------------------------------------------------ placeholder Quest Board (one shared geometry + material)
let _boardGeo = null, _boardMat = null;
function boardGeometry() {
  if (_boardGeo) return _boardGeo;
  const parts = [   // [cx, cy, cz, sx, sy, sz, r, g, b]
    [-0.78, 0.95, 0, 0.09, 1.9, 0.09, 0.32, 0.22, 0.13], [0.78, 0.95, 0, 0.09, 1.9, 0.09, 0.32, 0.22, 0.13],   // posts
    [0, 1.32, 0, 1.6, 0.95, 0.06, 0.55, 0.42, 0.28],                                                        // cork panel
    [0, 1.83, 0.02, 1.84, 0.08, 0.22, 0.26, 0.18, 0.11], [0, 0.83, 0.02, 1.64, 0.05, 0.1, 0.26, 0.18, 0.11],   // roof plank, ledge
    [-0.5, 1.48, 0.036, 0.26, 0.32, 0.006, 0.93, 0.9, 0.8], [-0.12, 1.4, 0.036, 0.22, 0.3, 0.006, 0.95, 0.86, 0.55],
    [0.28, 1.5, 0.036, 0.3, 0.24, 0.006, 0.9, 0.88, 0.82], [0.5, 1.16, 0.036, 0.24, 0.3, 0.006, 0.85, 0.35, 0.28],
    [-0.36, 1.1, 0.036, 0.3, 0.22, 0.006, 0.92, 0.9, 0.84], [0.06, 1.08, 0.036, 0.2, 0.26, 0.006, 0.55, 0.75, 0.9],
  ];
  const P = [], N = [], C = [], I = [];
  const faces = [[0, 0, 1], [0, 0, -1], [1, 0, 0], [-1, 0, 0], [0, 1, 0], [0, -1, 0]];
  for (const [cx, cy, cz, sx, sy, sz, r, g, b] of parts) {
    for (const n of faces) {
      const u = n[0] ? [0, 1, 0] : [1, 0, 0], v = [n[1] * u[2] - n[2] * u[1], n[2] * u[0] - n[0] * u[2], n[0] * u[1] - n[1] * u[0]];
      const base = P.length / 3;
      for (const [a, c] of [[-1, -1], [1, -1], [1, 1], [-1, 1]]) {
        P.push(cx + (n[0] + u[0] * a + v[0] * c) * sx / 2, cy + (n[1] + u[1] * a + v[1] * c) * sy / 2, cz + (n[2] + u[2] * a + v[2] * c) * sz / 2);
        N.push(...n); C.push(r, g, b);
      }
      I.push(base, base + 1, base + 2, base, base + 2, base + 3);
    }
  }
  const g = new THREE.BufferGeometry();
  g.setAttribute('position', new THREE.Float32BufferAttribute(P, 3)); g.setAttribute('normal', new THREE.Float32BufferAttribute(N, 3));
  g.setAttribute('color', new THREE.Float32BufferAttribute(C, 3)); g.setIndex(I);
  // the winding above is not guaranteed outward for every face – render both sides (it is one small mesh)
  _boardMat = new THREE.MeshStandardMaterial({ vertexColors: true, roughness: 0.88, metalness: 0, side: THREE.DoubleSide });
  _boardGeo = g; return g;
}

export class ContractSystem extends EventTarget {
  /**
   * @param {object} o { scene, loader, zombies, scavenge, community, game, base, hud, audio, map, controller, camera, weapon,
   *   interior, hearts, bosses, quests, outposts[], anchors{id:{x,z,ry}}, heightAt(x,z), touch, onOpen(), onClose() }
   * Events: 'changed' (save moment)
   */
  constructor(o) {
    super();
    Object.assign(this, o);
    this.trust = 0; this.tier = 1; this.n = 0; this.done = 0; this.byNpc = {}; this.bounties = 0;
    this.starter = 0;             // v2.5c: 0 not seen · 1 tracking Dale · 2 done (new games get the yard board hook)
    this.active = [];             // contracts (plain JSON)
    this.offers = {};             // npc id → [contract templates]
    this.stock = {};              // npc id → { guns: [ids], left: [n per trade] }
    this.rt = new Map();          // contract id → runtime handles (crate, pack, prop, actor)
    this.stations = NPCS.map((d) => ({ d, actor: null, loading: false, pos: null, yaw: 0, safe: null }));
    this.boards = [];             // { key, name, kind: 'home'|'outpost', site, ref, obj, pos, yaw, tried }
    this._ePrev = false; this._hold = 0; this._t = 0;
    for (const d of NPCS) this.#refresh(d.id);
    if (typeof document !== 'undefined') {
      const st = document.createElement('style'); st.textContent = CSS; document.head.appendChild(st);
      this.el = document.createElement('div'); this.el.id = 'drq'; document.body.appendChild(this.el);
      this.el.addEventListener('pointerdown', (e) => { if (e.target === this.el) this.close(); });
      this.pill = document.createElement('div'); this.pill.id = 'contractpill'; document.body.appendChild(this.pill);
      window.addEventListener('keydown', (e) => { if (this.isOpen && (e.code === 'Escape' || e.code === 'Tab')) { e.preventDefault(); this.close(); } });
    }
    this.boardModel = null;
    this.loader?.load?.('./models/quest_board.glb').then((inst) => {
      this.boardModel = inst;
      for (const B of this.boards) {   // v2.5b: boards placed before the model arrived swap their placeholder for it
        if (!B.obj || !B.obj.isMesh) continue;
        const o = inst.scene.clone(true), old = B.obj;
        o.name = old.name; o.position.copy(old.position); o.rotation.copy(old.rotation); o.visible = old.visible;
        o.traverse((q) => { if (q.isMesh) { q.castShadow = true; q.receiveShadow = true; } });
        old.parent?.remove(old); this.removeColliders?.(`qboard:${B.key}`);
        this.scene.add(o); o.updateMatrixWorld(true); this.addColliders?.(o, `qboard:${B.key}`); B.obj = o;
      }
    }).catch(() => { /* placeholder it is */ });
  }

  // ================================================================== geometry helpers
  /** v3.0.8b: what to call a job's place – the anchor's own name when it was moved to another building (a Random world's
   *  Harlow Fuel), else the job's default ('the Gas Station') */
  #placeName(id, fallback) {
    const a = this.anchors?.[id]?.name; if (!a) return fallback;
    return /^the /i.test(fallback) && !/^the /i.test(a) && a.toLowerCase() !== fallback.slice(4).toLowerCase() ? a : fallback;
  }
  /** v3.0.8b: a saved fetch / power job whose building has moved (or gone) – re-aim it at the current anchor, or drop it */
  #reanchor(c) {
    const id = c.kind === 'fetch' ? c.bld : c.kind === 'power' ? POWER[c.pi]?.anchor : null; if (!id) return true;
    if (!this.anchors?.[id]) return false;
    const P = c.kind === 'power' ? POWER[c.pi] : null, p = P ? this.#W(id, P.spot[0], P.spot[1]) : this.#W(id, 0, -4);
    if (p && Math.hypot(p.x - c.x, p.z - c.z) > 20) { c.x = p.x; c.z = p.z; }
    return true;
  }
  #W(anchorId, lx, lz) {
    const a = this.anchors?.[anchorId]; if (!a) return null;
    const c = Math.cos(a.ry ?? 0), s = Math.sin(a.ry ?? 0);
    return { x: a.x + lx * c + lz * s, z: a.z - lx * s + lz * c, ry: a.ry ?? 0 };
  }
  /** ground height at a spot if a 0.35 m-radius body can stand there (no collider overlap, not in a wall), else null */
  #free(x, z, yHint = null, r = 0.35) {
    const y0 = yHint ?? this.heightAt(x, z);
    const y = this.zombies.groundAt ? this.zombies.groundAt(x, z, y0 + 0.6) : y0;
    const p = new THREE.Vector3(x, y, z), q = p.clone();
    if (this.zombies.collide) { this.zombies.collide(q); if (Math.hypot(q.x - x, q.z - z) > 0.02) return null; }
    if (r > 0.35) for (const [dx, dz] of [[r, 0], [-r, 0], [0, r], [0, -r]]) { const w = new THREE.Vector3(x + dx, y, z + dz), w2 = w.clone(); this.zombies.collide?.(w2); if (Math.hypot(w2.x - w.x, w2.z - w.z) > 0.02) return null; }
    if (this.interior?.standOk && !this.interior.standOk(x, z, y)) return null;
    return y;
  }
  #doors() { return (this._doors ??= { t: 0, list: [] }); }
  #nearDoor(x, z, min = 2.4) {
    const D = this.#doors();
    if (performance.now() - D.t > 4000) { D.t = performance.now(); D.list = (this.interior?.mapShapes?.() ?? []).map((s) => s.door).filter(Boolean); }
    return D.list.some((d) => Math.hypot(d.x - x, d.z - z) < min);
  }
  /** first free spot from a list of candidate world points */
  #pick(cands, { r = 0.35, door = 2.0 } = {}) {
    for (const c of cands) { if (door && this.#nearDoor(c.x, c.z, door)) continue; const y = this.#free(c.x, c.z, c.y ?? null, r); if (y !== null) return { x: c.x, y, z: c.z }; }
    return null;
  }
  #ring(x, z, r0 = 1, r1 = 5, n = 10) { const out = [{ x, z }]; for (let r = r0; r <= r1; r += 1) for (let k = 0; k < n; k++) { const a = (k / n) * Math.PI * 2 + r; out.push({ x: x + Math.cos(a) * r, z: z + Math.sin(a) * r }); } return out; }
  get #player() { return this.controller.position; }

  // ================================================================== tiers / trust
  stats() {
    const hearts = (this.hearts?.hearts ?? []).filter((h) => h.dead).length;
    const bosses = (this.bosses?.bosses ?? []).filter((b) => b.dead).length;
    const outpost = (this.outposts ?? []).some((o) => o.claimed);
    const fo = (this.byNpc.dale ?? 0) + (this.byNpc.ruth ?? 0);
    return { trust: this.trust, farmOutpost: outpost || fo >= 2 ? 1 : 0, heartOrBoss: hearts + bosses > 0 ? 1 : 0, hearts, bounties: this.bounties, bountyOrBoss: this.bounties >= 1 || bosses >= 1 ? 1 : 0, bosses, outpost, fo };   // v2.6.2.1: tier 4 - bounty OR Juggernaut kill
  }
  #computeTier() {
    const S = this.stats(); let t = 1;
    for (const n of [2, 3, 4]) { if (REQ[n].every((r) => (S[r.k] ?? 0) >= r.n)) t = n; else break; }
    return t;
  }
  #checkTier(quiet = false) {
    const t = this.#computeTier();
    if (t > this.tier) {
      const from = this.tier; this.tier = t;
      if (!quiet) for (let n = from + 1; n <= t; n++) {
        this.hud.banner?.(`Arsenal tier ${n} unlocked`, [TIERS[n - 1].name, `${TIERS[n - 1].guns.length} new guns can turn up in crates and at the traders`, 'Check any Quest Board → Arsenal']);
        this.audio?.upgrade?.();
      }
      for (const d of NPCS) this.#refreshStock(d.id);
      this.dispatchEvent(new CustomEvent('changed'));
    }
  }
  /** WeaponSystem.lootRoll: which guns a crate may hand out (armouries / boost ≥ 1 reach one tier further) */
  lootAllow(opts = {}) {
    const max = Math.min(4, this.tier + ((opts.boost ?? 0) >= 1 ? 1 : 0));
    return new Set(ARSENAL_IDS.filter((id) => tierOf(id) <= max));
  }
  #unownedAt(maxTier, classes = null) {
    const owned = this.weapon?.owned ?? new Set();
    return ARSENAL_IDS.filter((id) => !owned.has(id) && tierOf(id) <= maxTier && (!classes || classes.includes('*') || classes.includes(ARSENAL[id].cls)));
  }

  // ================================================================== offers / stock
  #refresh(npcId) {
    const d = NPC[npcId]; if (!d) return;
    const list = []; const tries = [...d.kinds];
    for (const kind of tries) { const c = this.#make(d, kind); if (c && !list.some((x) => x.title === c.title)) list.push(c); }
    this.offers[npcId] = list;
    this.#refreshStock(npcId);
  }
  #refreshStock(npcId) {
    const d = NPC[npcId]; const cur = this.stock[npcId];
    const pool = d.guns.length ? this.#unownedAt(this.tier, d.guns) : [];
    const n = d.guns.includes('*') ? 6 : Math.min(2, pool.length);
    const guns = d.guns.includes('*') ? pool.sort((a, b) => tierOf(b) - tierOf(a)).slice(0, n) : pool.sort(() => Math.random() - 0.5).slice(0, n);
    this.stock[npcId] = { guns, left: cur?.left?.length === d.trades.length ? cur.left : d.trades.map(() => 3) };
  }
  /** a fresh contract template from contact d (null if nothing fits right now) */
  #make(d, kind) {
    const T = this.tier, r = Math.random, base = { npc: d.id, kind, have: 0, need: 1, state: 'active' };
    const rew = (trust, extra) => ({ trust, materials: rint(2, 4) + T * 2, ammo: rint(4, 8) + T * 4, ...extra });
    if (kind === 'fetch') {
      const ids = (d.fetch ?? Object.keys(FETCH)).filter((id) => this.anchors?.[id]); if (!ids.length) return null;
      const id = ids[Math.floor(r() * ids.length)], F = FETCH[id], p = this.#W(id, 0, -4), nm = this.#placeName(id, F.name);   // v3.0.8b: the real building's name (Harlow Fuel, not 'the Gas Station')
      return { ...base, bld: id, x: p.x, z: p.z, title: `Bring ${F.item} from ${nm}`, text: `There's ${F.item} somewhere inside ${nm}. I've marked the crate — search it and bring it to me.`, reward: rew(8, { meds: d.id === 'imani' ? 2 : 0, food: d.id === 'ruth' ? 3 : 0 }) };
    }
    if (kind === 'clear') {
      const ids = (d.clear ?? Object.keys(CLEAR)).filter((id) => CLEAR[id].x !== undefined || this.anchors?.[id]); if (!ids.length) return null;
      const id = ids[Math.floor(r() * ids.length)], C = CLEAR[id], p = C.x !== undefined ? { x: C.x, z: C.z } : this.#W(id, C.at[0], C.at[1]);
      const need = 5 + Math.min(4, T) + rint(0, 2);
      return { ...base, site: id, x: p.x, z: p.z, need, sprint: T >= 2 ? Math.min(3, T - 1) : 0, title: `Clear the pack at ${C.name}`, text: `A pack's settled in at ${C.name}. ${need} of them, maybe more. Put them down.`, reward: rew(10) };
    }
    if (kind === 'heart') {
      const alive = (this.hearts?.hearts ?? []).map((h, i) => ({ h, i })).filter(({ h }) => !h.dead && !this.active.some((c) => c.kind === 'heart' && c.heart === i));
      if (!alive.length) return null;
      const { h, i } = alive[Math.floor(r() * alive.length)];
      return { ...base, heart: i, x: h.pos.x, z: h.pos.z, title: `Purge the ${h.name} Plague Heart`, text: `The thing at ${h.name} keeps pumping them out. Burn it, shoot it, whatever it takes.`, reward: rew(25, { fuel: 2 }) };
    }
    if (kind === 'power') {
      const opts = POWER.filter((P) => this.anchors?.[P.anchor] && !this.active.some((c) => c.kind === 'power' && c.site === P.anchor + P.device)); if (!opts.length) return null;
      const P = opts[Math.floor(r() * opts.length)], p = this.#W(P.anchor, P.spot[0], P.spot[1]), nm = this.#placeName(P.anchor, P.name);   // v3.0.8b
      return { ...base, site: P.anchor + P.device, pi: POWER.indexOf(P), x: p.x, z: p.z, title: `Power-up: ${P.verb} at ${nm}`, text: `I need the ${P.device === 'keypad' ? 'relay' : P.device} at ${nm} back on line. ${fmt(P.cost) === 'free' ? 'It\'ll be loud — expect company.' : `Bring ${fmt(P.cost)}.`}`, reward: rew(10, { fuel: P.device === 'generator' ? 0 : 1 }) };
    }
    if (kind === 'rescue') {
      const sites = RESCUE.filter((S) => this.anchors?.[S.anchor] && !this.active.some((c) => c.kind === 'rescue' && c.site === S.anchor)); if (!sites.length) return null;
      const S = sites[Math.floor(r() * sites.length)], p = this.#W(S.anchor, S.spot[0], S.spot[1]);
      const taken = new Set((this.community?.survivors ?? []).map((s) => s.name)), person = PEOPLE.find((q) => !taken.has(q.name) && !this.active.some((c) => c.person?.name === q.name)) ?? PEOPLE[Math.floor(r() * PEOPLE.length)];
      return { ...base, site: S.anchor, x: p.x, z: p.z, person: { ...person }, phase: 'trapped', need: 4 + Math.min(3, T), title: `Rescue ${person.name.split(' ')[0]} at ${S.name}`, text: `${person.name} is holed up at ${S.name} with the dead at the door. Get them out and bring them to one of your bases.`, reward: rew(15, { meds: 1 }) };
    }
    if (kind === 'bounty') {
      const alive = (this.bosses?.bosses ?? []).filter((b) => !b.dead && !this.active.some((c) => c.kind === 'bounty' && c.boss === b.id));
      if (!alive.length) return null;
      const b = alive[Math.floor(r() * alive.length)], at = b.z?.pos ?? b.pos ?? { x: 0, z: 0 };
      return { ...base, boss: b.id, x: at.x, z: at.z, title: 'Juggernaut bounty', text: 'One of the big ones is still walking. Put it down for good — I pay in hardware.', reward: rew(40, { fuel: 3, ammo: 30 + T * 6, gun: 1 }) };
    }
    return null;
  }

  // ================================================================== accept / progress / turn in
  accept(npcId, i) {
    if (this.active.length >= MAX_ACTIVE) return { ok: false, why: `You can carry ${MAX_ACTIVE} contracts at a time` };
    const t = this.offers[npcId]?.[i]; if (!t) return { ok: false, why: 'Gone' };
    const c = { ...t, id: ++this.n, reward: { ...t.reward }, person: t.person ? { ...t.person } : undefined };
    this.offers[npcId].splice(i, 1);
    this.active.push(c);
    this.#begin(c);
    this.map?.setWaypoint?.({ x: c.x, z: c.z }, { silent: true });
    this.hud.toast(`Contract: ${c.title} — marked on your map`);
    this.dispatchEvent(new CustomEvent('changed'));
    return { ok: true, c };
  }
  abandon(id) {
    const c = this.active.find((x) => x.id === id); if (!c) return;
    this.#cleanup(c); this.active = this.active.filter((x) => x !== c);
    this.trust = Math.max(0, this.trust - 2);
    this.dispatchEvent(new CustomEvent('changed'));
  }
  /** turn in a READY contract (at its contact, or at a Quest Board) */
  turnIn(id) {
    const c = this.active.find((x) => x.id === id); if (!c || c.state !== 'ready') return null;
    const R = c.reward, got = [];
    for (const k of ['materials', 'ammo', 'fuel', 'meds', 'food']) if (R[k]) { this.game.addResource(k, R[k]); got.push(`+${R[k]} ${RES[k]}`); }
    this.trust += R.trust; got.unshift(`+${R.trust} Trust`);
    this.done++; this.byNpc[c.npc] = (this.byNpc[c.npc] ?? 0) + 1;
    if (c.kind === 'bounty') this.bounties++;
    let gun = null;
    if (R.gun || this.done % 3 === 0) {   // bounties pay from one tier further than you could buy – the heavy stuff
      const pool = this.#unownedAt(c.kind === 'bounty' ? Math.min(4, this.tier + 1) : this.tier); const top = Math.max(0, ...pool.map(tierOf));
      const best = pool.filter((g) => tierOf(g) === top);
      if (best.length) { gun = best[Math.floor(Math.random() * best.length)]; this.weapon?.grantArm?.(gun); got.push(ARSENAL[gun].name.toUpperCase()); }
      else { this.game.addResource('ammo', 20); got.push('+20 Ammo'); }
    }
    this.#cleanup(c); this.active = this.active.filter((x) => x !== c);
    this.audio?.upgrade?.();
    this.hud.banner?.('Contract complete', [`${NPC[c.npc].name}: “${c.kind === 'bounty' ? 'Hell of a thing. Here — you earned this.' : 'Good work. I won\'t forget it.'}”`, got.join(' · '), ...(gun ? ['New gun — press 4 / Swap to equip'] : [])]);
    this.#checkTier();
    if ((this.offers[c.npc]?.length ?? 0) < 2) { const more = this.#make(NPC[c.npc], NPC[c.npc].kinds[this.done % NPC[c.npc].kinds.length]); if (more) this.offers[c.npc].push(more); }
    this.dispatchEvent(new CustomEvent('changed'));
    return { gun, got };
  }
  #ready(c, line) {
    if (c.state === 'ready') return;
    c.state = 'ready';
    this.hud.toast(`${line ?? c.title} — done. Report to ${NPC[c.npc].name.split(' ').slice(-1)[0]} or any Quest Board`);
    this.audio?.pickup?.();
    this.dispatchEvent(new CustomEvent('changed'));
  }

  /** spawn what a contract needs now (zombie packs); the rest (crates, props, survivors) appears when you get close */
  async #begin(c) {
    const R = this.rt.get(c.id) ?? { pack: new Set() }; this.rt.set(c.id, R);
    const packFor = async (x, z, n, sprint = 0) => {
      for (let k = 0; k < n; k++) {
        const a = (k / Math.max(1, n)) * Math.PI * 2 + 0.4, at = new THREE.Vector3(x + Math.cos(a) * (3.5 + (k % 2)), 0, z + Math.sin(a) * (3.5 + (k % 2)));
        at.y = this.heightAt(at.x, at.z);
        try { const zz = await this.zombies.addSpecial(k < sprint ? 'sprinter' : 'walker', at); if (!this.active.includes(c)) return; zz.contractId = c.id; R.pack.add(zz); } catch { /* model failed */ }
      }
    };
    if (c.kind === 'clear' && c.state === 'active') await packFor(c.x, c.z, c.need - c.have, c.sprint ?? 0);
    if (c.kind === 'rescue' && c.phase === 'trapped' && c.state === 'active') await packFor(c.x, c.z, c.need - c.have, this.tier >= 3 ? 1 : 0);
    this.#pill();
  }
  #cleanup(c) {
    const R = this.rt.get(c.id); if (!R) return;
    for (const z of R.pack) z.contractId = undefined;
    if (R.crate) { this.scavenge?.detachKeyed?.(R.crate.key); R.crate.obj.parent?.remove(R.crate.obj); this.removeColliders?.(`contract${c.id}`); }
    if (R.prop) { R.prop.obj.parent?.remove(R.prop.obj); this.removeColliders?.(`cprop${c.id}`); R.prop.lamp?.parent?.remove(R.prop.lamp); }
    if (R.actor) { const i = this.zombies.npcs?.indexOf(R.actor.npc) ?? -1; if (i >= 0) this.zombies.npcs.splice(i, 1); R.actor.dispose(); }
    this.rt.delete(c.id);
    const w = this.map?.waypoint; if (w && Math.hypot(w.x - c.x, w.z - c.z) < 2) this.map.setWaypoint(null, { silent: true });
    this.#pill();
  }

  /** ZombieManager.onKill */
  onKill(z) {
    if (!z?.contractId) return;
    const c = this.active.find((x) => x.id === z.contractId); z.contractId = undefined;
    const R = c && this.rt.get(c.id); if (!c || !R) return;
    R.pack.delete(z);
    if (c.kind === 'clear' && c.state === 'active') { c.have++; if (c.have >= c.need) this.#ready(c, `${c.title}`); else this.hud.toast(`${c.have}/${c.need} cleared`); }
    if (c.kind === 'rescue' && c.phase === 'trapped') { c.have = Math.min(c.need, c.have + 1); }
    this.#pill();
  }
  /** ScavengeSystem.onSearched */
  onSearched(cont) {
    if (!cont?.key?.startsWith('contract:')) return;
    const c = this.active.find((x) => `contract:${x.id}` === cont.key);
    if (c && c.kind === 'fetch' && c.state === 'active') { c.have = 1; this.#ready(c, `Got ${FETCH[c.bld]?.item ?? 'it'}`); }
  }

  // ================================================================== per frame
  update(dt, { paused = false, driving = false } = {}) {
    if (paused) return;
    const p = this.#player, cdl = this.controller;
    const k = cdl.keys?.has('KeyE'), pressed = k && !this._ePrev; this._ePrev = k;
    let prompted = false;
    // ---- contacts
    for (const S of this.stations) {
      S.pos ??= this.#stationSpot(S);
      if (!S.pos) continue;
      const d = Math.hypot(p.x - S.pos.x, p.z - S.pos.z);
      if (d < 90 && !S.actor && !S.loading) this.#spawnStation(S);
      else if (d > 140 && S.actor) { S.actor.dispose(); S.actor = null; }
      const a = S.actor; if (!a) continue;
      a.update(dt);
      if (d < 10) { a.face(p, dt, 2.5); if (a.anim !== 'Idle' && a.busyT <= 0) a.play('Idle', 0.3, false); }
      a.place();
      if (!driving && !prompted && d < 3.0 && cdl.enabled && !this.game.dead) {
        const ready = this.active.filter((c) => c.npc === S.d.id && c.state === 'ready').length, offers = this.offers[S.d.id]?.length ?? 0;
        this.hud.prompt(`<kbd>E</kbd> — Talk to ${S.d.name}`, `${S.d.role} · ${ready ? `${ready} contract${ready > 1 ? 's' : ''} ready to turn in` : `${offers} contract${offers === 1 ? '' : 's'} on offer`} · barter`, 'interact');
        prompted = true; if (pressed) this.openNpc(S.d.id);
      }
    }
    // ---- Quest Boards
    for (const B of this.boards) {
      const d = Math.hypot(p.x - B.anchor().x, p.z - B.anchor().z);
      if (!B.obj && !B.tried && d < 70) this.#placeBoard(B);
      if (!B.obj) continue;
      const near = Math.hypot(p.x - B.stand.x, p.z - B.stand.z), lit = this.starter < 2 && B.kind === 'home' && B.usable();
      B.obj.visible = d < 160;
      // v2.5c starter hook: a lantern swings on your home board until the first job is done, and a new game says so once
      if (B.lamp) { B.lamp.visible = lit && B.obj.visible; if (lit) B.lamp.material.color.setRGB(2.2 + Math.sin(performance.now() / 260) * 0.8, 1.3, 0.35); }
      if (lit && !this._hinted && d < 45 && !driving) { this._hintT = (this._hintT ?? 3) - dt; if (this._hintT <= 0) { this._hinted = true; this.hud.toast('\u{1F4CB} Your first job is posted on the Quest Board in the yard', 6); } }
      if (!driving && !prompted && near < 2.2 && cdl.enabled && !this.game.dead) {   // v2.5c: 2.2 m (was 1.6) – easy to hit on touch
        const use = B.usable();
        this.hud.prompt(use ? '<kbd>E</kbd> — Quest Board' : 'Quest Board',   // touch reads "Use — Quest Board"
           use && this.starter < 2 && B.kind === 'home' ? 'Your first job is posted here' : use ? `${this.active.length}/${MAX_ACTIVE} contracts · ${this.active.filter((c) => c.state === 'ready').length} ready · Arsenal tier ${this.tier}` : B.why(), use ? 'interact' : null);
        prompted = true; if (use && pressed) this.openBoard(B);
      }
    }
    // ---- contracts
    for (const c of [...this.active]) this.#tick(c, dt, { p, driving, pressed: pressed && !prompted, prompt: () => { prompted = true; } });
    this._t -= dt;
    if (this._t <= 0) { this._t = 1; this.#checkTier(); this.#pill(); }
  }

  #tick(c, dt, { p, driving, pressed, prompt }) {
    const R = this.rt.get(c.id) ?? (this.rt.set(c.id, { pack: new Set() }), this.rt.get(c.id));
    const d = Math.hypot(p.x - c.x, p.z - c.z);
    if (c.kind === 'heart' && c.state === 'active' && this.hearts?.hearts?.[c.heart]?.dead) this.#ready(c, 'Plague Heart purged');
    if (c.kind === 'bounty' && c.state === 'active') {
      const b = this.bosses?.bosses?.find((x) => x.id === c.boss);
      if (b?.z?.pos && !b.dead) { c.x = b.z.pos.x; c.z = b.z.pos.z; }
      if (b?.dead) this.#ready(c, 'Juggernaut down');
    }
    if (c.kind === 'fetch' && c.state === 'active' && !R.crate && !R.loading && d < 70) this.#spawnCrate(c, R);
    if (c.kind === 'power') {
      if (!R.prop && !R.loading && d < 90) this.#spawnProp(c, R);
      if (R.prop && c.state === 'active' && !driving) {
        const P = POWER[c.pi], o = R.prop.obj.position, near = Math.hypot(p.x - o.x, p.z - o.z) < 2.3;
        if (near && this.controller.enabled) {
          const short = Object.entries(P.cost).find(([k, n]) => (ITEMS.has(k) ? this.game.inventory?.[k] ?? 0 : this.game.resources[k] ?? 0) < n);
          if (short) { this.hud.prompt(`${P.verb[0].toUpperCase()}${P.verb.slice(1)}`, `Needs ${fmt(P.cost)}`, null); prompt(); }
          else {
            const held = this.controller.keys?.has('KeyE');
            this._hold = held ? this._hold + dt : 0;
            this.hud.prompt(`Hold <kbd>E</kbd> — ${P.verb}`, fmt(P.cost) === 'free' ? 'It will make a racket' : `Uses ${fmt(P.cost)}`, 'interact'); prompt();
            this.hud.progress?.(this._hold / 2.2);
            if (this._hold >= 2.2) {
              this._hold = 0; this.hud.progress?.(0);
              for (const [k, n] of Object.entries(P.cost)) { if (ITEMS.has(k)) this.game.addItem(k, -n); else this.game.addResource(k, -n); }
              this.#powerOn(R.prop); if (P.loud) this.game.emitNoise?.(o, 45, { loudness: 1, source: 'crash' });
              this.#ready(c, `${P.verb[0].toUpperCase()}${P.verb.slice(1)}`);
            }
          }
        }
      }
    }
    if (c.kind === 'rescue') this.#tickRescue(c, R, dt, { p, d, driving, pressed, prompt });
  }

  #tickRescue(c, R, dt, { p, d, driving, pressed, prompt }) {
    if (c.state === 'ready') return;
    if (!R.actor && !R.loading && (d < 110 || c.phase === 'escort')) {
      R.loading = true;
      this.#actor(c.person.name, { jacket: 0x8b8b92, cap: 0x2a3550, hair: 0x2a1d14, skin: 0xcfa58a, capOn: false }).then((a) => {
        R.loading = false; if (!a) return;
        if (!this.active.includes(c)) { a.dispose(); return; }
        R.actor = a; a.health = 100; a.npc.hidden = c.phase === 'trapped' && d > 45;
        const at = c.phase === 'escort' ? { x: p.x + 1.5, y: p.y, z: p.z + 1.5 } : (this.#pick(this.#ring(c.x, c.z, 0, 3, 8), { door: 0 }) ?? { x: c.x, y: this.heightAt(c.x, c.z), z: c.z });
        a.placeAt(at, 0); if (a.gun) a.gun.visible = false;
        a.onHurt = (amount) => {
          if (this.game.cheats?.god) return;
          a.health -= amount * 0.5; if (a.busyT <= 0) { a.play('Hit', 0.05); a.busyT = 0.35; }
          if (a.health <= 0 && !a.dead) { a.dead = true; a.npc.alive = false; a.play('Death', 0.1); a.busyT = 99; this.hud.subtitle?.('Contract failed', `${c.person.name} didn't make it.`, 6); this.#fail(c); }
        };
        this.zombies.npcs?.push(a.npc);
        a.play(c.phase === 'trapped' ? 'Wave' : 'Idle', 0);
      });
    }
    const a = R.actor; if (!a || a.dead) return;
    a.update(dt);
    const near = Math.hypot(p.x - a.pos.x, p.z - a.pos.z);
    if (c.phase === 'trapped') {
      if (near < 45) a.npc.hidden = false;
      if (a.busyT <= 0) a.play(near < 40 ? 'Guard' : 'Wave', 0.3, false);
      a.face(p, dt, 2); a.place();
      const left = [...R.pack].filter((z) => z.state !== 'Dead').length;
      if (left === 0 && near < 4 && !driving && this.controller.enabled) {
        this.hud.prompt(`<kbd>E</kbd> — “Stay close. I'll get you somewhere safe.”`, `${c.person.trait} · escort ${c.person.name.split(' ')[0]} to any of your bases`, 'interact'); prompt();
        if (pressed) { c.phase = 'escort'; a.npc.hidden = true; this.hud.subtitle?.(c.person.name, '“Okay. Okay — I\'m right behind you.”', 5); this.dispatchEvent(new CustomEvent('changed')); }
      }
      return;
    }
    // escort: follow; ride along when you drive
    if (driving) { a.root.visible = false; a.riding = true; a.npc.riding = true; return; }
    if (a.riding) { a.riding = false; a.npc.riding = false; a.root.visible = true; a.placeAt({ x: p.x + 1.4, y: p.y, z: p.z + 1.0 }, 0); }
    if (near > 30) a.placeAt({ x: p.x + 1.5, y: p.y, z: p.z - 1.0 }, 0);   // fell behind: catch up out of sight
    else if (near > 2.6) { a.moveToward(p, near > 8 ? 4.4 : 1.6, dt); a.locomote(); } else { a.speed = 0; a.face(p, dt, 3); a.locomote(); a.place(); }
    const safe = this.#safeBases().find((b) => Math.hypot(a.pos.x - b.x, a.pos.z - b.z) < b.r);
    if (safe) {
      const s = this.community?.addSurvivor?.(c.person);
      this.#ready(c, `${c.person.name.split(' ')[0]} is safe at ${safe.name}`);
      this.hud.subtitle?.(c.person.name, s ? '“Thank you. I\'ll pull my weight — I promise.”' : '“You\'re full up? That\'s fine. I\'ll make my own way from here.”', 6);
      const i = this.zombies.npcs?.indexOf(a.npc) ?? -1; if (i >= 0) this.zombies.npcs.splice(i, 1);
      a.dispose(); R.actor = null;
    }
  }
  #fail(c) {
    setTimeout(() => { this.#cleanup(c); this.active = this.active.filter((x) => x !== c); this.dispatchEvent(new CustomEvent('changed')); }, 6000);
    this.trust = Math.max(0, this.trust - 3);
  }
  #safeBases() {
    const out = [];
    if (this.base?.center) out.push({ x: this.base.center.x, z: this.base.center.z, r: 16, name: this.base.homeName ?? 'home' });
    for (const o of this.outposts ?? []) if (o.claimed) out.push({ x: o.center.x, z: o.center.z, r: 13, name: o.name });
    return out;
  }

  // ================================================================== spawning helpers
  async #actor(name, look) {
    let inst = null;
    try { inst = await this.loader.load(SURVIVOR_URL); } catch { return null; }
    if (!inst) return null;
    if (inst.mixer) this.loader.mixers?.delete(inst.mixer);
    return new NpcActor(inst, { scene: this.scene, zombies: this.zombies, look, name });
  }
  #stationSpot(S) {
    const w = this.#W(S.d.anchor, S.d.spot[0], S.d.spot[1]); if (!w) return null;
    return { x: w.x, z: w.z, yaw: w.ry, fixed: false };
  }
  async #spawnStation(S) {
    S.loading = true;
    const a = await this.#actor(S.d.name, S.d.look);
    S.loading = false; if (!a) return;
    // settle on a free spot near the planned one (walls / props / doors are only there once the area has streamed in)
    if (!S.pos.fixed) {
      const best = this.#pick(this.#ring(S.pos.x, S.pos.z, 1, 4, 10), { r: 0.45, door: 2.2 });
      if (best) { S.pos.x = best.x; S.pos.z = best.z; S.pos.fixed = true; }
    }
    a.npc.hidden = true; if (a.gun) a.gun.visible = S.d.id === 'boone' || S.d.id === 'hollis'; if (a.pack) a.pack.visible = S.d.id === 'vic' || S.d.id === 'ruth';
    a.placeAt({ x: S.pos.x, y: this.heightAt(S.pos.x, S.pos.z), z: S.pos.z }, S.pos.yaw);
    a.play(S.d.id === 'boone' ? 'Guard' : 'Idle', 0);
    if (!S.safe && this.zombies.safeZones) { S.safe = { x: S.pos.x, z: S.pos.z, r: 6 }; this.zombies.safeZones.push(S.safe); }   // nothing spawns right on top of a contact (small, so the precinct riot squad still spawns)
    S.actor = a;
  }
  async #spawnCrate(c, R) {
    R.loading = true;
    try {
      const inst = await this.loader.load('./models/supply_crate.glb');
      R.loading = false;
      if (!this.active.includes(c) || R.crate) return;
      // inside the building: its walker / sleeper spots are known-free floor; otherwise just outside the door
      const sp = this.interior?.spawns?.(c.bld);
      const cands = [sp?.walker, ...(sp?.sleepers ?? []).map((s) => s.pos)].filter(Boolean).flatMap((q) => [{ x: q.x + 0.7, z: q.z, y: q.y }, { x: q.x - 0.7, z: q.z, y: q.y }, { x: q.x, z: q.z + 0.7, y: q.y }, { x: q.x, z: q.z - 0.7, y: q.y }]);
      const out = this.#W(c.bld, 1.8, 2.6);
      let at = this.#pick(cands, { door: 1.6 }) ?? (out && this.#pick(this.#ring(out.x, out.z, 0, 3, 8), { door: 1.6 }));
      if (!at) { R.loading = false; return; }   // not streamed in yet – try again next frame
      const o = inst.scene; o.position.set(at.x, at.y, at.z); o.rotation.y = Math.random() * 6.28;
      this.scene.add(o); o.updateMatrixWorld(true); this.addColliders?.(o, `contract${c.id}`);
      R.crate = { obj: o, key: `contract:${c.id}` };
      this.scavenge?.addKeyed?.(R.crate.key, o, { premium: true, label: `${NPC[c.npc].name.split(' ')[0]}'s job` });
      c.x = at.x; c.z = at.z;   // the pin moves onto the crate
    } catch { R.loading = false; }
  }
  async #spawnProp(c, R) {
    const P = POWER[c.pi]; if (!P) return;
    R.loading = true;
    try {
      const inst = await this.loader.load(`./models/${P.model}.glb`);
      if (!this.active.includes(c) || R.prop) { R.loading = false; return; }
      const at = this.#pick(this.#ring(c.x, c.z, 0, 5, 10), { r: 0.5, door: 2.4 });
      if (!at) { R.loading = false; return; }
      const o = inst.scene, a = this.anchors[P.anchor];
      o.position.set(at.x, at.y, at.z);
      o.rotation.y = Math.atan2(a.x - at.x, a.z - at.z) + Math.PI;   // back to the building, front (+Z) to you
      if (P.device === 'switch' || P.device === 'keypad') {   // small wall devices: mounted at chest height on a post
        const depth = P.device === 'switch' ? 0.25 : 0.03;
        const post = new THREE.Mesh(new THREE.BoxGeometry(0.12, 1.25, 0.12), new THREE.MeshStandardMaterial({ color: 0x4a4540, roughness: 0.8 }));
        post.position.set(0, 0.62, -(depth / 2 + 0.06));
        o.children.forEach((ch) => { ch.position.y += 1.05; }); o.add(post);
      }
      this.scene.add(o); o.updateMatrixWorld(true); this.addColliders?.(o, `cprop${c.id}`);
      R.prop = { obj: o }; R.loading = false;
      if (c.state === 'ready') this.#powerOn(R.prop);
      c.x = at.x; c.z = at.z;
    } catch { R.loading = false; }
  }
  #powerOn(prop) {
    if (prop.lamp) return;
    const b = new THREE.Mesh(new THREE.SphereGeometry(0.05, 8, 6), new THREE.MeshBasicMaterial({ color: new THREE.Color(0.4, 3, 0.8) }));
    const bb = new THREE.Box3().setFromObject(prop.obj); b.position.set((bb.min.x + bb.max.x) / 2, bb.max.y + 0.08, (bb.min.z + bb.max.z) / 2);
    this.scene.add(b); prop.lamp = b;
  }

  // ================================================================== Quest Boards
  /**
   * main.js registers every claimable base once its anchor exists:
   *   addBoardSite({ key, name, kind: 'home'|'outpost', anchor: () => ({x,y,z,yaw}), usable: () => bool, why: () => string, offsets? })
   * offsets = candidate [x, z] spots in the anchor's local frame (+Z its front); the first free one wins.
   */
  addBoardSite(s) { this.boards.push({ obj: null, tried: false, ...s }); }
  #placeBoard(B) {
    if (!B.anchor()) return;
    if (B.needs && !B.needs()) return;   // the building has not streamed in yet
    B.tried = true;
    // v2.5c: B.alt = further { anchor(), offsets } tried in order when no primary spot is free (e.g. inside → the yard)
    for (const S of [{ anchor: B.anchor, offsets: B.offsets }, ...(B.alt ?? [])]) { const A = S.anchor(); if (A && this.#tryBoard(B, A, S.offsets)) return; }
    // no free spot found yet (furniture / props): try again in a while
    setTimeout(() => { B.tried = false; }, 6000);
  }
  #tryBoard(B, A, offsets) {
    const c = Math.cos(A.yaw), s = Math.sin(A.yaw), W = (lx, lz) => ({ x: A.x + lx * c + lz * s, z: A.z - lx * s + lz * c });
    const offs = offsets ?? [[1.9, 0], [-1.9, 0], [2.6, 0.6], [-2.6, 0.6], [0, 1.8], [1.9, 1.6], [-1.9, 1.6], [3.3, -0.4], [-3.3, -0.4], [0, 2.8], [3.6, 1.6], [-3.6, 1.6]];
    for (const [lx, lz] of offs) {
      const m = W(lx, lz);
      if (this.#nearDoor(m.x, m.z, 2.4)) continue;
      const ends = [W(lx - 1.25, lz), W(lx + 1.25, lz)], stand = W(lx, lz + 1.25), y = this.#free(m.x, m.z, A.y ?? null, 0.35);
      if (y === null || ends.some((e) => this.#free(e.x, e.z, A.y ?? null, 0.3) === null) || this.#free(stand.x, stand.z, A.y ?? null, 0.35) === null) continue;
      if (ends.some((e) => Math.abs((this.zombies.groundAt?.(e.x, e.z, y + 0.6) ?? y) - y) > 0.25)) continue;   // level ground only
      // v2.6: the board is 2.76 m wide and reaches 0.35 m BEHIND its origin – only the front line was probed, so against
      // a shed or garage the back of the frame sank into the corrugated siding (whose visual panels sit proud of their
      // collider). Its back corners and back centre now need 0.6 m of clear air too.
      if (BOARD_BACK.some(([bx, bz]) => { const q = W(lx + bx, lz + bz); return this.#free(q.x, q.z, A.y ?? null, 0.3) === null; })) continue;
      const o = this.boardModel ? this.boardModel.scene.clone(true) : new THREE.Mesh(boardGeometry(), _boardMat);
      o.name = `QuestBoard_${B.key}`; o.position.set(m.x, y, m.z); o.rotation.y = A.yaw;
      o.traverse?.((q) => { if (q.isMesh) { q.castShadow = true; q.receiveShadow = true; } });
      this.scene.add(o); o.updateMatrixWorld(true); this.addColliders?.(o, `qboard:${B.key}`);
      B.obj = o; B.stand = stand; B.pos = m;
      if (B.kind === 'home') {   // v2.5c: the starter lantern (shown only while the first job is open)
        const lamp = new THREE.Mesh(new THREE.SphereGeometry(0.09, 10, 8), new THREE.MeshBasicMaterial({ color: new THREE.Color(2.4, 1.3, 0.35) }));
        lamp.position.set(m.x + Math.sin(A.yaw) * 0.25, y + 2.2, m.z + Math.cos(A.yaw) * 0.25); lamp.name = 'StarterLamp_NoCol'; lamp.visible = false;
        this.scene.add(lamp); B.lamp = lamp;
      }
      return true;
    }
    return false;
  }

  // ================================================================== map / HUD
  /** MapSystem pins: contacts, active jobs (numbered), usable Quest Boards */
  mapPins() {
    const out = [];
    for (const S of this.stations) if (S.pos) out.push({ kind: 'npc', x: S.pos.x, z: S.pos.z, color: S.d.color, letter: S.d.letter, label: `${S.d.name.split(' ').slice(-1)[0]} · ${S.d.role}`, ready: this.active.some((c) => c.npc === S.d.id && c.state === 'ready') });
    this.active.forEach((c, i) => out.push({ kind: 'job', x: c.x, z: c.z, n: i + 1, color: NPC[c.npc].color, label: c.state === 'ready' ? `${i + 1} · ready` : `${i + 1} · ${KIND_LABEL[c.kind]}`, ready: c.state === 'ready' }));
    for (const B of this.boards) if (B.obj && B.usable()) out.push({ kind: 'board', x: B.pos.x, z: B.pos.z, label: 'Quest Board' });
    return out;
  }
  #status(c) {
    if (c.state === 'ready') return 'READY — turn in';
    if (c.kind === 'clear') return `${c.have}/${c.need} cleared`;
    if (c.kind === 'fetch') return 'Search the marked crate';
    if (c.kind === 'heart') { const m = this.hearts?.markers?.()?.[c.heart]; return m ? `${Math.round(m.frac * 100)}% left` : 'Still pumping'; }
    if (c.kind === 'power') return `Needs ${fmt(POWER[c.pi]?.cost ?? {})}`;
    if (c.kind === 'rescue') return c.phase === 'escort' ? 'Escort to a base' : `${Math.max(0, c.need - c.have)} zombies around them`;
    if (c.kind === 'bounty') return 'Juggernaut still walking';
    return '';
  }
  #pill() {
    if (!this.pill) return;
    const c = this.active.find((x) => x.state === 'ready') ?? this.active[0];
    this.pill.classList.toggle('show', !!c);
    if (c) this.pill.innerHTML = `<b>◆ ${esc(NPC[c.npc].name.split(' ').slice(-1)[0])}</b> · ${esc(c.title)}<br><span class="${c.state === 'ready' ? 'ok' : ''}">${esc(this.#status(c))}</span>${this.active.length > 1 ? ` · +${this.active.length - 1} more` : ''}`;
  }

  // ================================================================== panels
  get isOpen() { return !!this.el?.classList.contains('show'); }
  openNpc(id, tab = 'jobs') {
    if (this.starter < 2 && id === STARTER.npc) {   // v2.5c: the first job – find Dale – is done the moment you talk to him
      this.starter = 2; this.game.addResource('materials', STARTER.materials); this.trust += STARTER.trust;
      if (this.map?.waypoint && Math.hypot(this.map.waypoint.x - (this.stations.find((S) => S.d.id === id)?.pos?.x ?? 1e9), this.map.waypoint.z - (this.stations.find((S) => S.d.id === id)?.pos?.z ?? 1e9)) < 4) this.map.setWaypoint(null, { silent: true });
      this.hud.toast(`First job done — +${STARTER.materials} Materials, +${STARTER.trust} Trust. Dale has work for you.`, 6);
      this.dispatchEvent(new CustomEvent('changed'));
    }
    this.view = { type: 'npc', id, tab }; this.#render(); this.#show();
  }
  /** v2.5c: the starter card on the home board (Active tab) */
  #starterCard() {
    if (this.starter >= 2 || this.view?.B?.kind !== 'home') return '';
    const S = this.stations.find((x) => x.d.id === STARTER.npc), d = NPC[STARTER.npc], p = this.#player;
    const pos = S ? (S.pos ??= this.#stationSpot(S)) : null, far = pos ? ` · ${Math.round(Math.hypot(pos.x - p.x, pos.z - p.z))} m` : '';
    return `<div class="card starter"><div class="k" style="color:${d.color}">First job${this.starter === 1 ? ' · tracking' : ''}</div><div class="t">Find ${esc(d.name)} at the Route 9 Garage</div>
      <p>${esc(d.name.split(' ')[0])} is a mechanic holed up north of here, up Highway 12. Contacts like him post contracts – clear a pack, fetch a crate, restore power – and pay in Materials, ammo and Trust. Trust opens better guns in the Arsenal.</p>
      <div class="rw">Reward: +${STARTER.trust} Trust · ${STARTER.materials} Materials — just by talking to him</div>
      <div class="row"><button class="go" data-starter="track">${this.starter === 1 ? 'Track again' : 'Track Dale'}</button></div></div>`;
  }
  openBoard(B, tab = 'active') { this.view = { type: 'board', B, tab }; this.#render(); this.#show(); }
  #show() { if (this.isOpen) return; this.el.classList.add('show'); document.body.classList.add('dr-panel'); this.hud.prompt?.(null); this.onOpen?.(); }
  close() { if (!this.isOpen) return; this.el.classList.remove('show'); document.body.classList.remove('dr-panel'); this.onClose?.(); }
  #flash(t) { this._flash = t; if (!this.el) return; this.#render(); clearTimeout(this._flT); this._flT = setTimeout(() => { this._flash = ''; if (this.isOpen) this.#render(); }, 2600); }

  #render() {
    const V = this.view; if (!V || !this.el) return;
    const res = this.game.resources, inv = this.game.inventory ?? {};
    const stock = `<div class="stock">Stockpile:${['materials', 'ammo', 'fuel', 'food', 'meds'].map((k) => `<span>${RES[k]}<b>${res[k] ?? 0}</b></span>`).join('')}${['molotov', 'firecracker', 'toolkit'].map((k) => `<span>${RES[k]}<b>${inv[k] ?? 0}</b></span>`).join('')}</div>`;
    const card = (c, i, btns) => `<div class="card"><div class="k">${KIND_LABEL[c.kind]} · ${esc(NPC[c.npc].name)}${i !== null ? ` · #${i + 1}` : ''}</div><div class="t">${esc(c.title)}</div><p>${esc(c.text)}</p>
      <div class="rw">Reward: +${c.reward.trust} Trust · ${fmt(Object.fromEntries(Object.entries(c.reward).filter(([k]) => RES[k])))}${c.reward.gun ? ' · a gun' : ''}</div>${btns}</div>`;
    let hd, tabs, body;
    if (V.type === 'npc') {
      const d = NPC[V.id], S = this.stations.find((s) => s.d.id === d.id);
      this.el.style.setProperty('--acc', d.color);
      hd = `<h3>${esc(d.name)}<small>${esc(d.role)} · Trust ${this.trust} · Arsenal tier ${this.tier}</small></h3>`;
      tabs = [['jobs', 'Contracts'], ['trade', 'Barter']];
      if (V.tab === 'jobs') {
        const mine = this.active.filter((c) => c.npc === d.id);
        body = `${mine.map((c) => card(c, this.active.indexOf(c), `<div class="st ${c.state === 'ready' ? 'ready' : ''}">${esc(this.#status(c))}</div><div class="row">${c.state === 'ready' ? `<button class="go" data-turn="${c.id}">Turn in</button>` : ''}<button data-track="${c.id}">Track</button></div>`)).join('')}
          <h4>On offer (${this.active.length}/${MAX_ACTIVE} taken)</h4>
          ${(this.offers[d.id] ?? []).map((c, i) => card(c, null, `<div class="row"><button class="go" data-accept="${i}" ${this.active.length >= MAX_ACTIVE ? 'disabled' : ''}>Accept</button></div>`)).join('') || '<div class="empty">Nothing right now — come back after dawn.</div>'}`;
      } else {
        const st = this.stock[d.id] ?? { guns: [], left: [] };
        const have = (k) => (ITEMS.has(k) ? inv[k] ?? 0 : res[k] ?? 0);
        const can = (give) => Object.entries(give).every(([k, n]) => have(k) >= n);
        const locked = d.guns.includes('*') ? ARSENAL_IDS.filter((id) => !this.weapon?.owned?.has(id) && tierOf(id) === this.tier + 1).slice(0, 4) : [];
        body = `${stock}${d.trades.map((o, i) => `<div class="offer"><div><span class="give">${fmt(o.give)}</span> → <span class="get">${fmt(o.get)}</span><small>${st.left[i] > 0 ? `${st.left[i]} left today` : 'sold out until dawn'}</small></div>
            <button data-trade="${i}" ${st.left[i] > 0 && can(o.give) ? '' : 'disabled'}>Trade</button></div>`).join('')}
          ${st.guns.length || locked.length ? '<h4>Guns</h4>' : ''}
          ${st.guns.filter((g) => !this.weapon?.owned?.has(g)).map((g) => { const pr = PRICE[tierOf(g)]; return `<div class="offer"><div>${esc(ARSENAL[g].name)}<small>${CLASS_LABEL[ARSENAL[g].cls]} · tier ${tierOf(g)} · ${fmt(pr)}</small></div><button class="go" data-gun="${g}" ${can(pr) ? '' : 'disabled'}>Buy</button></div>`; }).join('')}
          ${locked.map((g) => `<div class="offer"><div style="opacity:.5">🔒 ${esc(ARSENAL[g].name)}<small>Tier ${tierOf(g)} — ${esc(REQ[tierOf(g)].map((r) => r.label).join(' · '))}</small></div><button disabled>Locked</button></div>`).join('')}`;
      }
      body = `<div class="quote">“${esc(d.line)}”</div>${body}`;
      void S;
    } else {
      const B = V.B; this.el.style.setProperty('--acc', '#c9a25c');
      hd = `<h3>Quest Board<small>${esc(B.name)} · Trust ${this.trust} · Arsenal tier ${this.tier}</small></h3>`;
      tabs = [['active', 'Active'], ['arsenal', 'Arsenal'], ['people', 'Contacts'], ...(this.sideQuests ? [['side', 'Side jobs']] : []), ...(this.factions ? [['fx', 'Factions']] : [])];   // v2.5f / v2.5g
      const p = this.#player;
      if (V.tab === 'active') {
        const q = this.quests?.active;
        body = `${this.#starterCard()}${this.active.map((c, i) => card(c, i, `<div class="st ${c.state === 'ready' ? 'ready' : ''}">${esc(this.#status(c))} · ${Math.round(Math.hypot(c.x - p.x, c.z - p.z))} m</div>
          <div class="row">${c.state === 'ready' ? `<button class="go" data-turn="${c.id}">Turn in</button>` : ''}<button data-track="${c.id}">Track</button><button data-drop="${c.id}">Abandon</button></div>`)).join('') || '<div class="empty">No contracts. Talk to the contacts pinned on your map (M) — they all have work.</div>'}
          ${q ? `<h4>Personal quest</h4><div class="card"><div class="k">${esc(q.giver)}</div><div class="t">${esc(q.title)}</div><p>${esc(q.text ?? '')}</p><div class="row">${q.x !== undefined ? '<button data-pq="track">Track</button>' : ''}<button data-pq="drop">Abandon</button></div></div>` : ''}`;
      } else if (V.tab === 'side' && this.sideQuests) {   // v2.5f: the Dead Harvest weapon side quests (SideQuestSystem)
        body = this.sideQuests.boardHtml(B);
      } else if (V.tab === 'fx' && this.factions) {        // v2.5g: Black Pine factions & nemeses (FactionSystem) – read-only
        body = `<div class="fxboard">${this.factions.boardHtml()}</div>`;
      } else if (V.tab === 'arsenal') {
        const S = this.stats(), owned = this.weapon?.owned ?? new Set();
        const val = { trust: `${S.trust}`, farmOutpost: S.outpost ? 'outpost claimed' : `${Math.min(2, S.fo)}/2 jobs`, heartOrBoss: `${S.hearts} hearts · ${S.bosses} Juggernauts`, bounties: `${S.bounties}`, bountyOrBoss: `${S.bounties} bounties · ${S.bosses} Juggernauts`, hearts: `${S.hearts}/2` };
        body = TIERS.map((t) => `<div class="tier ${t.n <= this.tier ? 'on' : ''}"><div class="n">${t.n <= this.tier ? '✓' : '🔒'} Tier ${t.n} · ${esc(t.name)}</div>
          ${t.n > 1 ? `<div class="req">${REQ[t.n].map((r) => `${(S[r.k] ?? 0) >= r.n ? '<b>✓</b>' : '○'} ${esc(r.label)} <span style="opacity:.6">(${val[r.k]})</span>`).join('<br>')}</div>` : '<div class="req">Always open: crates, armouries and every contact</div>'}
          <div class="chips">${t.guns.map((g) => `<span class="chip ${owned.has(g) ? 'own' : t.n <= this.tier ? 'av' : ''}">${owned.has(g) ? '✓ ' : ''}${esc(ARSENAL[g].name.replace(' (suppressed)', ''))}</span>`).join('')}</div></div>`).join('')
          + `<div class="empty">Unlocked tiers drop from crates and are sold by the contacts (Vic Santos stocks them all). Every third contract and every bounty pays out a gun.</div>`;
      } else {
        body = this.stations.map((S) => { const dd = S.pos ? Math.round(Math.hypot(S.pos.x - p.x, S.pos.z - p.z)) : null; const ready = this.active.filter((c) => c.npc === S.d.id && c.state === 'ready').length;
          return `<div class="card"><div class="k" style="color:${S.d.color}">${esc(S.d.role)}</div><div class="t">${esc(S.d.name)}</div><p>${esc(this.anchorName?.(S.d.anchor) ?? '')}${dd !== null ? ` · ${dd} m` : ''} · ${(this.offers[S.d.id] ?? []).length} on offer${ready ? ` · <b style="color:#78c98a">${ready} ready</b>` : ''}</p><div class="row"><button data-tracknpc="${S.d.id}">Track</button></div></div>`; }).join('');
      }
    }
    this.el.innerHTML = `<div class="panel"><div class="hd">${hd}<button class="x" data-close>✕</button></div>
      <div class="tabs">${tabs.map(([k, l]) => `<button data-tab="${k}" class="${V.tab === k ? 'on' : ''}">${l}</button>`).join('')}</div>
      <div class="flash">${esc(this._flash ?? '')}</div><div class="body">${body}</div></div>`;
    const on = (sel, fn) => this.el.querySelectorAll(sel).forEach((b) => b.addEventListener('click', (e) => { e.stopPropagation(); fn(b); }));
    on('[data-close]', () => this.close());
    on('[data-tab]', (b) => { V.tab = b.dataset.tab; this.#render(); });
    on('[data-accept]', (b) => { const r = this.accept(V.id, +b.dataset.accept); this.#flash(r.ok ? `Accepted: ${r.c.title}` : r.why); });
    on('[data-turn]', (b) => { const r = this.turnIn(+b.dataset.turn); if (r) this.#flash(`Paid: ${r.got.join(' · ')}`); });
    on('[data-track]', (b) => { const c = this.active.find((x) => x.id === +b.dataset.track); if (c) { this.map?.setWaypoint?.({ x: c.x, z: c.z }, { silent: true }); this.#flash('Waypoint set — open the map (M) or follow the compass'); } });
    on('[data-tracknpc]', (b) => { const S = this.stations.find((s) => s.d.id === b.dataset.tracknpc); if (S?.pos) { this.map?.setWaypoint?.({ x: S.pos.x, z: S.pos.z }, { silent: true }); this.#flash(`Waypoint set on ${S.d.name}`); } });
    on('[data-starter]', () => {
      const S = this.stations.find((x) => x.d.id === STARTER.npc); const pos = S ? (S.pos ??= this.#stationSpot(S)) : null;
      if (!pos) { this.#flash('Dale is at the Route 9 Garage, up Highway 12'); return; }
      this.starter = Math.max(this.starter, 1); this.map?.setWaypoint?.({ x: pos.x, z: pos.z }, { silent: true });
      this.#flash('Waypoint set on Dale — follow the compass north'); this.dispatchEvent(new CustomEvent('changed'));
    });
    on('[data-drop]', (b) => { this.abandon(+b.dataset.drop); this.#flash('Contract abandoned (−2 Trust)'); });
    on('[data-pq]', (b) => { const q = this.quests?.active; if (!q) return; if (b.dataset.pq === 'track') { this.map?.setWaypoint?.({ x: q.x, z: q.z }, { silent: true }); this.#flash('Waypoint set'); } else { this.quests.abandon(); this.#render(); } });
    on("[data-trade]", (b) => this.trade(V.id, +b.dataset.trade));
    on('[data-sq]', (b) => { const t = this.sideQuests?.boardAction(b.dataset.sq, b.dataset.id); this.#flash(t || ''); });   // v2.5f
    on("[data-gun]", (b) => this.buy(V.id, b.dataset.gun));
  }

  #pay(give) {
    const have = (k) => (ITEMS.has(k) ? this.game.inventory?.[k] ?? 0 : this.game.resources[k] ?? 0);
    if (!Object.entries(give).every(([k, n]) => have(k) >= n)) return false;
    for (const [k, n] of Object.entries(give)) { if (ITEMS.has(k)) this.game.addItem(k, -n); else this.game.addResource(k, -n); }
    return true;
  }
  trade(npcId, i) {
    const o = NPC[npcId].trades[i], st = this.stock[npcId]; if (!o || !st || st.left[i] <= 0) return false;
    if (!this.#pay(o.give)) return false;
    for (const [k, n] of Object.entries(o.get)) { if (ITEMS.has(k)) this.game.addItem(k, n); else this.game.addResource(k, n); }
    st.left[i]--; this.audio?.trade?.();
    this.dispatchEvent(new CustomEvent('changed'));
    this.#flash(`Traded ${fmt(o.give)} for ${fmt(o.get)}`);
    return true;
  }
  buy(npcId, g) {
    const st = this.stock[npcId]; if (!st?.guns.includes(g) || tierOf(g) > this.tier || this.weapon?.owned?.has(g)) return false;
    if (!this.#pay(PRICE[tierOf(g)])) return false;
    this.weapon?.grantArm?.(g); this.trust += 1;
    st.guns = st.guns.filter((x) => x !== g);
    this.audio?.trade?.();
    this.dispatchEvent(new CustomEvent('changed'));
    this.#flash(`Bought the ${ARSENAL[g].name} — press 4 / Swap to equip`);
    return true;
  }

  /** dawn: fresh offers and stock everywhere (active contracts are kept) */
  onNewDay() { for (const d of NPCS) { this.#refresh(d.id); this.stock[d.id].left = d.trades.map(() => 3); } this.dispatchEvent(new CustomEvent('changed')); }

  // ================================================================== save / load (plain JSON)
  serialize() {
    return { v: 1, trust: this.trust, tier: this.tier, n: this.n, done: this.done, byNpc: { ...this.byNpc }, bounties: this.bounties,
      active: this.active.map((c) => ({ ...c, reward: { ...c.reward }, person: c.person ? { ...c.person } : undefined })),
      offers: Object.fromEntries(Object.entries(this.offers).map(([k, v]) => [k, v.map((c) => ({ ...c, reward: { ...c.reward } }))])),
      stock: Object.fromEntries(Object.entries(this.stock).map(([k, v]) => [k, { guns: [...v.guns], left: [...v.left] }])),
      starter: this.starter || undefined,   // v2.5c (omitted while unseen)
      stations: Object.fromEntries(this.stations.filter((S) => S.pos?.fixed).map((S) => [S.d.id, [Math.round(S.pos.x * 100) / 100, Math.round(S.pos.z * 100) / 100]])) };
  }
  /** d may be missing (a save from before v2.4): start from scratch, but credit guns you already own toward the tier */
  restore(d) {
    for (const c of this.active) this.#cleanup(c);
    this.active = [];
    if (d && d.v === 1) {
      this.trust = d.trust ?? 0; this.n = d.n ?? 0; this.done = d.done ?? 0; this.byNpc = { ...(d.byNpc ?? {}) }; this.bounties = d.bounties ?? 0; this.tier = Math.max(1, Math.min(4, d.tier ?? 1));
      for (const [k, v] of Object.entries(d.offers ?? {})) if (NPC[k] && Array.isArray(v)) this.offers[k] = v.filter((c) => c && KIND_LABEL[c.kind]);
      for (const [k, v] of Object.entries(d.stock ?? {})) if (NPC[k] && v) this.stock[k] = { guns: (v.guns ?? []).filter((g) => ARSENAL[g]), left: NPC[k].trades.map((_, i) => v.left?.[i] ?? 3) };
      for (const [k, v] of Object.entries(d.stations ?? {})) { const S = this.stations.find((s) => s.d.id === k); if (S && Array.isArray(v)) { S.pos = this.#stationSpot(S); if (S.pos) { S.pos.x = v[0]; S.pos.z = v[1]; S.pos.fixed = true; } } }
      this.active = (d.active ?? []).filter((c) => c && KIND_LABEL[c.kind] && NPC[c.npc]).slice(0, MAX_ACTIVE).map((c) => ({ ...c })).filter((c) => this.#reanchor(c));   // v3.0.8b: moved buildings
      for (const [k, v] of Object.entries(this.offers)) this.offers[k] = v.filter((c) => this.#reanchor(c));
      // v2.5c: saves from before the starter existed – anyone who has taken a contract is past it
      this.starter = [0, 1, 2].includes(d.starter) ? d.starter : this.done > 0 || this.active.length || this.trust > 0 ? 2 : 0;
      for (const c of this.active) this.#begin(c);
    } else {
      const owned = [...(this.weapon?.owned ?? [])];
      this.tier = Math.max(1, ...owned.map(tierOf));   // an older save keeps every gun – and the tier they prove
      this.starter = 2;                                 // v2.5c: a pre-v2.4 save is a veteran – no starter hook
    }
    this.#checkTier(true);
    this.#pill();
  }
}
