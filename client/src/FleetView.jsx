import { useCallback, useEffect, useMemo, useState } from 'react';
import {
  LuActivity,
  LuTriangleAlert,
  LuArrowDown,
  LuArrowUp,
  LuBox,
  LuCheck,
  LuCode,
  LuCopy,
  LuFolder,
  LuFolderSync,
  LuLayoutGrid,
  LuList,
  LuRefreshCw,
  LuScrollText,
  LuSearch,
  LuServer,
  LuTag,
  LuTerminal,
  LuX,
} from 'react-icons/lu';
import { TailscaleIcon } from './TailscaleIcon.jsx';
import { openInExternalEditor, useInstalledEditors } from './externalEditors.js';
import { collectAllTags, getHostTags, hostHasTag } from './hostTags.js';
import { TagEditorModal, TagPill } from './HostTagsUI.jsx';

function formatUptime(sec) {
  if (!Number.isFinite(sec) || sec < 0) return '—';
  const d = Math.floor(sec / 86400);
  const h = Math.floor((sec % 86400) / 3600);
  const m = Math.floor((sec % 3600) / 60);
  if (d > 0) return `${d}d ${h}h`;
  if (h > 0) return `${h}h ${m}m`;
  return `${m}m`;
}

function formatMem(usedMb, totalMb) {
  if (!Number.isFinite(usedMb) || !Number.isFinite(totalMb) || totalMb <= 0) return '';
  if (totalMb >= 1024) {
    return `${(usedMb / 1024).toFixed(1)}/${(totalMb / 1024).toFixed(1)}G`;
  }
  return `${usedMb}/${totalMb}M`;
}

function formatDisk(usedGb, totalGb) {
  if (!Number.isFinite(usedGb) || !Number.isFinite(totalGb) || totalGb <= 0) return '';
  return `${usedGb}/${totalGb}G`;
}

function barTone(pct) {
  if (!Number.isFinite(pct)) return 'idle';
  if (pct >= 85) return 'danger';
  if (pct >= 65) return 'warn';
  return 'ok';
}

function hostSeverity(res) {
  if (!res) return 1; // unprobed
  if (!res.ok) return 4; // offline
  const maxPct = Math.max(res.cpuPercent || 0, res.ramPercent || 0, res.diskPercent || 0);
  if (maxPct >= 85) return 3; // critical
  if (maxPct >= 65) return 2; // warning
  return 0; // healthy
}

function formatAgo(ts) {
  if (!ts) return 'Never';
  const sec = Math.max(0, Math.round((Date.now() - ts) / 1000));
  if (sec < 5) return 'Just now';
  if (sec < 60) return `${sec}s ago`;
  const min = Math.floor(sec / 60);
  if (min < 60) return `${min}m ago`;
  return `${Math.floor(min / 60)}h ago`;
}

function shortOs(os) {
  const s = String(os || '').trim();
  if (!s) return '';
  return s
    .replace(/\s+LTS$/i, '')
    .replace(/^Ubuntu\s+/i, 'Ubuntu ')
    .replace(/^Debian GNU\/Linux\s+/i, 'Debian ')
    .replace(/^Amazon Linux\s+/i, 'AL ')
    .replace(/^Red Hat Enterprise Linux\s+/i, 'RHEL ')
    .slice(0, 22);
}

let cachedFleetState = {
  resultsByAlias: {},
  lastProbedAt: null,
};

