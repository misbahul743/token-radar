// Entrypoint: turn one protocol snapshot into the ranked board, the offline
// dashboard bundle, and the submission dossier.
//
//   node main.ts --input <snapshot.json>
//   node main.ts            (grader: reads $MAKEFUN_INPUT_DIR/snapshot.json)
//
// Input resolution: --input when given, else $MAKEFUN_INPUT_DIR/snapshot.json,
// else ./input/snapshot.json next to this file. Repo assets are opened
// relative to $MAKEFUN_BOT_DIR (or this file's directory), never the cwd.
// Output goes to $MAKEFUN_OUTPUT_DIR when set, otherwise ./out next to this
// file. The run is deterministic: the same snapshot always produces the
// same bytes, because nothing here reads the clock or the network.

import { chmodSync, copyFileSync, existsSync, mkdirSync, readFileSync, writeFileSync } from 'node:fs';
import { dirname, join, resolve } from 'node:path';
import { fileURLToPath } from 'node:url';

import { buildBoard, peerSummary, type Snapshot } from './lib/model.ts';
import { buildDossier } from './vendor/makefun-board.ts';

const repoDir = process.env.MAKEFUN_BOT_DIR
  ? resolve(process.env.MAKEFUN_BOT_DIR)
  : dirname(fileURLToPath(import.meta.url));

function inputPathFromArgs(argv: string[]): string {
  const flagIndex = argv.indexOf('--input');
  if (flagIndex !== -1) {
    if (!argv[flagIndex + 1]) {
      throw new Error('usage: node main.ts --input <snapshot.json>');
    }
    return resolve(argv[flagIndex + 1]);
  }
  if (process.env.MAKEFUN_INPUT_DIR) {
    return join(resolve(process.env.MAKEFUN_INPUT_DIR), 'snapshot.json');
  }
  const fallback = join(repoDir, 'input', 'snapshot.json');
  if (!existsSync(fallback)) {
    throw new Error(
      `snapshot not found: pass --input <snapshot.json>, set MAKEFUN_INPUT_DIR, or place one at ${fallback}`,
    );
  }
  return fallback;
}

function ensureDir(path: string): void {
  // The grader mounts the output dir (root-owned, mode 0777) and runs us as
  // an unprivileged user, so chmod'ing a pre-existing directory we do not
  // own fails with EPERM. Only chmod directories this program creates;
  // subdirectories we create (dashboard/, screenshots/) still get 0755.
  const existed = existsSync(path);
  mkdirSync(path, { recursive: true, mode: 0o755 });
  if (!existed) {
    try {
      chmodSync(path, 0o755);
    } catch (error) {
      const code = (error as NodeJS.ErrnoException).code;
      if (code !== 'EPERM' && code !== 'EACCES') throw error;
    }
  }
}

function writeText(path: string, contents: string): void {
  ensureDir(dirname(path));
  writeFileSync(path, contents, { mode: 0o644 });
  chmodSync(path, 0o644);
}

function copyInto(source: string, destination: string): void {
  ensureDir(dirname(destination));
  copyFileSync(source, destination);
  // The grader mounts the repo read-only; never propagate its file modes.
  chmodSync(destination, 0o644);
}

function main(): void {
  const snapshot = JSON.parse(readFileSync(inputPathFromArgs(process.argv.slice(2)), 'utf8')) as Snapshot;
  const rows = buildBoard(snapshot);
  const peers = peerSummary(snapshot.protocols);

  const outDir = process.env.MAKEFUN_OUTPUT_DIR
    ? resolve(process.env.MAKEFUN_OUTPUT_DIR)
    : join(repoDir, 'out');
  ensureDir(outDir);

  // The machine-readable board: one object, rows in rank order.
  writeText(join(outDir, 'board.json'), `${JSON.stringify({ rows }, null, 2)}\n`);

  // The same rows as a script the dashboard can load from disk with no
  // server and no fetch, plus the snapshot facts the header quotes.
  const payload = {
    asOf: snapshot.as_of,
    source: snapshot.source,
    floorUsd: snapshot.floor_usd,
    watchlist: snapshot.watchlist,
    peerCount: peers.peers,
    globalMultiple: peers.globalMultiple,
    rows,
  };
  writeText(join(outDir, 'data.js'), `window.RADAR_DATA = ${JSON.stringify(payload)};\n`);

  // Dashboard assets only. The data script stays beside the dashboard
  // directory (out/data.js), not inside it: the page loads ../data.js, and
  // the dossier text is built from dashboard/ alone, so a 678 KB data.js
  // inside dashboard/ would blow the dossier's text cap and fail the
  // judge's dossier_matches recomputation.
  for (const asset of ['index.html', 'app.js', 'app.css']) {
    copyInto(join(repoDir, 'dashboard', asset), join(outDir, 'dashboard', asset));
  }

  // Screenshots that ship with the repo travel with the output so the
  // dossier builder can pick its cover and gallery from one place.
  for (const shot of ['1-board.png', '2-detail.png', '3-filtered.png']) {
    copyInto(join(repoDir, 'screenshots', shot), join(outDir, 'screenshots', shot));
  }

  const dossier = buildDossier(outDir, { text_max_bytes: 65_536 });
  writeFileSync(join(outDir, 'dossier.json'), dossier, { mode: 0o644 });
  chmodSync(join(outDir, 'dossier.json'), 0o644);

  const watchlistCount = rows.filter((row) => snapshot.watchlist.includes(row.slug)).length;
  console.log(
    `board: ${rows.length} rows (${watchlistCount} watchlist, ${rows.length - watchlistCount} early), ` +
      `${peers.peers} peers, global multiple ${peers.globalMultiple}, dossier ${dossier.byteLength} bytes -> ${outDir}`,
  );
}

main();
