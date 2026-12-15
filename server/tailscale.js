import fs from 'fs';
import net from 'net';
import os from 'os';
import path from 'path';
import { execFile, execFileSync, spawn } from 'child_process';
import { promisify } from 'util';
import { fileURLToPath } from 'url';

const execFileAsync = promisify(execFile);
const __dirname = path.dirname(fileURLToPath(import.meta.url));
const SOCKS_PROXY_SCRIPT = path.join(__dirname, 'socks5Proxy.js');

/**
 * App-isolated Tailscale userspace daemon controller for DockTerm.
 *
 * Runs `tailscaled --tun=userspace-networking` with its own state directory,
 * socket, and localhost SOCKS5/HTTP proxies so ONLY DockTerm traffic uses
 * Tailscale and its exit node — without touching system VPN/TUN routes or
 * interfering with any system-wide Tailscale installation.
 */

const LOGIN_URL_RE = /https:\/\/login\.tailscale\.com\/\S+/;

/** @type {import('child_process').ChildProcess | null} */
let daemonProc = null;
/** @type {import('child_process').ChildProcess | null} */
let upProc = null;
/** @type {Promise<void> | null} */
let startPromise = null;

let socksPort = 0;
let httpPort = 0;
let socketPath = '';
let lastBackendState = 'Stopped';
let lastAuthUrl = null;
let lastError = null;
let daemonLogs = [];
/** @type {Set<() => void>} */
const changeListeners = new Set();

export function onTailscaleStateChange(fn) {
  changeListeners.add(fn);
  return () => changeListeners.delete(fn);
}

function notifyStateChange() {
  for (const fn of changeListeners) {
    try {
      fn();
    } catch {
      /* ignore */
    }
  }
}

function stateDir() {
  if (process.env.DOCKTERM_TAILSCALE_DIR) {
    return process.env.DOCKTERM_TAILSCALE_DIR;
  }
  return path.join(os.homedir(), '.config', 'dockterm', 'tailscale');
}

function settingsPath() {
  return path.join(stateDir(), 'settings.json');
}

function readSettings() {
  try {
    const p = settingsPath();
    if (!fs.existsSync(p)) return { enabled: false, exitNode: null };
    const parsed = JSON.parse(fs.readFileSync(p, 'utf8'));
    return {
      enabled: Boolean(parsed?.enabled),
      exitNode:
        typeof parsed?.exitNode === 'string' && parsed.exitNode.trim()
          ? parsed.exitNode.trim()
          : null,
    };
  } catch {
    return { enabled: false, exitNode: null };
  }
}

let settings = readSettings();

function writeSettings(next) {
  settings = {
    enabled: Boolean(next.enabled),
    exitNode:
      typeof next.exitNode === 'string' && next.exitNode.trim()
        ? next.exitNode.trim()
        : null,
  };
  try {
    const dir = stateDir();
    fs.mkdirSync(dir, { recursive: true, mode: 0o700 });
    const p = settingsPath();
    const tmp = `${p}.${process.pid}.tmp`;
    fs.writeFileSync(tmp, JSON.stringify(settings, null, 2), { mode: 0o600 });
    fs.renameSync(tmp, p);
    try {
      fs.chmodSync(p, 0o600);
    } catch {
      /* Windows */
    }
  } catch (err) {
    console.warn('Could not persist Tailscale settings:', err?.message || err);
  }
}

function appRoot() {
  return process.env.DOCKTERM_ROOT || path.resolve(__dirname, '..');
}

function resolveBinary(envVar, name, extraCandidates = []) {
  const override = process.env[envVar];
  if (override && fs.existsSync(override)) return override;

  const ext = process.platform === 'win32' ? '.exe' : '';
  const bundled = path.join(appRoot(), 'runtime', `${name}${ext}`);
  const candidates = [
    bundled,
    `/opt/homebrew/bin/${name}`,
    `/usr/local/bin/${name}`,
    `/usr/bin/${name}`,
    `/usr/sbin/${name}`,
    ...extraCandidates,
  ];

  for (const c of candidates) {
    try {
      if (c && fs.existsSync(c)) return c;
    } catch {
      /* ignore */
    }
  }

  try {
    const finder = process.platform === 'win32' ? 'where' : 'which';
    const found = execFileSync(finder, [name], {
      encoding: 'utf8',
      stdio: ['ignore', 'pipe', 'ignore'],
    })
      .trim()
      .split(/\r?\n/)[0];
    if (found && fs.existsSync(found)) return found;
  } catch {
    /* ignore */
  }

  return null;
}

