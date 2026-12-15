// GuideModal.js – Phase 8: "Controls & Survival Guide" modal. Pure DOM (no Three.js) so the Main Menu can show it
// before the engine loads; the Pause menu reuses it in-game.  showGuide({ touch, onClose })

const CSS = `
#p8guide { position: fixed; inset: 0; z-index: 60; display: grid; place-items: center; background: rgba(5,4,3,.82); font-family: "Segoe UI", system-ui, -apple-system, Roboto, sans-serif; color: #e9e1d2; }
#p8guide .box { width: min(760px, 94vw); max-height: 92vh; display: grid; grid-template-rows: auto auto 1fr auto; background: #16120e; border: 1px solid rgba(233,225,210,.16); border-top: 3px solid #c9a25c; box-shadow: 0 30px 80px rgba(0,0,0,.7); }
#p8guide header { display: flex; justify-content: space-between; align-items: baseline; padding: 14px 18px 8px; }
#p8guide h2 { margin: 0; font-size: 13px; letter-spacing: .35em; text-transform: uppercase; color: #c9a25c; font-weight: 700; }
#p8guide header button { all: unset; cursor: pointer; font-size: 22px; line-height: 1; padding: 0 4px; color: #e9e1d2; }
#p8guide .tabs { display: flex; gap: 0; padding: 0 18px; border-bottom: 1px solid rgba(233,225,210,.1); }
#p8guide .tabs button { cursor: pointer; padding: 9px 14px; background: none; border: 0; border-bottom: 2px solid transparent; color: rgba(233,225,210,.55);
  font: 600 11px "Segoe UI", system-ui, sans-serif; letter-spacing: .2em; text-transform: uppercase; }
#p8guide .tabs button.on { color: #fff; border-bottom-color: #c9a25c; }
#p8guide .body { overflow: auto; padding: 14px 18px 6px; font-size: 13px; line-height: 1.55; -webkit-overflow-scrolling: touch; }
#p8guide .cols { display: grid; grid-template-columns: 1fr 1fr; gap: 6px 22px; }
#p8guide h3 { margin: 14px 0 6px; font-size: 10px; letter-spacing: .3em; text-transform: uppercase; color: #c9a25c; } #p8guide h3:first-child { margin-top: 2px; }
#p8guide .keys { display: grid; grid-template-columns: max-content 1fr; gap: 4px 12px; align-items: baseline; }
#p8guide kbd { display: inline-block; min-width: 1.4em; padding: 1px 6px; border: 1px solid rgba(233,225,210,.35); border-bottom-width: 2px; border-radius: 4px; font: 600 11px ui-monospace, monospace; text-align: center; color: #f3ead8; }
#p8guide .keys span:nth-child(odd) { white-space: nowrap; }
#p8guide .tip { padding: 9px 12px; margin: 8px 0; background: rgba(201,162,92,.08); border-left: 3px solid #c9a25c; }
#p8guide .tip.red { background: rgba(200,67,47,.1); border-left-color: #c8432f; }
#p8guide p { margin: 4px 0 8px; color: rgba(233,225,210,.82); }
#p8guide b { color: #fff; }
#p8guide footer { padding: 10px 18px 14px; display: flex; justify-content: flex-end; }
#p8guide footer button { cursor: pointer; padding: 10px 20px; background: rgba(201,162,92,.16); border: 1px solid #c9a25c; color: #e9e1d2; font: 600 11px "Segoe UI", system-ui, sans-serif; letter-spacing: .2em; text-transform: uppercase; }
@media (max-width: 640px), (max-height: 520px) { #p8guide .cols { grid-template-columns: 1fr; } #p8guide .body { font-size: 12px; } #p8guide header { padding: 10px 14px 6px; } #p8guide footer { padding: 6px 14px 10px; } }
`;

const k = (...keys) => keys.map((x) => `<kbd>${x}</kbd>`).join(' ');

