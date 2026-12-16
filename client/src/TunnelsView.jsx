import { useCallback, useEffect, useMemo, useRef, useState } from 'react';
import {
  LuArrowRightLeft,
  LuCheck,
  LuCopy,
  LuExternalLink,
  LuPencil,
  LuPlay,
  LuPlus,
  LuSearch,
  LuSquare,
  LuTrash2,
} from 'react-icons/lu';
import { TailscaleIcon } from './TailscaleIcon.jsx';
import { HostSelect } from './HostTagsUI.jsx';

export const TUNNELS_UPDATE_EVENT = 'dockterm:tunnels-update';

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

function buildCliPreview({ type, alias, localHost, localPort, remoteHost, remotePort }) {
  const host = alias?.trim() || '<host>';
  const lh = localHost?.trim() || '127.0.0.1';
  const lp = localPort || '8080';
  const rh = remoteHost?.trim() || '127.0.0.1';
  const rp = remotePort || '80';
  if (type === 'dynamic') return `ssh -N -D ${lh}:${lp} ${host}`;
  if (type === 'remote') return `ssh -N -R ${rh}:${rp}:${lh}:${lp} ${host}`;
  return `ssh -N -L ${lh}:${lp}:${rh}:${rp} ${host}`;
}

/** Right-side create / edit drawer for a port forward (matches HostDetailPanel & SnippetDetailPanel). */
export function TunnelDetailPanel({
  mode = 'add',
  initial = null,
  hosts = [],
  hostMeta = {},
  onClose,
  onSaved,
  onDelete,
}) {
  const isEdit = mode === 'edit' && Boolean(initial?.id);
  const [name, setName] = useState(initial?.name || '');
  const [alias, setAlias] = useState(initial?.alias || hosts[0]?.alias || '');
  const [type, setType] = useState(initial?.type || 'local');
  const [localHost, setLocalHost] = useState(initial?.localHost || '127.0.0.1');
  const [localPort, setLocalPort] = useState(String(initial?.localPort || '8080'));
  const [remoteHost, setRemoteHost] = useState(initial?.remoteHost || '127.0.0.1');
  const [remotePort, setRemotePort] = useState(String(initial?.remotePort || '80'));
  const [useTailscale, setUseTailscale] = useState(Boolean(initial?.useTailscale));
  const [openUrl, setOpenUrl] = useState(initial?.openUrl || '');
  const [saving, setSaving] = useState(false);
  const [savingAction, setSavingAction] = useState(null); // 'save' | 'start' | null
  const [error, setError] = useState(null);
  const formRef = useRef(null);

  useEffect(() => {
    setName(initial?.name || '');
    setAlias(initial?.alias || hosts[0]?.alias || '');
    setType(initial?.type || 'local');
    setLocalHost(initial?.localHost || '127.0.0.1');
    setLocalPort(String(initial?.localPort || '8080'));
    setRemoteHost(initial?.remoteHost || '127.0.0.1');
    setRemotePort(String(initial?.remotePort || '80'));
    setUseTailscale(Boolean(initial?.useTailscale));
    setOpenUrl(initial?.openUrl || '');
    setError(null);
    // eslint-disable-next-line react-hooks/exhaustive-deps
  }, [initial?.id, mode]);

  const hostOptions = useMemo(() => {
    const list = [...hosts];
    if (alias && !list.some((h) => h.alias === alias)) {
      list.unshift({ alias, hostName: alias });
    }
    return list;
  }, [hosts, alias]);

  const cliPreview = useMemo(
    () =>
      buildCliPreview({
        type,
        alias,
        localHost,
        localPort,
        remoteHost,
        remotePort,
      }),
    [type, alias, localHost, localPort, remoteHost, remotePort]
  );

  const runSave = async ({ autoStart = false } = {}) => {
    if (saving) return;
    setSaving(true);
    setSavingAction(autoStart ? 'start' : 'save');
    setError(null);
    try {
      const payload = {
        name: name.trim(),
        alias: alias.trim(),
        type,
        localHost: localHost.trim() || '127.0.0.1',
        localPort: Number(localPort),
        remoteHost: type === 'dynamic' ? '' : remoteHost.trim() || '127.0.0.1',
        remotePort: type === 'dynamic' ? null : Number(remotePort),
        useTailscale,
        openUrl: openUrl.trim(),
      };
      const res = isEdit
        ? await fetch(`/api/tunnels/${encodeURIComponent(initial.id)}`, {
            method: 'PUT',
            headers: { 'Content-Type': 'application/json' },
            body: JSON.stringify(payload),
          })
        : await fetch('/api/tunnels', {
            method: 'POST',
            headers: { 'Content-Type': 'application/json' },
            body: JSON.stringify(payload),
          });
      const data = await res.json();
      if (!res.ok || data.ok === false) {
        throw new Error(data.error || `HTTP ${res.status}`);
      }

      let nextTunnels = data.tunnels || [];
      const savedTunnel = data.tunnel || (isEdit ? initial : null);

      if (autoStart && savedTunnel?.id) {
        const startRes = await fetch(
          `/api/tunnels/${encodeURIComponent(savedTunnel.id)}/start`,
          { method: 'POST' }
        );
        const startData = await startRes.json();
        if (!startRes.ok || startData.ok === false) {
          onSaved?.(nextTunnels, savedTunnel);
          throw new Error(startData.error || `Saved, but failed to start (HTTP ${startRes.status})`);
        }
        if (Array.isArray(startData.tunnels)) {
          nextTunnels = startData.tunnels;
        }
      }

      onSaved?.(nextTunnels, savedTunnel);
      onClose?.();
    } catch (err) {
      setError(err instanceof Error ? err.message : String(err));
    } finally {
      setSaving(false);
      setSavingAction(null);
    }
  };

  const submit = (e) => {
    e.preventDefault();
    void runSave({ autoStart: false });
  };

  const handleSaveAndStart = () => {
    if (formRef.current && !formRef.current.reportValidity()) return;
    void runSave({ autoStart: true });
  };

  return (
    <aside
      className="right-drawer detail-panel tunnel-detail-panel"
      aria-label={isEdit ? 'Edit port forward' : 'New port forward'}
    >
      <div className="right-drawer-body snippet-detail-body">
        <div className="snippet-side-form">
          <div className="detail-panel-header embedded side-form-header">
            <div>
              <div className="detail-panel-title">
                {isEdit ? 'Edit Port Forward' : 'New Port Forward'}
              </div>
              <div className="detail-panel-sub">
                {isEdit ? initial?.name || initial?.alias || 'Tunnel' : 'Local, Remote, or SOCKS5'}
              </div>
            </div>
            <div className="detail-panel-header-actions">
              {isEdit && initial ? (
                <button
                  type="button"
                  className="btn-icon-text danger"
                  onClick={() => onDelete?.(initial)}
                  title="Delete tunnel"
                  aria-label="Delete tunnel"
                >
                  <LuTrash2 size={13} />
                </button>
              ) : null}
              <button
                type="button"
                className="side-form-close"
                onClick={onClose}
                title="Close"
                aria-label="Close"
              >
                ×
              </button>
            </div>
          </div>

          <form
            ref={formRef}
            className="host-form snippet-side-form-body"
            onSubmit={submit}
          >
            {error && <div className="form-error">{error}</div>}

            <label>
              <span>Label (optional)</span>
              <input
                value={name}
                onChange={(e) => setName(e.target.value)}
                placeholder="e.g. Prod Postgres / Internal Grafana"
                autoFocus
              />
            </label>

            <div className="dt-tag-form-field">
              <span className="dt-tag-form-label">SSH Host</span>
              {hostOptions.length > 0 ? (
                <HostSelect
                  value={alias}
                  onChange={setAlias}
                  hosts={hostOptions}
                  hostMeta={hostMeta}
                  placeholder="Select SSH host…"
                  ariaLabel="SSH Host"
                />
              ) : (
                <input
                  value={alias}
                  onChange={(e) => setAlias(e.target.value)}
                  placeholder="prod-api-01"
                  required
                />
              )}
            </div>

            <label>
              <span>Forward Type</span>
              <div className="tunnel-type-segmented" role="group" aria-label="Forward type">
                {[
                  { id: 'local', label: '-L Local' },
                  { id: 'remote', label: '-R Remote' },
                  { id: 'dynamic', label: '-D SOCKS5' },
                ].map((opt) => (
                  <button
                    key={opt.id}
                    type="button"
                    className={`tunnel-seg-btn ${type === opt.id ? 'active' : ''}`}
                    onClick={() => setType(opt.id)}
                  >
                    {opt.label}
                  </button>
                ))}
              </div>
              <span className="detail-hint">
                {type === 'local'
                  ? 'Access a remote service port on your local machine.'
                  : type === 'remote'
                    ? 'Expose a local port on the remote SSH server.'
                    : 'Create a local SOCKS5 proxy tunnel through the SSH host.'}
              </span>
            </label>

            <div className="tunnel-form-row">
              <label>
                <span>Local host</span>
                <input
                  value={localHost}
                  onChange={(e) => setLocalHost(e.target.value)}
                  placeholder="127.0.0.1"
                />
              </label>
              <label>
                <span>Local port</span>
                <input
                  value={localPort}
                  onChange={(e) => setLocalPort(e.target.value)}
                  inputMode="numeric"
                  placeholder="8080"
                  required
                />
              </label>
            </div>

            {type !== 'dynamic' && (
              <div className="tunnel-form-row">
                <label>
                  <span>Remote host</span>
                  <input
                    value={remoteHost}
                    onChange={(e) => setRemoteHost(e.target.value)}
                    placeholder="127.0.0.1"
                  />
                </label>
                <label>
                  <span>Remote port</span>
                  <input
                    value={remotePort}
                    onChange={(e) => setRemotePort(e.target.value)}
                    inputMode="numeric"
                    placeholder="80"
                    required
                  />
                </label>
              </div>
            )}

            {type === 'local' && (
              <label>
                <span>Browser URL (optional)</span>
                <input
                  value={openUrl}
                  onChange={(e) => setOpenUrl(e.target.value)}
                  placeholder={`http://127.0.0.1:${localPort || '8080'}`}
                />
              </label>
            )}

            <label className="check-row">
              <input
                type="checkbox"
                checked={useTailscale}
                onChange={(e) => setUseTailscale(e.target.checked)}
              />
              <span>Tunnel SSH connection via app-only Tailscale</span>
            </label>

            <div className="drawer-preview-box">
              <div className="drawer-preview-label">SSH Command Preview</div>
              <code className="allow-text-select">{cliPreview}</code>
            </div>

            <div className="side-form-actions">
              <button
                type="submit"
                className="btn ghost side-form-save"
                disabled={saving}
              >
                {saving && savingAction === 'save' ? 'Saving…' : 'Save'}
              </button>
              <button
                type="button"
                className="btn primary side-form-save"
                disabled={saving}
                onClick={handleSaveAndStart}
              >
                {saving && savingAction === 'start' ? 'Starting…' : 'Save & Start'}
              </button>
            </div>
          </form>
        </div>
      </div>
    </aside>
  );
}