export function findTailscaleBinaries() {
  const tailscaled = resolveBinary('DOCKTERM_TAILSCALED', 'tailscaled', [
    'C:\\Program Files\\Tailscale\\tailscaled.exe',
  ]);
  const tailscale = resolveBinary('DOCKTERM_TAILSCALE', 'tailscale', [
    '/Applications/Tailscale.app/Contents/MacOS/Tailscale',
    'C:\\Program Files\\Tailscale\\tailscale.exe',
  ]);
  return {
    tailscaled,
    tailscale,
    available: Boolean(tailscaled && tailscale),
  };
}

function makeSocketPath() {
  if (process.platform === 'win32') {
    return `\\\\.\\pipe\\dockterm-tailscaled-${process.pid}`;
  }
  const uid = typeof process.getuid === 'function' ? process.getuid() : 'u';
  // Keep AF_UNIX path short (<104 chars on macOS).
  return path.join(os.tmpdir(), `dockterm-ts-${uid}-${process.pid}.sock`);
}

function allocateLoopbackPort() {
  return new Promise((resolve, reject) => {
    const srv = net.createServer();
    srv.unref();
    srv.on('error', reject);
    srv.listen(0, '127.0.0.1', () => {
      const addr = srv.address();
      const port = typeof addr === 'object' && addr ? addr.port : 0;
      srv.close(() => {
        if (port > 0) resolve(port);
        else reject(new Error('Could not allocate localhost port'));
      });
    });
  });
}

function sleep(ms) {
  return new Promise((resolve) => setTimeout(resolve, ms));
}

function docktermHostname() {
  const raw = (os.hostname() || 'desktop')
    .replace(/\.local$/i, '')
    .replace(/[^a-zA-Z0-9-]+/g, '-')
    .replace(/^-+|-+$/g, '')
    .toLowerCase()
    .slice(0, 32);
  return `dockterm-${raw || 'desktop'}`;
}

function pushLog(chunk) {
  const text = String(chunk || '');
  const m = text.match(LOGIN_URL_RE);
  if (m?.[0]) lastAuthUrl = m[0];
  daemonLogs.push(text);
  if (daemonLogs.length > 40) daemonLogs.shift();
}

function isDaemonRunning() {
  return Boolean(daemonProc && !daemonProc.killed && daemonProc.exitCode === null);
}

async function runCli(args, { timeout = 15000 } = {}) {
  const { tailscale } = findTailscaleBinaries();
  if (!tailscale) {
    throw new Error(
      'Tailscale CLI not found. Install Tailscale (e.g. brew install tailscale).'
    );
  }
  if (!socketPath) {
    throw new Error('DockTerm Tailscale daemon is not running');
  }
  const fullArgs = [`--socket=${socketPath}`, ...args];
  const { stdout, stderr } = await execFileAsync(tailscale, fullArgs, {
    timeout,
    maxBuffer: 4 * 1024 * 1024,
    env: process.env,
    encoding: 'utf8',
    windowsHide: true,
  });
  return { stdout: String(stdout || ''), stderr: String(stderr || '') };
}

async function fetchRawStatus() {
  if (!isDaemonRunning() || !socketPath) return null;
  try {
    const { stdout } = await runCli(['status', '--json'], { timeout: 6000 });
    const parsed = JSON.parse(stdout);
    if (parsed && typeof parsed === 'object') {
      if (parsed.BackendState) {
        const prev = lastBackendState;
        lastBackendState = String(parsed.BackendState);
        if (prev !== lastBackendState) notifyStateChange();
      }
      if (parsed.AuthURL) {
        lastAuthUrl = String(parsed.AuthURL);
      } else if (parsed.BackendState === 'Running') {
        lastAuthUrl = null;
      }
      return parsed;
    }
  } catch {
    /* daemon still booting or stopped */
  }
  return null;
}

