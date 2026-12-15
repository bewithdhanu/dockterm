import { spawn } from 'child_process';
import { resolveSshConnectTarget } from './sshConfig.js';
import { getTailscaleSshProxyArgs } from './tailscale.js';
import {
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

function buildRemoteLogCommand({ source = 'systemd', target = '', lines = 80 }) {
  const n = Math.min(500, Math.max(10, Math.round(Number(lines) || 80)));
  const cleanTarget = String(target || '').trim();

  if (source === 'file') {
    if (!cleanTarget) throw new Error('Log file path is required (e.g. /var/log/syslog)');
    return `tail -n ${n} -F -- ${escapeShellArg(cleanTarget)}`;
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
      const resolved = resolveSshConnectTarget(alias);
      const { identityPath, cleanup } = prepareIdentityForAlias(alias);
      const args = [
        '-o',
        'BatchMode=yes',
        '-o',
        'ConnectTimeout=10',
        '-o',
        'ServerAliveInterval=15',
        '-o',
        'ServerAliveCountMax=3',
        ...tailscaleArgs,
        ...sshIdentityArgs(identityPath),
        resolved.target,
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
          if (!rawLine.trim()) continue;
          send({
            type: 'log-line',
            streamId,
            alias,
            line: rawLine,
            level: isErr ? 'error' : classifyLogLevel(rawLine),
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
