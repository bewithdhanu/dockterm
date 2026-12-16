import express from 'express';
import { createServer } from 'http';
import { WebSocketServer } from 'ws';
import * as pty from '@homebridge/node-pty-prebuilt-multiarch';
import fs from 'fs';
import os from 'os';
import path from 'path';
import { fileURLToPath } from 'url';
import { randomUUID, timingSafeEqual } from 'crypto';
import { execFileSync } from 'child_process';
import { listSshHosts, readRawConfig, writeRawConfig, upsertHost, deleteHost, getConfigPath, resolveSshConnectTarget, findSshHost } from './sshConfig.js';
import {
  listSnippets,
  createSnippet,
  updateSnippet,
  deleteSnippet,
  getSnippetsPath,
} from './snippets.js';
import {
  getProcessTreeStats,
  getRemoteSshStats,
  killPidOnHost,
  killPortOnHost,
  killPidOnRemote,
  killPortOnRemote,
  killCommandForPty,
  killPortCommandForPty,
  platformInfo,
  invalidatePublicIpCache,
} from './sessionStats.js';
import {
  getTailscaleStatus,
  toggleTailscale,
  connectTailscale,
  disconnectTailscale,
  logoutTailscale,
  setTailscaleExitNode,
  getTailscaleSshProxyArgs,
  getTailscalePtyEnv,
  initTailscaleOnStartup,
  stopTailscaleSync,
  onTailscaleStateChange,
} from './tailscale.js';
import {
  sftpConnect,
  sftpDisconnect,
  sftpListSessions,
  sftpList,
  sftpMkdir,
  sftpCreateFile,
  sftpRename,
  sftpDelete,
  sftpChmod,
  sftpReadText,
  sftpWriteText,
  sftpStartTransfer,
  sftpCancelTransfer,
  sftpListTransfers,
  sftpClearCompletedTransfers,
  onSftpTransferEvent,
  closeAllSftpSessions,
} from './sftpManager.js';
import {
  readAllHostMeta,
  setHostMeta,
  renameHostMeta,
  deleteHostMeta,
  bulkUpdateHostTags,
} from './hostMeta.js';
import {
  listTunnels,
  createTunnel,
  updateTunnel,
  deleteTunnel,
  startTunnel,
  stopTunnel,
  stopAllTunnels,
  onTunnelStatusChange,
} from './tunnelManager.js';
import {
  listSshKeys,
  generateSshKey,
  fixSshKeyPermissions,
  readOrDerivePublicKey,
  copySshKeyToHost,
} from './sshKeys.js';
import {
  listRemoteDocker,
  dockerContainerAction,
  dockerContainerLogs,
  listRemoteSystemd,
  systemdServiceAction,
  systemdServiceLogs,
} from './remoteOps.js';
import { probeFleetHosts } from './fleetHealth.js';
import { createLogStreamManager } from './logStreamer.js';
import {
  listLocalContainersAndPods,
  buildContainerExecSpec,
  runDockerContainerAction,
  fetchContainerLogs,
} from './localContainers.js';
import {
  detectInstalledEditors,
  openInExternalEditor,
} from './editorLauncher.js';
import { checkForUpdates, getAppVersion } from './updateCheck.js';
import { runMultiHostCommand } from './multiExec.js';
import { diffSftpDirectories } from './sftpDiff.js';
import {
  openRemoteInLocalEditor,
  listLocalEdits,
  stopLocalEdit,
  stopAllLocalEdits,
  onLocalEditChange,
} from './sftpLocalEdit.js';
import {
  fmList,
  fmMkdir,
  fmCreateFile,
  fmRename,
  fmDelete,
  fmChmod,
  fmPaste,
  fmArchive,
  fmExtract,
  fmDownload,
  fmUpload,
} from './fileManager.js';
import { getHostPassword, setHostPassword } from './hostPasswords.js';
import { pickIdentityFileNative } from './pickFile.js';
import { readIdentityPreview } from './identityPreview.js';
import { detectHostOs } from './detectHostOs.js';
import {
  hostUsesPassword,
  prepareIdentityForAlias,
  prepareSshControlMaster,
  sshIdentityArgs,
  sshPasswordArgs,
} from './sshSessionIdentity.js';
import {
  getProcessCwd,
  escapeShellArg,
  listHostProcesses,
  listRemoteProcesses,
  listHostPorts,
  listRemotePorts,
  resolveExistingCwd,
} from './processInfo.js';

const __dirname = path.dirname(fileURLToPath(import.meta.url));
const root = process.env.DOCKTERM_ROOT || path.join(__dirname, '..');
const PORT = process.env.PORT || 3001;
const isProd = process.env.NODE_ENV === 'production';

const AUTH_TOKEN = process.env.DOCKTERM_AUTH_TOKEN
  ? String(process.env.DOCKTERM_AUTH_TOKEN)
  : '';
const AUTH_COOKIE_NAME = 'dockterm_token';
let boundServerPort = null;

function timingSafeMatch(a, b) {
  const bufA = Buffer.from(String(a || ''), 'utf8');
  const bufB = Buffer.from(String(b || ''), 'utf8');
  if (bufA.length === 0 || bufA.length !== bufB.length) return false;
  return timingSafeEqual(bufA, bufB);
}

function parseCookie(cookieHeader, name) {
  const raw = String(cookieHeader || '');
  if (!raw) return '';
  for (const part of raw.split(';')) {
    const idx = part.indexOf('=');
    if (idx <= 0) continue;
    const k = part.slice(0, idx).trim();
    if (k === name) {
      try {
        return decodeURIComponent(part.slice(idx + 1).trim());
      } catch {
        return part.slice(idx + 1).trim();
      }
    }
  }
  return '';
}

function isLocalHostname(hostname) {
  const h = String(hostname || '').toLowerCase();
  if (h === '127.0.0.1' || h === 'localhost' || h === '::1' || h === '[::1]') {
    return true;
  }
  const configured = String(process.env.HOST || '').trim().toLowerCase();
  if (configured && configured !== '0.0.0.0' && configured !== '::') {
    return h === configured;
  }
  return false;
}

function isAllowedHostHeader(hostHeader) {
  const raw = String(hostHeader || '').trim();
  if (!raw) return false;
  try {
    const u = new URL(`http://${raw}`);
    return isLocalHostname(u.hostname);
  } catch {
    return false;
  }
}

function isAllowedOriginHeader(originHeader) {
  if (!originHeader) return true;
  try {
    const u = new URL(String(originHeader));
    if (u.protocol !== 'http:' && u.protocol !== 'https:') return false;
    if (!isLocalHostname(u.hostname)) return false;
    if (isProd && boundServerPort != null) {
      const originPort = u.port || (u.protocol === 'https:' ? '443' : '80');
      if (originPort !== String(boundServerPort)) return false;
    }
    return true;
  } catch {
    return false;
  }
}

