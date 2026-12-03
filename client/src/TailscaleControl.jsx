import { useCallback, useEffect, useRef, useState } from 'react';
import {
  LuCheck,
  LuChevronDown,
  LuCopy,
  LuExternalLink,
  LuGlobe,
  LuKeyRound,
  LuLogOut,
  LuRefreshCw,
} from 'react-icons/lu';
import {
  TAILSCALE_OPEN_EVENT,
  TAILSCALE_STATUS_EVENT,
  TailscaleIcon,
  publishTailscaleStatus,
} from './TailscaleIcon.jsx';

async function tsApi(endpoint, opts = {}) {
  const res = await fetch(`/api/tailscale/${endpoint}`, {
    method: opts.method || 'GET',
    headers: opts.body ? { 'Content-Type': 'application/json' } : undefined,
    body: opts.body ? JSON.stringify(opts.body) : undefined,
  });
  const data = await res.json().catch(() => ({}));
  if (!res.ok || data.ok === false) {
    throw new Error(data.error || `HTTP ${res.status}`);
  }
  return data;
}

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

export function TailscaleControl() {
  const [open, setOpen] = useState(false);
  const [status, setStatus] = useState(null);
  const [busy, setBusy] = useState(false);
  const [error, setError] = useState(null);
  const [showAuthKey, setShowAuthKey] = useState(false);
  const [authKey, setAuthKey] = useState('');
  const [copiedUrl, setCopiedUrl] = useState(false);
  const wrapRef = useRef(null);

  const applyStatus = useCallback((data) => {
    setStatus(data);
    publishTailscaleStatus(data);
  }, []);

  const refresh = useCallback(async ({ silent = false } = {}) => {
    try {
      const data = await tsApi('status');
      applyStatus(data);
      if (!silent) setError(data.error || null);
    } catch (err) {
      if (!silent) {
        setError(err instanceof Error ? err.message : String(err));
      }
    }
  }, [applyStatus]);

  // Initial fetch on mount + listen for external open/status events.
  useEffect(() => {
    void refresh({ silent: true });
    const onOpen = () => {
      setOpen(true);
      void refresh({ silent: true });
    };
    const onExternalStatus = (e) => {
      if (e?.detail?.status) setStatus(e.detail.status);
    };
    window.addEventListener(TAILSCALE_OPEN_EVENT, onOpen);
    window.addEventListener(TAILSCALE_STATUS_EVENT, onExternalStatus);
    return () => {
      window.removeEventListener(TAILSCALE_OPEN_EVENT, onOpen);
      window.removeEventListener(TAILSCALE_STATUS_EVENT, onExternalStatus);
    };
  }, [refresh]);

  // Poll while popover is open or while connecting / awaiting browser login.
  useEffect(() => {
    const needsFastPoll =
      status?.enabled &&
      status?.backendState &&
      status.backendState !== 'Running' &&
      status.backendState !== 'Stopped';
    if (!open && !needsFastPoll) return undefined;

    const intervalMs = needsFastPoll ? 2000 : 6000;
    const id = window.setInterval(() => {
      void refresh({ silent: true });
    }, intervalMs);
    return () => window.clearInterval(id);
  }, [open, status?.enabled, status?.backendState, refresh]);

  // Close popover on outside click or Escape.
  useEffect(() => {
    if (!open) return undefined;
    const onDown = (e) => {
      if (wrapRef.current && !wrapRef.current.contains(e.target)) {
        setOpen(false);
      }
    };
    const onKey = (e) => {
      if (e.key === 'Escape') setOpen(false);
    };
    window.addEventListener('mousedown', onDown);
    window.addEventListener('keydown', onKey);
    return () => {
      window.removeEventListener('mousedown', onDown);
      window.removeEventListener('keydown', onKey);
    };
  }, [open]);

  const handleToggle = async () => {
    if (busy) return;
    const nextEnabled = !status?.enabled;
    setBusy(true);
    setError(null);
    try {
      const data = await tsApi('toggle', {
        method: 'POST',
        body: { enabled: nextEnabled },
      });
      applyStatus(data);
      if (data.error) setError(data.error);
    } catch (err) {
      setError(err instanceof Error ? err.message : String(err));
    } finally {
      setBusy(false);
    }
  };

  const handleSelectExitNode = async (exitNodeValue) => {
    if (busy) return;
    setBusy(true);
    setError(null);
    try {
      const data = await tsApi('exit-node', {
        method: 'POST',
        body: { exitNode: exitNodeValue || null },
      });
      applyStatus(data);
      if (data.error) setError(data.error);
    } catch (err) {
      setError(err instanceof Error ? err.message : String(err));
    } finally {
      setBusy(false);
    }
  };

  const handleAuthKeySubmit = async (e) => {
    e.preventDefault();
    const key = authKey.trim();
    if (!key || busy) return;
    setBusy(true);
    setError(null);
    try {
      const data = await tsApi('connect', {
        method: 'POST',
        body: { authKey: key },
      });
      applyStatus(data);
      setAuthKey('');
      setShowAuthKey(false);
      if (data.error) setError(data.error);
    } catch (err) {
      setError(err instanceof Error ? err.message : String(err));
    } finally {
      setBusy(false);
    }
  };

  const handleLogout = async () => {
    if (busy) return;
    setBusy(true);
    setError(null);
    try {
      const data = await tsApi('logout', { method: 'POST' });
      applyStatus(data);
    } catch (err) {
      setError(err instanceof Error ? err.message : String(err));
    } finally {
      setBusy(false);
    }
  };

  const handleCopyAuthUrl = async () => {
    if (!status?.authUrl) return;
    try {
      const api = typeof window !== 'undefined' ? window.dockterm : null;
      if (api?.clipboardWrite) {
        await api.clipboardWrite(status.authUrl);
      } else {
        await navigator.clipboard.writeText(status.authUrl);
      }
      setCopiedUrl(true);
      setTimeout(() => setCopiedUrl(false), 1800);
    } catch {
      /* ignore */
    }
  };

  const enabled = Boolean(status?.enabled);
  const routingActive = Boolean(status?.routingActive);
  const activeExit = status?.activeExitNode || null;
  const needsLogin =
    enabled &&
    status?.backendState === 'NeedsLogin' &&
    !routingActive;
  const connecting =
    enabled &&
    !routingActive &&
    !needsLogin &&
    status?.backendState !== 'Stopped';

  let dotClass = 'off';
  let pillLabel = 'Tailscale';
  if (routingActive && activeExit) {
    dotClass = 'exit';
    pillLabel = activeExit.hostName || 'Exit node';
  } else if (routingActive) {
    dotClass = 'ok';
    pillLabel = 'Tailscale';
  } else if (needsLogin) {
    dotClass = 'warn';
    pillLabel = 'Sign in';
  } else if (connecting || busy) {
    dotClass = 'warn';
    pillLabel = 'Connecting…';
  }

  const selfIp = status?.self?.tailscaleIPs?.[0] || '';
  const exitNodes = Array.isArray(status?.exitNodes) ? status.exitNodes : [];

  return (
    <div className="ts-control" ref={wrapRef}>
      <button
        type="button"
        className={`ts-trigger ${routingActive ? 'active' : ''} ${
          open ? 'open' : ''
        }`}
        aria-expanded={open}
        aria-haspopup="dialog"
        title={
          routingActive
            ? activeExit
              ? `App-only Tailscale exit node: ${activeExit.hostName}`
              : 'App-only Tailscale connected (direct)'
            : 'App-only Tailscale & Exit Node'
        }
        onClick={() => {
          const next = !open;
          setOpen(next);
          if (next) void refresh({ silent: true });
        }}
      >
        <span className={`ts-dot ${dotClass}`} aria-hidden="true" />
        <TailscaleIcon size={13} />
        <span className="ts-trigger-label">{pillLabel}</span>
        <LuChevronDown size={12} className="ts-trigger-caret" aria-hidden="true" />
      </button>

      {open && (
        <div
          className="ts-popover"
          role="dialog"
          aria-label="App-only Tailscale"
        >
          <div className="ts-pop-header">
            <div className="ts-pop-title-wrap">
              <span className="ts-pop-title">Tailscale</span>
              <span className="ts-badge">App-only</span>
            </div>
            <button
              type="button"
              role="switch"
              aria-checked={enabled}
              aria-label="Toggle app-only Tailscale routing"
              disabled={busy || status?.available === false}
              className={`ts-switch ${enabled ? 'on' : ''}`}
              onClick={handleToggle}
            >
              <span className="ts-switch-thumb" />
            </button>
          </div>

          {status?.available === false ? (
            <div className="ts-notice error">
              <strong>Tailscale CLI not found.</strong> Install{' '}
              <code>tailscaled</code> and <code>tailscale</code> (e.g.{' '}
              <code>brew install tailscale</code> on macOS) to use app-isolated
              exit nodes.
            </div>
          ) : (
            <>
              {(error || status?.error) && (
                <div className="ts-notice error">
                  {error || status?.error}
                </div>
              )}

              {!enabled ? (
                <div className="ts-empty-state">
                  <p>
                    Turn on to start an isolated Tailscale node inside DockTerm
                    with zero changes to your system VPN.
                  </p>
                </div>
              ) : routingActive ? (
                <>
                  <div className="ts-identity">
                    <div className="ts-id-row">
                      <span className="ts-id-label">Status</span>
                      <span className="ts-id-val ok">
                        Connected{status?.tailnet ? ` · ${status.tailnet}` : ''}
                      </span>
                    </div>
                    {selfIp && (
                      <div className="ts-id-row">
                        <span className="ts-id-label">Node IP</span>
                        <code className="ts-id-code allow-text-select">
                          {selfIp}
                        </code>
                      </div>
                    )}
                    {activeExit && (
                      <div className="ts-id-row">
                        <span className="ts-id-label">Exit node</span>
                        <span className="ts-id-val exit">
                          {activeExit.hostName}
                          {activeExit.location ? ` (${activeExit.location})` : ''}
                        </span>
                      </div>
                    )}
                  </div>

                  <div className="ts-section-head">
                    <span>Exit Node</span>
                    <button
                      type="button"
                      className="ts-icon-btn"
                      title="Refresh exit nodes"
                      disabled={busy}
                      onClick={() => void refresh()}
                    >
                      <LuRefreshCw size={12} className={busy ? 'ts-spin' : ''} />
                    </button>
                  </div>

                  <div className="ts-exit-list" role="listbox" aria-label="Exit nodes">
                    <button
                      type="button"
                      role="option"
                      aria-selected={!activeExit}
                      disabled={busy}
                      className={`ts-exit-item ${!activeExit ? 'selected' : ''}`}
                      onClick={() => void handleSelectExitNode(null)}
                    >
                      <span className="ts-exit-main">
                        <span className="ts-exit-name">
                          None (Tailnet direct)
                        </span>
                        <span className="ts-exit-sub">
                          Reach Tailscale peers without exit routing
                        </span>
                      </span>
                      {!activeExit && (
                        <LuCheck size={14} className="ts-exit-check" />
                      )}
                    </button>

                    {exitNodes.map((node) => {
                      const isSelected = Boolean(node.active);
                      const targetValue = node.ip || node.hostName;
                      return (
                        <button
                          key={node.id}
                          type="button"
                          role="option"
                          aria-selected={isSelected}
                          disabled={busy || !node.online}
                          className={`ts-exit-item ${isSelected ? 'selected' : ''} ${
                            !node.online ? 'offline' : ''
                          }`}
                          onClick={() => void handleSelectExitNode(targetValue)}
                        >
                          <span className="ts-exit-main">
                            <span className="ts-exit-name">
                              <span
                                className={`ts-peer-dot ${
                                  node.online ? 'online' : 'offline'
                                }`}
                              />
                              <LuGlobe size={12} aria-hidden="true" />
                              {node.hostName}
                            </span>
                            <span className="ts-exit-sub">
                              {[node.location, node.ip, !node.online ? 'Offline' : '']
                                .filter(Boolean)
                                .join(' · ')}
                            </span>
                          </span>
                          {isSelected && (
                            <LuCheck size={14} className="ts-exit-check" />
                          )}
                        </button>
                      );
                    })}

                    {exitNodes.length === 0 && (
                      <div className="ts-no-exits">
                        No exit nodes advertised in this tailnet. Run{' '}
                        <code>tailscale set --advertise-exit-node</code> on a
                        peer and approve it in your Tailscale admin console.
                      </div>
                    )}
                  </div>
                </>
              ) : (
                <div className="ts-auth-box">
                  <p className="ts-auth-summary">
                    {status?.authUrl
                      ? 'Sign in with your Tailscale account to connect this app-only node.'
                      : 'Starting isolated Tailscale daemon…'}
                  </p>

                  {status?.authUrl && (
                    <div className="ts-auth-actions">
                      <button
                        type="button"
                        className="ts-primary-btn"
                        onClick={() => openExternalUrl(status.authUrl)}
                      >
                        <LuExternalLink size={13} aria-hidden="true" />
                        Sign in to Tailscale
                      </button>
                      <button
                        type="button"
                        className="ts-secondary-btn"
                        title="Copy login URL"
                        onClick={handleCopyAuthUrl}
                      >
                        {copiedUrl ? (
                          <LuCheck size={13} />
                        ) : (
                          <LuCopy size={13} />
                        )}
                      </button>
                    </div>
                  )}

                  <button
                    type="button"
                    className="ts-link-btn"
                    onClick={() => setShowAuthKey((v) => !v)}
                  >
                    <LuKeyRound size={12} aria-hidden="true" />
                    {showAuthKey ? 'Hide auth key' : 'Use an auth key instead'}
                  </button>

                  {showAuthKey && (
                    <form className="ts-key-form" onSubmit={handleAuthKeySubmit}>
                      <input
                        type="password"
                        className="ts-key-input"
                        placeholder="tskey-auth-…"
                        value={authKey}
                        onChange={(e) => setAuthKey(e.target.value)}
                        disabled={busy}
                      />
                      <button
                        type="submit"
                        className="ts-secondary-btn"
                        disabled={busy || !authKey.trim()}
                      >
                        Connect
                      </button>
                    </form>
                  )}
                </div>
              )}

              <div className="ts-pop-footer">
                <span className="ts-scope-hint">
                  Click the Tailscale icon on any host or Terminal button to launch via Tailscale.
                </span>
                {enabled && (
                  <button
                    type="button"
                    className="ts-logout-btn"
                    title="Sign out this app-only Tailscale node"
                    disabled={busy}
                    onClick={handleLogout}
                  >
                    <LuLogOut size={12} aria-hidden="true" />
                    Sign out
                  </button>
                )}
              </div>
            </>
          )}
        </div>
      )}
    </div>
  );
}
