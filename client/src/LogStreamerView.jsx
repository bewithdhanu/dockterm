import { useCallback, useEffect, useMemo, useRef, useState } from 'react';
import {
  LuArrowDown,
  LuCheck,
  LuClock,
  LuColumns2,
  LuCopy,
  LuDownload,
  LuEye,
  LuEyeOff,
  LuFolder,
  LuHistory,
  LuPanelLeftClose,
  LuPanelLeftOpen,
  LuPause,
  LuPlay,
  LuRows3,
  LuScrollText,
  LuSearch,
  LuSquare,
  LuTag,
  LuTrash2,
  LuWrapText,
  LuX,
} from 'react-icons/lu';
import { TailscaleIcon } from './TailscaleIcon.jsx';
import { collectAllTags, getHostTags, hostHasTag } from './hostTags.js';

export const LOG_STREAM_EVENT = 'dockterm:log-stream-msg';
const LOG_HISTORY_EVENT = 'dockterm:logs-history-changed';

const LAST_CONFIG_KEY = 'dockterm:logs-last-config-v1';
const STREAM_HISTORY_KEY = 'dockterm:logs-history-v1';
const RECENT_TARGETS_KEY = 'dockterm:log-recent-targets';

const HOST_COLORS = [
  '#60a5fa',
  '#34d399',
  '#f472b6',
  '#fbbf24',
  '#a78bfa',
  '#22d3ee',
  '#fb923c',
  '#4ade80',
  '#e879f9',
  '#38bdf8',
];

const SOURCES = [
  { id: 'systemd', label: 'systemd' },
  { id: 'docker', label: 'Docker' },
  { id: 'file', label: 'File' },
  { id: 'apache', label: 'Apache' },
  { id: 'laravel', label: 'Laravel' },
  { id: 'pm2', label: 'PM2' },
];

const SOURCE_LABELS = Object.fromEntries(SOURCES.map((s) => [s.id, s.label]));

const SOURCE_PRESETS = {
  systemd: [
    { label: 'All units', value: '' },
    { label: 'nginx', value: 'nginx' },
    { label: 'apache2', value: 'apache2' },
    { label: 'docker', value: 'docker' },
    { label: 'sshd', value: 'sshd' },
  ],
  file: [
    { label: 'syslog', value: '/var/log/syslog' },
    { label: 'auth.log', value: '/var/log/auth.log' },
    { label: 'nginx err', value: '/var/log/nginx/error.log' },
    { label: 'nginx acc', value: '/var/log/nginx/access.log' },
  ],
  apache: [
    { label: 'All logs', value: '' },
    { label: 'Error log', value: 'error' },
    { label: 'Access log', value: 'access' },
    { label: 'apache2/*.log', value: '/var/log/apache2/*.log' },
  ],
  laravel: [
    { label: 'laravel*.log', value: 'laravel*.log' },
    { label: 'error*.log', value: 'error*.log' },
    { label: 'worker.log', value: 'laravel-worker.log' },
    { label: 'storage/logs', value: '/var/www/html/storage/logs' },
  ],
  pm2: [
    { label: 'All apps', value: '' },
    { label: 'app 0', value: '0' },
  ],
  docker: [],
};

const SOURCE_PLACEHOLDERS = {
  systemd: 'unit (blank = all journal)',
  docker: 'container-name or ID',
  file: '/var/log/syslog or /path/laravel*.log',
  apache: 'blank = all, error, access, or /path/*.log',
  laravel: 'laravel*.log or /var/www/app/storage/logs',
  pm2: 'PM2 app name or ID (blank = all apps)',
};

function loadLastConfig() {
  try {
    const raw = JSON.parse(localStorage.getItem(LAST_CONFIG_KEY) || 'null');
    return raw && typeof raw === 'object' ? raw : null;
  } catch {
    return null;
  }
}

function saveLastConfig(cfg) {
  try {
    localStorage.setItem(LAST_CONFIG_KEY, JSON.stringify(cfg));
  } catch {
    /* ignore */
  }
}

function loadStreamHistory() {
  try {
    const raw = JSON.parse(localStorage.getItem(STREAM_HISTORY_KEY) || '[]');
    return Array.isArray(raw) ? raw : [];
  } catch {
    return [];
  }
}

function historySignature(entry) {
  const aliases = [...(entry.aliases || [])].sort().join(',');
  return `${entry.source || 'systemd'}|${String(entry.target || '').trim()}|${aliases}|${Boolean(entry.useTailscale)}`;
}

function recordStreamHistory(entry) {
  const aliases = [...new Set((entry.aliases || []).filter(Boolean))];
  if (!aliases.length) return loadStreamHistory();
  const sig = historySignature({ ...entry, aliases });
  const now = Date.now();
  const nextEntry = {
    id: sig,
    source: entry.source || 'systemd',
    target: String(entry.target || '').trim(),
    aliases,
    tailLines: Number(entry.tailLines) || 100,
    useTailscale: Boolean(entry.useTailscale),
    layoutMode: entry.layoutMode === 'split' ? 'split' : 'unified',
    lastUsedAt: now,
  };
  const prev = loadStreamHistory().filter((item) => historySignature(item) !== sig);
  const next = [nextEntry, ...prev].slice(0, 30);
  try {
    localStorage.setItem(STREAM_HISTORY_KEY, JSON.stringify(next));
    window.dispatchEvent(new CustomEvent(LOG_HISTORY_EVENT, { detail: next }));
  } catch {
    /* ignore */
  }
  return next;
}

function removeStreamHistory(id) {
  const next = loadStreamHistory().filter((item) => item.id !== id);
  try {
    localStorage.setItem(STREAM_HISTORY_KEY, JSON.stringify(next));
    window.dispatchEvent(new CustomEvent(LOG_HISTORY_EVENT, { detail: next }));
  } catch {
    /* ignore */
  }
  return next;
}

