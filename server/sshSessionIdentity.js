import fs from 'fs';
import os from 'os';
import path from 'path';
import { spawn } from 'child_process';
import { randomBytes } from 'crypto';
import { fileURLToPath } from 'url';
import { findSshHost, resolveSshConnectTarget } from './sshConfig.js';
import { getTailscaleSshProxyArgs } from './tailscale.js';

/**
 * Connect-time identity: config still stores IdentityFile path, but the live
 * ssh command uses a 0600 temp copy of the key contents so OpenSSH won't
 * reject world-readable / weird-FS PEMs.
 */

function identityCacheDir() {
  return path.join(os.tmpdir(), 'dockterm-ssh-ids');
}

function ensureCacheDir() {
  const dir = identityCacheDir();
  fs.mkdirSync(dir, { recursive: true, mode: 0o700 });
  try {
    fs.chmodSync(dir, 0o700);
  } catch {
    /* Windows / some FS ignore mode */
  }
  return dir;
}

/**
 * @param {string} alias
 * @returns {string | null} absolute IdentityFile path from ~/.ssh/config
 */
export function identityFileForAlias(alias) {
  const host = findSshHost(alias);
  if (host?.auth === 'password') return null;
  const p = host?.identityFile ? String(host.identityFile).trim() : '';
  return p || null;
}

/** Host is saved as password auth (no key / no agent). */
export function hostUsesPassword(alias) {
  return findSshHost(alias)?.auth === 'password';
}

/**
 * Read key bytes from the configured path and materialize a private temp file.
 * @param {string} sourcePath
 * @returns {{ path: string, cleanup: () => void }}
 */
export function materializeIdentityFile(sourcePath) {
  const src = String(sourcePath || '').trim();
  if (!src) throw new Error('Identity file path is empty');
  if (!fs.existsSync(src)) {
    throw new Error(`Identity file not found: ${src}`);
  }

  let st;
  try {
    st = fs.statSync(src);
  } catch (err) {
    throw new Error(
      `Cannot stat identity file: ${err instanceof Error ? err.message : err}`
    );
  }
  if (!st.isFile()) {
    throw new Error(`Identity path is not a file: ${src}`);
  }

  let contents;
  try {
    contents = fs.readFileSync(src);
  } catch (err) {
    throw new Error(
      `Cannot read identity file: ${err instanceof Error ? err.message : err}`
    );
  }
  if (!contents || !contents.length) {
    throw new Error(`Identity file is empty: ${src}`);
  }

  const dir = ensureCacheDir();
  const dest = path.join(
    dir,
    `id-${process.pid}-${randomBytes(8).toString('hex')}`
  );

  // ponytail: write+chmod; on Windows ACL is best-effort via mode flags.
  const fd = fs.openSync(dest, 'w', 0o600);
  try {
    fs.writeSync(fd, contents);
  } finally {
    fs.closeSync(fd);
  }
  try {
    fs.chmodSync(dest, 0o600);
  } catch {
    /* ignore */
  }

  let cleaned = false;
  const cleanup = () => {
    if (cleaned) return;
    cleaned = true;
    try {
      fs.unlinkSync(dest);
    } catch {
      /* ignore */
    }
  };

  return { path: dest, cleanup };
}

/**
 * @param {string} alias
 * @returns {{ path: string, cleanup: () => void } | null}
 */
export function prepareIdentityForAlias(alias) {
  const source = identityFileForAlias(alias);
  if (!source) return null;
  return materializeIdentityFile(source);
}

/**
 * OpenSSH argv fragment: ignore config IdentityFile (bad perms), use temp key.
 * @param {string} identityPath
 * @returns {string[]}
 */
export function sshIdentityArgs(identityPath) {
  const p = String(identityPath || '').trim();
  if (!p) return [];
  // IdentityFile=none clears config keys (OpenSSH 7.3+); -i supplies ours.
  return [
    '-o',
    'IdentityFile=none',
    '-i',
    p,
    '-o',
    'IdentitiesOnly=yes',
  ];
}

/**
 * Resolve the local OpenSSH client binary path.
 */
export function resolveSshBin() {
  if (os.platform() === 'win32') return 'ssh';
  return fs.existsSync('/usr/bin/ssh') ? '/usr/bin/ssh' : 'ssh';
}

/**
 * Prepare a BatchMode SSH invocation for `alias`, materializing its IdentityFile
 * into a 0600 temp file when needed and always cleaning up afterwards.
 * @template T
 * @param {string} alias
 * @param {(ctx: { target: string, sshBin: string, identityArgs: string[] }) => Promise<T>} fn
 * @returns {Promise<T>}
 */
/**
 * Active OpenSSH ControlMaster sockets keyed by `${target}::${useTailscale ? 1 : 0}`.
 * Allows background probes (Stats, Procs, Ports, pkill, Files, OS detect) to multiplex
 * over an already-authenticated interactive SSH session — including password-auth,
 * 2FA, and passphrase-protected key hosts — with zero re-authentication.
 *
 * @type {Map<string, Set<string>>}
 */
