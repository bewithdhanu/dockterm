import { useCallback, useEffect, useState } from 'react';
import {
  LuBell,
  LuCheck,
  LuCopy,
  LuDownload,
  LuExternalLink,
  LuFileCode,
  LuGlobe,
  LuKeyRound,
  LuLogOut,
  LuMonitor,
  LuMoon,
  LuPalette,
  LuPlus,
  LuRefreshCw,
  LuRotateCcw,
  LuSettings,
  LuShieldAlert,
  LuSun,
  LuTerminal,
  LuTrash2,
} from 'react-icons/lu';
import {
  fireTerminalNotification,
  loadTriggerConfig,
  saveTriggerConfig,
} from './terminalTriggers.js';
import {
  ACCENT_PRESETS,
  APP_THEME_EVENT,
  getAppAccentId,
  getAppThemePref,
  getResolvedAppAppearance,
  setAppAccentId,
  setAppThemePref,
} from './appTheme.js';
import {
  TERMINAL_THEMES,
  TERM_FONT_SIZE_MAX,
  TERM_FONT_SIZE_MIN,
  TERM_THEME_EVENT,
  clearConnectionThemeOverrides,
  countConnectionThemeOverrides,
  getDefaultTermThemeId,
  getGlobalDefaultTermThemeId,
  getTermFontSize,
  getTermTheme,
  notifyAppAppearanceAffectsTerminals,
  setGlobalDefaultTermThemeId,
  setTermFontSize,
} from './terminalThemes.js';
import {
  TAILSCALE_STATUS_EVENT,
  TailscaleIcon,
  publishTailscaleStatus,
  useTailscaleStatus,
} from './TailscaleIcon.jsx';
import {
  isMultilineGuardEnabled,
  setMultilineGuardEnabled,
} from './PasteGuardModal.jsx';
import {
  COMMAND_HISTORY_EVENT,
  clearCommandHistory,
  loadCommandHistory,
} from './commandHistory.js';

const SECTIONS = [
  { id: 'appearance', label: 'Appearance', icon: LuPalette },
  { id: 'tailscale', label: 'Tailscale', icon: null },
  { id: 'terminal', label: 'Terminal & Safety', icon: LuTerminal },
  { id: 'ssh', label: 'SSH & About', icon: LuFileCode },
];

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

