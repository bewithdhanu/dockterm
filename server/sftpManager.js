import fs from 'fs';
import fsp from 'fs/promises';
import net from 'net';
import os from 'os';
import path from 'path';
import { createHash, createHmac, randomUUID } from 'crypto';
import { Client as SshClient } from 'ssh2';
import { findSshHost, resolveSshConnectTarget } from './sshConfig.js';
import { getHostPassword, setHostPassword } from './hostPasswords.js';
import { getTailscaleSocksUrl } from './tailscale.js';
import { createDockerSftpAdapter } from './dockerSftpAdapter.js';

/**
 * Persistent SFTP session & streaming transfer manager built on pure-JS ssh2.
 *
 * Features:
 * - Persistent SFTP sessions (no per-click SSH handshake overhead)
 * - Supports IdentityFile keys, ssh-agent, saved encrypted passwords, and interactive auth prompts
 * - Supports ~/.ssh/known_hosts verification (plain + hashed) with trust confirmation
 * - Supports ProxyJump chaining via forwardOut()
 * - Supports DockTerm's isolated Tailscale SOCKS5 proxy per session (Direct vs Tailscale)
 * - Streaming Local <-> Remote and Remote <-> Remote transfers (files + recursive folders)
 *   with live progress events and cancellation
 * - Safe text file read/write for inline Monaco editing
 */

const MAX_EDIT_BYTES = 5 * 1024 * 1024; // 5 MB inline editor limit
const MAX_TRANSFER_HISTORY = 60;
const S_IFMT = 0o170000;
const S_IFDIR = 0o040000;
const S_IFLNK = 0o120000;

/** @type {Map<string, any>} */
const sessions = new Map();
/** @type {Map<string, any>} */
const transfers = new Map();
/** @type {Set<(transfer: any) => void>} */
const transferListeners = new Set();

export function onSftpTransferEvent(fn) {
  transferListeners.add(fn);
  return () => transferListeners.delete(fn);
}

function emitTransfer(record) {
  const pub = publicTransfer(record);
  for (const fn of transferListeners) {
    try {
      fn(pub);
    } catch {
      /* ignore */
    }
  }
}

function publicTransfer(t) {
  return {
    id: t.id,
    direction: t.direction,
    name: t.name,
    sourcePath: t.sourcePath,
    destPath: t.destPath,
    sourceLabel: t.sourceLabel,
    destLabel: t.destLabel,
    status: t.status, // queued | running | completed | failed | cancelled
    bytesTransferred: t.bytesTransferred,
    totalBytes: t.totalBytes,
    filesCompleted: t.filesCompleted,
    totalFiles: t.totalFiles,
    speedBps: t.speedBps,
    error: t.error || null,
    startedAt: t.startedAt,
    finishedAt: t.finishedAt || null,
  };
}

function pruneTransfers() {
  if (transfers.size <= MAX_TRANSFER_HISTORY) return;
  for (const [id, t] of transfers) {
    if (transfers.size <= MAX_TRANSFER_HISTORY) break;
    if (t.status !== 'running' && t.status !== 'queued') {
      transfers.delete(id);
    }
  }
}

function assertSafePath(p) {
  const s = String(p || '').trim();
  if (!s) throw new Error('Path is required');
  if (s.includes('\0')) throw new Error('Invalid path');
  return s;
}

function expandLocalHome(p) {
  const s = String(p || '').trim();
  if (!s || s === '~') return os.homedir();
  if (s.startsWith('~/') || s.startsWith('~\\')) {
    return path.join(os.homedir(), s.slice(2));
  }
  return s;
}

function modeOctal(mode) {
  return (Number(mode || 0) & 0o777).toString(8).padStart(3, '0');
}

function posixJoin(base, name) {
  const b = String(base || '/').replace(/\/+$/, '') || '/';
  return b === '/' ? `/${name}` : `${b}/${name}`;
}

function posixDirname(p) {
  const clean = String(p || '/').replace(/\/+$/, '') || '/';
  if (clean === '/') return '/';
  const idx = clean.lastIndexOf('/');
  return idx <= 0 ? '/' : clean.slice(0, idx);
}

function posixBasename(p) {
  const clean = String(p || '').replace(/\/+$/, '');
  const idx = clean.lastIndexOf('/');
  return idx >= 0 ? clean.slice(idx + 1) : clean;
}

function knownHostsPath() {
  return path.join(os.homedir(), '.ssh', 'known_hosts');
}

function hostKeyFingerprint(keyBuf) {
  const b64 = createHash('sha256')
    .update(keyBuf)
    .digest('base64')
    .replace(/=+$/, '');
  return `SHA256:${b64}`;
}

function extractKeyType(keyBuf) {
  try {
    if (keyBuf.length < 4) return 'ssh-key';
    const len = keyBuf.readUInt32BE(0);
    if (len > 0 && len < 64 && 4 + len <= keyBuf.length) {
      return keyBuf.subarray(4, 4 + len).toString('ascii');
    }
  } catch {
    /* ignore */
  }
  return 'ssh-key';
}

function knownHostPatterns(hostName, port) {
  const h = String(hostName || '').toLowerCase();
  const p = Number(port) || 22;
  return p === 22 ? [h, `[${h}]:22`] : [`[${h}]:${p}`];
}

function matchKnownHostToken(token, candidate) {
  if (!token) return false;
  if (token.startsWith('|1|')) {
    const parts = token.split('|');
    if (parts.length !== 4) return false;
    try {
      const salt = Buffer.from(parts[2], 'base64');
      const expected = parts[3];
      const actual = createHmac('sha1', salt)
        .update(candidate)
        .digest('base64');
      return actual === expected;
    } catch {
      return false;
    }
  }
  return token.toLowerCase() === candidate.toLowerCase();
}

/**
 * Check a server's public key against ~/.ssh/known_hosts.
 * @returns {'matched' | 'mismatch' | 'unknown'}
 */
