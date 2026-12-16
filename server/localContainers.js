import fs from 'fs';
import os from 'os';
import path from 'path';
import { execFile } from 'child_process';
import { promisify } from 'util';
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

function buildCliPath(currentPath = process.env.PATH || '') {
  if (process.platform === 'win32') return String(currentPath);
  const home = os.homedir();
  const extra = [
    '/opt/homebrew/bin',
    '/opt/homebrew/sbin',
    '/usr/local/bin',
    '/usr/local/sbin',
    '/Applications/Docker.app/Contents/Resources/bin',
    '/Applications/OrbStack.app/Contents/MacOS/xbin',
    path.join(home, '.orbstack', 'bin'),
    path.join(home, '.docker', 'bin'),
    path.join(home, '.rd', 'bin'),
    path.join(home, '.colima', 'bin'),
    path.join(home, '.local', 'bin'),
    '/usr/bin',
    '/bin',
  ];
  const parts = String(currentPath || '').split(':').filter(Boolean);
  const seen = new Set(parts);
  for (const dir of extra) {
    if (!seen.has(dir)) {
      parts.push(dir);
      seen.add(dir);
    }
  }
  return parts.join(':');
}

export function resolveDockerBin() {
  if (process.platform === 'win32') return 'docker.exe';
  const home = os.homedir();
  const candidates = [
    '/usr/local/bin/docker',
    '/opt/homebrew/bin/docker',
    '/Applications/Docker.app/Contents/Resources/bin/docker',
    '/Applications/OrbStack.app/Contents/MacOS/xbin/docker',
    path.join(home, '.orbstack', 'bin', 'docker'),
    path.join(home, '.rd', 'bin', 'docker'),
    path.join(home, '.docker', 'bin', 'docker'),
    '/usr/bin/docker',
  ];
  for (const p of candidates) {
    try {
      if (fs.existsSync(p)) return p;
    } catch {
      /* ignore */
    }
  }
  return 'docker';
}

export function resolveKubectlBin() {
  if (process.platform === 'win32') return 'kubectl.exe';
  const home = os.homedir();
  const candidates = [
    '/usr/local/bin/kubectl',
    '/opt/homebrew/bin/kubectl',
    '/Applications/Docker.app/Contents/Resources/bin/kubectl',
    path.join(home, '.orbstack', 'bin', 'kubectl'),
    path.join(home, '.rd', 'bin', 'kubectl'),
    path.join(home, '.local', 'bin', 'kubectl'),
    '/usr/bin/kubectl',
  ];
  for (const p of candidates) {
    try {
      if (fs.existsSync(p)) return p;
    } catch {
      /* ignore */
    }
  }
  return 'kubectl';
}

function cleanEnv() {
  const env = { ...process.env, PATH: buildCliPath(process.env.PATH) };
  delete env.ELECTRON_RUN_AS_NODE;
  return env;
}

function escapeShellArg(s) {
  return `'${String(s || '').replace(/'/g, `'\\''`)}'`;
}

function parseDockerLabels(raw) {
  const out = {};
  for (const part of String(raw || '').split(',')) {
    const idx = part.indexOf('=');
    if (idx <= 0) continue;
    out[part.slice(0, idx).trim()] = part.slice(idx + 1).trim();
  }
  return out;
}

function parseDockerPorts(rawPorts, isLocal = true) {
  const seen = new Set();
  const mappings = [];
  for (const entry of String(rawPorts || '').split(',')) {
    const s = entry.trim();
    if (!s) continue;
    // Example: 0.0.0.0:3000->3000/tcp, [::]:8080->80/tcp, 5432/tcp
    const m = s.match(/^(?:([^:]+|\[[^\]]+\]):)?(\d+)->(\d+)\/(tcp|udp)$/i);
    if (m) {
      const hostPort = m[2];
      const containerPort = m[3];
      const proto = m[4].toLowerCase();
      const key = `${hostPort}->${containerPort}/${proto}`;
      if (seen.has(key)) continue;
      seen.add(key);
      const num = Number(hostPort);
      const webLikely =
        proto === 'tcp' &&
        (num === 80 ||
          num === 443 ||
          (num >= 3000 && num <= 9999 && num !== 5432 && num !== 6379 && num !== 3306 && num !== 27017));
      mappings.push({
        label: hostPort === containerPort ? `:${hostPort}` : `:${hostPort}→${containerPort}`,
        hostPort,
        containerPort,
        proto,
        url: isLocal && proto === 'tcp' ? `${num === 443 ? 'https' : 'http'}://localhost:${hostPort}` : null,
        webLikely,
      });
    }
  }
  return mappings;
}

