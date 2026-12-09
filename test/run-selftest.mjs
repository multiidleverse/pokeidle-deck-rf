// Sobe o jogo falso, abre o deck numa pasta de dados temporária com --selftest e mostra o resultado.
// Uso: node test/run-selftest.mjs [game|real|player]
import { spawn } from 'node:child_process';
import fs from 'node:fs';
import os from 'node:os';
import path from 'node:path';
import { createRequire } from 'node:module';
import { start } from './fake-game.mjs';

const require = createRequire(import.meta.url);
const electron = require('electron');
const mode = process.argv[2] || 'game';
const root = path.resolve(path.dirname(new URL(import.meta.url).pathname.replace(/^\/([A-Za-z]:)/, '$1')), '..');
const dataDir = fs.mkdtempSync(path.join(os.tmpdir(), 'deck-selftest-'));
const fake = mode === 'game' || mode === 'ui' || mode === 'hidden' ? await start() : null;
const env = { ...process.env, DECK_DATA_DIR: dataDir };
if (fake) { env.DECK_GAME_URL = `http://127.0.0.1:${fake.port}/app`; env.DECK_FAKE = `http://127.0.0.1:${fake.port}`; env.DECK_FAST = '1'; env.DECK_WEBHOOK_TEST = `http://127.0.0.1:${fake.port}/webhook`; if (mode === 'game') { env.DECK_RELEASES = `http://127.0.0.1:${fake.port}/releases`; env.DECK_UPDATE_FEED = `http://127.0.0.1:${fake.port}/feed/`; } }

const child = spawn(electron, [root, `--selftest=${mode}`], { env, stdio: ['ignore', 'pipe', 'inherit'] });
let out = '';
child.stdout.on('data', (d) => { out += d; process.stdout.write(d); });
child.on('exit', (code) => {
  if (fake) fake.server.close();
  fs.rmSync(dataDir, { recursive: true, force: true });
  process.exit(code ?? 1);
});
