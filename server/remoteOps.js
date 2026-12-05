import { execFile } from 'child_process';
import { promisify } from 'util';
import { withSshBatchSession } from './sshSessionIdentity.js';
import { REMOTE_SUDO_SETUP } from './sudo.js';

const execFileAsync = promisify(execFile);

/**
 * Zero-agent Remote Ops Inspector:
 * - Docker containers (list, logs, start/stop/restart)
 * - Systemd services (list, journalctl logs, start/stop/restart with sudo -n)
 * Reuses ControlMaster multiplexed SSH connections via withSshBatchSession.
 */

const DOCKER_ACTIONS = new Set(['start', 'stop', 'restart']);
const SYSTEMD_ACTIONS = new Set(['start', 'stop', 'restart', 'reload']);

function assertSafeIdentifier(val, label) {
  const s = String(val || '').trim();
  if (!s || !/^[A-Za-z0-9._:@\-]+$/.test(s) || s.length > 160) {
    throw new Error(`Invalid ${label}`);
  }
  return s;
}

async function runRemoteScript(alias, script, { useTailscale = false, timeout = 15000 } = {}) {
  return withSshBatchSession(
    alias,
    async ({ target, sshBin, identityArgs }) => {
      const { stdout, stderr } = await execFileAsync(
        sshBin,
        [
          '-o',
          'BatchMode=yes',
          '-o',
          'ConnectTimeout=10',
          ...identityArgs,
          target,
          'sh -s',
        ],
        {
          timeout,
          maxBuffer: 4 * 1024 * 1024,
          input: `${script}\n`,
        }
      );
      return { stdout: String(stdout || ''), stderr: String(stderr || '') };
    },
    { useTailscale }
  );
}

export async function listRemoteDocker(alias, { useTailscale = false } = {}) {
  const script = `
${REMOTE_SUDO_SETUP}
if ! command -v docker >/dev/null 2>&1; then
  echo "__NO_DOCKER__"
  exit 0
fi
DOCKER="docker"
if ! docker ps >/dev/null 2>&1; then
  if [ -n "$SUDO" ] && $SUDO docker ps >/dev/null 2>&1; then
    DOCKER="$SUDO docker"
  fi
fi
$DOCKER ps -a --no-trunc --format '{{.ID}}\t{{.Names}}\t{{.Image}}\t{{.State}}\t{{.Status}}\t{{.Ports}}' 2>&1
`;
  const { stdout } = await runRemoteScript(alias, script, { useTailscale });
  if (stdout.includes('__NO_DOCKER__')) {
    return { available: false, containers: [], note: 'Docker is not installed on this host.' };
  }
  const containers = [];
  for (const rawLine of stdout.split(/\r?\n/)) {
    const line = rawLine.trim();
    if (!line || !line.includes('\t')) continue;
    const [id, name, image, state, status, ports = ''] = line.split('\t');
    containers.push({
      id: (id || '').slice(0, 12),
      fullId: id || '',
      name: name || '',
      image: image || '',
      state: (state || '').toLowerCase(),
      status: status || '',
      ports: ports || '',
    });
  }
  return { available: true, containers, note: null };
}

export async function dockerContainerAction(
  alias,
  container,
  action,
  { useTailscale = false } = {}
) {
  const id = assertSafeIdentifier(container, 'container name or ID');
  const act = String(action || '').trim().toLowerCase();
  if (!DOCKER_ACTIONS.has(act)) {
    throw new Error('Action must be start, stop, or restart');
  }
  const script = `
${REMOTE_SUDO_SETUP}
DOCKER="docker"
if ! docker ps >/dev/null 2>&1 && [ -n "$SUDO" ]; then
  DOCKER="$SUDO docker"
fi
$DOCKER ${act} '${id}'
`;
  const { stdout, stderr } = await runRemoteScript(alias, script, {
    useTailscale,
    timeout: 25000,
  });
  return { ok: true, output: (stdout || stderr || '').trim() };
}

export async function dockerContainerLogs(
  alias,
  container,
  { lines = 120, useTailscale = false } = {}
) {
  const id = assertSafeIdentifier(container, 'container name or ID');
  const tail = Math.max(10, Math.min(1000, Number(lines) || 120));
  const script = `
${REMOTE_SUDO_SETUP}
DOCKER="docker"
if ! docker ps >/dev/null 2>&1 && [ -n "$SUDO" ]; then
  DOCKER="$SUDO docker"
fi
$DOCKER logs --tail ${tail} --timestamps '${id}' 2>&1
`;
  const { stdout } = await runRemoteScript(alias, script, {
    useTailscale,
    timeout: 20000,
  });
  return { ok: true, container: id, logs: stdout };
}

export async function listRemoteSystemd(alias, { useTailscale = false } = {}) {
  const script = `
if ! command -v systemctl >/dev/null 2>&1; then
  echo "__NO_SYSTEMD__"
  exit 0
fi
systemctl list-units --type=service --all --no-pager --no-legend --plain 2>/dev/null | head -n 200
`;
  const { stdout } = await runRemoteScript(alias, script, { useTailscale });
  if (stdout.includes('__NO_SYSTEMD__')) {
    return { available: false, services: [], note: 'systemd is not available on this host.' };
  }
  const services = [];
  for (const rawLine of stdout.split(/\r?\n/)) {
    const line = rawLine.trim();
    if (!line) continue;
    const m = line.match(/^(\S+)\s+(\S+)\s+(\S+)\s+(\S+)\s*(.*)$/);
    if (!m) continue;
    services.push({
      unit: m[1],
      load: m[2],
      active: m[3],
      sub: m[4],
      description: m[5] || '',
    });
  }
  return { available: true, services, note: null };
}

export async function systemdServiceAction(
  alias,
  unit,
  action,
  { useTailscale = false } = {}
) {
  const name = assertSafeIdentifier(unit, 'systemd unit');
  const act = String(action || '').trim().toLowerCase();
  if (!SYSTEMD_ACTIONS.has(act)) {
    throw new Error('Action must be start, stop, restart, or reload');
  }
  const script = `
${REMOTE_SUDO_SETUP}
if [ -n "$SUDO" ]; then
  $SUDO systemctl ${act} '${name}' 2>&1
else
  systemctl ${act} '${name}' 2>&1
fi
`;
  const { stdout, stderr } = await runRemoteScript(alias, script, {
    useTailscale,
    timeout: 25000,
  });
  return { ok: true, output: (stdout || stderr || '').trim() };
}

export async function systemdServiceLogs(
  alias,
  unit,
  { lines = 120, useTailscale = false } = {}
) {
  const name = assertSafeIdentifier(unit, 'systemd unit');
  const tail = Math.max(10, Math.min(1000, Number(lines) || 120));
  const script = `
${REMOTE_SUDO_SETUP}
if [ -n "$SUDO" ]; then
  $SUDO journalctl -u '${name}' -n ${tail} --no-pager 2>&1
else
  journalctl -u '${name}' -n ${tail} --no-pager 2>&1
fi
`;
  const { stdout } = await runRemoteScript(alias, script, {
    useTailscale,
    timeout: 20000,
  });
  return { ok: true, unit: name, logs: stdout };
}
