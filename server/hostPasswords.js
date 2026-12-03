import fs from 'fs';
import os from 'os';
import path from 'path';
import { createCipheriv, createDecipheriv, randomBytes } from 'crypto';
import { fileURLToPath } from 'url';

/**
 * Saved SSH passwords for DockTerm hosts.
 * Stored next to ~/.ssh/config, mode 0600. OpenSSH does not read this file.
 *
 * When DOCKTERM_VAULT_KEY (32-byte hex, protected by Electron safeStorage) is
 * present, the store is encrypted at rest with AES-256-GCM (v2). Legacy v1
 * plaintext entries are migrated automatically on first access.
 */

const VAULT_VERSION = 2;
const VAULT_ALG = 'aes-256-gcm';

function storePath() {
  if (process.env.DOCKTERM_PASSWORD_FILE) {
    return process.env.DOCKTERM_PASSWORD_FILE;
  }
  return path.join(os.homedir(), '.ssh', 'dockterm-passwords.json');
}

function getVaultKey() {
  const hex = String(process.env.DOCKTERM_VAULT_KEY || '').trim();
  if (!/^[0-9a-f]{64}$/i.test(hex)) return null;
  return Buffer.from(hex, 'hex');
}

function isEncryptedEnvelope(obj) {
  return Boolean(
    obj &&
      typeof obj === 'object' &&
      !Array.isArray(obj) &&
      obj.version === VAULT_VERSION &&
      obj.alg === VAULT_ALG &&
      typeof obj.iv === 'string' &&
      typeof obj.tag === 'string' &&
      typeof obj.ciphertext === 'string'
  );
}

function encryptPayload(data, key) {
  const iv = randomBytes(12);
  const cipher = createCipheriv(VAULT_ALG, key, iv);
  const plaintext = Buffer.from(JSON.stringify(data), 'utf8');
  const ciphertext = Buffer.concat([cipher.update(plaintext), cipher.final()]);
  const tag = cipher.getAuthTag();
  return {
    version: VAULT_VERSION,
    alg: VAULT_ALG,
    iv: iv.toString('base64'),
    tag: tag.toString('base64'),
    ciphertext: ciphertext.toString('base64'),
  };
}

function decryptPayload(envelope, key) {
  const iv = Buffer.from(envelope.iv, 'base64');
  const tag = Buffer.from(envelope.tag, 'base64');
  const ciphertext = Buffer.from(envelope.ciphertext, 'base64');
  const decipher = createDecipheriv(VAULT_ALG, key, iv);
  decipher.setAuthTag(tag);
  const plaintext = Buffer.concat([
    decipher.update(ciphertext),
    decipher.final(),
  ]).toString('utf8');
  const parsed = JSON.parse(plaintext);
  return parsed && typeof parsed === 'object' && !Array.isArray(parsed)
    ? parsed
    : {};
}

function writeRawJson(file, payload) {
  fs.mkdirSync(path.dirname(file), { recursive: true, mode: 0o700 });
  const tmp = `${file}.${process.pid}.tmp`;
  fs.writeFileSync(tmp, JSON.stringify(payload), { mode: 0o600 });
  fs.renameSync(tmp, file);
  try {
    fs.chmodSync(file, 0o600);
  } catch {
    /* Windows */
  }
}

function readRawFile() {
  const file = storePath();
  if (!fs.existsSync(file)) return null;
  const parsed = JSON.parse(fs.readFileSync(file, 'utf8'));
  return parsed && typeof parsed === 'object' && !Array.isArray(parsed)
    ? parsed
    : null;
}

function backupLockedVault(file) {
  try {
    if (!fs.existsSync(file)) return;
    const backup = `${file}.locked.${Date.now()}.bak`;
    fs.copyFileSync(file, backup);
    try {
      fs.chmodSync(backup, 0o600);
    } catch {
      /* Windows */
    }
  } catch {
    /* ignore backup errors */
  }
}

function readStore({ throwIfLocked = false, resetIfKeyMismatch = false } = {}) {
  const key = getVaultKey();
  let raw;
  try {
    raw = readRawFile();
  } catch {
    return {};
  }
  if (!raw) return {};

  if (isEncryptedEnvelope(raw)) {
    if (!key) {
      if (throwIfLocked) {
        throw new Error(
          'Saved passwords are encrypted by the desktop app vault; manage them from DockTerm desktop.'
        );
      }
      return {};
    }
    try {
      return decryptPayload(raw, key);
    } catch {
      if (resetIfKeyMismatch) {
        backupLockedVault(storePath());
        return {};
      }
      if (throwIfLocked) {
        throw new Error('Could not decrypt saved SSH passwords');
      }
      return {};
    }
  }

  // Legacy v1 plaintext map: transparently migrate to encrypted v2 when key is available.
  if (key && Object.keys(raw).length > 0) {
    try {
      writeStore(raw);
    } catch {
      /* ignore migration write error on read */
    }
  }
  return raw;
}