function clearStreamHistory() {
  try {
    localStorage.setItem(STREAM_HISTORY_KEY, '[]');
    window.dispatchEvent(new CustomEvent(LOG_HISTORY_EVENT, { detail: [] }));
  } catch {
    /* ignore */
  }
  return [];
}

function loadRecentTargets() {
  try {
    const raw = JSON.parse(localStorage.getItem(RECENT_TARGETS_KEY) || '{}');
    return raw && typeof raw === 'object' ? raw : {};
  } catch {
    return {};
  }
}

function saveRecentTarget(source, target) {
  const t = String(target || '').trim();
  if (!t) return;
  try {
    const cur = loadRecentTargets();
    const list = Array.isArray(cur[source]) ? cur[source] : [];
    cur[source] = [t, ...list.filter((x) => x !== t)].slice(0, 6);
    localStorage.setItem(RECENT_TARGETS_KEY, JSON.stringify(cur));
  } catch {
    /* ignore */
  }
}

function formatClock(ms) {
  try {
    const d = new Date(ms);
    return d.toTimeString().slice(0, 8);
  } catch {
    return '';
  }
}

function formatAgo(ms) {
  if (!ms) return '';
  const sec = Math.max(0, Math.floor((Date.now() - ms) / 1000));
  if (sec < 60) return 'Just now';
  const min = Math.floor(sec / 60);
  if (min < 60) return `${min}m ago`;
  const hr = Math.floor(min / 60);
  if (hr < 24) return `${hr}h ago`;
  return `${Math.floor(hr / 24)}d ago`;
}

function extractPrettyJson(text) {
  const s = String(text || '').trim();
  const idx = s.indexOf('{');
  if (idx < 0) return null;
  const candidate = s.slice(idx);
  try {
    const parsed = JSON.parse(candidate);
    if (parsed && typeof parsed === 'object') {
      return JSON.stringify(parsed, null, 2);
    }
  } catch {
    return null;
  }
  return null;
}

function renderHighlighted(text, regex) {
  if (!regex) return text;
  const str = String(text || '');
  try {
    const parts = [];
    const globalRe = new RegExp(
      regex.source,
      regex.flags.includes('g') ? regex.flags : `${regex.flags}g`
    );
    let last = 0;
    let m;
    let guard = 0;
    while ((m = globalRe.exec(str)) !== null && guard < 40) {
      guard += 1;
      if (m[0].length === 0) {
        globalRe.lastIndex += 1;
        continue;
      }
      if (m.index > last) parts.push(str.slice(last, m.index));
      parts.push(
        <mark key={`${m.index}-${guard}`} className="log-hl">
          {m[0]}
        </mark>
      );
      last = m.index + m[0].length;
    }
    if (last === 0) return str;
    if (last < str.length) parts.push(str.slice(last));
    return parts;
  } catch {
    return str;
  }
}