function AppearanceSection() {
  const [themePref, setThemePref] = useState(() => getAppThemePref());
  const [accentId, setAccentId] = useState(() => getAppAccentId());
  const [resolvedApp, setResolvedApp] = useState(() => getResolvedAppAppearance());
  const [globalTermId, setGlobalTermId] = useState(() => getGlobalDefaultTermThemeId());
  const [fontSize, setFontSize] = useState(() => getTermFontSize());
  const [overrideCount, setOverrideCount] = useState(() => countConnectionThemeOverrides());

  useEffect(() => {
    const syncApp = () => {
      setThemePref(getAppThemePref());
      setAccentId(getAppAccentId());
      setResolvedApp(getResolvedAppAppearance());
    };
    const syncTerm = () => {
      setGlobalTermId(getGlobalDefaultTermThemeId());
      setFontSize(getTermFontSize());
      setOverrideCount(countConnectionThemeOverrides());
    };
    window.addEventListener(APP_THEME_EVENT, syncApp);
    window.addEventListener(TERM_THEME_EVENT, syncTerm);
    return () => {
      window.removeEventListener(APP_THEME_EVENT, syncApp);
      window.removeEventListener(TERM_THEME_EVENT, syncTerm);
    };
  }, []);

  const previewThemeId = globalTermId || getDefaultTermThemeId(resolvedApp);
  const previewTheme = getTermTheme(previewThemeId);

  return (
    <div className="settings-section-stack">
      <div className="settings-card">
        <div className="settings-card-head">
          <div>
            <h3>App Theme</h3>
            <p>Choose how DockTerm windows, panels, and chrome look.</p>
          </div>
        </div>
        <div className="settings-theme-cards" role="radiogroup" aria-label="App theme">
          {[
            { id: 'light', label: 'Light', desc: 'Bright daytime chrome', Icon: LuSun },
            { id: 'dark', label: 'Dark', desc: 'Low-glare dark workspace', Icon: LuMoon },
            { id: 'system', label: 'System', desc: 'Follow OS appearance', Icon: LuMonitor },
          ].map(({ id, label, desc, Icon }) => {
            const active = themePref === id;
            return (
              <button
                key={id}
                type="button"
                role="radio"
                aria-checked={active}
                className={`settings-choice-card ${active ? 'active' : ''}`}
                onClick={() => {
                  setAppThemePref(id);
                  notifyAppAppearanceAffectsTerminals();
                }}
              >
                <div className="settings-choice-top">
                  <Icon size={16} aria-hidden="true" />
                  <span>{label}</span>
                  {active ? <LuCheck size={14} className="settings-choice-check" /> : null}
                </div>
                <div className="settings-choice-desc">{desc}</div>
              </button>
            );
          })}
        </div>
      </div>

      <div className="settings-card">
        <div className="settings-card-head">
          <div>
            <h3>Accent Color</h3>
            <p>Highlight color for primary buttons, active tabs, and focus rings.</p>
          </div>
        </div>
        <div className="settings-accent-row" role="radiogroup" aria-label="Accent color">
          {ACCENT_PRESETS.map((preset) => {
            const active = accentId === preset.id;
            const swatchColor = resolvedApp === 'light' ? preset.light : preset.dark;
            return (
              <button
                key={preset.id}
                type="button"
                role="radio"
                aria-checked={active}
                className={`settings-accent-chip ${active ? 'active' : ''}`}
                onClick={() => setAppAccentId(preset.id)}
              >
                <span
                  className="settings-accent-dot"
                  style={{ background: swatchColor }}
                  aria-hidden="true"
                />
                <span>{preset.label}</span>
              </button>
            );
          })}
        </div>
      </div>

      <div className="settings-card">
        <div className="settings-card-head">
          <div>
            <h3>Default Terminal Palette</h3>
            <p>
              Applied to all terminals unless overridden per host in the session sidebar.
            </p>
          </div>
          {overrideCount > 0 ? (
            <button
              type="button"
              className="btn-icon-text"
              onClick={() => clearConnectionThemeOverrides()}
              title="Reset all per-host terminal palette overrides"
            >
              <LuRotateCcw size={12} /> Reset {overrideCount} host override
              {overrideCount === 1 ? '' : 's'}
            </button>
          ) : null}
        </div>

        <div className="settings-palette-grid">
          <button
            type="button"
            className={`settings-palette-item ${!globalTermId ? 'active' : ''}`}
            onClick={() => setGlobalDefaultTermThemeId(null)}
          >
            <div className="theme-swatch theme-swatch-follow" aria-hidden="true">
              <span className="theme-swatch-text">Auto</span>
            </div>
            <span className="settings-palette-name">Follow app theme</span>
            {!globalTermId ? <LuCheck size={14} className="settings-choice-check" /> : null}
          </button>

          {TERMINAL_THEMES.map((item) => {
            const selected = globalTermId === item.id;
            return (
              <button
                key={item.id}
                type="button"
                className={`settings-palette-item ${selected ? 'active' : ''}`}
                onClick={() => setGlobalDefaultTermThemeId(item.id)}
              >
                <div
                  className="theme-swatch"
                  style={{
                    background: item.theme.background,
                    color: item.theme.foreground,
                  }}
                  aria-hidden="true"
                >
                  <span className="theme-swatch-bars">
                    <i style={{ background: item.theme.red }} />
                    <i style={{ background: item.theme.green }} />
                    <i style={{ background: item.theme.yellow }} />
                    <i style={{ background: item.theme.blue }} />
                    <i style={{ background: item.theme.magenta }} />
                    <i style={{ background: item.theme.cyan }} />
                  </span>
                  <span className="theme-swatch-text">Aa</span>
                </div>
                <span className="settings-palette-name">{item.label}</span>
                {selected ? <LuCheck size={14} className="settings-choice-check" /> : null}
              </button>
            );
          })}
        </div>
      </div>

      <div className="settings-card">
        <div className="settings-card-head">
          <div>
            <h3>Terminal Font Size</h3>
            <p>Adjust text size across all open terminal panes.</p>
          </div>
          <span className="settings-value-pill">{fontSize}px</span>
        </div>

        <div className="settings-slider-row">
          <span className="settings-slider-bound">{TERM_FONT_SIZE_MIN}px</span>
          <input
            type="range"
            className="themes-font-seek"
            min={TERM_FONT_SIZE_MIN}
            max={TERM_FONT_SIZE_MAX}
            step={1}
            value={fontSize}
            onChange={(e) => setTermFontSize(Number(e.target.value))}
            aria-label="Terminal font size"
          />
          <span className="settings-slider-bound">{TERM_FONT_SIZE_MAX}px</span>
        </div>

        <div
          className="settings-term-preview"
          style={{
            background: previewTheme.background,
            color: previewTheme.foreground,
            fontSize: `${fontSize}px`,
          }}
        >
          <div>
            <span style={{ color: previewTheme.green }}>deploy@prod-api-01</span>
            <span>:</span>
            <span style={{ color: previewTheme.blue }}>/srv/app</span>
            <span>$ docker compose ps</span>
          </div>
          <div>
            <span style={{ color: previewTheme.cyan }}>api-gateway</span>{' '}
            <span style={{ color: previewTheme.green }}>Up 14 days (healthy)</span>{' '}
            <span style={{ color: previewTheme.yellow }}>0.0.0.0:443-&gt;8443/tcp</span>
          </div>
        </div>
      </div>
    </div>
  );
}

