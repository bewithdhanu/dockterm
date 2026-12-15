import { useCallback, useEffect, useMemo, useState } from 'react';
import {
  LuActivity,
  LuCode,
  LuFolderSync,
  LuRefreshCw,
  LuScrollText,
  LuSearch,
  LuTerminal,
} from 'react-icons/lu';
import { openInExternalEditor, useInstalledEditors } from './externalEditors.js';

function formatUptime(sec) {
  if (!Number.isFinite(sec) || sec < 0) return '—';
  const d = Math.floor(sec / 86400);
  const h = Math.floor((sec % 86400) / 3600);
  const m = Math.floor((sec % 3600) / 60);
  if (d > 0) return `${d}d ${h}h`;
  if (h > 0) return `${h}h ${m}m`;
  return `${m}m`;
}

function barTone(pct) {
  if (!Number.isFinite(pct)) return '';
  if (pct >= 85) return 'danger';
  if (pct >= 65) return 'warn';
  return 'ok';
}

export function FleetView({
  hosts = [],
  hostMeta = {},
  onConnectHost,
  onOpenSftpHost,
  onOpenLogsForHost,
}) {
  const [scope, setScope] = useState(() => {
    const hasFav = hosts.some((h) => hostMeta[h.alias]?.favorite);
    return hasFav ? 'favorites' : 'all';
  });
  const [query, setQuery] = useState('');
  const [useTailscale, setUseTailscale] = useState(false);
  const [autoIntervalSec, setAutoIntervalSec] = useState(0);
  const [loading, setLoading] = useState(false);
  const [report, setReport] = useState(null);
  const [error, setError] = useState(null);
  const editors = useInstalledEditors();

  const targetHosts = useMemo(() => {
    const q = query.trim().toLowerCase();
    return hosts
      .filter((h) => {
        const meta = hostMeta[h.alias] || {};
        if (scope === 'favorites' && !meta.favorite) return false;
        if (scope === 'prod' && meta.env !== 'prod') return false;
        if (scope === 'staging' && meta.env !== 'staging') return false;
        if (!q) return true;
        return `${h.alias} ${h.hostName || ''} ${meta.group || ''}`.toLowerCase().includes(q);
      })
      .slice(0, 24);
  }, [hosts, hostMeta, scope, query]);

  const probe = useCallback(async () => {
    const aliases = targetHosts.map((h) => h.sshAlias || h.alias);
    if (!aliases.length) {
      setReport({ total: 0, online: 0, offline: 0, results: [] });
      return;
    }
    setLoading(true);
    setError(null);
    try {
      const res = await fetch('/api/fleet/probe', {
        method: 'POST',
        headers: { 'Content-Type': 'application/json' },
        body: JSON.stringify({ aliases, useTailscale }),
      });
      const data = await res.json();
      if (!res.ok || data.ok === false) {
        throw new Error(data.error || `HTTP ${res.status}`);
      }
      setReport(data);
    } catch (err) {
      setError(err instanceof Error ? err.message : String(err));
    } finally {
      setLoading(false);
    }
  }, [targetHosts, useTailscale]);

  useEffect(() => {
    if (!autoIntervalSec) return undefined;
    const id = window.setInterval(() => {
      void probe();
    }, autoIntervalSec * 1000);
    return () => window.clearInterval(id);
  }, [autoIntervalSec, probe]);

  const resultMap = useMemo(() => {
    const m = new Map();
    for (const r of report?.results || []) {
      m.set(r.alias, r);
    }
    return m;
  }, [report]);

  const kpis = useMemo(() => {
    const list = (report?.results || []).filter((r) => r.ok);
    const avg = (vals) => {
      const valid = vals.filter((v) => Number.isFinite(v));
      return valid.length ? Math.round(valid.reduce((a, b) => a + b, 0) / valid.length) : null;
    };
    return {
      online: report?.online ?? 0,
      offline: report?.offline ?? 0,
      avgCpu: avg(list.map((r) => r.cpuPercent)),
      avgRam: avg(list.map((r) => r.ramPercent)),
      highDisk: list.filter((r) => Number.isFinite(r.diskPercent) && r.diskPercent >= 80).length,
    };
  }, [report]);

  const launchEditor = async (editor, host) => {
    try {
      await openInExternalEditor({ editor, alias: host.sshAlias || host.alias });
    } catch (err) {
      setError(err instanceof Error ? err.message : String(err));
    }
  };

  return (
    <div className="hosts-view fleet-view">
      <div className="hosts-search-row">
        <div className="hosts-search">
          <LuSearch className="hosts-search-icon" size={16} aria-hidden="true" />
          <input
            type="search"
            placeholder="Filter fleet hosts by alias, IP, or group…"
            value={query}
            onChange={(e) => setQuery(e.target.value)}
          />
        </div>
      </div>

      <div className="hosts-toolbar">
        <div className="hosts-toolbar-left">
          <div className="view-heading">
            <LuActivity size={16} aria-hidden="true" />
            <span>Fleet Health</span>
            <span className="sidebar-count">{targetHosts.length}</span>
          </div>
          <button
            type="button"
            className="hosts-tool-btn primary"
            disabled={loading || targetHosts.length === 0}
            onClick={() => void probe()}
          >
            <LuRefreshCw size={13} className={loading ? 'ts-spin' : ''} />
            {loading ? 'Probing…' : 'Probe Fleet'}
          </button>
          <select
            className="fleet-interval-select"
            value={autoIntervalSec}
            onChange={(e) => setAutoIntervalSec(Number(e.target.value))}
            aria-label="Auto-refresh interval"
          >
            <option value={0}>Auto: Off</option>
            <option value={15}>Auto: 15s</option>
            <option value={30}>Auto: 30s</option>
            <option value={60}>Auto: 60s</option>
          </select>
          <label className="check-row fleet-ts-check">
            <input
              type="checkbox"
              checked={useTailscale}
              onChange={(e) => setUseTailscale(e.target.checked)}
            />
            <span>Via Tailscale</span>
          </label>
        </div>
        <div className="hosts-toolbar-right">
          <span className="muted-hint">
            Probes up to 24 hosts concurrently via SSH ControlMaster
          </span>
        </div>
      </div>

      <div className="hosts-filter-pills" role="toolbar" aria-label="Fleet scope">
        {[
          { id: 'all', label: `All (${Math.min(hosts.length, 24)})` },
          { id: 'favorites', label: 'Favorites' },
          { id: 'prod', label: 'Prod', cls: 'env-prod' },
          { id: 'staging', label: 'Staging', cls: 'env-staging' },
        ].map((item) => (
          <button
            key={item.id}
            type="button"
            className={`filter-pill ${item.cls || ''} ${scope === item.id ? 'active' : ''}`}
            onClick={() => setScope(item.id)}
          >
            {item.label}
          </button>
        ))}
      </div>

      {report && (
        <div className="fleet-kpi-strip">
          <div className="fleet-kpi ok">
            <span>Online</span>
            <strong>{kpis.online}</strong>
          </div>
          <div className={`fleet-kpi ${kpis.offline > 0 ? 'danger' : ''}`}>
            <span>Offline</span>
            <strong>{kpis.offline}</strong>
          </div>
          <div className="fleet-kpi">
            <span>Avg CPU</span>
            <strong>{kpis.avgCpu != null ? `${kpis.avgCpu}%` : '—'}</strong>
          </div>
          <div className="fleet-kpi">
            <span>Avg RAM</span>
            <strong>{kpis.avgRam != null ? `${kpis.avgRam}%` : '—'}</strong>
          </div>
          <div className={`fleet-kpi ${kpis.highDisk > 0 ? 'warn' : ''}`}>
            <span>Disk ≥ 80%</span>
            <strong>{kpis.highDisk}</strong>
          </div>
        </div>
      )}

      {error && (
        <div className="form-error" style={{ margin: '0 24px 12px' }}>
          {error}
        </div>
      )}

      <div className="tunnels-grid-wrap">
        {targetHosts.length === 0 ? (
          <div className="hosts-empty">
            No hosts in this scope. Switch to <strong>All</strong> or pin hosts as Favorites.
          </div>
        ) : (
          <div className="fleet-grid">
            {targetHosts.map((host) => {
              const key = host.sshAlias || host.alias;
              const res = resultMap.get(key);
              const meta = hostMeta[host.alias] || {};
              return (
                <div
                  key={host.alias}
                  className={`tunnel-card fleet-card ${
                    res ? (res.ok ? 'online' : 'error') : ''
                  }`}
                >
                  <div className="tunnel-card-head">
                    <div className="tunnel-card-title-wrap">
                      <span
                        className={`tunnel-dot ${
                          !res ? 'stopped' : res.ok ? 'active' : 'error'
                        }`}
                      />
                      <span className="tunnel-card-name">{host.alias}</span>
                      {meta.env ? (
                        <span className={`env-badge env-${meta.env}`}>
                          {meta.env.toUpperCase()}
                        </span>
                      ) : null}
                    </div>
                    <span className="fleet-latency">
                      {res ? (res.ok ? `${res.latencyMs}ms` : 'Offline') : 'Not probed'}
                    </span>
                  </div>

                  {res?.ok ? (
                    <>
                      <div className="fleet-submeta">
                        <span>{res.os || host.hostName || 'SSH'}</span>
                        <span>Up {formatUptime(res.uptimeSec)}</span>
                      </div>
                      <div className="fleet-meters">
                        {[
                          { label: 'CPU', pct: res.cpuPercent, extra: res.load1 != null ? `load ${res.load1}` : '' },
                          {
                            label: 'RAM',
                            pct: res.ramPercent,
                            extra: res.ramTotalMb ? `${res.ramUsedMb}/${res.ramTotalMb}M` : '',
                          },
                          { label: 'Disk /', pct: res.diskPercent, extra: res.dockerRunning != null ? `${res.dockerRunning} ctr` : '' },
                        ].map((m) => (
                          <div key={m.label} className="fleet-meter-row">
                            <span className="fleet-meter-label">{m.label}</span>
                            <div className="fleet-meter-track">
                              <div
                                className={`fleet-meter-fill ${barTone(m.pct)}`}
                                style={{ width: `${Math.min(100, Math.max(0, m.pct || 0))}%` }}
                              />
                            </div>
                            <span className="fleet-meter-val">
                              {m.pct != null ? `${m.pct}%` : '—'}
                              {m.extra ? ` · ${m.extra}` : ''}
                            </span>
                          </div>
                        ))}
                      </div>
                    </>
                  ) : res && !res.ok ? (
                    <div className="tunnel-error-text">{res.error || 'Unreachable'}</div>
                  ) : (
                    <div className="fleet-idle-hint">
                      Click <strong>Probe Fleet</strong> to collect live CPU, RAM, Disk &amp; Uptime metrics.
                    </div>
                  )}

                  <div className="tunnel-card-foot">
                    <div className="tunnel-card-meta">
                      {host.user ? `${host.user}@` : ''}
                      {host.hostName || host.alias}
                    </div>
                    <div className="tunnel-card-actions">
                      <button
                        type="button"
                        className="btn-icon-text primary"
                        onClick={() => onConnectHost?.(host, { useTailscale })}
                        title="Open SSH terminal"
                      >
                        <LuTerminal size={12} /> SSH
                      </button>
                      <button
                        type="button"
                        className="btn-icon-text"
                        onClick={() => onOpenSftpHost?.(host, { useTailscale })}
                        title="Open SFTP"
                      >
                        <LuFolderSync size={12} /> SFTP
                      </button>
                      <button
                        type="button"
                        className="btn-icon-text"
                        onClick={() => onOpenLogsForHost?.(host.sshAlias || host.alias)}
                        title="Stream live logs"
                      >
                        <LuScrollText size={12} /> Logs
                      </button>
                      {editors.cursor ? (
                        <button
                          type="button"
                          className="btn-icon-text"
                          onClick={() => void launchEditor('cursor', host)}
                          title="Open host in Cursor (Remote-SSH)"
                        >
                          <LuCode size={12} /> Cursor
                        </button>
                      ) : editors.vscode ? (
                        <button
                          type="button"
                          className="btn-icon-text"
                          onClick={() => void launchEditor('vscode', host)}
                          title="Open host in VS Code (Remote-SSH)"
                        >
                          <LuCode size={12} /> Code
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
    </div>
  );
}
