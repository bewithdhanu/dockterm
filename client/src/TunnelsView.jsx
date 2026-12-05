import { useCallback, useEffect, useState } from 'react';
import {
  LuArrowRightLeft,
  LuCopy,
  LuExternalLink,
  LuPencil,
  LuPlay,
  LuPlus,
  LuSquare,
  LuTrash2,
} from 'react-icons/lu';
import { Modal } from './SshModals.jsx';
import { TailscaleIcon } from './TailscaleIcon.jsx';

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

function TunnelFormModal({ initial, hosts, onSaved, onClose }) {
  const isEdit = Boolean(initial?.id);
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
  const [error, setError] = useState(null);

  const submit = async (e) => {
    e.preventDefault();
    setSaving(true);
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
      onSaved?.(data.tunnels || []);
      onClose?.();
    } catch (err) {
      setError(err instanceof Error ? err.message : String(err));
    } finally {
      setSaving(false);
    }
  };

  return (
    <Modal
      title={isEdit ? 'Edit Port Forward' : 'New Port Forward'}
      onClose={onClose}
    >
      <form className="host-form" onSubmit={submit}>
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
        <label>
          <span>SSH Host</span>
          {hosts.length > 0 ? (
            <select value={alias} onChange={(e) => setAlias(e.target.value)} required>
              {hosts.map((h) => (
                <option key={h.alias} value={h.alias}>
                  {h.alias} ({h.hostName || h.alias})
                </option>
              ))}
            </select>
          ) : (
            <input
              value={alias}
              onChange={(e) => setAlias(e.target.value)}
              placeholder="prod-api-01"
              required
            />
          )}
        </label>
        <label>
          <span>Forward Type</span>
          <select value={type} onChange={(e) => setType(e.target.value)}>
            <option value="local">Local (-L) — Access remote port locally</option>
            <option value="remote">Remote (-R) — Expose local port on remote</option>
            <option value="dynamic">Dynamic (-D) — Local SOCKS5 proxy</option>
          </select>
        </label>
        <div className="tunnel-form-row">
          <label>
            <span>Local bind host</span>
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
              required
            />
          </label>
        </div>
        {type !== 'dynamic' && (
          <div className="tunnel-form-row">
            <label>
              <span>Remote target host</span>
              <input
                value={remoteHost}
                onChange={(e) => setRemoteHost(e.target.value)}
                placeholder="127.0.0.1"
              />
            </label>
            <label>
              <span>Remote target port</span>
              <input
                value={remotePort}
                onChange={(e) => setRemotePort(e.target.value)}
                inputMode="numeric"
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
        <label className="paste-guard-check">
          <input
            type="checkbox"
            checked={useTailscale}
            onChange={(e) => setUseTailscale(e.target.checked)}
          />
          <span>Tunnel SSH connection via app-only Tailscale</span>
        </label>
        <div className="modal-actions">
          <button type="button" className="btn" onClick={onClose}>
            Cancel
          </button>
          <button type="submit" className="btn primary" disabled={saving}>
            {saving ? 'Saving…' : 'Save tunnel'}
          </button>
        </div>
      </form>
    </Modal>
  );
}

export function TunnelsView({ hosts = [], tunnels, setTunnels, onRefresh }) {
  const [modal, setModal] = useState(null); // null | { initial?: object }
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
    if (!confirm(`Delete port forward "${t.name}"?`)) return;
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
    } catch (err) {
      setError(err instanceof Error ? err.message : String(err));
    }
  };

  const copyCli = async (t) => {
    try {
      await navigator.clipboard.writeText(t.cliPreview || '');
      setCopiedId(t.id);
      setTimeout(() => setCopiedId((cur) => (cur === t.id ? null : cur)), 1500);
    } catch {
      /* ignore */
    }
  };

  const activeCount = tunnels.filter(
    (t) => t.status === 'active' || t.status === 'starting'
  ).length;

  return (
    <div className="hosts-view tunnels-view">
      <div className="hosts-toolbar">
        <div className="hosts-toolbar-left">
          <div className="view-heading">
            <LuArrowRightLeft size={16} aria-hidden="true" />
            <span>Port Forwards</span>
            {activeCount > 0 ? (
              <span className="status-pill ok">{activeCount} active</span>
            ) : null}
          </div>
          <button
            type="button"
            className="hosts-tool-btn primary"
            onClick={() => setModal({ initial: null })}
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

      {error && <div className="form-error" style={{ margin: '0 24px 12px' }}>{error}</div>}

      <div className="tunnels-grid-wrap">
        {tunnels.length === 0 ? (
          <div className="hosts-empty">
            No saved port forwards yet — click <strong>New Tunnel</strong> to forward a remote database, dashboard, or SOCKS5 proxy.
          </div>
        ) : (
          <div className="tunnels-grid">
            {tunnels.map((t) => {
              const running = t.status === 'active' || t.status === 'starting';
              const browserUrl =
                t.openUrl ||
                (t.type === 'local'
                  ? `http://${t.localHost || '127.0.0.1'}:${t.localPort}`
                  : '');
              return (
                <div
                  key={t.id}
                  className={`tunnel-card ${running ? 'active' : ''} ${
                    t.status === 'error' ? 'error' : ''
                  }`}
                >
                  <div className="tunnel-card-head">
                    <div className="tunnel-card-title-wrap">
                      <span
                        className={`tunnel-dot ${t.status || 'stopped'}`}
                        title={t.status || 'stopped'}
                      />
                      <span className="tunnel-card-name">{t.name}</span>
                      <span className={`tunnel-type-badge type-${t.type}`}>
                        {t.type === 'local' ? '-L Local' : t.type === 'remote' ? '-R Remote' : '-D SOCKS5'}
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
                      onClick={() => toggleTunnel(t)}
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
                    <code>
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
                    <div className="tunnel-card-actions">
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
                        <LuCopy size={13} /> {copiedId === t.id ? 'Copied' : 'CLI'}
                      </button>
                      <button
                        type="button"
                        className="btn-icon-text"
                        onClick={() => setModal({ initial: t })}
                        title="Edit tunnel"
                      >
                        <LuPencil size={13} />
                      </button>
                      <button
                        type="button"
                        className="btn-icon-text danger"
                        onClick={() => removeTunnel(t)}
                        title="Delete tunnel"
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

      {modal && (
        <TunnelFormModal
          initial={modal.initial}
          hosts={hosts}
          onSaved={(next) => setTunnels?.(next)}
          onClose={() => setModal(null)}
        />
      )}
    </div>
  );
}
