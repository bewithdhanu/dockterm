import { execFile, spawn } from 'child_process';
import os from 'os';
import path from 'path';
import { PassThrough, Writable } from 'stream';
import { promisify } from 'util';
import { resolveDockerBin } from './localContainers.js';
import { resolveSshConnectTarget } from './sshConfig.js';
import { getTailscaleSshProxyArgs } from './tailscale.js';
import {
  getActiveSshControlSocket,
  prepareIdentityForAlias,
  resolveSshBin,
  sshIdentityArgs,
  withSshBatchSession,
} from './sshSessionIdentity.js';

const execFileAsync = promisify(execFile);

const S_IFDIR = 0o040000;
const S_IFLNK = 0o120000;
const S_IFREG = 0o100000;

function cleanEnv() {
  const env = { ...process.env };
  delete env.ELECTRON_RUN_AS_NODE;
  if (process.platform !== 'win32') {
    const home = os.homedir();
    const extra = [
      '/opt/homebrew/bin',
      '/usr/local/bin',
      '/Applications/Docker.app/Contents/Resources/bin',
      '/Applications/OrbStack.app/Contents/MacOS/xbin',
      path.join(home, '.orbstack', 'bin'),
      path.join(home, '.rd', 'bin'),
      path.join(home, '.docker', 'bin'),
    ];
    const parts = String(env.PATH || '').split(':').filter(Boolean);
    const seen = new Set(parts);
    for (const dir of extra) {
      if (!seen.has(dir)) {
        parts.push(dir);
        seen.add(dir);
      }
    }
    env.PATH = parts.join(':');
  }
  return env;
}

function escapeShellArg(s) {
  return `'${String(s || '').replace(/'/g, `'\\''`)}'`;
}

function validateContainerId(target) {
  const clean = String(target || '').trim();
  if (!clean || !/^[A-Za-z0-9_.-]+$/.test(clean)) {
    throw new Error('Invalid Docker container ID or name');
  }
  return clean;
}

function parseStatLine(line) {
  const parts = String(line || '').split('|');
  if (parts.length < 3) return null;
  const modeHex = parts[0].trim();
  const size = Number(parts[1]) || 0;
  const mtime = Number(parts[2]) || 0;
  let mode = parseInt(modeHex, 16);
  if (!Number.isFinite(mode)) {
    // Fallback mode letter from ls -ld if stat was unavailable
    const ch = modeHex[0] || '-';
    const typeBit = ch === 'd' ? S_IFDIR : ch === 'l' ? S_IFLNK : S_IFREG;
    mode = typeBit | 0o644;
  }
  return { mode, size, mtime };
}

/**
 * Single-call POSIX script to list a container directory with full stat metadata.
 * Works on GNU coreutils (Debian/Ubuntu/RHEL) and BusyBox (Alpine) with ls fallback.
 */
const READDIR_SCRIPT = `
dir="$1"
[ -d "$dir" ] || { echo "Not a directory: $dir" >&2; exit 2; }
if command -v stat >/dev/null 2>&1; then
  for f in "$dir"/.[!.]* "$dir"/..?* "$dir"/*; do
    [ -e "$f" ] || [ -L "$f" ] || continue
    name="\${f##*/}"
    meta=$(stat -c '%f|%s|%Y' -- "$f" 2>/dev/null || stat -f '%Xp|%z|%m' -- "$f" 2>/dev/null)
    [ -n "$meta" ] && printf '%s|%s\\n' "$meta" "$name"
  done
else
  ls -lnA -- "$dir" | awk 'NR>1 && NF>=9 {
    t=substr($1,1,1);
    sz=$5;
    name=$9; for(i=10;i<=NF;i++) name=name" "$i;
    sub(/ -> .*/,"",name);
    if(name!="." && name!="..") printf "%s|%s|0|%s\\n", t, sz, name;
  }'
fi
`;

const STAT_SCRIPT = `
p="$1"
follow="$2"
[ -e "$p" ] || [ -L "$p" ] || { echo "No such file or directory: $p" >&2; exit 2; }
if command -v stat >/dev/null 2>&1; then
  if [ "$follow" = "1" ]; then
    stat -L -c '%f|%s|%Y' -- "$p" 2>/dev/null || stat -L -f '%Xp|%z|%m' -- "$p"
  else
    stat -c '%f|%s|%Y' -- "$p" 2>/dev/null || stat -f '%Xp|%z|%m' -- "$p"
  fi
else
  if [ -d "$p" ]; then echo "41ed|0|0"; elif [ -L "$p" ]; then echo "a1ff|0|0"; else echo "81a4|0|0"; fi
