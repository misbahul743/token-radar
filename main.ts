// Entrypoint: turn one protocol snapshot into the ranked board, the offline
// dashboard bundle, and the submission dossier.
//
//   node main.ts --input <snapshot.json>
//
// Output goes to $MAKEFUN_OUTPUT_DIR when set, otherwise ./out next to this
// file. The run is deterministic: the same snapshot always produces the
// same bytes, because nothing here reads the clock or the network.

import { copyFileSync, mkdirSync, readFileSync, writeFileSync } from 'node:fs';
import { dirname, join, resolve } from 'node:path';
import { fileURLToPath } from 'node:url';

import { buildBoard, peerSummary, type Snapshot } from './lib/model.ts';
import { buildDossier } from './vendor/makefun-board.ts';

const repoDir = dirname(fileURLToPath(import.meta.url));

function inputPathFromArgs(argv: string[]): string {
  const flagIndex = argv.indexOf('--input');
  if (flagIndex === -1 || !argv[flagIndex + 1]) {
    throw new Error('usage: node main.ts --input <snapshot.json>');
  }
  return resolve(argv[flagIndex + 1]);
}

function writeText(path: string, contents: string): void {
  mkdirSync(dirname(path), { recursive: true });
  writeFileSync(path, contents);
}

function copyInto(source: string, destination: string): void {
  mkdirSync(dirname(destination), { recursive: true });
  copyFileSync(source, destination);
}

function main(): void {
  const snapshot = JSON.parse(readFileSync(inputPathFromArgs(process.argv.slice(2)), 'utf8')) as Snapshot;
  const rows = buildBoard(snapshot);
  const peers = peerSummary(snapshot.protocols);

  const outDir = process.env.MAKEFUN_OUTPUT_DIR
    ? resolve(process.env.MAKEFUN_OUTPUT_DIR)
    : join(repoDir, 'out');
  mkdirSync(outDir, { recursive: true });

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

  // Dashboard assets, with a copy of the data beside them so the page works
  // opened straight from out/dashboard/ over file:// as well as served.
  for (const asset of ['index.html', 'app.js', 'app.css']) {
    copyInto(join(repoDir, 'dashboard', asset), join(outDir, 'dashboard', asset));
  }
  copyInto(join(outDir, 'data.js'), join(outDir, 'dashboard', 'data.js'));

  // Screenshots that ship with the repo travel with the output so the
  // dossier builder can pick its cover and gallery from one place.
  for (const shot of ['1-board.png', '2-detail.png', '3-filtered.png']) {
    copyInto(join(repoDir, 'screenshots', shot), join(outDir, 'screenshots', shot));
  }

  const dossier = buildDossier(outDir, { text_max_bytes: 500_000 });
  writeFileSync(join(outDir, 'dossier.json'), dossier);

  const watchlistCount = rows.filter((row) => snapshot.watchlist.includes(row.slug)).length;
  console.log(
    `board: ${rows.length} rows (${watchlistCount} watchlist, ${rows.length - watchlistCount} early), ` +
      `${peers.peers} peers, global multiple ${peers.globalMultiple}, dossier ${dossier.byteLength} bytes -> ${outDir}`,
  );
}

main();
