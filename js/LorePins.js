// v2.5 – discovery / lore pins for the tactical map.
//
// MapSystem draws these on their own layer (the "Lore: on/off" button appears once this list is non-empty), discovers a
// pin when you walk within `r` metres of it (default 18 m), toasts "Discovered: <title> · <sector>", and SaveSystem keeps
// only the ids you have found plus the layer switch (delta-only – an untouched game saves nothing here).
//
// Pin shape:  { id: 'cg7_relay_a', x, z, title: 'Grid relay 7-A', sector: 'County Grid Sector 7', r?: 18, reveal?: false,
//               note?: '…', prop?: 'crt_security_monitor', building?: 'precinct' }
//   id       – stable string (saves refer to it – never rename an id once shipped)
//   x, z     – world metres (same space as CityLayout / the map)
//   reveal   – true shows a faint '?' before it is found (use for story beats you want players to go looking for)
//   note     – v2.6: read out as a field note when the pin is found
//   prop     – v2.6: the clue model that pays the note off (models/<prop>.glb, exact case) …
//   building – … and the FurnishData layout / system that places it there (step6test checks the pair really exists:
//              a Furnishing utility prop, the GridSystem substation fuse box, or the ContractSystem relay keypad)
//
// v2.6 (Step 6) – County Grid Sector 7. The story the pins tell, in the order a player usually finds them:
//   the county cut "Sector 7" (the river-side feeder: Riverside Power Station → the substation → Route 9) off the grid on
//   day 2 and never said why. The line crew kept working anyway. Their trail runs through the clue props that already
//   do something in the game: phones (personal favours), security monitors (camera sweeps + the farm cellar code),
//   the substation fuse box (the grid's first step), the Ranger Station relay keypad, and the Ridge Farm cellar keypad.
const S7 = 'County Grid Sector 7';
export const COUNTY_GRID_SECTOR_7 = [
  { id: 'cg7_substation', x: 62, z: -266, r: 20, reveal: true, title: 'County Substation', sector: S7, prop: 'fuse_box', building: 'substation',
    note: 'Breaker log, last entry: "SECTOR 7 ISOLATED PER COUNTY ORDER. DO NOT RE-ENERGISE." Someone has crossed out "do not".' },
  { id: 'cg7_safehouse_phone', x: -33, z: -378, r: 22, title: 'The dispatcher’s voicemail', sector: S7, prop: 'rotary_phone', building: 'safehouse',
    note: 'The landline still holds one message: county dispatch, day 2, asking every line crew to "stay clear of Sector 7 until further notice".' },
  { id: 'cg7_precinct_monitor', x: 11, z: 160, r: 22, title: 'Precinct camera footage', sector: S7, prop: 'crt_security_monitor', building: 'precinct',
    note: 'With power, the precinct monitor replays a line-crew truck heading north up Route 9 on day 3. It never comes back south.' },
  { id: 'cg7_relay_a', x: 8.6, z: 260, r: 16, title: 'Grid relay 7-A', sector: S7,
    note: 'A crew tag on the pole: "7-A tested OK. Sector 7 is fine. It is the order that is wrong." Initialled H.S.' },
  { id: 'cg7_mill_monitor', x: 272, z: -65, r: 22, title: 'Mill Warehouse cameras', sector: S7, prop: 'crt_security_monitor', building: 'mill',
    note: 'The mill monitor still cycles its cameras. A note taped beside it: "farm cellar keypad — code on the screen when it boots".' },
  { id: 'cg7_ranger_keypad', x: -322, z: 114, r: 24, title: 'Ranger Station relay', sector: S7, prop: 'access_keypad', building: 'ranger',
    note: 'The fire tower relay is on its own keypad. The lineman’s notebook: "ranger relay first, then the farm feeder — the county code still works".' },
  { id: 'cg7_relay_b', x: 7.7, z: 491.8, r: 16, title: 'Grid relay 7-B', sector: S7,
    note: 'Fresh splices on 7-B, done by hand in the rain. Whoever did this was in a hurry to get power to Ridge Farm.' },
  { id: 'cg7_farm_cellar', x: -44, z: 486, r: 22, reveal: true, title: 'The Ridge Farm cellar', sector: S7, prop: 'cellar_bulkhead', building: 'farmhouse',
    note: 'A keypad bulkhead. The line crew’s last stop: "supplies for whoever gets the grid back". A powered security monitor shows the code.' },
  { id: 'cg7_relay_c', x: 8.6, z: 716, r: 16, title: 'Grid relay 7-C', sector: S7,
    note: '7-C is the end of the Route 9 run. A lineman’s hard hat hangs on the climbing peg. H. Sorensen, County Electric.' },
  { id: 'cg7_riverside', x: 91.1, z: -1220, r: 40, reveal: true, title: 'Riverside Power Station', sector: S7,
    note: 'The plant that feeds Sector 7. The control room door is chained from the outside. Its neon still answers the grid.' },
];

export const LORE_PINS = [...COUNTY_GRID_SECTOR_7];
