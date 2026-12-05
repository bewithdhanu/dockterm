#!/usr/bin/env node
/**
 * Capture real Retina screenshots of the built DockTerm frontend (`client/dist`)
 * backed by an isolated, in-memory fictional demo server.
 *
 * ZERO real user data is ever read:
 * - Does NOT read ~/.ssh/config, ~/.ssh/shippets, ~/.ssh/known_hosts, or $HOME
 * - Does NOT connect to real Tailscale or real SSH hosts
 * - Serves only synthetic RFC 5737 / RFC 6598 demo hosts, snippets, files, and output
 *
 * Output:
 *   docs/assets/shot-hosts.jpg      — Hosts view + hover 2-button vertical rail & dropdown
 *   docs/assets/shot-session.jpg    — Multi-tab SSH session (Tailscale badge, xterm, Snippets, Ops footer)
 *   docs/assets/shot-sftp.jpg       — Dual-pane SFTP workspace + live Transfers queue
 *   docs/assets/shot-tailscale.jpg  — App-only Tailscale & Exit Node popover over live workspace
 *
 * Usage:
 *   node scripts/capture-demo-shots.mjs
 */

import express from 'express';
import { createServer } from 'http';
import { WebSocket, WebSocketServer } from 'ws';
import { spawn, execFileSync } from 'child_process';
import fs from 'fs';
import os from 'os';
import path from 'path';
import { fileURLToPath } from 'url';
import { randomUUID } from 'crypto';

const __dirname = path.dirname(fileURLToPath(import.meta.url));
const ROOT = path.resolve(__dirname, '..');
const DIST_DIR = path.join(ROOT, 'client', 'dist');
const ASSETS_DIR = path.join(ROOT, 'docs', 'assets');

const VIEWPORT_WIDTH = 1360;
const VIEWPORT_HEIGHT = 860;
const DEVICE_SCALE = 2;

const CHROME_CANDIDATES = [
  process.env.CHROME_PATH,
  '/Applications/Google Chrome.app/Contents/MacOS/Google Chrome',
  '/Applications/Chromium.app/Contents/MacOS/Chromium',
  '/usr/bin/google-chrome',
  '/usr/bin/chromium',
  '/usr/bin/chromium-browser',
].filter(Boolean);

function findChrome() {
  for (const c of CHROME_CANDIDATES) {
    if (fs.existsSync(c)) return c;
  }
  throw new Error(
    'Chrome/Chromium not found. Set CHROME_PATH or install Google Chrome.'
  );
}

// ---------------------------------------------------------------------------
// 100% FICTIONAL DEMO DATA (RFC 5737 / RFC 6598 IPs, fictional names)
// ---------------------------------------------------------------------------

const DEMO_HOSTS = [
  {
    alias: 'prod-api-01',
    sshAlias: 'prod-api-01',
    hostName: '198.51.100.14',
    user: 'deploy',
    port: '22',
    identityFile: '~/.ssh/id_ed25519_cloud',
    proxyJump: 'bastion-eu',
    auth: 'key',
    passwordSaved: false,
    editable: true,
    source: '~/.ssh/config',
  },
  {
    alias: 'edge-eu-west',
    sshAlias: 'edge-eu-west',
    hostName: '198.51.100.28',
    user: 'ops',
    port: '22',
    identityFile: '~/.ssh/id_ed25519_cloud',
    proxyJump: '',
    auth: 'key',
    passwordSaved: false,
    editable: true,
    source: '~/.ssh/config',
  },
  {
    alias: 'staging-web',
    sshAlias: 'staging-web',
    hostName: '203.0.113.42',
    user: 'ubuntu',
    port: '22',
    identityFile: '~/.ssh/id_ed25519_staging',
    proxyJump: '',
    auth: 'key',
    passwordSaved: false,
    editable: true,
    source: '~/.ssh/config',
  },
  {
    alias: 'k8s-worker-03',
    sshAlias: 'k8s-worker-03',
    hostName: '198.51.100.63',
    user: 'k8s',
    port: '2222',
    identityFile: '~/.ssh/id_ed25519_k8s',
    proxyJump: 'bastion-eu',
    auth: 'key',
    passwordSaved: false,
    editable: true,
    source: '~/.ssh/config',
  },
  {
    alias: 'db-primary',
    sshAlias: 'db-primary',
    hostName: '198.51.100.91',
    user: 'postgres',
    port: '22',
    identityFile: '~/.ssh/id_ed25519_db',
    proxyJump: 'bastion-eu',
    auth: 'key',
    passwordSaved: false,
    editable: true,
    source: '~/.ssh/config',
  },
  {
    alias: 'bastion-eu',
    sshAlias: 'bastion-eu',
    hostName: '203.0.113.10',
    user: 'jump',
    port: '22',
    identityFile: '~/.ssh/id_ed25519_bastion',
    proxyJump: '',
    auth: 'key',
    passwordSaved: false,
    editable: true,
    source: '~/.ssh/config',
  },
  {
    alias: 'analytics-gpu',
    sshAlias: 'analytics-gpu',
    hostName: '203.0.113.77',
    user: 'mlops',
    port: '22',
    identityFile: '~/.ssh/id_ed25519_cloud',
    proxyJump: '',
    auth: 'key',
    passwordSaved: false,
    editable: true,
    source: '~/.ssh/config',
  },
  {
    alias: 'redis-cache-02',
    sshAlias: 'redis-cache-02',
    hostName: '198.51.100.52',
    user: 'ops',
    port: '22',
    identityFile: '~/.ssh/id_ed25519_cloud',
    proxyJump: '',
    auth: 'key',
    passwordSaved: false,
    editable: true,
    source: '~/.ssh/config',
  },
  {
    alias: 'media-cdn-sg',
    sshAlias: 'media-cdn-sg',
    hostName: '203.0.113.119',
    user: 'cdn',
    port: '22',
    identityFile: '~/.ssh/id_ed25519_cloud',
    proxyJump: '',
    auth: 'key',
    passwordSaved: false,
    editable: true,
    source: '~/.ssh/config',
  },
  {
    alias: 'build-mac-mini',
    sshAlias: 'build-mac-mini',
    hostName: '192.0.2.45',
    user: 'ci',
    port: '22',
    identityFile: '~/.ssh/id_ed25519_ci',
    proxyJump: '',
    auth: 'key',
    passwordSaved: false,
    editable: true,
    source: '~/.ssh/config',
  },
  {
    alias: 'metrics-prom',
    sshAlias: 'metrics-prom',
    hostName: '198.51.100.120',
    user: 'prom',
    port: '22',
    identityFile: '~/.ssh/id_ed25519_cloud',
    proxyJump: '',
    auth: 'key',
    passwordSaved: false,
    editable: true,
    source: '~/.ssh/config',
  },
  {
    alias: 'worker-us-east',
    sshAlias: 'worker-us-east',
    hostName: '203.0.113.204',
    user: 'ec2-user',
    port: '22',
    identityFile: '~/.ssh/id_ed25519_aws',
    proxyJump: '',
    auth: 'key',
    passwordSaved: false,
    editable: true,
    source: '~/.ssh/config',
  },
  {
    alias: 'auth-vault-01',
    sshAlias: 'auth-vault-01',
    hostName: '198.51.100.144',
    user: 'vault',
    port: '22',
    identityFile: '~/.ssh/id_ed25519_vault',
    proxyJump: 'bastion-eu',
    auth: 'key',
    passwordSaved: false,
    editable: true,
    source: '~/.ssh/config',
  },
  {
    alias: 'queue-rabbit-01',
    sshAlias: 'queue-rabbit-01',
    hostName: '198.51.100.161',
    user: 'ops',
    port: '22',
    identityFile: '~/.ssh/id_ed25519_cloud',
    proxyJump: '',
    auth: 'key',
    passwordSaved: false,
    editable: true,
    source: '~/.ssh/config',
  },
  {
    alias: 'homelab-pi',
    sshAlias: 'homelab-pi',
    hostName: '192.0.2.88',
    user: 'pi',
    port: '22',
    identityFile: '~/.ssh/id_ed25519_home',
    proxyJump: '',
    auth: 'key',
    passwordSaved: false,
    editable: true,
    source: '~/.ssh/config',
  },
];

