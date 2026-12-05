import fs from 'fs';
import os from 'os';
import path from 'path';
import { randomUUID } from 'crypto';
import { execFileSync, spawn } from 'child_process';
import { sftpReadText, sftpWriteText } from './sftpManager.js';

/**
 * "Edit in Local Editor" with Auto-Upload on Save:
 * - Downloads remote text/config file to a 0700 temp folder
 * - Launches the user's preferred local editor (VS Code, Cursor, Zed, or OS default)
 * - Watches the temp file and streams every Cmd+S save straight back over SFTP
 */

/** @type {Map<string, any>} */
const watches = new Map();
/** @type {Set<(list: any[]) => void>} */
const listeners = new Set();

export function onLocalEditChange(fn) {
  listeners.add(fn);
  return () => listeners.delete(fn);
}

function publicWatch(w) {
  return {
    id: w.id,
    sessionId: w.sessionId,
    alias: w.alias,
    remotePath: w.remotePath,
    fileName: w.fileName,
    localPath: w.localPath,
    editor: w.editor,
    status: w.status, // watching | uploading | synced | error
    lastSyncedAt: w.lastSyncedAt,
    syncCount: w.syncCount,
    error: w.error,
  };
}

function notify() {
  const list = listLocalEdits();
  for (const fn of listeners) {
    try {
      fn(list);
    } catch {
      /* ignore */
    }
  }
}

function commandExists(bin) {
  try {
    const finder = process.platform === 'win32' ? 'where' : 'which';
    execFileSync(finder, [bin], { stdio: 'ignore' });
    return true;
  } catch {
    return false;
  }
}

function resolveEditorLaunch(localPath, preferred = 'auto') {
  const pref = String(preferred || 'auto').toLowerCase();
  const tryOrder =
    pref === 'cursor'
      ? ['cursor', 'code', 'zed', 'system']
      : pref === 'code'
        ? ['code', 'cursor', 'zed', 'system']
        : pref === 'zed'
          ? ['zed', 'cursor', 'code', 'system']
          : pref === 'system'
            ? ['system']
            : ['cursor', 'code', 'zed', 'system'];

  for (const candidate of tryOrder) {
    if (candidate === 'system') {
      if (process.platform === 'darwin') {
        return { label: 'Default App', bin: 'open', args: [localPath] };
      }
      if (process.platform === 'win32') {
        return { label: 'Default App', bin: 'cmd', args: ['/c', 'start', '', localPath] };
      }
      return { label: 'Default App', bin: 'xdg-open', args: [localPath] };
    }
    if (commandExists(candidate)) {
      const label =
        candidate === 'code'
          ? 'VS Code'
          : candidate === 'cursor'
            ? 'Cursor'
            : 'Zed';
      return { label, bin: candidate, args: [localPath] };
    }
  }

  return { label: 'Default App', bin: 'open', args: [localPath] };
}

function safeFileName(name) {
  return String(name || 'file.txt').replace(/[^A-Za-z0-9._-]/g, '_');
}

export async function openRemoteInLocalEditor({
  sessionId,
  alias = 'remote',
  remotePath,
  editor = 'auto',
} = {}) {
  if (!sessionId) {
    throw new Error('Remote SFTP session is required');
  }
  const file = await sftpReadText({ sessionId, path: remotePath });
  const baseDir = path.join(os.tmpdir(), 'dockterm-sftp-edit');
  fs.mkdirSync(baseDir, { recursive: true, mode: 0o700 });
  const id = randomUUID().slice(0, 12);
  const subDir = path.join(baseDir, id);
  fs.mkdirSync(subDir, { recursive: true, mode: 0o700 });
  const fileName = safeFileName(file.name || path.posix.basename(file.path));
  const localPath = path.join(subDir, fileName);
  fs.writeFileSync(localPath, file.content, { mode: 0o600 });

  const launch = resolveEditorLaunch(localPath, editor);
  const child = spawn(launch.bin, launch.args, {
    detached: true,
    stdio: 'ignore',
    windowsHide: true,
  });
  child.unref();

  let lastContent = file.content;
  let debounceTimer = null;

  const entry = {
    id,
    sessionId,
    alias,
    remotePath: file.path,
    fileName,
    localPath,
    subDir,
    editor: launch.label,
    status: 'watching',
    lastSyncedAt: null,
    syncCount: 0,
    error: null,
    watcher: null,
  };

  const syncUp = async () => {
    if (!watches.has(id)) return;
    let content;
    try {
      content = fs.readFileSync(localPath, 'utf8');
    } catch {
      return;
    }
    if (content === lastContent) return;
    entry.status = 'uploading';
    entry.error = null;
    notify();
    try {
      await sftpWriteText({
        sessionId: entry.sessionId,
        path: entry.remotePath,
        content,
      });
      lastContent = content;
      entry.status = 'synced';
      entry.lastSyncedAt = Date.now();
      entry.syncCount += 1;
      entry.error = null;
    } catch (err) {
      entry.status = 'error';
      entry.error = err instanceof Error ? err.message : String(err);
    }
    notify();
  };

  // Watch parent directory so atomic-save editors (VS Code / vim / Cursor) trigger reliably.
  entry.watcher = fs.watch(subDir, (_event, changedName) => {
    if (changedName && changedName !== fileName) return;
    if (debounceTimer) clearTimeout(debounceTimer);
    debounceTimer = setTimeout(() => {
      void syncUp();
    }, 350);
  });

  watches.set(id, entry);
  notify();
  return { watch: publicWatch(entry), watches: listLocalEdits() };
}

export function listLocalEdits() {
  return [...watches.values()].map(publicWatch);
}

export function stopLocalEdit(id) {
  const entry = watches.get(String(id || ''));
  if (!entry) return { ok: true, watches: listLocalEdits() };
  try {
    entry.watcher?.close();
  } catch {
    /* ignore */
  }
  try {
    fs.rmSync(entry.subDir, { recursive: true, force: true });
  } catch {
    /* ignore */
  }
  watches.delete(entry.id);
  notify();
  return { ok: true, watches: listLocalEdits() };
}

export function stopAllLocalEdits() {
  for (const id of [...watches.keys()]) {
    stopLocalEdit(id);
  }
}