function checkKnownHosts(hostName, port, keyBuf) {
  const khPath = knownHostsPath();
  if (!fs.existsSync(khPath)) return 'unknown';
  let text = '';
  try {
    text = fs.readFileSync(khPath, 'utf8');
  } catch {
    return 'unknown';
  }
  const keyB64 = keyBuf.toString('base64');
  const candidates = knownHostPatterns(hostName, port);
  let sawHost = false;

  for (const rawLine of text.split(/\r?\n/)) {
    const line = rawLine.trim();
    if (!line || line.startsWith('#') || line.startsWith('@')) continue;
    const parts = line.split(/\s+/);
    if (parts.length < 3) continue;
    const hostsField = parts[0];
    const lineKeyB64 = parts[2];
    const tokens = hostsField.split(',');
    const matched = tokens.some((tok) =>
      candidates.some((cand) => matchKnownHostToken(tok, cand))
    );
    if (!matched) continue;
    sawHost = true;
    if (lineKeyB64 === keyB64) return 'matched';
  }
  return sawHost ? 'mismatch' : 'unknown';
}

function appendKnownHost(hostName, port, keyBuf) {
  const khPath = knownHostsPath();
  fs.mkdirSync(path.dirname(khPath), { recursive: true, mode: 0o700 });
  const hostEntry =
    Number(port) && Number(port) !== 22 ? `[${hostName}]:${port}` : hostName;
  const keyType = extractKeyType(keyBuf);
  const line = `${hostEntry} ${keyType} ${keyBuf.toString('base64')}\n`;
  fs.appendFileSync(khPath, line, { encoding: 'utf8', mode: 0o600 });
  try {
    fs.chmodSync(khPath, 0o600);
  } catch {
    /* Windows */
  }
}

function parseIpv6(addr) {
  const clean = addr.replace(/^\[|\]$/g, '').split('%')[0];
  const halves = clean.split('::');
  if (halves.length > 2) return null;
  const left = halves[0] ? halves[0].split(':') : [];
  const right = halves[1] ? halves[1].split(':') : [];
  const missing = 8 - (left.length + right.length);
  if (missing < 0) return null;
  const parts =
    halves.length === 2
      ? [...left, ...Array(missing).fill('0'), ...right]
      : left;
  if (parts.length !== 8) return null;
  const out = Buffer.alloc(16);
  for (let i = 0; i < 8; i++) {
    const v = parseInt(parts[i] || '0', 16);
    if (!Number.isFinite(v) || v < 0 || v > 0xffff) return null;
    out.writeUInt16BE(v, i * 2);
  }
  return out;
}

function buildSocks5ConnectPacket(host, port) {
  const portBuf = Buffer.alloc(2);
  portBuf.writeUInt16BE(port, 0);
  const ipVer = net.isIP(host);
  if (ipVer === 4) {
    const octets = host.split('.').map((n) => Number(n) & 0xff);
    return Buffer.concat([
      Buffer.from([0x05, 0x01, 0x00, 0x01, ...octets]),
      portBuf,
    ]);
  }
  if (ipVer === 6) {
    const addrBuf = parseIpv6(host);
    if (addrBuf) {
      return Buffer.concat([
        Buffer.from([0x05, 0x01, 0x00, 0x04]),
        addrBuf,
        portBuf,
      ]);
    }
  }
  const hostBuf = Buffer.from(host, 'utf8');
  return Buffer.concat([
    Buffer.from([0x05, 0x01, 0x00, 0x03, hostBuf.length]),
    hostBuf,
    portBuf,
  ]);
}

/**
 * Open a TCP stream through DockTerm's isolated Tailscale SOCKS5 proxy.
 */
function openTailscaleSocksSocket(targetHost, targetPort, timeoutMs = 15000) {
  const socksUrl = getTailscaleSocksUrl({ useTailscale: true });
  if (!socksUrl) {
    return Promise.reject(
      new Error(
        'Tailscale is not connected. Turn on and sign in to Tailscale in the top bar first.'
      )
    );
  }
  const u = new URL(socksUrl);
  const socksPort = Number(u.port);

  return new Promise((resolve, reject) => {
    const sock = net.createConnection({ host: '127.0.0.1', port: socksPort });
    sock.setNoDelay(true);
    let settled = false;
    let phase = 'greeting';
    let buf = Buffer.alloc(0);

    const fail = (err) => {
      if (settled) return;
      settled = true;
      clearTimeout(timer);
      try {
        sock.destroy();
      } catch {
        /* ignore */
      }
      reject(err instanceof Error ? err : new Error(String(err)));
    };

    const timer = setTimeout(
      () => fail(new Error('Tailscale SOCKS5 connection timed out')),
      timeoutMs
    );

    const onData = (chunk) => {
      buf = Buffer.concat([buf, chunk]);
      if (phase === 'greeting') {
        if (buf.length < 2) return;
        const ver = buf[0];
        const method = buf[1];
        buf = buf.subarray(2);
        if (ver !== 0x05 || method !== 0x00) {
          fail(new Error('Tailscale SOCKS5 handshake rejected'));
          return;
        }
        phase = 'connect';
        sock.write(buildSocks5ConnectPacket(targetHost, targetPort));
      }
      if (phase === 'connect') {
        if (buf.length < 4) return;
        if (buf[0] !== 0x05) {
          fail(new Error('Invalid SOCKS5 response'));
          return;
        }
        if (buf[1] !== 0x00) {
          fail(
            new Error(
              `Tailscale proxy could not reach ${targetHost}:${targetPort} (SOCKS5 code 0x${buf[1].toString(16)})`
            )
          );
          return;
        }
        const atyp = buf[3];
        let headerLen = 0;
        if (atyp === 0x01) headerLen = 10;
        else if (atyp === 0x04) headerLen = 22;
        else if (atyp === 0x03) {
          if (buf.length < 5) return;
          headerLen = 4 + 1 + buf[4] + 2;
        } else {
          fail(new Error(`Unsupported SOCKS5 address type ${atyp}`));
          return;
        }
        if (buf.length < headerLen) return;
        const leftover = buf.subarray(headerLen);
        settled = true;
        clearTimeout(timer);
        sock.off('data', onData);
        sock.off('error', fail);
        if (leftover.length > 0) sock.unshift(leftover);
        resolve(sock);
      }
    };

    sock.on('error', fail);
    sock.on('data', onData);
    sock.on('connect', () => {
      sock.write(Buffer.from([0x05, 0x01, 0x00]));
    });
  });
}