function cleanupSocketFile() {
  if (!socketPath || process.platform === 'win32') return;
  try {
    if (fs.existsSync(socketPath)) fs.unlinkSync(socketPath);
  } catch {
    /* ignore */
  }
}

function killUpProc() {
  if (!upProc) return;
  try {
    if (!upProc.killed && upProc.exitCode === null) {
      upProc.kill('SIGTERM');
    }
  } catch {
    /* ignore */
  }
  upProc = null;
}

export async function startDaemon() {
  if (isDaemonRunning()) return;
  if (startPromise) return startPromise;

  startPromise = (async () => {
    const bins = findTailscaleBinaries();
    if (!bins.available || !bins.tailscaled) {
      throw new Error(
        'tailscaled binary not found. Install it (macOS: `brew install tailscale`, Linux/Windows: install Tailscale CLI).'
      );
    }

    const dir = stateDir();
    fs.mkdirSync(dir, { recursive: true, mode: 0o700 });

    socketPath = makeSocketPath();
    cleanupSocketFile();

    socksPort = await allocateLoopbackPort();
    httpPort = await allocateLoopbackPort();
    daemonLogs = [];
    lastError = null;
    lastBackendState = 'Starting';

    const args = [
      '--tun=userspace-networking',
      `--statedir=${dir}`,
      `--socket=${socketPath}`,
      '--port=0',
      `--socks5-server=127.0.0.1:${socksPort}`,
      `--outbound-http-proxy-listen=127.0.0.1:${httpPort}`,
      '--no-logs-no-support',
    ];

    const proc = spawn(bins.tailscaled, args, {
      stdio: ['ignore', 'pipe', 'pipe'],
      env: process.env,
      windowsHide: true,
    });
    daemonProc = proc;

    proc.stdout?.on('data', pushLog);
    proc.stderr?.on('data', pushLog);
    proc.on('error', (err) => {
      lastError = err?.message || String(err);
    });
    proc.on('exit', (code, signal) => {
      if (daemonProc === proc) {
        daemonProc = null;
        socksPort = 0;
        httpPort = 0;
        lastBackendState = 'Stopped';
        killUpProc();
        cleanupSocketFile();
        if (code && code !== 0 && !signal) {
          const tail = daemonLogs.join('').trim().split('\n').pop();
          lastError = tail || `tailscaled exited with code ${code}`;
        }
        notifyStateChange();
      }
    });

    const deadline = Date.now() + 15000;
    while (Date.now() < deadline) {
      if (!isDaemonRunning()) {
        const tail = daemonLogs.join('').trim().split('\n').slice(-4).join(' | ');
        throw new Error(tail || lastError || 'tailscaled exited before becoming ready');
      }
      const st = await fetchRawStatus();
      if (st) return;
      await sleep(250);
    }

    await stopDaemon();
    throw new Error('Timed out waiting for DockTerm tailscaled socket');
  })().finally(() => {
    startPromise = null;
  });

  return startPromise;
}

export async function stopDaemon() {
  killUpProc();
  const proc = daemonProc;
  if (!proc) {
    cleanupSocketFile();
    socksPort = 0;
    httpPort = 0;
    lastBackendState = 'Stopped';
    lastAuthUrl = null;
    return;
  }

  try {
    await runCli(['down'], { timeout: 4000 });
  } catch {
    /* ignore */
  }

  await new Promise((resolve) => {
    let done = false;
    const finish = () => {
      if (done) return;
      done = true;
      clearTimeout(timer);
      resolve();
    };
    const timer = setTimeout(() => {
      try {
        proc.kill('SIGKILL');
      } catch {
        /* ignore */
      }
      finish();
    }, 3000);

    proc.once('exit', finish);
    try {
      proc.kill('SIGTERM');
    } catch {
      finish();
    }
  });

  if (daemonProc === proc) daemonProc = null;
  socksPort = 0;
  httpPort = 0;
  lastBackendState = 'Stopped';
  lastAuthUrl = null;
  cleanupSocketFile();
  notifyStateChange();
}