export function FleetView({
  hosts = [],
  hostMeta = {},
  onSaveHostMeta = null,
  onConnectHost,
  onOpenSftpHost,
  onOpenLogsForHost,
}) {
  const [scope, setScope] = useState(() => {
    const hasFav = hosts.some((h) => hostMeta[h.alias]?.favorite);
    return hasFav ? 'favorites' : 'all';
  });
  const [statusFilter, setStatusFilter] = useState('all'); // 'all' | 'attention' | 'online' | 'offline' | 'unprobed'
  const [query, setQuery] = useState('');
  const [viewMode, setViewMode] = useState(() => {
    try {
      return localStorage.getItem('dockterm:fleet-view-mode') || 'table';
    } catch {
      return 'table';
    }
  });
  const [sortBy, setSortBy] = useState('severity'); // 'severity' | 'alias' | 'cpu' | 'ram' | 'disk' | 'latency' | 'uptime'
  const [sortDir, setSortDir] = useState('desc');
  const [useTailscale, setUseTailscale] = useState(false);
  const [autoIntervalSec, setAutoIntervalSec] = useState(0);
  const [loading, setLoading] = useState(false);
  const [probingAlias, setProbingAlias] = useState(null);
  const [resultsByAlias, setResultsByAlias] = useState(() => cachedFleetState.resultsByAlias);
  const [lastProbedAt, setLastProbedAt] = useState(() => cachedFleetState.lastProbedAt);
  const [selectedHostAlias, setSelectedHostAlias] = useState(null);
  const [selectedSet, setSelectedSet] = useState(() => new Set());
  const [error, setError] = useState(null);
  const [copiedKey, setCopiedKey] = useState(null);
  const [tagModalAlias, setTagModalAlias] = useState(null);
  const [, setTick] = useState(0);
  const editors = useInstalledEditors();

  // Keep "last probed X ago" fresh
  useEffect(() => {
    if (!lastProbedAt) return undefined;
    const id = window.setInterval(() => setTick((t) => t + 1), 10000);
    return () => window.clearInterval(id);
  }, [lastProbedAt]);

  const setView = (next) => {
    setViewMode(next);
    try {
      localStorage.setItem('dockterm:fleet-view-mode', next);
    } catch {
      /* ignore */
    }
  };

  // Discover distinct custom groups & tags from hostMeta
  const groups = useMemo(() => {
    const set = new Set();
    for (const h of hosts) {
      const g = String(hostMeta[h.alias]?.group || '').trim();
      if (g) set.add(g);
    }
    return [...set].sort((a, b) => a.localeCompare(b));
  }, [hosts, hostMeta]);

  const allTags = useMemo(() => collectAllTags(hosts, hostMeta), [hosts, hostMeta]);

  const scopedHosts = useMemo(() => {
    const q = query.trim().toLowerCase();
    return hosts.filter((h) => {
      const meta = hostMeta[h.alias] || {};
      const hTags = getHostTags(h, hostMeta);
      if (scope === 'favorites' && !meta.favorite) return false;
      if (scope === 'prod' && meta.env !== 'prod') return false;
      if (scope === 'staging' && meta.env !== 'staging') return false;
      if (scope === 'dev' && meta.env !== 'dev') return false;
      if (scope.startsWith('group:') && meta.group !== scope.slice(6)) return false;
      if (scope.startsWith('tag:') && !hostHasTag(h, hostMeta, scope.slice(4))) return false;
      if (!q) return true;
      return `${h.alias} ${h.hostName || ''} ${h.user || ''} ${meta.group || ''} ${meta.env || ''} ${hTags.join(' ')}`
        .toLowerCase()
        .includes(q);
    });
  }, [hosts, hostMeta, scope, query]);

  const probeAliases = useCallback(
    async (aliases, { single = false } = {}) => {
      const clean = [...new Set(aliases.filter(Boolean))].slice(0, 36);
      if (!clean.length) return;
      if (single) setProbingAlias(clean[0]);
      else setLoading(true);
      setError(null);
      try {
        const res = await fetch('/api/fleet/probe', {
          method: 'POST',
          headers: { 'Content-Type': 'application/json' },
          body: JSON.stringify({ aliases: clean, useTailscale }),
        });
        const data = await res.json();
        if (!res.ok || data.ok === false) {
          throw new Error(data.error || `HTTP ${res.status}`);
        }
        setResultsByAlias((prev) => {
          const next = { ...prev };
          for (const r of data.results || []) {
            next[r.alias] = r;
          }
          cachedFleetState.resultsByAlias = next;
          return next;
        });
        const now = Date.now();
        cachedFleetState.lastProbedAt = now;
        setLastProbedAt(now);
      } catch (err) {
        setError(err instanceof Error ? err.message : String(err));
      } finally {
        if (single) setProbingAlias(null);
        else setLoading(false);
      }
    },
    [useTailscale]
  );

  const probeScope = useCallback(() => {
    const aliases =
      selectedSet.size > 0
        ? [...selectedSet]
        : scopedHosts.slice(0, 36).map((h) => h.sshAlias || h.alias);
    return probeAliases(aliases);
  }, [selectedSet, scopedHosts, probeAliases]);

  useEffect(() => {
    if (!autoIntervalSec) return undefined;
    const id = window.setInterval(() => {
      void probeScope();
    }, autoIntervalSec * 1000);
    return () => window.clearInterval(id);
  }, [autoIntervalSec, probeScope]);

  const kpis = useMemo(() => {
    let online = 0;
    let offline = 0;
    let attention = 0;
    let unprobed = 0;
    const cpus = [];
    const rams = [];
    let highDisk = 0;

    for (const h of scopedHosts) {
      const r = resultsByAlias[h.sshAlias || h.alias];
      if (!r) {
        unprobed += 1;
        continue;
      }
      if (!r.ok) {
        offline += 1;
        attention += 1;
        continue;
      }
      online += 1;
      if (Number.isFinite(r.cpuPercent)) cpus.push(r.cpuPercent);
      if (Number.isFinite(r.ramPercent)) rams.push(r.ramPercent);
      if (Number.isFinite(r.diskPercent) && r.diskPercent >= 80) highDisk += 1;
      if (hostSeverity(r) >= 2) attention += 1;
    }

    const avg = (arr) => (arr.length ? Math.round(arr.reduce((a, b) => a + b, 0) / arr.length) : null);
    return {
      total: scopedHosts.length,
      online,
      offline,
      attention,
      unprobed,
      avgCpu: avg(cpus),
      avgRam: avg(rams),
      highDisk,
    };
  }, [scopedHosts, resultsByAlias]);

  const displayedHosts = useMemo(() => {
    const filtered = scopedHosts.filter((h) => {
      const r = resultsByAlias[h.sshAlias || h.alias];
      if (statusFilter === 'online') return Boolean(r?.ok);
      if (statusFilter === 'offline') return Boolean(r && !r.ok);
      if (statusFilter === 'unprobed') return !r;
      if (statusFilter === 'attention') return Boolean(r && hostSeverity(r) >= 2);
      return true;
    });

    const dir = sortDir === 'asc' ? 1 : -1;
    return [...filtered].sort((a, b) => {
      const ra = resultsByAlias[a.sshAlias || a.alias];
      const rb = resultsByAlias[b.sshAlias || b.alias];
      if (sortBy === 'alias') return dir * a.alias.localeCompare(b.alias);
      if (sortBy === 'cpu') return dir * ((ra?.cpuPercent ?? -1) - (rb?.cpuPercent ?? -1));
      if (sortBy === 'ram') return dir * ((ra?.ramPercent ?? -1) - (rb?.ramPercent ?? -1));
      if (sortBy === 'disk') return dir * ((ra?.diskPercent ?? -1) - (rb?.diskPercent ?? -1));
      if (sortBy === 'latency') return dir * ((ra?.latencyMs ?? -1) - (rb?.latencyMs ?? -1));
      if (sortBy === 'uptime') return dir * ((ra?.uptimeSec ?? -1) - (rb?.uptimeSec ?? -1));
      // Default severity: offline > critical > warn > online > unprobed
      const sa = hostSeverity(ra);
      const sb = hostSeverity(rb);
      if (sa !== sb) return dir * (sa - sb);
      return a.alias.localeCompare(b.alias);
    });
  }, [scopedHosts, resultsByAlias, statusFilter, sortBy, sortDir]);

  const toggleSort = (col) => {
    if (sortBy === col) {
      setSortDir((d) => (d === 'desc' ? 'asc' : 'desc'));
    } else {
      setSortBy(col);
      setSortDir(col === 'alias' ? 'asc' : 'desc');
    }
  };

  const toggleSelectHost = (alias, e) => {
    e?.stopPropagation();
    setSelectedSet((prev) => {
      const next = new Set(prev);
      if (next.has(alias)) next.delete(alias);
      else next.add(alias);
      return next;
    });
  };

  const toggleSelectAllVisible = () => {
    const visibleKeys = displayedHosts.slice(0, 36).map((h) => h.sshAlias || h.alias);
    const allSelected = visibleKeys.length > 0 && visibleKeys.every((k) => selectedSet.has(k));
    if (allSelected) setSelectedSet(new Set());
    else setSelectedSet(new Set(visibleKeys));
  };

  const launchEditor = async (editor, host, e) => {
    e?.stopPropagation();
    try {
      await openInExternalEditor({ editor, alias: host.sshAlias || host.alias });
    } catch (err) {
      setError(err instanceof Error ? err.message : String(err));
    }
  };

  const copyText = (key, text) => {
    navigator.clipboard?.writeText(String(text || '')).catch(() => {});
    setCopiedKey(key);
    setTimeout(() => setCopiedKey((c) => (c === key ? null : c)), 1400);
  };

  const inspectedHost = useMemo(
    () => hosts.find((h) => h.alias === selectedHostAlias) || null,
    [hosts, selectedHostAlias]
  );
  const inspectedKey = inspectedHost ? inspectedHost.sshAlias || inspectedHost.alias : null;
  const inspectedRes = inspectedKey ? resultsByAlias[inspectedKey] : null;
  const inspectedMeta = inspectedHost ? hostMeta[inspectedHost.alias] || {} : {};

  const probeCount = selectedSet.size > 0 ? Math.min(selectedSet.size, 36) : Math.min(scopedHosts.length, 36);

  const SortIndicator = ({ col }) => {
    if (sortBy !== col) return null;
    return sortDir === 'asc' ? <LuArrowUp size={11} /> : <LuArrowDown size={11} />;
  };

  return (
    <div className="ops-view fleet-ops-view">
      {/* Compact Unified Header */}
      <div className="ops-topbar">
        <div className="ops-topbar-left">
          <div className="view-heading">
            <LuActivity size={16} aria-hidden="true" />
            <span>Fleet Health</span>
            <span className="sidebar-count">{scopedHosts.length}</span>
          </div>

          <select
            className="ops-select"
            value={scope}
            onChange={(e) => {
              setScope(e.target.value);
              setSelectedSet(new Set());
            }}
            aria-label="Host scope"
          >
            <option value="all">All hosts ({hosts.length})</option>
            <option value="favorites">
              Favorites ({hosts.filter((h) => hostMeta[h.alias]?.favorite).length})
            </option>
            <option value="prod">
              Prod ({hosts.filter((h) => hostMeta[h.alias]?.env === 'prod').length})
            </option>
            <option value="staging">
              Staging ({hosts.filter((h) => hostMeta[h.alias]?.env === 'staging').length})
            </option>
            <option value="dev">
              Dev ({hosts.filter((h) => hostMeta[h.alias]?.env === 'dev').length})
            </option>
            {allTags.length > 0 && (
              <optgroup label="Groups">
                {allTags.map((t) => (
                  <option key={t.tag} value={`tag:${t.tag}`}>
                    {t.tag} ({t.count})
                  </option>
                ))}
              </optgroup>
            )}
          </select>

          <div className="ops-search-inline">
            <LuSearch size={13} aria-hidden="true" />
            <input
              type="search"
              placeholder="Filter alias, IP, group…"
              value={query}
              onChange={(e) => setQuery(e.target.value)}
            />
          </div>
        </div>

        <div className="ops-topbar-right">
          <button
            type="button"
            className={`ops-pill-toggle ${useTailscale ? 'active' : ''}`}
            onClick={() => setUseTailscale((v) => !v)}
            title="Probe & connect via app-only Tailscale"
          >
            <TailscaleIcon size={13} />
            <span>Tailscale</span>
          </button>

          <select
            className="ops-select compact"
            value={autoIntervalSec}
            onChange={(e) => setAutoIntervalSec(Number(e.target.value))}
            aria-label="Auto-refresh interval"
          >
            <option value={0}>Auto: Off</option>
            <option value={15}>15s</option>
            <option value={30}>30s</option>
            <option value={60}>60s</option>
          </select>

          <div className="ops-seg" role="group" aria-label="Layout view">
            <button
              type="button"
              className={viewMode === 'table' ? 'active' : ''}
              onClick={() => setView('table')}
              title="Table view"
            >
              <LuList size={14} />
            </button>
            <button
              type="button"
              className={viewMode === 'grid' ? 'active' : ''}
              onClick={() => setView('grid')}
              title="Cards view"
            >
              <LuLayoutGrid size={14} />
            </button>
          </div>

          <button
            type="button"
            className="hosts-tool-btn primary"
            disabled={loading || probeCount === 0}
            onClick={() => void probeScope()}
          >
            <LuRefreshCw size={13} className={loading ? 'ts-spin' : ''} />
            {loading
              ? 'Probing…'
              : selectedSet.size > 0
                ? `Probe Selected (${probeCount})`
                : `Probe (${probeCount})`}
          </button>
        </div>
      </div>

      {/* Thin Interactive Summary Ribbon */}
      <div className="ops-summary-bar">
        <div className="ops-summary-filters">
          {[
            { id: 'all', label: 'All', count: kpis.total },
            { id: 'online', label: 'Online', count: kpis.online, tone: 'ok' },
            { id: 'attention', label: 'Attention', count: kpis.attention, tone: kpis.attention > 0 ? 'warn' : '' },
            { id: 'offline', label: 'Offline', count: kpis.offline, tone: kpis.offline > 0 ? 'danger' : '' },
            { id: 'unprobed', label: 'Unprobed', count: kpis.unprobed },
          ].map((item) => (
            <button
              key={item.id}
              type="button"
              className={`ops-stat-chip ${item.tone || ''} ${statusFilter === item.id ? 'active' : ''}`}
              onClick={() => setStatusFilter(item.id)}
            >
              <span className="ops-stat-label">{item.label}</span>
              <strong>{item.count}</strong>
            </button>
          ))}
        </div>

        <div className="ops-summary-metrics">
          <span className="ops-metric-inline">
            Avg CPU <strong>{kpis.avgCpu != null ? `${kpis.avgCpu}%` : '—'}</strong>
          </span>
          <span className="ops-metric-inline">
            Avg RAM <strong>{kpis.avgRam != null ? `${kpis.avgRam}%` : '—'}</strong>
          </span>
          <span className={`ops-metric-inline ${kpis.highDisk > 0 ? 'warn' : ''}`}>
            Disk ≥80% <strong>{kpis.highDisk}</strong>
          </span>
          <span className="ops-metric-inline muted">
            {lastProbedAt ? `Updated ${formatAgo(lastProbedAt)}` : 'Click Probe to sample live metrics'}
          </span>
        </div>
      </div>

      {allTags.length > 0 && (
        <div className="ops-tag-ribbon" role="toolbar" aria-label="Filter fleet by group">
          <span className="ops-tag-ribbon-label">
            <LuFolder size={11} /> Groups
          </span>
          <button
            type="button"
            className={`dt-tag-pill size-xs clickable ${scope === 'all' ? 'active-neutral' : 'neutral'}`}
            onClick={() => {
              setScope('all');
              setSelectedSet(new Set());
            }}
          >
            All
          </button>
          {allTags.map((t) => {
            const active = scope === `tag:${t.tag}`;
            return (
              <TagPill
                key={t.tag}
                tag={t.tag}
                count={t.count}
                size="xs"
                active={active}
                onClick={() => {
                  setScope(active ? 'all' : `tag:${t.tag}`);
                  setSelectedSet(new Set());
                }}
              />
            );
          })}
        </div>
      )}

      {error && (
        <div className="form-error ops-inline-error">
          <span>{error}</span>
          <button type="button" className="icon-btn-xs" onClick={() => setError(null)}>
            <LuX size={13} />
          </button>
        </div>
      )}

      {/* Main Content + Right-Edge Inspector */}
      <div className={`ops-body ${inspectedHost ? 'has-inspector' : ''}`}>
        <div className="ops-main-scroll">
          {displayedHosts.length === 0 ? (
            <div className="ops-empty-card">
              <LuServer size={28} />
              <h3>No hosts match this view</h3>
              <p>
                {scope === 'favorites'
                  ? 'Star hosts in Hosts view or switch scope to All hosts.'
                  : 'Try clearing the filter or switching status pills above.'}
              </p>
              {statusFilter !== 'all' || scope !== 'all' || query ? (
                <button
                  type="button"
                  className="hosts-tool-btn"
                  onClick={() => {
                    setScope('all');
                    setStatusFilter('all');
                    setQuery('');
                  }}
                >
                  Show all hosts
                </button>
              ) : null}
            </div>
          ) : viewMode === 'table' ? (
            <div className="ops-table-wrap">
              <table className="ops-table fleet-ops-table">
                <thead>
                  <tr>
                    <th className="col-check">
                      <input
                        type="checkbox"
                        checked={
                          displayedHosts.length > 0 &&
                          displayedHosts.slice(0, 36).every((h) => selectedSet.has(h.sshAlias || h.alias))
                        }
                        onChange={toggleSelectAllVisible}
                        aria-label="Select visible hosts"
                      />
                    </th>
                    <th className="col-host sortable" onClick={() => toggleSort('alias')}>
                      <span>Host</span> <SortIndicator col="alias" />
                    </th>
                    <th className="col-status sortable" onClick={() => toggleSort('severity')}>
                      <span>Status</span> <SortIndicator col="severity" />
                    </th>
                    <th className="col-meter sortable" onClick={() => toggleSort('cpu')}>
                      <span>CPU</span> <SortIndicator col="cpu" />
                    </th>
                    <th className="col-meter sortable" onClick={() => toggleSort('ram')}>
                      <span>RAM</span> <SortIndicator col="ram" />
                    </th>
                    <th className="col-meter sortable" onClick={() => toggleSort('disk')}>
                      <span>Disk /</span> <SortIndicator col="disk" />
                    </th>
                    <th className="col-uptime sortable" onClick={() => toggleSort('uptime')}>
                      <span>Uptime</span> <SortIndicator col="uptime" />
                    </th>
                    <th className="col-actions">Actions</th>
                  </tr>
                </thead>
                <tbody>
                  {displayedHosts.map((host) => {
                    const key = host.sshAlias || host.alias;
                    const res = resultsByAlias[key];
                    const meta = hostMeta[host.alias] || {};
                    const isSelected = selectedHostAlias === host.alias;
                    const isProbingOne = probingAlias === key;
                    return (
                      <tr
                        key={host.alias}
                        className={`ops-row ${isSelected ? 'selected' : ''} ${
                          res ? (res.ok ? (hostSeverity(res) >= 2 ? 'tone-warn' : 'tone-ok') : 'tone-error') : ''
                        }`}
                        onClick={() => setSelectedHostAlias(host.alias)}
                      >
                        <td className="col-check" onClick={(e) => e.stopPropagation()}>
                          <input
                            type="checkbox"
                            checked={selectedSet.has(key)}
                            onChange={(e) => toggleSelectHost(key, e)}
                            aria-label={`Select ${host.alias}`}
                          />
                        </td>
                        <td className="col-host">
                          <div className="ops-host-cell">
                            <span
                              className={`ops-dot ${
                                !res ? 'idle' : res.ok ? (hostSeverity(res) >= 3 ? 'danger' : hostSeverity(res) === 2 ? 'warn' : 'ok') : 'danger'
                              }`}
                            />
                            <div className="ops-host-text">
                              <div className="ops-host-title-line">
                                <span className="ops-host-name">{host.alias}</span>
                                {meta.env ? (
                                  <span className={`env-badge env-${meta.env}`}>
                                    {meta.env.toUpperCase()}
                                  </span>
                                ) : null}
                                {getHostTags(host, hostMeta)
                                  .slice(0, 2)
                                  .map((t) => (
                                    <TagPill
                                      key={t}
                                      tag={t}
                                      size="xs"
                                      onClick={(e) => {
                                        e.stopPropagation();
                                        setScope(`tag:${t}`);
                                        setSelectedSet(new Set());
                                      }}
                                    />
                                  ))}
                              </div>
                              <div className="ops-host-sub">
                                {host.user ? `${host.user}@` : ''}
                                {host.hostName || host.alias}
                                {res?.ok && res.os ? ` · ${shortOs(res.os)}` : ''}
                              </div>
                            </div>
                          </div>
                        </td>
                        <td className="col-status">
                          {isProbingOne ? (
                            <span className="ops-status-pill idle">Probing…</span>
                          ) : !res ? (
                            <span className="ops-status-pill idle">Idle</span>
                          ) : res.ok ? (
                            <span className={`ops-status-pill ${res.latencyMs > 400 ? 'warn' : 'ok'}`}>
                              {res.latencyMs}ms
                            </span>
                          ) : (
                            <span className="ops-status-pill danger" title={res.error}>
                              Offline
                            </span>
                          )}
                        </td>
                        {res && !res.ok ? (
                          <td colSpan={inspectedHost ? 3 : 4} className="ops-err-span" title={res.error}>
                            <LuTriangleAlert size={12} />
                            <span>{res.error || 'Unreachable'}</span>
                          </td>
                        ) : (
                          <>
                            <td className="col-meter">
                              {res?.ok ? (
                                <div className="ops-bar-cell">
                                  <div className="ops-bar-top">
                                    <span className={`ops-bar-pct ${barTone(res.cpuPercent)}`}>
                                      {res.cpuPercent != null ? `${res.cpuPercent}%` : '—'}
                                    </span>
                                    <span className="ops-bar-sub">
                                      {res.load1 != null ? `L ${res.load1}` : res.cores ? `${res.cores}c` : ''}
                                    </span>
                                  </div>
                                  <div className="ops-bar-track">
                                    <div
                                      className={`ops-bar-fill ${barTone(res.cpuPercent)}`}
                                      style={{ width: `${Math.min(100, Math.max(0, res.cpuPercent || 0))}%` }}
                                    />
                                  </div>
                                </div>
                              ) : (
                                <span className="ops-dash">—</span>
                              )}
                            </td>
                            <td className="col-meter">
                              {res?.ok ? (
                                <div className="ops-bar-cell">
                                  <div className="ops-bar-top">
                                    <span className={`ops-bar-pct ${barTone(res.ramPercent)}`}>
                                      {res.ramPercent != null ? `${res.ramPercent}%` : '—'}
                                    </span>
                                    <span className="ops-bar-sub">
                                      {formatMem(res.ramUsedMb, res.ramTotalMb)}
                                    </span>
                                  </div>
                                  <div className="ops-bar-track">
                                    <div
                                      className={`ops-bar-fill ${barTone(res.ramPercent)}`}
                                      style={{ width: `${Math.min(100, Math.max(0, res.ramPercent || 0))}%` }}
                                    />
                                  </div>
                                </div>
                              ) : (
                                <span className="ops-dash">—</span>
                              )}
                            </td>
                            <td className="col-meter">
                              {res?.ok ? (
                                <div className="ops-bar-cell">
                                  <div className="ops-bar-top">
                                    <span className={`ops-bar-pct ${barTone(res.diskPercent)}`}>
                                      {res.diskPercent != null ? `${res.diskPercent}%` : '—'}
                                    </span>
                                    <span className="ops-bar-sub">
                                      {formatDisk(res.diskUsedGb, res.diskTotalGb)}
                                    </span>
                                  </div>
                                  <div className="ops-bar-track">
                                    <div
                                      className={`ops-bar-fill ${barTone(res.diskPercent)}`}
                                      style={{ width: `${Math.min(100, Math.max(0, res.diskPercent || 0))}%` }}
                                    />
                                  </div>
                                </div>
                              ) : (
                                <span className="ops-dash">—</span>
                              )}
                            </td>
                            <td className="col-uptime">
                              {res?.ok ? (
                                <div className="ops-uptime-cell">
                                  <span>{formatUptime(res.uptimeSec)}</span>
                                  {res.dockerRunning != null && res.dockerRunning > 0 ? (
                                    <span className="ops-docker-pill" title={`${res.dockerRunning} Docker containers running`}>
                                      <LuBox size={10} /> {res.dockerRunning}
                                    </span>
                                  ) : null}
                                </div>
                              ) : (
                                <span className="ops-dash">—</span>
                              )}
                            </td>
                          </>
                        )}
                        <td className="col-actions" onClick={(e) => e.stopPropagation()}>
                          <div className="ops-row-actions">
                            <button
                              type="button"
                              className="ops-icon-btn"
                              onClick={() => void probeAliases([key], { single: true })}
                              disabled={isProbingOne}
                              title="Probe this host"
                            >
                              <LuRefreshCw size={13} className={isProbingOne ? 'ts-spin' : ''} />
                            </button>
                            <button
                              type="button"
                              className="ops-icon-btn primary"
                              onClick={() => onConnectHost?.(host, { useTailscale })}
                              title="Open SSH terminal"
                            >
                              <LuTerminal size={13} />
                            </button>
                            <button
                              type="button"
                              className="ops-icon-btn ops-secondary-action"
                              onClick={() => onOpenSftpHost?.(host, { useTailscale })}
                              title="Open SFTP"
                            >
                              <LuFolderSync size={13} />
                            </button>
                            <button
                              type="button"
                              className="ops-icon-btn ops-secondary-action"
                              onClick={() => onOpenLogsForHost?.(key)}
                              title="Stream live logs"
                            >
                              <LuScrollText size={13} />
                            </button>
                            {editors.cursor || editors.vscode ? (
                              <button
                                type="button"
                                className="ops-icon-btn ops-secondary-action"
                                onClick={(e) =>
                                  void launchEditor(editors.cursor ? 'cursor' : 'vscode', host, e)
                                }
                                title={editors.cursor ? 'Open in Cursor (Remote-SSH)' : 'Open in VS Code (Remote-SSH)'}
                              >
                                <LuCode size={13} />
                              </button>
                            ) : null}
                          </div>
                        </td>
                      </tr>
                    );
                  })}
                </tbody>
              </table>
            </div>
          ) : (
            <div className="ops-bento-grid">
              {displayedHosts.map((host) => {
                const key = host.sshAlias || host.alias;
                const res = resultsByAlias[key];
                const meta = hostMeta[host.alias] || {};
                const isSelected = selectedHostAlias === host.alias;
                const isProbingOne = probingAlias === key;
                return (
                  <div
                    key={host.alias}
                    className={`ops-bento-card ${isSelected ? 'selected' : ''} ${
                      res ? (res.ok ? (hostSeverity(res) >= 2 ? 'tone-warn' : 'tone-ok') : 'tone-error') : ''
                    }`}
                    onClick={() => setSelectedHostAlias(host.alias)}
                  >
                    <div className="ops-bento-head">
                      <div className="ops-host-title-line">
                        <span
                          className={`ops-dot ${
                            !res ? 'idle' : res.ok ? (hostSeverity(res) >= 3 ? 'danger' : hostSeverity(res) === 2 ? 'warn' : 'ok') : 'danger'
                          }`}
                        />
                        <span className="ops-host-name">{host.alias}</span>
                        {meta.env ? (
                          <span className={`env-badge env-${meta.env}`}>{meta.env.toUpperCase()}</span>
                        ) : null}
                      </div>
                      <span className={`ops-status-pill ${!res ? 'idle' : res.ok ? 'ok' : 'danger'}`}>
                        {isProbingOne ? '…' : !res ? 'Idle' : res.ok ? `${res.latencyMs}ms` : 'Offline'}
                      </span>
                    </div>

                    <div className="ops-bento-sub">
                      <span>
                        {host.user ? `${host.user}@` : ''}
                        {host.hostName || host.alias}
                      </span>
                      {res?.ok ? <span>Up {formatUptime(res.uptimeSec)}</span> : null}
                    </div>

                    {res?.ok ? (
                      <div className="ops-bento-meters">
                        {[
                          { label: 'CPU', pct: res.cpuPercent, sub: res.load1 != null ? `L ${res.load1}` : '' },
                          { label: 'RAM', pct: res.ramPercent, sub: formatMem(res.ramUsedMb, res.ramTotalMb) },
                          { label: 'Disk', pct: res.diskPercent, sub: formatDisk(res.diskUsedGb, res.diskTotalGb) },
                        ].map((m) => (
                          <div key={m.label} className="ops-bento-meter">
                            <div className="ops-bar-top">
                              <span className="ops-bento-mlabel">{m.label}</span>
                              <span className={`ops-bar-pct ${barTone(m.pct)}`}>
                                {m.pct != null ? `${m.pct}%` : '—'}
                              </span>
                            </div>
                            <div className="ops-bar-track">
                              <div
                                className={`ops-bar-fill ${barTone(m.pct)}`}
                                style={{ width: `${Math.min(100, Math.max(0, m.pct || 0))}%` }}
                              />
                            </div>
                            <span className="ops-bar-sub">{m.sub || ' '}</span>
                          </div>
                        ))}
                      </div>
                    ) : res && !res.ok ? (
                      <div className="ops-bento-err">{res.error || 'Unreachable'}</div>
                    ) : (
                      <div className="ops-bento-idle">
                        <span>Not sampled yet</span>
                        <button
                          type="button"
                          className="ops-mini-probe"
                          onClick={(e) => {
                            e.stopPropagation();
                            void probeAliases([key], { single: true });
                          }}
                        >
                          <LuRefreshCw size={11} /> Sample
                        </button>
                      </div>
                    )}

                    <div className="ops-bento-foot" onClick={(e) => e.stopPropagation()}>
                      <span className="ops-bento-os">
                        {res?.ok && res.os ? shortOs(res.os) : meta.group || 'SSH Host'}
                      </span>
                      <div className="ops-row-actions">
                        <button
                          type="button"
                          className="ops-icon-btn primary"
                          onClick={() => onConnectHost?.(host, { useTailscale })}
                          title="SSH"
                        >
                          <LuTerminal size={13} />
                        </button>
                        <button
                          type="button"
                          className="ops-icon-btn"
                          onClick={() => onOpenSftpHost?.(host, { useTailscale })}
                          title="SFTP"
                        >
                          <LuFolderSync size={13} />
                        </button>
                        <button
                          type="button"
                          className="ops-icon-btn"
                          onClick={() => onOpenLogsForHost?.(key)}
                          title="Logs"
                        >
                          <LuScrollText size={13} />
                        </button>
                        {editors.cursor || editors.vscode ? (
                          <button
                            type="button"
                            className="ops-icon-btn"
                            onClick={(e) =>
                              void launchEditor(editors.cursor ? 'cursor' : 'vscode', host, e)
                            }
                            title={editors.cursor ? 'Cursor' : 'VS Code'}
                          >
                            <LuCode size={13} />
                          </button>
                        ) : null}
                      </div>
                    </div>
                  </div>
                );
              })}
            </div>
          )}
        </div>

        {/* Right-Edge Host Inspector Drawer */}
        {inspectedHost && (
          <aside className="ops-inspector" aria-label="Host telemetry details">
            <div className="ops-inspector-head">
              <div className="ops-inspector-title">
                <span
                  className={`ops-dot ${
                    !inspectedRes
                      ? 'idle'
                      : inspectedRes.ok
                        ? hostSeverity(inspectedRes) >= 3
                          ? 'danger'
                          : hostSeverity(inspectedRes) === 2
                            ? 'warn'
                            : 'ok'
                        : 'danger'
                  }`}
                />
                <div>
                  <h3>{inspectedHost.alias}</h3>
                  <p>
                    {inspectedHost.user ? `${inspectedHost.user}@` : ''}
                    {inspectedHost.hostName || inspectedHost.alias}
                    {inspectedHost.port && String(inspectedHost.port) !== '22'
                      ? `:${inspectedHost.port}`
                      : ''}
                  </p>
                </div>
              </div>
              <button
                type="button"
                className="icon-btn-xs"
                onClick={() => setSelectedHostAlias(null)}
                title="Close inspector"
              >
                <LuX size={15} />
              </button>
            </div>

            <div className="ops-inspector-actions">
              <button
                type="button"
                className="hosts-tool-btn primary"
                onClick={() => onConnectHost?.(inspectedHost, { useTailscale })}
              >
                <LuTerminal size={13} /> SSH
              </button>
              <button
                type="button"
                className="hosts-tool-btn"
                onClick={() => onOpenSftpHost?.(inspectedHost, { useTailscale })}
              >
                <LuFolderSync size={13} /> SFTP
              </button>
              <button
                type="button"
                className="hosts-tool-btn"
                onClick={() => onOpenLogsForHost?.(inspectedKey)}
              >
                <LuScrollText size={13} /> Logs
              </button>
              <button
                type="button"
                className="hosts-tool-btn"
                disabled={probingAlias === inspectedKey}
                onClick={() => void probeAliases([inspectedKey], { single: true })}
              >
                <LuRefreshCw size={13} className={probingAlias === inspectedKey ? 'ts-spin' : ''} />
                Re-probe
              </button>
            </div>

            {(editors.cursor || editors.vscode) && (
              <div className="ops-inspector-editors">
                {editors.cursor && (
                  <button
                    type="button"
                    className="ops-editor-btn"
                    onClick={() => void launchEditor('cursor', inspectedHost)}
                  >
                    <LuCode size={13} /> Open in Cursor
                  </button>
                )}
                {editors.vscode && (
                  <button
                    type="button"
                    className="ops-editor-btn"
                    onClick={() => void launchEditor('vscode', inspectedHost)}
                  >
                    <LuCode size={13} /> Open in VS Code
                  </button>
                )}
              </div>
            )}

            <div className="ops-inspector-body">
              {!inspectedRes ? (
                <div className="ops-inspector-empty">
                  <p>No live metrics sampled for this host yet.</p>
                  <button
                    type="button"
                    className="hosts-tool-btn primary"
                    onClick={() => void probeAliases([inspectedKey], { single: true })}
                  >
                    <LuRefreshCw size={13} /> Probe Now
                  </button>
                </div>
              ) : !inspectedRes.ok ? (
                <div className="ops-inspector-error-box">
                  <div className="ops-inspector-error-head">
                    <strong>Probe Failed</strong>
                    <button
                      type="button"
                      className="ops-copy-btn"
                      onClick={() => copyText('err', inspectedRes.error)}
                    >
                      {copiedKey === 'err' ? <LuCheck size={12} /> : <LuCopy size={12} />}
                      {copiedKey === 'err' ? 'Copied' : 'Copy'}
                    </button>
                  </div>
                  <code>{inspectedRes.error || 'Unreachable'}</code>
                  <div className="ops-kv-list">
                    <div className="ops-kv">
                      <span>Latency</span>
                      <strong>{inspectedRes.latencyMs}ms</strong>
                    </div>
                    <div className="ops-kv">
                      <span>Checked</span>
                      <strong>{formatAgo(inspectedRes.checkedAt)}</strong>
                    </div>
                  </div>
                </div>
              ) : (
                <>
                  <div className="ops-inspector-section">
                    <h4>Resource Utilization</h4>
                    {[
                      {
                        label: 'CPU Load',
                        pct: inspectedRes.cpuPercent,
                        detail:
                          inspectedRes.load1 != null
                            ? `${inspectedRes.load1} / ${inspectedRes.load5 ?? '—'} / ${inspectedRes.load15 ?? '—'} (${inspectedRes.cores || '?'} cores)`
                            : inspectedRes.cores
                              ? `${inspectedRes.cores} cores`
                              : '—',
                      },
                      {
                        label: 'Memory',
                        pct: inspectedRes.ramPercent,
                        detail:
                          formatMem(inspectedRes.ramUsedMb, inspectedRes.ramTotalMb) || '—',
                      },
                      {
                        label: 'Root Disk /',
                        pct: inspectedRes.diskPercent,
                        detail:
                          formatDisk(inspectedRes.diskUsedGb, inspectedRes.diskTotalGb) || '—',
                      },
                    ].map((g) => (
                      <div key={g.label} className="ops-gauge">
                        <div className="ops-gauge-head">
                          <span>{g.label}</span>
                          <strong className={`ops-bar-pct ${barTone(g.pct)}`}>
                            {g.pct != null ? `${g.pct}%` : '—'}
                          </strong>
                        </div>
                        <div className="ops-bar-track lg">
                          <div
                            className={`ops-bar-fill ${barTone(g.pct)}`}
                            style={{ width: `${Math.min(100, Math.max(0, g.pct || 0))}%` }}
                          />
                        </div>
                        <div className="ops-gauge-sub">{g.detail}</div>
                      </div>
                    ))}
                  </div>

                  <div className="ops-inspector-section">
                    <h4>System Information</h4>
                    <div className="ops-kv-list">
                      <div className="ops-kv">
                        <span>Hostname</span>
                        <strong>{inspectedRes.hostname || '—'}</strong>
                      </div>
                      <div className="ops-kv">
                        <span>OS</span>
                        <strong>{inspectedRes.os || '—'}</strong>
                      </div>
                      {inspectedRes.kernel && (
                        <div className="ops-kv">
                          <span>Kernel</span>
                          <strong>
                            {inspectedRes.kernel}
                            {inspectedRes.arch ? ` (${inspectedRes.arch})` : ''}
                          </strong>
                        </div>
                      )}
                      <div className="ops-kv">
                        <span>Uptime</span>
                        <strong>{formatUptime(inspectedRes.uptimeSec)}</strong>
                      </div>
                      <div className="ops-kv">
                        <span>SSH Latency</span>
                        <strong>{inspectedRes.latencyMs} ms</strong>
                      </div>
                      {inspectedRes.swapTotalMb > 0 && (
                        <div className="ops-kv">
                          <span>Swap</span>
                          <strong>
                            {formatMem(inspectedRes.swapUsedMb, inspectedRes.swapTotalMb)}
                          </strong>
                        </div>
                      )}
                      {inspectedRes.dockerRunning != null && (
                        <div className="ops-kv">
                          <span>Docker Running</span>
                          <strong>{inspectedRes.dockerRunning} containers</strong>
                        </div>
                      )}
                      <div className="ops-kv">
                        <span>Groups</span>
                        <div style={{ display: 'flex', alignItems: 'center', gap: 4, flexWrap: 'wrap', justifyContent: 'flex-end' }}>
                          {getHostTags(inspectedHost, hostMeta).map((t) => (
                            <TagPill key={t} tag={t} size="xs" />
                          ))}
                          {onSaveHostMeta && (
                            <button
                              type="button"
                              className="ops-copy-btn"
                              onClick={() => setTagModalAlias(inspectedHost.alias)}
                            >
                              <LuFolder size={10} /> {getHostTags(inspectedHost, hostMeta).length ? 'Edit' : 'Add'}
                            </button>
                          )}
                        </div>
                      </div>
                      <div className="ops-kv">
                        <span>Sampled</span>
                        <strong>{formatAgo(inspectedRes.checkedAt)}</strong>
                      </div>
                    </div>
                  </div>
                </>
              )}
            </div>
          </aside>
        )}
      </div>
      {tagModalAlias && (
        <TagEditorModal
          aliases={[tagModalAlias]}
          hostMeta={hostMeta}
          allTags={allTags}
          onSaveSingle={(alias, nextTags) =>
            onSaveHostMeta?.(alias, { group: '', tags: nextTags })
          }
          onClose={() => setTagModalAlias(null)}
        />
      )}
    </div>
  );
}