const DEMO_HOST_OS = {
  'prod-api-01': { id: 'ubuntu', label: 'Ubuntu', pretty: 'Ubuntu 24.04.1 LTS' },
  'edge-eu-west': { id: 'debian', label: 'Debian', pretty: 'Debian GNU/Linux 12' },
  'staging-web': { id: 'ubuntu', label: 'Ubuntu', pretty: 'Ubuntu 24.04 LTS' },
  'k8s-worker-03': { id: 'rocky', label: 'Rocky Linux', pretty: 'Rocky Linux 9.4' },
  'db-primary': { id: 'debian', label: 'Debian', pretty: 'Debian GNU/Linux 12' },
  'bastion-eu': { id: 'alpine', label: 'Alpine', pretty: 'Alpine Linux 3.20' },
  'analytics-gpu': { id: 'ubuntu', label: 'Ubuntu', pretty: 'Ubuntu 22.04 LTS' },
  'redis-cache-02': { id: 'alpine', label: 'Alpine', pretty: 'Alpine Linux 3.20' },
  'media-cdn-sg': { id: 'fedora', label: 'Fedora', pretty: 'Fedora Server 40' },
  'build-mac-mini': { id: 'macos', label: 'macOS', pretty: 'macOS 15.2' },
  'metrics-prom': { id: 'arch', label: 'Arch', pretty: 'Arch Linux' },
  'worker-us-east': { id: 'amazon', label: 'Amazon Linux', pretty: 'Amazon Linux 2023' },
  'auth-vault-01': { id: 'rhel', label: 'RHEL', pretty: 'Red Hat Enterprise Linux 9' },
  'queue-rabbit-01': { id: 'debian', label: 'Debian', pretty: 'Debian GNU/Linux 12' },
  'homelab-pi': { id: 'raspbian', label: 'Raspberry Pi OS', pretty: 'Raspberry Pi OS' },
};

const DEMO_HOST_META = {
  'prod-api-01': { favorite: true, group: 'Production', env: 'prod', tags: ['api', 'eu-west'] },
  'db-primary': { favorite: true, group: 'Production', env: 'prod', tags: ['postgres'] },
  'k8s-worker-03': { favorite: true, group: 'Production', env: 'prod', tags: ['k8s'] },
  'edge-eu-west': { favorite: false, group: 'Edge', env: 'prod', tags: ['nginx'] },
  'staging-web': { favorite: false, group: 'Web Apps', env: 'staging', tags: ['web'] },
  'bastion-eu': { favorite: false, group: 'Edge', env: 'prod', tags: ['jump'] },
  'analytics-gpu': { favorite: false, group: 'ML Ops', env: 'staging', tags: ['gpu'] },
  'build-mac-mini': { favorite: false, group: 'CI / Dev', env: 'dev', tags: ['ci'] },
  'homelab-pi': { favorite: false, group: 'CI / Dev', env: 'dev', tags: ['arm64'] },
};

const DEMO_TUNNELS = [
  {
    id: 'tun-1',
    name: 'Prod Postgres Primary',
    alias: 'db-primary',
    type: 'local',
    localHost: '127.0.0.1',
    localPort: 15432,
    remoteHost: '127.0.0.1',
    remotePort: 5432,
    useTailscale: true,
    openUrl: '',
    cliPreview: 'ssh -N -L 127.0.0.1:15432:127.0.0.1:5432 db-primary',
    status: 'active',
    pid: 48219,
    startedAt: Date.now() - 420000,
    lastError: null,
  },
  {
    id: 'tun-2',
    name: 'Internal Grafana Dashboard',
    alias: 'metrics-prom',
    type: 'local',
    localHost: '127.0.0.1',
    localPort: 8080,
    remoteHost: '127.0.0.1',
    remotePort: 3000,
    useTailscale: true,
    openUrl: 'http://127.0.0.1:8080',
    cliPreview: 'ssh -N -L 127.0.0.1:8080:127.0.0.1:3000 metrics-prom',
    status: 'active',
    pid: 48241,
    startedAt: Date.now() - 180000,
    lastError: null,
  },
  {
    id: 'tun-3',
    name: 'EU Bastion SOCKS5 Proxy',
    alias: 'bastion-eu',
    type: 'dynamic',
    localHost: '127.0.0.1',
    localPort: 1080,
    remoteHost: '',
    remotePort: null,
    useTailscale: false,
    openUrl: '',
    cliPreview: 'ssh -N -D 127.0.0.1:1080 bastion-eu',
    status: 'stopped',
    pid: null,
    startedAt: null,
    lastError: null,
  },
  {
    id: 'tun-4',
    name: 'Staging Webhook Callback',
    alias: 'staging-web',
    type: 'remote',
    localHost: '127.0.0.1',
    localPort: 3001,
    remoteHost: '127.0.0.1',
    remotePort: 9000,
    useTailscale: false,
    openUrl: '',
    cliPreview: 'ssh -N -R 127.0.0.1:9000:127.0.0.1:3001 staging-web',
    status: 'stopped',
    pid: null,
    startedAt: null,
    lastError: null,
  },
];

const DEMO_KEYS = [
  {
    id: '/Users/alex/.ssh/id_ed25519_cloud',
    name: 'id_ed25519_cloud',
    source: 'ssh-dir',
    privatePath: '/Users/alex/.ssh/id_ed25519_cloud',
    publicPath: '/Users/alex/.ssh/id_ed25519_cloud.pub',
    displayPath: '~/.ssh/id_ed25519_cloud',
    usedByHosts: ['prod-api-01', 'edge-eu-west', 'analytics-gpu', 'redis-cache-02', 'media-cdn-sg'],
    type: 'ED25519',
    bits: 256,
    fingerprint: 'SHA256:4kR9vQ2mN7xP1tL8wY3zB6cF5hJ0dG8sA2eK9uV1nM0',
    comment: 'alex@cloud-demo',
    publicKey: 'ssh-ed25519 AAAAC3NzaC1lZDI1NTE5AAAAIDemoCloudKeyNotARealKey0000000000000000000 alex@cloud-demo',
    hasPublicKey: true,
    perm: '0600',
    permWarning: false,
    modified: Date.now() - 86400000 * 14,
  },
  {
    id: '/Users/alex/.ssh/id_ed25519_staging',
    name: 'id_ed25519_staging',
    source: 'ssh-dir',
    privatePath: '/Users/alex/.ssh/id_ed25519_staging',
    publicPath: '/Users/alex/.ssh/id_ed25519_staging.pub',
    displayPath: '~/.ssh/id_ed25519_staging',
    usedByHosts: ['staging-web'],
    type: 'ED25519',
    bits: 256,
    fingerprint: 'SHA256:9xL2mK8qW4vN6pR1tY7zB3cF5hJ0dG8sA2eK9uV1nX9',
    comment: 'alex@staging-demo',
    publicKey: 'ssh-ed25519 AAAAC3NzaC1lZDI1NTE5AAAAIDemoStagingKeyNotARealKey00000000000000000 alex@staging-demo',
    hasPublicKey: true,
    perm: '0600',
    permWarning: false,
    modified: Date.now() - 86400000 * 30,
  },
  {
    id: '/Users/alex/keys/aws-prod-eu.pem',
    name: 'aws-prod-eu.pem',
    source: 'ssh-config',
    privatePath: '/Users/alex/keys/aws-prod-eu.pem',
    publicPath: null,
    displayPath: '~/keys/aws-prod-eu.pem',
    usedByHosts: ['worker-us-east', 'db-primary'],
    type: 'RSA',
    bits: 4096,
    fingerprint: 'SHA256:7pM4kN9vQ2xR1tL8wY3zB6cF5hJ0dG8sA2eK9uV1nP3',
    comment: '',
    publicKey: '',
    hasPublicKey: true,
    perm: '0600',
    permWarning: false,
    modified: Date.now() - 86400000 * 45,
  },
  {
    id: '/Users/alex/keys/legacy-bastion.pem',
    name: 'legacy-bastion.pem',
    source: 'ssh-config',
    privatePath: '/Users/alex/keys/legacy-bastion.pem',
    publicPath: null,
    displayPath: '~/keys/legacy-bastion.pem',
    usedByHosts: ['bastion-eu'],
    type: 'RSA',
    bits: 2048,
    fingerprint: 'SHA256:2bH8vC5mK1xP9tL4wY6zB3cF5hJ0dG8sA2eK9uV1nQ8',
    comment: '',
    publicKey: '',
    hasPublicKey: true,
    perm: '0644',
    permWarning: true,
    modified: Date.now() - 86400000 * 90,
  },
];

