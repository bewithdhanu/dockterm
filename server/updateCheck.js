import fs from 'fs';
import path from 'path';
import { fileURLToPath } from 'url';

const __dirname = path.dirname(fileURLToPath(import.meta.url));
const PKG_PATH = path.resolve(__dirname, '..', 'package.json');
const REPO = 'bewithdhanu/dockterm';
const CACHE_TTL_MS = 10 * 60 * 1000;

let cached = null;
let cachedAt = 0;

export function getAppVersion() {
  try {
    const pkg = JSON.parse(fs.readFileSync(PKG_PATH, 'utf8'));
    return String(pkg.version || '0.0.0');
  } catch {
    return '0.0.0';
  }
}

function parseSemver(v) {
  const clean = String(v || '').trim().replace(/^v/i, '').split('-')[0];
  const parts = clean.split('.').map((n) => parseInt(n, 10) || 0);
  return [parts[0] || 0, parts[1] || 0, parts[2] || 0];
}

function isNewerVersion(latest, current) {
  const a = parseSemver(latest);
  const b = parseSemver(current);
  for (let i = 0; i < 3; i += 1) {
    if (a[i] > b[i]) return true;
    if (a[i] < b[i]) return false;
  }
  return false;
}

export async function checkForUpdates({ force = false } = {}) {
  const currentVersion = getAppVersion();
  if (!force && cached && Date.now() - cachedAt < CACHE_TTL_MS) {
    return { ...cached, currentVersion };
  }

  const controller = new AbortController();
  const timer = setTimeout(() => controller.abort(), 7000);
  try {
    const res = await fetch(`https://api.github.com/repos/${REPO}/releases/latest`, {
      signal: controller.signal,
      headers: {
        Accept: 'application/vnd.github+json',
        'User-Agent': `DockTerm/${currentVersion}`,
      },
    });
    if (!res.ok) {
      throw new Error(`GitHub API returned HTTP ${res.status}`);
    }
    const data = await res.json();
    const latestTag = String(data.tag_name || '').trim();
    const latestVersion = latestTag.replace(/^v/i, '');
    const result = {
      ok: true,
      currentVersion,
      latestVersion: latestVersion || currentVersion,
      latestTag,
      updateAvailable: latestVersion ? isNewerVersion(latestVersion, currentVersion) : false,
      releaseUrl: data.html_url || `https://github.com/${REPO}/releases/latest`,
      releaseName: data.name || latestTag || 'Latest Release',
      publishedAt: data.published_at || null,
      notes: String(data.body || '').slice(0, 4000),
      checkedAt: Date.now(),
    };
    cached = result;
    cachedAt = Date.now();
    return result;
  } finally {
    clearTimeout(timer);
  }
}