export function TunnelsView({
  hosts = [],
  tunnels = [],
  setTunnels,
  selectedId = null,
  onOpenNew,
  onOpenEdit,
  onDeleted,
  onRefresh,
}) {
  const [query, setQuery] = useState('');
  const [filter, setFilter] = useState('all'); // 'all' | 'active' | 'local' | 'remote' | 'dynamic'
  const [busyId, setBusyId] = useState(null);
  const [copiedId, setCopiedId] = useState(null);
  const [error, setError] = useState(null);

  const load = useCallback(async () => {
    try {
      const res = await fetch('/api/tunnels');
      const data = await res.json();
      if (res.ok && Array.isArray(data.tunnels)) {
        setTunnels?.(data.tunnels);
      }
    } catch {
      /* ignore */
    }
  }, [setTunnels]);

  useEffect(() => {
    void load();
    const onUpdate = (e) => {
      if (Array.isArray(e?.detail?.tunnels)) {
        setTunnels?.(e.detail.tunnels);
      }
    };
    window.addEventListener(TUNNELS_UPDATE_EVENT, onUpdate);
    return () => window.removeEventListener(TUNNELS_UPDATE_EVENT, onUpdate);
  }, [load, setTunnels]);

  const toggleTunnel = async (t) => {
    setBusyId(t.id);
    setError(null);
    const running = t.status === 'active' || t.status === 'starting';
    try {
      const res = await fetch(
        `/api/tunnels/${encodeURIComponent(t.id)}/${running ? 'stop' : 'start'}`,
        { method: 'POST' }
      );
      const data = await res.json();
      if (!res.ok || data.ok === false) {
        throw new Error(data.error || `HTTP ${res.status}`);
      }
      if (Array.isArray(data.tunnels)) setTunnels?.(data.tunnels);
      onRefresh?.();
    } catch (err) {
      setError(err instanceof Error ? err.message : String(err));
    } finally {
      setBusyId(null);
    }
  };

  const removeTunnel = async (t) => {
    if (!confirm(`Delete port forward "${t.name || t.alias}"?`)) return;
    setError(null);
    try {
      const res = await fetch(`/api/tunnels/${encodeURIComponent(t.id)}`, {
        method: 'DELETE',
      });
      const data = await res.json();
      if (!res.ok || data.ok === false) {
        throw new Error(data.error || `HTTP ${res.status}`);
      }
      if (Array.isArray(data.tunnels)) setTunnels?.(data.tunnels);
      onDeleted?.(t.id);
    } catch (err) {
      setError(err instanceof Error ? err.message : String(err));
    }
  };

  const copyCli = async (t) => {
    try {
      await navigator.clipboard.writeText(t.cliPreview || buildCliPreview(t));
      setCopiedId(t.id);
      setTimeout(() => setCopiedId((cur) => (cur === t.id ? null : cur)), 1500);
    } catch {
      /* ignore */
    }
  };

  const counts = useMemo(() => {
    let active = 0;
    let local = 0;
    let remote = 0;
    let dynamic = 0;
    for (const t of tunnels) {
      if (t.status === 'active' || t.status === 'starting') active += 1;
      if (t.type === 'local') local += 1;
      else if (t.type === 'remote') remote += 1;
      else if (t.type === 'dynamic') dynamic += 1;
    }
    return { active, local, remote, dynamic };
  }, [tunnels]);

  const filtered = useMemo(() => {
    const q = query.trim().toLowerCase();
    return tunnels.filter((t) => {
      if (filter === 'active' && t.status !== 'active' && t.status !== 'starting') return false;
      if (filter === 'local' && t.type !== 'local') return false;
      if (filter === 'remote' && t.type !== 'remote') return false;
      if (filter === 'dynamic' && t.type !== 'dynamic') return false;
      if (!q) return true;
      const hay = [
        t.name,
        t.alias,
        t.type,
        t.localHost,
        String(t.localPort || ''),
        t.remoteHost,
        String(t.remotePort || ''),
        t.openUrl,
      ]
        .filter(Boolean)
        .join(' ')
        .toLowerCase();
      return hay.includes(q);
    });
  }, [tunnels, filter, query]);

  return (
    <div className="hosts-view tunnels-view">
      <div className="hosts-search-row">
        <div className="hosts-search">
          <LuSearch className="hosts-search-icon" size={16} aria-hidden="true" />
          <input
            type="search"
            placeholder="Filter port forwards by name, SSH host, or port…"
            value={query}
            onChange={(e) => setQuery(e.target.value)}
          />
        </div>
      </div>

      <div className="hosts-toolbar">
        <div className="hosts-toolbar-left">
          <div className="view-heading">
            <LuArrowRightLeft size={16} aria-hidden="true" />
            <span>Port Forwards</span>
            <span className="sidebar-count">{tunnels.length}</span>
            {counts.active > 0 ? (
              <span className="status-pill ok">{counts.active} active</span>
            ) : null}
          </div>
          <button
            type="button"
            className="hosts-tool-btn primary"
            onClick={() => onOpenNew?.()}
          >
            <LuPlus size={14} aria-hidden="true" /> New Tunnel
          </button>
        </div>
        <div className="hosts-toolbar-right">
          <span className="muted-hint">
            Local (-L), Remote (-R), and SOCKS5 (-D) tunnels with keepalive
          </span>
        </div>
      </div>

      {tunnels.length > 0 && (
        <div className="hosts-filter-pills" role="toolbar" aria-label="Filter port forwards">
          <button
            type="button"
            className={`filter-pill ${filter === 'all' ? 'active' : ''}`}
            onClick={() => setFilter('all')}
          >
            All ({tunnels.length})
          </button>
          {counts.active > 0 && (
            <button
              type="button"
              className={`filter-pill env-dev ${filter === 'active' ? 'active' : ''}`}
              onClick={() => setFilter(filter === 'active' ? 'all' : 'active')}
            >
              Active ({counts.active})
            </button>
          )}
          {counts.local > 0 && (
            <button
              type="button"
              className={`filter-pill ${filter === 'local' ? 'active' : ''}`}
              onClick={() => setFilter(filter === 'local' ? 'all' : 'local')}
            >
              Local -L ({counts.local})
            </button>
          )}
          {counts.remote > 0 && (
            <button
              type="button"
              className={`filter-pill ${filter === 'remote' ? 'active' : ''}`}
              onClick={() => setFilter(filter === 'remote' ? 'all' : 'remote')}
            >
              Remote -R ({counts.remote})
            </button>
          )}
          {counts.dynamic > 0 && (
            <button
              type="button"
              className={`filter-pill ${filter === 'dynamic' ? 'active' : ''}`}
              onClick={() => setFilter(filter === 'dynamic' ? 'all' : 'dynamic')}
            >
              SOCKS5 -D ({counts.dynamic})
            </button>
          )}
        </div>
      )}

      {error && (
        <div className="form-error" style={{ margin: '0 24px 12px' }}>
          {error}
        </div>
      )}

      <div className="tunnels-grid-wrap">
        {tunnels.length === 0 ? (
          <div className="ops-empty-card">
            <LuArrowRightLeft size={28} />
            <h3>No port forwards yet</h3>
            <p>
              Forward a remote database, internal dashboard, or SOCKS5 proxy over SSH with automatic keepalive.
            </p>
            <button
              type="button"
              className="hosts-tool-btn primary"
              onClick={() => onOpenNew?.()}
            >
              <LuPlus size={14} /> New Tunnel
            </button>
          </div>
        ) : filtered.length === 0 ? (
          <div className="hosts-empty">No port forwards match your filter.</div>
        ) : (
          <div className="tunnels-grid">
            {filtered.map((t) => {
              const running = t.status === 'active' || t.status === 'starting';
              const isSelected = selectedId === t.id;
              const browserUrl =
                t.openUrl ||
                (t.type === 'local'
                  ? `http://${t.localHost || '127.0.0.1'}:${t.localPort}`
                  : '');
              return (
                <div
                  key={t.id}
                  className={`tunnel-card clickable ${running ? 'active' : ''} ${
                    t.status === 'error' ? 'error' : ''
                  } ${isSelected ? 'selected' : ''}`}
                  onClick={() => onOpenEdit?.(t)}
                >
                  <div className="tunnel-card-head">
                    <div className="tunnel-card-title-wrap">
                      <span
                        className={`tunnel-dot ${t.status || 'stopped'}`}
                        title={t.status || 'stopped'}
                      />
                      <span className="tunnel-card-name" title={t.name || t.alias}>
                        {t.name || `${t.alias}:${t.localPort}`}
                      </span>
                      <span className={`tunnel-type-badge type-${t.type}`}>
                        {t.type === 'local'
                          ? '-L Local'
                          : t.type === 'remote'
                            ? '-R Remote'
                            : '-D SOCKS5'}
                      </span>
                      {t.useTailscale ? (
                        <span className="tunnel-ts-badge" title="Via Tailscale">
                          <TailscaleIcon size={11} /> Tailscale
                        </span>
                      ) : null}
                    </div>
                    <button
                      type="button"
                      className={`btn btn-xs ${running ? 'danger' : 'primary'}`}
                      disabled={busyId === t.id}
                      onClick={(e) => {
                        e.stopPropagation();
                        void toggleTunnel(t);
                      }}
                    >
                      {running ? (
                        <>
                          <LuSquare size={11} /> Stop
                        </>
                      ) : (
                        <>
                          <LuPlay size={11} /> Start
                        </>
                      )}
                    </button>
                  </div>

                  <div className="tunnel-route-line">
                    <code className="allow-text-select">
                      {t.type === 'dynamic'
                        ? `socks5://${t.localHost}:${t.localPort}`
                        : t.type === 'remote'
                          ? `${t.alias}:${t.remotePort} → ${t.localHost}:${t.localPort}`
                          : `${t.localHost}:${t.localPort} → ${t.alias} → ${t.remoteHost}:${t.remotePort}`}
                    </code>
                  </div>

                  {t.lastError ? (
                    <div className="tunnel-error-text">{t.lastError}</div>
                  ) : null}

                  <div className="tunnel-card-foot">
                    <div className="tunnel-card-meta">
                      Host: <strong>{t.alias}</strong>
                      {t.status === 'active' && t.pid ? ` · PID ${t.pid}` : ''}
                    </div>
                    <div
                      className="tunnel-card-actions"
                      onClick={(e) => e.stopPropagation()}
                    >
                      {running && browserUrl ? (
                        <button
                          type="button"
                          className="btn-icon-text"
                          onClick={() => openExternalUrl(browserUrl)}
                          title={`Open ${browserUrl}`}
                        >
                          <LuExternalLink size={13} /> Open
                        </button>
                      ) : null}
                      <button
                        type="button"
                        className="btn-icon-text"
                        onClick={() => copyCli(t)}
                        title="Copy ssh command"
                      >
                        {copiedId === t.id ? <LuCheck size={13} /> : <LuCopy size={13} />}
                        {copiedId === t.id ? 'Copied' : 'CLI'}
                      </button>
                      <button
                        type="button"
                        className="btn-icon-text"
                        onClick={() => onOpenEdit?.(t)}
                        title="Edit tunnel"
                        aria-label="Edit tunnel"
                      >
                        <LuPencil size={13} />
                      </button>
                      <button
                        type="button"
                        className="btn-icon-text danger"
                        onClick={() => removeTunnel(t)}
                        title="Delete tunnel"
                        aria-label="Delete tunnel"
                      >
                        <LuTrash2 size={13} />
                      </button>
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