const DEMO_DOCKER = [
  { id: '8c4f1e29a01b', fullId: '8c4f1e29a01b', name: 'cloud-api-gateway', image: 'ghcr.io/demo/api:v2.4.1', state: 'running', status: 'Up 14 days (healthy)', ports: '0.0.0.0:443->8443/tcp' },
  { id: '3b91a77c4410', fullId: '3b91a77c4410', name: 'cloud-api-worker-1', image: 'ghcr.io/demo/worker:v2.4.1', state: 'running', status: 'Up 14 days (healthy)', ports: '8080/tcp' },
  { id: '7a12d9e081f2', fullId: '7a12d9e081f2', name: 'cloud-redis-cache', image: 'redis:7.4-alpine', state: 'running', status: 'Up 29 days (healthy)', ports: '127.0.0.1:6379->6379/tcp' },
];

const DEMO_SYSTEMD = [
  { unit: 'cloud-api.service', load: 'loaded', active: 'active', sub: 'running', description: 'Cloud API Production Stack' },
  { unit: 'nginx.service', load: 'loaded', active: 'active', sub: 'running', description: 'A high performance web server and reverse proxy' },
  { unit: 'docker.service', load: 'loaded', active: 'active', sub: 'running', description: 'Docker Application Container Engine' },
];

const DEMO_LOCAL_EDITS = [
  {
    id: 'watch-1',
    sessionId: 'demo-sftp',
    alias: 'prod-api-01',
    remotePath: '/srv/cloud-api/nginx.conf',
    fileName: 'nginx.conf',
    editor: 'VS Code',
    status: 'synced',
    lastSyncedAt: Date.now() - 8000,
    syncCount: 2,
    error: null,
  },
];

const DEMO_SNIPPETS = [
  {
    id: 'snip-1',
    name: 'Deploy API Service',
    command: 'cd /srv/cloud-api && docker compose pull && docker compose up -d --remove-orphans',
  },
  {
    id: 'snip-2',
    name: 'Tail Service Logs (Parameterized)',
    command: 'journalctl -u {{service:cloud-api}} -n {{lines:100}} -f',
  },
  {
    id: 'snip-3',
    name: 'Top Memory & Disk',
    command: 'free -h && echo "---" && df -h --total | grep -E "Filesystem|/$|total"',
  },
  {
    id: 'snip-4',
    name: 'Listening TCP Ports',
    command: 'ss -tulpn | sort -k5',
  },
  {
    id: 'snip-5',
    name: 'Check Exit Node IP',
    command: 'curl -s https://ifconfig.me && echo',
  },
  {
    id: 'snip-6',
    name: 'TLS Cert Expiry',
    command: 'openssl s_client -connect api.example.com:443 -servername api.example.com </dev/null 2>/dev/null | openssl x509 -noout -dates',
  },
  {
    id: 'snip-7',
    name: 'Docker Prune Safe',
    command: 'docker image prune -af --filter "until=168h"',
  },
];

const nowMs = Date.now();
const DEMO_HISTORY = [
  {
    id: 'h1',
    command: 'docker compose ps --format "table {{.Name}}\\t{{.Status}}\\t{{.Ports}}"',
    where: 'prod-api-01',
    cwd: '/srv/cloud-api',
    at: nowMs - 4 * 60 * 1000,
  },
  {
    id: 'h2',
    command: 'journalctl -u cloud-api.service -n 50 --no-pager',
    where: 'prod-api-01',
    cwd: '/srv/cloud-api',
    at: nowMs - 19 * 60 * 1000,
  },
  {
    id: 'h3',
    command: 'curl -s https://ifconfig.me',
    where: 'prod-api-01',
    cwd: '/srv/cloud-api',
    at: nowMs - 34 * 60 * 1000,
  },
  {
    id: 'h4',
    command: 'kubectl get pods -n production -o wide',
    where: 'k8s-worker-03',
    cwd: '/home/k8s',
    at: nowMs - 95 * 60 * 1000,
  },
  {
    id: 'h5',
    command: 'pg_stat_activity_top --limit 10',
    where: 'db-primary',
    cwd: '/var/lib/postgresql',
    at: nowMs - 3 * 3600 * 1000,
  },
];

const DEMO_TAILSCALE_STATUS = {
  available: true,
  tailscaledPath: '/opt/homebrew/bin/tailscaled',
  tailscalePath: '/opt/homebrew/bin/tailscale',
  enabled: true,
  running: true,
  routingActive: true,
  backendState: 'Running',
  authUrl: null,
  tailnet: 'demo-cloud.ts.net',
  self: {
    id: 'node-self-01',
    hostName: 'dockterm-macbook',
    dnsName: 'dockterm-macbook.demo-cloud.ts.net',
    tailscaleIPs: ['100.64.42.18'],
    online: true,
  },
  selectedExitNode: '100.64.10.2',
  activeExitNode: {
    id: 'exit-lon',
    hostName: 'lon-exit-01',
    dnsName: 'lon-exit-01.demo-cloud.ts.net',
    ip: '100.64.10.2',
    online: true,
    active: true,
    os: 'linux',
    location: 'London, UK',
    countryCode: 'GB',
  },
  exitNodes: [
    {
      id: 'exit-lon',
      hostName: 'lon-exit-01',
      dnsName: 'lon-exit-01.demo-cloud.ts.net',
      ip: '100.64.10.2',
      online: true,
      active: true,
      os: 'linux',
      location: 'London, UK',
      countryCode: 'GB',
    },
    {
      id: 'exit-fra',
      hostName: 'fra-exit-02',
      dnsName: 'fra-exit-02.demo-cloud.ts.net',
      ip: '100.64.10.9',
      online: true,
      active: false,
      os: 'linux',
      location: 'Frankfurt, DE',
      countryCode: 'DE',
    },
    {
      id: 'exit-sgp',
      hostName: 'sgp-exit-01',
      dnsName: 'sgp-exit-01.demo-cloud.ts.net',
      ip: '100.64.10.14',
      online: true,
      active: false,
      os: 'linux',
      location: 'Singapore, SG',
      countryCode: 'SG',
    },
    {
      id: 'exit-nyc',
      hostName: 'nyc-exit-04',
      dnsName: 'nyc-exit-04.demo-cloud.ts.net',
      ip: '100.64.10.21',
      online: false,
      active: false,
      os: 'linux',
      location: 'New York, US',
      countryCode: 'US',
    },
  ],
  socksProxy: 'socks5://127.0.0.1:49812',
  httpProxy: 'http://127.0.0.1:49813',
  error: null,
};

const DEMO_LOCAL_DIR = '/Users/alex/projects/cloud-api';
const DEMO_LOCAL_ENTRIES = [
  { name: '.github', path: `${DEMO_LOCAL_DIR}/.github`, isDirectory: true, isSymlink: false, size: 128, modified: nowMs - 86400000 * 3, mode: '0755' },
  { name: 'config', path: `${DEMO_LOCAL_DIR}/config`, isDirectory: true, isSymlink: false, size: 256, modified: nowMs - 3600000 * 5, mode: '0755' },
  { name: 'dist', path: `${DEMO_LOCAL_DIR}/dist`, isDirectory: true, isSymlink: false, size: 512, modified: nowMs - 1800000, mode: '0755' },
  { name: 'scripts', path: `${DEMO_LOCAL_DIR}/scripts`, isDirectory: true, isSymlink: false, size: 192, modified: nowMs - 86400000 * 2, mode: '0755' },
  { name: 'src', path: `${DEMO_LOCAL_DIR}/src`, isDirectory: true, isSymlink: false, size: 640, modified: nowMs - 900000, mode: '0755' },
  { name: 'Dockerfile', path: `${DEMO_LOCAL_DIR}/Dockerfile`, isDirectory: false, isSymlink: false, size: 1420, modified: nowMs - 86400000, mode: '0644' },
  { name: 'docker-compose.yml', path: `${DEMO_LOCAL_DIR}/docker-compose.yml`, isDirectory: false, isSymlink: false, size: 2890, modified: nowMs - 3600000 * 2, mode: '0644' },
  { name: 'nginx.conf', path: `${DEMO_LOCAL_DIR}/nginx.conf`, isDirectory: false, isSymlink: false, size: 4180, modified: nowMs - 1200000, mode: '0644' },
  { name: 'package.json', path: `${DEMO_LOCAL_DIR}/package.json`, isDirectory: false, isSymlink: false, size: 2154, modified: nowMs - 7200000, mode: '0644' },
  { name: 'release-v2.4.1.tar.gz', path: `${DEMO_LOCAL_DIR}/release-v2.4.1.tar.gz`, isDirectory: false, isSymlink: false, size: 148920320, modified: nowMs - 420000, mode: '0644' },
  { name: 'schema.sql', path: `${DEMO_LOCAL_DIR}/schema.sql`, isDirectory: false, isSymlink: false, size: 18420, modified: nowMs - 86400000 * 4, mode: '0644' },
];