function hasValidAuth(req) {
  if (!AUTH_TOKEN) return true;
  const headerToken = req.headers?.['x-dockterm-token'];
  if (typeof headerToken === 'string' && timingSafeMatch(headerToken, AUTH_TOKEN)) {
    return true;
  }
  const cookieToken = parseCookie(req.headers?.cookie, AUTH_COOKIE_NAME);
  if (cookieToken && timingSafeMatch(cookieToken, AUTH_TOKEN)) {
    return true;
  }
  return false;
}

const app = express();
const server = createServer(app);
const wss = new WebSocketServer({
  server,
  path: '/ws',
  verifyClient: ({ req }, done) => {
    if (!isAllowedHostHeader(req.headers.host) || !isAllowedOriginHeader(req.headers.origin)) {
      done(false, 403, 'Forbidden');
      return;
    }
    if (!hasValidAuth(req)) {
      done(false, 401, 'Unauthorized');
      return;
    }
    done(true);
  },
});

app.use((req, res, next) => {
  if (!isAllowedHostHeader(req.headers.host)) {
    return res.status(403).json({ error: 'Forbidden host' });
  }
  next();
});

app.get('/api/health', (req, res) => {
  res.json({
    ok: true,
    app: 'dockterm',
    authRequired: Boolean(AUTH_TOKEN),
    authenticated: hasValidAuth(req),
  });
});

app.use('/api', (req, res, next) => {
  if (!isAllowedOriginHeader(req.headers.origin)) {
    return res.status(403).json({ error: 'Forbidden origin' });
  }
  if (!hasValidAuth(req)) {
    return res.status(401).json({ error: 'Unauthorized' });
  }
  next();
});

app.use(express.json({ limit: '48mb' }));

app.get('/api/ssh-hosts', (_req, res) => {
  try {
    const hosts = listSshHosts();
    const configPath = getConfigPath();
    res.json({
      configPath,
      exists: fs.existsSync(configPath),
      hosts,
    });
  } catch (err) {
    const message = err instanceof Error ? err.message : String(err);
    res.status(500).json({ error: message, hosts: [] });
  }
});

app.get('/api/ssh-config', (_req, res) => {
  try {
    res.json({
      path: getConfigPath(),
      content: readRawConfig(),
    });
  } catch (err) {
    const message = err instanceof Error ? err.message : String(err);
    res.status(500).json({ error: message });
  }
});

app.put('/api/ssh-config', (req, res) => {
  try {
    const content = req.body?.content;
    if (typeof content !== 'string') {
      return res.status(400).json({ error: 'content string required' });
    }
    const result = writeRawConfig(content);
    res.json({ ok: true, ...result, hosts: listSshHosts() });
  } catch (err) {
    const message = err instanceof Error ? err.message : String(err);
    res.status(400).json({ error: message });
  }
});

app.post('/api/ssh-hosts', (req, res) => {
  try {
    const host = upsertHost(req.body || {});
    res.json({ ok: true, host, hosts: listSshHosts() });
  } catch (err) {
    const message = err instanceof Error ? err.message : String(err);
    res.status(400).json({ error: message });
  }
});

app.put('/api/ssh-hosts/:alias', (req, res) => {
  try {
    const originalAlias = decodeURIComponent(req.params.alias);
    const host = upsertHost(req.body || {}, { originalAlias });
    if (host?.alias && host.alias !== originalAlias) {
      renameHostMeta(originalAlias, host.alias);
    }
    res.json({ ok: true, host, hosts: listSshHosts() });
  } catch (err) {
    const message = err instanceof Error ? err.message : String(err);
    res.status(400).json({ error: message });
  }
});

app.put('/api/ssh-hosts/:alias/password', (req, res) => {
  try {
    const alias = decodeURIComponent(req.params.alias);
    const host = findSshHost(alias);
    if (!host) {
      return res.status(404).json({ error: `Host "${alias}" not found` });
    }
    const password = req.body?.password;
    if (typeof password !== 'string' || !password) {
      return res.status(400).json({ error: 'Password is required' });
    }
    setHostPassword(host.sshAlias, password);
    res.json({ ok: true, passwordSaved: true });
  } catch (err) {
    const message = err instanceof Error ? err.message : String(err);
    res.status(400).json({ error: message });
  }
});

app.delete('/api/ssh-hosts/:alias', (req, res) => {
  try {
    const alias = decodeURIComponent(req.params.alias);
    const result = deleteHost(alias);
    deleteHostMeta(alias);
    res.json({ ok: true, ...result, hosts: listSshHosts() });
  } catch (err) {
    const message = err instanceof Error ? err.message : String(err);
    res.status(400).json({ error: message });
  }
});

// Host organization metadata (favorites, groups, tags, env badges)
app.get('/api/host-meta', (_req, res) => {
  res.json({ ok: true, meta: readAllHostMeta() });
});
app.put('/api/host-meta/:alias', (req, res) => {
  try {
    const alias = decodeURIComponent(req.params.alias);
    const result = setHostMeta(alias, req.body || {});
    res.json({ ok: true, ...result });
  } catch (err) {
    const message = err instanceof Error ? err.message : String(err);
    res.status(400).json({ ok: false, error: message });
  }
});
app.post('/api/host-meta/bulk-tags', (req, res) => {
  try {
    const result = bulkUpdateHostTags(req.body || {});
    res.json({ ok: true, ...result });
  } catch (err) {
    const message = err instanceof Error ? err.message : String(err);
    res.status(400).json({ ok: false, error: message });
  }
});

// Visual SSH port forwarding / tunnel manager
app.get('/api/tunnels', (_req, res) => {
  res.json({ ok: true, tunnels: listTunnels() });
});
app.post('/api/tunnels', (req, res) => {
  try {
    res.json({ ok: true, ...createTunnel(req.body || {}) });
  } catch (err) {
    res.status(400).json({ ok: false, error: err instanceof Error ? err.message : String(err) });
  }
});
app.put('/api/tunnels/:id', (req, res) => {
  try {
    res.json({ ok: true, ...updateTunnel(decodeURIComponent(req.params.id), req.body || {}) });
  } catch (err) {
    res.status(400).json({ ok: false, error: err instanceof Error ? err.message : String(err) });
  }
});
app.delete('/api/tunnels/:id', (req, res) => {
  try {
    res.json({ ok: true, ...deleteTunnel(decodeURIComponent(req.params.id)) });
  } catch (err) {
    res.status(400).json({ ok: false, error: err instanceof Error ? err.message : String(err) });
  }
});
app.post('/api/tunnels/:id/start', (req, res) => {
  try {
    res.json({ ok: true, ...startTunnel(decodeURIComponent(req.params.id)) });
  } catch (err) {
    res.status(400).json({ ok: false, error: err instanceof Error ? err.message : String(err) });
  }
});
app.post('/api/tunnels/:id/stop', (req, res) => {
  res.json(stopTunnel(decodeURIComponent(req.params.id)));
});

