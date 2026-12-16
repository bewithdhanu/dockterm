/**
 * Shared SSH host tag utilities: deterministic tag colors, filtering, and grouping.
 */

const TAG_PALETTE = [
  '#38bdf8', // sky
  '#a78bfa', // violet
  '#34d399', // emerald
  '#fb923c', // orange
  '#f472b6', // pink
  '#60a5fa', // blue
  '#fbbf24', // amber
  '#2dd4bf', // teal
  '#e879f9', // fuchsia
  '#4ade80', // green
];

export function tagColor(tag) {
  const s = String(tag || '').trim().toLowerCase();
  if (!s) return TAG_PALETTE[0];
  let hash = 0;
  for (let i = 0; i < s.length; i += 1) {
    hash = (hash * 31 + s.charCodeAt(i)) >>> 0;
  }
  return TAG_PALETTE[hash % TAG_PALETTE.length];
}

export function normalizeTagList(input) {
  const raw = Array.isArray(input)
    ? input
    : typeof input === 'string'
      ? input.split(',')
      : [];
  const seen = new Set();
  const out = [];
  for (const item of raw) {
    const clean = String(item || '').trim().replace(/^#+/, '').slice(0, 32);
    if (!clean) continue;
    const key = clean.toLowerCase();
    if (seen.has(key)) continue;
    seen.add(key);
    out.push(clean);
    if (out.length >= 12) break;
  }
  return out;
}

export function getHostTags(hostOrAlias, hostMeta = {}) {
  if (!hostOrAlias || !hostMeta) return [];
  const alias = typeof hostOrAlias === 'string' ? hostOrAlias : hostOrAlias.alias;
  const sshAlias = typeof hostOrAlias === 'object' ? hostOrAlias.sshAlias : null;
  const entry = hostMeta[alias] || (sshAlias ? hostMeta[sshAlias] : null);
  if (!entry) return [];
  const list = [];
  if (entry.group) list.push(entry.group);
  if (Array.isArray(entry.tags)) list.push(...entry.tags);
  return normalizeTagList(list);
}

export function hostHasTag(hostOrAlias, hostMeta, tag) {
  const want = String(tag || '').trim().toLowerCase();
  if (!want) return true;
  return getHostTags(hostOrAlias, hostMeta).some((t) => t.toLowerCase() === want);
}

/**
 * Check if host matches an array/Set of selected tag filters.
 * mode = 'all' (AND — must have every selected tag) | 'any' (OR — has at least one)
 */
export function hostMatchesTags(hostOrAlias, hostMeta, selectedTags, mode = 'all') {
  const list = Array.isArray(selectedTags)
    ? selectedTags
    : selectedTags instanceof Set
      ? [...selectedTags]
      : selectedTags
        ? [selectedTags]
        : [];
  if (!list.length) return true;
  const hostTagsLower = new Set(getHostTags(hostOrAlias, hostMeta).map((t) => t.toLowerCase()));
  if (mode === 'any') {
    return list.some((t) => hostTagsLower.has(String(t).toLowerCase()));
  }
  return list.every((t) => hostTagsLower.has(String(t).toLowerCase()));
}

/**
 * Collect every distinct tag used across `hosts` (or all `hostMeta` entries) with host counts.
 */
export function collectAllTags(hosts = [], hostMeta = {}) {
  const map = new Map(); // lower -> { tag, count, color }
  const hostAliases = hosts.length > 0 ? hosts.map((h) => h.alias) : Object.keys(hostMeta || {});
  for (const alias of hostAliases) {
    const tags = getHostTags(alias, hostMeta);
    for (const t of tags) {
      const key = t.toLowerCase();
      const existing = map.get(key);
      if (existing) {
        existing.count += 1;
      } else {
        map.set(key, { tag: t, count: 1, color: tagColor(t) });
      }
    }
  }
  return [...map.values()].sort(
    (a, b) => b.count - a.count || a.tag.localeCompare(b.tag, undefined, { sensitivity: 'base' })
  );
}

/**
 * Group hosts by tag (hosts with multiple tags appear under each of their tags;
 * untagged hosts appear under an "Untagged" section at the bottom).
 */
export function groupHostsByTag(hosts = [], hostMeta = {}) {
  const tagBuckets = new Map(); // lower -> { tag, color, hosts: [] }
  const untagged = [];

  for (const h of hosts) {
    const tags = getHostTags(h, hostMeta);
    if (!tags.length) {
      untagged.push(h);
      continue;
    }
    for (const t of tags) {
      const key = t.toLowerCase();
      let bucket = tagBuckets.get(key);
      if (!bucket) {
        bucket = { tag: t, color: tagColor(t), hosts: [] };
        tagBuckets.set(key, bucket);
      }
      bucket.hosts.push(h);
    }
  }

  const groups = [...tagBuckets.values()].sort((a, b) =>
    a.tag.localeCompare(b.tag, undefined, { sensitivity: 'base' })
  );
  if (untagged.length > 0) {
    groups.push({ tag: 'Ungrouped', color: null, untagged: true, hosts: untagged });
  }
  return groups;
}