const DEMO_REMOTE_DIR = '/srv/cloud-api';
const DEMO_REMOTE_ENTRIES = [
  { name: 'backups', path: `${DEMO_REMOTE_DIR}/backups`, isDirectory: true, isSymlink: false, size: 4096, modified: nowMs - 86400000, mode: '0750' },
  { name: 'certs', path: `${DEMO_REMOTE_DIR}/certs`, isDirectory: true, isSymlink: false, size: 4096, modified: nowMs - 86400000 * 12, mode: '0700' },
  { name: 'logs', path: `${DEMO_REMOTE_DIR}/logs`, isDirectory: true, isSymlink: false, size: 4096, modified: nowMs - 120000, mode: '0755' },
  { name: 'releases', path: `${DEMO_REMOTE_DIR}/releases`, isDirectory: true, isSymlink: false, size: 4096, modified: nowMs - 600000, mode: '0755' },
  { name: 'current', path: `${DEMO_REMOTE_DIR}/current`, isDirectory: true, isSymlink: true, size: 26, modified: nowMs - 600000, mode: '0777' },
  { name: 'docker-compose.prod.yml', path: `${DEMO_REMOTE_DIR}/docker-compose.prod.yml`, isDirectory: false, isSymlink: false, size: 3240, modified: nowMs - 3600000 * 4, mode: '0640' },
  { name: 'deploy.sh', path: `${DEMO_REMOTE_DIR}/deploy.sh`, isDirectory: false, isSymlink: false, size: 1960, modified: nowMs - 86400000 * 2, mode: '0755' },
  { name: 'nginx.conf', path: `${DEMO_REMOTE_DIR}/nginx.conf`, isDirectory: false, isSymlink: false, size: 4180, modified: nowMs - 180000, mode: '0644' },
  { name: 'prometheus.yml', path: `${DEMO_REMOTE_DIR}/prometheus.yml`, isDirectory: false, isSymlink: false, size: 2610, modified: nowMs - 86400000 * 6, mode: '0644' },
  { name: 'release-v2.4.0.tar.gz', path: `${DEMO_REMOTE_DIR}/release-v2.4.0.tar.gz`, isDirectory: false, isSymlink: false, size: 141320192, modified: nowMs - 86400000 * 5, mode: '0644' },
  { name: 'systemd-override.conf', path: `${DEMO_REMOTE_DIR}/systemd-override.conf`, isDirectory: false, isSymlink: false, size: 784, modified: nowMs - 86400000 * 14, mode: '0644' },
];

const DEMO_TRANSFERS = [
  {
    id: 'tr-1',
    direction: 'upload',
    name: 'release-v2.4.1.tar.gz',
    sourcePath: `${DEMO_LOCAL_DIR}/release-v2.4.1.tar.gz`,
    destPath: `${DEMO_REMOTE_DIR}/releases`,
    sourceLabel: 'Local',
    destLabel: 'prod-api-01',
    status: 'running',
    bytesTransferred: 101265817,
    totalBytes: 148920320,
    filesCompleted: 0,
    totalFiles: 1,
    speedBps: 44879052,
    error: null,
    startedAt: nowMs - 2400,
    finishedAt: null,
  },
  {
    id: 'tr-2',
    direction: 'upload',
    name: 'nginx.conf',
    sourcePath: `${DEMO_LOCAL_DIR}/nginx.conf`,
    destPath: DEMO_REMOTE_DIR,
    sourceLabel: 'Local',
    destLabel: 'prod-api-01',
    status: 'completed',
    bytesTransferred: 4180,
    totalBytes: 4180,
    filesCompleted: 1,
    totalFiles: 1,
    speedBps: 0,
    error: null,
    startedAt: nowMs - 65000,
    finishedAt: nowMs - 64500,
  },
  {
    id: 'tr-3',
    direction: 'download',
    name: 'access-2026-08.log.gz',
    sourcePath: `${DEMO_REMOTE_DIR}/logs/access-2026-08.log.gz`,
    destPath: `${DEMO_LOCAL_DIR}/logs`,
    sourceLabel: 'prod-api-01',
    destLabel: 'Local',
    status: 'completed',
    bytesTransferred: 26843545,
    totalBytes: 26843545,
    filesCompleted: 1,
    totalFiles: 1,
    speedBps: 0,
    error: null,
    startedAt: nowMs - 190000,
    finishedAt: nowMs - 187800,
  },
];

function sshInitialPromptFor(alias) {
  const esc = '\x1b';
  const reset = `${esc}[0m`;
  const green = `${esc}[38;5;78m`;
  const blue = `${esc}[38;5;75m`;
  if (alias === 'staging-web') {
    return `${green}ubuntu@staging-web${reset}:${blue}/var/www/app${reset}$ `;
  }
  return `${green}deploy@prod-api-01${reset}:${blue}/srv/cloud-api${reset}$ `;
}

function sshCommandsFor(alias, useTailscale) {
  const esc = '\x1b';
  const dim = `${esc}[2m`;
  const bold = `${esc}[1m`;
  const reset = `${esc}[0m`;
  const green = `${esc}[38;5;78m`;
  const cyan = `${esc}[38;5;81m`;
  const blue = `${esc}[38;5;75m`;
  const yellow = `${esc}[38;5;221m`;
  const gray = `${esc}[38;5;245m`;

  if (alias === 'staging-web') {
    return [
      `git status -sb`,
      `${green}## main...origin/main${reset}`,
      `${green}ubuntu@staging-web${reset}:${blue}/var/www/app${reset}$ `,
    ].join('\r\n');
  }

  return [
    `docker compose ps --format "table {{.Name}}\\t{{.Status}}\\t{{.Ports}}"`,
    `${bold}NAME                  STATUS                    PORTS${reset}`,
    `cloud-api-gateway     ${green}Up 14 days (healthy)${reset}      0.0.0.0:443->8443/tcp`,
    `cloud-api-worker-1    ${green}Up 14 days (healthy)${reset}      8080/tcp`,
    `cloud-api-worker-2    ${green}Up 14 days (healthy)${reset}      8080/tcp`,
    `cloud-redis-cache     ${green}Up 29 days (healthy)${reset}      127.0.0.1:6379->6379/tcp`,
    ``,
    `${green}deploy@prod-api-01${reset}:${blue}/srv/cloud-api${reset}$ curl -s https://ifconfig.me && echo`,
    `${cyan}198.51.100.14${reset} ${gray}# via Tailscale exit node lon-exit-01 (London, UK)${reset}`,
    ``,
    `${green}deploy@prod-api-01${reset}:${blue}/srv/cloud-api${reset}$ systemctl status cloud-api.service --no-pager -n 4`,
    `${green}●${reset} cloud-api.service - Cloud API Production Stack`,
    `     Loaded: loaded (/etc/systemd/system/cloud-api.service; enabled)`,
    `     Active: ${green}${bold}active (running)${reset} since Fri 2026-08-07 04:12:09 UTC; 2 weeks 0 days ago`,
    `     Memory: 1.8G (max: 8.0G) · CPU: 11.4% · Tasks: 64`,
    `Aug 21 10:14:02 prod-api-01 api[1428]: ${cyan}INFO${reset}  healthcheck ok latency=3.2ms pool=18/64`,
    `Aug 21 10:14:15 prod-api-01 api[1428]: ${cyan}INFO${reset}  TLS session cache hit ratio=98.4%`,
    `Aug 21 10:14:27 prod-api-01 api[1428]: ${yellow}NOTICE${reset} release-v2.4.1 staged via SFTP (${useTailscale ? 'tailscale' : 'direct'})`,
    `${dim}Aug 21 10:14:31 prod-api-01 api[1428]: ready to swap symlink /srv/cloud-api/current${reset}`,
    ``,
    `${green}deploy@prod-api-01${reset}:${blue}/srv/cloud-api${reset}$ `,
  ].join('\r\n');
}