function parseInlineHostSpec(raw) {
  const s = String(raw || '').trim();
  let user = null;
  let rest = s;
  const at = rest.lastIndexOf('@');
  if (at > 0) {
    user = rest.slice(0, at);
    rest = rest.slice(at + 1);
  }
  let hostName = rest;
  let port = 22;
  const bracketPort = rest.match(/^\[([^\]]+)\]:(\d+)$/);
  if (bracketPort) {
    hostName = bracketPort[1];
    port = Number(bracketPort[2]);
  } else {
    const colon = rest.lastIndexOf(':');
    if (colon > 0 && rest.indexOf(':') === colon && /^\d+$/.test(rest.slice(colon + 1))) {
      hostName = rest.slice(0, colon);
      port = Number(rest.slice(colon + 1));
    }
  }
  return { hostName, user, port };
}

function resolveHostParams(alias) {
  const host = findSshHost(alias);
  if (host) {
    return {
      alias: host.alias,
      sshAlias: host.sshAlias,
      hostName: host.hostName || host.sshAlias,
      port: Number(host.port) || 22,
      username: host.user || os.userInfo().username,
      identityFile: host.identityFile || null,
      auth: host.auth || 'key',
      proxyJump: host.proxyJump || null,
      knownHostConfig: true,
    };
  }
  const target = resolveSshConnectTarget(alias);
  const parsed = parseInlineHostSpec(target);
  return {
    alias: target,
    sshAlias: target,
    hostName: parsed.hostName,
    port: parsed.port || 22,
    username: parsed.user || os.userInfo().username,
    identityFile: null,
    auth: 'key',
    proxyJump: null,
    knownHostConfig: false,
  };
}

function defaultPrivateKeyPaths() {
  const sshDir = path.join(os.homedir(), '.ssh');
  return ['id_ed25519', 'id_ecdsa', 'id_rsa']
    .map((n) => path.join(sshDir, n))
    .filter((p) => {
      try {
        return fs.existsSync(p) && fs.statSync(p).isFile();
      } catch {
        return false;
      }
    });
}

function readPrivateKeyMaterial(identityFile) {
  const candidates = identityFile ? [identityFile] : defaultPrivateKeyPaths();
  for (const p of candidates) {
    try {
      const buf = fs.readFileSync(p);
      if (buf.length > 0) return { path: p, key: buf };
    } catch {
      /* try next */
    }
  }
  return null;
}

function connectSingleSshClient(
  params,
  {
    sock = null,
    password = null,
    passphrase = null,
    trustHostKey = null,
    allowPromptResponses = true,
  } = {}
) {
  return new Promise((resolve, reject) => {
    const client = new SshClient();
    let settled = false;
    let hostKeyPrompt = null;
    let hostKeyMismatch = false;

    const finish = (err, val) => {
      if (settled) return;
      settled = true;
      if (err) {
        try {
          client.end();
        } catch {
          /* ignore */
        }
        reject(err);
      } else {
        resolve(val);
      }
    };

    const connectConfig = {
      username: params.username,
      readyTimeout: 25000,
      keepaliveInterval: 15000,
      keepaliveCountMax: 4,
      hostVerifier: (keyBuf) => {
        const status = checkKnownHosts(params.hostName, params.port, keyBuf);
        if (status === 'matched') return true;
        if (status === 'mismatch') {
          hostKeyMismatch = true;
          return false;
        }
        const fingerprint = hostKeyFingerprint(keyBuf);
        if (trustHostKey && trustHostKey === fingerprint) {
          try {
            appendKnownHost(params.hostName, params.port, keyBuf);
          } catch {
            /* ignore write failure */
          }
          return true;
        }
        hostKeyPrompt = {
          host: params.hostName,
          port: params.port,
          keyType: extractKeyType(keyBuf),
          fingerprint,
        };
        return false;
      },
    };

    if (sock) {
      connectConfig.sock = sock;
    } else {
      connectConfig.host = params.hostName;
      connectConfig.port = params.port;
    }

    const effectivePassword =
      typeof password === 'string' && password
        ? password
        : params.auth === 'password'
          ? getHostPassword(params.sshAlias)
          : null;

    if (effectivePassword) {
      connectConfig.password = effectivePassword;
      connectConfig.tryKeyboard = true;
    }

    let triedKeyPath = null;
    if (params.auth !== 'password' || !effectivePassword) {
      const mat = readPrivateKeyMaterial(params.identityFile);
      if (mat) {
        connectConfig.privateKey = mat.key;
        triedKeyPath = mat.path;
        if (typeof passphrase === 'string' && passphrase) {
          connectConfig.passphrase = passphrase;
        }
      }
      if (params.auth !== 'password') {
        const agent =
          process.platform === 'win32'
            ? process.env.SSH_AUTH_SOCK || 'pageant'
            : process.env.SSH_AUTH_SOCK;
        if (agent) connectConfig.agent = agent;
      }
    }

    if (
      params.auth === 'password' &&
      !effectivePassword &&
      allowPromptResponses
    ) {
      const e = new Error('Password required');
      e.needsAuth = true;
      e.authKind = 'password';
      finish(e);
      return;
    }

    client.on('keyboard-interactive', (_name, _instr, _lang, prompts, cb) => {
      if (effectivePassword) {
        cb(prompts.map(() => effectivePassword));
      } else {
        cb([]);
      }
    });

    client.on('ready', () => {
      finish(null, client);
    });

    client.on('error', (err) => {
      if (hostKeyMismatch) {
        finish(
          new Error(
            `Host key verification failed for ${params.hostName}:${params.port} — remote key does not match ~/.ssh/known_hosts.`
          )
        );
        return;
      }
      if (hostKeyPrompt) {
        const e = new Error('Unknown host key');
        e.needsHostKeyTrust = true;
        e.hostKey = hostKeyPrompt;
        finish(e);
        return;
      }

      const msg = err instanceof Error ? err.message : String(err);
      if (
        /Cannot parse privateKey: Encrypted private key detected/i.test(msg) ||
        /bad decrypt/i.test(msg)
      ) {
        const e = new Error(
          triedKeyPath
            ? `Passphrase required for ${path.basename(triedKeyPath)}`
            : 'Passphrase required for SSH key'
        );
        e.needsAuth = true;
        e.authKind = 'passphrase';
        finish(e);
        return;
      }
      if (/All configured authentication methods failed/i.test(msg)) {
        const e = new Error('Authentication failed — enter password or key passphrase');
        e.needsAuth = true;
        e.authKind = 'password';
        finish(e);
        return;
      }
      finish(err);
    });

    try {
      client.connect(connectConfig);
    } catch (err) {
      const msg = err instanceof Error ? err.message : String(err);
      if (/Encrypted private key detected/i.test(msg)) {
        const e = new Error(
          triedKeyPath
            ? `Passphrase required for ${path.basename(triedKeyPath)}`
            : 'Passphrase required for SSH key'
        );
        e.needsAuth = true;
        e.authKind = 'passphrase';
        finish(e);
        return;
      }
      finish(err);
    }
  });
}

