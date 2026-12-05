import fs from 'fs';
import os from 'os';
import path from 'path';
import { randomUUID } from 'crypto';
import { spawn } from 'child_process';
import { resolveSshConnectTarget } from './sshConfig.js';
import {
  getActiveSshControlSocket,
  prepareIdentityForAlias,
  resolveSshBin,
  sshIdentityArgs,
} from './sshSessionIdentity.js';
import { getTailscaleSshProxyArgs } from './tailscale.js';

/**
 * Visual SSH Port Forwarding / Tunnel Manager:
 * - Supports Local (-L), Remote (-R), and Dynamic SOCKS5 (-D) tunnels
 * - Persists saved tunnel presets in ~/.config/dockterm/tunnels.json
 * - Spawns real `ssh -N` processes with ControlMaster reuse, Tailscale routing,
 *   ephemeral 0600 identity files, and ServerAliveInterval keepalives.
 */

const VALID_TYPES = new Set(['local', 'remote', 'dynamic']);
/** @type {Map<string, { proc: import('child_process').ChildProcess, status: string, pid: number|null, startedAt: number, lastError: string|null, cleanup: () => void }>} */
const activeTunnels = new Map();
/** @type {Set<(tunnels: any[]) => void>} */
const listeners = new Set();

export function onTunnelStatusChange(fn) {
  listeners.add(fn);
  return () => listeners.delete(fn);
}

function notify() {
  const snapshot = listTunnels();
  for (const fn of listeners) {
    try {
      fn(snapshot);
    } catch {
      /* ignore */
    }
  }
}

function configDir() {
  if (process.env.DOCKTERM_CONFIG_DIR) {
    return process.env.DOCKTERM_CONFIG_DIR;
  }
  return path.join(os.homedir(), '.config', 'dockterm');
}

export function getTunnelsPath() {
  return path.join(configDir(), 'tunnels.json');
}

function validPort(v) {
  const n = Number(v);
  return Number.isInteger(n) && n >= 1 && n <= 65535 ? n : null;
}

function safeBindHost(v, fallback = '127.0.0.1') {
  const s = String(v || '').trim();
  if (!s) return fallback;
  if (!/^[A-Za-z0-9._:\-[\]]+$/.test(s)) {
    throw new Error(`Invalid host/bind address: ${s}`);
  }
  return s;
}

function normalizeTunnel(raw) {
  if (!raw || typeof raw !== 'object') return null;
  const type = VALID_TYPES.has(String(raw.type || '').toLowerCase())
    ? String(raw.type).toLowerCase()
    : 'local';
  const alias = String(raw.alias || '').trim();
  if (!alias) throw new Error('SSH host alias is required');
  const localPort = validPort(raw.localPort);
  if (!localPort) throw new Error('Local port must be between 1 and 65535');

  const localHost = safeBindHost(raw.localHost, '127.0.0.1');
  let remoteHost = '';
  let remotePort = null;
  if (type !== 'dynamic') {
    remoteHost = safeBindHost(raw.remoteHost, '127.0.0.1');
    remotePort = validPort(raw.remotePort);
    if (!remotePort) throw new Error('Remote port must be between 1 and 65535');
  }

  const defaultName =
    type === 'dynamic'
      ? `${alias} SOCKS5 :${localPort}`
      : type === 'remote'
        ? `${alias} R :${remotePort} → :${localPort}`
        : `${alias} :${localPort} → ${remoteHost}:${remotePort}`;

  return {
    id: String(raw.id || randomUUID()),
    name: String(raw.name || '').trim() || defaultName,
    alias,
    type,
    localHost,
    localPort,
    remoteHost,
    remotePort,
    useTailscale: Boolean(raw.useTailscale),
    openUrl:
      typeof raw.openUrl === 'string' && raw.openUrl.trim()
        ? raw.openUrl.trim()
        : '',
  };
}

function readSavedTunnels() {
  const filePath = getTunnelsPath();
  if (!fs.existsSync(filePath)) return [];
  try {
    const parsed = JSON.parse(fs.readFileSync(filePath, 'utf8'));
    if (!Array.isArray(parsed)) return [];
    const out = [];
    for (const item of parsed) {
      try {
        const clean = normalizeTunnel(item);
        if (clean) out.push(clean);
      } catch {
        /* skip malformed entry */
      }
    }
    return out;
  } catch {
    return [];
  }
}

function writeSavedTunnels(list) {
  const dir = configDir();
  fs.mkdirSync(dir, { recursive: true, mode: 0o700 });
  const filePath = getTunnelsPath();
  const tmp = `${filePath}.${process.pid}.tmp`;
  fs.writeFileSync(tmp, `${JSON.stringify(list, null, 2)}\n`, { mode: 0o600 });
  fs.renameSync(tmp, filePath);
  try {
    fs.chmodSync(filePath, 0o600);
  } catch {
    /* ignore */
  }
  return list;
}

export function buildSshCliPreview(t) {
  const flag =
    t.type === 'dynamic'
      ? `-D ${t.localHost}:${t.localPort}`
      : t.type === 'remote'
        ? `-R ${t.remoteHost}:${t.remotePort}:${t.localHost}:${t.localPort}`
        : `-L ${t.localHost}:${t.localPort}:${t.remoteHost}:${t.remotePort}`;
  return `ssh -N ${flag} ${t.alias}`;
}

function enrichTunnel(t) {
  const run = activeTunnels.get(t.id);
  return {
    ...t,
    cliPreview: buildSshCliPreview(t),
    status: run ? run.status : 'stopped',
    pid: run ? run.pid : null,
    startedAt: run ? run.startedAt : null,
    lastError: run ? run.lastError : null,
  };
}

export function listTunnels() {
  return readSavedTunnels().map(enrichTunnel);
}