function parseDockerPsOutput(stdout, isLocal = true) {
  return String(stdout || '')
    .split(/\r?\n/)
    .map((line) => line.trim())
    .filter(Boolean)
    .map((line) => {
      try {
        const obj = JSON.parse(line);
        const labels = parseDockerLabels(obj.Labels);
        const state = String(obj.State || '').toLowerCase() || (/^up\b/i.test(obj.Status || '') ? 'running' : 'exited');
        return {
          id: obj.ID || '',
          name: obj.Names || obj.ID || '',
          image: obj.Image || '',
          status: obj.Status || '',
          state,
          running: state === 'running',
          ports: obj.Ports || '',
          portMappings: parseDockerPorts(obj.Ports || '', isLocal),
          composeProject: labels['com.docker.compose.project'] || '',
          composeService: labels['com.docker.compose.service'] || '',
          networks: obj.Networks || '',
          mounts: obj.Mounts || '',
          createdAt: obj.RunningFor || obj.CreatedAt || '',
          size: obj.Size || '',
        };
      } catch {
        return null;
      }
    })
    .filter(Boolean);
}

async function listLocalDockerContainers({ includeStopped = false } = {}) {
  try {
    const args = ['ps', '--format', '{{json .}}'];
    if (includeStopped) args.splice(1, 0, '-a');
    const { stdout } = await execFileAsync(resolveDockerBin(), args, {
      timeout: 5000,
      env: cleanEnv(),
      maxBuffer: 4 * 1024 * 1024,
    });
    const containers = parseDockerPsOutput(stdout, true);
    return { available: true, containers, note: null };
  } catch (err) {
    const msg = String(err?.stderr || err?.message || '').trim();
    const missing = err?.code === 'ENOENT' || /not found/i.test(msg);
    return {
      available: false,
      containers: [],
      note: missing
        ? 'Docker CLI not found locally'
        : msg.split(/\r?\n/)[0] || 'Docker daemon not running',
    };
  }
}

export async function listRemoteDockerContainers(
  alias,
  { includeStopped = false, useTailscale = false } = {}
) {
  const cleanAlias = String(alias || '').trim();
  if (!cleanAlias) {
    return { available: false, containers: [], note: 'SSH host alias required' };
  }
  try {
    const cmd = includeStopped
      ? `docker ps -a --format '{{json .}}'`
      : `docker ps --format '{{json .}}'`;
    const stdout = await withSshBatchSession(
      cleanAlias,
      async ({ target, sshBin, identityArgs }) => {
        const { stdout: out } = await execFileAsync(
          sshBin,
          [
            '-o',
            'BatchMode=yes',
            '-o',
            'ConnectTimeout=7',
            '-o',
            'StrictHostKeyChecking=accept-new',
            ...identityArgs,
            target,
            cmd,
          ],
          {
            timeout: 10000,
            maxBuffer: 4 * 1024 * 1024,
            env: cleanEnv(),
          }
        );
        return out;
      },
      { useTailscale: Boolean(useTailscale) }
    );
    const containers = parseDockerPsOutput(stdout, false);
    return { available: true, containers, note: null };
  } catch (err) {
    const msg = String(err?.stderr || err?.message || '').trim();
    return {
      available: false,
      containers: [],
      note: msg.split(/\r?\n/).filter(Boolean).slice(-1)[0] || `Unable to query Docker on ${cleanAlias}`,
    };
  }
}