export function LogStreamerView({
  hosts = [],
  hostMeta = {},
  initialAliases = [],
  send,
  connected = false,
  isTab = false,
  tabConfig = null,
  onMetaChange = null,
  onLaunchStreamTab = null,
}) {
  const seed = useMemo(() => {
    if (isTab && tabConfig) return tabConfig;
    const saved = loadLastConfig() || {};
    const seedAliases =
      initialAliases?.length > 0
        ? initialAliases
        : Array.isArray(saved.aliases)
          ? saved.aliases
          : [];
    return {
      aliases: seedAliases,
      source: saved.source || 'systemd',
      target: saved.target ?? '',
      tailLines: Number(saved.tailLines) || 100,
      useTailscale: Boolean(saved.useTailscale),
      layoutMode: saved.layoutMode === 'split' ? 'split' : 'unified',
      wrapLines: saved.wrapLines !== false,
      showTimestamps: saved.showTimestamps !== false,
    };
    // eslint-disable-next-line react-hooks/exhaustive-deps
  }, []);

  const [railOpen, setRailOpen] = useState(true);
  const [selected, setSelected] = useState(() => new Set(seed.aliases || []));
  const [mutedHosts, setMutedHosts] = useState(() => new Set());
  const [hostQuery, setHostQuery] = useState('');
  const [hostTagFilter, setHostTagFilter] = useState('');
  const [source, setSource] = useState(seed.source || 'systemd');
  const [target, setTarget] = useState(seed.target ?? '');
  const [tailLines, setTailLines] = useState(Number(seed.tailLines) || 100);
  const [useTailscale, setUseTailscale] = useState(Boolean(seed.useTailscale));
  const [streaming, setStreaming] = useState(false);
  const [hostStatus, setHostStatus] = useState({});
  const [paused, setPaused] = useState(false);
  const [bufferedCount, setBufferedCount] = useState(0);
  const [filter, setFilter] = useState('');
  const [levelFilter, setLevelFilter] = useState('all');
  const [layoutMode, setLayoutMode] = useState(seed.layoutMode === 'split' ? 'split' : 'unified');
  const [wrapLines, setWrapLines] = useState(seed.wrapLines !== false);
  const [showTimestamps, setShowTimestamps] = useState(seed.showTimestamps !== false);
  const [lines, setLines] = useState([]);
  const [inspectedLine, setInspectedLine] = useState(null);
  const [copiedId, setCopiedId] = useState(null);
  const [error, setError] = useState(null);
  const [recentTargets, setRecentTargets] = useState(() => loadRecentTargets());
  const [history, setHistory] = useState(() => loadStreamHistory());

  const streamIdRef = useRef(`logs-${Math.random().toString(36).slice(2, 9)}`);
  const pausedRef = useRef(false);
  pausedRef.current = paused;
  const pendingBufferRef = useRef([]);
  const listRef = useRef(null);
  const autoFollowRef = useRef(true);
  const autoStartedRef = useRef(false);
  const onMetaChangeRef = useRef(onMetaChange);
  onMetaChangeRef.current = onMetaChange;

  // Keep history synced across launcher + all open log tabs
  useEffect(() => {
    const onHist = (e) => {
      if (Array.isArray(e?.detail)) setHistory(e.detail);
      else setHistory(loadStreamHistory());
    };
    window.addEventListener(LOG_HISTORY_EVENT, onHist);
    return () => window.removeEventListener(LOG_HISTORY_EVENT, onHist);
  }, []);

  // Persist user's last selection automatically (used next time Logs opens)
  useEffect(() => {
    if (isTab) return;
    saveLastConfig({
      aliases: [...selected],
      source,
      target,
      tailLines,
      useTailscale,
      layoutMode,
      wrapLines,
      showTimestamps,
    });
  }, [isTab, selected, source, target, tailLines, useTailscale, layoutMode, wrapLines, showTimestamps]);

  // Honor explicit host handoff from Fleet view
  useEffect(() => {
    if (!isTab && initialAliases?.length) {
      setSelected(new Set(initialAliases));
    }
  }, [isTab, initialAliases]);

  useEffect(() => {
    const onMsg = (e) => {
      const msg = e?.detail;
      if (!msg || msg.streamId !== streamIdRef.current) return;
      if (msg.type === 'log-stream-started') {
        setStreaming(true);
        setError(null);
        onMetaChangeRef.current?.({ streaming: true });
      } else if (msg.type === 'log-stream-stopped') {
        setStreaming(false);
        setHostStatus({});
        onMetaChangeRef.current?.({ streaming: false });
      } else if (msg.type === 'log-stream-error') {
        setError(msg.error || 'Log stream failed');
        setStreaming(false);
        onMetaChangeRef.current?.({ streaming: false });
      } else if (msg.type === 'log-host-status' && msg.alias) {
        setHostStatus((prev) => ({ ...prev, [msg.alias]: msg.status }));
      } else if (msg.type === 'log-line') {
        const entry = {
          id: `${msg.at}-${Math.random().toString(36).slice(2, 8)}`,
          alias: msg.alias,
          line: msg.line,
          level: msg.level || 'default',
          at: msg.at || Date.now(),
        };
        if (pausedRef.current) {
          pendingBufferRef.current.push(entry);
          if (pendingBufferRef.current.length > 1500) {
            pendingBufferRef.current = pendingBufferRef.current.slice(-1500);
          }
          setBufferedCount(pendingBufferRef.current.length);
          return;
        }
        setLines((prev) => {
          const next = [...prev, entry];
          return next.length > 2500 ? next.slice(-2500) : next;
        });
      }
    };
    window.addEventListener(LOG_STREAM_EVENT, onMsg);
    return () => {
      window.removeEventListener(LOG_STREAM_EVENT, onMsg);
      send?.({ type: 'log-stream-stop', streamId: streamIdRef.current });
    };
  }, [send]);

  const flushBufferAndResume = () => {
    const pending = pendingBufferRef.current;
    pendingBufferRef.current = [];
    setBufferedCount(0);
    setPaused(false);
    autoFollowRef.current = true;
    if (pending.length) {
      setLines((prev) => {
        const next = [...prev, ...pending];
        return next.length > 2500 ? next.slice(-2500) : next;
      });
    }
    requestAnimationFrame(() => {
      const el = listRef.current;
      if (el) el.scrollTop = el.scrollHeight;
    });
  };

  useEffect(() => {
    if (paused || !autoFollowRef.current) return;
    const el = listRef.current;
    if (el) {
      el.scrollTop = el.scrollHeight;
    }
  }, [lines, paused, layoutMode]);

  const handleScroll = (e) => {
    const el = e.currentTarget;
    const distanceFromBottom = el.scrollHeight - el.scrollTop - el.clientHeight;
    if (distanceFromBottom > 48) {
      autoFollowRef.current = false;
      if (streaming && !pausedRef.current) {
        setPaused(true);
      }
    } else if (distanceFromBottom <= 16 && !pausedRef.current) {
      autoFollowRef.current = true;
    }
  };

  const toggleHost = (alias) => {
    setSelected((prev) => {
      const next = new Set(prev);
      if (next.has(alias)) next.delete(alias);
      else if (next.size < 12) next.add(alias);
      return next;
    });
  };

  const toggleMuteHost = (alias, e) => {
    e?.stopPropagation();
    setMutedHosts((prev) => {
      const next = new Set(prev);
      if (next.has(alias)) next.delete(alias);
      else next.add(alias);
      return next;
    });
  };

  const soloHost = (alias) => {
    const allSelected = [...selected];
    const others = allSelected.filter((a) => a !== alias);
    const alreadySolo =
      others.length > 0 && others.every((a) => mutedHosts.has(a)) && !mutedHosts.has(alias);
    if (alreadySolo) setMutedHosts(new Set());
    else setMutedHosts(new Set(others));
  };

  const startStreamDirect = useCallback(
    (cfg) => {
      const aliases = [...new Set((cfg.aliases || []).filter(Boolean))];
      if (!aliases.length) {
        setError('Select at least one SSH host in the left rail to stream logs.');
        return false;
      }
      const cleanTarget = String(cfg.target || '').trim();
      if ((cfg.source === 'file' || cfg.source === 'docker') && !cleanTarget) {
        setError(
          cfg.source === 'file'
            ? 'Enter a log file path (e.g. /var/log/syslog or /path/laravel*.log).'
            : 'Enter a Docker container name or ID to tail.'
        );
        return false;
      }

      setError(null);
      pendingBufferRef.current = [];
      setBufferedCount(0);
      setPaused(false);
      autoFollowRef.current = true;
      setMutedHosts(new Set());

      if (cleanTarget) {
        saveRecentTarget(cfg.source, cleanTarget);
        setRecentTargets(loadRecentTargets());
      }
      saveLastConfig({
        aliases,
        source: cfg.source,
        target: cleanTarget,
        tailLines: cfg.tailLines,
        useTailscale: cfg.useTailscale,
        layoutMode: cfg.layoutMode,
        wrapLines,
        showTimestamps,
      });
      setHistory(recordStreamHistory({ ...cfg, aliases, target: cleanTarget }));

      onMetaChangeRef.current?.({
        aliases,
        source: cfg.source,
        target: cleanTarget,
        tailLines: cfg.tailLines,
        useTailscale: Boolean(cfg.useTailscale),
        layoutMode: cfg.layoutMode,
        streaming: true,
      });

      send?.({
        type: 'log-stream-start',
        streamId: streamIdRef.current,
        aliases,
        source: cfg.source,
        target: cleanTarget,
        lines: cfg.tailLines,
        useTailscale: Boolean(cfg.useTailscale),
      });
      return true;
    },
    [send, wrapLines, showTimestamps]
  );

  // Auto-start when opened inside a dedicated persistent Logs tab
  useEffect(() => {
    if (!isTab || !tabConfig?.autoStart || !connected || autoStartedRef.current) return;
    if (!tabConfig.aliases?.length) return;
    autoStartedRef.current = true;
    startStreamDirect({
      aliases: tabConfig.aliases,
      source: tabConfig.source || 'systemd',
      target: tabConfig.target || '',
      tailLines: Number(tabConfig.tailLines) || 100,
      useTailscale: Boolean(tabConfig.useTailscale),
      layoutMode: tabConfig.layoutMode || 'unified',
    });
  }, [isTab, tabConfig, connected, startStreamDirect]);

  const startStream = () => {
    const aliases = [...selected];
    const cfg = {
      aliases,
      source,
      target: target.trim(),
      tailLines,
      useTailscale,
      layoutMode,
    };
    if (!aliases.length) {
      setError('Select at least one SSH host in the left rail to stream logs.');
      return;
    }
    if ((source === 'file' || source === 'docker') && !cfg.target) {
      setError(
        source === 'file'
          ? 'Enter a log file path (e.g. /var/log/syslog or /path/laravel*.log).'
          : 'Enter a Docker container name or ID to tail.'
      );
      return;
    }

    // In the sidebar Logs launcher, promote every started stream into its own persistent tab!
    if (!isTab && onLaunchStreamTab) {
      if (cfg.target) {
        saveRecentTarget(source, cfg.target);
        setRecentTargets(loadRecentTargets());
      }
      saveLastConfig({ ...cfg, wrapLines, showTimestamps });
      setHistory(recordStreamHistory(cfg));
      setError(null);
      onLaunchStreamTab({ ...cfg, autoStart: true });
      return;
    }

    startStreamDirect(cfg);
  };

  const launchHistoryItem = (item) => {
    const cfg = {
      aliases: item.aliases || [],
      source: item.source || 'systemd',
      target: item.target || '',
      tailLines: Number(item.tailLines) || 100,
      useTailscale: Boolean(item.useTailscale),
      layoutMode: item.layoutMode || 'unified',
    };
    saveLastConfig({ ...cfg, wrapLines, showTimestamps });
    setHistory(recordStreamHistory(cfg));
    if (onLaunchStreamTab) {
      onLaunchStreamTab({ ...cfg, autoStart: true });
      return;
    }
    setSelected(new Set(cfg.aliases));
    setSource(cfg.source);
    setTarget(cfg.target);
    setTailLines(cfg.tailLines);
    setUseTailscale(cfg.useTailscale);
    setLayoutMode(cfg.layoutMode);
    startStreamDirect(cfg);
  };

  const stopStream = () => {
    send?.({ type: 'log-stream-stop', streamId: streamIdRef.current });
    setStreaming(false);
    setHostStatus({});
    onMetaChangeRef.current?.({ streaming: false });
  };

  const hostColorMap = useMemo(() => {
    const m = new Map();
    [...selected].forEach((a, idx) => {
      m.set(a, HOST_COLORS[idx % HOST_COLORS.length]);
    });
    return m;
  }, [selected]);

  const allGroups = useMemo(
    () =>
      [...collectAllTags(hosts, hostMeta)].sort((a, b) =>
        a.tag.localeCompare(b.tag, undefined, { sensitivity: 'base' })
      ),
    [hosts, hostMeta]
  );

  const railHosts = useMemo(() => {
    const q = hostQuery.trim().toLowerCase();
    const list = hosts.filter((h) => {
      const meta = hostMeta[h.alias] || {};
      const hTags = getHostTags(h, hostMeta);
      if (hostTagFilter && !hostHasTag(h, hostMeta, hostTagFilter)) return false;
      if (!q) return true;
      return `${h.alias} ${h.hostName || ''} ${meta.group || ''} ${meta.env || ''} ${hTags.join(' ')}`
        .toLowerCase()
        .includes(q);
    });
    return [...list].sort((a, b) => {
      const sa = selected.has(a.sshAlias || a.alias) ? 0 : 1;
      const sb = selected.has(b.sshAlias || b.alias) ? 0 : 1;
      if (sa !== sb) return sa - sb;
      return a.alias.localeCompare(b.alias);
    });
  }, [hosts, hostMeta, hostQuery, hostTagFilter, selected]);

  const selectAllVisibleRailHosts = () => {
    setSelected((prev) => {
      const next = new Set(prev);
      for (const h of railHosts) {
        if (next.size >= 12) break;
        next.add(h.sshAlias || h.alias);
      }
      return next;
    });
  };

  const filterRegex = useMemo(() => {
    const q = filter.trim();
    if (!q) return null;
    try {
      return new RegExp(q, 'i');
    } catch {
      return null;
    }
  }, [filter]);

  const levelCounts = useMemo(() => {
    const counts = { all: 0, error: 0, warn: 0, info: 0 };
    for (const item of lines) {
      if (mutedHosts.has(item.alias)) continue;
      counts.all += 1;
      if (item.level === 'error') counts.error += 1;
      else if (item.level === 'warn') counts.warn += 1;
      else if (item.level === 'info') counts.info += 1;
    }
    return counts;
  }, [lines, mutedHosts]);

  const filteredLines = useMemo(() => {
    const q = filter.trim().toLowerCase();
    return lines.filter((item) => {
      if (mutedHosts.has(item.alias)) return false;
      if (levelFilter !== 'all' && item.level !== levelFilter) return false;
      if (!q) return true;
      if (filterRegex) return filterRegex.test(item.line) || filterRegex.test(item.alias);
      return (
        item.line.toLowerCase().includes(q) || item.alias.toLowerCase().includes(q)
      );
    });
  }, [lines, mutedHosts, levelFilter, filter, filterRegex]);

  const splitAliases = useMemo(() => {
    const active = [...selected].filter((a) => !mutedHosts.has(a));
    if (active.length) return active.slice(0, 4);
    const seen = [...new Set(filteredLines.map((l) => l.alias))];
    return seen.slice(0, 4);
  }, [selected, mutedHosts, filteredLines]);

  const exportLogs = () => {
    const text = filteredLines
      .map((l) => `[${formatClock(l.at)}] [${l.alias}] ${l.line}`)
      .join('\n');
    const blob = new Blob([text], { type: 'text/plain;charset=utf-8' });
    const url = URL.createObjectURL(blob);
    const a = document.createElement('a');
    a.href = url;
    a.download = `dockterm-logs-${new Date().toISOString().slice(0, 19).replace(/[:T]/g, '-')}.log`;
    document.body.appendChild(a);
    a.click();
    a.remove();
    setTimeout(() => URL.revokeObjectURL(url), 1000);
  };

  const copyLine = (id, text) => {
    navigator.clipboard?.writeText(String(text || '')).catch(() => {});
    setCopiedId(id);
    setTimeout(() => setCopiedId((c) => (c === id ? null : c)), 1400);
  };

  const presets = SOURCE_PRESETS[source] || [];
  const recents = Array.isArray(recentTargets[source]) ? recentTargets[source] : [];
  const prettyJson = inspectedLine ? extractPrettyJson(inspectedLine.line) : null;

  return (
    <div className="ops-view logs-workspace">
      {/* Slim Top Command Bar */}
      <div className="ops-topbar logs-topbar">
        <div className="ops-topbar-left">
          <button
            type="button"
            className="ops-icon-btn"
            onClick={() => setRailOpen((v) => !v)}
            title={railOpen ? 'Hide sources rail' : 'Show sources rail'}
          >
            {railOpen ? <LuPanelLeftClose size={15} /> : <LuPanelLeftOpen size={15} />}
          </button>

          <div className="view-heading">
            <LuScrollText size={16} aria-hidden="true" />
            <span>{isTab ? SOURCE_LABELS[source] || 'Logs' : 'Logs'}</span>
            {streaming ? (
              <span className="ops-live-badge">
                <span className="ops-live-dot" /> Live
              </span>
            ) : null}
          </div>

          {streaming ? (
            <button type="button" className="hosts-tool-btn danger-btn" onClick={stopStream}>
              <LuSquare size={12} /> Stop
            </button>
          ) : (
            <button
              type="button"
              className="hosts-tool-btn primary"
              disabled={!connected || selected.size === 0}
              onClick={startStream}
            >
              <LuPlay size={12} /> {isTab ? `Stream (${selected.size})` : `Open Stream Tab (${selected.size})`}
            </button>
          )}

          {isTab && (
            <button
              type="button"
              className={`hosts-tool-btn ${paused ? 'active-warn' : ''}`}
              disabled={!streaming && bufferedCount === 0}
              onClick={() => {
                if (paused) flushBufferAndResume();
                else setPaused(true);
              }}
            >
              {paused ? <LuPlay size={12} /> : <LuPause size={12} />}
              {paused ? (bufferedCount > 0 ? `Resume (+${bufferedCount})` : 'Resume') : 'Pause'}
            </button>
          )}

          {(isTab || lines.length > 0) && (
            <div className="ops-search-inline logs-filter-box">
              <LuSearch size={13} aria-hidden="true" />
              <input
                type="search"
                value={filter}
                onChange={(e) => setFilter(e.target.value)}
                placeholder="Filter text or /regex/ (e.g. ERROR|502|timeout)…"
              />
            </div>
          )}
        </div>

        <div className="ops-topbar-right">
          {isTab || lines.length > 0 ? (
            <>
              <div className="logs-level-seg" role="group" aria-label="Log severity">
                {[
                  { id: 'all', label: 'All', count: levelCounts.all },
                  { id: 'error', label: 'Err', count: levelCounts.error, cls: 'danger' },
                  { id: 'warn', label: 'Warn', count: levelCounts.warn, cls: 'warn' },
                  { id: 'info', label: 'Info', count: levelCounts.info, cls: 'info' },
                ].map((lvl) => (
                  <button
                    key={lvl.id}
                    type="button"
                    className={`logs-lvl-btn ${lvl.cls || ''} ${levelFilter === lvl.id ? 'active' : ''}`}
                    onClick={() => setLevelFilter(lvl.id)}
                  >
                    <span>{lvl.label}</span>
                    <strong>{lvl.count}</strong>
                  </button>
                ))}
              </div>

              <div className="ops-seg" role="group" aria-label="Stream layout">
                <button
                  type="button"
                  className={layoutMode === 'unified' ? 'active' : ''}
                  onClick={() => setLayoutMode('unified')}
                  title="Unified timeline"
                >
                  <LuRows3 size={14} />
                </button>
                <button
                  type="button"
                  className={layoutMode === 'split' ? 'active' : ''}
                  onClick={() => setLayoutMode('split')}
                  title="Split columns by host (up to 4)"
                >
                  <LuColumns2 size={14} />
                </button>
              </div>

              <button
                type="button"
                className={`ops-icon-btn ${wrapLines ? 'active' : ''}`}
                onClick={() => setWrapLines((v) => !v)}
                title="Toggle line wrap"
              >
                <LuWrapText size={14} />
              </button>
              <button
                type="button"
                className={`ops-icon-btn ${showTimestamps ? 'active' : ''}`}
                onClick={() => setShowTimestamps((v) => !v)}
                title="Toggle timestamps"
              >
                <LuClock size={14} />
              </button>
              <button
                type="button"
                className="ops-icon-btn"
                disabled={lines.length === 0}
                onClick={() => {
                  setLines([]);
                  setInspectedLine(null);
                }}
                title="Clear buffer"
              >
                <LuTrash2 size={14} />
              </button>
              <button
                type="button"
                className="ops-icon-btn"
                disabled={filteredLines.length === 0}
                onClick={exportLogs}
                title="Export filtered logs (.log)"
              >
                <LuDownload size={14} />
              </button>
            </>
          ) : (
            <span className="logs-launcher-hint">
              Pick a source &amp; hosts on the left, or reopen a recent stream
            </span>
          )}
        </div>
      </div>

      {error && (
        <div className="form-error ops-inline-error">
          <span>{error}</span>
          <button type="button" className="icon-btn-xs" onClick={() => setError(null)}>
            <LuX size={13} />
          </button>
        </div>
      )}

      {/* Main Split: Collapsible Left Rail + Full-Height Stream Canvas */}
      <div className="logs-body">
        {railOpen && (
          <aside className="logs-rail" aria-label="Log source and hosts">
            <div className="logs-rail-section">
              <div className="logs-rail-label">Log Source</div>
              <div className="logs-source-seg six-grid" role="tablist">
                {SOURCES.map((s) => (
                  <button
                    key={s.id}
                    type="button"
                    role="tab"
                    aria-selected={source === s.id}
                    className={source === s.id ? 'active' : ''}
                    onClick={() => setSource(s.id)}
                  >
                    {s.label}
                  </button>
                ))}
              </div>

              <input
                className="logs-rail-input"
                value={target}
                onChange={(e) => setTarget(e.target.value)}
                onKeyDown={(e) => {
                  if (e.key === 'Enter' && !streaming && selected.size > 0) startStream();
                }}
                placeholder={SOURCE_PLACEHOLDERS[source] || ''}
              />

              {(presets.length > 0 || recents.length > 0) && (
                <div className="logs-presets">
                  {presets.map((p) => (
                    <button
                      key={p.label}
                      type="button"
                      className={`logs-preset-chip ${target === p.value ? 'active' : ''}`}
                      onClick={() => setTarget(p.value)}
                    >
                      {p.label}
                    </button>
                  ))}
                  {recents
                    .filter((r) => !presets.some((p) => p.value === r))
                    .map((r) => {
                      const parts = r.split('/').filter(Boolean);
                      const shortLabel =
                        parts.length >= 2 ? `${parts[parts.length - 2]}/${parts[parts.length - 1]}` : r;
                      return (
                        <button
                          key={r}
                          type="button"
                          className={`logs-preset-chip recent ${target === r ? 'active' : ''}`}
                          onClick={() => setTarget(r)}
                          title={r}
                        >
                          {shortLabel}
                        </button>
                      );
                    })}
                </div>
              )}

              <div className="logs-rail-options">
                <button
                  type="button"
                  className={`ops-pill-toggle compact ${useTailscale ? 'active' : ''}`}
                  onClick={() => setUseTailscale((v) => !v)}
                >
                  <TailscaleIcon size={12} />
                  <span>Tailscale</span>
                </button>
                <select
                  className="ops-select compact"
                  value={tailLines}
                  onChange={(e) => setTailLines(Number(e.target.value))}
                  aria-label="Initial tail lines"
                >
                  <option value={50}>Tail 50</option>
                  <option value={100}>Tail 100</option>
                  <option value={250}>Tail 250</option>
                </select>
              </div>
            </div>

            <div className="logs-rail-hosts">
              <div className="logs-rail-hosts-head">
                <span className="logs-rail-label">Hosts ({selected.size}/12)</span>
                <div style={{ display: 'inline-flex', alignItems: 'center', gap: 8 }}>
                  {hostTagFilter && railHosts.length > 0 && (
                    <button
                      type="button"
                      className="logs-clear-link"
                      onClick={selectAllVisibleRailHosts}
                      title={`Select all hosts in ${hostTagFilter}`}
                    >
                      Select all
                    </button>
                  )}
                  {selected.size > 0 && (
                    <button
                      type="button"
                      className="logs-clear-link"
                      onClick={() => {
                        setSelected(new Set());
                        setMutedHosts(new Set());
                      }}
                    >
                      Clear
                    </button>
                  )}
                </div>
              </div>

              {allGroups.length > 0 && (
                <select
                  className="ops-select logs-rail-group-select"
                  value={hostTagFilter}
                  onChange={(e) => setHostTagFilter(e.target.value)}
                  aria-label="Filter hosts by group"
                >
                  <option value="">All groups ({hosts.length})</option>
                  {allGroups.map((g) => (
                    <option key={g.tag} value={g.tag}>
                      {g.tag} ({g.count})
                    </option>
                  ))}
                </select>
              )}

              <div className="ops-search-inline rail-search">
                <LuSearch size={12} aria-hidden="true" />
                <input
                  type="search"
                  placeholder={`Search ${hosts.length} hosts or groups…`}
                  value={hostQuery}
                  onChange={(e) => setHostQuery(e.target.value)}
                />
              </div>

              <div className="logs-rail-host-list">
                {railHosts.length === 0 ? (
                  <div className="logs-rail-empty">No matching hosts</div>
                ) : (
                  railHosts.map((h) => {
                    const alias = h.sshAlias || h.alias;
                    const isPicked = selected.has(alias);
                    const isMuted = mutedHosts.has(alias);
                    const color = hostColorMap.get(alias);
                    const st = hostStatus[alias];
                    const meta = hostMeta[h.alias] || {};
                    return (
                      <div
                        key={h.alias}
                        className={`logs-host-item ${isPicked ? 'picked' : ''} ${isMuted ? 'muted' : ''}`}
                        onClick={() => toggleHost(alias)}
                        role="button"
                        tabIndex={0}
                        onKeyDown={(e) => {
                          if (e.key === 'Enter' || e.key === ' ') {
                            e.preventDefault();
                            toggleHost(alias);
                          }
                        }}
                      >
                        <span
                          className={`logs-host-check ${isPicked ? 'checked' : ''}`}
                          style={isPicked && color ? { background: color, borderColor: color } : undefined}
                        >
                          {isPicked ? <LuCheck size={10} /> : null}
                        </span>
                        <div className="logs-host-info">
                          <span className="logs-host-alias">{h.alias}</span>
                          <span className="logs-host-sub">
                            {meta.env ? `${meta.env} · ` : ''}
                            {h.hostName || alias}
                          </span>
                        </div>
                        {isPicked && (
                          <div className="logs-host-item-actions" onClick={(e) => e.stopPropagation()}>
                            {st && (
                              <span
                                className={`logs-stream-dot ${st === 'streaming' ? 'ok' : 'warn'}`}
                                title={st === 'streaming' ? 'Streaming' : 'Stream closed'}
                              />
                            )}
                            <button
                              type="button"
                              className="logs-mute-btn"
                              onClick={(e) => toggleMuteHost(alias, e)}
                              title={isMuted ? 'Unmute host in view' : 'Mute host in view'}
                            >
                              {isMuted ? <LuEyeOff size={12} /> : <LuEye size={12} />}
                            </button>
                          </div>
                        )}
                      </div>
                    );
                  })
                )}
              </div>
            </div>
          </aside>
        )}

        {/* Log Stream Canvas */}
        <div className="logs-canvas-wrap">
          {layoutMode === 'split' && splitAliases.length > 0 && (streaming || lines.length > 0) ? (
            <div
              className="logs-split-grid"
              style={{
                gridTemplateColumns: `repeat(${Math.min(splitAliases.length, 4)}, minmax(0, 1fr))`,
              }}
            >
              {splitAliases.map((alias) => {
                const colLines = filteredLines.filter((l) => l.alias === alias);
                const color = hostColorMap.get(alias) || '#60a5fa';
                const st = hostStatus[alias];
                return (
                  <div key={alias} className="logs-split-col">
                    <div className="logs-split-col-head">
                      <span className="logs-split-dot" style={{ background: color }} />
                      <strong style={{ color }}>{alias}</strong>
                      <span className="logs-split-count">{colLines.length}</span>
                      {st ? (
                        <span className={`logs-stream-dot ${st === 'streaming' ? 'ok' : 'warn'}`} />
                      ) : null}
                    </div>
                    <div className={`logs-split-col-body ${wrapLines ? 'wrap' : 'nowrap'}`}>
                      {colLines.length === 0 ? (
                        <div className="logs-col-empty">
                          {streaming ? 'Waiting for output…' : 'Idle'}
                        </div>
                      ) : (
                        colLines.map((item) => (
                          <div
                            key={item.id}
                            className={`log-row level-${item.level} ${
                              inspectedLine?.id === item.id ? 'selected' : ''
                            }`}
                            onClick={() => setInspectedLine(item)}
                          >
                            {showTimestamps && (
                              <span className="log-row-time">{formatClock(item.at)}</span>
                            )}
                            <span className="log-row-text allow-text-select">
                              {renderHighlighted(item.line, filterRegex)}
                            </span>
                          </div>
                        ))
                      )}
                    </div>
                  </div>
                );
              })}
            </div>
          ) : (
            <div
              className={`logs-canvas ${wrapLines ? 'wrap' : 'nowrap'}`}
              ref={listRef}
              onScroll={handleScroll}
            >
              {filteredLines.length === 0 ? (
                <div className="logs-launcher-canvas">
                  <div className="ops-empty-card logs-empty-hero">
                    <LuScrollText size={26} />
                    <h3>
                      {streaming
                        ? 'Waiting for matching log lines…'
                        : isTab
                          ? 'Stream paused or idle'
                          : 'Launch a Persistent Log Stream Tab'}
                    </h3>
                    <p>
                      {streaming
                        ? 'Connected to selected hosts. Output will appear here in real time.'
                        : 'Each started stream opens in its own tab so it stays live while you switch to terminals, SFTP, Fleet, or Containers.'}
                    </p>
                    {!streaming && selected.size > 0 && (
                      <button
                        type="button"
                        className="hosts-tool-btn primary"
                        disabled={!connected}
                        onClick={startStream}
                      >
                        <LuPlay size={12} />{' '}
                        {isTab ? `Start Stream (${selected.size})` : `Open Stream Tab (${selected.size})`}
                      </button>
                    )}
                  </div>

                  {!streaming && history.length > 0 && (
                    <div className="logs-history-panel">
                      <div className="logs-history-head">
                        <div className="logs-history-title">
                          <LuHistory size={14} />
                          <span>Recent Log Streams</span>
                          <span className="ops-group-count">{history.length}</span>
                        </div>
                        <button
                          type="button"
                          className="logs-clear-link"
                          onClick={() => setHistory(clearStreamHistory())}
                        >
                          Clear history
                        </button>
                      </div>
                      <div className="logs-history-list">
                        {history.map((item) => (
                          <div
                            key={item.id}
                            className="logs-history-row"
                            role="button"
                            tabIndex={0}
                            onClick={() => launchHistoryItem(item)}
                            onKeyDown={(e) => {
                              if (e.key === 'Enter' || e.key === ' ') {
                                e.preventDefault();
                                launchHistoryItem(item);
                              }
                            }}
                          >
                            <span className={`logs-src-pill src-${item.source}`}>
                              {SOURCE_LABELS[item.source] || item.source}
                            </span>
                            <div className="logs-history-main">
                              <div className="logs-history-target">
                                {item.target || '(default)'}
                              </div>
                              <div className="logs-history-hosts">
                                {(item.aliases || []).map((a) => (
                                  <span key={a} className="ops-group-tag">
                                    {a}
                                  </span>
                                ))}
                                {item.useTailscale && (
                                  <span className="ops-docker-pill">
                                    <TailscaleIcon size={10} /> TS
                                  </span>
                                )}
                              </div>
                            </div>
                            <span className="logs-history-ago">{formatAgo(item.lastUsedAt)}</span>
                            <button
                              type="button"
                              className="ops-icon-btn primary"
                              title="Open & start this stream in a tab"
                              onClick={(e) => {
                                e.stopPropagation();
                                launchHistoryItem(item);
                              }}
                            >
                              <LuPlay size={12} />
                            </button>
                            <button
                              type="button"
                              className="ops-icon-btn danger"
                              title="Remove from history"
                              onClick={(e) => {
                                e.stopPropagation();
                                setHistory(removeStreamHistory(item.id));
                              }}
                            >
                              <LuTrash2 size={12} />
                            </button>
                          </div>
                        ))}
                      </div>
                    </div>
                  )}
                </div>
              ) : (
                filteredLines.map((item) => {
                  const color = hostColorMap.get(item.alias) || '#60a5fa';
                  return (
                    <div
                      key={item.id}
                      className={`log-row unified level-${item.level} ${
                        inspectedLine?.id === item.id ? 'selected' : ''
                      }`}
                      onClick={() => setInspectedLine(item)}
                    >
                      {showTimestamps && (
                        <span className="log-row-time">{formatClock(item.at)}</span>
                      )}
                      <button
                        type="button"
                        className="log-row-host-badge"
                        style={{
                          color,
                          borderColor: `${color}40`,
                          background: `${color}14`,
                        }}
                        onClick={(e) => {
                          e.stopPropagation();
                          soloHost(item.alias);
                        }}
                        title="Click to solo / unsolo this host"
                      >
                        {item.alias}
                      </button>
                      <span className="log-row-text allow-text-select">
                        {renderHighlighted(item.line, filterRegex)}
                      </span>
                    </div>
                  );
                })
              )}
            </div>
          )}

          {/* Floating Jump-to-Live Pill when paused */}
          {paused && streaming && (
            <button type="button" className="logs-jump-live" onClick={flushBufferAndResume}>
              <LuArrowDown size={13} />
              <span>Jump to live{bufferedCount > 0 ? ` (+${bufferedCount} new)` : ''}</span>
            </button>
          )}

          {/* Bottom Line Inspector Drawer (JSON pretty-printer + copy) */}
          {inspectedLine && (
            <div className="logs-line-inspector">
              <div className="logs-line-inspector-head">
                <div className="logs-line-inspector-meta">
                  <span
                    className="log-row-host-badge"
                    style={{
                      color: hostColorMap.get(inspectedLine.alias) || '#60a5fa',
                    }}
                  >
                    {inspectedLine.alias}
                  </span>
                  <span className="ops-metric-inline muted">
                    {new Date(inspectedLine.at).toLocaleTimeString()}
                  </span>
                  <span
                    className={`ops-status-pill ${
                      inspectedLine.level === 'error'
                        ? 'danger'
                        : inspectedLine.level === 'warn'
                          ? 'warn'
                          : 'idle'
                    }`}
                  >
                    {inspectedLine.level}
                  </span>
                  {prettyJson && <span className="ops-group-tag">JSON formatted</span>}
                </div>
                <div className="ops-row-actions">
                  <button
                    type="button"
                    className="ops-copy-btn"
                    onClick={() => copyLine('raw', prettyJson || inspectedLine.line)}
                  >
                    {copiedId === 'raw' ? <LuCheck size={12} /> : <LuCopy size={12} />}
                    {copiedId === 'raw' ? 'Copied' : 'Copy'}
                  </button>
                  <button
                    type="button"
                    className="icon-btn-xs"
                    onClick={() => setInspectedLine(null)}
                    title="Close line inspector"
                  >
                    <LuX size={14} />
                  </button>
                </div>
              </div>
              <pre className="logs-line-inspector-pre allow-text-select">
                {prettyJson || inspectedLine.line}
              </pre>
            </div>
          )}
        </div>
      </div>
    </div>
  );
}