export function createTunnel(payload) {
  const next = normalizeTunnel({ ...payload, id: randomUUID() });
  const list = readSavedTunnels();
  list.push(next);
  writeSavedTunnels(list);
  notify();
  return { tunnel: enrichTunnel(next), tunnels: listTunnels() };
}

export function updateTunnel(id, payload) {
  const list = readSavedTunnels();
  const idx = list.findIndex((t) => t.id === id);
  if (idx < 0) throw new Error('Tunnel not found');
  if (activeTunnels.has(id)) {
    stopTunnel(id);
  }
  const next = normalizeTunnel({ ...list[idx], ...payload, id });
  list[idx] = next;
  writeSavedTunnels(list);
  notify();
  return { tunnel: enrichTunnel(next), tunnels: listTunnels() };
}

export function deleteTunnel(id) {
  stopTunnel(id);
  const list = readSavedTunnels();
  const next = list.filter((t) => t.id !== id);
  if (next.length === list.length) throw new Error('Tunnel not found');
  writeSavedTunnels(next);
  notify();
  return { tunnels: listTunnels() };
}

export function startTunnel(id) {
  const list = readSavedTunnels();
  const t = list.find((item) => item.id === id);
  if (!t) throw new Error('Tunnel not found');

  const existing = activeTunnels.get(id);
  if (existing && (existing.status === 'active' || existing.status === 'starting')) {
    return { tunnel: enrichTunnel(t), tunnels: listTunnels() };
  }

  const target = resolveSshConnectTarget(t.alias);
  if (/[\s;|&$`<>\r\n]/.test(target)) {
    throw new Error('Invalid SSH host alias');
  }

  const sshBin = resolveSshBin();
  const controlPath = getActiveSshControlSocket(target, {
    useTailscale: t.useTailscale,
  });

  let prepared = null;
  let transportArgs = [];
  if (controlPath) {
    transportArgs = [
      '-o',
      'ControlMaster=no',
      '-o',
      `ControlPath=${controlPath}`,
    ];
  } else {
    const tsArgs = getTailscaleSshProxyArgs({ useTailscale: t.useTailscale });
    try {
      prepared = prepareIdentityForAlias(target);
    } catch {
      prepared = null;
    }
    transportArgs = [
      '-o',
      'ControlMaster=no',
      '-o',
      'ControlPath=none',
      ...tsArgs,
      ...sshIdentityArgs(prepared?.path),
    ];
  }

  const forwardArgs =
    t.type === 'dynamic'
      ? ['-D', `${t.localHost}:${t.localPort}`]
      : t.type === 'remote'
        ? ['-R', `${t.remoteHost}:${t.remotePort}:${t.localHost}:${t.localPort}`]
        : ['-L', `${t.localHost}:${t.localPort}:${t.remoteHost}:${t.remotePort}`];

  const args = [
    '-N',
    '-o',
    'BatchMode=yes',
    '-o',
    'ExitOnForwardFailure=yes',
    '-o',
    'ServerAliveInterval=30',
    '-o',
    'ServerAliveCountMax=3',
    '-o',
    'ConnectTimeout=15',
    ...transportArgs,
    ...forwardArgs,
    target,
  ];

  const proc = spawn(sshBin, args, {
    stdio: ['ignore', 'pipe', 'pipe'],
    windowsHide: true,
  });

  let stderrBuf = '';
  const state = {
    proc,
    status: 'starting',
    pid: proc.pid || null,
    startedAt: Date.now(),
    lastError: null,
    cleanup: () => {
      try {
        prepared?.cleanup?.();
      } catch {
        /* ignore */
      }
      prepared = null;
    },
  };
  activeTunnels.set(id, state);
  notify();

  // If `ssh -N` stays alive past handshake without exiting with ExitOnForwardFailure, mark active.
  const readyTimer = setTimeout(() => {
    if (activeTunnels.get(id) === state && state.status === 'starting') {
      state.status = 'active';
      notify();
    }
  }, 1200);

  proc.stderr?.on('data', (chunk) => {
    stderrBuf = `${stderrBuf}${String(chunk || '')}`.slice(-1000);
  });

  proc.on('error', (err) => {
    clearTimeout(readyTimer);
    state.cleanup();
    if (activeTunnels.get(id) === state) {
      state.status = 'error';
      state.pid = null;
      state.lastError = err instanceof Error ? err.message : String(err);
      notify();
    }
  });

  proc.on('exit', (code, signal) => {
    clearTimeout(readyTimer);
    state.cleanup();
    if (activeTunnels.get(id) !== state) return;
    if (state.status === 'stopping') {
      activeTunnels.delete(id);
    } else if (code && code !== 0) {
      const cleaned = stderrBuf
        .split(/\r?\n/)
        .map((l) => l.trim())
        .filter(Boolean)
        .slice(-2)
        .join(' · ');
      state.status = 'error';
      state.pid = null;
      state.lastError = cleaned || `SSH tunnel exited with code ${code}`;
    } else if (signal) {
      activeTunnels.delete(id);
    } else {
      activeTunnels.delete(id);
    }
    notify();
  });

  return { tunnel: enrichTunnel(t), tunnels: listTunnels() };
}

export function stopTunnel(id) {
  const state = activeTunnels.get(id);
  if (!state) return { ok: true, tunnels: listTunnels() };
  state.status = 'stopping';
  try {
    state.proc?.kill('SIGTERM');
  } catch {
    /* ignore */
  }
  state.cleanup();
  activeTunnels.delete(id);
  notify();
  return { ok: true, tunnels: listTunnels() };
}

export function stopAllTunnels() {
  for (const id of [...activeTunnels.keys()]) {
    stopTunnel(id);
  }
}