const activeControlSockets = new Map();

function controlSocketKey(target, useTailscale) {
  return `${String(target || '').trim()}::${useTailscale ? '1' : '0'}`;
}

function controlSocketDir() {
  // Keep path short for macOS 104-byte Unix domain socket path limit.
  const uid = typeof process.getuid === 'function' ? process.getuid() : 'u';
  const dir = path.join('/tmp', `dt-cm-${uid}`);
  fs.mkdirSync(dir, { recursive: true, mode: 0o700 });
  try {
    fs.chmodSync(dir, 0o700);
  } catch {
    /* ignore */
  }
  if (typeof process.getuid === 'function') {
    const st = fs.lstatSync(dir);
    if (!st.isDirectory() || st.isSymbolicLink() || st.uid !== process.getuid()) {
      throw new Error('Unsafe ControlMaster directory');
    }
  }
  return dir;
}

/**
 * Allocate and register a per-session ControlMaster Unix socket (POSIX only).
 * Returns `{ args, path, cleanup }` to pass into interactive `ssh` PTY spawn.
 */
export function prepareSshControlMaster(alias, { useTailscale = false } = {}) {
  if (process.platform === 'win32') {
    return { args: [], path: null, cleanup: () => {} };
  }
  const target = resolveSshConnectTarget(alias);
  let sockPath;
  try {
    const dir = controlSocketDir();
    sockPath = path.join(dir, `${process.pid}-${randomBytes(6).toString('hex')}.sock`);
  } catch {
    return { args: [], path: null, cleanup: () => {} };
  }

  const key = controlSocketKey(target, useTailscale);
  let set = activeControlSockets.get(key);
  if (!set) {
    set = new Set();
    activeControlSockets.set(key, set);
  }
  set.add(sockPath);

  let cleaned = false;
  const cleanup = () => {
    if (cleaned) return;
    cleaned = true;
    const cur = activeControlSockets.get(key);
    if (cur) {
      cur.delete(sockPath);
      if (cur.size === 0) activeControlSockets.delete(key);
    }
    try {
      if (fs.existsSync(sockPath)) fs.unlinkSync(sockPath);
    } catch {
      /* ignore */
    }
  };

  return {
    path: sockPath,
    args: [
      '-o',
      'ControlMaster=auto',
      '-o',
      `ControlPath=${sockPath}`,
      '-o',
      'ControlPersist=no',
    ],
    cleanup,
  };
}

/**
 * Find an existing live ControlMaster socket on disk for `(alias, useTailscale)`.
 */
export function getActiveSshControlSocket(alias, { useTailscale = false } = {}) {
  if (process.platform === 'win32') return null;
  let target;
  try {
    target = resolveSshConnectTarget(alias);
  } catch {
    return null;
  }
  const candidates = [
    activeControlSockets.get(controlSocketKey(target, useTailscale)),
    // If route flag wasn't specified or differs, fall back only if same target has a live socket
    ...(useTailscale ? [] : [activeControlSockets.get(controlSocketKey(target, true))]),
  ];
  for (const set of candidates) {
    if (!set) continue;
    // Prefer most recently opened session socket
    const list = [...set].reverse();
    for (const sockPath of list) {
      try {
        if (fs.existsSync(sockPath)) return sockPath;
      } catch {
        /* ignore */
      }
    }
  }
  return null;
}

/**
 * Async execFile with real stdin piping (Node's child_process.execFile ignores `input`).
 * Rejects with an Error carrying `.code`, `.stdout`, `.stderr` on non-zero exit or timeout.
 */