// Built-in SSH Key Manager
app.get('/api/ssh-keys', async (_req, res) => {
  try {
    res.json({ ok: true, ...(await listSshKeys()) });
  } catch (err) {
    res.status(500).json({ ok: false, error: err instanceof Error ? err.message : String(err) });
  }
});
app.post('/api/ssh-keys/generate', async (req, res) => {
  try {
    res.json({ ok: true, ...(await generateSshKey(req.body || {})) });
  } catch (err) {
    res.status(400).json({ ok: false, error: err instanceof Error ? err.message : String(err) });
  }
});
app.post('/api/ssh-keys/public-key', async (req, res) => {
  try {
    const id = req.body?.keyId || req.body?.keyName || '';
    res.json(await readOrDerivePublicKey(id));
  } catch (err) {
    res.status(400).json({ ok: false, error: err instanceof Error ? err.message : String(err) });
  }
});
app.post('/api/ssh-keys/fix-perms', async (req, res) => {
  try {
    const id = req.body?.keyId || req.body?.keyName || '';
    res.json({ ok: true, ...(await fixSshKeyPermissions(id)) });
  } catch (err) {
    res.status(400).json({ ok: false, error: err instanceof Error ? err.message : String(err) });
  }
});
app.post('/api/ssh-keys/:name/fix-perms', async (req, res) => {
  try {
    res.json({ ok: true, ...(await fixSshKeyPermissions(decodeURIComponent(req.params.name))) });
  } catch (err) {
    res.status(400).json({ ok: false, error: err instanceof Error ? err.message : String(err) });
  }
});
app.post('/api/ssh-keys/copy-id', async (req, res) => {
  try {
    res.json(await copySshKeyToHost(req.body || {}));
  } catch (err) {
    res.status(400).json({ ok: false, error: err instanceof Error ? err.message : String(err) });
  }
});

// Remote Ops: Docker & Systemd Inspector + Multi-Host Command Runner
app.post('/api/ops/docker/list', async (req, res) => {
  try {
    const result = await listRemoteDocker(req.body?.alias, { useTailscale: Boolean(req.body?.useTailscale) });
    res.json({ ok: true, ...result });
  } catch (err) {
    res.status(400).json({ ok: false, error: err instanceof Error ? err.message : String(err) });
  }
});
app.post('/api/ops/docker/action', async (req, res) => {
  try {
    const result = await dockerContainerAction(req.body?.alias, req.body?.container, req.body?.action, {
      useTailscale: Boolean(req.body?.useTailscale),
    });
    res.json(result);
  } catch (err) {
    res.status(400).json({ ok: false, error: err instanceof Error ? err.message : String(err) });
  }
});
app.post('/api/ops/docker/logs', async (req, res) => {
  try {
    const result = await dockerContainerLogs(req.body?.alias, req.body?.container, {
      lines: req.body?.lines,
      useTailscale: Boolean(req.body?.useTailscale),
    });
    res.json(result);
  } catch (err) {
    res.status(400).json({ ok: false, error: err instanceof Error ? err.message : String(err) });
  }
});
app.post('/api/ops/systemd/list', async (req, res) => {
  try {
    const result = await listRemoteSystemd(req.body?.alias, { useTailscale: Boolean(req.body?.useTailscale) });
    res.json({ ok: true, ...result });
  } catch (err) {
    res.status(400).json({ ok: false, error: err instanceof Error ? err.message : String(err) });
  }
});
app.post('/api/ops/systemd/action', async (req, res) => {
  try {
    const result = await systemdServiceAction(req.body?.alias, req.body?.unit, req.body?.action, {
      useTailscale: Boolean(req.body?.useTailscale),
    });
    res.json(result);
  } catch (err) {
    res.status(400).json({ ok: false, error: err instanceof Error ? err.message : String(err) });
  }
});
app.post('/api/ops/systemd/logs', async (req, res) => {
  try {
    const result = await systemdServiceLogs(req.body?.alias, req.body?.unit, {
      lines: req.body?.lines,
      useTailscale: Boolean(req.body?.useTailscale),
    });
    res.json(result);
  } catch (err) {
    res.status(400).json({ ok: false, error: err instanceof Error ? err.message : String(err) });
  }
});
app.post('/api/ops/multi-exec', async (req, res) => {
  try {
    const result = await runMultiHostCommand(req.body || {});
    res.json({ ok: true, ...result });
  } catch (err) {
    res.status(400).json({ ok: false, error: err instanceof Error ? err.message : String(err) });
  }
});

// Fleet Health Dashboard, Local Docker/K8s Quick-Attach, External Editors (Cursor / VS Code), and Updates
app.post('/api/fleet/probe', async (req, res) => {
  try {
    const result = await probeFleetHosts(req.body || {});
    res.json({ ok: true, ...result });
  } catch (err) {
    res.status(400).json({ ok: false, error: err instanceof Error ? err.message : String(err) });
  }
});
app.get('/api/containers', async (req, res) => {
  try {
    const includeStopped =
      req.query.includeStopped === '1' || req.query.includeStopped === 'true';
    const hostAlias = typeof req.query.hostAlias === 'string' ? req.query.hostAlias : '';
    const useTailscale =
      req.query.useTailscale === '1' || req.query.useTailscale === 'true';
    const kubeContext = typeof req.query.kubeContext === 'string' ? req.query.kubeContext : '';
    res.json({
      ok: true,
      ...(await listLocalContainersAndPods({
        includeStopped,
        hostAlias,
        useTailscale,
        kubeContext,
      })),
    });
  } catch (err) {
    res.status(500).json({ ok: false, error: err instanceof Error ? err.message : String(err) });
  }
});
app.post('/api/containers/action', async (req, res) => {
  try {
    res.json(await runDockerContainerAction(req.body || {}));
  } catch (err) {
    res.status(400).json({ ok: false, error: err instanceof Error ? err.message : String(err) });
  }
});
app.post('/api/containers/logs', async (req, res) => {
  try {
    res.json(await fetchContainerLogs(req.body || {}));
  } catch (err) {
    res.status(400).json({ ok: false, error: err instanceof Error ? err.message : String(err) });
  }
});
app.get('/api/editors', (_req, res) => {
  res.json({ ok: true, ...detectInstalledEditors() });
});
app.post('/api/open-editor', (req, res) => {
  try {
    res.json(openInExternalEditor(req.body || {}));
  } catch (err) {
    res.status(400).json({ ok: false, error: err instanceof Error ? err.message : String(err) });
  }
});
app.get('/api/version', (_req, res) => {
  res.json({ ok: true, version: getAppVersion() });
});
app.get('/api/updates/check', async (req, res) => {
  try {
    const force = req.query.force === '1' || req.query.force === 'true';
    res.json(await checkForUpdates({ force }));
  } catch (err) {
    res.status(502).json({
      ok: false,
      currentVersion: getAppVersion(),
      error: err instanceof Error ? err.message : String(err),
    });
  }
});

app.post('/api/pick-identity-file', async (_req, res) => {
  try {
    const filePath = await pickIdentityFileNative();
    if (!filePath) return res.json({ cancelled: true, path: null });
    res.json({ cancelled: false, path: filePath });
  } catch (err) {
    const message = err instanceof Error ? err.message : String(err);
    res.status(500).json({ error: message });
  }
});