function forwardOutAsync(client, destHost, destPort) {
  return new Promise((resolve, reject) => {
    client.forwardOut('127.0.0.1', 0, destHost, destPort, (err, stream) => {
      if (err) reject(err);
      else resolve(stream);
    });
  });
}

function requestSftpAsync(client) {
  return new Promise((resolve, reject) => {
    client.sftp((err, sftp) => {
      if (err) reject(err);
      else resolve(sftp);
    });
  });
}

function sftpRealpath(sftp, p) {
  return new Promise((resolve, reject) => {
    sftp.realpath(p, (err, abs) => {
      if (err) reject(err);
      else resolve(abs);
    });
  });
}

function sftpReaddir(sftp, p) {
  return new Promise((resolve, reject) => {
    sftp.readdir(p, (err, list) => {
      if (err) reject(err);
      else resolve(list || []);
    });
  });
}

function sftpStat(sftp, p) {
  return new Promise((resolve, reject) => {
    sftp.stat(p, (err, st) => {
      if (err) reject(err);
      else resolve(st);
    });
  });
}

function sftpLstat(sftp, p) {
  return new Promise((resolve, reject) => {
    sftp.lstat(p, (err, st) => {
      if (err) reject(err);
      else resolve(st);
    });
  });
}

function sftpMkdirRaw(sftp, p) {
  return new Promise((resolve, reject) => {
    sftp.mkdir(p, (err) => {
      if (err) reject(err);
      else resolve();
    });
  });
}

function sftpRenameRaw(sftp, from, to) {
  return new Promise((resolve, reject) => {
    sftp.rename(from, to, (err) => {
      if (err) reject(err);
      else resolve();
    });
  });
}

function sftpUnlinkRaw(sftp, p) {
  return new Promise((resolve, reject) => {
    sftp.unlink(p, (err) => {
      if (err) reject(err);
      else resolve();
    });
  });
}

function sftpRmdirRaw(sftp, p) {
  return new Promise((resolve, reject) => {
    sftp.rmdir(p, (err) => {
      if (err) reject(err);
      else resolve();
    });
  });
}

function sftpChmodRaw(sftp, p, modeNum) {
  return new Promise((resolve, reject) => {
    sftp.chmod(p, modeNum, (err) => {
      if (err) reject(err);
      else resolve();
    });
  });
}

function getSession(sessionId) {
  const s = sessions.get(String(sessionId || ''));
  if (!s || !s.alive) {
    throw new Error('SFTP session is not connected');
  }
  return s;
}

function closeSessionInternal(session) {
  if (!session) return;
  session.alive = false;
  try {
    session.sftp?.end?.();
  } catch {
    /* ignore */
  }
  try {
    session.client?.end?.();
  } catch {
    /* ignore */
  }
  for (const jc of session.jumpClients || []) {
    try {
      jc.end();
    } catch {
      /* ignore */
    }
  }
  sessions.delete(session.id);
}

/**
 * Connect a persistent SFTP session for an SSH host alias.
 */