async function listLocalKubePods({ contextOverride = '' } = {}) {
  try {
    let context = '';
    let contexts = [];
    try {
      const [ctxRes, listRes] = await Promise.all([
        execFileAsync(resolveKubectlBin(), ['config', 'current-context'], {
          timeout: 2500,
          env: cleanEnv(),
        }),
        execFileAsync(resolveKubectlBin(), ['config', 'get-contexts', '-o', 'name'], {
          timeout: 2500,
          env: cleanEnv(),
        }),
      ]);
      context = String(ctxRes.stdout || '').trim();
      contexts = String(listRes.stdout || '')
        .split(/\r?\n/)
        .map((s) => s.trim())
        .filter(Boolean);
    } catch {
      context = '';
      contexts = [];
    }

    const activeContext =
      contextOverride && contexts.includes(contextOverride) ? contextOverride : context;
    const args = ['get', 'pods', '-A', '-o', 'json'];
    if (activeContext && activeContext !== context) {
      args.unshift('--context', activeContext);
    }

    const { stdout } = await execFileAsync(resolveKubectlBin(), args, {
      timeout: 6500,
      env: cleanEnv(),
      maxBuffer: 8 * 1024 * 1024,
    });
    const parsed = JSON.parse(String(stdout || '{}'));
    const pods = (Array.isArray(parsed.items) ? parsed.items : [])
      .slice(0, 160)
      .map((item) => {
        const specContainers = item.spec?.containers || [];
        const statuses = item.status?.containerStatuses || [];
        const statusByName = new Map(statuses.map((s) => [s.name, s]));
        const containerDetails = specContainers.map((c) => {
          const st = statusByName.get(c.name);
          return {
            name: c.name,
            image: c.image || '',
            ready: Boolean(st?.ready),
            restarts: Number(st?.restartCount || 0),
          };
        });
        const readyCount = statuses.filter((s) => s.ready).length;
        const restarts = statuses.reduce((acc, s) => acc + Number(s.restartCount || 0), 0);
        return {
          name: item.metadata?.name || '',
          namespace: item.metadata?.namespace || 'default',
          phase: item.status?.phase || 'Unknown',
          running: item.status?.phase === 'Running',
          ready: `${readyCount}/${Math.max(specContainers.length, statuses.length)}`,
          restarts,
          podIP: item.status?.podIP || '',
          createdAt: item.metadata?.creationTimestamp || '',
          containers: containerDetails.map((c) => c.name),
          containerDetails,
          node: item.spec?.nodeName || '',
        };
      })
      .filter((p) => p.name);

    return { available: true, context: activeContext, contexts, pods, note: null };
  } catch (err) {
    const msg = String(err?.stderr || err?.message || '').trim();
    const missing = err?.code === 'ENOENT' || /not found/i.test(msg);
    const noCluster = /localhost:8080|127\.0\.0\.1:8080|no configuration has been provided/i.test(msg);
    return {
      available: false,
      context: '',
      contexts: [],
      pods: [],
      note: missing
        ? 'kubectl CLI not found locally'
        : noCluster
          ? 'No active Kubernetes cluster configured in ~/.kube/config'
          : msg.split(/\r?\n/)[0] || 'No reachable Kubernetes cluster',
    };
  }
}

export async function listLocalContainersAndPods({
  includeStopped = false,
  hostAlias = '',
  useTailscale = false,
  kubeContext = '',
} = {}) {
  const cleanHost = String(hostAlias || '').trim();
  if (cleanHost) {
    const docker = await listRemoteDockerContainers(cleanHost, {
      includeStopped: Boolean(includeStopped),
      useTailscale: Boolean(useTailscale),
    });
    return {
      hostAlias: cleanHost,
      docker,
      kubernetes: {
        available: false,
        context: '',
        contexts: [],
        pods: [],
        note: 'Switch target to Local Machine to browse local kubectl contexts.',
      },
    };
  }

  const [docker, kubernetes] = await Promise.all([
    listLocalDockerContainers({ includeStopped: Boolean(includeStopped) }),
    listLocalKubePods({ contextOverride: String(kubeContext || '').trim() }),
  ]);
  return { hostAlias: '', docker, kubernetes };
}

