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
    <span>${k('E')} at the back</span><span>Stow / take a rucksack: pickup bed 4, cruiser trunk 2</span>
    <span>${k('Tab')}</span><span>Community & Base: survivors, followers, upgrades, crafting, fortifications, personal quests, home base</span></div>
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
    <span>Use · Search · Fast</span><span>Appear when you look at something (Fix: reinforce the safehouse door)</span>
    <span>USE at the back</span><span>Stow / take a rucksack in a truck bed (4) or cruiser trunk (2)</span>
    <span>ENTER</span><span>Yellow button near a vehicle door – get in</span></div>
</div><div>
  <h3>Top bar</h3><div class="keys">
    <span>‖</span><span>Pause & settings</span>
    <span>MAP</span><span>Tactical map – tap to set a waypoint</span>
    <span>≡</span><span>Community & Base</span>
    <span>DEV</span><span>Dev / cheat menu (FPS counter)</span></div>
  <h3>Driving</h3><div class="keys"><span>◀ ▶ · Gas · Brake</span><span>Steer, accelerate, brake / reverse</span><span>Lights · EXIT</span><span>Headlights, get out</span></div>
</div></div>`;

const GUIDE = `
<h3>The goal</h3>
<p>Keep your community alive on Route 9 – and burn out the <b>six Plague Hearts</b> that keep the dead coming, from the city out to Pine Creek, Millbrook and Oakridge. Destroy all six to complete your legacy.</p>
<h3>Noise is everything</h3>
<p>Zombies hunt by sound and sight. Sprinting, gunfire, engines, fast searches and smashing things all make <b>noise</b> – watch the meter. Gunshots carry across the whole valley. At night they see your flashlight.</p>
<div class="tip"><b>Slow vs. fast search.</b> Holding Use searches a crate quietly (4 s). Fast search takes 1.5 s but can <b>crash loudly</b> and drag every zombie nearby onto you – sometimes one is already behind you.</div>
<h3>Rucksacks & the stockpile</h3>
<p>Crates sometimes hold a heavy <b>rucksack</b> of one resource. It slows you down until you drop it in the <b>supply locker at your home base</b> – or stow it in a vehicle (see <b>Vehicle trunk storage</b>). A follower can carry a second one. Only stored supplies count for the community.</p>
<h3>Your community & permadeath</h3>
<p>You play one survivor at a time; the others rest at the safehouse and stand guard. Every survivor has a trait. <b>Death is permanent</b> – if your survivor dies, you continue as someone else. Lose everyone and the save is gone. Radio distress calls let you recruit replacements.</p>
<div class="tip red"><b>Trauma & fatigue</b> lower your maximum health and stamina. Switch survivors and let the hurt ones rest at base.</div>
<h3>The base</h3>
<p>Each dawn the community eats Food and facilities need Materials. Upgrade the Sleeping Area, Infirmary and Workshop, and craft Molotovs, Firecrackers and Vehicle Toolkits in the <b>Tab / ≡ menu</b>. Noise near home builds toward a <b>siege</b> – be ready to defend.</p>
<h3>Stealth: crouching &amp; silent takedowns</h3>
<p>Press <b>Crouch</b> (C; mobile: <b>Crouch</b> button) to sneak: you move at about half speed, your footsteps carry 60 % less far, sleepers only stir when you are right on top of them, and an unaware zombie has to be much closer to spot you. Creep up <b>behind</b> a zombie that hasn't noticed you – or any sleeper – with the <b>crowbar</b> out and the prompt reads <b>Silent Takedown</b>: one blow, no noise, nobody else wakes.</p>
<div class="tip"><b>Takedown checklist:</b> crowbar in hand · crouched · behind the zombie (or it's asleep) · it hasn't spotted you. Sprinting, gunfire or a flashlight in its face ruins it. Juggernauts can't be taken down.</div>
<h3>Fortifying the safehouse</h3>
<p>In the Community &amp; Base menu, the <b>Fortifications</b> section spends Materials on a <b>reinforced front door</b> (3 tiers, also Shift+E at the door), <b>window barricades</b> (planks → sheet metal → steel shutters; E at a window to repair or upgrade one), up to <b>10 spike barricades</b> around the yard (wooden, then metal – they slow and bleed anything that wades through), and a <b>watchtower</b> behind the house. Post a resting survivor on the tower and they shoot whatever comes for the house from 32 m away.</p>
<h3>Yard, plots &amp; ammo</h3>
<p>The <b>Yard &amp; plots</b> section builds round the Highway 12 safehouse: a <b>perimeter wall</b> (scrap fence → palisade → sheet steel – zombies have to climb it, 2.5 / 5 / 9 s), a <b>yard gate</b> where the drive comes in (it opens for you and the truck and shuts on a siege), <b>road barricades</b> (wrecks → sandbags → razor wire) and <b>garden plots</b> (+1 / +2 / +3 Food each dawn). Bigger jobs need more survivors at home. A <b>reloading bench</b> at home turns Materials (and Fuel for shells and rifle rounds) into Ammo; a claimed outpost can be upgraded to a <b>workbench</b> that does the same.</p>
<div class="tip red"><b>Sieges hit the windows too.</b> Part of every horde claws at the weakest windows and climbs in when they give. Keep them patched.</div>
<h3>Juggernauts</h3>
<p>Hulking, scrap-plated mutants (purple skulls on the map): one patrols <b>downtown's avenues</b>, one guards the <b>far-south Plague Heart</b>, a third guards the <b>Pine Creek Plague Heart</b> at the end of Route 9, and a fourth walks the streets and log yard of <b>Oakridge</b>. You'll hear the ground shake before you see one. 9 mm bounces off its plates – go for the <b>head</b>, use the <b>shotgun</b> or <b>Molotovs</b>. It charges gunfire and sirens, smashes doors and spike barricades, and shrugs off the truck. Bring one down and search its stash for Ammo, Meds and Materials.</p>
<h3>Moving your home base</h3>
<p>Home doesn't have to be the safehouse. In the base menu's <b>Home base</b> section you can move the community to the <b>Police Precinct</b> (45 Materials, 3+ living survivors) the <b>Farmhouse Compound</b> at Ridge Farm (35 Materials, 4+ survivors), the <b>Waterfront Warehouse</b> in Millbrook or the <b>Ranger Station</b> in Oakridge (40 Materials, 4+ survivors each). Moving back to the safehouse is free. The supply locker, the base menu, sieges, respawns and the home marker all move with you; stockpile and facility levels come along.</p>
<div class="tip red"><b>Fortifications stay behind.</b> Door armour, window barricades, spikes and the watchtower belong to the safehouse – a relocated home has only its own walls and doors.</div>
<h3>Vehicle trunk storage</h3>
<p>Carrying a rucksack? Walk to the <b>back</b> of a vehicle and press <b>E</b> (mobile: <b>USE</b>) to stow it: the <b>pickup truck's bed holds 4 rucksacks</b>, a <b>police cruiser's trunk holds 2</b>. With empty hands, the same button takes the top rucksack back out. Getting in while carrying one throws it in automatically if there's room. Trunk contents are saved, so a loaded truck parked at home is a fine buffer – but only rucksacks deposited in the <b>locker</b> count for the community.</p>
<h3>Power, monitors &amp; cellars</h3>
<p>The bases have a <b>portable generator</b>, a <b>fuse box</b> and a <b>knife switch</b> out back (the mill keeps them inside). Start the generator (1 Fuel, then 1 Fuel every 2½ minutes – and it's loud), throw the knife switch, and the building has <b>power</b>. A powered <b>security monitor</b> gives you a camera sweep of the zombies within 70 m. Strip a fuse box once for Materials. The old <b>rotary phones</b> still get a dial tone – sometimes a survivor calls with a favour.</p>
<p><b>The county grid (v2.5b).</b> The grid is down when you arrive. The line crew will tell you over the radio where the <b>County Substation</b> is (Industrial &amp; Rail Yard, marked ⚡ on the map). Restart it there: start the <b>backup diesel</b> (1 Fuel), replace the <b>line fuses</b> (2 Materials), then close the <b>isolator</b>. Power runs out down the lines. The first start trips every building's main breaker, so throw each knife switch again. A building with its switch closed is then powered with no generator and no Fuel. Breakers sometimes trip on their own. Every so often a <b>surge</b> takes the grid down again (the radio warns you first) and can blow a building's fuse box: replace those fuses for 1 Material. You can see the grid: while it is down the street lamps, town windows and the Route 9 line are dark; energise it and the lights come on outward from the substation, and they brown out and stutter only in the 30 s before a surge.</p>
<div class="tip"><b>Cellars:</b> the safehouse cellar door is padlocked – hold E to break it (noisy). The farmhouse cellar has a keypad; the code is on a sticky note on any powered security monitor. Both hide a premium stash. Kitchen cabinets and mattresses are worth a search too.</div>
<h3>Personal quests &amp; morale</h3>
<p>Survivors resting at base sometimes need something done: clear a nest of walkers, recover a stash marked on the map, or bring Meds home. Talk to them in the base menu, or answer when one <b>radios in</b>. One quest at a time; finishing it raises <b>Morale</b> and earns Influence and Materials. High morale helps everyone at base recover overnight; low morale wears them down. Sieges survived lift it, sieges lost sink it.</p>
<h3>Buildings & doors</h3>
<p>The <b>safehouse</b>, the <b>Corner Market</b>, the <b>Clinic</b>, the <b>gas station</b> mart, the <b>Route 9 Garage</b>, a <b>two-storey house</b> and the <b>Miller Building</b> can be entered – press Use on a door to open or shut it. Upstairs rooms hold the best crates (and sleepers). The Miller Building's balcony looks straight down Main Avenue – a good perch to shoot from. It is dark indoors: bring the flashlight. Claim the garage and its lit back room becomes a shelter where you slowly heal.</p>
<h3>Downtown &amp; the high-rises</h3>
<p>North of the old district lies <b>downtown</b>: three avenues, Center, Union and Harbor Street, back alleys and streets full of wrecks – take the truck. Two towers stand on Main Avenue corners (tall-building icons on the map): <b>Meridian Medical Plaza</b> (Main &amp; Center) and <b>Riverside Tower</b> (Main &amp; Union). Their power is out: find the <b>breaker switch</b> on the lobby's back wall and press Use. Then press the <b>call button</b> beside the lift doors, step in and choose a floor on the panel inside. Followers who are with you ride along. The arrival <b>ding</b> is loud and wakes anything sleeping on that floor, so have a weapon ready. Rooftops are open air, a fine sniper perch, and hold the best crates in the city. The Plaza's <b>emergency stairwell</b> door runs between the lobby and the 6th floor.</p>
<h3>Police precinct, cruisers &amp; riot zombies</h3>
<p>Across Main Avenue from Riverside Tower stands the <b>Police Precinct</b> (badge icon on the map). Behind the booking counter, the locker room and the steel <b>armory</b> door hold 9mm rounds, shotgun shells, Molotovs and firecrackers, plus two premium crates. Three intact <b>police cruisers</b> are parked downtown (black-and-white car icons). They are faster than the pickup, but their trunk holds only two rucksacks (the pickup's bed holds four). Press <b>H</b> (mobile: <b>Siren</b>) to turn on the lightbar and siren. Every zombie for blocks comes running to the car, even after you get out, so you can lure a horde away from a Plague Heart, a siege or a supply run. Leave it wailing by mistake and you'll regret it. Armoured <b>riot zombies</b> guard the precinct, the barricades and the towers. Body shots glance off their armour in a spray of sparks. Aim for the head, hit them with full-strength crowbar swings, run them down, or burn the armour off with a Molotov.</p>
<div class="tip red"><b>Shut the door behind you.</b> Zombies that want in will pound on a closed door until it splinters and bursts open (then it is jammed for a while). During a siege they go for the safehouse door – peek through the gaps in the boarded windows and shoot them off it.</div>
<h3>Route 9 North &amp; Pine Creek</h3>
<p>Main Avenue's north end opens onto <b>Route 9</b>: rolling hills, farmland, the Valley Lookout, the Deep Woods and <b>Ridge Farm</b> (farmhouse and red barn). At the end of the road is the tiny town of <b>Pine Creek</b>: Rosie's Diner, Pine Creek Hardware and a general store. Out here loot leans to fuel and food. The farther buildings load as you approach.</p>
<h3>The county: loop highway &amp; outer towns</h3>
<p>A two-lane <b>Perimeter Loop</b> circles the whole county – drive it end to end with no dead ends. <b>County Road 1</b> leaves Main Avenue's south end for the south crossroads, <b>Yard Road</b> runs through the <b>Industrial &amp; Rail Yard</b> (warehouse, boxcars, container stacks – the best Materials in the city), and <b>Commerce Avenue</b> leaves downtown's Center Street for the <b>Commercial Strip</b> (County Pharmacy, Strip Mart, two apartment blocks) and on to Mill Valley Road.</p>
<p><b>Millbrook</b> lies east over the Bramble River bridge: the brick Mill Warehouse, a river pier, the Dockside Diner, a grocer and a river house. <b>Oakridge</b> sits up the western pine ridges on Oakridge Hill Road: the Ranger Station with a climbable <b>fire tower</b> (the best perch in the county), cabins and a log yard. Far buildings load as you approach – headlights help on the dark ridge roads.</p>
<h3>Your starting safehouse</h3>
<p>You start <b>outside the city</b>, at the safehouse beside <b>Highway 12</b>, just south of the perimeter loop. Your pickup is parked on the gravel drive, and the yard is level and clear, with room for the spike lines, the watchtower and your guards. Head north up the highway to reach the city. You can still move home to the Precinct, the Waterfront Warehouse, the Ranger Station or the Ridge Farmhouse from the base menu.</p>
<div class="tip"><b>Fewer, better-spaced zombies in town:</b> a neighbourhood that already has plenty of zombies up and about makes respawns wait. They also stop piling onto one street corner, and each district building brings only one or two sleepers.</div>
<h3>The city (three times bigger)</h3>
<p>The old grid now sits in the middle of a city about <b>three times the size</b>, open on every side. The perimeter walls and the street-end barricades are gone, so every street runs on into a new district:</p>
<ul>
<li><b>Downtown West</b> (High-Rise Core): Center, Union and Harbor Streets run west past more towers and shops; <b>Westgate Avenue</b> runs north to Northgate.</li>
<li><b>East Commercial Strip &amp; Medical Quarter</b>: <b>Mercy Avenue</b> is lined with pharmacies, corner stores, diners and a gas station. <b>Eastside</b> (1st Street East, Depot Road, Birch Lane South) has more of the same.</li>
<li><b>North &amp; West Suburbs</b>: <b>Westfield</b> has six courts off Westfield Drive, each ending in a turning circle, plus Westfield Park. <b>Northgate</b> sits north-west of downtown.</li>
<li><b>South Industrial Rail Yard &amp; Docks</b>: Yard Road West runs past warehouses, container stacks and a second rail spur. East of the old yard, a <b>quay and pier</b> stand on the Bramble River with a moored barge.</li>
</ul>
<p>Buildings with a door icon on the map can be entered and looted, and houses work like the old suburbs. Street crates are saved like every other crate.</p>
<div class="tip"><b>Minimap:</b> it sits in the top-right corner. Press <kbd>N</kbd> to hide or show it, and tap it to open the full map. It shows the streets, Plague Hearts, Juggernauts, your safehouse, Outposts and nearby zombies. Anything important beyond its edge is pinned to the rim.</div>
<h3>The open world</h3>
<p>Past the county the land runs on for kilometres in every direction – meadows, pine ridges and the <b>Ash River</b> valley in the far south. Three highways lead out: <b>Highway 40 East</b>, <b>Highway 12 South</b> and <b>Highway 9 North</b> (on from Pine Creek). <b>Dirt roads</b>, farm tracks and logging trails branch off to 14 countryside spots: isolated farms with red barns, highway gas stations, abandoned <b>police roadblocks</b> (armoury crates) and rural sheds you can <b>claim as Outposts</b> (5 Materials once the area is clear: +1 Food each dawn, no spawns nearby, shelter inside).</p>
<div class="tip"><b>Off-road:</b> cars are slower and bounce on grass and meadow, a little slower on dirt. The <b>Jeep</b> barely notices. Trees and big rocks are solid.</div>
<h3>Side jobs &amp; the roadside landmarks</h3>
<p>Every Quest Board has a <b>Side jobs</b> tab: seven one-at-a-time weapon jobs that unlock guns outside the contract tiers. Fetch the ledger from Ridge Farm, clear the Freight Warehouse apron, hold the Oakridge log ring, find the pharmacy locker key, crack the locker at <b>The Rusty Anchor</b> roadhouse on Route 9, clear the Pine Creek Hardware porch, or hold the triage ring at Meridian Medical. Hold jobs only count while you stand in the painted ring. A gun you already own pays Ammo and Materials instead. Far north, past the Ash River bridge, stands the <b>Riverside Power Station</b>. Its windows and neon follow the county grid, same as every other building.</p>
<h3>Out on the roads: world events, cars &amp; Sector 7</h3>
<p>Every few minutes something happens out in the county (never during a siege, and never near your bases). The radio warns you about a <b>roadblock</b> held by Ash Reavers on a road ahead. A <b>red flare</b> means a traveller is pinned down by walkers, and getting there in time earns their supplies. A <b>horde</b> is a big group walking across the county: get off its line. A <b>supply drop</b> is a crate under a blue flare, and walkers hear it land. Ten more cars are parked around the county. Six are just there, and four are earned: finish Last Call, befriend the Ironroad Traders or the Greenline Wardens, or reach contract tier 3. You can shoot cars too, but they soak up a lot of rounds. Turn the map's <b>Lore</b> layer on and walk the <b>County Grid Sector 7</b> trail from the substation up Route 9: each pin reads a field note, and the props it mentions really do something. Pause → Display has a <b>Day / night speed</b> slider (¼× to 4×).</p>
<h3>Nemeses, factions &amp; traitor camps</h3>
<p>Whatever kills you gets a <b>name</b>, a rank (★) and two traits, and it remembers. It comes back bigger, and every time it kills you again or gets away after you hurt it, it climbs a rank. A Juggernaut that kills you is promoted in place. Kill a nemesis and an heir swears vengeance. Three camps sit out in the county: the <b>Ash Reavers</b> east of the city shoot on sight, the <b>Greenline</b> checkpoint to the west and the <b>Ironroad</b> caravan stop up north let you pass. Raiders duck behind walls and cars when you shoot back. Steal from a friendly camp's stores or shoot its people and it turns <b>TRAITOR</b> (pink on the map). A cleared camp is retaken two days later. The more you fight them, the bigger the sieges get, and revenge parties start hunting you. Quest Board → <b>Factions</b> lists standings, camps and every name.</p>
<h3>Plague Hearts</h3>
<p>Six pulsing hearts: behind the gas station, in an empty Eastside lot south of Depot Road, far down the south road, behind Creek Street in Pine Creek, at Millbrook's south-east corner and on the edge of Oakridge. Hurting one makes it <b>shriek</b> and send waves of the dead (Sprinters included). Bring the shotgun, Molotovs and firecrackers – and a plan to get out.</p>
<h3>Tips</h3>
<p>Use the map (waypoints glow through fog). Lure hordes with firecrackers, then Molotov them. Keep the truck repaired – a wrecked engine won't start. Headphones recommended: gun reports, Juggernaut footsteps and the countryside's wind, crickets and owls are all positional.</p>`;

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
