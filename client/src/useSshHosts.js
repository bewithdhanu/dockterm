import { useCallback, useEffect, useMemo, useState } from 'react';
import { collectAllTags, hostMatchesTags } from './hostTags.js';

const SORT_KEY = 'web-terminal.ssh-sort';
const RECENT_KEY = 'web-terminal.ssh-recent';
const MAX_RECENT = 100;

export function readSort() {
  const v = localStorage.getItem(SORT_KEY);
  if (v === 'name-asc' || v === 'name-desc' || v === 'recent') return v;
  return 'name-asc';
}

export function readRecent() {
  try {
    const raw = JSON.parse(localStorage.getItem(RECENT_KEY) || '{}');
    return raw && typeof raw === 'object' ? raw : {};
  } catch {
    return {};
  }
}

export function touchRecent(alias) {
  const map = readRecent();
  map[alias] = Date.now();
  const entries = Object.entries(map).sort((a, b) => b[1] - a[1]);
  const trimmed = Object.fromEntries(entries.slice(0, MAX_RECENT));
  localStorage.setItem(RECENT_KEY, JSON.stringify(trimmed));
  return trimmed;
}

export function nextCopyAlias(alias, hosts) {
  const taken = new Set(hosts.map((h) => h.alias.toLowerCase()));
  const base = `${alias}-copy`;
  if (!taken.has(base.toLowerCase())) return base;
  let i = 2;
  while (taken.has(`${base}${i}`.toLowerCase())) i += 1;
  return `${base}${i}`;
}

