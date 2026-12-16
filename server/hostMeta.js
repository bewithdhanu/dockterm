import fs from 'fs';
import os from 'os';
import path from 'path';

const ALLOWED_ENVS = new Set(['', 'prod', 'staging', 'dev']);

function metaDir() {
  if (process.env.DOCKTERM_CONFIG_DIR) {
    return process.env.DOCKTERM_CONFIG_DIR;
  }
  return path.join(os.homedir(), '.config', 'dockterm');
}

export function getHostMetaPath() {
  return path.join(metaDir(), 'host-meta.json');
}

function normalizeEntry(raw) {
  if (!raw || typeof raw !== 'object') return null;
  const favorite = Boolean(raw.favorite);
  const group = typeof raw.group === 'string' ? raw.group.trim().slice(0, 64) : '';
  const envRaw = typeof raw.env === 'string' ? raw.env.trim().toLowerCase() : '';
  const env = ALLOWED_ENVS.has(envRaw) ? envRaw : '';
  const tagsRaw = Array.isArray(raw.tags)
    ? raw.tags
    : typeof raw.tags === 'string'
      ? raw.tags.split(',')
      : [];
  const seen = new Set();
  const tags = [];
  for (const t of tagsRaw) {
    const clean = String(t || '').trim().slice(0, 32);
    if (!clean) continue;
    const key = clean.toLowerCase();
    if (seen.has(key)) continue;
    seen.add(key);
    tags.push(clean);
    if (tags.length >= 12) break;
  }
  if (!favorite && !group && !env && tags.length === 0) {
    return null;
  }
  return { favorite, group, env, tags };
}

export function readAllHostMeta() {
  try {
    const p = getHostMetaPath();
    if (!fs.existsSync(p)) return {};
    const parsed = JSON.parse(fs.readFileSync(p, 'utf8'));
    if (!parsed || typeof parsed !== 'object' || Array.isArray(parsed)) return {};
    const out = {};
    for (const [alias, raw] of Object.entries(parsed)) {
      const k = String(alias || '').trim();
      if (!k) continue;
      const entry = normalizeEntry(raw);
      if (entry) out[k] = entry;
    }
    return out;
  } catch {
    return {};
  }
}

function writeAllHostMeta(map) {
  const dir = metaDir();
  fs.mkdirSync(dir, { recursive: true, mode: 0o700 });
  const p = getHostMetaPath();
  const tmp = `${p}.${process.pid}.tmp`;
  fs.writeFileSync(tmp, `${JSON.stringify(map, null, 2)}\n`, { mode: 0o600 });
  fs.renameSync(tmp, p);
  try {
    fs.chmodSync(p, 0o600);
  } catch {
    /* ignore */
  }
  return map;
}

export function setHostMeta(alias, patch = {}) {
  const key = String(alias || '').trim();
  if (!key) throw new Error('Host alias is required');
  const all = readAllHostMeta();
  const prev = all[key] || { favorite: false, group: '', env: '', tags: [] };
  const merged = normalizeEntry({
    ...prev,
    ...(patch && typeof patch === 'object' ? patch : {}),
  });
  if (merged) {
    all[key] = merged;
  } else {
    delete all[key];
  }
  writeAllHostMeta(all);
  return { alias: key, meta: merged || { favorite: false, group: '', env: '', tags: [] }, all };
}

export function renameHostMeta(oldAlias, newAlias) {
  const from = String(oldAlias || '').trim();
  const to = String(newAlias || '').trim();
  if (!from || !to || from === to) return readAllHostMeta();
  const all = readAllHostMeta();
  if (!all[from]) return all;
  all[to] = all[from];
  delete all[from];
  return writeAllHostMeta(all);
}

export function deleteHostMeta(alias) {
  const key = String(alias || '').trim();
  if (!key) return readAllHostMeta();
  const all = readAllHostMeta();
  if (!(key in all)) return all;
  delete all[key];
  return writeAllHostMeta(all);
}

/**
 * Atomically add, remove, or replace tags across one or more SSH hosts.
 */
export function bulkUpdateHostTags({
  aliases = [],
  addTags = [],
  removeTags = [],
  replaceTags = null,
} = {}) {
  const keys = [
    ...new Set(
      (Array.isArray(aliases) ? aliases : [])
        .map((a) => String(a || '').trim())
        .filter(Boolean)
    ),
  ];
  if (!keys.length) throw new Error('At least one host alias is required');

  const cleanList = (arr) =>
    (Array.isArray(arr) ? arr : [])
      .map((t) => String(t || '').trim().slice(0, 32))
      .filter(Boolean);

  const toAdd = cleanList(addTags);
  const toRemove = new Set(cleanList(removeTags).map((t) => t.toLowerCase()));
  const replace = Array.isArray(replaceTags) ? cleanList(replaceTags) : null;

  const all = readAllHostMeta();
  for (const key of keys) {
    const prev = all[key] || { favorite: false, group: '', env: '', tags: [] };
    let nextTags;
    if (replace !== null) {
      nextTags = replace;
    } else {
      const kept = (prev.tags || []).filter((t) => !toRemove.has(t.toLowerCase()));
      nextTags = [...kept, ...toAdd];
    }
    const merged = normalizeEntry({ ...prev, tags: nextTags });
    if (merged) all[key] = merged;
    else delete all[key];
  }
  writeAllHostMeta(all);
  return { count: keys.length, all };
}