app.get('/api/identity-preview', (req, res) => {
  try {
    const filePath = req.query.path;
    if (!filePath || typeof filePath !== 'string') {
      return res.status(400).json({ error: 'path query required' });
    }
    res.json(readIdentityPreview(filePath));
  } catch (err) {
    const message = err instanceof Error ? err.message : String(err);
    res.status(400).json({ error: message });
  }
});

function fmHandler(fn) {
  return async (req, res) => {
    try {
      const body = { ...(req.body || {}) };
      const result = await fn(body);
      res.json({ ok: true, ...result });
    } catch (err) {
      const message = err instanceof Error ? err.message : String(err);
      res.status(400).json({ ok: false, error: message });
    }
  };
}

app.post('/api/fm/list', fmHandler(fmList));
app.post('/api/fm/mkdir', fmHandler(fmMkdir));
app.post('/api/fm/create-file', fmHandler(fmCreateFile));
app.post('/api/fm/rename', fmHandler(fmRename));
app.post('/api/fm/delete', fmHandler(fmDelete));
app.post('/api/fm/chmod', fmHandler(fmChmod));
app.post('/api/fm/paste', fmHandler(fmPaste));
app.post('/api/fm/archive', fmHandler(fmArchive));
app.post('/api/fm/extract', fmHandler(fmExtract));
app.post('/api/fm/download', fmHandler(fmDownload));
app.post('/api/fm/upload', fmHandler(fmUpload));

app.get('/api/ssh-hosts/:alias/os', async (req, res) => {
  try {
    const alias = decodeURIComponent(req.params.alias);
    const useTailscale =
      req.query.useTailscale === '1' || req.query.useTailscale === 'true';
    const info = await detectHostOs(alias, { useTailscale });
    res.json({ ok: true, alias, ...info });
  } catch (err) {
    const message = err instanceof Error ? err.message : String(err);
    res.status(400).json({ error: message });
  }
});

app.get('/api/snippets', (_req, res) => {
  try {
    res.json({
      path: getSnippetsPath(),
      snippets: listSnippets(),
    });
  } catch (err) {
    const message = err instanceof Error ? err.message : String(err);
    res.status(500).json({ error: message, snippets: [] });
  }
});

app.post('/api/snippets', (req, res) => {
  try {
    const result = createSnippet(req.body || {});
    res.json({ ok: true, ...result });
  } catch (err) {
    const message = err instanceof Error ? err.message : String(err);
    res.status(400).json({ error: message });
  }
});

app.put('/api/snippets/:id', (req, res) => {
  try {
    const id = decodeURIComponent(req.params.id);
    const result = updateSnippet(id, req.body || {});
    res.json({ ok: true, ...result });
  } catch (err) {
    const message = err instanceof Error ? err.message : String(err);
    res.status(400).json({ error: message });
  }
});

app.delete('/api/snippets/:id', (req, res) => {
  try {
    const id = decodeURIComponent(req.params.id);
    const result = deleteSnippet(id);
    res.json({ ok: true, ...result });
  } catch (err) {
    const message = err instanceof Error ? err.message : String(err);
    res.status(400).json({ error: message });
  }
});

// App-isolated Tailscale (userspace networking + exit node) endpoints
onTailscaleStateChange(() => {
  invalidatePublicIpCache();
});

app.get('/api/tailscale/status', async (_req, res) => {
  try {
    res.json({ ok: true, ...(await getTailscaleStatus()) });
  } catch (err) {
    const message = err instanceof Error ? err.message : String(err);
    res.status(500).json({ ok: false, error: message });
  }
});

app.post('/api/tailscale/toggle', async (req, res) => {
  try {
    const enabled = Boolean(req.body?.enabled);
    const status = await toggleTailscale(enabled);
    res.json({ ok: true, ...status });
  } catch (err) {
    const message = err instanceof Error ? err.message : String(err);
    res.status(400).json({ ok: false, error: message });
  }
});

app.post('/api/tailscale/connect', async (req, res) => {
  try {
    const authKey =
      typeof req.body?.authKey === 'string' ? req.body.authKey : undefined;
    const exitNode =
      req.body && 'exitNode' in req.body ? req.body.exitNode : undefined;
    const status = await connectTailscale({ authKey, exitNode });
    res.json({ ok: true, ...status });
  } catch (err) {
    const message = err instanceof Error ? err.message : String(err);
    res.status(400).json({ ok: false, error: message });
  }
});

app.post('/api/tailscale/disconnect', async (_req, res) => {
  try {
    const status = await disconnectTailscale();
    res.json({ ok: true, ...status });
  } catch (err) {
    const message = err instanceof Error ? err.message : String(err);
    res.status(400).json({ ok: false, error: message });
  }
});

app.post('/api/tailscale/logout', async (_req, res) => {
  try {
    const status = await logoutTailscale();
    res.json({ ok: true, ...status });
  } catch (err) {
    const message = err instanceof Error ? err.message : String(err);
    res.status(400).json({ ok: false, error: message });
  }
});

app.post('/api/tailscale/exit-node', async (req, res) => {
  try {
    const exitNode =
      typeof req.body?.exitNode === 'string' ? req.body.exitNode : null;
    const status = await setTailscaleExitNode(exitNode);
    res.json({ ok: true, ...status });
  } catch (err) {
    const message = err instanceof Error ? err.message : String(err);
    res.status(400).json({ ok: false, error: message });
  }
});

// Persistent SFTP workspace endpoints
function sftpHandler(fn) {
  return async (req, res) => {
    try {
      const result = await fn(req.body || {});
      res.json({ ok: true, ...result });
    } catch (err) {
      const message = err instanceof Error ? err.message : String(err);
      res.status(400).json({ ok: false, error: message });
    }
  };
}

app.get('/api/sftp/sessions', (_req, res) => {
  res.json({ ok: true, sessions: sftpListSessions() });
});
app.post('/api/sftp/connect', sftpHandler(sftpConnect));
app.post('/api/sftp/disconnect', (req, res) => {
  res.json(sftpDisconnect(req.body?.sessionId));
});
app.post('/api/sftp/list', sftpHandler(sftpList));
app.post('/api/sftp/mkdir', sftpHandler(sftpMkdir));
app.post('/api/sftp/create-file', sftpHandler(sftpCreateFile));
app.post('/api/sftp/rename', sftpHandler(sftpRename));
app.post('/api/sftp/delete', sftpHandler(sftpDelete));
app.post('/api/sftp/chmod', sftpHandler(sftpChmod));
app.post('/api/sftp/read-text', sftpHandler(sftpReadText));
app.post('/api/sftp/write-text', sftpHandler(sftpWriteText));
app.post('/api/sftp/transfer', (req, res) => {
  try {
    const transfer = sftpStartTransfer(req.body || {});
    res.json({ ok: true, transfer });
  } catch (err) {
    const message = err instanceof Error ? err.message : String(err);
    res.status(400).json({ ok: false, error: message });
  }
});
app.get('/api/sftp/transfers', (_req, res) => {
  res.json({ ok: true, transfers: sftpListTransfers() });
});
app.post('/api/sftp/transfers/:id/cancel', (req, res) => {
  res.json(sftpCancelTransfer(decodeURIComponent(req.params.id)));
});
app.post('/api/sftp/transfers/clear', (_req, res) => {
  res.json(sftpClearCompletedTransfers());
});
app.post('/api/sftp/diff', sftpHandler(diffSftpDirectories));
app.post('/api/sftp/open-local-editor', sftpHandler(openRemoteInLocalEditor));
app.get('/api/sftp/local-edits', (_req, res) => {
  res.json({ ok: true, watches: listLocalEdits() });
});
app.post('/api/sftp/local-edits/:id/stop', (req, res) => {
  res.json(stopLocalEdit(decodeURIComponent(req.params.id)));
});

