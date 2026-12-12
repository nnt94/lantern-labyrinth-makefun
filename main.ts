// Lantern Labyrinth — build entrypoint.
//
// This program hands the game in. "Lantern Labyrinth" is a fog-of-war
// maze game: six procedurally generated levels of growing size, a golden
// key hidden far from both entrance and door, ember gems in the dead
// ends, wraiths that hunt when close, a lantern that lights the corridors
// around you, a corner map that fills in as you explore, a countdown
// clock, steps and score counted on screen, keyboard + click-to-walk +
// on-screen pad controls, difficulty picker, pause, hint path, level-clear
// and game-over screens, and a tiny WebAudio synth — all plain static
// files under game/, no library, no network request, screenshots in
// screenshots/.
//
// What this file does, in three steps:
//   1. Copy game/ and screenshots/ from beside this file into the output
//      directory (MAKEFUN_OUTPUT_DIR, or /output inside the grader).
//   2. Ask the vendored make.fun library (vendor/makefun-game.ts) to write
//      dossier.json, the summary the judge reads, checking the entry
//      against the caps first (at most 4 screenshots of 256 KiB each,
//      game/ size and file-count caps).
//   3. If the dossier build refuses the entry, print the refusal and exit
//      1 instead of handing in a broken entry.
// The output is deterministic: the same repo always produces the same
// files, so running it twice gives byte-identical results.
//
// Serve the game locally with any static server, e.g.
//   python3 -m http.server 8080 --directory game
// Outside the grader, MAKEFUN_OUTPUT_DIR stands in for /output:
//   mkdir -p out && MAKEFUN_OUTPUT_DIR=out node main.ts

import { cpSync, existsSync, mkdirSync, writeFileSync } from 'node:fs';
import { join } from 'node:path';
import { fileURLToPath } from 'node:url';
import { buildDossier, DossierError, type DossierCaps } from './vendor/makefun-game.ts';

const here = fileURLToPath(new URL('.', import.meta.url));
const out = process.env.MAKEFUN_OUTPUT_DIR ?? '/output';

mkdirSync(out, { recursive: true });
// Step 1: stage the game itself — every static file the browser loads.
cpSync(join(here, 'game'), join(out, 'game'), { recursive: true });
// Stage the screenshots too; the first by name becomes the cover.
mkdirSync(join(out, 'screenshots'), { recursive: true });
if (existsSync(join(here, 'screenshots'))) {
  cpSync(join(here, 'screenshots'), join(out, 'screenshots'), { recursive: true });
}

// The scorer's own caps: only text_max_bytes shapes the dossier bytes; the
// others refuse an entry the scorer would refuse anyway (more than 4
// screenshots or one over 256 KiB, too many or too large game/ files).
const caps: DossierCaps = {
  text_max_bytes: 163840,
  screenshots: { max: 4, max_bytes: 262144 },
  game_max_files: 993,
  game_max_bytes: 50331648,
  game_path_max_bytes: 1000,
};

// Step 2: write the dossier the judge reads, checked against the caps.
try {
  const dossier = buildDossier(out, caps);
  writeFileSync(join(out, 'dossier.json'), dossier);
  const text = typeof dossier === 'string' ? dossier : new TextDecoder().decode(dossier as Uint8Array);
  const parsed = JSON.parse(text) as { images?: unknown[]; schema?: string };
  console.log(
    `Lantern Labyrinth handed in: ${parsed.images?.length ?? '?'} screenshots, ` +
    `dossier ${text.length} bytes (${parsed.schema ?? 'unknown schema'}).`,
  );
} catch (err) {
  // Step 3: refuse loudly rather than hand in a broken entry. The grader
  // keeps a run's output from you, so this local run is where you read it.
  if (err instanceof DossierError) {
    console.error(`main.ts: no dossier.json written: buildDossier refuses this entry: ${err.message}`);
    process.exitCode = 1;
  } else {
    throw err;
  }
}
