import { Fragment, useCallback, useEffect, useMemo, useState } from 'react';
import {
  LuBox,
  LuCheck,
  LuCopy,
  LuExternalLink,
  LuFolderOpen,
  LuLayers,
  LuPlay,
  LuRefreshCw,
  LuRotateCw,
  LuScrollText,
  LuSearch,
  LuServer,
  LuSquare,
  LuTerminal,
  LuX,
} from 'react-icons/lu';
import { TailscaleIcon } from './TailscaleIcon.jsx';

function openExternalUrl(url) {
  const target = String(url || '').trim();
  if (!target) return;
  const api = typeof window !== 'undefined' ? window.dockterm : null;
  if (api?.openExternal) {
    void api.openExternal(target);
    return;
  }
  window.open(target, '_blank', 'noopener,noreferrer');
}

function formatAge(iso) {
  if (!iso) return '—';
  const t = Date.parse(iso);
  if (!Number.isFinite(t)) return iso;
  const sec = Math.max(0, Math.floor((Date.now() - t) / 1000));
  if (sec < 60) return `${sec}s`;
  const min = Math.floor(sec / 60);
  if (min < 60) return `${min}m`;
  const hr = Math.floor(min / 60);
  if (hr < 48) return `${hr}h`;
  return `${Math.floor(hr / 24)}d`;
}

