import fs from 'fs';
import os from 'os';
import path from 'path';
import { execFile } from 'child_process';
import { promisify } from 'util';
import { execFileWithInput, withSshBatchSession } from './sshSessionIdentity.js';
import { listSshHosts } from './sshConfig.js';

const execFileAsync = promisify(execFile);

/**
 * Built-In SSH Key Manager:
 * - Recursively scans ~/.ssh (up to depth 3) AND discovers every unique IdentityFile
 *   referenced in ~/.ssh/config (e.g. ~/keys/*.pem, ~/Downloads/*.pem)
 * - Reports key type, bits, SHA256 fingerprint, permissions check, host usage, and public key
 * - Generates new Ed25519 or RSA 4096 key pairs via ssh-keygen
 * - Fixes overly-broad private key permissions (chmod 600) by key path
 * - Derives public keys on demand for .pem private keys (ssh-keygen -y) and deploys via ssh-copy-id
 */

function sshDir() {
  return process.env.DOCKTERM_SSH_DIR || path.join(os.homedir(), '.ssh');
}

function ensureSshDir() {
  const dir = sshDir();
  fs.mkdirSync(dir, { recursive: true, mode: 0o700 });
  try {
    fs.chmodSync(dir, 0o700);
  } catch {
    /* ignore */
  }
  return dir;
}

function modeOctal(mode) {
  return `0${(mode & 0o777).toString(8).padStart(3, '0')}`;
}

function collapseHome(p) {
  const home = os.homedir();
  if (!p) return '';
  if (p === home) return '~';
  if (p.startsWith(home + path.sep)) return `~${p.slice(home.length)}`;
  return p;
}

function isSafeKeyName(name) {
  return /^[A-Za-z0-9._-]+$/.test(name) && !name.includes('..') && name.length <= 80;
}

function looksLikePrivateKey(filePath) {
  try {
    const fd = fs.openSync(filePath, 'r');
    const buf = Buffer.alloc(192);
    const n = fs.readSync(fd, buf, 0, 192, 0);
    fs.closeSync(fd);
    const head = buf.subarray(0, n).toString('utf8');
    return /-----BEGIN [A-Z0-9 ]*PRIVATE KEY-----/.test(head);
  } catch {
    return false;
  }
}

async function inspectFingerprint(filePath) {
  try {
    const { stdout } = await execFileAsync('ssh-keygen', ['-lf', filePath], {
      timeout: 3500,
    });
    const line = String(stdout || '').trim().split(/\r?\n/)[0] || '';
    const m = line.match(/^(\d+)\s+(\S+)\s+(.*?)\s+\(([^)]+)\)$/);
    if (m) {
      return {
        bits: Number(m[1]),
        fingerprint: m[2],
        comment: m[3] === 'no comment' ? '' : m[3],
        type: m[4],
      };
    }
    return { bits: null, fingerprint: line, comment: '', type: 'SSH' };
  } catch {
    return { bits: null, fingerprint: '', comment: '', type: 'SSH' };
  }
}

function walkSshDir(dir, depth = 0, out = []) {
  if (depth > 3 || !fs.existsSync(dir)) return out;
  let entries;
  try {
    entries = fs.readdirSync(dir, { withFileTypes: true });
  } catch {
    return out;
  }
  const skip = new Set([
    'config',
    'known_hosts',
    'known_hosts.old',
    'authorized_keys',
    'shippets',
    'environment',
    'rc',
  ]);
  for (const ent of entries) {
    if (ent.name.startsWith('.') || ent.name.startsWith('config.bak.')) continue;
    if (depth === 0 && skip.has(ent.name)) continue;
    const full = path.join(dir, ent.name);
    if (ent.isDirectory()) {
      walkSshDir(full, depth + 1, out);
    } else if (ent.isFile() || ent.isSymbolicLink()) {
      out.push(full);
    }
  }
  return out;
}

function canonicalKeyPath(filePath) {
  try {
    return fs.realpathSync(filePath);
  } catch {
    return path.resolve(filePath);
  }
}

