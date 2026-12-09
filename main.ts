// Entry point for the token-radar-01 submission.
//
// What this program does, in order:
//   1. loads the sealed protocol snapshot (JSON file, or a directory holding snapshot.json),
//   2. runs the radar-5 model over it to produce the ranked board,
//   3. refuses to hand in a board that the competition gate would reject,
//   4. writes board.json and the dashboard's data.js into the output directory,
//   5. copies the static dashboard and the screenshots next to them,
//   6. seals the output with dossier.json, written last on purpose: the scorer
//      rebuilds the dossier from the finished output and compares it byte for byte.
//
// Run it the way the grader does, with the snapshot mounted at /input and the
// result collected from /output. Outside that container, MAKEFUN_OUTPUT_DIR
// stands in for /output and --input may point anywhere:
//
//   MAKEFUN_OUTPUT_DIR=out node main.ts --input ../token-radar-01-kit/input/snapshot.json

import { existsSync, mkdirSync, readFileSync, readdirSync, statSync, copyFileSync, writeFileSync } from 'node:fs';
import { join } from 'node:path';
import { fileURLToPath } from 'node:url';
import { parseSnapshot, buildRadar, boardIssue, dataScript } from './lib/model.ts';
import { buildDossier } from './vendor/makefun-board.ts';

const root = fileURLToPath(new URL('.', import.meta.url));

// The dossier limits the scorer applies; the dossier is only comparable when
// it is built with exactly these numbers.
const DOSSIER_CAPS = {
  text_max_bytes: 65_536,
  screenshots: { max: 4, max_bytes: 524_288 },
  dashboard: { max_files: 400, max_bytes: 4_194_304 },
} as const;

// Screenshot file names the dossier accepts: a plain name, no leading dot.
const SHOT_NAME = /^[A-Za-z0-9_][A-Za-z0-9._-]{0,127}$/;

/** Value of `--flag value` or `--flag=value` in argv, else the fallback. */
function flagValue(flag: string, fallback: string): string {
  const argv = process.argv.slice(2);
  const at = argv.indexOf(`--${flag}`);
  if (at !== -1 && argv[at + 1] !== undefined) return argv[at + 1]!;
  const glued = argv.find((a) => a.startsWith(`--${flag}=`));
  return glued === undefined ? fallback : glued.slice(flag.length + 3);
}

/** Stops the run with a message on stderr and a non-zero exit code. */
function die(message: string, code: number): never {
  process.stderr.write(`token-radar: ${message}\n`);
  process.exit(code);
}

// --- locate the snapshot -------------------------------------------------
const inputArg = flagValue('input', '/input');
const snapshotPath = inputArg.endsWith('.json') ? inputArg : join(inputArg, 'snapshot.json');
if (!existsSync(snapshotPath)) {
  die(`no snapshot found at ${snapshotPath} — pass --input <snapshot.json|directory>`, 2);
}
const outputDir = flagValue('output', process.env.MAKEFUN_OUTPUT_DIR ?? '/output');

// --- run the model --------------------------------------------------------
const snapshot = parseSnapshot(readFileSync(snapshotPath, 'utf8'));
const { board, radar } = buildRadar(snapshot);
const problem = boardIssue(board, snapshot);
if (problem !== null) die(`the model produced a board the gate refuses: ${problem}`, 1);

// --- write the board and the dashboard data -------------------------------
mkdirSync(outputDir, { recursive: true });
writeFileSync(join(outputDir, 'board.json'), JSON.stringify({ rows: board }) + '\n');
writeFileSync(join(outputDir, 'data.js'), dataScript(radar));

/**
 * Copies the regular files of one directory into another, skipping dotfiles.
 * Returns the names copied, in directory order.
 */
function copyDirFlat(from: string, to: string): string[] {
  if (!existsSync(from)) return [];
  mkdirSync(to, { recursive: true });
  const names: string[] = [];
  for (const name of readdirSync(from)) {
    if (name.startsWith('.')) continue;
    const source = join(from, name);
    if (!statSync(source).isFile()) continue;
    copyFileSync(source, join(to, name));
    names.push(name);
  }
  return names;
}

copyDirFlat(join(root, 'dashboard'), join(outputDir, 'dashboard'));
const shots = copyDirFlat(join(root, 'screenshots'), join(outputDir, 'screenshots'));
if (shots.length < 3) {
  die(`screenshots/ holds ${shots.length} image(s); the entry needs 3: the board, a detail view, a filtered view`, 1);
}
for (const name of shots) {
  if (!SHOT_NAME.test(name)) die(`screenshots/${name}: names are letters, digits and . _ -, 1–128 characters`, 1);
}

// --- seal with the dossier, always the last write --------------------------
writeFileSync(join(outputDir, 'dossier.json'), buildDossier(outputDir, DOSSIER_CAPS));

process.stdout.write(
  `token-radar: scored ${board.length} rows from ${snapshot.protocols.length} protocols ` +
    `(${snapshot.watchlist.length} watchlist, ${radar.early_size} early, ${radar.live_size} live set aside)\n` +
    `token-radar: wrote board.json, data.js, dashboard/, screenshots/ (${shots.length}) and dossier.json to ${outputDir}\n`,
);