export function stopTailscaleSync() {
  killUpProc();
  if (daemonProc && !daemonProc.killed) {
    try {
      daemonProc.kill('SIGTERM');
    } catch {
      /* ignore */
    }
  }
  daemonProc = null;
  cleanupSocketFile();
}

function launchUpInBackground({ authKey, exitNode } = {}) {
  const { tailscale } = findTailscaleBinaries();
  if (!tailscale || !socketPath) {
    throw new Error('Tailscale is not ready');
  }

  killUpProc();

  const args = [
    `--socket=${socketPath}`,
    'up',
    `--hostname=${docktermHostname()}`,
    '--accept-dns=true',
    '--accept-routes=true',
  ];
  const key = typeof authKey === 'string' ? authKey.trim() : '';
  if (key) {
    args.push(`--auth-key=${key}`);
  }
  const chosenExit =
    exitNode !== undefined ? exitNode : settings.exitNode;
  if (chosenExit) {
    args.push(`--exit-node=${chosenExit}`);
    args.push('--exit-node-allow-lan-access=true');
  }

  const child = spawn(tailscale, args, {
    stdio: ['ignore', 'pipe', 'pipe'],
    env: process.env,
    windowsHide: true,
  });
  upProc = child;

  let stderrBuf = '';
  const onChunk = (buf) => {
    const s = String(buf || '');
    stderrBuf += s;
    const m = s.match(LOGIN_URL_RE);
    if (m?.[0]) lastAuthUrl = m[0];
  };
  child.stdout?.on('data', onChunk);
  child.stderr?.on('data', onChunk);
  child.on('exit', (code) => {
    if (upProc === child) upProc = null;
    if (code === 0) {
      lastError = null;
      lastAuthUrl = null;
      void fetchRawStatus();
    } else if (stderrBuf.trim()) {
      const lines = stderrBuf
        .trim()
        .split(/\r?\n/)
        .filter((l) => !LOGIN_URL_RE.test(l) && !/To authenticate/i.test(l));
      if (lines.length) {
        lastError = lines[lines.length - 1];
      }
    }
    notifyStateChange();
  });

  return child;
}

export async function connectTailscale({ authKey, exitNode } = {}) {
  lastError = null;
  const nextExit =
    exitNode !== undefined
      ? typeof exitNode === 'string' && exitNode.trim()
        ? exitNode.trim()
        : null
      : settings.exitNode;

  writeSettings({ enabled: true, exitNode: nextExit });

  await startDaemon();

  const current = await fetchRawStatus();
  if (current?.BackendState === 'Running' && !authKey) {
    if (nextExit) {
      await applyExitNodeCli(nextExit, { retryNetmap: true });
    }
    notifyStateChange();
    return getTailscaleStatus();
  }

  const child = launchUpInBackground({ authKey, exitNode: nextExit });

  // Wait briefly for either instant Running (saved creds / auth key) or AuthURL.
  const waitMs = authKey ? 15000 : 4500;
  const deadline = Date.now() + waitMs;
  while (Date.now() < deadline) {
    const st = await fetchRawStatus();
    if (st?.BackendState === 'Running') {
      break;
    }
    if (!authKey && (st?.AuthURL || lastAuthUrl)) {
      break;
    }
    if (child.exitCode !== null) {
      break;
    }
    await sleep(300);
  }

  notifyStateChange();
  return getTailscaleStatus();
}

export async function disconnectTailscale() {
  lastError = null;
  writeSettings({ enabled: false, exitNode: settings.exitNode });
  await stopDaemon();
  notifyStateChange();
  return getTailscaleStatus();
}

export async function logoutTailscale() {
  lastError = null;
  writeSettings({ enabled: false, exitNode: null });
  if (isDaemonRunning()) {
    try {
      await runCli(['logout'], { timeout: 8000 });
    } catch {
      /* ignore */
    }
  }
  await stopDaemon();
  notifyStateChange();
  return getTailscaleStatus();
}

