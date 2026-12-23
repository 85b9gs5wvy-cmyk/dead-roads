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

## v2.4 – NPC contracts, Quest Boards, tiered gun unlocks

Full changelog and systems (contracts, contacts, gun tiers, quest boards, map, vehicles, interiors, fortifications, plague hearts, etc.) are included in this build. See the detailed notes in the source package for power-grid, radio, and save-system behaviour.

## Power grid (js/GridSystem.js)

- The grid starts down. The radio line crew points you to the **County Substation** in the Industrial & Rail Yard, which gets a ⚡ marker on the map.
- Restart it in three steps: backup diesel (`portable_generator`, 1 Fuel), line fuses (`fuse_box`, 2 Materials), then the isolator (`knife_switch`).
- Power runs out at 55 m/s. The first start trips every basement knife switch.
- A building with its knife switch closed is then powered with no generator.
- Breakers occasionally trip.
- Surges every 15–25 minutes take the grid down, with a radio warning 30 s ahead, and can blow fuse boxes. Each costs 1 Material to fix.
- Saves are delta-only (key `grid`). Older saves load with the grid down.

**Still missing (flagged).** No silo model exists in either game.
