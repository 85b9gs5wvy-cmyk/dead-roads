# Dead Roads – Phase 1 + 2 (Three.js, no build step)
[![▶ PLAY NOW](https://img.shields.io/badge/▶_PLAY_NOW-Dead_Roads-c9a25c?style=for-the-badge)](https://85b9gs5wvy-cmyk.github.io/dead-roads/)
First-person, State of Decay–style survival prototype that runs straight from GitHub Pages.

## Run it

ES modules and `.glb` files must be served over HTTP (opening `index.html` from disk won't work).

```bash
# any static server works, e.g.
python3 -m http.server 8080      # then open http://localhost:8080
npx serve .                      # or this
```

**GitHub Pages:** push this folder to a repo → Settings → Pages → *Deploy from branch* → `main` / root.

Quality presets: append `?q=low`, `?q=medium` or `?q=high` (default) to the URL.

| Key | Action |
| --- | --- |
| W A S D / arrows | Move |
| Shift | Sprint (drains stamina, regenerates after ~1 s; hitting 0 locks sprint until 30 %) |
| Space | Jump (you can hop onto the crates) |
| Mouse | Look (click to capture, Esc to release) |
| Left click | Swing crowbar (14 stamina; weak, slow swing when exhausted) |
| Hold E | Search a crate quietly (4 s) |
| Hold Shift + E | Fast search (1.5 s, 35 % chance of a loud crash that makes zombies rush the crate) |
| H | Use Meds (+35 health) |
| [ ] | Exposure down / up |

## v2.5b – Power grid, quest board props, vehicle/zombie polish, gun textures

- New systems: `PowerGrid.js`, `GridSystem.js`
- New models: `quest_board.glb`, `water_trough.glb`
- Polished GLBs: Luger P08, rusted car, pickup truck, stylized sportcar, zombie shambler, corner store
- Full gun texture set including WalnutWood_256_orm.jpg and companions
- Cache key `?v=25b1` on index.html and JS modules
- Click-to-play overlay + main menu intact

Full systems (contracts, contacts, gun tiers, quest boards, map, vehicles, interiors, fortifications, plague hearts, radio, save system, etc.) are included in this build.

Power grid notes from the build:
- Surges every 15–25 minutes take the grid down, with a radio warning 30 s ahead, and can blow fuse boxes. Each costs 1 Material to fix.
- Saves are delta-only (key `grid`). Older saves load with the grid down.

**Still missing (flagged).** No silo model exists in either game.
