import fs from 'fs';
import os from 'os';
import path from 'path';
import { execFile } from 'child_process';
import { promisify } from 'util';
import { withSshBatchSession } from './sshSessionIdentity.js';

const execFileAsync = promisify(execFile);

/**
 * Built-In SSH Key Manager:
 * - Lists keys in ~/.ssh with key type, bits, SHA256 fingerprint, permissions check, and public key
 * - Generates new Ed25519 or RSA 4096 key pairs via ssh-keygen
 * - Fixes overly-broad private key permissions (chmod 600)
 * - Deploys public keys to remote hosts (idempotent ssh-copy-id over withSshBatchSession)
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

function isSafeKeyName(name) {
  return /^[A-Za-z0-9._-]+$/.test(name) && !name.includes('..') && name.length <= 80;
}

async function inspectFingerprint(filePath) {
  try {
    const { stdout } = await execFileAsync('ssh-keygen', ['-lf', filePath], {
      timeout: 4000,
    });
    const line = String(stdout || '').trim().split(/\r?\n/)[0] || '';
    // Format: "<bits> <SHA256:...> <comment> (<TYPE>)"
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

function looksLikePrivateKey(filePath) {
  try {
    const fd = fs.openSync(filePath, 'r');
    const buf = Buffer.alloc(128);
    const n = fs.readSync(fd, buf, 0, 128, 0);
    fs.closeSync(fd);
    const head = buf.subarray(0, n).toString('utf8');
    return /-----BEGIN [A-Z0-9 ]*PRIVATE KEY-----/.test(head);
  } catch {
    return false;
  }
}

export async function listSshKeys() {
  const dir = sshDir();
  if (!fs.existsSync(dir)) {
    return { dir, keys: [] };
  }
  const names = fs.readdirSync(dir);
  const skip = new Set([
    'config',
    'known_hosts',
    'known_hosts.old',
    'authorized_keys',
    'shippets',
    'environment',
    'rc',
  ]);

  const seen = new Set();
  const candidates = [];
  for (const name of names) {
    if (skip.has(name) || name.startsWith('config.bak.') || name.startsWith('.')) {
      continue;
    }
    const base = name.endsWith('.pub') ? name.slice(0, -4) : name;
    if (seen.has(base)) continue;
    const privPath = path.join(dir, base);
    const pubPath = path.join(dir, `${base}.pub`);
    const hasPriv = fs.existsSync(privPath) && fs.statSync(privPath).isFile() && looksLikePrivateKey(privPath);
    const hasPub = fs.existsSync(pubPath) && fs.statSync(pubPath).isFile();
    if (!hasPriv && !hasPub) continue;
    seen.add(base);
    candidates.push({ name: base, privPath: hasPriv ? privPath : null, pubPath: hasPub ? pubPath : null });
  }

  const keys = [];
  for (const item of candidates) {
    const inspectTarget = item.pubPath || item.privPath;
    const fp = await inspectFingerprint(inspectTarget);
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

    keys.push({
      name: item.name,
      privatePath: item.privPath,
      publicPath: item.pubPath,
      type: fp.type,
      bits: fp.bits,
      fingerprint: fp.fingerprint,
      comment: fp.comment,
      publicKey,
      perm,
      permWarning,
      modified,
    });
  }

  keys.sort((a, b) => a.name.localeCompare(b.name, undefined, { sensitivity: 'base' }));
  return { dir, keys };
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

export async function fixSshKeyPermissions(name) {
  const cleanName = String(name || '').trim();
  if (!cleanName || !isSafeKeyName(cleanName)) {
    throw new Error('Invalid key name');
  }
  const filePath = path.join(sshDir(), cleanName);
  if (!fs.existsSync(filePath)) {
    throw new Error('Key file not found');
  }
  fs.chmodSync(filePath, 0o600);
  return listSshKeys();
}

export async function copySshKeyToHost({
  keyName,
  alias,
  useTailscale = false,
} = {}) {
  const cleanName = String(keyName || '').trim();
  if (!cleanName || !isSafeKeyName(cleanName)) {
    throw new Error('Invalid key name');
  }
  const pubPath = path.join(sshDir(), `${cleanName}.pub`);
  if (!fs.existsSync(pubPath)) {
    throw new Error(`Public key not found: ${cleanName}.pub`);
  }
  const pubKey = fs.readFileSync(pubPath, 'utf8').trim();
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
      const { stdout } = await execFileAsync(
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
    keyName: cleanName,
  };
}