function TailscaleSection() {
  const sharedStatus = useTailscaleStatus();
  const [status, setStatus] = useState(sharedStatus);
  const [busy, setBusy] = useState(false);
  const [error, setError] = useState(null);
  const [showAuthKey, setShowAuthKey] = useState(false);
  const [authKey, setAuthKey] = useState('');
  const [copiedUrl, setCopiedUrl] = useState(false);

  const applyStatus = useCallback((data) => {
    setStatus(data);
    publishTailscaleStatus(data);
  }, []);

  const refresh = useCallback(
    async ({ silent = false } = {}) => {
      try {
        const data = await tsApi('status');
        applyStatus(data);
        if (!silent) setError(data.error || null);
      } catch (err) {
        if (!silent) {
          setError(err instanceof Error ? err.message : String(err));
        }
      }
    },
    [applyStatus]
  );

  useEffect(() => {
    void refresh({ silent: true });
    const onExternal = (e) => {
      if (e?.detail?.status) setStatus(e.detail.status);
    };
    window.addEventListener(TAILSCALE_STATUS_EVENT, onExternal);
    return () => window.removeEventListener(TAILSCALE_STATUS_EVENT, onExternal);
  }, [refresh]);

  useEffect(() => {
    const needsFastPoll =
      status?.enabled &&
      status?.backendState &&
      status.backendState !== 'Running' &&
      status.backendState !== 'Stopped';
    const intervalMs = needsFastPoll ? 2000 : 8000;
    const id = window.setInterval(() => {
      void refresh({ silent: true });
    }, intervalMs);
    return () => window.clearInterval(id);
  }, [status?.enabled, status?.backendState, refresh]);

  const handleToggle = async () => {
    if (busy) return;
    setBusy(true);
    setError(null);
    try {
      const data = await tsApi('toggle', {
        method: 'POST',
        body: { enabled: !status?.enabled },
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
  const selfIp = status?.self?.tailscaleIPs?.[0] || '';
  const exitNodes = Array.isArray(status?.exitNodes) ? status.exitNodes : [];

  return (
    <div className="settings-section-stack">
      <div className="settings-card">
        <div className="settings-card-head">
          <div className="settings-ts-title-row">
            <span className="settings-ts-badge-icon">
              <TailscaleIcon size={18} />
            </span>
            <div>
              <h3>
                App-Only Tailscale <span className="ts-badge">Isolated</span>
              </h3>
              <p>
                Runs a userspace Tailscale daemon scoped strictly to DockTerm — never modifies your system VPN or OS routes.
              </p>
            </div>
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
            <strong>Tailscale CLI not found.</strong> Install <code>tailscaled</code> and{' '}
            <code>tailscale</code> (e.g. <code>brew install tailscale</code> on macOS) to use app-isolated exit nodes.
          </div>
        ) : (
          <>
            {(error || status?.error) && (
              <div className="ts-notice error">{error || status?.error}</div>
            )}

            {!enabled ? (
              <div className="settings-muted-box">
                Enable above to connect DockTerm to your tailnet. Once connected, click the Tailscale icon on any Host, SFTP session, Port Forward, or Terminal button to route that session through Tailscale.
              </div>
            ) : routingActive ? (
              <div className="settings-kv-grid">
                <div className="settings-kv-item">
                  <span className="settings-kv-label">Status</span>
                  <span className="settings-kv-val ok">
                    Connected{status?.tailnet ? ` · ${status.tailnet}` : ''}
                  </span>
                </div>
                {status?.self?.hostName && (
                  <div className="settings-kv-item">
                    <span className="settings-kv-label">Node Hostname</span>
                    <code className="allow-text-select">{status.self.hostName}</code>
                  </div>
                )}
                {selfIp && (
                  <div className="settings-kv-item">
                    <span className="settings-kv-label">Tailscale IP</span>
                    <code className="allow-text-select">{selfIp}</code>
                  </div>
                )}
                <div className="settings-kv-item">
                  <span className="settings-kv-label">Active Exit Node</span>
                  <span className={`settings-kv-val ${activeExit ? 'exit' : ''}`}>
                    {activeExit
                      ? `${activeExit.hostName}${activeExit.location ? ` (${activeExit.location})` : ''}`
                      : 'None (Tailnet direct)'}
                  </span>
                </div>
                {status?.socksProxy && (
                  <div className="settings-kv-item">
                    <span className="settings-kv-label">SOCKS5 Proxy</span>
                    <code className="allow-text-select">{status.socksProxy}</code>
                  </div>
                )}
                {status?.httpProxy && (
                  <div className="settings-kv-item">
                    <span className="settings-kv-label">HTTP Proxy</span>
                    <code className="allow-text-select">{status.httpProxy}</code>
                  </div>
                )}
              </div>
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
                      className="btn primary"
                      onClick={() => openExternalUrl(status.authUrl)}
                    >
                      <LuExternalLink size={13} aria-hidden="true" />
                      Sign in to Tailscale
                    </button>
                    <button
                      type="button"
                      className="btn"
                      title="Copy login URL"
                      onClick={handleCopyAuthUrl}
                    >
                      {copiedUrl ? <LuCheck size={13} /> : <LuCopy size={13} />}
                      {copiedUrl ? 'Copied URL' : 'Copy URL'}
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
                      className="btn primary"
                      disabled={busy || !authKey.trim()}
                    >
                      Connect
                    </button>
                  </form>
                )}
              </div>
            )}

            {enabled && (
              <div className="settings-card-footer">
                <button
                  type="button"
                  className="btn-icon-text"
                  disabled={busy}
                  onClick={() => void refresh()}
                >
                  <LuRefreshCw size={12} className={busy ? 'ts-spin' : ''} /> Refresh status
                </button>
                <button
                  type="button"
                  className="btn-icon-text danger"
                  disabled={busy}
                  onClick={handleLogout}
                >
                  <LuLogOut size={12} /> Sign out node
                </button>
              </div>
            )}
          </>
        )}
      </div>

      {enabled && routingActive && (
        <div className="settings-card">
          <div className="settings-card-head">
            <div>
              <h3>Exit Node</h3>
              <p>Route DockTerm Tailscale-enabled sessions through a specific exit peer.</p>
            </div>
            <button
              type="button"
              className="btn-icon-text"
              disabled={busy}
              onClick={() => void refresh()}
            >
              <LuRefreshCw size={12} className={busy ? 'ts-spin' : ''} /> Refresh
            </button>
          </div>

          <div className="settings-exit-list" role="listbox" aria-label="Exit nodes">
            <button
              type="button"
              role="option"
              aria-selected={!activeExit}
              disabled={busy}
              className={`ts-exit-item ${!activeExit ? 'selected' : ''}`}
              onClick={() => void handleSelectExitNode(null)}
            >
              <span className="ts-exit-main">
                <span className="ts-exit-name">None (Tailnet direct)</span>
                <span className="ts-exit-sub">
                  Reach Tailscale peers directly without exit-node internet routing
                </span>
              </span>
              {!activeExit && <LuCheck size={14} className="ts-exit-check" />}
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
                        className={`ts-peer-dot ${node.online ? 'online' : 'offline'}`}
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
                  {isSelected && <LuCheck size={14} className="ts-exit-check" />}
                </button>
              );
            })}

            {exitNodes.length === 0 && (
              <div className="ts-no-exits">
                No exit nodes advertised in this tailnet. Run{' '}
                <code>tailscale set --advertise-exit-node</code> on a peer and approve it in your Tailscale admin console.
              </div>
            )}
          </div>
        </div>
      )}
    </div>
  );
}