export async function sftpConnect({
  alias,
  dockerTarget = null,
  dockerName = null,
  hostAlias = '',
  useTailscale = false,
  password = null,
  passphrase = null,
  savePassword = false,
  trustHostKey = null,
} = {}) {
  if (dockerTarget) {
    const cleanTarget = String(dockerTarget).trim();
    const cleanName = String(dockerName || cleanTarget).trim();
    const cleanHost = String(hostAlias || '').trim();
    const adapter = createDockerSftpAdapter({
      containerTarget: cleanTarget,
      hostAlias: cleanHost,
      useTailscale: Boolean(useTailscale),
    });
    const homeDir = await adapter.detectWorkdir();
    const label = cleanHost
      ? `docker:${cleanName}@${cleanHost}`
      : `docker:${cleanName}`;
    const id = randomUUID();
    const session = {
      id,
      kind: 'docker',
      isDocker: true,
      dockerTarget: cleanTarget,
      dockerName: cleanName,
      hostAlias: cleanHost,
      alias: label,
      sshAlias: cleanHost || label,
      hostName: cleanHost ? `${cleanName} @ ${cleanHost}` : cleanName,
      port: null,
      username: 'docker',
      useTailscale: Boolean(useTailscale),
      homeDir,
      client: null,
      jumpClients: [],
      sftp: adapter,
      alive: true,
      createdAt: Date.now(),
    };
    sessions.set(id, session);
    return {
      sessionId: id,
      isDocker: true,
      dockerTarget: session.dockerTarget,
      dockerName: session.dockerName,
      hostAlias: session.hostAlias,
      alias: session.alias,
      sshAlias: session.sshAlias,
      hostName: session.hostName,
      port: null,
      username: 'docker',
      useTailscale: session.useTailscale,
      homeDir: session.homeDir,
    };
  }

  const params = resolveHostParams(alias);
  const jumpClients = [];
  let targetSock = null;

  try {
    if (params.proxyJump) {
      const hops = params.proxyJump
        .split(',')
        .map((h) => h.trim())
        .filter(Boolean);
      let prevClient = null;
      for (let i = 0; i < hops.length; i += 1) {
        const hopParams = resolveHostParams(hops[i]);
        let hopSock = null;
        if (i === 0 && useTailscale) {
          hopSock = await openTailscaleSocksSocket(
            hopParams.hostName,
            hopParams.port
          );
        } else if (prevClient) {
          hopSock = await forwardOutAsync(
            prevClient,
            hopParams.hostName,
            hopParams.port
          );
        }
        const hopClient = await connectSingleSshClient(hopParams, {
          sock: hopSock,
          trustHostKey,
          allowPromptResponses: false,
        });
        jumpClients.push(hopClient);
        prevClient = hopClient;
      }
      if (prevClient) {
        targetSock = await forwardOutAsync(
          prevClient,
          params.hostName,
          params.port
        );
      }
    } else if (useTailscale) {
      targetSock = await openTailscaleSocksSocket(params.hostName, params.port);
    }

    const client = await connectSingleSshClient(params, {
      sock: targetSock,
      password,
      passphrase,
      trustHostKey,
    });

    if (savePassword && password && params.knownHostConfig) {
      try {
        setHostPassword(params.sshAlias, password);
      } catch {
        /* ignore save error */
      }
    }

    const sftp = await requestSftpAsync(client);
    let homeDir = '/';
    try {
      homeDir = await sftpRealpath(sftp, '.');
    } catch {
      homeDir = '/';
    }

    const id = randomUUID();
    const session = {
      id,
      alias: params.alias,
      sshAlias: params.sshAlias,
      hostName: params.hostName,
      port: params.port,
      username: params.username,
      useTailscale: Boolean(useTailscale),
      homeDir,
      client,
      jumpClients,
      sftp,
      alive: true,
      createdAt: Date.now(),
    };
    sessions.set(id, session);

    client.on('close', () => {
      closeSessionInternal(session);
    });
    client.on('end', () => {
      closeSessionInternal(session);
    });

    return {
      sessionId: id,
      alias: session.alias,
      sshAlias: session.sshAlias,
      hostName: session.hostName,
      port: session.port,
      username: session.username,
      useTailscale: session.useTailscale,
      homeDir: session.homeDir,
    };
  } catch (err) {
    for (const jc of jumpClients) {
      try {
        jc.end();
      } catch {
        /* ignore */
      }
    }
    if (err?.needsHostKeyTrust) {
      return {
        needsHostKeyTrust: true,
        hostKey: err.hostKey,
      };
    }
    if (err?.needsAuth) {
      return {
        needsAuth: true,
        authKind: err.authKind || 'password',
        message: err.message,
      };
    }
    throw err;
  }
}

export function sftpDisconnect(sessionId) {
  const s = sessions.get(String(sessionId || ''));
  if (s) closeSessionInternal(s);
  return { ok: true };
}

export function sftpListSessions() {
  return [...sessions.values()]
    .filter((s) => s.alive)
    .map((s) => ({
      sessionId: s.id,
      isDocker: Boolean(s.isDocker),
      dockerTarget: s.dockerTarget || null,
      dockerName: s.dockerName || null,
      hostAlias: s.hostAlias || '',
      alias: s.alias,
      sshAlias: s.sshAlias,
      hostName: s.hostName,
      port: s.port,
      username: s.username,
      useTailscale: s.useTailscale,
      homeDir: s.homeDir,
      createdAt: s.createdAt,
    }));
}

async function resolveRemoteTarget(session, dirPath) {
  const raw = String(dirPath || '').trim();
  if (!raw || raw === '~') return session.homeDir || '/';
  if (raw.startsWith('~/')) {
    return posixJoin(session.homeDir || '/', raw.slice(2));
  }
  return raw;
}

export async function sftpList({ sessionId, path: dirPath }) {
  if (!sessionId) {
    // Local filesystem listing
    const target = path.resolve(expandLocalHome(dirPath || os.homedir()));
    const st = await fsp.stat(target);
    if (!st.isDirectory()) throw new Error('Not a directory');
    const names = await fsp.readdir(target);
    const entries = [];
    for (const name of names) {
      const full = path.join(target, name);
      try {
        const lst = await fsp.lstat(full);
        const isSymlink = lst.isSymbolicLink();
        let isDirectory = lst.isDirectory();
        let size = lst.size;
        if (isSymlink) {
          try {
            const rst = await fsp.stat(full);
            isDirectory = rst.isDirectory();
            size = rst.size;
          } catch {
            isDirectory = false;
          }
        }
        entries.push({
          name,
          path: full,
          isDirectory,
          isSymlink,
          size,
          modified: Math.floor(lst.mtimeMs),
          mode: modeOctal(lst.mode),
        });
      } catch {
        /* skip unreadable */
      }
    }
    return { path: target, entries, sep: path.sep };
  }

  const session = getSession(sessionId);
  const requested = await resolveRemoteTarget(session, dirPath);
  let resolved = requested;
  try {
    resolved = await sftpRealpath(session.sftp, requested);
  } catch {
    resolved = requested;
  }

  const rawEntries = await sftpReaddir(session.sftp, resolved);
  const entries = [];
  for (const item of rawEntries) {
    if (!item.filename || item.filename === '.' || item.filename === '..') {
      continue;
    }
    const mode = Number(item.attrs?.mode || 0);
    const typeBits = mode & S_IFMT;
    const isSymlink = typeBits === S_IFLNK;
    let isDirectory = typeBits === S_IFDIR;
    const full = posixJoin(resolved, item.filename);
    if (isSymlink) {
      try {
        const rst = await sftpStat(session.sftp, full);
        isDirectory = (Number(rst?.mode || 0) & S_IFMT) === S_IFDIR;
      } catch {
        isDirectory = false;
      }
    }
    entries.push({
      name: item.filename,
      path: full,
      isDirectory,
      isSymlink,
      size: Number(item.attrs?.size || 0),
      modified: Number(item.attrs?.mtime || 0) * 1000,
      mode: modeOctal(mode),
    });
  }
  return { path: resolved, entries, sep: '/' };
}