export function ContainersView({
  hosts = [],
  hostMeta = {},
  onAttachContainer,
  onOpenContainerFiles,
}) {
  const [hostAlias, setHostAlias] = useState(''); // '' = local machine
  const [useTailscale, setUseTailscale] = useState(false);
  const [includeStopped, setIncludeStopped] = useState(false);
  const [kubeContext, setKubeContext] = useState('');
  const [namespaceFilter, setNamespaceFilter] = useState('all');
  const [tab, setTab] = useState('docker'); // 'docker' | 'k8s'
  const [query, setQuery] = useState('');
  const [data, setData] = useState(null);
  const [loading, setLoading] = useState(true);
  const [error, setError] = useState(null);
  const [busyAction, setBusyAction] = useState(null); // `${id}:${action}`

  // Right-edge inspector state
  const [inspected, setInspected] = useState(null); // { kind: 'docker'|'kubectl', item }
  const [selectedPodContainer, setSelectedPodContainer] = useState('');
  const [previewLogs, setPreviewLogs] = useState('');
  const [logsLoading, setLogsLoading] = useState(false);
  const [logsError, setLogsError] = useState(null);
  const [copiedKey, setCopiedKey] = useState(null);

  const load = useCallback(async () => {
    setLoading(true);
    setError(null);
    try {
      const qs = new URLSearchParams();
      if (includeStopped) qs.set('includeStopped', '1');
      if (hostAlias) qs.set('hostAlias', hostAlias);
      if (hostAlias && useTailscale) qs.set('useTailscale', '1');
      if (!hostAlias && kubeContext) qs.set('kubeContext', kubeContext);
      const res = await fetch(`/api/containers?${qs.toString()}`);
      const json = await res.json();
      if (!res.ok || json.ok === false) {
        throw new Error(json.error || `HTTP ${res.status}`);
      }
      setData(json);
    } catch (err) {
      setError(err instanceof Error ? err.message : String(err));
    } finally {
      setLoading(false);
    }
  }, [includeStopped, hostAlias, useTailscale, kubeContext]);

  useEffect(() => {
    void load();
  }, [load]);

  // Keep inspected item synced after refresh
  useEffect(() => {
    if (!inspected || !data) return;
    if (inspected.kind === 'docker') {
      const updated = (data.docker?.containers || []).find(
        (c) => c.id === inspected.item.id || c.name === inspected.item.name
      );
      if (updated) setInspected({ kind: 'docker', item: updated });
    } else if (inspected.kind === 'kubectl') {
      const updated = (data.kubernetes?.pods || []).find(
        (p) => p.namespace === inspected.item.namespace && p.name === inspected.item.name
      );
      if (updated) setInspected({ kind: 'kubectl', item: updated });
    }
    // eslint-disable-next-line react-hooks/exhaustive-deps
  }, [data]);

  const loadPreviewLogs = useCallback(
    async (targetInspected, containerOverride) => {
      if (!targetInspected) return;
      setLogsLoading(true);
      setLogsError(null);
      try {
        const body =
          targetInspected.kind === 'kubectl'
            ? {
                kind: 'kubectl',
                namespace: targetInspected.item.namespace,
                pod: targetInspected.item.name,
                container:
                  containerOverride ??
                  selectedPodContainer ??
                  targetInspected.item.containers?.[0] ??
                  '',
                context: kubeContext || data?.kubernetes?.context || '',
                tail: 120,
              }
            : {
                kind: 'docker',
                target: targetInspected.item.id || targetInspected.item.name,
                hostAlias,
                useTailscale,
                tail: 120,
              };
        const res = await fetch('/api/containers/logs', {
          method: 'POST',
          headers: { 'Content-Type': 'application/json' },
          body: JSON.stringify(body),
        });
        const json = await res.json();
        if (!res.ok || json.ok === false) {
          throw new Error(json.error || `HTTP ${res.status}`);
        }
        setPreviewLogs(json.logs || '');
      } catch (err) {
        setLogsError(err instanceof Error ? err.message : String(err));
        setPreviewLogs('');
      } finally {
        setLogsLoading(false);
      }
    },
    [selectedPodContainer, kubeContext, data?.kubernetes?.context, hostAlias, useTailscale]
  );

  const openInspector = (kind, item) => {
    const next = { kind, item };
    const defaultCtr = kind === 'kubectl' ? item.containers?.[0] || '' : '';
    setInspected(next);
    setSelectedPodContainer(defaultCtr);
    setPreviewLogs('');
    void loadPreviewLogs(next, defaultCtr);
  };

  const runAction = async (action, container, e) => {
    e?.stopPropagation();
    const key = `${container.id}:${action}`;
    setBusyAction(key);
    setError(null);
    try {
      const res = await fetch('/api/containers/action', {
        method: 'POST',
        headers: { 'Content-Type': 'application/json' },
        body: JSON.stringify({
          action,
          target: container.id || container.name,
          hostAlias,
          useTailscale,
        }),
      });
      const json = await res.json();
      if (!res.ok || json.ok === false) {
        throw new Error(json.error || `HTTP ${res.status}`);
      }
      await load();
    } catch (err) {
      setError(err instanceof Error ? err.message : String(err));
    } finally {
      setBusyAction(null);
    }
  };

  const copyText = (key, text, e) => {
    e?.stopPropagation();
    navigator.clipboard?.writeText(String(text || '')).catch(() => {});
    setCopiedKey(key);
    setTimeout(() => setCopiedKey((c) => (c === key ? null : c)), 1400);
  };

  const dockerContainers = useMemo(() => {
    const q = query.trim().toLowerCase();
    return (data?.docker?.containers || []).filter((c) => {
      if (!q) return true;
      return `${c.name} ${c.image} ${c.id} ${c.ports} ${c.composeProject || ''} ${c.status}`
        .toLowerCase()
        .includes(q);
    });
  }, [data, query]);

  const dockerGroups = useMemo(() => {
    const map = new Map();
    for (const c of dockerContainers) {
      const group = c.composeProject ? `Compose · ${c.composeProject}` : 'Standalone Containers';
      if (!map.has(group)) map.set(group, []);
      map.get(group).push(c);
    }
    return [...map.entries()].sort((a, b) => {
      if (a[0] === 'Standalone Containers') return 1;
      if (b[0] === 'Standalone Containers') return -1;
      return a[0].localeCompare(b[0]);
    });
  }, [dockerContainers]);

  const kubeNamespaces = useMemo(() => {
    const set = new Set();
    for (const p of data?.kubernetes?.pods || []) {
      if (p.namespace) set.add(p.namespace);
    }
    return [...set].sort((a, b) => a.localeCompare(b));
  }, [data]);

  const podList = useMemo(() => {
    const q = query.trim().toLowerCase();
    return (data?.kubernetes?.pods || []).filter((p) => {
      if (namespaceFilter !== 'all' && p.namespace !== namespaceFilter) return false;
      if (!q) return true;
      return `${p.namespace} ${p.name} ${p.node || ''} ${(p.containers || []).join(' ')}`
        .toLowerCase()
        .includes(q);
    });
  }, [data, query, namespaceFilter]);

  const podGroups = useMemo(() => {
    const map = new Map();
    for (const p of podList) {
      const ns = p.namespace || 'default';
      if (!map.has(ns)) map.set(ns, []);
      map.get(ns).push(p);
    }
    return [...map.entries()].sort((a, b) => a[0].localeCompare(b[0]));
  }, [podList]);

  const sortedHosts = useMemo(() => {
    return [...hosts].sort((a, b) => {
      const fa = hostMeta[a.alias]?.favorite ? 0 : 1;
      const fb = hostMeta[b.alias]?.favorite ? 0 : 1;
      if (fa !== fb) return fa - fb;
      return a.alias.localeCompare(b.alias);
    });
  }, [hosts, hostMeta]);

  const dockerRunningCount = (data?.docker?.containers || []).filter((c) => c.running).length;
  const dockerStoppedCount = (data?.docker?.containers || []).length - dockerRunningCount;
  const k8sRunningCount = (data?.kubernetes?.pods || []).filter((p) => p.running).length;

  return (
    <div className="ops-view containers-ops-view">
      {/* Compact Unified Top Bar */}
      <div className="ops-topbar">
        <div className="ops-topbar-left">
          <div className="view-heading">
            <LuBox size={16} aria-hidden="true" />
            <span>Containers</span>
          </div>

          <select
            className="ops-select"
            value={hostAlias}
            onChange={(e) => {
              const next = e.target.value;
              setHostAlias(next);
              setInspected(null);
              if (next) setTab('docker');
            }}
            aria-label="Container host target"
          >
            <option value="">Local Machine</option>
            {sortedHosts.length > 0 && (
              <optgroup label="Remote SSH Hosts (Docker)">
                {sortedHosts.map((h) => (
                  <option key={h.alias} value={h.sshAlias || h.alias}>
                    {h.alias}
                    {h.hostName ? ` (${h.hostName})` : ''}
                  </option>
                ))}
              </optgroup>
            )}
          </select>

          {hostAlias && (
            <button
              type="button"
              className={`ops-pill-toggle ${useTailscale ? 'active' : ''}`}
              onClick={() => setUseTailscale((v) => !v)}
              title="Query & attach via app-only Tailscale"
            >
              <TailscaleIcon size={13} />
              <span>Tailscale</span>
            </button>
          )}

          <div className="ops-seg text-seg" role="tablist">
            <button
              type="button"
              role="tab"
              aria-selected={tab === 'docker'}
              className={tab === 'docker' ? 'active' : ''}
              onClick={() => {
                setTab('docker');
                setInspected(null);
              }}
            >
              Docker ({data?.docker?.containers?.length ?? 0})
            </button>
            <button
              type="button"
              role="tab"
              aria-selected={tab === 'k8s'}
              disabled={Boolean(hostAlias)}
              className={tab === 'k8s' ? 'active' : ''}
              onClick={() => {
                setTab('k8s');
                setInspected(null);
              }}
              title={hostAlias ? 'Switch target to Local Machine for Kubernetes pods' : 'Kubernetes Pods'}
            >
              Kubernetes ({data?.kubernetes?.pods?.length ?? 0})
            </button>
          </div>

          <div className="ops-search-inline">
            <LuSearch size={13} aria-hidden="true" />
            <input
              type="search"
              placeholder={
                tab === 'docker'
                  ? 'Filter name, image, port, compose…'
                  : 'Filter pod, namespace, container…'
              }
              value={query}
              onChange={(e) => setQuery(e.target.value)}
            />
          </div>
        </div>

        <div className="ops-topbar-right">
          {tab === 'docker' ? (
            <button
              type="button"
              className={`ops-pill-toggle ${includeStopped ? 'active' : ''}`}
              onClick={() => setIncludeStopped((v) => !v)}
              title="Include exited / stopped containers (docker ps -a)"
            >
              <span>Show stopped</span>
            </button>
          ) : (
            <>
              {(data?.kubernetes?.contexts?.length || 0) > 1 && (
                <select
                  className="ops-select compact"
                  value={kubeContext || data?.kubernetes?.context || ''}
                  onChange={(e) => {
                    setKubeContext(e.target.value);
                    setNamespaceFilter('all');
                  }}
                  aria-label="Kubernetes context"
                >
                  {data.kubernetes.contexts.map((ctx) => (
                    <option key={ctx} value={ctx}>
                      {ctx}
                    </option>
                  ))}
                </select>
              )}
              {kubeNamespaces.length > 0 && (
                <select
                  className="ops-select compact"
                  value={namespaceFilter}
                  onChange={(e) => setNamespaceFilter(e.target.value)}
                  aria-label="Kubernetes namespace"
                >
                  <option value="all">All namespaces ({kubeNamespaces.length})</option>
                  {kubeNamespaces.map((ns) => (
                    <option key={ns} value={ns}>
                      {ns}
                    </option>
                  ))}
                </select>
              )}
            </>
          )}

          <button type="button" className="hosts-tool-btn" onClick={() => void load()}>
            <LuRefreshCw size={13} className={loading ? 'ts-spin' : ''} /> Refresh
          </button>
        </div>
      </div>

      {/* Runtime Status Ribbon */}
      <div className="ops-summary-bar">
        <div className="ops-summary-filters">
          {tab === 'docker' ? (
            <>
              <span className={`ops-status-pill ${data?.docker?.available ? 'ok' : 'idle'}`}>
                {hostAlias
                  ? `SSH Docker · ${hostAlias}`
                  : data?.docker?.available
                    ? 'Local Docker Active'
                    : 'Docker Offline'}
              </span>
              <span className="ops-metric-inline">
                Running <strong>{dockerRunningCount}</strong>
              </span>
              {includeStopped && (
                <span className="ops-metric-inline">
                  Stopped <strong>{dockerStoppedCount}</strong>
                </span>
              )}
              <span className="ops-metric-inline">
                Stacks <strong>{dockerGroups.length}</strong>
              </span>
            </>
          ) : (
            <>
              <span className={`ops-status-pill ${data?.kubernetes?.available ? 'ok' : 'idle'}`}>
                {data?.kubernetes?.context
                  ? `Context · ${data.kubernetes.context}`
                  : data?.kubernetes?.available
                    ? 'kubectl Connected'
                    : 'No K8s Context'}
              </span>
              <span className="ops-metric-inline">
                Running <strong>{k8sRunningCount}</strong>
              </span>
              <span className="ops-metric-inline">
                Namespaces <strong>{kubeNamespaces.length}</strong>
              </span>
            </>
          )}
        </div>
        <div className="ops-summary-metrics">
          <span className="ops-metric-inline muted">
            Click any row to inspect details &amp; live logs preview
          </span>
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

      {/* Main Content + Right-Edge Inspector */}
      <div className={`ops-body ${inspected ? 'has-inspector' : ''}`}>
        <div className="ops-main-scroll">
          {loading ? (
            <div className="ops-empty-card">
              <LuRefreshCw size={24} className="ts-spin" />
              <h3>
                {hostAlias
                  ? `Querying Docker on ${hostAlias}…`
                  : 'Scanning local Docker daemon & kubectl context…'}
              </h3>
            </div>
          ) : tab === 'docker' ? (
            !data?.docker?.available ? (
              <div className="ops-empty-card">
                <LuBox size={28} />
                <h3>Docker is unavailable</h3>
                <p>{data?.docker?.note || 'Start Docker Desktop / OrbStack / Colima or select a remote SSH host above.'}</p>
                <button type="button" className="hosts-tool-btn" onClick={() => void load()}>
                  <LuRefreshCw size={13} /> Retry
                </button>
              </div>
            ) : dockerGroups.length === 0 ? (
              <div className="ops-empty-card">
                <LuBox size={28} />
                <h3>No matching Docker containers</h3>
                <p>
                  {includeStopped
                    ? 'No containers match your filter.'
                    : 'No running containers found. Toggle "Show stopped" to inspect exited containers.'}
                </p>
                {!includeStopped && (
                  <button
                    type="button"
                    className="hosts-tool-btn"
                    onClick={() => setIncludeStopped(true)}
                  >
                    Show stopped containers
                  </button>
                )}
              </div>
            ) : (
              <div className="ops-table-wrap">
                <table className="ops-table containers-table">
                  <thead>
                    <tr>
                      <th className="col-ctr-name">Container / Image</th>
                      <th className="col-ctr-status">Status</th>
                      <th className="col-ctr-ports">Ports</th>
                      <th className="col-actions">Actions</th>
                    </tr>
                  </thead>
                  <tbody>
                    {dockerGroups.map(([groupName, items]) => (
                      <Fragment key={`grp-${groupName}`}>
                        <tr className="ops-group-row">
                          <td colSpan={4}>
                            <div className="ops-group-header">
                              <LuLayers size={12} />
                              <span>{groupName}</span>
                              <span className="ops-group-count">{items.length}</span>
                            </div>
                          </td>
                        </tr>
                        {items.map((c) => {
                          const isSelected =
                            inspected?.kind === 'docker' && inspected.item.id === c.id;
                          return (
                            <tr
                              key={c.id || c.name}
                              className={`ops-row ${isSelected ? 'selected' : ''} ${
                                c.running ? 'tone-ok' : ''
                              }`}
                              onClick={() => openInspector('docker', c)}
                            >
                              <td className="col-ctr-name">
                                <div className="ops-host-cell">
                                  <span className={`ops-dot ${c.running ? 'ok' : 'idle'}`} />
                                  <div className="ops-host-text">
                                    <div className="ops-host-title-line">
                                      <span className="ops-host-name" title={c.name}>
                                        {c.name}
                                      </span>
                                      <span className="ops-id-chip">{c.id.slice(0, 12)}</span>
                                    </div>
                                    <div className="ops-host-sub mono" title={c.image}>
                                      {c.image}
                                    </div>
                                  </div>
                                </div>
                              </td>
                              <td className="col-ctr-status">
                                <div className="ops-status-stack">
                                  <span className={`ops-status-pill ${c.running ? 'ok' : 'idle'}`}>
                                    {c.running ? 'Running' : c.state || 'Stopped'}
                                  </span>
                                  <div className="ops-host-sub" title={c.status}>
                                    {c.status}
                                  </div>
                                </div>
                              </td>
                              <td className="col-ctr-ports" onClick={(e) => e.stopPropagation()}>
                                {c.portMappings?.length ? (
                                  <div className="ctr-ports-list">
                                    {c.portMappings.slice(0, 4).map((pm) =>
                                      pm.url && pm.webLikely ? (
                                        <button
                                          key={pm.label}
                                          type="button"
                                          className="ctr-port-pill clickable"
                                          onClick={() => openExternalUrl(pm.url)}
                                          title={`Open ${pm.url}`}
                                        >
                                          <span>{pm.label}</span>
                                          <LuExternalLink size={10} />
                                        </button>
                                      ) : (
                                        <button
                                          key={pm.label}
                                          type="button"
                                          className="ctr-port-pill"
                                          onClick={(e) =>
                                            copyText(`${c.id}-${pm.hostPort}`, `localhost:${pm.hostPort}`, e)
                                          }
                                          title={`Copy localhost:${pm.hostPort}`}
                                        >
                                          {copiedKey === `${c.id}-${pm.hostPort}` ? (
                                            <LuCheck size={10} />
                                          ) : null}
                                          <span>{pm.label}</span>
                                        </button>
                                      )
                                    )}
                                    {c.portMappings.length > 4 && (
                                      <span className="ops-bar-sub">+{c.portMappings.length - 4}</span>
                                    )}
                                  </div>
                                ) : (
                                  <span className="ops-dash">—</span>
                                )}
                              </td>
                              <td className="col-actions" onClick={(e) => e.stopPropagation()}>
                                <div className="ops-row-actions">
                                  {c.running ? (
                                    <>
                                      <button
                                        type="button"
                                        className="ops-icon-btn primary"
                                        onClick={() =>
                                          onAttachContainer?.({
                                            kind: 'docker',
                                            mode: 'shell',
                                            target: c.id || c.name,
                                            name: c.name,
                                            hostAlias,
                                            useTailscale,
                                          })
                                        }
                                        title="Open interactive shell (docker exec)"
                                      >
                                        <LuTerminal size={13} />
                                      </button>
                                      <button
                                        type="button"
                                        className="ops-icon-btn"
                                        onClick={() =>
                                          onOpenContainerFiles?.({
                                            dockerTarget: c.id || c.name,
                                            dockerName: c.name,
                                            hostAlias,
                                            useTailscale,
                                          })
                                        }
                                        title="Browse container files (FTP / dual-pane)"
                                      >
                                        <LuFolderOpen size={13} />
                                      </button>
                                      <button
                                        type="button"
                                        className="ops-icon-btn"
                                        onClick={() =>
                                          onAttachContainer?.({
                                            kind: 'docker',
                                            mode: 'logs',
                                            target: c.id || c.name,
                                            name: c.name,
                                            hostAlias,
                                            useTailscale,
                                          })
                                        }
                                        title="Follow live logs in terminal tab"
                                      >
                                        <LuScrollText size={13} />
                                      </button>
                                      <button
                                        type="button"
                                        className="ops-icon-btn"
                                        disabled={busyAction === `${c.id}:restart`}
                                        onClick={(e) => void runAction('restart', c, e)}
                                        title="Restart container"
                                      >
                                        <LuRotateCw
                                          size={13}
                                          className={busyAction === `${c.id}:restart` ? 'ts-spin' : ''}
                                        />
                                      </button>
                                      <button
                                        type="button"
                                        className="ops-icon-btn danger"
                                        disabled={busyAction === `${c.id}:stop`}
                                        onClick={(e) => void runAction('stop', c, e)}
                                        title="Stop container"
                                      >
                                        <LuSquare size={12} />
                                      </button>
                                    </>
                                  ) : (
                                    <button
                                      type="button"
                                      className="ops-icon-btn primary"
                                      disabled={busyAction === `${c.id}:start`}
                                      onClick={(e) => void runAction('start', c, e)}
                                      title="Start container"
                                    >
                                      <LuPlay size={13} />
                                    </button>
                                  )}
                                </div>
                              </td>
                            </tr>
                          );
                        })}
                      </Fragment>
                    ))}
                  </tbody>
                </table>
              </div>
            )
          ) : !data?.kubernetes?.available ? (
            <div className="ops-empty-card">
              <LuServer size={28} />
              <h3>No reachable Kubernetes cluster</h3>
              <p>{data?.kubernetes?.note || 'Configure a kubeconfig context and click Refresh.'}</p>
            </div>
          ) : podGroups.length === 0 ? (
            <div className="ops-empty-card">
              <LuServer size={28} />
              <h3>No matching Kubernetes pods</h3>
              <p>Try switching namespace or clearing the filter.</p>
            </div>
          ) : (
            <div className="ops-table-wrap">
              <table className="ops-table containers-table">
                <thead>
                  <tr>
                    <th className="col-ctr-name">Pod / Node</th>
                    <th className="col-ctr-status">Ready / Phase</th>
                    <th className="col-ctr-ports">Containers</th>
                    <th className="col-actions">Actions</th>
                  </tr>
                </thead>
                <tbody>
                  {podGroups.map(([ns, pods]) => (
                    <Fragment key={`ns-${ns}`}>
                      <tr className="ops-group-row">
                        <td colSpan={4}>
                          <div className="ops-group-header">
                            <LuLayers size={12} />
                            <span>Namespace · {ns}</span>
                            <span className="ops-group-count">{pods.length}</span>
                          </div>
                        </td>
                      </tr>
                      {pods.map((p) => {
                        const isSelected =
                          inspected?.kind === 'kubectl' &&
                          inspected.item.namespace === p.namespace &&
                          inspected.item.name === p.name;
                        return (
                          <tr
                            key={`${p.namespace}/${p.name}`}
                            className={`ops-row ${isSelected ? 'selected' : ''} ${
                              p.running ? 'tone-ok' : 'tone-warn'
                            }`}
                            onClick={() => openInspector('kubectl', p)}
                          >
                            <td className="col-ctr-name">
                              <div className="ops-host-cell">
                                <span className={`ops-dot ${p.running ? 'ok' : 'warn'}`} />
                                <div className="ops-host-text">
                                  <div className="ops-host-title-line">
                                    <span className="ops-host-name" title={p.name}>
                                      {p.name}
                                    </span>
                                  </div>
                                  <div className="ops-host-sub mono">
                                    {p.node || 'unscheduled'}
                                    {p.podIP ? ` · ${p.podIP}` : ''}
                                    {p.createdAt ? ` · Age ${formatAge(p.createdAt)}` : ''}
                                  </div>
                                </div>
                              </div>
                            </td>
                            <td className="col-ctr-status">
                              <div className="ops-status-stack">
                                <span className={`ops-status-pill ${p.running ? 'ok' : 'warn'}`}>
                                  {p.phase} · {p.ready}
                                </span>
                                {p.restarts > 0 ? (
                                  <div className="ops-host-sub warn-text">
                                    {p.restarts} restart{p.restarts === 1 ? '' : 's'}
                                  </div>
                                ) : null}
                              </div>
                            </td>
                            <td className="col-ctr-ports">
                              <div className="ctr-ports-list">
                                {(p.containers || []).map((cn) => (
                                  <span key={cn} className="ctr-port-pill">
                                    {cn}
                                  </span>
                                ))}
                              </div>
                            </td>
                            <td className="col-actions" onClick={(e) => e.stopPropagation()}>
                              <div className="ops-row-actions">
                                <button
                                  type="button"
                                  className="ops-icon-btn primary"
                                  onClick={() =>
                                    onAttachContainer?.({
                                      kind: 'kubectl',
                                      mode: 'shell',
                                      namespace: p.namespace,
                                      pod: p.name,
                                      container: p.containers?.[0] || '',
                                      context: kubeContext || data?.kubernetes?.context || '',
                                    })
                                  }
                                  title="Exec interactive shell"
                                >
                                  <LuTerminal size={13} />
                                </button>
                                <button
                                  type="button"
                                  className="ops-icon-btn"
                                  onClick={() =>
                                    onAttachContainer?.({
                                      kind: 'kubectl',
                                      mode: 'logs',
                                      namespace: p.namespace,
                                      pod: p.name,
                                      container: p.containers?.[0] || '',
                                      context: kubeContext || data?.kubernetes?.context || '',
                                    })
                                  }
                                  title="Follow pod logs in terminal tab"
                                >
                                  <LuScrollText size={13} />
                                </button>
                              </div>
                            </td>
                          </tr>
                        );
                      })}
                    </Fragment>
                  ))}
                </tbody>
              </table>
            </div>
          )}
        </div>

        {/* Right-Edge Container / Pod Inspector Drawer */}
        {inspected && (
          <aside className="ops-inspector ctr-inspector" aria-label="Container inspector">
            <div className="ops-inspector-head">
              <div className="ops-inspector-title">
                <span className={`ops-dot ${inspected.item.running ? 'ok' : 'idle'}`} />
                <div>
                  <h3>{inspected.item.name}</h3>
                  <p>
                    {inspected.kind === 'kubectl'
                      ? `${inspected.item.namespace} · ${inspected.item.phase} (${inspected.item.ready})`
                      : inspected.item.image}
                  </p>
                </div>
              </div>
              <button
                type="button"
                className="icon-btn-xs"
                onClick={() => setInspected(null)}
                title="Close inspector"
              >
                <LuX size={15} />
              </button>
            </div>

            {inspected.kind === 'kubectl' && (inspected.item.containers?.length || 0) > 1 && (
              <div className="ctr-pod-picker">
                <label htmlFor="pod-ctr-select">Container</label>
                <select
                  id="pod-ctr-select"
                  className="ops-select"
                  value={selectedPodContainer}
                  onChange={(e) => {
                    const nextCtr = e.target.value;
                    setSelectedPodContainer(nextCtr);
                    void loadPreviewLogs(inspected, nextCtr);
                  }}
                >
                  {inspected.item.containers.map((cn) => (
                    <option key={cn} value={cn}>
                      {cn}
                    </option>
                  ))}
                </select>
              </div>
            )}

            <div className="ops-inspector-actions">
              {inspected.kind === 'docker' ? (
                <>
                  {inspected.item.running ? (
                    <>
                      <button
                        type="button"
                        className="hosts-tool-btn primary"
                        onClick={() =>
                          onAttachContainer?.({
                            kind: 'docker',
                            mode: 'shell',
                            target: inspected.item.id || inspected.item.name,
                            name: inspected.item.name,
                            hostAlias,
                            useTailscale,
                          })
                        }
                      >
                        <LuTerminal size={13} /> Shell
                      </button>
                      <button
                        type="button"
                        className="hosts-tool-btn"
                        onClick={() =>
                          onOpenContainerFiles?.({
                            dockerTarget: inspected.item.id || inspected.item.name,
                            dockerName: inspected.item.name,
                            hostAlias,
                            useTailscale,
                          })
                        }
                      >
                        <LuFolderOpen size={13} /> Browse Files
                      </button>
                      <button
                        type="button"
                        className="hosts-tool-btn"
                        onClick={() =>
                          onAttachContainer?.({
                            kind: 'docker',
                            mode: 'logs',
                            target: inspected.item.id || inspected.item.name,
                            name: inspected.item.name,
                            hostAlias,
                            useTailscale,
                          })
                        }
                      >
                        <LuScrollText size={13} /> Follow Logs
                      </button>
                      <button
                        type="button"
                        className="hosts-tool-btn"
                        disabled={busyAction === `${inspected.item.id}:restart`}
                        onClick={() => void runAction('restart', inspected.item)}
                      >
                        <LuRotateCw size={13} /> Restart
                      </button>
                      <button
                        type="button"
                        className="hosts-tool-btn danger-btn"
                        disabled={busyAction === `${inspected.item.id}:stop`}
                        onClick={() => void runAction('stop', inspected.item)}
                      >
                        <LuSquare size={12} /> Stop
                      </button>
                    </>
                  ) : (
                    <button
                      type="button"
                      className="hosts-tool-btn primary"
                      disabled={busyAction === `${inspected.item.id}:start`}
                      onClick={() => void runAction('start', inspected.item)}
                    >
                      <LuPlay size={13} /> Start Container
                    </button>
                  )}
                </>
              ) : (
                <>
                  <button
                    type="button"
                    className="hosts-tool-btn primary"
                    onClick={() =>
                      onAttachContainer?.({
                        kind: 'kubectl',
                        mode: 'shell',
                        namespace: inspected.item.namespace,
                        pod: inspected.item.name,
                        container: selectedPodContainer || inspected.item.containers?.[0] || '',
                        context: kubeContext || data?.kubernetes?.context || '',
                      })
                    }
                  >
                    <LuTerminal size={13} /> Exec Shell
                  </button>
                  <button
                    type="button"
                    className="hosts-tool-btn"
                    onClick={() =>
                      onAttachContainer?.({
                        kind: 'kubectl',
                        mode: 'logs',
                        namespace: inspected.item.namespace,
                        pod: inspected.item.name,
                        container: selectedPodContainer || inspected.item.containers?.[0] || '',
                        context: kubeContext || data?.kubernetes?.context || '',
                      })
                    }
                  >
                    <LuScrollText size={13} /> Follow Logs
                  </button>
                </>
              )}
            </div>

            <div className="ops-inspector-body">
              <div className="ops-inspector-section">
                <h4>Details</h4>
                {inspected.kind === 'docker' ? (
                  <div className="ops-kv-list">
                    <div className="ops-kv">
                      <span>Container ID</span>
                      <button
                        type="button"
                        className="ops-kv-copy"
                        onClick={() => copyText('cid', inspected.item.id)}
                      >
                        <code>{inspected.item.id.slice(0, 12)}</code>
                        {copiedKey === 'cid' ? <LuCheck size={11} /> : <LuCopy size={11} />}
                      </button>
                    </div>
                    <div className="ops-kv">
                      <span>Status</span>
                      <strong>{inspected.item.status}</strong>
                    </div>
                    {inspected.item.composeProject && (
                      <div className="ops-kv">
                        <span>Compose</span>
                        <strong>
                          {inspected.item.composeProject}
                          {inspected.item.composeService ? ` / ${inspected.item.composeService}` : ''}
                        </strong>
                      </div>
                    )}
                    {inspected.item.networks && (
                      <div className="ops-kv">
                        <span>Networks</span>
                        <strong>{inspected.item.networks}</strong>
                      </div>
                    )}
                    {inspected.item.size && (
                      <div className="ops-kv">
                        <span>Size</span>
                        <strong>{inspected.item.size}</strong>
                      </div>
                    )}
                    <div className="ops-kv">
                      <span>Target</span>
                      <strong>{hostAlias || 'Local Machine'}</strong>
                    </div>
                  </div>
                ) : (
                  <div className="ops-kv-list">
                    <div className="ops-kv">
                      <span>Namespace</span>
                      <strong>{inspected.item.namespace}</strong>
                    </div>
                    <div className="ops-kv">
                      <span>Node</span>
                      <strong>{inspected.item.node || '—'}</strong>
                    </div>
                    <div className="ops-kv">
                      <span>Pod IP</span>
                      <strong>{inspected.item.podIP || '—'}</strong>
                    </div>
                    <div className="ops-kv">
                      <span>Restarts</span>
                      <strong>{inspected.item.restarts}</strong>
                    </div>
                    <div className="ops-kv">
                      <span>Age</span>
                      <strong>{formatAge(inspected.item.createdAt)}</strong>
                    </div>
                  </div>
                )}
              </div>

              <div className="ops-inspector-section logs-preview-section">
                <div className="ops-section-head-row">
                  <h4>Recent Logs (last 120 lines)</h4>
                  <div className="ops-row-actions">
                    <button
                      type="button"
                      className="ops-copy-btn"
                      onClick={() => void loadPreviewLogs(inspected, selectedPodContainer)}
                      disabled={logsLoading}
                    >
                      <LuRefreshCw size={11} className={logsLoading ? 'ts-spin' : ''} /> Refresh
                    </button>
                    {previewLogs && (
                      <button
                        type="button"
                        className="ops-copy-btn"
                        onClick={() => copyText('logs', previewLogs)}
                      >
                        {copiedKey === 'logs' ? <LuCheck size={11} /> : <LuCopy size={11} />}
                        {copiedKey === 'logs' ? 'Copied' : 'Copy'}
                      </button>
                    )}
                  </div>
                </div>
                {logsError ? (
                  <div className="ops-bento-err">{logsError}</div>
                ) : (
                  <pre className="ctr-logs-preview allow-text-select">
                    {logsLoading && !previewLogs
                      ? 'Loading recent logs…'
                      : previewLogs || 'No log output yet.'}
                  </pre>
                )}
              </div>
            </div>
          </aside>
        )}
      </div>
    </div>
  );
}
