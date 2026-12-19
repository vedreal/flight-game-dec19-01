// Solmere Skies — entry program (Node 22, standard library only).
//
// The game itself is the static site under game/: index.html plus plain ES
// modules, no build step, no network requests, playable offline in a desktop
// browser. This program hands the entry in: it copies game/ and screenshots/
// from beside this file into the output directory (/output in the grader,
// or MAKEFUN_OUTPUT_DIR when run locally) and writes dossier.json there with
// the vendored make.fun library, so the dossier always describes exactly the
// files that were copied.
//
// Local check:
//   mkdir -p out && MAKEFUN_OUTPUT_DIR=out node main.ts
// Play locally:
//   node serve.ts   then open http://localhost:8080

import { cpSync, existsSync, mkdirSync, writeFileSync } from 'node:fs';
import { join } from 'node:path';
import { fileURLToPath } from 'node:url';
import { buildDossier, DossierError } from './vendor/makefun-game.ts';
import type { DossierCaps } from './vendor/makefun-game.ts';

const here = fileURLToPath(new URL('.', import.meta.url));
const outDir = process.env.MAKEFUN_OUTPUT_DIR ?? '/output';

// Caps mirror the scorer's gate: at most 4 screenshots of 256 KiB, at most
// 993 entries and 48 MiB under game/, paths under game/ at most 1000 bytes.
// Only text_max_bytes shapes the dossier bytes; the rest refuse early, here,
// an entry the scorer would refuse anyway.
const caps: DossierCaps = {
  text_max_bytes: 163840,
  screenshots: { max: 4, max_bytes: 262144 },
  game_max_files: 993,
  game_max_bytes: 50331648,
  game_path_max_bytes: 1000,
};

function copyTree(name: string): void {
  const from = join(here, name);
  if (!existsSync(from)) {
    console.error(`main.ts: ${name}/ is missing beside main.ts`);
    process.exitCode = 1;
    return;
  }
  cpSync(from, join(outDir, name), { recursive: true });
}

mkdirSync(outDir, { recursive: true });
copyTree('game');
copyTree('screenshots');

if (process.exitCode !== 1) {
  try {
    const dossier = buildDossier(outDir, caps);
    writeFileSync(join(outDir, 'dossier.json'), dossier);
    console.log(`Solmere Skies: game/ and screenshots/ copied to ${outDir}, dossier.json written (${dossier.length} bytes)`);
  } catch (err) {
    if (!(err instanceof DossierError)) throw err;
    console.error(`main.ts: no dossier.json written: ${err.message}`);
    process.exitCode = 1;
  }
}
