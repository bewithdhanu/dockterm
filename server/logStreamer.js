import { spawn } from 'child_process';
import { resolveSshConnectTarget } from './sshConfig.js';
import { getTailscaleSshProxyArgs } from './tailscale.js';
import {
  getActiveSshControlSocket,
  prepareIdentityForAlias,
  sshIdentityArgs,
  resolveSshBin,
} from './sshSessionIdentity.js';

function escapeShellArg(s) {
  return `'${String(s || '').replace(/'/g, `'\\''`)}'`;
}

function classifyLogLevel(line) {
  const s = String(line || '');
  if (/\b(fatal|panic|crit|critical|emerg|error|err|exception|traceback|oomkilled|segfault|failed)\b/i.test(s)) {
    return 'error';
  }
  if (/\b(warn|warning|deprecated|retry|timeout|slow)\b/i.test(s)) {
    return 'warn';
  }
  if (/\b(info|notice|ready|started|listening|ok|healthy|succeeded)\b/i.test(s)) {
    return 'info';
  }
  return 'default';
}

function buildGlobTailCommand(pattern, n) {
  if (!/^[A-Za-z0-9_./@*?\[\]~+-]+$/.test(pattern)) {
    throw new Error('Wildcard log paths may only contain safe path characters and *, ?');
  }
  return [
    `set -- ${pattern}`,
    `if [ ! -e "$1" ]; then echo "No files matched pattern: ${pattern}" >&2; exit 1; fi`,
    `matched=$(ls -1t -- "$@" 2>/dev/null | head -n 5)`,
    `printf '[tailing] %s\\n' "$(printf '%s' "$matched" | tr '\\n' ' ')"`,
    `exec tail -n ${n} -F -- $matched`,
  ].join('; ');
}

function buildFileOrDirTailCommand(cleanTarget, n) {
  if (/[*?\[]/.test(cleanTarget)) {
    return buildGlobTailCommand(cleanTarget, n);
  }
  const qPath = escapeShellArg(cleanTarget);
  return [
    `if [ -d ${qPath} ]; then`,
    `  matched=$(ls -1t ${qPath}/*.log ${qPath}/* 2>/dev/null | while IFS= read -r f; do [ -f "$f" ] && printf '%s\\n' "$f"; done | awk '!seen[$0]++' | head -n 5)`,
    `  if [ -z "$matched" ]; then echo "No log files found in directory: ${cleanTarget}" >&2; exit 1; fi`,
    `  printf '[tailing] %s\\n' "$(printf '%s' "$matched" | tr '\\n' ' ')"`,
    `  exec tail -n ${n} -F -- $matched`,
    `else`,
    `  exec tail -n ${n} -F -- ${qPath}`,
    `fi`,
  ].join(' ');
}

function buildRemoteLogCommand({ source = 'systemd', target = '', lines = 80 }) {
  const n = Math.min(500, Math.max(10, Math.round(Number(lines) || 80)));
  const cleanTarget = String(target || '').trim();

  if (source === 'file') {
    if (!cleanTarget) throw new Error('Log file path is required (e.g. /var/log/syslog)');
    return buildFileOrDirTailCommand(cleanTarget, n);
  }

  if (source === 'apache') {
    if (cleanTarget && cleanTarget.includes('/')) {
      return buildFileOrDirTailCommand(cleanTarget, n);
    }
    const mode = cleanTarget.toLowerCase();
    if (mode === 'error' || mode === 'errors') {
      return [
        `for f in /var/log/apache2/error.log /var/log/httpd/error_log; do [ -f "$f" ] && { printf '[tailing] %s\\n' "$f"; exec tail -n ${n} -F -- "$f"; }; done`,
        `echo "Apache error log not found in /var/log/apache2 or /var/log/httpd" >&2; exit 1`,
      ].join('; ');
    }
    if (mode === 'access') {
      return [
        `for f in /var/log/apache2/access.log /var/log/httpd/access_log; do [ -f "$f" ] && { printf '[tailing] %s\\n' "$f"; exec tail -n ${n} -F -- "$f"; }; done`,
        `echo "Apache access log not found in /var/log/apache2 or /var/log/httpd" >&2; exit 1`,
      ].join('; ');
    }
    if (cleanTarget && mode !== 'all') {
      if (!/^[A-Za-z0-9_.*?+-]+$/.test(cleanTarget)) {
        throw new Error('Invalid Apache log pattern');
      }
      return [
        `dir=""; for d in /var/log/apache2 /var/log/httpd; do [ -d "$d" ] && { dir="$d"; break; }; done`,
        `[ -n "$dir" ] || { echo "Apache log directory not found (/var/log/apache2 or /var/log/httpd)" >&2; exit 1; }`,
        `matched=$(ls -1t $dir/${cleanTarget} 2>/dev/null | head -n 5)`,
        `[ -n "$matched" ] || { echo "No Apache logs matched $dir/${cleanTarget}" >&2; exit 1; }`,
        `printf '[tailing] %s\\n' "$(printf '%s' "$matched" | tr '\\n' ' ')"`,
        `exec tail -n ${n} -F -- $matched`,
      ].join('; ');
    }
    return [
      `matched=""`,
      `for f in /var/log/apache2/error.log /var/log/apache2/access.log /var/log/httpd/error_log /var/log/httpd/access_log; do [ -f "$f" ] && matched="$matched $f"; done`,
      `if [ -z "$matched" ]; then matched=$(ls -1t /var/log/apache2/*.log /var/log/httpd/*_log 2>/dev/null | head -n 4); fi`,
      `[ -n "$matched" ] || { echo "No Apache logs found in /var/log/apache2 or /var/log/httpd" >&2; exit 1; }`,
      `printf '[tailing] %s\\n' "$matched"`,
      `exec tail -n ${n} -F -- $matched`,
    ].join('; ');
  }

  if (source === 'laravel') {
    if (cleanTarget && cleanTarget.includes('/')) {
      return buildFileOrDirTailCommand(cleanTarget, n);
    }
    const pat = cleanTarget || 'laravel*.log';
    if (!/^[A-Za-z0-9_.*?\[\]+-]+$/.test(pat)) {
      throw new Error('Invalid Laravel log filename or pattern');
    }
    return [
      `dir=""`,
      `for d in /var/www/html/storage/logs /var/www/storage/logs /var/www/*/storage/logs /srv/*/storage/logs; do [ -d "$d" ] && { dir="$d"; break; }; done`,
      `[ -n "$dir" ] || { echo "Laravel storage/logs directory not found (specify full path)" >&2; exit 1; }`,
      `matched=$(ls -1t $dir/${pat} 2>/dev/null | head -n 5)`,
      `if [ -z "$matched" ]; then matched=$(ls -1t $dir/*.log 2>/dev/null | head -n 5); fi`,
      `[ -n "$matched" ] || { echo "No Laravel log files found in $dir matching ${pat}" >&2; exit 1; }`,
      `printf '[tailing] %s\\n' "$(printf '%s' "$matched" | tr '\\n' ' ')"`,
      `exec tail -n ${n} -F -- $matched`,
    ].join('; ');
  }

  if (source === 'pm2') {
    if (cleanTarget && !/^[A-Za-z0-9_.:@-]+$/.test(cleanTarget)) {
      throw new Error('Invalid PM2 app name or ID');
    }
    const pm2Target = cleanTarget ? ` ${escapeShellArg(cleanTarget)}` : '';
    const logGlob = cleanTarget ? `$HOME/.pm2/logs/*${cleanTarget}*.log` : `$HOME/.pm2/logs/*.log`;
    return [
      `export PATH="$HOME/.nvm/versions/node/$(ls -1 "$HOME/.nvm/versions/node" 2>/dev/null | tail -n 1)/bin:$HOME/.volta/bin:$HOME/.fnm/current/bin:/usr/local/bin:/opt/homebrew/bin:$PATH"`,
      `if command -v pm2 >/dev/null 2>&1; then`,
      `  NO_COLOR=1 exec pm2 logs${pm2Target} --lines ${n} 2>&1`,
      `else`,
      `  matched=$(ls -1t ${logGlob} 2>/dev/null | head -n 5)`,
      `  [ -n "$matched" ] || { echo "pm2 CLI not found and no logs in ~/.pm2/logs" >&2; exit 1; }`,
      `  printf '[tailing] %s\\n' "$(printf '%s' "$matched" | tr '\\n' ' ')"`,
      `  exec tail -n ${n} -F -- $matched`,
      `fi`,
    ].join(' ');
  }

  if (source === 'docker') {
    if (!cleanTarget) throw new Error('Docker container name or ID is required');
    if (!/^[A-Za-z0-9_.-]+$/.test(cleanTarget)) {
      throw new Error('Invalid Docker container name');
    }
    return `docker logs -f --tail ${n} --timestamps ${escapeShellArg(cleanTarget)} 2>&1`;
  }

  // Default: systemd journalctl
  if (cleanTarget) {
    if (!/^[A-Za-z0-9@._:-]+$/.test(cleanTarget)) {
      throw new Error('Invalid systemd unit name');
    }
    return `journalctl -u ${escapeShellArg(cleanTarget)} -n ${n} -f --no-pager 2>&1`;
  }
  return `journalctl -n ${n} -f --no-pager 2>&1`;
}

/**
 * Manage live multi-host SSH log streams bound to a WebSocket client.
 */
export function createLogStreamManager(send) {
  /** @type {Map<string, { procs: Array<{ child: any, cleanup: Function }> }>} */
  const streams = new Map();

  const stop = (streamId) => {
    const entry = streams.get(streamId);
    if (!entry) return;
    streams.delete(streamId);
    for (const item of entry.procs) {
      try {
        item.child.kill('SIGTERM');
      } catch {
        /* ignore */
      }
      try {
        item.cleanup?.();
      } catch {
        /* ignore */
      }
    }
    send({ type: 'log-stream-stopped', streamId });
  };

  const stopAll = () => {
    for (const streamId of [...streams.keys()]) {
      stop(streamId);
    }
  };

  const start = ({
    streamId,
    aliases = [],
    source = 'systemd',
    target = '',
    lines = 80,
    useTailscale = false,
  }) => {
    if (!streamId) throw new Error('streamId is required');
    stop(streamId);

    const unique = [
      ...new Set(
        (Array.isArray(aliases) ? aliases : [])
          .map((a) => String(a || '').trim())
          .filter(Boolean)
      ),
    ].slice(0, 12);

    if (!unique.length) throw new Error('Select at least one SSH host');
    const remoteCmd = buildRemoteLogCommand({ source, target, lines });
    const sshBin = resolveSshBin();
    const tailscaleArgs = getTailscaleSshProxyArgs({ useTailscale: Boolean(useTailscale) });

    const procs = [];
    streams.set(streamId, { procs });

    for (const alias of unique) {
      const sshTarget = resolveSshConnectTarget(alias);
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
      const args = [
        '-o',
        'BatchMode=yes',
        '-o',
        'ConnectTimeout=10',
        '-o',
        'StrictHostKeyChecking=accept-new',
        '-o',
        'ServerAliveInterval=15',
        '-o',
        'ServerAliveCountMax=3',
        ...connArgs,
        sshTarget,
        remoteCmd,
      ];

      const env = { ...process.env };
      delete env.ELECTRON_RUN_AS_NODE;

      const child = spawn(sshBin, args, {
        stdio: ['ignore', 'pipe', 'pipe'],
        env,
      });

      const record = { child, cleanup };
      procs.push(record);

      let buf = '';
      const emitChunk = (chunk, isErr = false) => {
        if (!streams.has(streamId)) return;
        buf += String(chunk || '');
        const parts = buf.split(/\r?\n/);
        buf = parts.pop() || '';
        for (const rawLine of parts) {
          const cleanLine = rawLine.replace(/\x1b\[[0-9;]*[A-Za-z]/g, '');
          if (!cleanLine.trim()) continue;
          send({
            type: 'log-line',
            streamId,
            alias,
            line: cleanLine,
            level: isErr ? 'error' : classifyLogLevel(cleanLine),
            at: Date.now(),
          });
        }
      };

      child.stdout?.on('data', (d) => emitChunk(d, false));
      child.stderr?.on('data', (d) => emitChunk(d, true));
      child.on('error', (err) => {
        send({
          type: 'log-line',
          streamId,
          alias,
          line: `[stream error] ${err.message}`,
          level: 'error',
          at: Date.now(),
        });
      });
      child.on('exit', (code) => {
        if (buf.trim() && streams.has(streamId)) {
          send({
            type: 'log-line',
            streamId,
            alias,
            line: buf.trim(),
            level: classifyLogLevel(buf.trim()),
            at: Date.now(),
          });
          buf = '';
        }
        try {
          cleanup?.();
        } catch {
          /* ignore */
        }
        if (streams.has(streamId)) {
          send({
            type: 'log-host-status',
            streamId,
            alias,
            status: 'closed',
            exitCode: code,
          });
        }
      });

      send({
        type: 'log-host-status',
        streamId,
        alias,
        status: 'streaming',
      });
    }

    send({ type: 'log-stream-started', streamId, aliases: unique });
  };

  return { start, stop, stopAll };
}
