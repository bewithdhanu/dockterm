import { useCallback, useRef, useState } from 'react';

const OS_KEY = 'dockterm.host-os.v2';
const LEGACY_OS_KEY = 'dockterm.host-os.v1';

function loadOsMap() {
  try {
    const raw = localStorage.getItem(OS_KEY);
    if (raw) {
      const parsed = JSON.parse(raw);
      return parsed && typeof parsed === 'object' ? parsed : {};
    }
    // One-time migration from v1: keep reliable entries, drop debian/unknown
    // so 64-bit Raspberry Pi OS and Proxmox hosts re-detect accurately.
    const legacyRaw = localStorage.getItem(LEGACY_OS_KEY);
    if (!legacyRaw) return {};
    const legacy = JSON.parse(legacyRaw);
    if (!legacy || typeof legacy !== 'object') return {};
    const migrated = {};
    for (const [k, v] of Object.entries(legacy)) {
      if (v && typeof v === 'object' && v.id && v.id !== 'debian' && v.id !== 'unknown') {
        migrated[k] = v;
      }
    }
    saveOsMap(migrated);
    return migrated;
  } catch {
    return {};
  }
}

function saveOsMap(map) {
  try {
    localStorage.setItem(OS_KEY, JSON.stringify(map));
  } catch {
    /* ignore */
  }
}

/**
 * Cache + fetch remote OS id per SSH host alias.
 */
export function useHostOs() {
  const [osByAlias, setOsByAlias] = useState(() => loadOsMap());
  const inflightRef = useRef(new Set());
  const osRef = useRef(osByAlias);
  osRef.current = osByAlias;

  const ensure = useCallback(async (alias, { useTailscale = false, force = false } = {}) => {
    const key = String(alias || '').trim();
    if (!key) return null;
    const existing = osRef.current[key];
    if (!force && existing?.id && existing.id !== 'unknown') return existing;
    if (inflightRef.current.has(key)) return existing || null;

    inflightRef.current.add(key);
    try {
      const qs = useTailscale ? '?useTailscale=1' : '';
      const res = await fetch(
        `/api/ssh-hosts/${encodeURIComponent(key)}/os${qs}`
      );
      const data = await res.json().catch(() => ({}));
      if (!res.ok) throw new Error(data.error || `HTTP ${res.status}`);
      const entry = {
        id: data.id || 'unknown',
        label: data.label || 'SSH',
        pretty: data.pretty || data.label || 'SSH',
        at: Date.now(),
      };
      setOsByAlias((prev) => {
        const next = { ...prev, [key]: entry };
        saveOsMap(next);
        return next;
      });
      return entry;
    } catch {
      return existing || null;
    } finally {
      inflightRef.current.delete(key);
    }
  }, []);

  const getOs = useCallback(
    (alias) => {
      if (!alias) return null;
      return osByAlias[alias] || null;
    },
    [osByAlias]
  );

  const clearAll = useCallback(() => {
    try {
      localStorage.removeItem(OS_KEY);
      localStorage.removeItem(LEGACY_OS_KEY);
    } catch {
      /* ignore */
    }
    setOsByAlias({});
  }, []);

  return { osByAlias, ensure, getOs, clearAll };
}