export async function toggleTailscale(enabled) {
  if (enabled) {
    return connectTailscale();
  }
  return disconnectTailscale();
}

async function applyExitNodeCli(exitNode, { retryNetmap = false } = {}) {
  const val = typeof exitNode === 'string' ? exitNode.trim() : '';
  if (!val) {
    await runCli(['set', '--exit-node='], { timeout: 10000 });
    return;
  }
  if (/[\s;|&$`<>]/.test(val)) {
    throw new Error('Invalid exit node identifier');
  }
  const attempts = retryNetmap ? 10 : 1;
  let lastErr = null;
  for (let i = 0; i < attempts; i += 1) {
    try {
      await runCli(
        ['set', `--exit-node=${val}`, '--exit-node-allow-lan-access=true'],
        { timeout: 10000 }
      );
      return;
    } catch (err) {
      lastErr = err;
      const msg = String(err?.stderr || err?.message || err || '');
      if (retryNetmap && /no node found in netmap/i.test(msg) && i < attempts - 1) {
        await sleep(800);
        continue;
      }
      throw err;
    }
  }
  throw lastErr;
}

export async function setTailscaleExitNode(exitNode) {
  lastError = null;
  const val = typeof exitNode === 'string' && exitNode.trim() ? exitNode.trim() : null;
  writeSettings({ enabled: settings.enabled, exitNode: val });

  if (isDaemonRunning()) {
    const st = await fetchRawStatus();
    if (st?.BackendState === 'Running') {
      await applyExitNodeCli(val);
    }
  }

  notifyStateChange();
  return getTailscaleStatus();
}

function formatLocation(loc) {
  if (!loc || typeof loc !== 'object') return '';
  return [loc.City, loc.Country].filter(Boolean).join(', ');
}

export async function getTailscaleStatus() {
  const bins = findTailscaleBinaries();
  const running = isDaemonRunning();
  const raw = running ? await fetchRawStatus() : null;

  const backendState = running
    ? String(raw?.BackendState || lastBackendState || 'Starting')
    : 'Stopped';

  const self = raw?.Self
    ? {
        id: raw.Self.ID || '',
        hostName: raw.Self.HostName || '',
        dnsName: String(raw.Self.DNSName || '').replace(/\.$/, ''),
        tailscaleIPs: Array.isArray(raw.Self.TailscaleIPs)
          ? raw.Self.TailscaleIPs
          : [],
        online: Boolean(raw.Self.Online),
      }
    : null;

  const exitNodes = [];
  let activeExitNode = null;
  const activeExitId = raw?.ExitNodeStatus?.ID || null;

  if (raw?.Peer && typeof raw.Peer === 'object') {
    for (const peer of Object.values(raw.Peer)) {
      if (!peer || typeof peer !== 'object') continue;
      if (!peer.ExitNodeOption && !peer.ExitNode) continue;
      const ip = Array.isArray(peer.TailscaleIPs) ? peer.TailscaleIPs[0] || '' : '';
      const active = Boolean(peer.ExitNode || (activeExitId && peer.ID === activeExitId));
      const node = {
        id: peer.ID || ip || peer.HostName,
        hostName: peer.HostName || ip || 'exit-node',
        dnsName: String(peer.DNSName || '').replace(/\.$/, ''),
        ip,
        online: Boolean(peer.Online),
        active,
        os: peer.OS || '',
        location: formatLocation(peer.Location),
        countryCode: peer.Location?.CountryCode || '',
      };
      exitNodes.push(node);
      if (active) activeExitNode = node;
    }
  }

  exitNodes.sort((a, b) => {
    if (a.active !== b.active) return a.active ? -1 : 1;
    if (a.online !== b.online) return a.online ? -1 : 1;
    return a.hostName.localeCompare(b.hostName, undefined, { sensitivity: 'base' });
  });

  // Keep persisted exitNode synced when an exit node is active on the daemon.
  const selectedExitNode = activeExitNode?.ip || settings.exitNode || null;
  const routingActive = isTailscaleRoutingActive();

  return {
    available: bins.available,
    tailscaledPath: bins.tailscaled,
    tailscalePath: bins.tailscale,
    enabled: settings.enabled,
    running,
    routingActive,
    backendState,
    authUrl: backendState === 'Running' ? null : raw?.AuthURL || lastAuthUrl || null,
    self,
    tailnet: raw?.CurrentTailnet?.Name || null,
    selectedExitNode,
    activeExitNode,
    exitNodes,
    socksPort: routingActive ? socksPort : 0,
    httpPort: routingActive ? httpPort : 0,
    error: lastError,
  };
}

/**
 * True when the global app-level Tailscale toggle is ON and the isolated
 * userspace daemon is connected with an active SOCKS5 proxy.
 */
export function isTailscaleRoutingActive() {
  return Boolean(
    settings.enabled &&
      isDaemonRunning() &&
      lastBackendState === 'Running' &&
      socksPort > 0
  );
}

export function getTailscaleSocksUrl({ useTailscale = false } = {}) {
  if (!useTailscale) return null;
  if (!isTailscaleRoutingActive()) return null;
  return `socks5h://127.0.0.1:${socksPort}`;
}

export function getTailscaleHttpProxyUrl({ useTailscale = false } = {}) {
  if (!useTailscale) return null;
  if (!isTailscaleRoutingActive() || httpPort <= 0) return null;
  return `http://127.0.0.1:${httpPort}`;
}

function quoteForProxyCommand(value) {
  const s = String(value || '');
  if (process.platform === 'win32') {
    return `"${s.replace(/"/g, '\\"')}"`;
  }
  return `'${s.replace(/'/g, `'\\''`)}'`;
}

/**
 * OpenSSH argv fragment to route a specific session through DockTerm's isolated
 * Tailscale SOCKS5 proxy when that session was launched with Tailscale enabled.
 */
export function getTailscaleSshProxyArgs({ useTailscale = false } = {}) {
  if (!useTailscale) return [];
  if (!isTailscaleRoutingActive()) {
    throw new Error(
      'Tailscale is not connected. Turn on and sign in to Tailscale in Settings → Tailscale first.'
    );
  }
  // Ensure OpenSSH invokes Electron's embedded Node in headless Node mode.
  const baseCmd = `${quoteForProxyCommand(process.execPath)} ${quoteForProxyCommand(
    SOCKS_PROXY_SCRIPT
  )} ${socksPort} %h %p`;
  const cmd =
    process.platform === 'win32'
      ? `cmd /c "set ELECTRON_RUN_AS_NODE=1&& ${baseCmd}"`
      : `env ELECTRON_RUN_AS_NODE=1 ${baseCmd}`;
  return ['-o', `ProxyCommand=${cmd}`];
}

/**
 * Proxy environment variables for a local terminal PTY launched with Tailscale.
 */
export function getTailscalePtyEnv({ useTailscale = false } = {}) {
  if (!useTailscale) return {};
  if (!isTailscaleRoutingActive()) {
    throw new Error(
      'Tailscale is not connected. Turn on and sign in to Tailscale in the top bar first.'
    );
  }
  const socks = `socks5h://127.0.0.1:${socksPort}`;
  const http = httpPort > 0 ? `http://127.0.0.1:${httpPort}` : socks;
  const noProxy = '127.0.0.1,localhost,::1';
  return {
    ALL_PROXY: socks,
    all_proxy: socks,
    HTTP_PROXY: http,
    http_proxy: http,
    HTTPS_PROXY: http,
    https_proxy: http,
    NO_PROXY: noProxy,
    no_proxy: noProxy,
    DOCKTERM_TAILSCALE: '1',
  };
}

/**
 * Restore Tailscale daemon on server boot if the user previously left the
 * global toggle enabled. Runs non-blockingly so server startup never stalls.
 */
export function initTailscaleOnStartup() {
  settings = readSettings();
  if (!settings.enabled) return;
  const bins = findTailscaleBinaries();
  if (!bins.available) return;
  void connectTailscale().catch((err) => {
    lastError = err instanceof Error ? err.message : String(err);
    console.warn('Tailscale auto-connect failed:', lastError);
  });
}