function TerminalSafetySection({ osCacheCount = 0, onClearOsCache }) {
  const [multilineGuard, setMultilineGuard] = useState(() => isMultilineGuardEnabled());
  const [historyCount, setHistoryCount] = useState(() => loadCommandHistory().length);
  const [clearedMsg, setClearedMsg] = useState(null);
  const [trigCfg, setTrigCfg] = useState(() => loadTriggerConfig());
  const [newLabel, setNewLabel] = useState('');
  const [newPattern, setNewPattern] = useState('');

  const updateTrig = (next) => {
    setTrigCfg(next);
    saveTriggerConfig(next);
  };

  useEffect(() => {
    const onHist = (e) => {
      if (Array.isArray(e?.detail?.entries)) {
        setHistoryCount(e.detail.entries.length);
      } else {
        setHistoryCount(loadCommandHistory().length);
      }
    };
    window.addEventListener(COMMAND_HISTORY_EVENT, onHist);
    return () => window.removeEventListener(COMMAND_HISTORY_EVENT, onHist);
  }, []);

  const flashMsg = (msg) => {
    setClearedMsg(msg);
    setTimeout(() => setClearedMsg((cur) => (cur === msg ? null : cur)), 2400);
  };

  const addTrigger = (e) => {
    e.preventDefault();
    const pattern = newPattern.trim();
    if (!pattern) return;
    try {
      // Validate regex
      new RegExp(pattern, 'i');
    } catch {
      flashMsg('Invalid regular expression pattern.');
      return;
    }
    const label = newLabel.trim() || pattern.slice(0, 28);
    updateTrig({
      ...trigCfg,
      triggers: [
        ...trigCfg.triggers,
        {
          id: `trig-${Date.now().toString(36)}`,
          label,
          pattern,
          enabled: true,
          backgroundOnly: true,
        },
      ],
    });
    setNewLabel('');
    setNewPattern('');
  };

  return (
    <div className="settings-section-stack">
      <div className="settings-card">
        <div className="settings-card-head">
          <div>
            <h3>Smart Notifications &amp; Watch Triggers</h3>
            <p>
              Get desktop alerts when a long-running background command finishes or when terminal output matches a regex pattern.
            </p>
          </div>
          <button
            type="button"
            className="btn-icon-text"
            onClick={() =>
              fireTerminalNotification({
                title: 'DockTerm · Test Notification',
                body: 'Smart terminal alerts are active and working.',
              })
            }
          >
            <LuBell size={12} /> Test Alert
          </button>
        </div>

        <div className="settings-toggle-row">
          <div>
            <div className="settings-row-title">Enable terminal notifications</div>
            <div className="settings-row-desc">
              Clicking a notification brings DockTerm to focus and switches directly to that tab.
            </div>
          </div>
          <button
            type="button"
            role="switch"
            aria-checked={trigCfg.enabled}
            className={`ts-switch ${trigCfg.enabled ? 'on' : ''}`}
            onClick={() => updateTrig({ ...trigCfg, enabled: !trigCfg.enabled })}
          >
            <span className="ts-switch-thumb" />
          </button>
        </div>

        <div className="settings-toggle-row">
          <div>
            <div className="settings-row-title">Notify when background commands complete</div>
            <div className="settings-row-desc">
              Alert when a command running for ≥ {trigCfg.minCommandSeconds}s returns to the shell prompt in a background tab.
            </div>
          </div>
          <div style={{ display: 'inline-flex', alignItems: 'center', gap: 10 }}>
            <select
              className="fleet-interval-select"
              value={trigCfg.minCommandSeconds}
              onChange={(e) =>
                updateTrig({ ...trigCfg, minCommandSeconds: Number(e.target.value) })
              }
              aria-label="Minimum seconds before notifying"
            >
              <option value={5}>≥ 5s</option>
              <option value={10}>≥ 10s</option>
              <option value={30}>≥ 30s</option>
              <option value={60}>≥ 60s</option>
            </select>
            <button
              type="button"
              role="switch"
              aria-checked={trigCfg.notifyOnCommandDone}
              className={`ts-switch ${trigCfg.notifyOnCommandDone ? 'on' : ''}`}
              onClick={() =>
                updateTrig({
                  ...trigCfg,
                  notifyOnCommandDone: !trigCfg.notifyOnCommandDone,
                })
              }
            >
              <span className="ts-switch-thumb" />
            </button>
          </div>
        </div>

        <div className="settings-triggers-list">
          {trigCfg.triggers.map((t) => (
            <div key={t.id} className="settings-trigger-row">
              <div style={{ minWidth: 0, flex: 1 }}>
                <div className="settings-row-title">{t.label}</div>
                <code className="settings-trigger-regex">{t.pattern}</code>
              </div>
              <button
                type="button"
                className={`filter-pill ${t.backgroundOnly ? 'active' : ''}`}
                onClick={() =>
                  updateTrig({
                    ...trigCfg,
                    triggers: trigCfg.triggers.map((item) =>
                      item.id === t.id
                        ? { ...item, backgroundOnly: !item.backgroundOnly }
                        : item
                    ),
                  })
                }
                title="Toggle whether trigger fires only in background tabs or always"
              >
                {t.backgroundOnly ? 'Background only' : 'Always'}
              </button>
              <button
                type="button"
                role="switch"
                aria-checked={t.enabled}
                className={`ts-switch ${t.enabled ? 'on' : ''}`}
                onClick={() =>
                  updateTrig({
                    ...trigCfg,
                    triggers: trigCfg.triggers.map((item) =>
                      item.id === t.id ? { ...item, enabled: !item.enabled } : item
                    ),
                  })
                }
              >
                <span className="ts-switch-thumb" />
              </button>
              <button
                type="button"
                className="btn-icon-text danger"
                onClick={() =>
                  updateTrig({
                    ...trigCfg,
                    triggers: trigCfg.triggers.filter((item) => item.id !== t.id),
                  })
                }
                title="Remove trigger"
              >
                <LuTrash2 size={12} />
              </button>
            </div>
          ))}
        </div>

        <form className="settings-add-trigger-form" onSubmit={addTrigger}>
          <input
            value={newLabel}
            onChange={(e) => setNewLabel(e.target.value)}
            placeholder="Trigger name (e.g. Deploy ready)"
          />
          <input
            value={newPattern}
            onChange={(e) => setNewPattern(e.target.value)}
            placeholder="Regex pattern (e.g. Ready on port|ERROR)"
            required
          />
          <button type="submit" className="btn primary">
            <LuPlus size={13} /> Add
          </button>
        </form>
      </div>

      <div className="settings-card">
        <div className="settings-card-head">
          <div>
            <h3>Paste Protection</h3>
            <p>Prevent accidental execution when pasting multi-line scripts or destructive commands.</p>
          </div>
        </div>

        <div className="settings-toggle-row">
          <div>
            <div className="settings-row-title">Confirm multiline pastes</div>
            <div className="settings-row-desc">
              Opens a review dialog whenever clipboard text contains newline characters.
            </div>
          </div>
          <button
            type="button"
            role="switch"
            aria-checked={multilineGuard}
            aria-label="Confirm multiline pastes"
            className={`ts-switch ${multilineGuard ? 'on' : ''}`}
            onClick={() => {
              const next = !multilineGuard;
              setMultilineGuard(next);
              setMultilineGuardEnabled(next);
            }}
          >
            <span className="ts-switch-thumb" />
          </button>
        </div>

        <div className="settings-info-banner">
          <LuShieldAlert size={15} aria-hidden="true" />
          <span>
            <strong>Production &amp; Danger Guard</strong> is always active for destructive patterns (<code>rm -rf</code>, <code>DROP TABLE</code>, <code>mkfs</code>, <code>shutdown</code>) on hosts tagged <code>PROD</code> or in multiline pastes.
          </span>
        </div>
      </div>

      <div className="settings-card">
        <div className="settings-card-head">
          <div>
            <h3>Local Data &amp; Caches</h3>
            <p>Manage command history and cached host OS badges stored locally on this machine.</p>
          </div>
        </div>

        {clearedMsg ? <div className="form-success">{clearedMsg}</div> : null}

        <div className="settings-action-row">
          <div>
            <div className="settings-row-title">Command History</div>
            <div className="settings-row-desc">
              {historyCount} command{historyCount === 1 ? '' : 's'} saved locally (auto-pruned after 30 days).
            </div>
          </div>
          <button
            type="button"
            className="btn-icon-text danger"
            disabled={historyCount === 0}
            onClick={() => {
              if (!confirm('Clear all locally saved command history?')) return;
              clearCommandHistory();
              setHistoryCount(0);
              flashMsg('Command history cleared.');
            }}
          >
            <LuTrash2 size={12} /> Clear History
          </button>
        </div>

        <div className="settings-action-row">
          <div>
            <div className="settings-row-title">Detected Host OS Badges</div>
            <div className="settings-row-desc">
              {osCacheCount} cached host OS detection{osCacheCount === 1 ? '' : 's'}. Clear to re-detect on next connect.
            </div>
          </div>
          <button
            type="button"
            className="btn-icon-text"
            disabled={osCacheCount === 0}
            onClick={() => {
              onClearOsCache?.();
              flashMsg('Host OS cache cleared — icons will re-detect on connect.');
            }}
          >
            <LuRefreshCw size={12} /> Reset OS Cache
          </button>
        </div>
      </div>
    </div>
  );
}

