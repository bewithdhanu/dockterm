#!/usr/bin/env node
/**
 * Cross-platform Node launcher for dev scripts.
 * Uses the active Node when it satisfies engines (>=20 <25), otherwise falls
 * back to bundled runtime/node or Homebrew node@22 if available.
 */
import fs from 'fs';
import path from 'path';
import { spawn } from 'child_process';
import { fileURLToPath } from 'url';

const __dirname = path.dirname(fileURLToPath(import.meta.url));
const root = path.resolve(__dirname, '..');

function majorVersion(v) {
  const m = String(v || '').match(/^v?(\d+)/);
  return m ? Number(m[1]) : 0;
}

function pickNodeBin() {
  const major = majorVersion(process.version);
  if (major >= 20 && major < 25) {
    return process.execPath;
  }
  const bundled = path.join(
    root,
    'runtime',
    process.platform === 'win32' ? 'node.exe' : 'node'
  );
  const candidates = [
    process.env.DOCKTERM_NODE,
    '/opt/homebrew/opt/node@22/bin/node',
    '/usr/local/opt/node@22/bin/node',
    bundled,
  ].filter(Boolean);

  for (const candidate of candidates) {
    if (fs.existsSync(candidate)) return candidate;
  }
  return process.execPath;
}

const args = process.argv.slice(2);
const env = { ...process.env };
while (args.length && /^[A-Za-z_][A-Za-z0-9_]*=/.test(args[0])) {
  const eq = args[0].indexOf('=');
  env[args[0].slice(0, eq)] = args[0].slice(eq + 1);
  args.shift();
}

const nodeBin = pickNodeBin();
const binDir = path.dirname(nodeBin);
env.PATH = [binDir, env.PATH || ''].filter(Boolean).join(path.delimiter);

const child = spawn(nodeBin, args, {
  stdio: 'inherit',
  env,
});

child.on('exit', (code, signal) => {
  if (signal) process.kill(process.pid, signal);
  process.exit(code ?? 0);
});