export function useSshHosts() {
  const [hosts, setHosts] = useState([]);
  const [loading, setLoading] = useState(true);
  const [error, setError] = useState(null);
  const [configPath, setConfigPath] = useState('~/.ssh/config');
  const [exists, setExists] = useState(true);
  const [sort, setSort] = useState(readSort);
  const [recent, setRecent] = useState(readRecent);
  const [hostMeta, setHostMetaState] = useState({});

  const loadMeta = useCallback(async () => {
    try {
      const res = await fetch('/api/host-meta');
      if (!res.ok) return;
      const data = await res.json();
      if (data?.meta && typeof data.meta === 'object') {
        setHostMetaState(data.meta);
      }
    } catch {
      /* ignore */
    }
  }, []);

  const load = useCallback(async () => {
    setLoading(true);
    setError(null);
    try {
      const [hostsRes] = await Promise.all([
        fetch('/api/ssh-hosts'),
        loadMeta(),
      ]);
      if (!hostsRes.ok) throw new Error(`HTTP ${hostsRes.status}`);
      const data = await hostsRes.json();
      setHosts(Array.isArray(data.hosts) ? data.hosts : []);
      if (data.configPath) setConfigPath(data.configPath);
      setExists(data.exists !== false);
    } catch (err) {
      setError(err instanceof Error ? err.message : String(err));
      setHosts([]);
    } finally {
      setLoading(false);
    }
  }, [loadMeta]);

  const getHostMeta = useCallback(
    (alias) => {
      if (!alias) return { favorite: false, group: '', env: '', tags: [] };
      return hostMeta[alias] || { favorite: false, group: '', env: '', tags: [] };
    },
    [hostMeta]
  );

  const saveHostMeta = useCallback(async (alias, patch) => {
    const key = String(alias || '').trim();
    if (!key) return;
    const res = await fetch(`/api/host-meta/${encodeURIComponent(key)}`, {
      method: 'PUT',
      headers: { 'Content-Type': 'application/json' },
      body: JSON.stringify(patch || {}),
    });
    const data = await res.json().catch(() => ({}));
    if (res.ok && data.all) {
      setHostMetaState(data.all);
    }
    return data;
  }, []);

  const bulkUpdateTags = useCallback(async ({ aliases, addTags = [], removeTags = [], replaceTags = null }) => {
    const res = await fetch('/api/host-meta/bulk-tags', {
      method: 'POST',
      headers: { 'Content-Type': 'application/json' },
      body: JSON.stringify({ aliases, addTags, removeTags, replaceTags }),
    });
    const data = await res.json().catch(() => ({}));
    if (!res.ok || data.ok === false) {
      throw new Error(data.error || `HTTP ${res.status}`);
    }
    if (data.all) setHostMetaState(data.all);
    return data;
  }, []);

  const allTags = useMemo(() => collectAllTags(hosts, hostMeta), [hosts, hostMeta]);

  const toggleFavorite = useCallback(
    async (alias) => {
      const cur = hostMeta[alias]?.favorite || false;
      return saveHostMeta(alias, { favorite: !cur });
    },
    [hostMeta, saveHostMeta]
  );

  const groups = useMemo(() => {
    const set = new Set();
    for (const m of Object.values(hostMeta)) {
      if (m?.group) set.add(m.group);
    }
    return [...set].sort((a, b) => a.localeCompare(b, undefined, { sensitivity: 'base' }));
  }, [hostMeta]);

  useEffect(() => {
    load();
  }, [load]);

  useEffect(() => {
    const onChanged = () => load();
    window.addEventListener('ssh-hosts-changed', onChanged);
    return () => window.removeEventListener('ssh-hosts-changed', onChanged);
  }, [load]);

  const onSortChange = (value) => {
    setSort(value);
    localStorage.setItem(SORT_KEY, value);
  };

  const onHostsSaved = useCallback(
    (nextHosts) => {
      if (Array.isArray(nextHosts)) setHosts(nextHosts);
      else load();
    },
    [load]
  );

  const deleteHost = useCallback(
    async (host) => {
      if (!host.editable) {
        alert(
          'This host comes from an Include file or a multi-host entry. Edit the full config instead.'
        );
        return false;
      }
      if (!confirm(`Delete SSH host "${host.alias}" from ~/.ssh/config?`)) {
        return false;
      }
      try {
        const res = await fetch(
          `/api/ssh-hosts/${encodeURIComponent(host.alias)}`,
          { method: 'DELETE' }
        );
        const data = await res.json();
        if (!res.ok) throw new Error(data.error || `HTTP ${res.status}`);
        onHostsSaved(data.hosts);
        return true;
      } catch (err) {
        alert(err instanceof Error ? err.message : String(err));
        return false;
      }
    },
    [onHostsSaved]
  );

  const markRecent = useCallback((alias) => {
    setRecent(touchRecent(alias));
  }, []);

  const filterSort = useCallback(
    (
      query,
      { groupFilter = '', envFilter = '', favoritesOnly = false, tagFilters = [] } = {}
    ) => {
      const q = String(query || '')
        .trim()
        .toLowerCase();
      let list = hosts.filter((h) => {
        const meta = hostMeta[h.alias] || {};
        if (favoritesOnly && !meta.favorite) return false;
        if (groupFilter && meta.group !== groupFilter) return false;
        if (envFilter && meta.env !== envFilter) return false;
        if (tagFilters.length > 0 && !hostMatchesTags(h, hostMeta, tagFilters, 'all')) {
          return false;
        }
        if (!q) return true;
        return (
          h.alias.toLowerCase().includes(q) ||
          (h.hostName && h.hostName.toLowerCase().includes(q)) ||
          (h.user && h.user.toLowerCase().includes(q)) ||
          (meta.group && meta.group.toLowerCase().includes(q)) ||
          (meta.env && meta.env.toLowerCase().includes(q)) ||
          (Array.isArray(meta.tags) && meta.tags.some((t) => t.toLowerCase().includes(q)))
        );
      });

      const byFav = (a, b) => {
        const fa = hostMeta[a.alias]?.favorite ? 1 : 0;
        const fb = hostMeta[b.alias]?.favorite ? 1 : 0;
        return fb - fa;
      };

      if (sort === 'name-asc') {
        list.sort(
          (a, b) =>
            byFav(a, b) ||
            a.alias.localeCompare(b.alias, undefined, { sensitivity: 'base' })
        );
      } else if (sort === 'name-desc') {
        list.sort(
          (a, b) =>
            byFav(a, b) ||
            b.alias.localeCompare(a.alias, undefined, { sensitivity: 'base' })
        );
      } else if (sort === 'recent') {
        list.sort((a, b) => {
          const favDiff = byFav(a, b);
          if (favDiff) return favDiff;
          const ra = recent[a.alias] || 0;
          const rb = recent[b.alias] || 0;
          if (rb !== ra) return rb - ra;
          return a.alias.localeCompare(b.alias, undefined, {
            sensitivity: 'base',
          });
        });
      }
      return list;
    },
    [hosts, sort, recent, hostMeta]
  );

  const displayPath = useMemo(() => {
    if (!exists) return 'No ~/.ssh/config';
    return configPath
      .replace(/\/Users\/[^/]+/, '~')
      .replace(/^\/home\/[^/]+/, '~');
  }, [configPath, exists]);

  return {
    hosts,
    loading,
    error,
    configPath,
    exists,
    displayPath,
    sort,
    recent,
    load,
    onSortChange,
    onHostsSaved,
    deleteHost,
    markRecent,
    filterSort,
    hostMeta,
    getHostMeta,
    saveHostMeta,
    bulkUpdateTags,
    toggleFavorite,
    groups,
    allTags,
    reloadMeta: loadMeta,
  };
}