function broadcastWs(payloadObj) {
  const payload = JSON.stringify(payloadObj);
  for (const client of wss.clients) {
    if (client.readyState === client.OPEN) {
      try {
        client.send(payload);
      } catch {
        /* ignore */
      }
    }
  }
}

onSftpTransferEvent((transfer) => {
  broadcastWs({ type: 'sftp-transfer', transfer });
});
onTunnelStatusChange((tunnels) => {
  broadcastWs({ type: 'tunnels-update', tunnels });
});
onLocalEditChange((watches) => {
  broadcastWs({ type: 'sftp-local-edits', watches });
});

const shellCandidates =
  os.platform() === 'win32'
    ? [process.env.SHELL, 'powershell.exe', 'cmd.exe'].filter(Boolean)
    : [process.env.SHELL, '/bin/zsh', '/bin/bash', '/bin/sh'].filter(Boolean);

function listShells() {
  const seen = new Set();
  const shells = [];
  for (const candidate of shellCandidates) {
    if (!candidate || seen.has(candidate)) continue;
    seen.add(candidate);
    if (candidate === 'powershell.exe' || candidate === 'cmd.exe') {
      shells.push(candidate);
      continue;
    }
    if (fs.existsSync(candidate)) {
      shells.push(candidate);
    } else {
      console.warn(`Shell not found, skipping: ${candidate}`);
    }
  }
  return shells;
}

/** @type {Map<string, import('node-pty').IPty>} */
const sessions = new Map();

/** @type {Map<string, {
 *   bytesIn: number,
 *   bytesOut: number,
 *   sampleIn: number,
 *   sampleOut: number,
 *   sampleAt: number,
 *   inRate: number,
 *   outRate: number,
 *   createdAt: number,
 *   alive: boolean,
 * }>} */
const sessionMeta = new Map();

function ensureMeta(id) {
  let meta = sessionMeta.get(id);
  if (!meta) {
    const now = Date.now();
    meta = {
      bytesIn: 0,
      bytesOut: 0,
      sampleIn: 0,
      sampleOut: 0,
      sampleAt: now,
      inRate: 0,
      outRate: 0,
      createdAt: now,
      alive: true,
    };
    sessionMeta.set(id, meta);
  }
  return meta;
}

function noteBytes(id, direction, byteLength) {
  const meta = ensureMeta(id);
  if (direction === 'in') meta.bytesIn += byteLength;
  else meta.bytesOut += byteLength;
}

function sampleRates(meta) {
  const now = Date.now();
  const dt = Math.max(0.001, (now - meta.sampleAt) / 1000);
  meta.inRate = (meta.bytesIn - meta.sampleIn) / dt;
  meta.outRate = (meta.bytesOut - meta.sampleOut) / dt;
  meta.sampleIn = meta.bytesIn;
  meta.sampleOut = meta.bytesOut;
  meta.sampleAt = now;
  return meta;
}

function byteLen(data) {
  if (typeof data === 'string') return Buffer.byteLength(data);
  if (Buffer.isBuffer(data)) return data.length;
  return String(data).length;
}

function ptyEnv({ useTailscale = false } = {}) {
  const env = {
    ...process.env,
    ...getTailscalePtyEnv({ useTailscale }),
    TERM: 'xterm-256color',
    COLORTERM: 'truecolor',
    // Prevent macOS zsh from printing "Restored session: …" on every PTY spawn.
    SHELL_SESSIONS_DISABLE: '1',
    // pyenv init can wait on a shim lock; fail fast instead of hanging the PTY.
    PYENV_REHASH_TIMEOUT: process.env.PYENV_REHASH_TIMEOUT || '0',
  };
  // Never leak Electron's headless Node flag into user interactive shells.
  delete env.ELECTRON_RUN_AS_NODE;
  return env;
}

/**
 * If a previous pyenv-rehash crashed, the prototype shim lock is left behind and
 * every new interactive shell blocks until PYENV_REHASH_TIMEOUT. Clear it when
 * no rehash is actually running.
 */
function clearStalePyenvRehashLock() {
  try {
    const root = process.env.PYENV_ROOT || path.join(os.homedir(), '.pyenv');
    const lockPath = path.join(root, 'shims', '.pyenv-shim');
    if (!fs.existsSync(lockPath)) return;
    try {
      execFileSync('pgrep', ['-f', 'pyenv-rehash'], {
        encoding: 'utf8',
        stdio: ['ignore', 'pipe', 'ignore'],
      });
      // A rehash is running — leave the lock alone.
      return;
    } catch {
      // pgrep exit 1 = no match
    }
    fs.unlinkSync(lockPath);
    console.log(`Cleared stale pyenv rehash lock: ${lockPath}`);
  } catch (err) {
    console.warn('Could not clear pyenv rehash lock:', err?.message || err);
  }
}

function createPty(cols = 80, rows = 24, { cwd, useTailscale = false } = {}) {
  const shells = listShells();
  if (shells.length === 0) {
    throw new Error(
      `No usable shell found. Tried: ${shellCandidates.join(', ') || '(none)'}`,
    );
  }

  clearStalePyenvRehashLock();

  const env = ptyEnv({ useTailscale });
  const startCwd = resolveExistingCwd(cwd) || os.homedir();
  // Non-login interactive shells only — login shells (-l) trigger zsh session restore spam.
  const argSets = [[]];

  /** @type {Error | null} */
  let lastError = null;

  for (const shell of shells) {
    for (const args of argSets) {
      try {
        const term = pty.spawn(shell, args, {
          name: 'xterm-256color',
          cols,
          rows,
          cwd: startCwd,
          env,
        });
        term.__shellPath = shell;
        term.__kind = 'shell';
        term.__cwd = startCwd;
        term.__useTailscale = Boolean(useTailscale);
        console.log(
          `PTY spawned: ${shell} args=${JSON.stringify(args)} cwd=${startCwd}${
            useTailscale ? ' (tailscale)' : ''
          }`,
        );
        return term;
      } catch (err) {
        lastError = err instanceof Error ? err : new Error(String(err));
        console.error(
          `PTY spawn failed for ${shell} args=${JSON.stringify(args)}:`,
          lastError,
        );
      }
    }
  }

  throw lastError || new Error('PTY spawn failed for all shells');
}