export function execFileWithInput(
  bin,
  args = [],
  { input = '', timeout = 15000, maxBuffer = 2 * 1024 * 1024, env = null } = {}
) {
  return new Promise((resolve, reject) => {
    const childEnv = { ...(env || process.env) };
    delete childEnv.ELECTRON_RUN_AS_NODE;

    const child = spawn(bin, args, {
      stdio: ['pipe', 'pipe', 'pipe'],
      env: childEnv,
      windowsHide: true,
    });

    let stdout = '';
    let stderr = '';
    let settled = false;
    let timedOut = false;

    const finish = (err, out) => {
      if (settled) return;
      settled = true;
      if (timer) clearTimeout(timer);
      if (err) reject(err);
      else resolve(out);
    };

    const timer =
      timeout > 0
        ? setTimeout(() => {
            timedOut = true;
            try {
              child.kill('SIGTERM');
            } catch {
              /* ignore */
            }
            setTimeout(() => {
              try {
                if (child.exitCode === null) child.kill('SIGKILL');
              } catch {
                /* ignore */
              }
            }, 1500);
          }, timeout)
        : null;

    child.stdout?.on('data', (chunk) => {
      if (stdout.length < maxBuffer) {
        stdout += String(chunk);
      }
    });
    child.stderr?.on('data', (chunk) => {
      if (stderr.length < maxBuffer) {
        stderr += String(chunk);
      }
    });
    child.stdin?.on('error', () => {
      /* ignore EPIPE if remote exits early */
    });
    child.on('error', (err) => {
      err.stdout = stdout;
      err.stderr = stderr;
      finish(err);
    });
    child.on('close', (code, signal) => {
      if (timedOut) {
        const err = new Error(`Command timed out after ${Math.round(timeout / 1000)}s`);
        err.code = code ?? 124;
        err.signal = signal;
        err.stdout = stdout;
        err.stderr = stderr;
        finish(err);
        return;
      }
      if (code !== 0) {
        const cleanErrLines = stderr
          .split(/\r?\n/)
          .map((l) => l.trim())
          .filter((l) => l && !/^Warning: Permanently added /i.test(l));
        const err = new Error(
          cleanErrLines.slice(-2).join(' · ') ||
            stderr.trim() ||
            `Process exited with code ${code ?? 'unknown'}`
        );
        err.code = code ?? 1;
        err.signal = signal;
        err.stdout = stdout;
        err.stderr = stderr;
        finish(err);
        return;
      }
      finish(null, { stdout, stderr });
    });

    if (input != null && input !== '') {
      child.stdin?.end(String(input));
    } else {
      child.stdin?.end();
    }
  });
}

export async function withSshBatchSession(
  alias,
  fn,
  { useTailscale = false } = {}
) {
  const target = resolveSshConnectTarget(alias);
  if (/[\s;|&$`<>\r\n]/.test(target)) {
    throw new Error('Invalid SSH host alias');
  }

  const controlPath = getActiveSshControlSocket(target, { useTailscale });
  if (controlPath) {
    return fn({
      target,
      sshBin: resolveSshBin(),
      identityArgs: [
        '-o',
        'ControlMaster=no',
        '-o',
        `ControlPath=${controlPath}`,
      ],
    });
  }

  if (hostUsesPassword(target)) {
    throw new Error(
      'Open an active SSH session to this password-authenticated host first (or use an SSH key)'
    );
  }
  const tailscaleArgs = getTailscaleSshProxyArgs({ useTailscale });
  let prepared = null;
  try {
    prepared = prepareIdentityForAlias(target);
  } catch {
    prepared = null;
  }
  try {
    return await fn({
      target,
      sshBin: resolveSshBin(),
      identityArgs: [
        '-o',
        'ControlMaster=no',
        '-o',
        'ControlPath=none',
        ...tailscaleArgs,
        ...sshIdentityArgs(prepared?.path),
      ],
    });
  } finally {
    try {
      prepared?.cleanup?.();
    } catch {
      /* ignore */
    }
  }
}

/**
 * Skip agent and IdentityFile so the server offers a password prompt.
 * OpenSSH otherwise burns MaxAuthTries on ssh-agent keys first.
 */
export function sshPasswordArgs() {
  return [
    '-o',
    'PubkeyAuthentication=no',
    '-o',
    'PreferredAuthentications=keyboard-interactive,password',
    '-o',
    'NumberOfPasswordPrompts=3',
  ];
}

function selfCheck() {
  const dir = ensureCacheDir();
  const loose = path.join(dir, `loose-${process.pid}.pem`);
  fs.writeFileSync(
    loose,
    '-----BEGIN RSA PRIVATE KEY-----\nMIIB loose-test\n-----END RSA PRIVATE KEY-----\n',
    { mode: 0o644 }
  );
  try {
    fs.chmodSync(loose, 0o644);
  } catch {
    /* ignore */
  }

  const { path: secured, cleanup } = materializeIdentityFile(loose);
  try {
    const mode = fs.statSync(secured).mode & 0o777;
    const body = fs.readFileSync(secured, 'utf8');
    if (!body.includes('BEGIN RSA PRIVATE KEY')) {
      throw new Error('temp identity missing key contents');
    }
    if (process.platform !== 'win32' && mode !== 0o600) {
      throw new Error(`expected mode 600, got ${mode.toString(8)}`);
    }
    const args = sshIdentityArgs(secured);
    if (!args.includes('-i') || !args.includes(secured)) {
      throw new Error('sshIdentityArgs missing -i path');
    }
    if (!args.includes('IdentityFile=none')) {
      throw new Error('sshIdentityArgs missing IdentityFile=none');
    }
    const pw = sshPasswordArgs();
    if (!pw.includes('PubkeyAuthentication=no')) {
      throw new Error('sshPasswordArgs missing PubkeyAuthentication=no');
    }
    console.log('sshSessionIdentity self-check ok');
  } finally {
    cleanup();
    try {
      fs.unlinkSync(loose);
    } catch {
      /* ignore */
    }
  }
}

if (process.argv[1] && path.resolve(process.argv[1]) === fileURLToPath(import.meta.url)) {
  selfCheck();
}