export async function runDockerContainerAction({
  action,
  target,
  hostAlias = '',
  useTailscale = false,
} = {}) {
  const cleanAction = String(action || '').trim();
  if (!['start', 'stop', 'restart'].includes(cleanAction)) {
    throw new Error(`Unsupported container action: ${cleanAction}`);
  }
  const cleanTarget = String(target || '').trim();
  if (!cleanTarget || !/^[A-Za-z0-9_.-]+$/.test(cleanTarget)) {
    throw new Error('Invalid Docker container ID or name');
  }
  const cleanHost = String(hostAlias || '').trim();

  if (!cleanHost) {
    await execFileAsync(resolveDockerBin(), [cleanAction, cleanTarget], {
      timeout: 20000,
      env: cleanEnv(),
    });
    return { ok: true, action: cleanAction, target: cleanTarget };
  }

  await withSshBatchSession(
    cleanHost,
    async ({ target: sshTarget, sshBin, identityArgs }) => {
      await execFileAsync(
        sshBin,
        [
          '-o',
          'BatchMode=yes',
          '-o',
          'ConnectTimeout=7',
          '-o',
          'StrictHostKeyChecking=accept-new',
          ...identityArgs,
          sshTarget,
          `docker ${cleanAction} ${escapeShellArg(cleanTarget)}`,
        ],
        { timeout: 25000, env: cleanEnv() }
      );
    },
    { useTailscale: Boolean(useTailscale) }
  );
  return { ok: true, action: cleanAction, target: cleanTarget, hostAlias: cleanHost };
}

export async function fetchContainerLogs({
  kind = 'docker',
  target = '',
  namespace = 'default',
  pod = '',
  container = '',
  context = '',
  tail = 120,
  hostAlias = '',
  useTailscale = false,
} = {}) {
  const n = Math.min(400, Math.max(20, Math.round(Number(tail) || 120)));

  if (kind === 'kubectl') {
    const cleanPod = String(pod || '').trim();
    const cleanNs = String(namespace || 'default').trim();
    const cleanCtr = String(container || '').trim();
    const cleanCtx = String(context || '').trim();
    if (!cleanPod || !/^[A-Za-z0-9._-]+$/.test(cleanPod)) {
      throw new Error('Invalid Kubernetes pod name');
    }
    if (!cleanNs || !/^[A-Za-z0-9._-]+$/.test(cleanNs)) {
      throw new Error('Invalid Kubernetes namespace');
    }
    if (cleanCtr && !/^[A-Za-z0-9._-]+$/.test(cleanCtr)) {
      throw new Error('Invalid Kubernetes container name');
    }
    const args = ['logs', '-n', cleanNs, cleanPod, `--tail=${n}`, '--timestamps'];
    if (cleanCtr) args.push('-c', cleanCtr);
    if (cleanCtx) args.unshift('--context', cleanCtx);
    const { stdout, stderr } = await execFileAsync(resolveKubectlBin(), args, {
      timeout: 8000,
      env: cleanEnv(),
      maxBuffer: 2 * 1024 * 1024,
    });
    return { ok: true, logs: String(stdout || stderr || '') };
  }

  const cleanTarget = String(target || '').trim();
  if (!cleanTarget || !/^[A-Za-z0-9_.-]+$/.test(cleanTarget)) {
    throw new Error('Invalid Docker container ID or name');
  }
  const cleanHost = String(hostAlias || '').trim();
  if (!cleanHost) {
    const { stdout, stderr } = await execFileAsync(
      resolveDockerBin(),
      ['logs', '--tail', String(n), '--timestamps', cleanTarget],
      { timeout: 8000, env: cleanEnv(), maxBuffer: 2 * 1024 * 1024 }
    );
    return { ok: true, logs: `${stdout || ''}${stderr || ''}` };
  }

  const out = await withSshBatchSession(
    cleanHost,
    async ({ target: sshTarget, sshBin, identityArgs }) => {
      const { stdout, stderr } = await execFileAsync(
        sshBin,
        [
          '-o',
          'BatchMode=yes',
          '-o',
          'ConnectTimeout=7',
          '-o',
          'StrictHostKeyChecking=accept-new',
          ...identityArgs,
          sshTarget,
          `docker logs --tail ${n} --timestamps ${escapeShellArg(cleanTarget)} 2>&1`,
        ],
        { timeout: 10000, env: cleanEnv(), maxBuffer: 2 * 1024 * 1024 }
      );
      return `${stdout || ''}${stderr || ''}`;
    },
    { useTailscale: Boolean(useTailscale) }
  );
  return { ok: true, logs: out };
}

