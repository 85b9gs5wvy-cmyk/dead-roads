// v2.5 – discovery / lore pins for the tactical map.
//
// MapSystem draws these on their own layer (the "Lore: on/off" button appears once this list is non-empty), discovers a
// pin when you walk within `r` metres of it (default 18 m), toasts "Discovered: <title> · <sector>", and SaveSystem keeps
// only the ids you have found plus the layer switch (delta-only – an untouched game saves nothing here).
//
// Pin shape:  { id: 'cg7_relay_a', x, z, title: 'Grid relay 7-A', sector: 'County Grid Sector 7', r?: 18, reveal?: false }
//   id      – stable string (saves refer to it – never rename an id once shipped)
//   x, z    – world metres (same space as CityLayout / the map)
//   reveal  – true shows a faint '?' before it is found (use for story beats you want players to go looking for)
//
// County Grid Sector 7 is intentionally empty until its content (notes, radio logs, props) is authored – the layer, toggle,
// discovery, toast and save plumbing are all live, so adding entries below is the only step needed.
export const COUNTY_GRID_SECTOR_7 = [];

export const LORE_PINS = [...COUNTY_GRID_SECTOR_7];