export async function sftpMkdir({ sessionId, path: parent, name }) {
  const n = String(name || '').trim();
  if (!n || n.includes('/') || n.includes('\\') || n === '.' || n === '..') {
    throw new Error('Invalid folder name');
  }
  if (!sessionId) {
    const dest = path.join(path.resolve(expandLocalHome(parent)), n);
    await fsp.mkdir(dest, { recursive: false });
    return { path: dest };
  }
  const session = getSession(sessionId);
  const base = await resolveRemoteTarget(session, parent);
  const dest = posixJoin(base, n);
  await sftpMkdirRaw(session.sftp, dest);
  return { path: dest };
}

export async function sftpCreateFile({ sessionId, path: parent, name }) {
  const n = String(name || '').trim();
  if (!n || n.includes('/') || n.includes('\\') || n === '.' || n === '..') {
    throw new Error('Invalid file name');
  }
  if (!sessionId) {
    const dest = path.join(path.resolve(expandLocalHome(parent)), n);
    const fh = await fsp.open(dest, 'wx');
    await fh.close();
    return { path: dest };
  }
  const session = getSession(sessionId);
  const base = await resolveRemoteTarget(session, parent);
  const dest = posixJoin(base, n);
  await new Promise((resolve, reject) => {
    const ws = session.sftp.createWriteStream(dest, { flags: 'wx' });
    ws.on('error', reject);
    ws.on('close', resolve);
    ws.end();
  });
  return { path: dest };
}

export async function sftpRename({ sessionId, path: fromPath, newName }) {
  const n = String(newName || '').trim();
  if (!n || n.includes('/') || n.includes('\\') || n === '.' || n === '..') {
    throw new Error('Invalid name');
  }
  if (!sessionId) {
    const src = path.resolve(expandLocalHome(assertSafePath(fromPath)));
    const dest = path.join(path.dirname(src), n);
    await fsp.rename(src, dest);
    return { path: dest };
  }
  const session = getSession(sessionId);
  const src = await resolveRemoteTarget(session, assertSafePath(fromPath));
  const dest = posixJoin(posixDirname(src), n);
  await sftpRenameRaw(session.sftp, src, dest);
  return { path: dest };
}

async function deleteRemoteRecursive(sftp, targetPath) {
  if (targetPath === '/' || !targetPath) {
    throw new Error('Refusing to delete root');
  }
  const st = await sftpLstat(sftp, targetPath);
  const isDir = (Number(st?.mode || 0) & S_IFMT) === S_IFDIR;
  if (!isDir) {
    await sftpUnlinkRaw(sftp, targetPath);
    return;
  }
  const children = await sftpReaddir(sftp, targetPath);
  for (const child of children) {
    if (!child.filename || child.filename === '.' || child.filename === '..') {
      continue;
    }
    await deleteRemoteRecursive(sftp, posixJoin(targetPath, child.filename));
  }
  await sftpRmdirRaw(sftp, targetPath);
}

export async function sftpDelete({ sessionId, paths }) {
  const list = Array.isArray(paths) ? paths : [];
  if (!list.length) throw new Error('Nothing to delete');

  if (!sessionId) {
    for (const p of list) {
      const resolved = path.resolve(expandLocalHome(assertSafePath(p)));
      if (resolved === '/' || /^[A-Za-z]:[/\\]?$/.test(resolved)) {
        throw new Error('Refusing to delete root');
      }
      await fsp.rm(resolved, { recursive: true, force: true });
    }
    return { ok: true };
  }

  const session = getSession(sessionId);
  for (const p of list) {
    const target = await resolveRemoteTarget(session, assertSafePath(p));
    await deleteRemoteRecursive(session.sftp, target);
  }
  return { ok: true };
}

export async function sftpChmod({ sessionId, paths, mode }) {
  const m = String(mode || '').trim();
  if (!/^[0-7]{3,4}$/.test(m)) {
    throw new Error('Mode must be octal like 644 or 755');
  }
  const list = Array.isArray(paths) ? paths : [];
  if (!list.length) throw new Error('Nothing to chmod');
  const modeNum = parseInt(m, 8);

  if (!sessionId) {
    for (const p of list) {
      await fsp.chmod(path.resolve(expandLocalHome(assertSafePath(p))), modeNum);
    }
    return { ok: true };
  }

  const session = getSession(sessionId);
  for (const p of list) {
    const target = await resolveRemoteTarget(session, assertSafePath(p));
    await sftpChmodRaw(session.sftp, target, modeNum);
  }
  return { ok: true };
}

function looksBinary(buf) {
  const sample = buf.subarray(0, Math.min(buf.length, 8192));
  for (let i = 0; i < sample.length; i += 1) {
    if (sample[i] === 0) return true;
  }
  return false;
}

export async function sftpReadText({ sessionId, path: filePath }) {
  if (!sessionId) {
    const full = path.resolve(expandLocalHome(assertSafePath(filePath)));
    const st = await fsp.stat(full);
    if (st.isDirectory()) throw new Error('Cannot edit a folder');
    if (st.size > MAX_EDIT_BYTES) {
      throw new Error('File is larger than 5 MB; download or open externally');
    }
    const buf = await fsp.readFile(full);
    if (looksBinary(buf)) {
      throw new Error('Binary file cannot be edited as text');
    }
    return {
      path: full,
      name: path.basename(full),
      size: buf.length,
      content: buf.toString('utf8'),
    };
  }

  const session = getSession(sessionId);
  const full = await resolveRemoteTarget(session, assertSafePath(filePath));
  const st = await sftpStat(session.sftp, full);
  if ((Number(st?.mode || 0) & S_IFMT) === S_IFDIR) {
    throw new Error('Cannot edit a folder');
  }
  if (Number(st?.size || 0) > MAX_EDIT_BYTES) {
    throw new Error('File is larger than 5 MB; download to inspect locally');
  }

  const chunks = [];
  let total = 0;
  await new Promise((resolve, reject) => {
    const rs = session.sftp.createReadStream(full);
    rs.on('data', (chunk) => {
      total += chunk.length;
      if (total > MAX_EDIT_BYTES) {
        rs.destroy();
        reject(new Error('File is larger than 5 MB'));
        return;
      }
      chunks.push(chunk);
    });
    rs.on('error', reject);
    rs.on('end', resolve);
  });

  const buf = Buffer.concat(chunks);
  if (looksBinary(buf)) {
    throw new Error('Binary file cannot be edited as text');
  }
  return {
    path: full,
    name: posixBasename(full),
    size: buf.length,
    content: buf.toString('utf8'),
  };
}