const PC = `
<div class="cols"><div>
  <h3>Moving</h3><div class="keys">
    <span>${k('W', 'A', 'S', 'D')}</span><span>Move</span>
    <span>${k('Shift')}</span><span>Sprint (noisy, uses stamina)</span>
    <span>${k('Space')}</span><span>Jump</span>
    <span>${k('C')}</span><span>Crouch: quiet, short-sighted zombies, silent takedowns from behind</span>
    <span>Mouse</span><span>Look</span>
    <span>${k('F')}</span><span>Flashlight / headlights</span>
    <span>${k('M')}</span><span>Tactical map & waypoint</span>
    <span>${k('Esc')}</span><span>Pause & settings</span></div>
  <h3>Fighting</h3><div class="keys">
    <span>${k('1')} ${k('2')} ${k('3')}</span><span>Crowbar · 9mm · shotgun</span>
    <span>Left click</span><span>Swing / fire · Silent Takedown when crouched behind a zombie</span>
    <span>Right click</span><span>Aim down sights</span>
    <span>${k('R')}</span><span>Reload (refuel while driving)</span>
    <span>${k('G')} · ${k('B')}</span><span>Throw · switch Molotov / firecrackers</span>
    <span>${k('H')}</span><span>Use Meds</span></div>
</div><div>
  <h3>Interacting</h3><div class="keys">
    <span>hold ${k('E')}</span><span>Search a crate quietly</span>
    <span>${k('Shift')}+${k('E')}</span><span>Fast search (may crash loudly)</span>
    <span>${k('E')}</span><span>Use: doors, locker, truck door / bed / hood, people, traders · repair / reinforce a safehouse window</span>
    <span>${k('Shift')}+${k('E')}</span><span>At the safehouse door: reinforce it</span>
    <span>${k('Tab')}</span><span>Community & Base: switch survivors, followers, upgrades, crafting</span></div>
  <h3>Driving</h3><div class="keys">
    <span>${k('W')} ${k('S')}</span><span>Gas · brake / reverse</span>
    <span>${k('A')} ${k('D')}</span><span>Steer</span>
    <span>${k('Space')}</span><span>Handbrake</span>
    <span>${k('C')}</span><span>Cab / hood camera</span>
    <span>${k('E')}</span><span>Get out</span></div>
  <h3>Testing</h3><div class="keys"><span>${k('F9')} or ${k('~')}</span><span>Dev / cheat menu (FPS counter inside)</span></div>
</div></div>`;

const TOUCH = `
<div class="cols"><div>
  <h3>On foot</h3><div class="keys">
    <span>Left thumb</span><span>Move – push to the rim to sprint</span>
    <span>Right side</span><span>Drag to look</span>
    <span>Hit / Fire</span><span>Swing or shoot · turns red (Stab) for a silent takedown</span>
    <span>Crouch</span><span>Sneak: quiet steps, harder to spot</span>
    <span>Swap · Aim · Reload</span><span>Weapons (shown when you have a gun)</span>
    <span>Throw</span><span>Tap: throw · hold: switch Molotov / firecrackers</span>
    <span>Use · Search · Fast</span><span>Appear when you look at something (Fix: reinforce the safehouse door)</span></div>
</div><div>
  <h3>Top bar</h3><div class="keys">
    <span>‖</span><span>Pause & settings</span>
    <span>MAP</span><span>Tactical map – tap to set a waypoint</span>
    <span>≡</span><span>Community & Base</span>
    <span>DEV</span><span>Dev / cheat menu (FPS counter)</span></div>
  <h3>Driving</h3><div class="keys"><span>◀ ▶ · Gas · Brake</span><span>Steer, accelerate, brake / reverse</span><span>Lights · Exit</span><span>Headlights, get out</span></div>
</div></div>`;