/**
 * Build safe executable + argv for attaching an interactive shell (or live log tail)
 * to a local Docker container, remote SSH Docker container, or Kubernetes pod via node-pty.
 */
export function buildContainerExecSpec(spec) {
  if (!spec || typeof spec !== 'object') {
    throw new Error('Invalid container attach specification');
  }
  const kind = String(spec.kind || '');
  const mode = spec.mode === 'logs' ? 'logs' : 'shell';
  const shellCmd = 'command -v bash >/dev/null 2>&1 && exec bash || exec sh';

  if (kind === 'docker') {
    const target = String(spec.target || '').trim();
    if (!target || !/^[A-Za-z0-9_.-]+$/.test(target)) {
      throw new Error('Invalid Docker container ID or name');
    }
    const cwd = String(spec.cwd || '').trim();
    const hostAlias = String(spec.hostAlias || '').trim();
    if (hostAlias) {
      const sshTarget = resolveSshConnectTarget(hostAlias);
      const controlPath = getActiveSshControlSocket(sshTarget, {
        useTailscale: Boolean(spec.useTailscale),
      });
      let prepared = null;
      if (!controlPath) {
        try {
          prepared = prepareIdentityForAlias(sshTarget);
        } catch {
          prepared = null;
        }
      }
      const tailscaleArgs = getTailscaleSshProxyArgs({ useTailscale: Boolean(spec.useTailscale) });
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
      const workdirFlag = cwd && mode === 'shell' ? ` -w ${escapeShellArg(cwd)}` : '';
      const remoteCmd =
        mode === 'logs'
          ? `docker logs -f --tail 200 --timestamps ${escapeShellArg(target)}`
          : `docker exec -it${workdirFlag} ${escapeShellArg(target)} sh -c ${escapeShellArg(shellCmd)}`;
      return {
        bin: resolveSshBin(),
        args: [
          '-tt',
          '-o',
          'ConnectTimeout=10',
          '-o',
          'StrictHostKeyChecking=accept-new',
          '-o',
          'ServerAliveInterval=15',
          ...connArgs,
          sshTarget,
          remoteCmd,
        ],
        title: `${mode === 'logs' ? 'logs' : 'docker'}:${spec.name || target}@${hostAlias}`,
        cleanup: () => {
          try {
            prepared?.cleanup?.();
          } catch {
            /* ignore */
          }
        },
      };
    }
    const localArgs =
      mode === 'logs'
        ? ['logs', '-f', '--tail', '200', '--timestamps', target]
        : [
            'exec',
            '-it',
            ...(cwd ? ['-w', cwd] : []),
            target,
            'sh',
            '-c',
            shellCmd,
          ];
    return {
      bin: resolveDockerBin(),
      args: localArgs,
      title: `${mode === 'logs' ? 'logs' : 'docker'}:${spec.name || target}`,
    };
  }

  if (kind === 'kubectl') {
    const pod = String(spec.pod || '').trim();
    const namespace = String(spec.namespace || 'default').trim();
    const container = String(spec.container || '').trim();
    const context = String(spec.context || '').trim();
    if (!pod || !/^[A-Za-z0-9._-]+$/.test(pod)) {
      throw new Error('Invalid Kubernetes pod name');
    }
    if (!namespace || !/^[A-Za-z0-9._-]+$/.test(namespace)) {
      throw new Error('Invalid Kubernetes namespace');
    }
    if (container && !/^[A-Za-z0-9._-]+$/.test(container)) {
      throw new Error('Invalid Kubernetes container name');
    }
    const args =
      mode === 'logs'
        ? ['logs', '-f', '--tail=200', '--timestamps', '-n', namespace, pod]
        : ['exec', '-it', '-n', namespace, pod];
    if (container) args.push('-c', container);
    if (context) args.unshift('--context', context);
    if (mode !== 'logs') args.push('--', 'sh', '-c', shellCmd);
    return {
      bin: resolveKubectlBin(),
      args,
      title: `${mode === 'logs' ? 'k8s-logs' : 'k8s'}:${pod}`,
    };
  }

  throw new Error(`Unsupported attach kind: ${kind}`);
}