function stripAnsi(text) {
  return String(text || '')
    .replace(/\x1b\[[0-9;?]*[ -/]*[@-~]/g, '')
    .replace(/\r/g, '');
}

/** Write a saved password once, when OpenSSH actually asks for it. */
function maybeSendSavedPassword(term, data, notify) {
  const secret = term?.__savedPassword;
  if (!secret || term.__passwordSent) return;
  const tail = `${term.__pwTail || ''}${stripAnsi(data)}`.slice(-400);
  term.__pwTail = tail;
  if (!/password:\s*$/i.test(tail)) return;
  term.__passwordSent = true;
  term.__savedPassword = null;
  term.write(`${secret}\n`);
  notify?.();
}

function releasePtyExtras(term) {
  if (!term) return;
  try {
    term.__cleanupIdentity?.();
  } catch {
    /* ignore */
  }
  try {
    term.__cleanupControlMaster?.();
  } catch {
    /* ignore */
  }
  term.__cleanupIdentity = null;
  term.__cleanupControlMaster = null;
  term.__savedPassword = null;
}

function createSshPty(
  hostAlias,
  cols = 80,
  rows = 24,
  { remoteCwd, useTailscale = false } = {}
) {
  const requested = String(hostAlias || '').trim();
  if (!requested) {
    throw new Error('Invalid SSH host alias');
  }

  let alias;
  try {
    alias = resolveSshConnectTarget(requested);
  } catch (err) {
    throw new Error(err instanceof Error ? err.message : String(err));
  }
  if (/[\s;|&$`<>]/.test(alias)) {
    throw new Error('Invalid SSH host alias');
  }

  const sshBin =
    os.platform() === 'win32'
      ? 'ssh'
      : fs.existsSync('/usr/bin/ssh')
        ? '/usr/bin/ssh'
        : 'ssh';

  // Config keeps IdentityFile path; session auth uses key *contents* via a
  // 0600 temp file so OpenSSH won't fail on world-readable PEMs.
  // Password hosts skip keys and the agent so the PTY gets a password prompt.
  const passwordAuth = hostUsesPassword(alias);
  let identityCleanup = null;
  let identityPath = null;
  if (!passwordAuth) {
    try {
      const prepared = prepareIdentityForAlias(alias);
      if (prepared) {
        identityPath = prepared.path;
        identityCleanup = prepared.cleanup;
      }
    } catch (err) {
      throw new Error(
        err instanceof Error ? err.message : `Identity prepare failed: ${err}`
      );
    }
  }

  const tailscaleArgs = getTailscaleSshProxyArgs({ useTailscale });
  const controlMaster = prepareSshControlMaster(alias, { useTailscale });
  const args = [
    '-o',
    'LogLevel=INFO',
    '-o',
    'UpdateHostKeys=no',
    '-o',
    'ConnectTimeout=30',
    '-o',
    'ConnectionAttempts=1',
    '-o',
    'ServerAliveInterval=30',
    '-o',
    'ServerAliveCountMax=3',
    ...controlMaster.args,
    ...tailscaleArgs,
    ...(passwordAuth ? sshPasswordArgs() : sshIdentityArgs(identityPath)),
    alias,
  ];

  let term;
  try {
    // Quiet enough to avoid MOTD-like client chatter, but INFO surfaces
    // “Connecting to …” so the UI can reflect real progress when available.
    term = pty.spawn(sshBin, args, {
      name: 'xterm-256color',
      cols,
      rows,
      cwd: os.homedir(),
      env: ptyEnv({ useTailscale: false }),
    });
  } catch (err) {
    try {
      identityCleanup?.();
    } catch {
      /* ignore */
    }
    try {
      controlMaster.cleanup?.();
    } catch {
      /* ignore */
    }
    throw err;
  }

  term.__shellPath = sshBin;
  term.__kind = 'ssh';
  term.__sshHost = alias;
  term.__cwd = remoteCwd || null;
  term.__useTailscale = Boolean(useTailscale);
  term.__cleanupIdentity = identityCleanup;
  term.__cleanupControlMaster = controlMaster.cleanup;
  if (passwordAuth) {
    term.__savedPassword = getHostPassword(alias);
  }
  console.log(
    `SSH PTY spawned: ${sshBin} ${alias}${
      passwordAuth
        ? term.__savedPassword
          ? ' (saved password)'
          : ' (password)'
        : identityPath
          ? ' (session identity)'
          : ''
    }${tailscaleArgs.length ? ' (tailscale)' : ''}`
  );

  const buildRemoteCdCommand = (rawCwd) => {
    const trimmed = typeof rawCwd === 'string' ? rawCwd.trim() : '';
    if (!trimmed || trimmed === '~' || trimmed === '~/') return null;
    if (trimmed.startsWith('~/')) {
      const rel = trimmed.slice(2).replace(/^\/+/, '');
      if (!rel) return null;
      return `cd ~/${escapeShellArg(rel)}\n`;
    }
    return `cd ${escapeShellArg(trimmed)}\n`;
  };

  const cdCmd = !passwordAuth ? buildRemoteCdCommand(remoteCwd) : null;
  if (cdCmd) {
    // Only send `cd` AFTER SSH outputs an actual interactive shell prompt —
    // never inject into a connecting/failing SSH stream or leak into error logs.
    let pendingBuf = '';
    let settled = false;
    let dataSub = null;
    let exitSub = null;
    let guardTimer = null;
    const cleanupCd = () => {
      if (settled) return;
      settled = true;
      try {
        dataSub?.dispose?.();
      } catch {
        /* ignore */
      }
      try {
        exitSub?.dispose?.();
      } catch {
        /* ignore */
      }
      if (guardTimer) clearTimeout(guardTimer);
    };
    const stripSimpleAnsi = (s) =>
      String(s || '').replace(/\x1b\[[0-9;?]*[ -/]*[@-~]|\x1b\][^\x07\x1b]*(?:\x07|\x1b\\)/g, '');
    const looksLikePrompt = (s) => {
      const plain = stripSimpleAnsi(s).trimEnd();
      if (!plain) return false;
      const lastLine = plain.split(/\r?\n/).pop() || '';
      if (/password:|passphrase|continue connecting|verification code|socks|permission denied|connection closed/i.test(lastLine)) {
        return false;
      }
      return /[$#%❯➜]\s*$/.test(lastLine);
    };

    dataSub = term.onData((chunk) => {
      if (settled) return;
      pendingBuf = (pendingBuf + String(chunk || '')).slice(-2000);
      if (looksLikePrompt(pendingBuf)) {
        cleanupCd();
        try {
          term.write(cdCmd);
        } catch {
          /* ignore */
        }
      }
    });
    exitSub = term.onExit(() => cleanupCd());
    guardTimer = setTimeout(cleanupCd, 15000);
  }

  return term;
}

wss.on('connection', (ws) => {
  /** @type {Map<string, import('node-pty').IPty>} */
  const tabs = new Map();

  const send = (msg) => {
    if (ws.readyState === ws.OPEN) {
      ws.send(JSON.stringify(msg));
    }
  };
  const logStreams = createLogStreamManager(send);

  ws.on('message', async (raw) => {
    let msg;
    try {
      msg = JSON.parse(String(raw));
    } catch {
      return;
    }

    switch (msg.type) {
      case 'create': {
        const id = randomUUID();
        const cols = Math.max(2, msg.cols || 80);
        const rows = Math.max(1, msg.rows || 24);

        let ssh = typeof msg.ssh === 'string' ? msg.ssh.trim() : '';
        let cwd = typeof msg.cwd === 'string' ? msg.cwd : null;
        let remoteCwd = typeof msg.remoteCwd === 'string' ? msg.remoteCwd : null;
        let useTailscale =
          typeof msg.useTailscale === 'boolean' ? msg.useTailscale : null;

        // Clone state from an existing session (split / duplicate).
        if (msg.cloneFrom) {
          const src =
            tabs.get(msg.cloneFrom) || sessions.get(msg.cloneFrom);
          if (src) {
            if (useTailscale === null) {
              useTailscale = Boolean(src.__useTailscale);
            }
            if (src.__kind === 'ssh' && src.__sshHost) {
              ssh = src.__sshHost;
              remoteCwd = remoteCwd || src.__cwd || null;
            } else {
              // Prefer reported cwd, else inspect process.
              if (!cwd) cwd = src.__cwd || null;
            }
          }
        }

        const sessionUseTailscale = Boolean(useTailscale);

        let term;
        try {
          if (msg.containerExec) {
            const spec = buildContainerExecSpec(msg.containerExec);
            term = pty.spawn(spec.bin, spec.args, {
              name: 'xterm-256color',
              cols,
              rows,
              cwd: os.homedir(),
              env: ptyEnv({ useTailscale: false }),
            });
            term.__shellPath = spec.bin;
            term.__kind = 'container';
            term.__sshHost = msg.containerExec.hostAlias || null;
            term.__cwd = null;
            term.__useTailscale = Boolean(msg.containerExec.useTailscale);
            term.__cleanupIdentity = spec.cleanup || null;
            if (!msg.title) msg.title = spec.title;
          } else if (ssh) {
            term = createSshPty(ssh, cols, rows, {
              remoteCwd,
              useTailscale: sessionUseTailscale,
            });
          } else {
            // If cloning local and cwd unknown, resolve from source pid.
            if (!cwd && msg.cloneFrom) {
              const src =
                tabs.get(msg.cloneFrom) || sessions.get(msg.cloneFrom);
              if (src?.pid) {
                cwd = (await getProcessCwd(src.pid)) || cwd;
              }
            }
            term = createPty(cols, rows, {
              cwd,
              useTailscale: sessionUseTailscale,
            });
          }
        } catch (err) {
          const message = err instanceof Error ? err.message : String(err);
          console.error('PTY spawn failed:', err);
          send({ type: 'error', message: `PTY spawn failed: ${message}` });
          return;
        }

        tabs.set(id, term);
        sessions.set(id, term);
        ensureMeta(id);

        term.onData((data) => {
          maybeSendSavedPassword(term, data, () => {
            send({ type: 'ssh-password-sent', id });
          });
          noteBytes(id, 'out', byteLen(data));
          send({ type: 'output', id, data });
        });

        term.onExit(({ exitCode }) => {
          const meta = sessionMeta.get(id);
          if (meta) meta.alive = false;
          releasePtyExtras(term);
          send({
            type: 'exit',
            id,
            exitCode: exitCode ?? 0,
          });
          tabs.delete(id);
          sessions.delete(id);
        });

        const title =
          (typeof msg.title === 'string' && msg.title.trim()) ||
          term.__sshHost ||
          (term.__kind === 'ssh' ? 'ssh' : null);

        const host = platformInfo();
        send({
          type: 'created',
          id,
          clientKey: typeof msg.clientKey === 'string' ? msg.clientKey : null,
          title,
          pid: term.pid,
          kind: term.__kind || 'shell',
          sshHost: term.__sshHost || null,
          useTailscale: Boolean(term.__useTailscale),
          cwd: term.__cwd || null,
          platform: host.platform,
          os: host.os,
        });
        break;
      }

      case 'cwd': {
        const term = tabs.get(msg.id) || sessions.get(msg.id);
        if (term && typeof msg.cwd === 'string' && msg.cwd.trim()) {
          term.__cwd = msg.cwd.trim();
        }
        break;
      }

      case 'input': {
        const term = tabs.get(msg.id);
        if (term && typeof msg.data === 'string') {
          noteBytes(msg.id, 'in', byteLen(msg.data));
          term.write(msg.data);
        }
        break;
      }

      case 'resize': {
        const term = tabs.get(msg.id);
        if (term) {
          const cols = Math.max(2, msg.cols || 80);
          const rows = Math.max(1, msg.rows || 24);
          try {
            term.resize(cols, rows);
          } catch {
            /* ignore */
          }
        }
        break;
      }

      case 'close': {
        const term = tabs.get(msg.id);
        if (term) {
          releasePtyExtras(term);
          try {
            term.kill();
          } catch {
            /* ignore */
          }
          tabs.delete(msg.id);
          sessions.delete(msg.id);
          sessionMeta.delete(msg.id);
        }
        break;
      }

      case 'stats': {
        const id = msg.id;
        const term = tabs.get(id) || sessions.get(id);
        const meta = sessionMeta.get(id);
        if (!term || !meta) {
          send({
            type: 'stats',
            id,
            connected: false,
            alive: false,
          });
          break;
        }

        sampleRates(meta);
        const useTailscale = Boolean(term.__useTailscale);
        const base = {
          type: 'stats',
          id,
          connected: true,
          alive: meta.alive,
          kind: term.__kind || 'shell',
          sshHost: term.__sshHost || null,
          useTailscale,
          shell: term.__shellPath || null,
          pid: term.pid,
          bytesIn: meta.bytesIn,
          bytesOut: meta.bytesOut,
          inRate: meta.inRate,
          outRate: meta.outRate,
          uptimeMs: Date.now() - meta.createdAt,
          cwd: term.__cwd || null,
        };

        const wantProcs = Boolean(msg.processes);

        const loadStats =
          term.__kind === 'ssh' && term.__sshHost
            ? getRemoteSshStats(term.__sshHost, { useTailscale })
            : getProcessTreeStats(term.pid, { useTailscale });

        const loadCwd =
          term.__kind === 'ssh'
            ? Promise.resolve(term.__cwd || null)
            : getProcessCwd(term.pid).then((c) => {
                if (c) term.__cwd = c;
                return c || term.__cwd || null;
              });

        const loadProcs = wantProcs
          ? term.__kind === 'ssh' && term.__sshHost
            ? listRemoteProcesses(term.__sshHost, { useTailscale })
            : listHostProcesses()
          : Promise.resolve(null);

        const loadPorts = wantProcs
          ? term.__kind === 'ssh' && term.__sshHost
            ? listRemotePorts(term.__sshHost, { useTailscale })
            : listHostPorts()
          : Promise.resolve(null);

        Promise.all([loadStats, loadCwd, loadProcs, loadPorts])
          .then(([proc, cwd, processes, portInfo]) => {
            const ports = Array.isArray(portInfo)
              ? portInfo
              : portInfo?.ports || [];
            const portsNote = Array.isArray(portInfo)
              ? null
              : portInfo?.portsNote || null;
            send({
              ...base,
              cwd,
              remote: Boolean(proc.remote),
              os: proc.os,
              platform: proc.platform,
              arch: proc.arch,
              hostname: proc.hostname,
              cpuPercent: proc.cpuPercent,
              diskTotal: proc.diskTotal,
              diskUsed: proc.diskUsed,
              diskFree: proc.diskFree,
              ramTotal: proc.ramTotal,
              ramFree: proc.ramFree,
              publicIp: proc.publicIp || '',
              memoryUsed: proc.memoryUsed,
              sudoOk: Boolean(proc.sudoOk),
              processCount: proc.processCount,
              processes: processes || proc.processes || [],
              ports,
              portsNote,
              error: proc.error || null,
            });
          })
          .catch((err) => {
            send({
              ...base,
              error: err instanceof Error ? err.message : String(err),
            });
          });
        break;
      }

      case 'kill': {
        const id = msg.id;
        const force = Boolean(msg.force);
        const term = tabs.get(id) || sessions.get(id);
        const port = Number(msg.port);
        const pid = Number(msg.pid);
        const killByPort =
          Number.isInteger(port) && port > 0 && port <= 65535;

        if (!killByPort && (!Number.isInteger(pid) || pid <= 0)) {
          send({
            type: 'kill-result',
            id,
            ok: false,
            error: 'Enter a valid PID or port',
          });
          break;
        }

        (async () => {
          try {
            if (term && term.__kind === 'ssh' && term.__sshHost) {
              const remoteOs = msg.remoteOs || 'unix';
              // Prefer out-of-band SSH + passwordless sudo (no PTY spam).
              if (remoteOs !== 'win32' && remoteOs !== 'windows') {
                const useTailscale = Boolean(term.__useTailscale);
                try {
                  const result = killByPort
                    ? await killPortOnRemote(term.__sshHost, port, {
                        force,
                        useTailscale,
                      })
                    : await killPidOnRemote(term.__sshHost, pid, {
                        force,
                        useTailscale,
                      });
                  send({ type: 'kill-result', id, ...result });
                  return;
                } catch (sshErr) {
                  // Fall through to PTY kill (also tries sudo -n in the shell).
                  const cmd = killByPort
                    ? killPortCommandForPty(port, { force, remoteOs })
                    : killCommandForPty(pid, { force, remoteOs });
                  term.write(cmd);
                  send({
                    type: 'kill-result',
                    id,
                    ok: true,
                    method: 'pty-fallback',
                    pid: killByPort ? undefined : pid,
                    port: killByPort ? port : undefined,
                    error:
                      sshErr instanceof Error
                        ? `SSH kill failed, tried via shell: ${sshErr.message}`
                        : null,
                  });
                  return;
                }
              }

              const cmd = killByPort
                ? killPortCommandForPty(port, { force, remoteOs })
                : killCommandForPty(pid, { force, remoteOs });
              term.write(cmd);
              send({
                type: 'kill-result',
                id,
                ok: true,
                method: 'pty',
                pid: killByPort ? undefined : pid,
                port: killByPort ? port : undefined,
              });
              return;
            }

            const result = killByPort
              ? await killPortOnHost(port, { force })
              : await killPidOnHost(pid, { force });
            send({ type: 'kill-result', id, ...result });
          } catch (err) {
            send({
              type: 'kill-result',
              id,
              ok: false,
              pid: killByPort ? undefined : pid,
              port: killByPort ? port : undefined,
              error: err instanceof Error ? err.message : String(err),
            });
          }
        })();
        break;
      }

      case 'log-stream-start': {
        try {
          logStreams.start(msg);
        } catch (err) {
          send({
            type: 'log-stream-error',
            streamId: msg.streamId,
            error: err instanceof Error ? err.message : String(err),
          });
        }
        break;
      }

      case 'log-stream-stop': {
        logStreams.stop(msg.streamId);
        break;
      }

      case 'title': {
        break;
      }

      default:
        break;
    }
  });

  ws.on('close', () => {
    logStreams.stopAll();
    for (const [id, term] of tabs) {
      releasePtyExtras(term);
      try {
        term.kill();
      } catch {
        /* ignore */
      }
      sessions.delete(id);
      sessionMeta.delete(id);
    }
    tabs.clear();
  });
});

function shellsFallbackLabel() {
  return listShells()[0] || 'shell';
}

let staticMounted = false;

function mountStaticClient(appRoot = root) {
  if (staticMounted) return;
  const dist = path.join(appRoot, 'client', 'dist');
  if (!fs.existsSync(dist)) return;
  staticMounted = true;
  app.use(express.static(dist));
  app.get('*', (req, res, next) => {
    if (req.path.startsWith('/api')) return next();
    res.sendFile(path.join(dist, 'index.html'));
  });
}

/**
 * Start the DockTerm HTTP + WebSocket server.
 * @param {{ host?: string, port?: number, serveClient?: boolean }} [opts]
 * @returns {Promise<{ port: number, host: string, server: import('http').Server }>}
 */
export async function startServer(opts = {}) {
  const host = opts.host || process.env.HOST || '127.0.0.1';
  const port = opts.port != null ? opts.port : Number(PORT) || 3001;
  const serveClient =
    opts.serveClient != null ? opts.serveClient : isProd || opts.port === 0;

  if (serveClient) {
    mountStaticClient(process.env.DOCKTERM_ROOT || root);
  }

  await new Promise((resolve, reject) => {
    const onError = (err) => {
      server.off('listening', onListening);
      reject(err);
    };
    const onListening = () => {
      server.off('error', onError);
      resolve();
    };
    server.once('error', onError);
    server.once('listening', onListening);
    server.listen(port, host);
  });

  const addr = server.address();
  const boundPort = typeof addr === 'object' && addr ? addr.port : port;
  boundServerPort = boundPort;
  console.log(`DockTerm server listening on http://${host}:${boundPort}`);
  console.log(`Shells available: ${listShells().join(', ') || '(none)'}`);
  try {
    console.log(`SSH hosts loaded: ${listSshHosts().length}`);
  } catch (err) {
    console.warn('SSH config parse failed:', err);
  }
  initTailscaleOnStartup();
  return { port: boundPort, host, server };
}

let shutdownHooksWired = false;
function wireShutdownHooks() {
  if (shutdownHooksWired) return;
  shutdownHooksWired = true;
  const cleanup = () => {
    closeAllSftpSessions();
    stopAllLocalEdits();
    stopAllTunnels();
    stopTailscaleSync();
  };
  process.on('exit', cleanup);
  process.on('SIGTERM', () => {
    cleanup();
    process.exit(0);
  });
  process.on('SIGINT', () => {
    cleanup();
    process.exit(0);
  });
}

const isDirectRun =
  process.argv[1] &&
  path.resolve(process.argv[1]) === fileURLToPath(import.meta.url);

if (isDirectRun) {
  wireShutdownHooks();
  startServer({
    host: process.env.HOST || '127.0.0.1',
    port: Number(PORT) || 3001,
    serveClient: isProd,
  }).catch((err) => {
    console.error(err);
    process.exit(1);
  });
}