function discoverKeyCandidates() {
  const rootSsh = sshDir();
  const byCanon = new Map();

  const register = (privPath, pubPath, source, hostAlias = null) => {
    const primary = privPath || pubPath;
    if (!primary) return;
    const canon = canonicalKeyPath(primary);
    const existing = byCanon.get(canon);
    if (existing) {
      if (privPath && !existing.privPath) existing.privPath = privPath;
      if (pubPath && !existing.pubPath) existing.pubPath = pubPath;
      if (source === 'ssh-dir') existing.source = 'ssh-dir';
      if (hostAlias && !existing.usedByHosts.includes(hostAlias)) {
        existing.usedByHosts.push(hostAlias);
      }
      return;
    }
    byCanon.set(canon, {
      id: canon,
      name: path.basename(primary).replace(/\.pub$/, ''),
      privPath: privPath || null,
      pubPath: pubPath || null,
      source,
      usedByHosts: hostAlias ? [hostAlias] : [],
    });
  };

  // 1) Recursively scan ~/.ssh
  const sshFiles = walkSshDir(rootSsh);
  const visitedBases = new Set();
  for (const full of sshFiles) {
    const base = full.endsWith('.pub') ? full.slice(0, -4) : full;
    if (visitedBases.has(base)) continue;
    visitedBases.add(base);
    const hasPriv =
      fs.existsSync(base) &&
      fs.statSync(base).isFile() &&
      looksLikePrivateKey(base);
    const pubFull = `${base}.pub`;
    const hasPub = fs.existsSync(pubFull) && fs.statSync(pubFull).isFile();
    if (!hasPriv && !hasPub) continue;
    register(hasPriv ? base : null, hasPub ? pubFull : null, 'ssh-dir');
  }

  // 2) Discover all IdentityFile paths from ~/.ssh/config (when not using isolated test SSH dir)
  if (!process.env.DOCKTERM_SSH_DIR) {
    let hosts = [];
    try {
      hosts = listSshHosts();
    } catch {
      hosts = [];
    }
    for (const host of hosts) {
      const idPath = host?.identityFile ? String(host.identityFile).trim() : '';
      if (!idPath) continue;
      const resolved = path.resolve(idPath);
      const exists = fs.existsSync(resolved);
      const isFile = exists && (() => {
        try {
          return fs.statSync(resolved).isFile();
        } catch {
          return false;
        }
      })();
      const base = resolved.endsWith('.pub') ? resolved.slice(0, -4) : resolved;
      const pubFull = resolved.endsWith('.pub') ? resolved : `${resolved}.pub`;
      const hasPub = fs.existsSync(pubFull) && (() => {
        try {
          return fs.statSync(pubFull).isFile();
        } catch {
          return false;
        }
      })();
      const hasPriv = isFile && !resolved.endsWith('.pub');
      if (!hasPriv && !hasPub) continue;
      const inSsh =
        resolved === rootSsh || resolved.startsWith(rootSsh + path.sep);
      register(
        hasPriv ? base : null,
        hasPub ? pubFull : null,
        inSsh ? 'ssh-dir' : 'ssh-config',
        host.alias
      );
    }
  }

  return [...byCanon.values()];
}

async function runWithConcurrency(items, limit, fn) {
  const results = new Array(items.length);
  let cursor = 0;
  async function worker() {
    while (cursor < items.length) {
      const idx = cursor;
      cursor += 1;
      results[idx] = await fn(items[idx], idx);
    }
  }
  await Promise.all(
    Array.from({ length: Math.min(limit, Math.max(1, items.length)) }, () => worker())
  );
  return results;
}

export async function listSshKeys() {
  const dir = sshDir();
  const candidates = discoverKeyCandidates();

  const keys = await runWithConcurrency(candidates, 8, async (item) => {
    const inspectTarget = item.pubPath || item.privPath;
    const fp = inspectTarget
      ? await inspectFingerprint(inspectTarget)
      : { bits: null, fingerprint: '', comment: '', type: 'SSH' };

    let publicKey = '';
    if (item.pubPath) {
      try {
        publicKey = fs.readFileSync(item.pubPath, 'utf8').trim();
      } catch {
        publicKey = '';
      }
    }

    let perm = null;
    let permWarning = false;
    let modified = 0;
    if (item.privPath) {
      try {
        const st = fs.statSync(item.privPath);
        modified = Math.floor(st.mtimeMs);
        perm = modeOctal(st.mode);
        if (process.platform !== 'win32' && (st.mode & 0o077) !== 0) {
          permWarning = true;
        }
      } catch {
        /* ignore */
      }
    } else if (item.pubPath) {
      try {
        modified = Math.floor(fs.statSync(item.pubPath).mtimeMs);
      } catch {
        /* ignore */
      }
    }

    const displayPath = collapseHome(item.privPath || item.pubPath || '');
    return {
      id: item.id,
      name: item.name,
      source: item.source,
      privatePath: item.privPath,
      publicPath: item.pubPath,
      displayPath,
      usedByHosts: item.usedByHosts.sort((a, b) =>
        a.localeCompare(b, undefined, { sensitivity: 'base' })
      ),
      type: fp.type,
      bits: fp.bits,
      fingerprint: fp.fingerprint,
      comment: fp.comment,
      publicKey,
      hasPublicKey: Boolean(publicKey || item.privPath),
      perm,
      permWarning,
      modified,
    };
  });

  keys.sort((a, b) => {
    if (a.source !== b.source) return a.source === 'ssh-dir' ? -1 : 1;
    if (a.usedByHosts.length !== b.usedByHosts.length) {
      return b.usedByHosts.length - a.usedByHosts.length;
    }
    return a.name.localeCompare(b.name, undefined, { sensitivity: 'base' });
  });

  return { dir, keys };
}