export async function sftpWriteText({ sessionId, path: filePath, content }) {
  if (typeof content !== 'string') {
    throw new Error('Content string required');
  }
  const buf = Buffer.from(content, 'utf8');
  if (buf.length > MAX_EDIT_BYTES) {
    throw new Error('File content exceeds 5 MB editor limit');
  }

  if (!sessionId) {
    const full = path.resolve(expandLocalHome(assertSafePath(filePath)));
    await fsp.writeFile(full, buf);
    return { path: full, size: buf.length };
  }

  const session = getSession(sessionId);
  const full = await resolveRemoteTarget(session, assertSafePath(filePath));
  await new Promise((resolve, reject) => {
    const ws = session.sftp.createWriteStream(full, { flags: 'w' });
    ws.on('error', reject);
    ws.on('close', resolve);
    ws.end(buf);
  });
  return { path: full, size: buf.length };
}

/**
 * Recursively collect local file transfer jobs.
 */
async function collectLocalFiles(srcPath, destRemoteDir, out) {
  const st = await fsp.lstat(srcPath);
  const name = path.basename(srcPath);
  if (st.isDirectory()) {
    const subRemote = posixJoin(destRemoteDir, name);
    out.dirs.push(subRemote);
    const items = await fsp.readdir(srcPath);
    for (const item of items) {
      await collectLocalFiles(path.join(srcPath, item), subRemote, out);
    }
    return;
  }
  out.files.push({
    src: srcPath,
    dest: posixJoin(destRemoteDir, name),
    size: st.size,
  });
  out.totalBytes += st.size;
}

/**
 * Recursively collect remote SFTP file transfer jobs.
 */
async function collectRemoteFiles(sftp, srcPath, destDir, destIsLocal, out) {
  const st = await sftpStat(sftp, srcPath);
  const name = posixBasename(srcPath);
  const isDir = (Number(st?.mode || 0) & S_IFMT) === S_IFDIR;
  if (isDir) {
    const subDest = destIsLocal
      ? path.join(destDir, name)
      : posixJoin(destDir, name);
    out.dirs.push(subDest);
    const items = await sftpReaddir(sftp, srcPath);
    for (const item of items) {
      if (!item.filename || item.filename === '.' || item.filename === '..') {
        continue;
      }
      await collectRemoteFiles(
        sftp,
        posixJoin(srcPath, item.filename),
        subDest,
        destIsLocal,
        out
      );
    }
    return;
  }
  const size = Number(st?.size || 0);
  out.files.push({
    src: srcPath,
    dest: destIsLocal ? path.join(destDir, name) : posixJoin(destDir, name),
    size,
  });
  out.totalBytes += size;
}

async function ensureRemoteDir(sftp, dirPath) {
  try {
    await sftpMkdirRaw(sftp, dirPath);
  } catch {
    /* already exists */
  }
}

function streamCopy(readStream, writeStream, transfer, onBytes) {
  return new Promise((resolve, reject) => {
    let settled = false;
    const finish = (err) => {
      if (settled) return;
      settled = true;
      transfer._abort = null;
      if (err) reject(err);
      else resolve();
    };

    transfer._abort = () => {
      try {
        readStream.destroy(new Error('Transfer cancelled'));
      } catch {
        /* ignore */
      }
      try {
        writeStream.destroy(new Error('Transfer cancelled'));
      } catch {
        /* ignore */
      }
      finish(new Error('Transfer cancelled'));
    };

    if (transfer.cancelled) {
      transfer._abort();
      return;
    }

    readStream.on('data', (chunk) => {
      onBytes(chunk.length);
    });
    readStream.on('error', finish);
    writeStream.on('error', finish);
    writeStream.on('close', () => finish(null));
    writeStream.on('finish', () => {
      // ssh2 write streams emit close after finish; local streams emit close/finish.
    });
    readStream.pipe(writeStream);
  });
}

/**
 * Start a streaming transfer:
 * - upload: local paths -> remote session destDir
 * - download: remote session paths -> local destDir
 * - remote-copy: sourceSessionId paths -> destSessionId destDir
 */