function SshAboutSection({ configPath, updateInfo, onCheckUpdates, checkingUpdates, onOpenConfig, onOpenKeys }) {
  return (
    <div className="settings-section-stack">
      <div className="settings-card">
        <div className="settings-card-head">
          <div>
            <h3>
              DockTerm Updates{' '}
              {updateInfo?.currentVersion ? (
                <span className="ts-badge">v{updateInfo.currentVersion}</span>
              ) : null}
            </h3>
            <p>Check GitHub Releases for newer desktop builds and view release notes.</p>
          </div>
          <button
            type="button"
            className="btn-icon-text primary"
            disabled={checkingUpdates}
            onClick={() => onCheckUpdates?.(true)}
          >
            <LuRefreshCw size={12} className={checkingUpdates ? 'ts-spin' : ''} />
            {checkingUpdates ? 'Checking…' : 'Check for Updates'}
          </button>
        </div>

        {updateInfo?.error ? (
          <div className="ts-notice error">{updateInfo.error}</div>
        ) : updateInfo?.updateAvailable ? (
          <div className="settings-update-box available">
            <div className="settings-update-head">
              <div>
                <strong>Update available: v{updateInfo.latestVersion}</strong>
                <div className="settings-row-desc">
                  You are running v{updateInfo.currentVersion}.
                </div>
              </div>
              <button
                type="button"
                className="btn primary"
                onClick={() => openExternalUrl(updateInfo.releaseUrl)}
              >
                <LuDownload size={13} /> Download Release
              </button>
            </div>
            {updateInfo.notes ? (
              <pre className="key-code-block key-pub-block allow-text-select">
                {updateInfo.notes}
              </pre>
            ) : null}
          </div>
        ) : updateInfo?.ok ? (
          <div className="form-success">
            You&apos;re up to date — DockTerm v{updateInfo.currentVersion} is the latest release.
          </div>
        ) : null}
      </div>

      <div className="settings-card">
        <div className="settings-card-head">
          <div>
            <h3>SSH Configuration &amp; Keys</h3>
            <p>DockTerm reads and writes your standard OpenSSH files directly — no proprietary cloud sync required.</p>
          </div>
        </div>

        <div className="settings-action-row">
          <div>
            <div className="settings-row-title">OpenSSH Config File</div>
            <div className="settings-row-desc">
              <code>{configPath || '~/.ssh/config'}</code>
            </div>
          </div>
          <button
            type="button"
            className="btn-icon-text primary"
            onClick={() => onOpenConfig?.()}
          >
            <LuFileCode size={12} /> Open in Editor
          </button>
        </div>

        <div className="settings-action-row">
          <div>
            <div className="settings-row-title">SSH Key Manager</div>
            <div className="settings-row-desc">
              Inspect fingerprints, fix 0600 permissions, generate Ed25519 keys, and deploy with ssh-copy-id.
            </div>
          </div>
          <button
            type="button"
            className="btn-icon-text"
            onClick={() => onOpenKeys?.()}
          >
            <LuKeyRound size={12} /> Open SSH Keys
          </button>
        </div>
      </div>

      <div className="settings-card">
        <div className="settings-card-head">
          <div>
            <h3>Shortcuts</h3>
            <p>Handy keyboard shortcuts available anywhere in DockTerm.</p>
          </div>
        </div>
        <div className="settings-shortcuts-list">
          <div className="settings-shortcut-row">
            <span>Command Palette</span>
            <kbd>⌘K / Ctrl+K</kbd>
          </div>
          <div className="settings-shortcut-row">
            <span>Open Settings</span>
            <kbd>⌘, / Ctrl+,</kbd>
          </div>
          <div className="settings-shortcut-row">
            <span>Find in Terminal Scrollback</span>
            <kbd>⌘F / Ctrl+Shift+F</kbd>
          </div>
          <div className="settings-shortcut-row">
            <span>New Local Terminal</span>
            <kbd>⌘T / Ctrl+Shift+T</kbd>
          </div>
        </div>
      </div>
    </div>
  );
}