// ---------------------------------------------------------------------------
// Synthetic Demo Express + WebSocket Server
// ---------------------------------------------------------------------------

function startDemoServer() {
  const app = express();
  app.use(express.json({ limit: '4mb' }));

  const sftpSessions = new Map();

  app.get('/api/health', (_req, res) => {
    res.json({ ok: true, app: 'dockterm', authRequired: false, authenticated: true });
  });

  app.get('/api/ssh-hosts', (_req, res) => {
    res.json({ configPath: '~/.ssh/config', exists: true, hosts: DEMO_HOSTS });
  });

  app.get('/api/host-meta', (_req, res) => {
    res.json({ ok: true, meta: DEMO_HOST_META });
  });

  app.put('/api/host-meta/:alias', (req, res) => {
    const alias = decodeURIComponent(req.params.alias);
    DEMO_HOST_META[alias] = { ...(DEMO_HOST_META[alias] || {}), ...(req.body || {}) };
    res.json({ ok: true, alias, meta: DEMO_HOST_META[alias], all: DEMO_HOST_META });
  });

  app.get('/api/tunnels', (_req, res) => {
    res.json({ ok: true, tunnels: DEMO_TUNNELS });
  });

  app.get('/api/ssh-keys', (_req, res) => {
    res.json({ ok: true, dir: '~/.ssh', keys: DEMO_KEYS });
  });

  app.post('/api/ssh-keys/public-key', (req, res) => {
    const id = req.body?.keyId || req.body?.keyName || '';
    const found = DEMO_KEYS.find((k) => k.id === id || k.name === id);
    if (!found) return res.status(404).json({ ok: false, error: 'Key not found' });
    res.json({
      ok: true,
      publicKey:
        found.publicKey ||
        `ssh-rsa AAAAB3NzaC1yc2EAAAADAQABAAABgQDemoDerivedKeyNotReal00000000000000000000000 ${found.name}`,
      derived: !found.publicKey,
    });
  });

  app.post('/api/ops/docker/list', (_req, res) => {
    res.json({ ok: true, available: true, containers: DEMO_DOCKER, note: null });
  });

  app.post('/api/ops/systemd/list', (_req, res) => {
    res.json({ ok: true, available: true, services: DEMO_SYSTEMD, note: null });
  });

  app.get('/api/sftp/local-edits', (_req, res) => {
    res.json({ ok: true, watches: DEMO_LOCAL_EDITS });
  });

  app.post('/api/sftp/diff', (_req, res) => {
    res.json({
      ok: true,
      leftPath: DEMO_LOCAL_DIR,
      rightPath: DEMO_REMOTE_DIR,
      summary: { onlyLeft: 2, onlyRight: 1, leftNewer: 1, rightNewer: 0, different: 0, identical: 7 },
      items: [
        { name: 'release-v2.4.1.tar.gz', isDirectory: false, status: 'only-left', left: { path: `${DEMO_LOCAL_DIR}/release-v2.4.1.tar.gz`, size: 148920320 }, right: null },
        { name: 'nginx.conf', isDirectory: false, status: 'left-newer', left: { path: `${DEMO_LOCAL_DIR}/nginx.conf`, size: 4180 }, right: { path: `${DEMO_REMOTE_DIR}/nginx.conf`, size: 3920 } },
        { name: 'release-v2.4.0.tar.gz', isDirectory: false, status: 'only-right', left: null, right: { path: `${DEMO_REMOTE_DIR}/release-v2.4.0.tar.gz`, size: 141320192 } },
      ],
    });
  });

  app.get('/api/ssh-hosts/:alias/os', (req, res) => {
    const alias = decodeURIComponent(req.params.alias);
    const info = DEMO_HOST_OS[alias] || { id: 'linux', label: 'Linux', pretty: 'Linux' };
    res.json({ ok: true, alias, ...info });
  });

  app.get('/api/ssh-config', (_req, res) => {
    const lines = DEMO_HOSTS.map(
      (h) =>
        `Host ${h.alias}\n  HostName ${h.hostName}\n  User ${h.user}\n  Port ${h.port}\n  IdentityFile ${h.identityFile}${h.proxyJump ? `\n  ProxyJump ${h.proxyJump}` : ''}\n`
    ).join('\n');
    res.json({ path: '~/.ssh/config', content: lines });
  });

  app.get('/api/snippets', (_req, res) => {
    res.json({ path: '~/.ssh/shippets', snippets: DEMO_SNIPPETS });
  });

  app.get('/api/tailscale/status', (_req, res) => {
    res.json({ ok: true, ...DEMO_TAILSCALE_STATUS });
  });

  app.post('/api/tailscale/toggle', (_req, res) => {
    res.json({ ok: true, ...DEMO_TAILSCALE_STATUS });
  });

  app.post('/api/tailscale/exit-node', (_req, res) => {
    res.json({ ok: true, ...DEMO_TAILSCALE_STATUS });
  });

  app.get('/api/sftp/sessions', (_req, res) => {
    res.json({ ok: true, sessions: [...sftpSessions.values()] });
  });

  app.post('/api/sftp/connect', (req, res) => {
    const alias = req.body?.alias || 'prod-api-01';
    const host = DEMO_HOSTS.find((h) => h.alias === alias) || DEMO_HOSTS[0];
    const id = `demo-sftp-${randomUUID().slice(0, 8)}`;
    const session = {
      sessionId: id,
      alias: host.alias,
      sshAlias: host.sshAlias,
      hostName: host.hostName,
      port: Number(host.port) || 22,
      username: host.user,
      useTailscale: Boolean(req.body?.useTailscale),
      homeDir: DEMO_REMOTE_DIR,
      createdAt: Date.now(),
    };
    sftpSessions.set(id, session);
    res.json({ ok: true, ...session });
  });

  app.post('/api/sftp/disconnect', (req, res) => {
    if (req.body?.sessionId) sftpSessions.delete(req.body.sessionId);
    res.json({ ok: true });
  });

  app.post('/api/sftp/list', (req, res) => {
    if (!req.body?.sessionId) {
      return res.json({
        ok: true,
        path: DEMO_LOCAL_DIR,
        entries: DEMO_LOCAL_ENTRIES,
        sep: '/',
      });
    }
    return res.json({
      ok: true,
      path: DEMO_REMOTE_DIR,
      entries: DEMO_REMOTE_ENTRIES,
      sep: '/',
    });
  });

  app.get('/api/sftp/transfers', (_req, res) => {
    res.json({ ok: true, transfers: DEMO_TRANSFERS });
  });

  app.use(express.static(DIST_DIR));
  app.get('*', (req, res, next) => {
    if (req.path.startsWith('/api')) return next();
    res.sendFile(path.join(DIST_DIR, 'index.html'));
  });

  const server = createServer(app);
  const wss = new WebSocketServer({ server, path: '/ws' });

  wss.on('connection', (ws) => {
    const createdTabs = new Map();
    const send = (obj) => {
      if (ws.readyState === WebSocket.OPEN) ws.send(JSON.stringify(obj));
    };

    ws.on('message', (raw) => {
      let msg;
      try {
        msg = JSON.parse(String(raw));
      } catch {
        return;
      }

      if (msg.type === 'create') {
        const id = randomUUID();
        const ssh = typeof msg.ssh === 'string' ? msg.ssh.trim() : '';
        const useTailscale = Boolean(msg.useTailscale);
        const info = {
          id,
          kind: ssh ? 'ssh' : 'shell',
          sshHost: ssh || null,
          useTailscale,
          title: msg.title || ssh || 'Terminal 1',
          cwd: ssh ? DEMO_REMOTE_DIR : DEMO_LOCAL_DIR,
          createdAt: Date.now(),
          bannerSent: false,
        };
        createdTabs.set(id, info);

        const emitBanner = () => {
          if (info.bannerSent) return;
          info.bannerSent = true;
          if (!ssh) {
            send({
              type: 'output',
              id,
              data: '\x1b[38;5;78malex@macbook\x1b[0m:\x1b[38;5;75m~/projects/cloud-api\x1b[0m$ ',
            });
            return;
          }
          // Step 1: emit initial prompt so DockTerm transitions connecting -> connected
          send({
            type: 'output',
            id,
            data: sshInitialPromptFor(ssh),
          });
          // Step 2: after xterm finishes connecting state & clear, stream rich demo output
          setTimeout(() => {
            send({
              type: 'output',
              id,
              data: sshCommandsFor(ssh, useTailscale),
            });
          }, 380);
        };
        info.emitBanner = emitBanner;

        send({
          type: 'created',
          id,
          clientKey: msg.clientKey || null,
          title: info.title,
          pid: 42100,
          kind: info.kind,
          sshHost: info.sshHost,
          useTailscale: info.useTailscale,
          cwd: info.cwd,
          platform: 'darwin',
          os: 'macOS',
        });

        setTimeout(emitBanner, 550);
      } else if (msg.type === 'resize') {
        const tab = createdTabs.get(msg.id);
        if (tab && !tab.bannerSent) {
          setTimeout(() => tab.emitBanner?.(), 120);
        }
      } else if (msg.type === 'stats') {
        const tab = createdTabs.get(msg.id);
        if (!tab) return;
        send({
          type: 'stats',
          id: msg.id,
          connected: true,
          alive: true,
          kind: tab.kind,
          sshHost: tab.sshHost,
          useTailscale: tab.useTailscale,
          shell: '/usr/bin/ssh',
          pid: 42100,
          bytesIn: 2480,
          bytesOut: 64290,
          inRate: 120,
          outRate: 1840,
          uptimeMs: 1000 * 60 * 18 + 24000,
          cwd: tab.cwd,
          remote: tab.kind === 'ssh',
          os: 'Ubuntu 24.04.1 LTS',
          platform: 'linux',
          arch: 'x86_64',
          hostname: tab.sshHost || 'prod-api-01',
          cpuPercent: 11.4,
          diskTotal: 160 * 1024 ** 3,
          diskUsed: 58 * 1024 ** 3,
          diskFree: 102 * 1024 ** 3,
          ramTotal: 16 * 1024 ** 3,
          ramFree: 10.6 * 1024 ** 3,
          memoryUsed: 5.4 * 1024 ** 3,
          publicIp: tab.useTailscale ? '198.51.100.14' : '203.0.113.42',
          sudoOk: true,
          processCount: 118,
          processes: [
            { pid: 1428, cpu: 4.8, mem: 11.2, command: 'node /srv/cloud-api/dist/server.js' },
            { pid: 1094, cpu: 2.3, mem: 6.4, command: 'nginx: worker process' },
            { pid: 982, cpu: 1.9, mem: 8.1, command: 'redis-server 127.0.0.1:6379' },
          ],
          ports: [
            { port: 443, proto: 'tcp', pid: 1094, process: 'nginx', address: '0.0.0.0:443' },
            { port: 8080, proto: 'tcp', pid: 1428, process: 'node', address: '127.0.0.1:8080' },
            { port: 6379, proto: 'tcp', pid: 982, process: 'redis-server', address: '127.0.0.1:6379' },
          ],
          portsNote: null,
          error: null,
        });
      }
    });
  });

  return new Promise((resolve, reject) => {
    server.once('error', reject);
    server.listen(0, '127.0.0.1', () => {
      const addr = server.address();
      resolve({ server, wss, port: addr.port, url: `http://127.0.0.1:${addr.port}` });
    });
  });
}

