# Ashveil

A co-op souls-like ARPG with MOBA controls, built with three.js. You control your champion the way you would in League of Legends. The world, loot and leveling work like Grim Dawn. Monsters hit like Elden Ring. Up to 5 players can play together in rooms hosted by players (Haxball-style).

## Run it

```powershell
npm install
npm run dev
```

Then open http://localhost:5173. `npm run dev` starts two things:
- **web**: the Vite dev server on port 5173.
- **lobby**: the room list and connection server on port 8787.

Friends on your local network can join at `http://<your-LAN-IP>:5173`. To play over the internet, the lobby server (`server/lobby.js`) must be reachable. Deploy it to any Node host, then point clients at it with `?lobby=wss://your-host` or the `VITE_LOBBY_URL` environment variable.

`npm run build` produces a static `dist/` folder you can host anywhere.

## Controls

| Key | Action |
|---|---|
| Right-click | Move / attack / pick up loot / talk to the merchant / rest at a shrine |
| Q W E R | Abilities. Hold to aim, release to cast. Charge abilities: hold to charge |
| Ctrl + Q/W/E/R | Rank up an ability |
| A + left-click | Attack-move |
| S | Stop |
| D | Flash |
| F | Ember Flask (like Estus; refills at shrines) |
| B | Recall to your shrine |
| 1–6 | Item actives |
| I / C / P / H | Inventory / character / party / help |
| Enter | Chat |
| Esc | Menu |

## What's in milestone 1

- **5 original champions** whose kits are inspired by classic MOBA champions:
  - **Kaelen:** stance swapper.
  - **Ozric:** evolving control mage.
  - **Brakka:** gauntlet brawler.
  - **Pip:** marksman who swaps between a minigun and a rocket launcher.
  - **Aurelle:** support mage who executes enemies.
- **The Verdant Wilds region:** 6 biomes in a LoL-jungle style (walled paths, a river, brush, camps), 4 shrines, a town with a merchant, the mini-boss Old Tusk, and the region boss Hollowbark behind a fog gate.
- **Souls-like combat:**
  - Every monster attack is telegraphed.
  - Pulling one monster pulls its whole pack.
  - Fighting several monsters at once is punished (Surrounded), and so is a ranged champion caught in melee (Exposed).
  - Stuns and knockbacks interrupt monster attacks. Bosses have poise that crowd control wears down until they stagger.
  - Monsters leash and reset to full HP.
- **Progression:**
  - Slow XP curve up to level 30.
  - Death costs XP, which waits in a recoverable Soul Remnant.
  - Flawless camp clears and Momentum reward clean play.
- **Items:**
  - Rarity tiers from Common to Legendary, priced like League items.
  - Empowered drops roll higher stats.
  - Legendary passives and actives.
  - The merchant sells gear, upgrades the flask and reforges items to the next rarity.
  - Ascended items (endgame) are already supported by the item model.
- **Co-op:**
  - The host's browser runs the simulation in a Web Worker at 30 ticks per second.
  - Guests connect over WebRTC, using the room code, invite link or public room browser.
  - Guests' own movement is predicted on their machine.
  - Telegraph hits are judged on each player's own position ("favor the dodger").
  - Downed players can be revived. Monsters use WoW-style threat.
  - Monster HP scales with party size.

## Credits

The grass, ground and water shaders adapt techniques from
[cortiz2894/stylized-components](https://github.com/cortiz2894/stylized-components) (MIT License).
These include world-space wind, a forced upward lighting normal, colors shared between blade roots and
the soil, and soft shadows sampled once per clump.

## Code map

- `src/sim/`: the authoritative simulation; it has no rendering code.
  - `world.js`: map layout, grid, pathfinding.
  - `unit.js`, `player.js`, `enemies.js`: units, champions and monster AI.
  - `champions.js`: champion kits.
  - `items.js`: item system.
  - `progression.js`: XP, loot and the death penalty.
  - `sim.js`: the core loop.
  - `worker.js`: runs the simulation in a Web Worker.
- `src/client/`: three.js rendering.
  - `worldview.js`: terrain and forests.
  - `models.js`: procedural models. Any of them can be swapped for a glTF model later.
  - `fx.js`, `game.js`, `hud.js`, `overlay.js`, `audio.js`: effects, the game client, HUD, overlay and audio.
- `src/net/net.js`: lobby client and WebRTC host/guest transports.
- `server/lobby.js`: room list and signaling relay.