fi
`;

/**
 * Create an ssh2-compatible SFTPWrapper adapter backed by `docker exec`
 * (works for both local Docker containers and remote SSH Docker containers).
 */
export function createDockerSftpAdapter({
  containerTarget,
  hostAlias = '',
  useTailscale = false,
}) {
  const container = validateContainerId(containerTarget);
  const remoteHost = String(hostAlias || '').trim();
  const dockerBin = resolveDockerBin();

  async function execSh(script, args = [], timeout = 15000) {
    if (!remoteHost) {
      const { stdout } = await execFileAsync(
        dockerBin,
        ['exec', '-i', container, 'sh', '-c', script, 'dockterm', ...args],
        { timeout, env: cleanEnv(), maxBuffer: 12 * 1024 * 1024 }
      );
      return stdout;
    }

    const remoteCmd = [
      'docker exec -i',
      escapeShellArg(container),
      'sh -c',
      escapeShellArg(script),
      'dockterm',
      ...args.map(escapeShellArg),
    ].join(' ');

    return withSshBatchSession(
      remoteHost,
      async ({ target, sshBin, identityArgs }) => {
        const { stdout } = await execFileAsync(
          sshBin,
          [
            '-o',
            'BatchMode=yes',
            '-o',
            'ConnectTimeout=8',
            '-o',
            'StrictHostKeyChecking=accept-new',
            ...identityArgs,
            target,
            remoteCmd,
          ],
          { timeout, env: cleanEnv(), maxBuffer: 12 * 1024 * 1024 }
        );
        return stdout;
      },
      { useTailscale: Boolean(useTailscale) }
    );
  }

  function spawnSh(script, args = []) {
    if (!remoteHost) {
      const child = spawn(
        dockerBin,
        ['exec', '-i', container, 'sh', '-c', script, 'dockterm', ...args],
        { stdio: ['pipe', 'pipe', 'pipe'], env: cleanEnv() }
      );
      return { child, cleanup: () => {} };
    }

    const sshTarget = resolveSshConnectTarget(remoteHost);
    const controlPath = getActiveSshControlSocket(sshTarget, {
      useTailscale: Boolean(useTailscale),
    });
    let prepared = null;
    if (!controlPath) {
      try {
        prepared = prepareIdentityForAlias(sshTarget);
      } catch {
        prepared = null;
      }
    }
    const cleanup = () => {
      try {
        prepared?.cleanup?.();
      } catch {
        /* ignore */
      }
    };
    const tailscaleArgs = getTailscaleSshProxyArgs({ useTailscale: Boolean(useTailscale) });
    const connArgs = controlPath
      ? ['-o', 'ControlMaster=no', '-o', `ControlPath=${controlPath}`]
      : [
          '-o',
          'ControlMaster=no',
          '-o',
          'ControlPath=none',
          ...tailscaleArgs,
          ...sshIdentityArgs(prepared?.path),
        ];
    const remoteCmd = [
      'docker exec -i',
      escapeShellArg(container),
      'sh -c',
      escapeShellArg(script),
      'dockterm',
      ...args.map(escapeShellArg),
    ].join(' ');

    const child = spawn(
      resolveSshBin(),
      [
        '-o',
        'BatchMode=yes',
        '-o',
        'ConnectTimeout=10',
        '-o',
        'StrictHostKeyChecking=accept-new',
        ...connArgs,
        sshTarget,
        remoteCmd,
      ],
      { stdio: ['pipe', 'pipe', 'pipe'], env: cleanEnv() }
    );
    return { child, cleanup };
  }

  const wrapCb = (promise, cb) => {
    promise.then(
      (val) => cb(null, val),
      (err) => {
        const stderr = String(err?.stderr || '').trim();
        const msg = stderr ? stderr.split(/\r?\n/)[0] : err?.message || String(err);
        cb(new Error(msg));
      }
    );
  };

  const adapter = {
    async detectWorkdir() {
      const out = await execSh('pwd -P 2>/dev/null || pwd || echo "/"', [], 10000);
      const dir = String(out || '').trim().split(/\r?\n/)[0] || '/';
      return dir.startsWith('/') ? dir : '/';
    },

    realpath(p, cb) {
      wrapCb(
        execSh('cd -- "$1" 2>/dev/null && pwd -P || printf "%s\\n" "$1"', [String(p || '/')], 10000).then(
          (out) => String(out || '').trim().split(/\r?\n/)[0] || '/'
        ),
        cb
      );
    },

    readdir(p, cb) {
      wrapCb(
        execSh(READDIR_SCRIPT, [String(p || '/')], 15000).then((out) => {
          const items = [];
          for (const raw of String(out || '').split(/\r?\n/)) {
            if (!raw) continue;
            const first = raw.indexOf('|');
            const second = first >= 0 ? raw.indexOf('|', first + 1) : -1;
            const third = second >= 0 ? raw.indexOf('|', second + 1) : -1;
            if (third < 0) continue;
            const attrs = parseStatLine(raw.slice(0, third));
            const filename = raw.slice(third + 1);
            if (!attrs || !filename || filename === '.' || filename === '..') continue;
            items.push({ filename, attrs });
          }
          return items;
        }),
        cb
      );
    },

    stat(p, cb) {
      wrapCb(
        execSh(STAT_SCRIPT, [String(p || '/'), '1'], 10000).then((out) => {
          const attrs = parseStatLine(String(out || '').trim().split(/\r?\n/)[0]);
          if (!attrs) throw new Error(`Unable to stat ${p}`);
          return attrs;
        }),
        cb
      );
    },

    lstat(p, cb) {
      wrapCb(
        execSh(STAT_SCRIPT, [String(p || '/'), '0'], 10000).then((out) => {
          const attrs = parseStatLine(String(out || '').trim().split(/\r?\n/)[0]);
          if (!attrs) throw new Error(`Unable to lstat ${p}`);
          return attrs;
        }),
        cb
      );
    },

    mkdir(p, cb) {
      wrapCb(execSh('mkdir -- "$1"', [String(p)]), cb);
    },

    rename(src, dst, cb) {
      wrapCb(execSh('mv -- "$1" "$2"', [String(src), String(dst)]), cb);
    },

    unlink(p, cb) {
      wrapCb(execSh('rm -f -- "$1"', [String(p)]), cb);
    },

    rmdir(p, cb) {
      wrapCb(execSh('rmdir -- "$1"', [String(p)]), cb);
    },

    chmod(p, modeNum, cb) {
      const oct = (Number(modeNum || 0) & 0o7777).toString(8).padStart(3, '0');
      wrapCb(execSh('chmod "$1" -- "$2"', [oct, String(p)]), cb);
    },

    createReadStream(p) {
      const pass = new PassThrough();
      const { child, cleanup } = spawnSh('cat -- "$1"', [String(p)]);
      let errBuf = '';
      let cleaned = false;
      const doneClean = () => {
        if (cleaned) return;
        cleaned = true;
        try {
          cleanup?.();
        } catch {
          /* ignore */
        }
      };

      child.stderr?.on('data', (d) => {
        if (errBuf.length < 4096) errBuf += String(d);
      });
      child.on('error', (err) => {
        doneClean();
        pass.destroy(err);
      });
      child.stdout?.on('data', (chunk) => {
        if (!pass.write(chunk)) {
          child.stdout.pause();
          pass.once('drain', () => child.stdout?.resume());
        }
      });
      child.on('close', (code) => {
        doneClean();
        if (code !== 0) {
          const msg = errBuf.trim().split(/\r?\n/)[0] || `Failed to read ${p} (exit ${code})`;
          pass.destroy(new Error(msg));
        } else {
          pass.end();
        }
      });
      pass.on('close', () => {
        try {
          if (child.exitCode === null) child.kill('SIGTERM');
        } catch {
          /* ignore */
        }
        doneClean();
      });
      return pass;
    },

    createWriteStream(p, opts = {}) {
      const exclusive = opts?.flags === 'wx';
      const script = exclusive
        ? 'if [ -e "$1" ]; then echo "File already exists" >&2; exit 17; fi; cat > "$1"'
        : 'cat > "$1"';
      const { child, cleanup } = spawnSh(script, [String(p)]);
      let errBuf = '';
      let exitInfo = null;
      let finishCb = null;
      let cleaned = false;
      const doneClean = () => {
        if (cleaned) return;
        cleaned = true;
        try {
          cleanup?.();
        } catch {
          /* ignore */
        }
      };

      child.stderr?.on('data', (d) => {
        if (errBuf.length < 4096) errBuf += String(d);
      });

      const maybeFinish = () => {
        if (!finishCb || !exitInfo) return;
        const cb = finishCb;
        finishCb = null;
        if (exitInfo.err) cb(exitInfo.err);
        else if (exitInfo.code !== 0) {
          const msg =
            errBuf.trim().split(/\r?\n/)[0] || `Failed to write ${p} (exit ${exitInfo.code})`;
          cb(new Error(msg));
        } else {
          cb();
        }
      };

      child.on('error', (err) => {
        doneClean();
        exitInfo = { err };
        maybeFinish();
      });

      child.on('close', (code) => {
        doneClean();
        exitInfo = { code };
        maybeFinish();
      });

      const writable = new Writable({
        write(chunk, _encoding, callback) {
          if (exitInfo) {
            callback(
              exitInfo.err ||
                new Error(errBuf.trim().split(/\r?\n/)[0] || `Write stream closed (exit ${exitInfo.code})`)
            );
            return;
          }
          if (!child.stdin?.write(chunk)) {
            child.stdin?.once('drain', callback);
          } else {
            callback();
          }
        },
        final(callback) {
          finishCb = callback;
          try {
            child.stdin?.end();
          } catch {
            /* ignore */
          }
          maybeFinish();
        },
        destroy(err, callback) {
          try {
            if (child.exitCode === null) child.kill('SIGTERM');
          } catch {
            /* ignore */
          }
          doneClean();
          callback(err);
        },
      });

      return writable;
    },

    end() {
      // Stateless per-op docker exec; nothing persistent to tear down.
    },
  };

  return adapter;
}