// ---------------------------------------------------------------------------
// Minimal CDP Helper over `ws`
// ---------------------------------------------------------------------------

class CdpClient {
  constructor(wsUrl) {
    this.wsUrl = wsUrl;
    this.nextId = 1;
    this.pending = new Map();
  }

  async connect() {
    this.ws = new WebSocket(this.wsUrl);
    await new Promise((resolve, reject) => {
      this.ws.once('open', resolve);
      this.ws.once('error', reject);
    });
    this.ws.on('message', (raw) => {
      const msg = JSON.parse(String(raw));
      if (msg.id && this.pending.has(msg.id)) {
        const { resolve, reject } = this.pending.get(msg.id);
        this.pending.delete(msg.id);
        if (msg.error) reject(new Error(msg.error.message || JSON.stringify(msg.error)));
        else resolve(msg.result);
      }
    });
  }

  send(method, params = {}) {
    const id = this.nextId++;
    return new Promise((resolve, reject) => {
      this.pending.set(id, { resolve, reject });
      this.ws.send(JSON.stringify({ id, method, params }));
    });
  }

  async eval(expression) {
    const res = await this.send('Runtime.evaluate', {
      expression,
      awaitPromise: true,
      returnByValue: true,
    });
    if (res?.exceptionDetails) {
      throw new Error(res.exceptionDetails.text || 'Runtime evaluation error');
    }
    return res?.result?.value;
  }

  async screenshotJpg(outPath, quality = 92) {
    const { data } = await this.send('Page.captureScreenshot', {
      format: 'jpeg',
      quality,
    });
    fs.writeFileSync(outPath, Buffer.from(data, 'base64'));
  }

  close() {
    try {
      this.ws?.close();
    } catch {
      /* ignore */
    }
  }
}

const sleep = (ms) => new Promise((r) => setTimeout(r, ms));

async function waitForSelector(cdp, selector, timeoutMs = 10000) {
  const start = Date.now();
  while (Date.now() - start < timeoutMs) {
    const found = await cdp.eval(`Boolean(document.querySelector(${JSON.stringify(selector)}))`);
    if (found) return;
    await sleep(150);
  }
  throw new Error(`Timed out waiting for selector: ${selector}`);
}

async function moveMouseTo(cdp, selector) {
  const pt = await cdp.eval(`(() => {
    const el = document.querySelector(${JSON.stringify(selector)});
    if (!el) return null;
    const r = el.getBoundingClientRect();
    return { x: r.left + r.width / 2, y: r.top + r.height / 2 };
  })()`);
  if (!pt) throw new Error(`Element not found for mouse move: ${selector}`);
  await cdp.send('Input.dispatchMouseEvent', {
    type: 'mouseMoved',
    x: pt.x,
    y: pt.y,
  });
  return pt;
}

async function clickSelector(cdp, selector) {
  const pt = await moveMouseTo(cdp, selector);
  await cdp.send('Input.dispatchMouseEvent', {
    type: 'mousePressed',
    x: pt.x,
    y: pt.y,
    button: 'left',
    clickCount: 1,
  });
  await cdp.send('Input.dispatchMouseEvent', {
    type: 'mouseReleased',
    x: pt.x,
    y: pt.y,
    button: 'left',
    clickCount: 1,
  });
  return pt;
}

// ---------------------------------------------------------------------------
// Main Capture Flow
// ---------------------------------------------------------------------------

