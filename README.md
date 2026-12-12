# Lantern Labyrinth — a maze of embers

[![make.fun · best-maze-game-20261212-1200](https://make.fun/badge/best-maze-game-20261212-1200.svg)](https://make.fun/bounty/best-maze-game-20261212-1200?utm_source=github&utm_medium=readme&utm_campaign=best-maze-game-20261212-1200)
[![rank](https://make.fun/badge/best-maze-game-20261212-1200/nnt94/lantern-labyrinth-makefun/rank.svg)](https://make.fun/bounty/best-maze-game-20261212-1200/leaderboard?utm_source=github&utm_medium=readme&utm_campaign=best-maze-game-20261212-1200)
[![reward](https://make.fun/badge/best-maze-game-20261212-1200/nnt94/lantern-labyrinth-makefun/reward.svg)](https://make.fun/bounty/best-maze-game-20261212-1200?utm_source=github&utm_medium=readme&utm_campaign=best-maze-game-20261212-1200)

You are a lantern-bearer lost in a living labyrinth. Every level is a fresh
procedural maze wrapped in fog: your lantern lights the corridors around
you, the map in the corner fills in as you explore, and somewhere in the
dark are a golden key, ember gems worth gathering, and wraiths that would
rather you stayed lost. Find the key, unlock the glowing door, and get out
before the clock runs down — six levels deep, then the labyrinth keeps
growing for as long as you dare.

Painted entirely on canvas, with a tiny WebAudio synth for sound. No image
files, no libraries, no network requests.

## How to play

Open `game/index.html` in a desktop browser (or serve `game/` on any static
server). Pick a difficulty on the title screen — Cozy (wide lantern light,
no wraiths), Normal (the true maze) or Brave (dark, fast wraiths, double
score) — then enter.

- **Move** with WASD or the arrow keys; hold to keep walking, turns are
  buffered so corners feel smooth. Or **click any corridor** and you will
  pathfind there, or use the on-screen direction pad.
- **The arrow around you** always points at your objective: the golden key
  first, then the door once you hold the key. The corner map shows where
  you have been, plus the key and door.
- **Ember gems** (+50) hide in dead ends; gathering every gem on a level
  pays a 250 bonus. The key is worth +150, escaping +500 plus 5 per second
  left on the clock.
- **Wraiths** wander until you come close, then hunt. A touch costs a
  heart and scatters the wraiths, stunned, to the far side of the maze
  (key, gems and progress kept). Lose all
  three hearts, or let the clock hit zero, and the lantern goes out.
- **H** shows the true path for a few seconds (−75 score), **P** pauses,
  **R** restarts the level, **M** mutes. Buttons for all of these are on
  screen too.

Levels grow from 15×11 to 25×21 cells across six themed depths — the Ember
Gate, Mosslight Halls, the Sunken Vault, Cinderdeep, the Violet Dark and
the Heart of the Maze — each with more gems, more wraiths and a tighter
clock. Clear level six to escape; keep going into endless deeper levels
if you want a bigger score.

## Structure

One job per file, under `game/src/`:

- `maze.js` — seeded procedural generation (recursive backtracker plus
  braiding for escape loops), BFS distances, shortest paths, dead ends
- `audio.js` — a tiny WebAudio synth: steps, gems, the key, wraiths, doors
- `main.js` — game state and rules (movement, wraith AI, timer, score),
  all canvas rendering (fog of war, lantern light, minimap, HUD, panels),
  keyboard/mouse/pad input, and the `?shot=` screenshot scenes

`main.ts` (Node 22, standard library only) hands the game in: it copies
`game/` and `screenshots/` to the output and writes `dossier.json` with
the vendored `vendor/makefun-game.ts`.

## Screenshots

Four real renders of the game's own code, staged by `?shot=` and taken in
headless Chrome at 1280×800:

1. `1-title.jpg` — the title screen over the first maze, difficulty picker
2. `2-exploring.jpg` — mid-level in the fog, map partly filled, gems counted
3. `3-escape.jpg` — key in hand, hint path lit, the unlocked door ahead
4. `4-clear.jpg` — level-clear screen with time, steps, gems and score