const GUIDE = `
<h3>The goal</h3>
<p>Keep your community alive on Route 9 – and burn out the <b>three Plague Hearts</b> that keep the dead coming. Destroy all three to complete your legacy.</p>
<h3>Noise is everything</h3>
<p>Zombies hunt by sound and sight. Sprinting, gunfire, engines, fast searches and smashing things all make <b>noise</b> – watch the meter. Gunshots carry across the whole valley. At night they see your flashlight.</p>
<div class="tip"><b>Slow vs. fast search.</b> Holding Use searches a crate quietly (4 s). Fast search takes 1.5 s but can <b>crash loudly</b> and drag every zombie nearby onto you – sometimes one is already behind you.</div>
<h3>Rucksacks & the stockpile</h3>
<p>Crates sometimes hold a heavy <b>rucksack</b> of one resource. It slows you down until you drop it in the <b>supply locker inside the safehouse</b> (or the truck bed). A follower can carry a second one. Only stored supplies count for the community.</p>
<h3>Your community & permadeath</h3>
<p>You play one survivor at a time; the others rest at the safehouse and stand guard. Every survivor has a trait. <b>Death is permanent</b> – if your survivor dies, you continue as someone else. Lose everyone and the save is gone. Radio distress calls let you recruit replacements.</p>
<div class="tip red"><b>Trauma & fatigue</b> lower your maximum health and stamina. Switch survivors and let the hurt ones rest at base.</div>
<h3>The base</h3>
<p>Each dawn the community eats Food and facilities need Materials. Upgrade the Sleeping Area, Infirmary and Workshop, and craft Molotovs, Firecrackers and Vehicle Toolkits in the <b>Tab / ≡ menu</b>. Noise near home builds toward a <b>siege</b> – be ready to defend.</p>
<h3>Stealth</h3>
<p>Press <b>Crouch</b> (C) to sneak: you move at about half speed, your footsteps carry 60 % less far, sleepers only stir when you are right on top of them, and an unaware zombie has to be much closer to spot you. Creep up <b>behind</b> a zombie that hasn't noticed you – or any sleeper – with the <b>crowbar</b> out and the prompt reads <b>Silent Takedown</b>: one blow, no noise, nobody else wakes.</p>
<h3>Fortifying the safehouse</h3>
<p>In the Community &amp; Base menu, the <b>Fortifications</b> section spends Materials on a <b>reinforced front door</b> (3 tiers, also Shift+E at the door), <b>window barricades</b> (planks → sheet metal → steel shutters; E at a window to repair or upgrade one), up to <b>10 spike barricades</b> around the yard (wooden, then metal – they slow and bleed anything that wades through), and a <b>watchtower</b> behind the house. Post a resting survivor on the tower and they shoot whatever comes for the house from 32 m away.</p>
<div class="tip red"><b>Sieges hit the windows too.</b> Part of every horde claws at the weakest windows and climbs in when they give. Keep them patched.</div>
<h3>The Juggernaut</h3>
<p>Two hulking, scrap-plated mutants roam the city: one patrols <b>downtown's avenues</b>, one guards the <b>far-south Plague Heart</b> (purple skull on the map). You'll hear the ground shake before you see one. 9 mm bounces off its plates – go for the <b>head</b>, use the <b>shotgun</b> or <b>Molotovs</b>. It charges gunfire and sirens, smashes doors and spike barricades, and shrugs off the truck. Bring one down and search its stash for Ammo, Meds and Materials.</p>
<h3>Buildings & doors</h3>
<p>The <b>safehouse</b>, the <b>Corner Market</b>, the <b>Clinic</b>, the <b>gas station</b> mart, the <b>Route 9 Garage</b>, a <b>two-storey house</b> and the <b>Miller Building</b> can be entered – press Use on a door to open or shut it. Upstairs rooms hold the best crates (and sleepers). The Miller Building's balcony looks straight down Main Avenue – a good perch to shoot from. It is dark indoors: bring the flashlight. Claim the garage and its lit back room becomes a shelter where you slowly heal.</p>
<h3>Downtown &amp; the high-rises</h3>
<p>North of the old district lies <b>downtown</b>: three avenues, Center, Union and Harbor Street, back alleys and streets full of wrecks – take the truck. Two towers stand on Main Avenue corners (tall-building icons on the map): <b>Meridian Medical Plaza</b> (Main &amp; Center) and <b>Riverside Tower</b> (Main &amp; Union). Their power is out: find the <b>breaker switch</b> on the lobby's back wall and press Use. Then press the <b>call button</b> beside the lift doors, step in and choose a floor on the panel inside. Followers who are with you ride along. The arrival <b>ding</b> is loud and wakes anything sleeping on that floor, so have a weapon ready. Rooftops are open air, a fine sniper perch, and hold the best crates in the city. The Plaza's <b>emergency stairwell</b> door runs between the lobby and the 6th floor.</p>
<h3>Police precinct, cruisers &amp; riot zombies</h3>
<p>Across Main Avenue from Riverside Tower stands the <b>Police Precinct</b> (badge icon on the map). Behind the booking counter, the locker room and the steel <b>armory</b> door hold 9mm rounds, shotgun shells, Molotovs and firecrackers, plus two premium crates. Three intact <b>police cruisers</b> are parked downtown (black-and-white car icons). They are faster than the pickup, but their trunk holds only one rucksack. Press <b>H</b> (mobile: <b>Siren</b>) to turn on the lightbar and siren. Every zombie for blocks comes running to the car, even after you get out, so you can lure a horde away from a Plague Heart, a siege or a supply run. Leave it wailing by mistake and you'll regret it. Armoured <b>riot zombies</b> guard the precinct, the barricades and the towers. Body shots glance off their armour in a spray of sparks. Aim for the head, hit them with full-strength crowbar swings, run them down, or burn the armour off with a Molotov.</p>
<div class="tip red"><b>Shut the door behind you.</b> Zombies that want in will pound on a closed door until it splinters and bursts open (then it is jammed for a while). During a siege they go for the safehouse door – peek through the gaps in the boarded windows and shoot them off it.</div>
<h3>Plague Hearts</h3>
<p>Three pulsing hearts sit behind the gas station, beside the Route 9 Garage and far down the road. Hurting one makes it <b>shriek</b> and send waves of the dead (Sprinters included). Bring the shotgun, Molotovs and firecrackers – and a plan to get out.</p>
<h3>Tips</h3>
<p>Use the map (waypoints glow through fog). Lure hordes with firecrackers, then Molotov them. Keep the truck repaired – a wrecked engine won't start. Headphones recommended.</p>`;