function findAllowedKey(identifier) {
  const raw = String(identifier || '').trim();
  if (!raw) throw new Error('Key identifier is required');
  const candidates = discoverKeyCandidates();
  return (
    candidates.find(
      (c) =>
        c.id === raw ||
        c.privPath === raw ||
        c.pubPath === raw ||
        c.name === raw
    ) || null
  );
}

export async function readOrDerivePublicKey(identifier) {
  const found = findAllowedKey(identifier);
  if (!found) throw new Error('SSH key not found');

  if (found.pubPath && fs.existsSync(found.pubPath)) {
    const pub = fs.readFileSync(found.pubPath, 'utf8').trim();
    if (pub) return { ok: true, publicKey: pub, derived: false };
  }

  if (!found.privPath || !fs.existsSync(found.privPath)) {
    throw new Error('Private key file not found');
  }

  // Derive public key from private key without hanging on passphrases.
  try {
    const { stdout } = await execFileAsync('ssh-keygen', ['-y', '-P', '', '-f', found.privPath], {
      timeout: 5000,
    });
    const pub = String(stdout || '').trim();
    if (!pub) throw new Error('Could not derive public key');
    return { ok: true, publicKey: pub, derived: true };
  } catch (err) {
    const msg = String(err?.stderr || err?.message || '');
    if (/bad permissions|unprotected private key/i.test(msg)) {
      throw new Error('Private key permissions are too open for OpenSSH. Click "Fix to 0600" first.');
    }
    if (/incorrect passphrase|bad passphrase/i.test(msg)) {
      throw new Error('This private key is encrypted with a passphrase and has no .pub file.');
    }
    throw new Error(msg.trim() || 'Could not extract public key from private key');
  }
}

export async function generateSshKey({
  name,
  type = 'ed25519',
  comment = '',
  passphrase = '',
} = {}) {
  const cleanName = String(name || '').trim();
  if (!cleanName || !isSafeKeyName(cleanName)) {
    throw new Error('Key name must contain only letters, numbers, dots, hyphens, or underscores');
  }
  const keyType = String(type || 'ed25519').toLowerCase() === 'rsa' ? 'rsa' : 'ed25519';
  const dir = ensureSshDir();
  const dest = path.join(dir, cleanName);
  if (fs.existsSync(dest) || fs.existsSync(`${dest}.pub`)) {
    throw new Error(`A key named "${cleanName}" already exists in ~/.ssh`);
  }

  const args = ['-t', keyType];
  if (keyType === 'rsa') args.push('-b', '4096');
  args.push('-f', dest, '-N', String(passphrase || ''));
  if (comment && String(comment).trim()) {
    args.push('-C', String(comment).trim().slice(0, 120));
  }

  await execFileAsync('ssh-keygen', args, { timeout: 15000 });
  try {
    fs.chmodSync(dest, 0o600);
    fs.chmodSync(`${dest}.pub`, 0o644);
  } catch {
    /* ignore */
  }

  return listSshKeys();
}

export async function fixSshKeyPermissions(identifier) {
  const found = findAllowedKey(identifier);
  if (!found?.privPath || !fs.existsSync(found.privPath)) {
    throw new Error('Private key file not found');
  }
  fs.chmodSync(found.privPath, 0o600);
  return listSshKeys();
}

export async function copySshKeyToHost({
  keyId,
  keyName,
  alias,
  useTailscale = false,
} = {}) {
  const { publicKey: pubKey } = await readOrDerivePublicKey(keyId || keyName);
  if (!pubKey || pubKey.includes('\n') || !/^ssh-|^ecdsa-|^sk-/.test(pubKey)) {
    throw new Error('Invalid OpenSSH public key format');
  }

  const b64 = Buffer.from(pubKey, 'utf8').toString('base64');
  const script = `
set -e
mkdir -p ~/.ssh && chmod 700 ~/.ssh
touch ~/.ssh/authorized_keys && chmod 600 ~/.ssh/authorized_keys
PUBKEY="$(printf '%s' '${b64}' | base64 -d 2>/dev/null || printf '%s' '${b64}' | base64 -D)"
if grep -qxF "$PUBKEY" ~/.ssh/authorized_keys 2>/dev/null; then
  echo "__ALREADY_PRESENT__"
else
  printf '%s\n' "$PUBKEY" >> ~/.ssh/authorized_keys
  echo "__DEPLOYED__"
fi
`;

  const result = await withSshBatchSession(
    alias,
    async ({ target, sshBin, identityArgs }) => {
      const { stdout } = await execFileWithInput(
        sshBin,
        [
          '-o',
          'BatchMode=yes',
          '-o',
          'ConnectTimeout=12',
          ...identityArgs,
          target,
          'sh -s',
        ],
        {
          timeout: 15000,
          input: `${script}\n`,
        }
      );
      return String(stdout || '');
    },
    { useTailscale: Boolean(useTailscale) }
  );

  return {
    ok: true,
    alreadyPresent: result.includes('__ALREADY_PRESENT__'),
    alias,
    keyName: keyName || keyId,
  };
}