async function main() {
  if (!fs.existsSync(path.join(DIST_DIR, 'index.html'))) {
    throw new Error('client/dist not found. Run `npm run build` first.');
  }
  fs.mkdirSync(ASSETS_DIR, { recursive: true });

  const demo = await startDemoServer();
  const chromeBin = findChrome();
  const profileDir = fs.mkdtempSync(path.join(os.tmpdir(), 'dockterm-demo-chrome-'));
  const debugPort = 9222 + Math.floor(Math.random() * 500);

  const chrome = spawn(
    chromeBin,
    [
      '--headless=new',
      `--remote-debugging-port=${debugPort}`,
      `--user-data-dir=${profileDir}`,
      '--no-first-run',
      '--no-default-browser-check',
      '--disable-gpu',
      '--hide-scrollbars',
      `--window-size=${VIEWPORT_WIDTH},${VIEWPORT_HEIGHT}`,
      'about:blank',
    ],
    { stdio: 'ignore' }
  );

  let cdp = null;
  try {
    // Wait for Chrome DevTools endpoint
    let wsUrl = null;
    for (let i = 0; i < 40; i += 1) {
      try {
        const res = await fetch(`http://127.0.0.1:${debugPort}/json/list`);
        const pages = await res.json();
        const page = pages.find((p) => p.type === 'page' && p.webSocketDebuggerUrl);
        if (page) {
          wsUrl = page.webSocketDebuggerUrl;
          break;
        }
      } catch {
        /* wait */
      }
      await sleep(150);
    }
    if (!wsUrl) throw new Error('Chrome DevTools failed to start');

    cdp = new CdpClient(wsUrl);
    await cdp.connect();
    await cdp.send('Page.enable');
    await cdp.send('Runtime.enable');
    const pageErrors = [];
    cdp.ws.on('message', (raw) => {
      try {
        const m = JSON.parse(String(raw));
        if (m.method === 'Runtime.exceptionThrown') {
          pageErrors.push(m.params?.exceptionDetails?.text || 'Uncaught exception');
        }
      } catch {
        /* ignore */
      }
    });
    await cdp.send('Emulation.setDeviceMetricsOverride', {
      width: VIEWPORT_WIDTH,
      height: VIEWPORT_HEIGHT,
      deviceScaleFactor: DEVICE_SCALE,
      mobile: false,
    });

    // Load page once to seed localStorage (OS badges, history, dark theme, recent order)
    await cdp.send('Page.navigate', { url: demo.url });
    await sleep(600);

    const osMap = Object.fromEntries(
      Object.entries(DEMO_HOST_OS).map(([k, v]) => [k, { ...v, at: Date.now() }])
    );
    const recentMap = Object.fromEntries(
      DEMO_HOSTS.map((h, i) => [h.alias, nowMs - (i + 1) * 1000])
    );

    await cdp.eval(`(() => {
      localStorage.clear();
      localStorage.setItem('dockterm.app-theme', 'dark');
      localStorage.setItem('dockterm.host-sort', 'recent');
      localStorage.setItem('dockterm.host-os.v2', ${JSON.stringify(JSON.stringify(osMap))});
      localStorage.setItem('dockterm.host-recent', ${JSON.stringify(JSON.stringify(recentMap))});
      localStorage.setItem('dockterm.command-history', ${JSON.stringify(JSON.stringify(DEMO_HISTORY))});
      localStorage.setItem('dockterm.session-hosts-open', '1');
      localStorage.setItem('dockterm.session-snippets-open', '0');
      localStorage.setItem('dockterm.nav-section', 'hosts');
    })()`);

    await cdp.send('Page.reload', { ignoreCache: true });
    await waitForSelector(cdp, '.host-card');
    await sleep(900);

    // -----------------------------------------------------------------------
    // SHOT 1: Hosts view with hover 2-button vertical rail & dropdown open
    // -----------------------------------------------------------------------
    await moveMouseTo(cdp, '.host-card:nth-child(2)');
    await sleep(300);
    await clickSelector(cdp, '.host-card:nth-child(2) .host-card-rail-btn:last-child');
    await sleep(350);
    await cdp.screenshotJpg(path.join(ASSETS_DIR, 'shot-hosts.jpg'), 92);
    console.log('Captured docs/assets/shot-hosts.jpg');

    // Close dropdown via Escape
    await cdp.send('Input.dispatchKeyEvent', { type: 'keyDown', key: 'Escape', code: 'Escape' });
    await cdp.send('Input.dispatchKeyEvent', { type: 'keyUp', key: 'Escape', code: 'Escape' });
    await sleep(250);

    // -----------------------------------------------------------------------
    // SHOT 2: Dual-pane SFTP workspace with live Transfers queue open
    // -----------------------------------------------------------------------
    // Open SFTP tab for prod-api-01 via Tailscale
    await moveMouseTo(cdp, '.host-card[data-select-id="prod-api-01"]');
    await sleep(250);
    await clickSelector(cdp, '.host-card[data-select-id="prod-api-01"] .host-card-rail-btn:last-child');
    await sleep(250);
    await cdp.eval(`(() => {
      const items = [...document.querySelectorAll('.ctx-item')];
      const item = items.find((el) => /SFTP.*Tailscale/i.test(el.textContent || ''));
      if (item) item.click();
    })()`);
    await waitForSelector(cdp, '.sftp-pane');
    await sleep(1000);

    // Open Transfers drawer if collapsed
    await cdp.eval(`(() => {
      const btn = [...document.querySelectorAll('button')].find((b) =>
        /Transfers/i.test(b.textContent || '')
      );
      if (btn && !document.querySelector('.sftp-transfer-row')) btn.click();
    })()`);
    await sleep(450);

    // Highlight release-v2.4.1.tar.gz in Local pane
    await cdp.eval(`(() => {
      const rows = [...document.querySelectorAll('.sftp-pane:first-child .sftp-row')];
      const target = rows.find((r) => /release-v2\\.4\\.1/.test(r.textContent || ''));
      if (target) target.click();
    })()`);
    // Move mouse neutrally so no unintended hover row stays highlighted
    await cdp.send('Input.dispatchMouseEvent', { type: 'mouseMoved', x: 10, y: 10 });
    await sleep(350);
    await cdp.screenshotJpg(path.join(ASSETS_DIR, 'shot-sftp.jpg'), 92);
    console.log('Captured docs/assets/shot-sftp.jpg');

    // -----------------------------------------------------------------------
    // SHOT 3: Multi-tab SSH session (Tailscale tab + Staging tab + SFTP tab + Snippets + Ops footer)
    // -----------------------------------------------------------------------
    await clickSelector(cdp, '.tab.home-tab');
    await waitForSelector(cdp, '.host-card');
    await sleep(350);

    // Open staging-web directly (single click)
    await clickSelector(cdp, '.host-card[data-select-id="staging-web"] .host-card-main');
    await sleep(750);

    // Open prod-api-01 via Tailscale from the left session rail!
    await waitForSelector(cdp, '.session-host-row');
    await cdp.eval(`(() => {
      const rows = [...document.querySelectorAll('.session-host-row')];
      const row = rows.find((r) => /prod-api-01/.test(r.textContent || ''));
      if (row) row.scrollIntoView({ block: 'center' });
    })()`);
    await sleep(200);
    const prodPt = await cdp.eval(`(() => {
      const rows = [...document.querySelectorAll('.session-host-row')];
      const row = rows.find((r) => /prod-api-01/.test(r.textContent || ''));
      if (!row) return null;
      const r = row.getBoundingClientRect();
      return { x: r.left + r.width / 2, y: r.top + r.height / 2 };
    })()`);
    if (prodPt) {
      await cdp.send('Input.dispatchMouseEvent', { type: 'mouseMoved', x: prodPt.x, y: prodPt.y });
      await sleep(250);
      const tsBtnPt = await cdp.eval(`(() => {
        const rows = [...document.querySelectorAll('.session-host-row')];
        const row = rows.find((r) => /prod-api-01/.test(r.textContent || ''));
        const btn = row?.querySelector('.host-card-rail-btn.ts');
        if (!btn) return null;
        const r = btn.getBoundingClientRect();
        return { x: r.left + r.width / 2, y: r.top + r.height / 2 };
      })()`);
      if (tsBtnPt) {
        await cdp.send('Input.dispatchMouseEvent', { type: 'mouseMoved', x: tsBtnPt.x, y: tsBtnPt.y });
        await cdp.send('Input.dispatchMouseEvent', { type: 'mousePressed', x: tsBtnPt.x, y: tsBtnPt.y, button: 'left', clickCount: 1 });
        await cdp.send('Input.dispatchMouseEvent', { type: 'mouseReleased', x: tsBtnPt.x, y: tsBtnPt.y, button: 'left', clickCount: 1 });
      }
    }
    await sleep(1100);

    // Scroll left hosts list cleanly to top
    await cdp.eval(`(() => {
      const list = document.querySelector('.session-hosts-list');
      if (list) list.scrollTop = 0;
    })()`);

    // Open Snippets right drawer via top-right panel toggle button
    await cdp.eval(`(() => {
      if (!document.querySelector('.right-drawer')) {
        const btns = [...document.querySelectorAll('.chrome-panel-toggle')];
        const rightBtn = btns[btns.length - 1];
        if (rightBtn) rightBtn.click();
      }
    })()`);
    await sleep(1200);

    // Move mouse neutrally so no unintended tooltip/hover obscures the terminal
    await cdp.send('Input.dispatchMouseEvent', { type: 'mouseMoved', x: 10, y: 10 });
    await sleep(300);
    await cdp.screenshotJpg(path.join(ASSETS_DIR, 'shot-session.jpg'), 92);
    console.log('Captured docs/assets/shot-session.jpg');

    // -----------------------------------------------------------------------
    // SHOT 4: App-only Tailscale & Exit Node popover over live SSH workspace
    // -----------------------------------------------------------------------
    await clickSelector(cdp, '.ts-trigger');
    await waitForSelector(cdp, '.ts-popover');
    await sleep(400);
    await cdp.screenshotJpg(path.join(ASSETS_DIR, 'shot-tailscale.jpg'), 92);
    console.log('Captured docs/assets/shot-tailscale.jpg');

    // Close Tailscale popover
    await cdp.send('Input.dispatchKeyEvent', { type: 'keyDown', key: 'Escape', code: 'Escape' });
    await cdp.send('Input.dispatchKeyEvent', { type: 'keyUp', key: 'Escape', code: 'Escape' });
    await sleep(250);

    // -----------------------------------------------------------------------
    // SHOT 5: Global Command Palette (⌘K) over live SSH workspace + Docker Ops drawer
    // -----------------------------------------------------------------------
    // Open Ops drawer (Docker & Systemd Inspector) on the visible active tab
    await cdp.eval(`(() => {
      const btn = [...document.querySelectorAll('.pane.visible .term-footer-stats-btn')].find((b) => b.textContent.trim() === 'Ops');
      if (btn) btn.click();
    })()`);
    await waitForSelector(cdp, '.pane.visible .remote-ops-drawer');
    await sleep(550);
    await cdp.screenshotJpg(path.join(ASSETS_DIR, 'shot-ops.jpg'), 92);
    console.log('Captured docs/assets/shot-ops.jpg');

    // Open Command Palette via ⌘K
    await cdp.send('Input.dispatchKeyEvent', { type: 'keyDown', key: 'k', code: 'KeyK', modifiers: 4 });
    await cdp.send('Input.dispatchKeyEvent', { type: 'keyUp', key: 'k', code: 'KeyK', modifiers: 4 });
    await waitForSelector(cdp, '.cp-dialog');
    await sleep(350);
    await cdp.screenshotJpg(path.join(ASSETS_DIR, 'shot-palette.jpg'), 92);
    console.log('Captured docs/assets/shot-palette.jpg');

    // Close palette & navigate to Port Forwards (Tunnels) view
    await cdp.send('Input.dispatchKeyEvent', { type: 'keyDown', key: 'Escape', code: 'Escape' });
    await cdp.send('Input.dispatchKeyEvent', { type: 'keyUp', key: 'Escape', code: 'Escape' });
    await sleep(200);
    await clickSelector(cdp, '.tab.home-tab');
    await waitForSelector(cdp, '.nav-rail');
    await cdp.eval(`(() => {
      const btn = [...document.querySelectorAll('.nav-rail-item')].find((b) => /Tunnels/i.test(b.textContent || ''));
      if (btn) btn.click();
    })()`);
    await waitForSelector(cdp, '.tunnel-card');
    // Open right-side Edit drawer on first tunnel so screenshot shows both cards & right-side drawer!
    await clickSelector(cdp, '.tunnel-card:first-child');
    await waitForSelector(cdp, '.tunnel-detail-panel');
    await sleep(350);

    // Verify Tailscale checkbox inside TunnelDetailPanel is actually interactive & toggles cleanly!
    const tsCheckResult = await cdp.eval(`(() => {
      const cb = document.querySelector('.tunnel-detail-panel input[type="checkbox"]');
      if (!cb) return { ok: false, reason: 'missing checkbox' };
      const before = cb.checked;
      cb.click();
      const after = cb.checked;
      cb.click(); // restore
      const rect = cb.getBoundingClientRect();
      return { ok: before !== after && rect.width <= 24 && rect.height <= 24, before, after, w: rect.width, h: rect.height };
    })()`);
    if (!tsCheckResult?.ok) {
      throw new Error(`Tunnel checkbox check failed: ${JSON.stringify(tsCheckResult)}`);
    }
    await sleep(200);
    await cdp.screenshotJpg(path.join(ASSETS_DIR, 'shot-tunnels.jpg'), 92);
    console.log('Captured docs/assets/shot-tunnels.jpg');

    const verifyDir = process.env.DOCKTERM_VERIFY_DIR || '';
    if (verifyDir) {
      fs.mkdirSync(verifyDir, { recursive: true });
      await cdp.screenshotJpg(path.join(verifyDir, 'verify-tunnels.jpg'), 92);
    }

    // Also verify Keys view + right-side KeyDetailPanel render cleanly with zero errors
    await cdp.eval(`(() => {
      const btn = [...document.querySelectorAll('.nav-rail-item')].find((b) => /Keys/i.test(b.textContent || ''));
      if (btn) btn.click();
    })()`);
    await waitForSelector(cdp, '.key-card');
    await sleep(350);
    await clickSelector(cdp, '.key-card:first-child');
    await waitForSelector(cdp, '.key-detail-panel');
    await sleep(350);
    if (verifyDir) {
      await cdp.screenshotJpg(path.join(verifyDir, 'verify-keys.jpg'), 92);
    }

    // Verify HostDetailPanel checkbox ("Pin to Favorites") + PasteGuard modal spacing
    await cdp.eval(`(() => {
      const btn = [...document.querySelectorAll('.nav-rail-item')].find((b) => /Hosts/i.test(b.textContent || ''));
      if (btn) btn.click();
    })()`);
    await waitForSelector(cdp, '.host-card');
    await sleep(250);
    await clickSelector(cdp, '.hosts-tool-btn.primary');
    await waitForSelector(cdp, '.host-detail-panel');
    await sleep(300);
    const hostCheckResult = await cdp.eval(`(() => {
      const cb = document.querySelector('.host-detail-panel input[type="checkbox"]');
      if (!cb) return { ok: false, reason: 'missing checkbox' };
      const before = cb.checked;
      cb.click();
      const after = cb.checked;
      const rect = cb.getBoundingClientRect();
      return { ok: before !== after && rect.width <= 24 && rect.height <= 24, before, after, w: rect.width, h: rect.height };
    })()`);
    if (!hostCheckResult?.ok) {
      throw new Error(`Host checkbox check failed: ${JSON.stringify(hostCheckResult)}`);
    }
    if (verifyDir) {
      await cdp.screenshotJpg(path.join(verifyDir, 'verify-host-drawer.jpg'), 92);
    }

    // Trigger PasteGuard modal in active terminal tab to verify button spacing & checkbox
    await cdp.eval(`(() => {
      const tab = [...document.querySelectorAll('.tab:not(.home-tab):not(.sftp-tab)')][0];
      if (tab) tab.click();
    })()`);
    await sleep(450);
    await cdp.eval(`(() => {
      const el = document.querySelector('.pane.visible .terminal-host');
      if (!el) return;
      const ev = new Event('paste', { bubbles: true, cancelable: true });
      Object.defineProperty(ev, 'clipboardData', {
        value: { getData: () => 'docker compose pull\\ndocker compose up -d\\n' },
      });
      el.dispatchEvent(ev);
    })()`);
    await waitForSelector(cdp, '.paste-guard-body', 5000);
    await sleep(300);
    const gapCheck = await cdp.eval(`(() => {
      const actions = document.querySelector('.paste-guard-body .modal-actions');
      const btns = [...(actions?.querySelectorAll('button') || [])];
      if (btns.length < 3) return { ok: false, count: btns.length };
      const r0 = btns[0].getBoundingClientRect();
      const r1 = btns[1].getBoundingClientRect();
      const r2 = btns[2].getBoundingClientRect();
      const gap1 = Math.round(r1.left - r0.right);
      const gap2 = Math.round(r2.left - r1.right);
      return { ok: gap1 >= 8 && gap2 >= 8, gap1, gap2 };
    })()`);
    if (!gapCheck?.ok) {
      throw new Error(`PasteGuard modal button gap check failed: ${JSON.stringify(gapCheck)}`);
    }
    if (verifyDir) {
      await cdp.screenshotJpg(path.join(verifyDir, 'verify-paste-guard.jpg'), 92);
    }

    if (pageErrors.length > 0) {
      throw new Error(`Uncaught browser errors detected: ${pageErrors.join(' | ')}`);
    }
    console.log('Zero browser runtime errors verified across all views.');

    console.log('All demo screenshots captured successfully.');
  } finally {
    cdp?.close();
    try {
      chrome.kill('SIGTERM');
    } catch {
      /* ignore */
    }
    try {
      demo.wss.close();
      demo.server.close();
    } catch {
      /* ignore */
    }
    try {
      fs.rmSync(profileDir, { recursive: true, force: true });
    } catch {
      /* ignore */
    }
  }
}

main().catch((err) => {
  console.error(err);
  process.exit(1);
});