export function showGuide({ touch = false, tab = 'guide', onClose } = {}) {
  if (!document.getElementById('p8guide-css')) { const st = document.createElement('style'); st.id = 'p8guide-css'; st.textContent = CSS; document.head.appendChild(st); }
  document.getElementById('p8guide')?.remove();
  const el = document.createElement('div'); el.id = 'p8guide';
  el.innerHTML = `<div class="box" role="dialog" aria-label="Controls and survival guide">
    <header><h2>Controls &amp; survival guide</h2><button data-x aria-label="Close">×</button></header>
    <div class="tabs"><button data-t="guide">Survival guide</button><button data-t="controls">Controls</button></div>
    <div class="body"></div>
    <footer><button data-x>Got it</button></footer></div>`;
  document.body.appendChild(el);
  const body = el.querySelector('.body');
  const show = (t) => {
    el.querySelectorAll('[data-t]').forEach((b) => b.classList.toggle('on', b.dataset.t === t));
    body.innerHTML = t === 'guide' ? GUIDE : (touch ? TOUCH + '<h3>Keyboard & mouse</h3>' + PC : PC + '<h3>Touch screens</h3>' + TOUCH);
    body.scrollTop = 0;
  };
  el.querySelectorAll('[data-t]').forEach((b) => b.addEventListener('click', () => show(b.dataset.t)));
  const close = () => { el.remove(); window.removeEventListener('keydown', onKey, true); onClose?.(); };
  const onKey = (e) => { if (e.code === 'Escape') { e.preventDefault(); e.stopPropagation(); close(); } };
  window.addEventListener('keydown', onKey, true);
  el.querySelectorAll('[data-x]').forEach((b) => b.addEventListener('click', close));
  el.addEventListener('pointerdown', (e) => { if (e.target === el) close(); });
  show(tab);
  return { close };
}
