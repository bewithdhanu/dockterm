import fs from 'fs';
import os from 'os';
import path from 'path';
import { execFileSync, spawn } from 'child_process';

/**
 * Official Cursor & VS Code opener for both Local folders and Remote-SSH hosts/folders.
 *
 * Uses the officially documented CLI flags & URI schemes:
 * - Local folder: `cursor <path>` / `code <path>`
 * - Remote-SSH folder:
 *     CLI: `cursor --folder-uri vscode-remote://ssh-remote+<alias><absPath>`
 *          (or `--remote ssh-remote+<alias>` when opening home)
 *     URI fallback: `cursor://vscode-remote/ssh-remote+<alias><absPath>`
 *                   `vscode://vscode-remote/ssh-remote+<alias><absPath>`
 */

function cleanEnv() {
  const env = { ...process.env };
  delete env.ELECTRON_RUN_AS_NODE;
  return env;
}

function whichBin(name) {
  try {
    const cmd = process.platform === 'win32' ? 'where' : 'which';
    const out = execFileSync(cmd, [name], { encoding: 'utf8', env: cleanEnv(), timeout: 1500 })
      .trim()
      .split(/\r?\n/)[0];
    return out && fs.existsSync(out) ? out : null;
  } catch {
    return null;
  }
}

function findEditorBinary(editor) {
  const isCursor = editor === 'cursor';
  const cliName = isCursor ? 'cursor' : 'code';

  const onPath = whichBin(cliName);
  if (onPath) return { bin: onPath, appName: isCursor ? 'Cursor' : 'Visual Studio Code' };

  if (process.platform === 'darwin') {
    const candidates = isCursor
      ? [
          '/Applications/Cursor.app/Contents/Resources/app/bin/cursor',
          path.join(os.homedir(), 'Applications/Cursor.app/Contents/Resources/app/bin/cursor'),
        ]
      : [
          '/Applications/Visual Studio Code.app/Contents/Resources/app/bin/code',
          path.join(os.homedir(), 'Applications/Visual Studio Code.app/Contents/Resources/app/bin/code'),
        ];
    for (const c of candidates) {
      if (fs.existsSync(c)) {
        return { bin: c, appName: isCursor ? 'Cursor' : 'Visual Studio Code' };
      }
    }
    const appBundles = isCursor
      ? ['/Applications/Cursor.app', path.join(os.homedir(), 'Applications/Cursor.app')]
      : [
          '/Applications/Visual Studio Code.app',
          path.join(os.homedir(), 'Applications/Visual Studio Code.app'),
        ];
    for (const b of appBundles) {
      if (fs.existsSync(b)) {
        return { bin: null, appBundle: b, appName: isCursor ? 'Cursor' : 'Visual Studio Code' };
      }
    }
  } else if (process.platform === 'win32') {
    const localApp = process.env.LOCALAPPDATA || '';
    const candidates = isCursor
      ? [path.join(localApp, 'Programs', 'cursor', 'resources', 'app', 'bin', 'cursor.cmd')]
      : [path.join(localApp, 'Programs', 'Microsoft VS Code', 'bin', 'code.cmd')];
    for (const c of candidates) {
      if (c && fs.existsSync(c)) {
        return { bin: c, appName: isCursor ? 'Cursor' : 'Visual Studio Code' };
      }
    }
  } else {
    const candidates = isCursor
      ? ['/usr/bin/cursor', '/usr/local/bin/cursor', '/snap/bin/cursor']
      : ['/usr/bin/code', '/usr/local/bin/code', '/snap/bin/code'];
    for (const c of candidates) {
      if (fs.existsSync(c)) {
        return { bin: c, appName: isCursor ? 'Cursor' : 'Visual Studio Code' };
      }
    }
  }

  return null;
}

export function detectInstalledEditors() {
  const cursor = findEditorBinary('cursor');
  const vscode = findEditorBinary('vscode');
  return {
    cursor: Boolean(cursor),
    vscode: Boolean(vscode),
  };
}

function openUriFallback(uri) {
  if (process.platform === 'darwin') {
    const child = spawn('open', [uri], { detached: true, stdio: 'ignore', env: cleanEnv() });
    child.unref();
    return;
  }
  if (process.platform === 'win32') {
    const child = spawn('cmd', ['/c', 'start', '', uri], { detached: true, stdio: 'ignore', env: cleanEnv() });
    child.unref();
    return;
  }
  const child = spawn('xdg-open', [uri], { detached: true, stdio: 'ignore', env: cleanEnv() });
  child.unref();
}

function encodePosixPath(p) {
  return String(p || '')
    .split('/')
    .map((seg) => encodeURIComponent(seg))
    .join('/');
}

export function openInExternalEditor({
  editor = 'cursor',
  alias = null,
  remotePath = null,
  localPath = null,
} = {}) {
  const kind = editor === 'vscode' ? 'vscode' : 'cursor';
  const found = findEditorBinary(kind);
  if (!found) {
    throw new Error(
      `${kind === 'cursor' ? 'Cursor' : 'VS Code'} was not found on this machine.`
    );
  }

  const spawnDetached = (bin, args) => {
    const child = spawn(bin, args, {
      detached: true,
      stdio: 'ignore',
      env: cleanEnv(),
      shell: process.platform === 'win32' && bin.toLowerCase().endsWith('.cmd'),
    });
    child.unref();
  };

  // Remote-SSH host/folder
  if (alias && String(alias).trim()) {
    const hostAlias = String(alias).trim();
    const rawRemote = typeof remotePath === 'string' ? remotePath.trim() : '';
    const isAbs = rawRemote.startsWith('/');
    const remoteAuthority = `ssh-remote+${encodeURIComponent(hostAlias)}`;

    if (isAbs) {
      const folderUri = `vscode-remote://${remoteAuthority}${encodePosixPath(rawRemote)}`;
      if (found.bin) {
        spawnDetached(found.bin, ['--folder-uri', folderUri]);
        return { ok: true, editor: kind, mode: 'remote', target: folderUri };
      }
      const scheme = kind === 'cursor' ? 'cursor' : 'vscode';
      const deepUri = `${scheme}://vscode-remote/${remoteAuthority}${encodePosixPath(rawRemote)}`;
      openUriFallback(deepUri);
      return { ok: true, editor: kind, mode: 'remote', target: deepUri };
    }

    // No absolute path (e.g. home `~`): open Remote-SSH window attached to host alias
    if (found.bin) {
      spawnDetached(found.bin, ['--remote', `ssh-remote+${hostAlias}`]);
      return { ok: true, editor: kind, mode: 'remote', target: `ssh-remote+${hostAlias}` };
    }
    const scheme = kind === 'cursor' ? 'cursor' : 'vscode';
    const deepUri = `${scheme}://vscode-remote/${remoteAuthority}/`;
    openUriFallback(deepUri);
    return { ok: true, editor: kind, mode: 'remote', target: deepUri };
  }

  // Local folder
  if (localPath && String(localPath).trim()) {
    const resolved = path.resolve(String(localPath).trim());
    if (found.bin) {
      spawnDetached(found.bin, [resolved]);
      return { ok: true, editor: kind, mode: 'local', target: resolved };
    }
    if (process.platform === 'darwin' && found.appBundle) {
      spawnDetached('open', ['-a', found.appBundle, resolved]);
      return { ok: true, editor: kind, mode: 'local', target: resolved };
    }
  }

  throw new Error('Either alias (remote SSH host) or localPath is required.');
}