function writeStore(data) {
  const file = storePath();
  const key = getVaultKey();
  if (key) {
    writeRawJson(file, encryptPayload(data, key));
    return;
  }
  // Never overwrite an encrypted v2 vault with unencrypted data.
  try {
    const existing = readRawFile();
    if (isEncryptedEnvelope(existing)) {
      throw new Error(
        'Saved passwords are encrypted by the desktop app vault; manage them from DockTerm desktop.'
      );
    }
  } catch (err) {
    if (err instanceof Error && /desktop app vault/i.test(err.message)) {
      throw err;
    }
  }
  writeRawJson(file, data);
}

function keyFor(sshAlias) {
  return String(sshAlias || '').trim();
}

export function getHostPassword(sshAlias) {
  const key = keyFor(sshAlias);
  if (!key) return null;
  const value = readStore()[key];
  return typeof value === 'string' && value ? value : null;
}

export function hasHostPassword(sshAlias) {
  return Boolean(getHostPassword(sshAlias));
}

export function setHostPassword(sshAlias, password) {
  const key = keyFor(sshAlias);
  const secret = String(password ?? '');
  if (!key) throw new Error('Host is required');
  if (!secret) throw new Error('Password is required');
  if (/[\r\n\0]/.test(secret)) {
    throw new Error('Password cannot contain line breaks');
  }
  const data = readStore({ throwIfLocked: true, resetIfKeyMismatch: true });
  data[key] = secret;
  writeStore(data);
}

export function deleteHostPassword(sshAlias) {
  const key = keyFor(sshAlias);
  if (!key) return;
  const data = readStore({ throwIfLocked: false });
  if (!(key in data)) return;
  delete data[key];
  writeStore(data);
}

export function renameHostPassword(fromAlias, toAlias) {
  const from = keyFor(fromAlias);
  const to = keyFor(toAlias);
  if (!from || !to || from === to) return;
  const data = readStore({ throwIfLocked: false });
  if (!(from in data)) return;
  data[to] = data[from];
  delete data[from];
  writeStore(data);
}

function selfCheck() {
  const file = path.join(os.tmpdir(), `dockterm-pw-${process.pid}.json`);
  const prevFile = process.env.DOCKTERM_PASSWORD_FILE;
  const prevKey = process.env.DOCKTERM_VAULT_KEY;
  process.env.DOCKTERM_PASSWORD_FILE = file;
  process.env.DOCKTERM_VAULT_KEY = randomBytes(32).toString('hex');
  try {
    // 1) Encrypted round-trip
    setHostPassword('web', 's3cret');
    const disk = fs.readFileSync(file, 'utf8');
    if (disk.includes('s3cret') || disk.includes('"web"')) {
      throw new Error('password file leaked plaintext on disk');
    }
    if (getHostPassword('web') !== 's3cret') {
      throw new Error('password round-trip failed');
    }
    if ((fs.statSync(file).mode & 0o777) !== 0o600 && process.platform !== 'win32') {
      throw new Error('password file is not mode 600');
    }
    renameHostPassword('web', 'web2');
    if (getHostPassword('web2') !== 's3cret' || getHostPassword('web')) {
      throw new Error('password rename failed');
    }
    deleteHostPassword('web2');
    if (hasHostPassword('web2')) throw new Error('password delete failed');

    // 2) Legacy plaintext migration
    fs.writeFileSync(file, JSON.stringify({ legacy: 'oldpass' }), { mode: 0o600 });
    if (getHostPassword('legacy') !== 'oldpass') {
      throw new Error('legacy plaintext read failed');
    }
    const migrated = fs.readFileSync(file, 'utf8');
    if (migrated.includes('oldpass')) {
      throw new Error('legacy plaintext was not migrated to encrypted v2');
    }

    // 3) Locked vault refuses overwrite when key missing
    const savedKey = process.env.DOCKTERM_VAULT_KEY;
    delete process.env.DOCKTERM_VAULT_KEY;
    let lockedBlocked = false;
    try {
      setHostPassword('other', 'nope');
    } catch {
      lockedBlocked = true;
    }
    process.env.DOCKTERM_VAULT_KEY = savedKey;
    if (!lockedBlocked) {
      throw new Error('locked vault should block writes without key');
    }
    if (getHostPassword('legacy') !== 'oldpass') {
      throw new Error('locked vault data was corrupted');
    }

    console.log('hostPasswords self-check ok');
  } finally {
    if (prevFile === undefined) delete process.env.DOCKTERM_PASSWORD_FILE;
    else process.env.DOCKTERM_PASSWORD_FILE = prevFile;
    if (prevKey === undefined) delete process.env.DOCKTERM_VAULT_KEY;
    else process.env.DOCKTERM_VAULT_KEY = prevKey;
    try {
      fs.unlinkSync(file);
    } catch {
      /* ignore */
    }
  }
}

if (process.argv[1] && path.resolve(process.argv[1]) === fileURLToPath(import.meta.url)) {
  selfCheck();
}
