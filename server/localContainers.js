import { execFile } from 'child_process';
import { promisify } from 'util';

const execFileAsync = promisify(execFile);

function cleanEnv() {
  const env = { ...process.env };
  delete env.ELECTRON_RUN_AS_NODE;
  return env;
}

async function listLocalDockerContainers() {
  try {
    const { stdout } = await execFileAsync(
      'docker',
      ['ps', '--format', '{{json .}}'],
      { timeout: 4500, env: cleanEnv(), maxBuffer: 2 * 1024 * 1024 }
    );
    const containers = String(stdout || '')
      .split(/\r?\n/)
      .map((line) => line.trim())
      .filter(Boolean)
      .map((line) => {
        try {
          const obj = JSON.parse(line);
          return {
            id: obj.ID || '',
            name: obj.Names || obj.ID || '',
            image: obj.Image || '',
            status: obj.Status || '',
            state: obj.State || 'running',
            ports: obj.Ports || '',
          };
        } catch {
          return null;
        }
      })
      .filter(Boolean);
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

async function listLocalKubePods() {
  try {
    let context = '';
    try {
      const ctxRes = await execFileAsync('kubectl', ['config', 'current-context'], {
        timeout: 2500,
        env: cleanEnv(),
      });
      context = String(ctxRes.stdout || '').trim();
    } catch {
      context = '';
    }

    const { stdout } = await execFileAsync(
      'kubectl',
      ['get', 'pods', '-A', '--field-selector=status.phase=Running', '-o', 'json'],
      { timeout: 5500, env: cleanEnv(), maxBuffer: 6 * 1024 * 1024 }
    );
    const parsed = JSON.parse(String(stdout || '{}'));
    const pods = (Array.isArray(parsed.items) ? parsed.items : [])
      .slice(0, 120)
      .map((item) => {
        const containers = (item.spec?.containers || []).map((c) => c.name).filter(Boolean);
        const statuses = item.status?.containerStatuses || [];
        const readyCount = statuses.filter((s) => s.ready).length;
        return {
          name: item.metadata?.name || '',
          namespace: item.metadata?.namespace || 'default',
          phase: item.status?.phase || 'Running',
          ready: `${readyCount}/${Math.max(containers.length, statuses.length)}`,
          containers,
          node: item.spec?.nodeName || '',
        };
      })
      .filter((p) => p.name);

    return { available: true, context, pods, note: null };
  } catch (err) {
    const msg = String(err?.stderr || err?.message || '').trim();
    const missing = err?.code === 'ENOENT' || /not found/i.test(msg);
    return {
      available: false,
      context: '',
      pods: [],
      note: missing
        ? 'kubectl CLI not found locally'
        : msg.split(/\r?\n/)[0] || 'No reachable Kubernetes cluster',
    };
  }
}

export async function listLocalContainersAndPods() {
  const [docker, kubernetes] = await Promise.all([
    listLocalDockerContainers(),
    listLocalKubePods(),
  ]);
  return { docker, kubernetes };
}

/**
 * Build safe executable + argv for attaching an interactive shell to a local Docker container
 * or Kubernetes pod via node-pty.
 */
export function buildContainerExecSpec(spec) {
  if (!spec || typeof spec !== 'object') {
    throw new Error('Invalid container attach specification');
  }
  const kind = String(spec.kind || '');
  const shellCmd = 'command -v bash >/dev/null 2>&1 && exec bash || exec sh';

  if (kind === 'docker') {
    const target = String(spec.target || '').trim();
    if (!target || !/^[A-Za-z0-9_.-]+$/.test(target)) {
      throw new Error('Invalid Docker container ID or name');
    }
    return {
      bin: process.platform === 'win32' ? 'docker.exe' : 'docker',
      args: ['exec', '-it', target, 'sh', '-c', shellCmd],
      title: `docker:${spec.name || target}`,
    };
  }

  if (kind === 'kubectl') {
    const pod = String(spec.pod || '').trim();
    const namespace = String(spec.namespace || 'default').trim();
    const container = String(spec.container || '').trim();
    if (!pod || !/^[A-Za-z0-9._-]+$/.test(pod)) {
      throw new Error('Invalid Kubernetes pod name');
    }
    if (!namespace || !/^[A-Za-z0-9._-]+$/.test(namespace)) {
      throw new Error('Invalid Kubernetes namespace');
    }
    if (container && !/^[A-Za-z0-9._-]+$/.test(container)) {
      throw new Error('Invalid Kubernetes container name');
    }
    const args = ['exec', '-it', '-n', namespace, pod];
    if (container) args.push('-c', container);
    args.push('--', 'sh', '-c', shellCmd);
    return {
      bin: process.platform === 'win32' ? 'kubectl.exe' : 'kubectl',
      args,
      title: `k8s:${pod}`,
    };
  }

  throw new Error(`Unsupported attach kind: ${kind}`);
}