export function SettingsView({
  initialSection = 'appearance',
  configPath = '~/.ssh/config',
  osCacheCount = 0,
  updateInfo = null,
  checkingUpdates = false,
  onCheckUpdates,
  onClearOsCache,
  onOpenConfig,
  onOpenKeys,
}) {
  const [section, setSection] = useState(initialSection || 'appearance');

  useEffect(() => {
    if (initialSection) setSection(initialSection);
  }, [initialSection]);

  return (
    <div className="hosts-view settings-view">
      <div className="hosts-toolbar settings-header">
        <div className="hosts-toolbar-left">
          <div className="view-heading">
            <LuSettings size={16} aria-hidden="true" />
            <span>Settings</span>
          </div>
        </div>
        <div className="hosts-toolbar-right">
          <span className="muted-hint">
            Theme, colors, app-only Tailscale, terminal safety, and SSH preferences
          </span>
        </div>
      </div>

      <div className="settings-layout">
        <aside className="settings-nav" aria-label="Settings categories">
          {SECTIONS.map((item) => {
            const Icon = item.icon;
            const active = section === item.id;
            return (
              <button
                key={item.id}
                type="button"
                className={`settings-nav-item ${active ? 'active' : ''}`}
                onClick={() => setSection(item.id)}
              >
                {item.id === 'tailscale' ? (
                  <TailscaleIcon size={15} />
                ) : (
                  <Icon size={15} aria-hidden="true" />
                )}
                <span>{item.label}</span>
              </button>
            );
          })}
        </aside>

        <div className="settings-content">
          {section === 'appearance' ? (
            <AppearanceSection />
          ) : section === 'tailscale' ? (
            <TailscaleSection />
          ) : section === 'terminal' ? (
            <TerminalSafetySection
              osCacheCount={osCacheCount}
              onClearOsCache={onClearOsCache}
            />
          ) : (
            <SshAboutSection
              configPath={configPath}
              updateInfo={updateInfo}
              checkingUpdates={checkingUpdates}
              onCheckUpdates={onCheckUpdates}
              onOpenConfig={onOpenConfig}
              onOpenKeys={onOpenKeys}
            />
          )}
        </div>
      </div>
    </div>
  );
}