export function sftpStartTransfer({
  sourceSessionId = null,
  destSessionId = null,
  sourcePaths = [],
  destDir,
}) {
  const list = Array.isArray(sourcePaths) ? sourcePaths.filter(Boolean) : [];
  if (!list.length) throw new Error('Select files or folders to transfer');
  assertSafePath(destDir);

  if (!sourceSessionId && !destSessionId) {
    throw new Error('At least one side must be a remote SFTP session');
  }

  const srcSession = sourceSessionId ? getSession(sourceSessionId) : null;
  const dstSession = destSessionId ? getSession(destSessionId) : null;

  const direction =
    srcSession && dstSession
      ? 'remote-copy'
      : dstSession
        ? 'upload'
        : 'download';

  const firstBase = srcSession
    ? posixBasename(list[0])
    : path.basename(list[0]);
  const labelName =
    list.length === 1 ? firstBase : `${firstBase} (+${list.length - 1})`;

  const id = randomUUID();
  const transfer = {
    id,
    direction,
    name: labelName,
    sourcePath: list[0],
    destPath: destDir,
    sourceLabel: srcSession ? srcSession.alias : 'Local',
    destLabel: dstSession ? dstSession.alias : 'Local',
    status: 'running',
    bytesTransferred: 0,
    totalBytes: 0,
    filesCompleted: 0,
    totalFiles: 0,
    speedBps: 0,
    error: null,
    startedAt: Date.now(),
    finishedAt: null,
    cancelled: false,
    _abort: null,
  };
  transfers.set(id, transfer);
  pruneTransfers();
  emitTransfer(transfer);

  // Run transfer asynchronously and stream progress via WS events.
  (async () => {
    let lastEmit = 0;
    let lastSampleAt = Date.now();
    let lastSampleBytes = 0;

    const noteBytes = (delta) => {
      transfer.bytesTransferred += delta;
      const now = Date.now();
      if (now - lastEmit >= 120) {
        const dt = Math.max(0.05, (now - lastSampleAt) / 1000);
        transfer.speedBps = Math.round(
          (transfer.bytesTransferred - lastSampleBytes) / dt
        );
        lastSampleAt = now;
        lastSampleBytes = transfer.bytesTransferred;
        lastEmit = now;
        emitTransfer(transfer);
      }
    };

    try {
      const plan = { dirs: [], files: [], totalBytes: 0 };

      if (direction === 'upload') {
        const remoteDest = await resolveRemoteTarget(dstSession, destDir);
        transfer.destPath = remoteDest;
        for (const p of list) {
          await collectLocalFiles(
            path.resolve(expandLocalHome(assertSafePath(p))),
            remoteDest,
            plan
          );
        }
        transfer.totalBytes = plan.totalBytes;
        transfer.totalFiles = plan.files.length;
        emitTransfer(transfer);

        for (const d of plan.dirs) {
          if (transfer.cancelled) throw new Error('Transfer cancelled');
          await ensureRemoteDir(dstSession.sftp, d);
        }
        for (const f of plan.files) {
          if (transfer.cancelled) throw new Error('Transfer cancelled');
          await streamCopy(
            fs.createReadStream(f.src),
            dstSession.sftp.createWriteStream(f.dest, { flags: 'w' }),
            transfer,
            noteBytes
          );
          transfer.filesCompleted += 1;
          emitTransfer(transfer);
        }
      } else if (direction === 'download') {
        const localDest = path.resolve(expandLocalHome(destDir));
        transfer.destPath = localDest;
        await fsp.mkdir(localDest, { recursive: true });
        for (const p of list) {
          const remoteSrc = await resolveRemoteTarget(
            srcSession,
            assertSafePath(p)
          );
          await collectRemoteFiles(srcSession.sftp, remoteSrc, localDest, true, plan);
        }
        transfer.totalBytes = plan.totalBytes;
        transfer.totalFiles = plan.files.length;
        emitTransfer(transfer);

        for (const d of plan.dirs) {
          if (transfer.cancelled) throw new Error('Transfer cancelled');
          await fsp.mkdir(d, { recursive: true });
        }
        for (const f of plan.files) {
          if (transfer.cancelled) throw new Error('Transfer cancelled');
          await streamCopy(
            srcSession.sftp.createReadStream(f.src),
            fs.createWriteStream(f.dest),
            transfer,
            noteBytes
          );
          transfer.filesCompleted += 1;
          emitTransfer(transfer);
        }
      } else {
        // remote-copy: stream straight from srcSession -> dstSession
        const remoteDest = await resolveRemoteTarget(dstSession, destDir);
        transfer.destPath = remoteDest;
        for (const p of list) {
          const remoteSrc = await resolveRemoteTarget(
            srcSession,
            assertSafePath(p)
          );
          await collectRemoteFiles(
            srcSession.sftp,
            remoteSrc,
            remoteDest,
            false,
            plan
          );
        }
        transfer.totalBytes = plan.totalBytes;
        transfer.totalFiles = plan.files.length;
        emitTransfer(transfer);

        for (const d of plan.dirs) {
          if (transfer.cancelled) throw new Error('Transfer cancelled');
          await ensureRemoteDir(dstSession.sftp, d);
        }
        for (const f of plan.files) {
          if (transfer.cancelled) throw new Error('Transfer cancelled');
          await streamCopy(
            srcSession.sftp.createReadStream(f.src),
            dstSession.sftp.createWriteStream(f.dest, { flags: 'w' }),
            transfer,
            noteBytes
          );
          transfer.filesCompleted += 1;
          emitTransfer(transfer);
        }
      }

      transfer.status = 'completed';
      transfer.speedBps = 0;
      transfer.finishedAt = Date.now();
      emitTransfer(transfer);
    } catch (err) {
      transfer.status = transfer.cancelled ? 'cancelled' : 'failed';
      transfer.speedBps = 0;
      transfer.error = transfer.cancelled
        ? null
        : err instanceof Error
          ? err.message
          : String(err);
      transfer.finishedAt = Date.now();
      emitTransfer(transfer);
    }
  })();

  return publicTransfer(transfer);
}

export function sftpCancelTransfer(transferId) {
  const t = transfers.get(String(transferId || ''));
  if (!t) return { ok: false, error: 'Transfer not found' };
  t.cancelled = true;
  if (typeof t._abort === 'function') {
    t._abort();
  } else if (t.status === 'running' || t.status === 'queued') {
    t.status = 'cancelled';
    t.finishedAt = Date.now();
    emitTransfer(t);
  }
  return { ok: true, transfer: publicTransfer(t) };
}

export function sftpListTransfers() {
  return [...transfers.values()]
    .map(publicTransfer)
    .sort((a, b) => b.startedAt - a.startedAt);
}

export function sftpClearCompletedTransfers() {
  for (const [id, t] of transfers) {
    if (t.status !== 'running' && t.status !== 'queued') {
      transfers.delete(id);
    }
  }
  return { ok: true, transfers: sftpListTransfers() };
}

export function closeAllSftpSessions() {
  for (const session of [...sessions.values()]) {
    closeSessionInternal(session);
  }
}
